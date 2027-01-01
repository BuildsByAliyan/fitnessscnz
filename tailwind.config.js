/**
 * Gymora design system -> Tailwind v3.4 theme.
 *
 * Theme tokens (bg, surface, tile, border, text, muted, accent, accent-ink,
 * danger, warning) are CSS variables defined in src/app/globals.css.
 * CONVENTION: each variable holds space-separated RGB channels, e.g.
 *   --bg: 12 16 16;
 * so Tailwind opacity modifiers work (bg-surface/60, border-border/40).
 *
 * Raw palette colours are also exposed for places that must never change
 * with the theme (logos, brand blocks, member cards).
 */

/** Maps a CSS variable of RGB channels to a Tailwind colour with alpha support. */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    screens: {
      sm: '640px',
      md: '768px',
      lg: '1024px',
      xl: '1280px',
      '2xl': '1536px',
      // Height-aware screens for layouts that must fit one viewport (hero)
      short: { raw: '(max-height: 760px)' },
      tall: { raw: '(min-height: 900px)' },
    },
    extend: {
      colors: {
        // Theme-aware tokens (dark default, light via .light / html class)
        bg: token('bg'),
        surface: token('surface'),
        tile: token('tile'),
        border: token('border'),
        text: token('text'),
        muted: token('muted'),
        accent: {
          DEFAULT: token('accent'),
          ink: token('accent-ink'),
        },
        danger: token('danger'),
        success: token('success'),
        warning: token('warning'),

        // Raw brand palette (fixed values)
        lime: {
          DEFAULT: '#FF1F3D',
          tint: '#FFE5E8',
        },
        'lime-tint': '#FFE5E8',
        'near-black': '#0C1010',
        'soft-black': '#141414',
        'dark-gray': '#222222',
        'border-gray': '#474743',
        'muted-gray': '#8D8D87',
      },
      fontFamily: {
        sans: ['var(--font-inter)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: {
        '3xl': '1.5rem', // 24px cards and tiles
        '4xl': '2rem', // 32px big containers
        card: 'var(--radius-card, 1.5rem)',
        container: 'var(--radius-container, 2rem)',
        input: 'var(--radius-input, 0.875rem)', // 14px
      },
      maxWidth: {
        content: '1280px',
      },
      letterSpacing: {
        display: '-0.03em',
      },
      transitionTimingFunction: {
        'out-expo': 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        marquee: {
          '0%': { transform: 'translateX(0)' },
          '100%': { transform: 'translateX(-50%)' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-12px)' },
        },
        'pulse-lime': {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.65', transform: 'scale(1.04)' },
        },
      },
      animation: {
        shimmer: 'shimmer 1.8s linear infinite',
        marquee: 'marquee 30s linear infinite',
        float: 'float 6s ease-in-out infinite',
        'pulse-lime': 'pulse-lime 1.2s cubic-bezier(0.22, 1, 0.36, 1) infinite',
      },
    },
  },
  plugins: [],
};
