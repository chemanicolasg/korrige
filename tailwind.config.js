/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Identidad visual: papel blanco, azul de bolígrafo y el rosa de las burbujas de la hoja
        // (los valores están en src/index.css como variables, para que cada organización ponga su color)
        brand: Object.fromEntries([50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((s) => [s, `rgb(var(--brand-${s}) / <alpha-value>)`])),
        bone: { 50: '#ffffff', 100: '#f8f7f3', 200: '#ece9e1', 300: '#dbd6ca', 400: '#a7a297' },
        ink: '#14161b',
        rose: { 100: '#fde8ef', 300: '#f3a3bd', 500: '#d6336c', 700: '#a8204f' },
      },
      fontFamily: {
        sans: ['"Archivo Variable"', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'Helvetica Neue', 'Arial', 'sans-serif'],
        serif: ['"Fraunces Variable"', 'Georgia', 'Cambria', 'serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
};
