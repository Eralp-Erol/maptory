import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { bounds } from "./query.js";

// The dark basemap draws its place and water names in dark grey, which nearly vanishes on its own ground.
// Lift them to a readable grey with a dark halo; places outrank roads and water.
function brightenLabels(style) {
  for (const layer of style.layers ?? []) {
    if (layer.type !== "symbol" || !layer.layout?.["text-field"]) continue;
    const place = /place|country|state|city|town|village/.test(layer.id);
    layer.paint = {
      ...layer.paint,
      "text-color": place ? "#c9c9cf" : "#8e8e96",
      "text-halo-color": "rgba(10, 10, 11, 0.85)",
      "text-halo-width": 1.2,
    };
  }
  return style;
}
function background(dark) {
  return {
    version: 8,
    sources: {},
    layers: [
      {
        id: "paper",
        type: "background",
        paint: { "background-color": dark ? "#18191d" : "#f4f2ee" },
      },
    ],
  };
}
// Satellite imagery: Sentinel-2 cloudless by EOX. Free with this credit for non-commercial use; no key. It is a
// 10 m mosaic, sharp to about a town or district; nearer in, tiles are enlarged.
export const IMAGERY_YEAR = 2025;
const imagery = {
  type: "raster",
  tiles: [`https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-${IMAGERY_YEAR}_3857/default/g/{z}/{y}/{x}.jpg`],
  tileSize: 256,
  maxzoom: 15,
  attribution: `<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless ${IMAGERY_YEAR}</a> by EOX IT Services GmbH (contains modified Copernicus Sentinel data ${IMAGERY_YEAR})`,
};
function satellite(dark) {
  const style = background(dark);
  style.sources.imagery = imagery;
  style.layers.push({ id: "imagery", type: "raster", source: "imagery" });
  return style;
}
// Hybrid: the imagery under the basemap's names, main roads and borders. Areas and minor lines are dropped, roads
// turn to a faint white and names get a dark halo so they read on any ground.
function hybrid(style) {
  const kept = style.layers.filter(layer =>
    layer.type === "symbol" || (layer.type === "line" && /^(highway_(major|motorway)_inner|boundary)/.test(layer.id)));
  for (const layer of kept) {
    if (layer.type === "line" && layer.id.startsWith("highway"))
      layer.paint = { ...layer.paint, "line-color": "rgba(255, 255, 255, 0.45)" };
    if (layer.type === "symbol" && layer.layout?.["text-field"]) {
      const place = /place|country|state|city|town|village/.test(layer.id);
      layer.paint = { ...layer.paint, "text-color": place ? "#ffffff" : "#e4e4e8", "text-halo-color": "rgba(0, 0, 0, 0.75)", "text-halo-width": 1.4 };
    }
  }
  return {
    ...style,
    sources: { ...style.sources, imagery },
    layers: [{ id: "paper", type: "background", paint: { "background-color": "#18191d" } }, { id: "imagery", type: "raster", source: "imagery" }, ...kept],
  };
}
export const BASEMAPS = ["map", "satellite", "hybrid"];
const estimated = ["boolean", ["get", "estimated"], false];
function paint(layer) {
  const { opacity, dash, zoomSizes } = layer.style,
    color = ["get", "color"];
  const size = zoomSizes
    ? ["interpolate", ["linear"], ["zoom"], ...zoomSizes.flat()]
    : layer.style.size;
  // Estimated locations: a hollow ring in the layer colour, so they never read as the file's own pins.
  if (layer.geometry === "Point" && layer.style.marker === "ring")
    return {
      type: "circle",
      paint: {
        "circle-color": color,
        "circle-radius": size ?? 6,
        "circle-opacity": 0.12,
        "circle-stroke-color": color,
        "circle-stroke-width": 2.5,
        "circle-stroke-opacity": opacity ?? 1,
      },
    };
  if (layer.geometry === "Point")
    return {
      type: "circle",
      paint: {
        "circle-color": color,
        // Assistant estimates inside ordinary layers are drawn as rings, like the separate estimate layer.
        // Zoom expressions must stay outermost, so the estimate test sits inside each stop.
        "circle-radius": Array.isArray(size) ? size : ["case", estimated, (size ?? 5) + 1, size ?? 5],
        "circle-stroke-color": ["case", estimated, color, "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 4, ["case", estimated, 2.5, 0.2], 12, ["case", estimated, 2.5, 1.2]],
        "circle-opacity": ["case", estimated, 0.12, opacity ?? 1],
      },
    };
  if (layer.geometry === "Polygon")
    return {
      type: "fill",
      paint: {
        "fill-color": color,
        "fill-outline-color": color,
        "fill-opacity": opacity ?? 0.4,
      },
    };
  return {
    type: "line",
    layout: { "line-join": "round", "line-cap": "round" },
    paint: {
      "line-color": color,
      "line-width": size ?? 3,
      "line-opacity": opacity ?? 1,
      ...(dash && { "line-dasharray": dash }),
    },
  };
}
function accentColor() {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
  return value ? `rgb(${value.split(/\s+/).join(",")})` : "#1f7a6d";
}
const SELECTION = "maptory-selection";
const SELECTION_LAYERS = [
  { id: SELECTION + "-halo", type: "line", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-width": 10, "line-opacity": 0.28 } },
  { id: SELECTION + "-line", type: "line", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-width": 2.5 } },
  { id: SELECTION + "-point", type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 11, "circle-opacity": 0.18, "circle-stroke-width": 2.5 } },
];
const HOVER = "maptory-hover";
const HOVER_LAYERS = [
  { id: HOVER + "-line", type: "line", filter: ["!=", ["geometry-type"], "Point"], layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-width": 2, "line-opacity": 0.7 } },
  { id: HOVER + "-point", type: "circle", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 8, "circle-opacity": 0, "circle-stroke-width": 2, "circle-stroke-opacity": 0.8 } },
];
export class ViewerMap {
  constructor(node, onPick, onNotice, { dark = false, basemap = "map", onReady = () => {}, onPickMany = keys => onPick(keys[0]), onHover = () => {} } = {}) {
    this.onNotice = onNotice;
    this.layers = [];
    this.active = [];
    this.collections = new Map();
    this.selection = null;
    this.themeRequest = 0;
    this.ready = false;
    this.rebuild = true;
    this.map = new maplibregl.Map({
      container: node,
      style: background(false),
      center: [0, 0],
      zoom: 1,
      attributionControl: { compact: true },
    });
    this.map.addControl(
      new maplibregl.NavigationControl({ showCompass: false }),
      "top-right",
    );
    this.map.addControl(
      new maplibregl.ScaleControl({ unit: "metric" }),
      "bottom-left",
    );
    // The attribution starts folded to its (i) button: the credits are one tap away and the corner stays clear.
    const fold = () => {
      const attribution = node.querySelector(".maplibregl-ctrl-attrib.maplibregl-compact");
      if (!attribution) return;
      attribution.classList.remove("maplibregl-compact-show");
      attribution.removeAttribute("open");
      this.map.off("idle", fold);
    };
    this.map.on("idle", fold);
    this.map.once("load", onReady);
    this.map.on("style.load", () => {
      this.active = [];
      this.ready = true;
      this.rebuild = true;
      this.draw();
    });
    this.map.on("error", (event) => {
      if (event.sourceId && !event.sourceId.startsWith("maptory-"))
        onNotice("Some basemap tiles could not be loaded.");
    });
    // A small box around the pointer makes small points easy to hit; when several records sit there, the
    // caller gets them all (topmost first) and offers a choice.
    this.map.on("click", (e) => {
      const keys = this.keysAt(e.point);
      if (keys.length === 1) onPick(keys[0]);
      else if (keys.length > 1) onPickMany(keys);
    });
    this.map.on("mousemove", (e) => {
      const keys = this.keysAt(e.point, 3);
      this.map.getCanvas().style.cursor = keys.length ? "pointer" : "";
      const top = keys.length ? this.featureAt(e.point, keys[0]) : null;
      this.hover(top);
      onHover(keys, e.point);
    });
    this.map.getCanvas().addEventListener("mouseleave", () => {
      this.map.getCanvas().style.cursor = "";
      this.hover(null);
      onHover([], null);
    });
    this.dark = dark;
    this.basemap = BASEMAPS.includes(basemap) ? basemap : "map";
    this.setTheme(dark);
  }
  // The theme changes the plain map and the ground under the imagery; the basemap picks map, satellite or hybrid.
  setBasemap(basemap) {
    this.basemap = BASEMAPS.includes(basemap) ? basemap : "map";
    return this.setTheme(this.dark);
  }
  async setTheme(dark) {
    this.dark = dark;
    const request = ++this.themeRequest;
    let style;
    if (this.basemap === "satellite") style = satellite(dark);
    else try {
      // Hybrid takes its names from the dark style: light labels with a dark halo suit imagery.
      const res = await fetch(
        "https://tiles.openfreemap.org/styles/" + (dark || this.basemap === "hybrid" ? "dark" : "positron"),
        { signal: AbortSignal.timeout(9000) },
      );
      if (!res.ok) throw Error();
      style = await res.json();
      if (this.basemap === "hybrid") style = hybrid(style);
      else if (dark) brightenLabels(style);
    } catch {
      style = this.basemap === "hybrid" ? satellite(dark) : background(dark);
    }
    if (request !== this.themeRequest) return;
    this.onNotice(
      style.sources && Object.keys(style.sources).length
        ? ""
        : "The basemap is offline. Data layers still work.",
    );
    this.ready = false;
    this.map.setStyle(style, { diff: false });
  }
  rendered(point, pad) {
    const layers = this.active.filter((id) => this.map.getLayer(id));
    if (!layers.length) return [];
    const box = [[point.x - pad, point.y - pad], [point.x + pad, point.y + pad]];
    return this.map.queryRenderedFeatures(box, { layers });
  }
  // Unique record keys under the pointer, topmost first. Points win over lines and lines over areas, so a pin
  // on top of a country opens the pin instead of asking which of the two was meant.
  keysAt(point, pad = 6) {
    const hits = this.rendered(point, pad);
    const rank = (f) => (/Point/.test(f.geometry.type) ? 0 : /LineString/.test(f.geometry.type) ? 1 : 2);
    const best = Math.min(...hits.map(rank));
    // Areas are big targets: test them at the exact pointer, so a border between two never asks.
    let picked = hits.filter((f) => rank(f) === best);
    if (best === 2) picked = this.map.queryRenderedFeatures(point, { layers: this.active.filter((id) => this.map.getLayer(id)) }).filter((f) => rank(f) === 2);
    return [...new Set(picked.map((f) => f.properties.key))].slice(0, 12);
  }
  featureAt(point, key) {
    return this.rendered(point, 6).find((f) => f.properties.key === key) ?? null;
  }
  hover(feature) {
    const geometry = feature?.geometry ?? null;
    if (geometry === this.hovered) return;
    this.hovered = geometry;
    this.drawHover();
  }
  drawHover() {
    if (!this.ready) return;
    const data = { type: "FeatureCollection", features: this.hovered ? [{ type: "Feature", geometry: this.hovered, properties: {} }] : [] };
    const source = this.map.getSource(HOVER);
    if (source) source.setData(data);
    else this.map.addSource(HOVER, { type: "geojson", data });
    const color = accentColor();
    for (const layer of HOVER_LAYERS) {
      if (!this.map.getLayer(layer.id)) this.map.addLayer({ ...layer, source: HOVER });
      else this.map.moveLayer(layer.id);
      this.map.setPaintProperty(layer.id, layer.type === "circle" ? "circle-stroke-color" : "line-color", color);
    }
  }
  // Pans just enough to bring the features' centre out from under the floating panels.
  reveal(features, padding) {
    const box = bounds(features);
    if (!box) return;
    const { width, height } = this.map.getCanvas().getBoundingClientRect();
    const at = this.map.project([(box[0][0] + box[1][0]) / 2, (box[0][1] + box[1][1]) / 2]);
    const free = { left: padding.left, right: width - padding.right, top: padding.top, bottom: height - padding.bottom };
    if (free.right <= free.left || free.bottom <= free.top) return;
    if (at.x >= free.left && at.x <= free.right && at.y >= free.top && at.y <= free.bottom) return;
    const target = { x: Math.min(Math.max(at.x, free.left + 24), free.right - 24), y: Math.min(Math.max(at.y, free.top + 24), free.bottom - 24) };
    this.map.panBy([at.x - target.x, at.y - target.y], { duration: 250 });
  }
  update(layers, collections) {
    this.rebuild ||= this.layers !== layers;
    this.layers = layers;
    this.collections = collections;
    this.draw();
  }
  draw() {
    if (!this.ready) return;
    const ids = this.layers.map((_, i) => "maptory-" + i);
    if (this.rebuild)
      for (const id of this.active) {
        this.map.removeLayer(id);
        this.map.removeSource(id);
      }
    this.active = [];
    this.layers.forEach((layer, i) => {
      const id = ids[i],
        features = this.collections.get(layer.id);
      const data = { type: "FeatureCollection", features: features ?? [] };
      const source = this.map.getSource(id);
      if (source) source.setData(data);
      else {
        this.map.addSource(id, { type: "geojson", data });
        this.map.addLayer({ id, source: id, ...paint(layer) });
      }
      this.active.push(id);
    });
    this.rebuild = false;
    this.drawHover();
    this.drawSelection();
  }
  select(feature) {
    this.selection = feature ? { type: "Feature", geometry: feature.geometry, properties: {} } : null;
    this.drawSelection();
  }
  drawSelection() {
    if (!this.ready) return;
    const data = { type: "FeatureCollection", features: this.selection ? [this.selection] : [] };
    const source = this.map.getSource(SELECTION);
    if (source) source.setData(data);
    else this.map.addSource(SELECTION, { type: "geojson", data });
    const color = accentColor();
    for (const layer of SELECTION_LAYERS) {
      if (!this.map.getLayer(layer.id)) this.map.addLayer({ ...layer, source: SELECTION });
      else this.map.moveLayer(layer.id);
      const prefix = layer.type === "circle" ? "circle-" : "line-";
      this.map.setPaintProperty(layer.id, prefix + (layer.type === "circle" ? "stroke-color" : "color"), color);
      if (layer.type === "circle") this.map.setPaintProperty(layer.id, "circle-color", color);
    }
  }
  captureViewport() {
    this.map.stop();
    return {
      center: this.map.getCenter(),
      zoom: this.map.getZoom(),
      bearing: this.map.getBearing(),
      pitch: this.map.getPitch(),
      roll: this.map.getRoll(),
      padding: this.map.getPadding(),
    };
  }
  restoreViewport(viewport) {
    this.map.jumpTo(viewport);
  }
  fit(features, duration = 0, padding = 48) {
    const box = bounds(features);
    if (box) this.map.fitBounds(box, { padding, maxZoom: 14, duration });
  }
}
