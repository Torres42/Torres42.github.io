// Theme copied from the research portal's tailwind.config.ts so this page matches it exactly.
// Rebuild compare.css after changing classes in index.html (see README.md).
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#eef1fb", 100: "#d6dcf4", 200: "#AFC7FF", 300: "#849de6", 400: "#5d7ad5",
          500: "#31459C", 600: "#2a3c88", 700: "#1B2A63", 800: "#15225a", 900: "#0e1840", 950: "#080f2a",
        },
        accent: { DEFAULT: "#E2B23A", hover: "#C99F33", light: "#fdf3d7" },
        surface: { DEFAULT: "#f1f5f8", card: "#ffffff", border: "#e0e4ec", muted: "#6A6F7D", dark: "#222222" },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "Montserrat", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "JetBrains Mono", "monospace"],
      },
      boxShadow: {
        card: "0 2px 8px rgba(0, 0, 0, 0.08)",
        "card-hover": "0 4px 12px rgba(0, 0, 0, 0.12)",
      },
    },
  },
  plugins: [],
};
