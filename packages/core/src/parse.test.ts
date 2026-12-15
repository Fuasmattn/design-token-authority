import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { nameToDot, nameToSlash, parseTokenFiles, serializeTokenFiles } from './index.js'
import type { TokenFileInput } from './index.js'

const fixturesRoot = path.resolve(import.meta.dirname, '..', '..', '..', 'test', 'fixtures')

function fixtureFiles(fixture: string): TokenFileInput[] {
  const dir = path.join(fixturesRoot, fixture, 'tokens')
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((fileName) => ({ fileName, content: fs.readFileSync(path.join(dir, fileName), 'utf-8') }))
}

const file = (fileName: string, tree: unknown): TokenFileInput => ({
  fileName,
  content: JSON.stringify(tree, null, 2) + '\n',
})

const color = (value: string, extra: object = {}) => ({ $type: 'color', $value: value, ...extra })

describe('parseTokenFiles: building the model', () => {
  it('groups per-mode files into collections with modes and merges values per token', () => {
    const { model, diagnostics } = parseTokenFiles(fixtureFiles('brand-ab'))
    expect(diagnostics).toEqual([])
    expect(model.collections.map((c) => [c.name, c.modes])).toEqual([
      ['Brand(Alias)', ['BrandA', 'BrandB']],
      ['Primitives', ['Value']],
      ['ScreenType', ['Desktop', 'Mobile', 'Tablet']],
    ])
    const brand = model.collections.find((c) => c.name === 'Brand(Alias)')!
    const primary = brand.tokens.find((t) => nameToDot(t.name) === 'Colors.Brand.Primary')!
    expect(primary.type).toBe('color')
    expect(Object.keys(primary.values)).toEqual(['BrandA', 'BrandB'])
    expect(primary.values.BrandA).toMatch(/^\{.+\}$/)
  })

  it('reads token names as path segments', () => {
    const { model } = parseTokenFiles([
      file('A.Value.json', { Group: { Sub: { '700': color('#000000') } } }),
    ])
    expect(model.collections[0].tokens[0].name).toEqual(['Group', 'Sub', '700'])
  })

  it('supports all four token types', () => {
    const { model, diagnostics } = parseTokenFiles([
      file('A.Value.json', {
        c: color('#fff'),
        n: { $type: 'number', $value: 4 },
        s: { $type: 'string', $value: 'x' },
        b: { $type: 'boolean', $value: false },
      }),
    ])
    expect(diagnostics).toEqual([])
    expect(model.collections[0].tokens.map((t) => [t.name[0], t.type, t.values.Value])).toEqual([
      ['c', 'color', '#fff'],
      ['n', 'number', 4],
      ['s', 'string', 'x'],
      ['b', 'boolean', false],
    ])
  })

  it('keeps description and the com.figma extension data', () => {
    const extensions = { 'com.figma': { scopes: ['ALL_SCOPES'], codeSyntax: {} } }
    const { model } = parseTokenFiles([
      file('A.Value.json', {
        x: color('#000000', { $description: 'Ink', $extensions: extensions }),
      }),
    ])
    const [token] = model.collections[0].tokens
    expect(token.description).toBe('Ink')
    expect(token.extensions).toEqual(extensions)
  })

  it('splits collection and mode at the first dot, so modes may contain dots', () => {
    const { model, diagnostics } = parseTokenFiles([
      file('border.1.5.json', { x: { $type: 'number', $value: 1.5 } }),
      file('border.1.json', { x: { $type: 'number', $value: 1 } }),
    ])
    expect(diagnostics).toEqual([])
    expect(model.collections).toHaveLength(1)
    expect(model.collections[0]).toMatchObject({ name: 'border', modes: ['1', '1.5'] })
  })

  it('is independent of the order the files are passed in', () => {
    const files = fixtureFiles('brand-ab')
    const forward = parseTokenFiles(files).model.collections.map((c) => [c.name, c.modes])
    const backward = parseTokenFiles([...files].reverse()).model.collections.map((c) => [
      c.name,
      c.modes,
    ])
    expect(backward).toEqual(forward)
  })

  it('parses the DaisyUI fixture without errors', () => {
    const { model, diagnostics } = parseTokenFiles(fixtureFiles('daisyui'))
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(model.collections.length).toBeGreaterThan(10)
  })

  it('produces plain JSON-serializable data', () => {
    const { model, diagnostics } = parseTokenFiles(fixtureFiles('brand-ab'))
    expect(JSON.parse(JSON.stringify({ model, diagnostics }))).toEqual({ model, diagnostics })
  })
})

