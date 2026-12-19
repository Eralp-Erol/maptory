import { defineConfig } from "vite";
import { readFile } from "node:fs/promises";
import { claudeBridge } from "./tools/claude-bridge.mjs";

const showcaseAssets = [
  "mark.svg",
  "demos/world-countries.maptory.json",
  "demos/world-cities.maptory.json",
  "demos/nyc-subway.maptory.json",
  "demos/berlin-vegan.maptory.json",
  "demos/tokyo-ramen.maptory.json",
];

export default defineConfig(({ mode }) => mode === "showcase" ? {
  publicDir: false,
  build: { outDir: "dist-showcase" },
  plugins: [{
    name: "maptory-showcase-assets",
    async generateBundle() {
      for (const fileName of showcaseAssets) {
        const source = await readFile(new URL("./public/" + fileName, import.meta.url));
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  }],
} : { plugins: [claudeBridge()] });
