export default {
  figma: { source: 'file' },
  // The resolver document is called `resolver.json`, as in many Terrazzo projects (TICKET-186):
  // only `*.resolver.json` is found on its own, so the config names it.
  tokens: { dir: 'tokens', resolver: 'resolver.json' },
  // The theme modifier's contexts, built into one theme file each.
  brands: ['light', 'dark'],
  outputs: {
    css: { outDir: 'output/css' },
    tailwind: { outDir: 'output/tailwind' },
  },
}
