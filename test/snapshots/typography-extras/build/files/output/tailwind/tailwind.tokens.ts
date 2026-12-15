import type { Config } from 'tailwindcss'

export const tokens = {
  theme: {
    extend: {
      fontFamily: {
        'font-family-body': 'Inter, sans-serif',
      },
      fontSize: {
        'font-size-m': '1rem',
        'font-size-l': '1.5rem',
      },
      text: {
        'case-upper': 'uppercase',
      },
      typography: {
        'body': '400 1rem/1.5 Inter, sans-serif',
        'heading': '700 1.5rem/1.2 Inter, sans-serif',
        'label': '600 1rem/1.2 Inter, sans-serif',
      }
    },
  },
} satisfies Partial<Config>
