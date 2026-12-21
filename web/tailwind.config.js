/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0e0e10",
        panel: "#17171a",
        panel2: "#1c1c1f",
        border: "#ffffff14",
        ink: "#ededed",
        muted: "#8b8b92",
        accent: "#5aa2ff",
        ok: "#3ecf8e",
        bad: "#ff6b6b",
        warn: "#e3b341",
      },
      fontFamily: {
        sans: ["Geist", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["Geist Mono", "ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