describe('parseTokenFiles: bad input becomes diagnostics, never exceptions', () => {
  const codes = (files: TokenFileInput[]) => parseTokenFiles(files).diagnostics.map((d) => d.code)

  it('reports an invalid file name and ignores the file', () => {
    const result = parseTokenFiles([file('nodots.json', {}), file('A.Value.txt', {})])
    expect(result.diagnostics.map((d) => [d.code, d.severity, d.file])).toEqual([
      ['invalid-file-name', 'error', 'A.Value.txt'],
      ['invalid-file-name', 'error', 'nodots.json'],
    ])
    expect(result.model.collections).toEqual([])
  })

  it('reports invalid JSON with the file name', () => {
    const result = parseTokenFiles([{ fileName: 'A.Value.json', content: '{ nope' }])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'invalid-json', severity: 'error', file: 'A.Value.json' }),
    ])
  })

  it('reports empty files and files that are not an object', () => {
    expect(codes([{ fileName: 'A.Value.json', content: '  \n' }])).toEqual(['empty-file'])
    expect(codes([{ fileName: 'A.Value.json', content: '[1]' }])).toEqual(['not-an-object'])
    expect(codes([{ fileName: 'A.Value.json', content: '"x"' }])).toEqual(['not-an-object'])
  })

  it('reports two files for the same collection and mode', () => {
    expect(codes([file('A.Value.json', {}), { fileName: 'A.Value.json', content: '{}' }])).toEqual([
      'duplicate-file',
    ])
  })

  it('reports a token without $type and leaves it out of the model', () => {
    const result = parseTokenFiles([file('A.Value.json', { a: { Wrong: { $value: '#000' } } })])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'missing-type', severity: 'error', path: ['a', 'Wrong'] }),
    ])
    expect(result.model.collections[0]?.tokens ?? []).toEqual([])
  })

  it('reports an unknown $type as an error and leaves the token out of the model', () => {
    const result = parseTokenFiles([
      file('A.Value.json', {
        t: { $type: 'shape', $value: 'round' },
        c: color('#000'),
      }),
    ])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'unknown-type', severity: 'error', path: ['t'] }),
    ])
    expect(result.model.collections[0].tokens.map((t) => t.name)).toEqual([['c']])
  })

  it('reports a DTCG value that does not match its type, naming the rule', () => {
    const result = parseTokenFiles([
      file('A.Value.json', { t: { $type: 'typography', $value: { fontFamily: 'x' } } }),
    ])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'invalid-value',
        severity: 'error',
        message: 'Token "t" (typography): the $value is missing "fontSize".',
      }),
    ])
  })

  it('reports a $value that is not a string, number or boolean', () => {
    expect(codes([file('A.Value.json', { x: { $type: 'number', $value: { a: 1 } } })])).toEqual([
      'invalid-value',
    ])
  })

  it('warns when a token is missing in some modes', () => {
    const result = parseTokenFiles([
      file('A.One.json', { x: color('#000'), y: color('#111') }),
      file('A.Two.json', { x: color('#222') }),
    ])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'missing-in-mode', severity: 'warning', path: ['y'] }),
    ])
    expect(result.diagnostics[0].message).toContain('Two')
    expect(result.model.collections[0].tokens.find((t) => t.name[0] === 'y')?.values).toEqual({
      One: '#111',
    })
  })

  it('reports different types for the same token in different modes and keeps the first', () => {
    const result = parseTokenFiles([
      file('A.One.json', { x: color('#000') }),
      file('A.Two.json', { x: { $type: 'string', $value: 'oops' } }),
    ])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'type-mismatch', severity: 'error', path: ['x'] }),
    ])
    expect(result.model.collections[0].tokens[0]).toMatchObject({
      type: 'color',
      values: { One: '#000' },
    })
  })
})

