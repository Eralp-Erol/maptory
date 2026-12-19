import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { bounds } from "./query.js";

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
export class ViewerMap {
  constructor(node, onPick, onNotice) {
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
    this.map.on("click", (e) => {
      const layers = this.active.filter((id) => this.map.getLayer(id));
      if (layers.length) {
        const f = this.map.queryRenderedFeatures(e.point, { layers })[0];
        if (f) onPick(f.properties.key);
      }
    });
    this.setTheme(false);
  }
  async setTheme(dark) {
    const request = ++this.themeRequest;
    let style;
    try {
      const res = await fetch(
        "https://tiles.openfreemap.org/styles/" + (dark ? "dark" : "positron"),
        { signal: AbortSignal.timeout(9000) },
      );
      if (!res.ok) throw Error();
      style = await res.json();
    } catch {
      style = background(dark);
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
