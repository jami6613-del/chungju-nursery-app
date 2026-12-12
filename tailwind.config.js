/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: "#2556ac",
          dark: "#183d83",
        },
        // Keep the existing utility names shared by forms, dialogs and document screens.
        autumn: {
          canvas: "#e7f2ff",
          surface: "#fcfeff",
          soft: "#e0edfc",
          muted: "#cedff3",
          hover: "#bed7f4",
          sand: "#c4dcf7",
          taupe: "#5876a0",
          ink: "#14294b",
          body: "#2b4568",
          secondary: "#455f80",
          border: "#b5cdec",
          line: "#83a5d1",
          shadow: "#183d6b",
          overlay: "#0c1c39",
        },
        // Keep the existing categories distinct from the four production stages.
        emerald: { 100: "#d8f7eb", 200: "#bbe8da", 300: "#8ddac5", 400: "#50bda7", 500: "#23917f", 600: "#087467", 700: "#0a6059", 800: "#084f4d", 950: "#063330" },
        sky: { 100: "#d6edff", 200: "#b8dcff", 300: "#8dc7fa", 400: "#59aae9", 500: "#3285c5", 600: "#2167a7", 700: "#184e90", 800: "#153f78", 950: "#10284b" },
        violet: { 100: "#eee7ff", 200: "#dbd0fe", 300: "#c0b0f1", 400: "#ac93ea", 500: "#8766cd", 600: "#7050b1", 700: "#543a92", 800: "#442e76", 950: "#2d1b52" },
        lime: { 100: "#eaf6db", 200: "#d5edba", 300: "#bfdf9a", 400: "#a9d77f", 500: "#86bd60", 600: "#5b823a", 700: "#426529", 800: "#345120", 950: "#172b11" },
        pink: { 100: "#ffecf0", 200: "#f8d3e0", 300: "#efacc3", 400: "#ef8eac", 500: "#cd5d85", 600: "#ae3d67", 700: "#923050", 800: "#762244", 950: "#44152e" },
        amber: { 100: "#fff0cd", 200: "#ffe0a5", 300: "#facc7d", 400: "#f8b449", 500: "#d18a26", 600: "#995512", 700: "#854610", 800: "#713b12", 950: "#411e07" },
      },
    },
  },
  plugins: [],
};
