import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// API routes the dev server forwards to the Node API on :3000 (`npm run dev`).
const api = "http://localhost:3000";

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: {
    proxy: {
      "^/ask(/|$)": api,
      "^/index(/|$)": api, // regex, so /index.html is NOT proxied
      "^/me$": api,
      "^/documents(/|$)": api,
      "^/health$": api,
    },
  },
});
