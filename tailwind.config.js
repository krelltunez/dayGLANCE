import { SHORT_MAX_HEIGHT } from './src/utils/viewport.js';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        // dayGLANCE wordmark (Lora, self-hosted). Georgia/serif fallback
        // renders immediately while the woff2 loads (font-display: swap).
        brand: ['Lora', 'Georgia', 'Cambria', 'Times New Roman', 'serif'],
      },
      colors: {
        // dayGLANCE brand orange (the "GLANCE" in the wordmark).
        brand: '#fe8b00',
      },
    },
  },
  plugins: [
    require('tailwindcss-animate'),
    // `short:` is a viewport too short for the phone layout's usual chrome
    // (src/utils/viewport.js). A variant, not a `screens` entry: a raw screen
    // there would switch off Tailwind's own max-* variants.
    ({ addVariant }) => addVariant('short', `@media (max-height: ${SHORT_MAX_HEIGHT}px)`),
  ],
}
