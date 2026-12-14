/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "#0A0D13",
        panel: "#111724",
        panel2: "#0D1320",
        border: "#1E2A3C",
        ink: "#D6DEEA",
        muted: "#8793A6",
        accent: "#3DA9FC",
        ok: "#3FB97A",
        bad: "#F0555B",
        warn: "#E3B341",
      },
      fontFamily: {
        sans: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
