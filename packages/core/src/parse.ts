import { parseTokenJson, reservedKeyMessage } from './json.js'
import { extraProperties, isTokenType, partType } from './values.js'
import { referenceOf } from './references.js'
import { AXIS_SEPARATOR } from './modes.js'
import { readResolver } from './resolver.js'
import { isObject, nameKey, readEntries } from './entries.js'
import type {
  Collection,
  Diagnostic,
  FileSource,
  ParseResult,
  Token,
  TokenFileInput,
} from './types.js'

const FILE_NAME = /^([^.]+)\.(.+)\.json$/
/** DTCG 2025.10 token files: `app.tokens` or `app.tokens.json`, one collection, one mode. */
const TOKENS_FILE = /^(.+)\.tokens(?:\.json)?$/

/** The mode name of a collection read from a `.tokens` file, which has no modes. */
export const SINGLE_MODE = 'Value'

/**
 * The collection and mode a token file holds: `{Collection}.{Mode}.json`, or a DTCG `.tokens` /
 * `.tokens.json` file (the whole base name is the collection, in one mode, `Value`). Null for
 * any other name.
 */
export function tokenFileParts(fileName: string): { collection: string; mode: string } | null {
  const tokens = TOKENS_FILE.exec(fileName)
  if (tokens) return { collection: tokens[1], mode: SINGLE_MODE }
  const match = FILE_NAME.exec(fileName)
  return match ? { collection: match[1], mode: match[2] } : null
}

/** Whether a file in a tokens directory holds tokens (not a resolver document or other JSON). */
export function isTokenFileName(fileName: string): boolean {
  if (isResolverDocument(fileName)) return false
  return TOKENS_FILE.test(fileName) || fileName.endsWith('.json')
}

/**
 * Whether a file of a tokens directory (its path relative to it) is a DTCG resolver document: a
 * `*.resolver.json` file, or the file `tokens.resolver` names (`resolver`), whatever its name.
 * The one place that decides it, so the CLI, the `dta diff` base and the parser agree.
 */
export function isResolverDocument(fileName: string, resolver?: string): boolean {
  return fileName.endsWith('.resolver.json') || namesFile(resolver, fileName)
}

/** Whether `tokens.resolver` names a file: its path, or its path in a folder below. */
function namesFile(resolver: string | undefined, fileName: string): boolean {
  return resolver !== undefined && (fileName === resolver || fileName.endsWith(`/${resolver}`))
}

/** Whether a file's content looks like a resolver document: `version` and `resolutionOrder`. */
function looksLikeResolver(content: string): boolean {
  try {
    const tree: unknown = JSON.parse(content)
    return isObject(tree) && 'version' in tree && 'resolutionOrder' in tree
  } catch {
    return false
  }
}

/**
 * Adds a hint to the `invalid-file-name` error of a file that is a resolver document under
 * another name: auto-discovery finds only `*.resolver.json`.
 */
function withResolverHint(result: ParseResult, files: TokenFileInput[]): ParseResult {
  const content = new Map(files.map((f) => [f.fileName, f.content]))
  return {
    ...result,
    diagnostics: result.diagnostics.map((d) =>
      d.code === 'invalid-file-name' && d.file && looksLikeResolver(content.get(d.file) ?? '')
        ? {
            ...d,
            message: `${d.message} "${d.file}" looks like a DTCG resolver document; name it in tokens.resolver or rename it to *.resolver.json.`,
          }
        : d,
    ),
  }
}

/** Detect how a file was formatted so serialize can write it back the same way. */
function detectFormat(content: string): Pick<FileSource, 'indent' | 'trailingNewline'> {
  const indent = /\n([ \t]+)\S/.exec(content)?.[1] ?? '  '
  return { indent, trailingNewline: content.endsWith('\n') }
}

export interface ParseOptions {
  /**
   * The resolver document to use, by file name, whatever its name; default: the only
   * `*.resolver.json`.
   */
  resolver?: string
  /** The context to read for each modifier of a resolver document by default. */
  modifiers?: Record<string, string>
}

/**
 * Turns token files into a token model: per-mode DTCG files (`{Collection}.{Mode}.json`),
 * `.tokens` files, or a DTCG 2025.10 resolver document (`*.resolver.json`) and the files it
 * names. Never throws on bad input: problems come back as diagnostics.
 */