describe('name helpers', () => {
  it('renders dot form for JSON aliases and slash form for Figma', () => {
    expect(nameToDot(['Colors', 'Brand', 'Primary'])).toBe('Colors.Brand.Primary')
    expect(nameToSlash(['Colors', 'Brand', 'Primary'])).toBe('Colors/Brand/Primary')
  })
})

describe('serializeTokenFiles: lossless round trip', () => {
  it.each(['brand-ab', 'daisyui'])('reproduces every %s fixture file byte for byte', (fixture) => {
    const input = fixtureFiles(fixture)
    const { model } = parseTokenFiles(input)
    const output = serializeTokenFiles(model)
    expect(output.map((f) => f.fileName).sort()).toEqual(input.map((f) => f.fileName).sort())
    for (const original of input) {
      expect(output.find((f) => f.fileName === original.fileName)?.content).toBe(original.content)
    }
  })

  it('keeps unknown extensions, key order and tokens it could not model', () => {
    const tree = {
      Z: { $type: 'typography', $value: { x: 1 }, $extensions: { 'org.other': { keep: true } } },
      A: color('#000000', {
        $extensions: { 'org.other': { keep: true }, 'com.figma': { scopes: [] } },
      }),
    }
    const input = [file('A.Value.json', tree)]
    const { model } = parseTokenFiles(input)
    expect(serializeTokenFiles(model)).toEqual(input)
  })

  it('preserves a file without trailing newline and non-default indentation', () => {
    const input = [
      { fileName: 'A.Value.json', content: JSON.stringify({ x: color('#000') }, null, 4) },
    ]
    expect(serializeTokenFiles(parseTokenFiles(input).model)).toEqual(input)
  })
})

describe('serializeTokenFiles: applying model changes', () => {
  const base = () => [
    file('A.One.json', { g: { x: color('#000000'), y: color('#111111') } }),
    file('A.Two.json', { g: { x: color('#222222'), y: color('#333333') } }),
  ]
  const read = (files: TokenFileInput[], name: string) =>
    JSON.parse(files.find((f) => f.fileName === name)!.content)

  it('writes a changed value only to its mode', () => {
    const { model } = parseTokenFiles(base())
    model.collections[0].tokens[0].values.Two = '#abcdef'
    const out = serializeTokenFiles(model)
    expect(read(out, 'A.Two.json').g.x.$value).toBe('#abcdef')
    expect(out.find((f) => f.fileName === 'A.One.json')?.content).toBe(base()[0].content)
  })

  it('removes a token that is no longer in the model and prunes its empty group', () => {
    const { model } = parseTokenFiles(base())
    model.collections[0].tokens = []
    const out = serializeTokenFiles(model)
    expect(read(out, 'A.One.json')).toEqual({})
  })

  it('adds a new token in its group with a $type, $value and description', () => {
    const { model } = parseTokenFiles(base())
    model.collections[0].tokens.push({
      name: ['g', 'z'],
      type: 'number',
      values: { One: 1, Two: 2 },
      description: 'new',
    })
    const out = serializeTokenFiles(model)
    expect(read(out, 'A.Two.json').g.z).toEqual({ $type: 'number', $value: 2, $description: 'new' })
    expect(Object.keys(read(out, 'A.Two.json').g)).toEqual(['x', 'y', 'z'])
  })

  it('creates the file for a new mode', () => {
    const { model } = parseTokenFiles(base())
    model.collections[0].modes.push('Three')
    for (const token of model.collections[0].tokens) token.values.Three = '#444444'
    const out = serializeTokenFiles(model)
    expect(out.map((f) => f.fileName)).toEqual(['A.One.json', 'A.Three.json', 'A.Two.json'])
    expect(read(out, 'A.Three.json').g.y.$value).toBe('#444444')
    expect(out.find((f) => f.fileName === 'A.Three.json')?.content.endsWith('\n')).toBe(true)
  })

  it('treats an empty description as no description', () => {
    const input = base()
    const { model } = parseTokenFiles(input)
    model.collections[0].tokens[0].description = ''
    expect(serializeTokenFiles(model)).toEqual(input)
  })

  it('applies a changed description to the existing entries', () => {
    const { model } = parseTokenFiles(base())
    model.collections[0].tokens[0].description = 'edited'
    const out = serializeTokenFiles(model)
    expect(read(out, 'A.One.json').g.x.$description).toBe('edited')
    expect(read(out, 'A.Two.json').g.x.$description).toBe('edited')
  })
})

