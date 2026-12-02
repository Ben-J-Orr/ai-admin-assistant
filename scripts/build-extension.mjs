import { build } from "vite"
import react from "@vitejs/plugin-react"
import { resolve, dirname } from "path"
import { fileURLToPath } from "url"
import { copyFileSync, mkdirSync, existsSync, readdirSync } from "fs"

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, "..")
const distDir = resolve(rootDir, "dist")

// Ensure dist directory exists
if (!existsSync(distDir)) {
  mkdirSync(distDir, { recursive: true })
}

// Build content script (IIFE format, simple loader)
console.log("Building content script...")
await build({
  configFile: false,
  plugins: [react()],
  resolve: {
    alias: {
      "@": rootDir,
    },
  },
  build: {
    outDir: distDir,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        content: resolve(rootDir, "src/content.tsx"),
      },
      output: {
        format: "iife",
        entryFileNames: "[name].js",
        inlineDynamicImports: true,
      },
    },
    cssCodeSplit: false,
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
})

// Build overlay iframe page
console.log("Building overlay page...")
await build({
  configFile: false,
  plugins: [react()],
  resolve: {
    alias: {
      "@": rootDir,
    },
  },
  root: rootDir,
  build: {
    outDir: distDir,
    emptyOutDir: false,
    rollupOptions: {
      input: {
        overlay: resolve(rootDir, "overlay.html"),
      },
      output: {
        format: "es",
        entryFileNames: "[name].js",
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith(".css")) {
            return "overlay.css"
          }
          return "assets/[name]-[hash][extname]"
        },
        inlineDynamicImports: true,
      },
    },
    cssCodeSplit: false,
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
})

// Build background script
console.log("Building background script...")
await build({
  configFile: false,
  build: {
    outDir: distDir,
    emptyOutDir: false,
    rollupOptions: {
      input: {
        background: resolve(rootDir, "src/background.ts"),
      },
      output: {
        format: "es",
        entryFileNames: "[name].js",
      },
    },
    cssCodeSplit: false,
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
})

// Build popup
console.log("Building popup...")
await build({
  configFile: false,
  plugins: [react()],
  resolve: {
    alias: {
      "@": rootDir,
    },
  },
  root: rootDir,
  build: {
    outDir: distDir,
    emptyOutDir: false,
    rollupOptions: {
      input: {
        popup: resolve(rootDir, "popup.html"),
      },
      output: {
        format: "es",
        entryFileNames: "[name].js",
        inlineDynamicImports: true,
      },
    },
    cssCodeSplit: false,
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
})

// Copy assets
console.log("Copying assets...")
const iconsDir = resolve(distDir, "icons")
if (!existsSync(iconsDir)) {
  mkdirSync(iconsDir, { recursive: true })
}

// Copy manifest.json
copyFileSync(resolve(rootDir, "manifest.json"), resolve(distDir, "manifest.json"))

// Copy icons from public folder
const publicDir = resolve(rootDir, "public")
const iconFiles = readdirSync(publicDir).filter(
  (f) => f.endsWith(".png") || f.endsWith(".svg")
)

for (const file of iconFiles) {
  copyFileSync(resolve(publicDir, file), resolve(iconsDir, file))
}

// Copy pdf.js worker file
const pdfWorkerSrc = resolve(rootDir, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs")
if (existsSync(pdfWorkerSrc)) {
  copyFileSync(pdfWorkerSrc, resolve(distDir, "pdf.worker.min.mjs"))
  console.log("✓ Copied pdf.js worker")
}

console.log("✓ Extension built successfully!")