export function parseTokenFiles(files: TokenFileInput[], options: ParseOptions = {}): ParseResult {
  const resolvers = files.filter((f) => isResolverDocument(f.fileName, options.resolver))
  const chosen = options.resolver
    ? (resolvers.find((f) => namesFile(options.resolver, f.fileName)) ?? null)
    : resolvers.length === 1
      ? resolvers[0]
      : null
  if (options.resolver && !chosen) {
    return {
      model: { collections: [] },
      diagnostics: [
        {
          severity: 'error',
          code: 'resolver-not-found',
          message: `The resolver document "${options.resolver}" is not in the tokens directory.`,
          file: options.resolver,
        },
      ],
    }
  }
  if (!chosen && resolvers.length > 1) {
    return {
      model: { collections: [] },
      diagnostics: [
        {
          severity: 'error',
          code: 'several-resolvers',
          message: `The tokens directory has several resolver documents (${resolvers.map((f) => `"${f.fileName}"`).join(', ')}); name the one to use in tokens.resolver.`,
        },
      ],
    }
  }
  if (!chosen) {
    return withResolverHint(parseInputs(files), files)
  }
  const read = readResolver(chosen, files, options.modifiers ?? {})
  const result = parseInputs(read.inputs)
  const combined = new Map(read.combined.map((c) => [c.collection, c]))
  for (const collection of result.model.collections) {
    if (read.modifiers.includes(collection.name)) collection.modifier = true
    const group = combined.get(collection.name)
    const mode = group
      ? group.axes.map((axis) => read.defaults[axis]).join(AXIS_SEPARATOR)
      : read.defaults[collection.name]
    if (mode && collection.modes.includes(mode)) collection.defaultMode = mode
    if (!group) continue
    collection.axes = group.axes
    for (const token of collection.tokens) {
      const layers = group.layers.get(JSON.stringify(token.name))
      if (layers) token.layers = layers
    }
  }
  const unused = files.filter(
    (f) =>
      f !== chosen &&
      !read.used.has(f.fileName) &&
      isTokenFileName(f.fileName.split('/').pop() ?? ''),
  )
  return {
    model: result.model,
    diagnostics: [
      ...read.diagnostics,
      ...result.diagnostics,
      ...unused.map((f): Diagnostic => ({
        severity: 'warning',
        code: 'not-in-resolver',
        message: `"${f.fileName}" is not part of the resolver document "${chosen.fileName}" and was not read.`,
        file: f.fileName,
      })),
    ],
  }
}

/** A token file, or (from a resolver document) a tree that names its collection and mode. */
export interface ParseInput extends TokenFileInput {
  collection?: string
  mode?: string
}

function parseInputs(files: ParseInput[]): ParseResult {
  const diagnostics: Diagnostic[] = []
  const collections = new Map<string, Collection>()
  // Sort by collection, then mode, so the result does not depend on the order of the input.
  const partsOf = (f: ParseInput) =>
    f.collection !== undefined && f.mode !== undefined
      ? { collection: f.collection, mode: f.mode }
      : tokenFileParts(f.fileName)
  const parts = (f: ParseInput) => {
    const found = partsOf(f)
    return found ? [found.collection, found.mode] : [f.fileName, '']
  }
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  const sorted = [...files].sort((a, b) => {
    const [ca, ma] = parts(a)
    const [cb, mb] = parts(b)
    return compare(ca, cb) || compare(ma, mb) || compare(a.fileName, b.fileName)
  })
  const explained = new Set<string>()
  const groupTypes = new Map<Token, Token['type']>()

  for (const input of sorted) {
    const { fileName, content } = input
    const fail = (code: string, message: string) =>
      diagnostics.push({ severity: 'error', code, message, file: fileName })

    const match = partsOf(input)
    if (!match) {
      fail(
        'invalid-file-name',
        `"${fileName}" must be named {Collection}.{Mode}.json, or {Collection}.tokens(.json) for a collection with one mode.`,
      )
      continue
    }
    const { collection: collectionName, mode: modeName } = match
    if (content.trim() === '') {
      fail('empty-file', `"${fileName}" is empty.`)
      continue
    }
    let tree: unknown
    try {
      const parsed = parseTokenJson(content)
      tree = parsed.value
      if (parsed.reservedKeys > 0)
        fail('reserved-key', reservedKeyMessage(fileName, parsed.reservedKeys))
    } catch (error) {
      fail('invalid-json', `"${fileName}" is not valid JSON: ${(error as Error).message}`)
      continue
    }
    if (!isObject(tree)) {
      fail('not-an-object', `"${fileName}" must contain a JSON object.`)
      continue
    }

    let collection = collections.get(collectionName)
    if (collection?.modes.includes(modeName)) {
      const first = collection.sources[modeName]?.fileName
      fail(
        'duplicate-file',
        `"${fileName}" repeats collection "${collectionName}" mode "${modeName}"${first ? `, which "${first}" already holds` : ''}.`,
      )
      continue
    }
    if (!collection) {
      collection = { name: collectionName, modes: [], tokens: [], sources: {} }
      collections.set(collectionName, collection)
    }
    collection.modes.push(modeName)
    collection.sources[modeName] = { fileName, tree, ...detectFormat(content) }

    const { entries, problems } = readEntries(tree)
    for (const problem of problems) diagnostics.push({ ...problem, file: fileName })

    const byName = new Map(collection.tokens.map((t) => [nameKey(t.name), t]))
    for (const entry of entries) {
      const existing = byName.get(nameKey(entry.path))
      if (!existing) {
        const token: Token = {
          name: entry.path,
          type: entry.type,
          values: { [modeName]: entry.value },
          ...(entry.description !== undefined ? { description: entry.description } : {}),
          ...(entry.extensions ? { extensions: entry.extensions } : {}),
          ...(entry.deprecated !== undefined ? { deprecated: entry.deprecated } : {}),
        }
        collection.tokens.push(token)
        byName.set(nameKey(entry.path), token)
        if (entry.groupType && isTokenType(entry.groupType)) groupTypes.set(token, entry.groupType)
      } else if (
        existing.type !== entry.type &&
        existing.type !== ALIAS_PENDING &&
        entry.type !== ALIAS_PENDING
      ) {
        explained.add(`${collectionName}|${nameKey(entry.path)}|${modeName}`)
        diagnostics.push({
          severity: 'error',
          code: 'type-mismatch',
          message: `Token "${entry.path.join('.')}" is ${entry.type} in mode "${modeName}" but ${existing.type} in an earlier mode; the first type is kept.`,
          file: fileName,
          path: entry.path,
        })
      } else {
        // A mode with its own $type settles the type of an alias that had none so far.
        if (existing.type === ALIAS_PENDING) existing.type = entry.type
        existing.values[modeName] = entry.value
        if (existing.description === undefined && entry.description !== undefined) {
          existing.description = entry.description
        }
        if (existing.extensions === undefined && entry.extensions) {
          existing.extensions = entry.extensions
        }
      }
    }
  }

  settleAliasTypes([...collections.values()], diagnostics, groupTypes)
  diagnostics.push(...extraPropertyWarnings([...collections.values()]))

  for (const collection of collections.values()) {
    for (const token of collection.tokens) {
      // A type mismatch already explained why a mode has no value for this token.
      const missing = collection.modes.filter(
        (mode) =>
          !(mode in token.values) &&
          !explained.has(`${collection.name}|${nameKey(token.name)}|${mode}`),
      )
      if (missing.length > 0) {
        diagnostics.push({
          severity: 'warning',
          code: 'missing-in-mode',
          message: `Token "${token.name.join('.')}" in collection "${collection.name}" has no value in mode ${missing.map((m) => `"${m}"`).join(', ')}.`,
          path: token.name,
        })
      }
    }
  }

  return { model: { collections: [...collections.values()] }, diagnostics }
}

