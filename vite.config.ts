import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const kit = path.resolve(root, "src/kit.tsx");

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "grok/canvas": kit,
      "@grok/canvas": kit,
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
});
