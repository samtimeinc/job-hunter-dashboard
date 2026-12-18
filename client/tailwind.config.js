/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Night Ops Console palette — single source of truth lives as RGB
        // channel triplets in :root (client/src/index.css) so plain-CSS
        // pseudo-elements (.tick-panel) share the exact same values.
        canvas: 'rgb(var(--c-canvas) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        'surface-hot': 'rgb(var(--c-surface-hot) / <alpha-value>)',
        'surface-2': 'rgb(var(--c-surface-2) / <alpha-value>)',
        ink: {
          DEFAULT: 'rgb(var(--c-ink) / <alpha-value>)',
          dim: 'rgb(var(--c-ink-dim) / <alpha-value>)',
        },
        mist: 'rgb(var(--c-mist) / <alpha-value>)',
        hairline: {
          DEFAULT: 'rgb(var(--c-hairline) / 0.09)',
          strong: 'rgb(var(--c-hairline) / 0.22)',
          hot: 'rgb(var(--c-hairline) / 0.4)',
        },
        accent: {
          DEFAULT: 'rgb(var(--c-accent) / <alpha-value>)',
          bright: 'rgb(var(--c-accent-bright) / <alpha-value>)',
          ink: 'rgb(var(--c-accent-ink) / <alpha-value>)',
          tint: 'rgb(var(--c-accent) / 0.08)',
        },
        // Semantics, named by purpose: ok = restore/watchlist, attn =
        // attention (NEW, new-since-visit), alarm = closing urgency/errors.
        ok: 'rgb(var(--c-ok) / <alpha-value>)',
        attn: 'rgb(var(--c-attn) / <alpha-value>)',
        alarm: 'rgb(var(--c-alarm) / <alpha-value>)',
      },
      fontFamily: {
        sans: [
          'Inter',
          'Segoe UI Variable Text',
          'Segoe UI',
          'system-ui',
          '-apple-system',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
        mono: [
          '"Cascadia Mono"',
          '"JetBrains Mono"',
          '"SF Mono"',
          'Consolas',
          '"Liberation Mono"',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
};
