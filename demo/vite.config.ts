import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "path"

// Standalone demo of the overlay UI with mocked Chrome APIs, host pages and AI responses.
// Run with: pnpm demo
export default defineConfig({
  root: resolve(__dirname),
  plugins: [react()],
  resolve: { alias: { "@": resolve(__dirname, "..") } },
  css: { postcss: resolve(__dirname, "..") },
  build: { outDir: resolve(__dirname, "../dist-demo"), emptyOutDir: true },
})
