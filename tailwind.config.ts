import type { Config } from 'tailwindcss'
import typography from '@tailwindcss/typography'

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/lib/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        // ── Neubrutalism palette (fixed system colors) ──
        white: '#FFFFFF',
        'light-gray': '#DDDDDD',
        gray: '#D9D9D9',
        'off-white': '#F9F5F2',          // parchment
        'dark-gray': '#242423',
        black: '#000000',
        pink: '#FE92EA',                 // pink
        'bright-yellow': '#E7F192',      // lime cream
        'golden-yellow': '#FED238',      // golden pollen
        red: '#DC341E',
        teal: '#29A68D',
        'light-blue': '#8F9BFF',
        'brick-red': '#9E322D',
        lavender: '#C6A2FF',             // mauve
        // ── Semantic aliases ──
        bg: '#F9F5F2',
        ink: '#000000',
        text: '#242423',
        dim: '#6B6A66',
        // ── Legacy alias (pending redesign of remaining pages) ──
        amber: '#FED238',
      },
      fontFamily: {
        urbanist: ['Manrope', 'sans-serif'],
        bricolage: ['"Bricolage Grotesque"', 'sans-serif'],
        sans: ['Manrope', 'sans-serif'],
      },
      boxShadow: {
        nb: '4px 4px 0 #000000',
        'nb-sm': '2px 2px 0 #000000',
        'nb-lg': '6px 6px 0 #000000',
        'nb-xl': '8px 8px 0 #000000',
        'nb-hover': '7px 7px 0 #000000',
      },
      animation: {
        'fade-up': 'fadeUp 0.7s cubic-bezier(0.25, 1, 0.5, 1) both',
        'fade-in': 'fadeIn 0.3s cubic-bezier(0.25, 1, 0.5, 1) both',
        'slide-down': 'slideDown 0.3s cubic-bezier(0.25, 1, 0.5, 1) both',
        'pop-in': 'popIn 0.3s cubic-bezier(0.25, 1, 0.5, 1) forwards',
      },
      keyframes: {
        fadeUp: {
          from: { opacity: '0', transform: 'translateY(20px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        slideDown: {
          from: { opacity: '0', transform: 'translateY(-10px) scale(0.98)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        popIn: {
          from: { transform: 'scale(0.95)', opacity: '0' },
          to: { transform: 'scale(1)', opacity: '1' },
        },
      },
    },
  },
  plugins: [typography],
}

export default config
