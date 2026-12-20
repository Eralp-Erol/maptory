import { defineConfig } from "vite";
import { readFile } from "node:fs/promises";
import { claudeBridge } from "./tools/claude-bridge.mjs";
import { readTailnet } from "./tools/tailnet.mjs";

const showcaseAssets = [
  "mark.svg",
  "manifest.webmanifest",
  "apple-touch-icon.png",
  "icon-192.png",
  "icon-512.png",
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
} : devConfig());

// `npm run serve:tailnet` sets MAPTORY_TAILNET=1: the dev server then accepts this computer's own tailnet name as a
// host (Tailscale Serve, tailnet only, never Funnel) and the assistant answers its owner there too.
function devConfig() {
  const tailnet = process.env.MAPTORY_TAILNET === "1" ? readTailnet() : null;
  return {
    plugins: [claudeBridge({ tailnet })],
    server: { allowedHosts: tailnet?.host ? [tailnet.host] : [] },
  };
}