describe('parseTokenFiles: DTCG .tokens files', () => {
  const tokens = (fileName: string, tree: unknown) => ({ fileName, content: JSON.stringify(tree) })

  it('reads app.tokens and app.tokens.json as one collection in one mode, next to per-mode files', () => {
    const result = parseTokenFiles([
      tokens('base.tokens', { blue: { $type: 'color', $value: '#0000ff' } }),
      tokens('motion.tokens.json', {
        fast: { $type: 'duration', $value: { value: 100, unit: 'ms' } },
      }),
      tokens('Brand.A.json', { primary: { $type: 'color', $value: '{blue}' } }),
    ])
    expect(result.diagnostics).toEqual([])
    expect(result.model.collections.map((c) => [c.name, c.modes])).toEqual([
      ['Brand', ['A']],
      ['base', ['Value']],
      ['motion', ['Value']],
    ])
  })

  it('reports a .tokens file and a per-mode file for the same collection and mode', () => {
    const result = parseTokenFiles([tokens('base.Value.json', {}), tokens('base.tokens.json', {})])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        code: 'duplicate-file',
        message:
          '"base.tokens.json" repeats collection "base" mode "Value", which "base.Value.json" already holds.',
      }),
    ])
  })

  it('names the two file name forms when a name fits neither', () => {
    const result = parseTokenFiles([tokens('base.json', {})])
    expect(result.diagnostics[0].message).toBe(
      '"base.json" must be named {Collection}.{Mode}.json, or {Collection}.tokens(.json) for a collection with one mode.',
    )
  })
})

describe('parseTokenFiles: the type of an alias (review findings)', () => {
  const file = (tree: unknown) => [{ fileName: 'A.Value.json', content: JSON.stringify(tree) }]

  it("takes the alias target's type before the group's (DTCG 2025.10 §5.2.2)", () => {
    const { model, diagnostics } = parseTokenFiles(
      file({
        color: { blue: { $type: 'color', $value: '#0000ff' } },
        size: { $type: 'dimension', ref: { $value: '{color.blue}' } },
      }),
    )
    expect(diagnostics).toEqual([])
    const ref = model.collections[0].tokens.find((t) => t.name.join('.') === 'size.ref')
    expect(ref?.type).toBe('color')
  })

  it("falls back to the group's type when the target does not exist", () => {
    const { model } = parseTokenFiles(
      file({ size: { $type: 'dimension', ref: { $value: '{nowhere}' } } }),
    )
    expect(model.collections[0].tokens.map((t) => t.type)).toEqual(['dimension'])
  })

  it('writes an alias back without the $type it never had', () => {
    const content = JSON.stringify(
      { c: { $type: 'color', $value: '#ff0000' }, a: { $value: '{c}' } },
      null,
      2,
    )
    const files = [{ fileName: 'A.Value.json', content }]
    const { model } = parseTokenFiles(files)
    expect(serializeTokenFiles(model)[0].content.trim()).toBe(content)
  })
})

