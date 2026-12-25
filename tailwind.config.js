import defaultTheme from 'tailwindcss/defaultTheme'

// Viewfinder palette: a cool, blue-tinted neutral scale so every slate/gray class
// in the app picks up the brand without touching each page.
const ink = {
  50: '#F5F8FC',
  100: '#EAF0F7',
  200: '#D3DCE7',
  300: '#B4C2D4',
  400: '#8C9DB4',
  500: '#5F7389',
  600: '#4A5E78',
  700: '#34475F',
  800: '#1A3050',
  900: '#0B2242',
  950: '#061226',
}

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#04418b',
          dark: '#022E66',
          light: '#6FA8FF',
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
        sans: ['"IBM Plex Sans Thai"', ...defaultTheme.fontFamily.sans],
        display: ['"Bai Jamjuree"', '"IBM Plex Sans Thai"', ...defaultTheme.fontFamily.sans],
      },
      borderRadius: {
        lg: '6px',
        xl: '8px',
        '2xl': '10px',
        '3xl': '14px',
      },
    },
  },
  plugins: [],
}
