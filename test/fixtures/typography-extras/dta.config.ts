export default {
  figma: { source: 'file' },
  tokens: { dir: 'tokens' },
  outputs: {
    formats: [
      'css',
      'tailwind-v4',
      'tailwind-v3',
      'js',
      'ios-swift',
      'android-xml',
      'android-compose',
    ],
    css: { outDir: 'output/css' },
    tailwind: { outDir: 'output/tailwind' },
  },
}
