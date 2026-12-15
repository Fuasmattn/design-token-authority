// The same project without `tokens.resolver`: `resolver.json` is not found on its own.
export default {
  figma: { source: 'file' },
  tokens: { dir: 'tokens' },
  brands: ['light', 'dark'],
  outputs: {
    css: { outDir: 'output/css' },
    tailwind: { outDir: 'output/tailwind' },
  },
}