describe('parseTokenFiles: values of earlier drafts (warned, kept)', () => {
  const parse = (tree: unknown) =>
    parseTokenFiles([{ fileName: 'A.Value.json', content: JSON.stringify(tree) }])

  it('keeps text dimensions and durations, colour objects with extra properties, with a warning', () => {
    const { model, diagnostics } = parse({
      zero: { $type: 'dimension', $value: '0' },
      full: { $type: 'dimension', $value: '100%' },
      em: { $type: 'dimension', $value: '1em' },
      slow: { $type: 'duration', $value: '1.5s' },
      named: {
        $type: 'color',
        $value: { colorSpace: 'srgb', components: [1, 0, 0], name: 'red' },
      },
      text: {
        $type: 'typography',
        $value: {
          fontFamily: 'Inter',
          fontSize: '1em',
          fontWeight: 400,
          letterSpacing: '0',
          lineHeight: 1.5,
        },
      },
    })
    expect(model.collections[0].tokens.map((t) => t.name.join('.'))).toEqual([
      'zero',
      'full',
      'em',
      'slow',
      'named',
      'text',
    ])
    expect(diagnostics.map((d) => [d.code, d.severity])).toEqual(
      Array(5).fill(['legacy-value', 'warning']),
    )
  })

  it('still rejects what no draft allowed', () => {
    const { model, diagnostics } = parse({
      empty: { $type: 'dimension', $value: '' },
      list: { $type: 'dimension', $value: [1] },
      space: { $type: 'color', $value: { colorSpace: 'cmyk', components: [0, 0, 0, 1] } },
    })
    expect(model.collections[0]?.tokens ?? []).toEqual([])
    expect(diagnostics.map((d) => d.code)).toEqual([
      'invalid-value',
      'invalid-value',
      'invalid-value',
    ])
  })
})

describe('references inside values have the type of their part', () => {
  const parse = (tree: unknown) =>
    parseTokenFiles([{ fileName: 'A.Value.json', content: JSON.stringify(tree) }])

  it('rejects a composite part that points at a token of another type', async () => {
    const { resolve } = await import('./index.js')
    const { model } = parse({
      label: { $type: 'string', $value: 'hello' },
      ink: { $type: 'color', $value: '#000000' },
      bad: {
        $type: 'border',
        $value: { color: '{label}', width: { value: 1, unit: 'px' }, style: 'solid' },
      },
      good: {
        $type: 'border',
        $value: { color: '{ink}', width: { value: 1, unit: 'px' }, style: 'solid' },
      },
    })
    const bad = resolve(model, ['bad'])
    expect(bad.ok ? 'ok' : bad.diagnostics[0].message).toBe(
      '"bad" refers to "label" in color, which is the string "hello", not a valid color.',
    )
    expect(resolve(model, ['good']).ok).toBe(true)
  })

  it('accepts Figma-style scalar tokens where their value fits the part', async () => {
    const { resolve } = await import('./index.js')
    const { model, diagnostics } = parse({
      ff: { $type: 'string', $value: 'Inter' },
      fw: { $type: 'number', $value: 700 },
      fs: { $type: 'string', $value: '16px' },
      lh: { $type: 'dimension', $value: '24px' },
      p: { $type: 'number', $value: 0.5 },
      ink: { $type: 'string', $value: 'rgb(0 0 0)' },
      text: {
        $type: 'typography',
        $value: {
          fontFamily: '{ff}',
          fontSize: '{fs}',
          fontWeight: '{fw}',
          letterSpacing: '0',
          lineHeight: '{lh}',
        },
      },
      fade: {
        $type: 'gradient',
        $value: [
          { color: '{ink}', position: 0 },
          { color: '#ffffff', position: '{p}' },
        ],
      },
      // Pointing into a value must give a valid value: a font name is no width.
      odd: { $type: 'dimension', $value: { $ref: '#/text/$value/fontFamily' } },
      typo: { $type: 'dimension', $value: '{broken' },
    })
    const why = (name: string) => {
      const r = resolve(model, [name])
      return r.ok ? 'ok' : r.diagnostics[0].message
    }
    expect(why('text')).toBe('ok')
    expect(why('fade')).toBe('ok')
    const odd = resolve(model, ['odd'])
    expect(odd.ok ? 'ok' : odd.diagnostics[0].code).toBe('alias-type-mismatch')
    expect(diagnostics.map((d) => [d.code, d.path?.join('.')])).toEqual([
      ['legacy-value', 'text'],
      ['invalid-value', 'typo'],
    ])
  })

  it('gives a $ref into a value the type of that part', () => {
    const { model, diagnostics } = parse({
      c: { $type: 'color', $value: { colorSpace: 'srgb', components: [0.2, 0.4, 0.6] } },
      size: { $type: 'dimension', $value: { value: 4, unit: 'px' } },
      green: { $value: { $ref: '#/c/$value/components/1' } },
      four: { $value: { $ref: '#/size/$value/value' } },
    })
    expect(diagnostics).toEqual([])
    const types = Object.fromEntries(
      model.collections[0].tokens.map((t) => [t.name.join('.'), t.type]),
    )
    expect([types.green, types.four]).toEqual(['number', 'number'])
  })
})