/**
 * One `extra-property` warning per token (by name, across collections and modes, as a resolver
 * document reads a token once per context), naming the extra properties of all its values. The
 * file is the first mode's that has one.
 */
function extraPropertyWarnings(collections: Collection[]): Diagnostic[] {
  const found = new Map<string, { token: Token; keys: Set<string>; file: string }>()
  for (const collection of collections) {
    for (const token of collection.tokens) {
      for (const mode of collection.modes) {
        const extra = extraProperties(token.type, token.values[mode])
        if (extra.length === 0) continue
        const key = nameKey(token.name)
        const seen = found.get(key)
        if (seen) for (const name of extra) seen.keys.add(name)
        else
          found.set(key, { token, keys: new Set(extra), file: collection.sources[mode].fileName })
      }
    }
  }
  return [...found.values()].map(({ token, keys, file }) => ({
    severity: 'warning',
    code: 'extra-property',
    message: `Token "${token.name.join('.')}" (${token.type}): DTA keeps ${[...keys].map((k) => `"${k}"`).join(', ')} but no output uses them.`,
    file,
    path: token.name,
  }))
}

/** The type an alias without `$type` (on itself or a group) has until its target is known. */
const ALIAS_PENDING = 'alias' as Token['type']

/**
 * DTCG 2025.10: an alias without a `$type` of its own or from a group has the type of the
 * token it points to. Follows the chain through the whole model; a chain that ends nowhere or
 * in a circle leaves the token without a type, which is reported and drops it.
 */
function settleAliasTypes(
  collections: Collection[],
  diagnostics: Diagnostic[],
  groupTypes: ReadonlyMap<Token, Token['type']>,
) {
  const byDot = new Map<string, Token>()
  for (const collection of collections)
    for (const token of collection.tokens) byDot.set(token.name.join('.'), token)

  const typeOf = (token: Token, seen: Set<Token>): Token['type'] | null => {
    if (token.type !== ALIAS_PENDING) return token.type
    if (seen.has(token)) return null
    seen.add(token)
    for (const value of Object.values(token.values)) {
      const reference = referenceOf(value)
      const next = reference ? byDot.get(reference.target.join('.')) : undefined
      const whole = next ? typeOf(next, seen) : null
      // A reference into a value: the type of that part (a colour component is a number).
      const type =
        whole && reference && reference.part.length > 0
          ? (partType(whole, reference.part) ?? null)
          : whole
      if (type) return type
    }
    return null
  }

  for (const collection of collections) {
    collection.tokens = collection.tokens.filter((token) => {
      if (token.type !== ALIAS_PENDING) return true
      // The group's type when the chain gives none (it ends nowhere: reported as dangling).
      const type = typeOf(token, new Set()) ?? groupTypes.get(token)
      if (type) {
        token.type = type
        return true
      }
      diagnostics.push({
        severity: 'error',
        code: 'missing-type',
        message: `Token "${token.name.join('.')}" has no $type, and the token its alias points to gives none either.`,
        path: token.name,
      })
      return false
    })
  }
}
