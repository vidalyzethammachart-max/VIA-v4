import defaultTheme from 'tailwindcss/defaultTheme'

// Soft UI palette (design Y): a soft blue-grey scale. 100 is the light page and
// raised surface colour, 950 the dark page, so every slate/gray class follows the theme.
const ink = {
  50: '#F4F7FB',
  100: '#E4EBF3',
  200: '#C9D4E2',
  300: '#A9B6C8',
  400: '#94A3B8',
  500: '#56667C',
  600: '#465871',
  700: '#333F52',
  800: '#2C3440',
  900: '#232A34',
  950: '#1D232C',
}

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#1F4E8C',
          dark: '#173C6C',
          light: '#8DBBF0',
        },
        field: '#0A2A55',
        tally: '#F2B632',
        slate: ink,
        gray: ink,
        // Pages use sky-* for links and accents in dark mode; point it at the brand blues.
        sky: {
          50: '#EEF5FF',
          100: '#DDEBFF',
          200: '#BBD6FF',
          300: '#8DBBFF',
          400: '#6FA8FF',
          500: '#3F86F0',
          600: '#2466C8',
          700: '#0F52A8',
          800: '#04418B',
          900: '#03356F',
          950: '#022552',
        },
      },
      fontFamily: {
        sans: ['Mitr', ...defaultTheme.fontFamily.sans],
        display: ['Mitr', ...defaultTheme.fontFamily.sans],
      },
      borderRadius: {
        lg: '12px',
        xl: '14px',
        '2xl': '16px',
        '3xl': '24px',
      },
      boxShadow: {
        neu: 'var(--neu-out)',
        'neu-sm': 'var(--neu-out-sm)',
        'neu-in': 'var(--neu-in)',
      },
    },
  },
  plugins: [],
}