describe('typography: extra properties (warned, kept)', () => {
  const parse = (tree: unknown) =>
    parseTokenFiles([{ fileName: 'A.Value.json', content: JSON.stringify(tree) }])
  const text = (extra: object) => ({
    $type: 'typography',
    $value: {
      fontFamily: 'Inter',
      fontSize: { value: 16, unit: 'px' },
      fontWeight: 400,
      letterSpacing: { value: 0, unit: 'px' },
      lineHeight: 1.5,
      ...extra,
    },
  })

  it('keeps them in the model and the source, with one warning per token naming them', () => {
    const files = [
      {
        fileName: 'A.Value.json',
        content: JSON.stringify({
          typography: { base: text({ fontStyle: 'italic', textTransform: 'uppercase' }) },
        }),
      },
    ]
    const { model, diagnostics } = parseTokenFiles(files)
    expect(diagnostics).toEqual([
      {
        severity: 'warning',
        code: 'extra-property',
        message:
          'Token "typography.base" (typography): DTA keeps "fontStyle", "textTransform" but no output uses them.',
        path: ['typography', 'base'],
        file: 'A.Value.json',
      },
    ])
    const value = model.collections[0].tokens[0].values.Value as unknown as Record<string, unknown>
    expect([value.fontStyle, value.textTransform]).toEqual(['italic', 'uppercase'])
    expect(serializeTokenFiles(model)[0].content).toContain('"textTransform": "uppercase"')
  })

  it('warns once per token across modes, naming every extra property of any mode (file of the first mode)', () => {
    const { diagnostics } = parseTokenFiles([
      {
        fileName: 'Text.Light.json',
        content: JSON.stringify({ base: text({ fontStyle: 'italic' }), plain: text({}) }),
      },
      {
        fileName: 'Text.Dark.json',
        content: JSON.stringify({
          base: text({ fontStyle: 'normal', textTransform: 'uppercase' }),
          plain: text({}),
        }),
      },
    ])
    expect(diagnostics.map((d) => [d.code, d.message, d.file])).toEqual([
      [
        'extra-property',
        'Token "base" (typography): DTA keeps "fontStyle", "textTransform" but no output uses them.',
        'Text.Dark.json',
      ],
    ])
  })

  it('still rejects a bad known property, and stays strict for other composites', () => {
    const { model, diagnostics } = parse({
      bad: text({ fontSize: 'big', textTransform: 'uppercase' }),
      line: {
        $type: 'border',
        $value: { color: '#000000', width: { value: 1, unit: 'px' }, style: 'solid', radius: 2 },
      },
    })
    expect(model.collections[0]?.tokens ?? []).toEqual([])
    expect(diagnostics.map((d) => [d.code, d.message])).toEqual([
      [
        'invalid-value',
        'Token "bad" (typography): the $value fontSize must be an object { value, unit } with unit px or rem.',
      ],
      ['invalid-value', 'Token "line" (border): the $value has an unknown property "radius".'],
    ])
  })

  it('resolves aliases in them without a type check', async () => {
    const { resolve } = await import('./index.js')
    const { model } = parse({
      upper: { $type: 'string', $value: 'uppercase' },
      four: { $type: 'number', $value: 4 },
      text: text({ textTransform: '{upper}', fontStyle: '{four}' }),
      lost: text({ textTransform: '{nope}' }),
    })
    const resolved = resolve(model, ['text'])
    expect(resolved.ok && resolved.value).toMatchObject({
      textTransform: 'uppercase',
      fontStyle: 4,
    })
    const lost = resolve(model, ['lost'])
    expect(lost.ok ? 'ok' : lost.diagnostics[0].code).toBe('dangling-alias')
  })
})
