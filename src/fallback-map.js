// Draw dataset geometry even when the browser cannot initialize a GL context.
const ns = "http://www.w3.org/2000/svg";
function element(tag, attributes = {}) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes))
    node.setAttribute(key, value);
  return node;
}
function project([lon, lat]) {
  const rad = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return [lon, (-180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + rad / 2))];
}
function path(points) {
  return points
    .map((point, i) => (i ? "L" : "M") + project(point).join(","))
    .join(" ");
}

export class FallbackMap {
  constructor(node, onPick) {
    this.svg = element("svg", {
      width: "100%",
      height: "100%",
      role: "img",
      "aria-label": "Data layers",
    });
    node.replaceChildren(this.svg);
    this.svg.onclick = (e) => {
      const key = e.target.closest("[data-key]")?.dataset.key;
      if (key !== undefined) onPick(key);
    };
  }
  setTheme() {
    this.drawSelection();
  }
  // The simple view has no camera to pan; fitting is explicit.
  reveal() {}
  select(feature) {
    this.selection = feature ?? null;
    this.drawSelection();
  }
  drawSelection() {
    this.svg.querySelector(".fallback-selection")?.remove();
    if (!this.selection) return;
    const group = element("g", { class: "fallback-selection", "pointer-events": "none" });
    const { type, coordinates } = this.selection.geometry;
    const color = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim().split(/\s+/).join(",");
    const stroke = color ? `rgb(${color})` : "#1f7a6d";
    for (const coords of type.startsWith("Multi") ? coordinates : [coordinates]) {
      let shape;
      if (type.endsWith("Point")) {
        const [cx, cy] = project(coords);
        shape = element("circle", { cx, cy, r: 0.01, fill: "none", stroke, "stroke-width": 2.5 });
        shape.dataset.radius = 11;
      } else {
        const rings = type.endsWith("Polygon") ? coords : [coords];
        shape = element("path", { d: rings.map(ring => path(ring)).join(" "), fill: "none", stroke, "stroke-width": 3, "stroke-linecap": "round", "stroke-linejoin": "round" });
      }
      shape.setAttribute("vector-effect", "non-scaling-stroke");
      group.append(shape);
    }
    this.svg.append(group);
    this.resizePoints();
  }
  captureViewport() {
    return this.svg.getAttribute("viewBox");
  }
  restoreViewport(viewBox) {
    if (viewBox === null) this.svg.removeAttribute("viewBox");
    else this.svg.setAttribute("viewBox", viewBox);
    this.resizePoints();
  }
  fit(features, duration = 0, padding = 0) {
    if (!features.length) return;
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity;
    function visit(coords) {
      if (Array.isArray(coords[0])) {
        coords.forEach(visit);
        return;
      }
      const [x, y] = project(coords);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    for (const f of features) visit(f.geometry.coordinates);
    const margin = Math.max(
      0.002,
      Math.max(right - left, bottom - top) * 0.05,
    );
    left -= margin;
    top -= margin;
    const width = right - left + margin,
      height = bottom - top + margin;
    // Keep the fitted content inside the part of the map not covered by panels.
    const rect = this.svg.getBoundingClientRect();
    const inset = typeof padding === "number"
      ? { top: padding, right: padding, bottom: padding, left: padding }
      : padding;
    const free = [rect.width - inset.left - inset.right, rect.height - inset.top - inset.bottom];
    if (rect.width > 0 && rect.height > 0 && free[0] > 0 && free[1] > 0) {
      const scale = Math.max(width / free[0], height / free[1]);
      const x = left - inset.left * scale - (free[0] * scale - width) / 2;
      const y = top - inset.top * scale - (free[1] * scale - height) / 2;
      this.svg.setAttribute("viewBox", [x, y, rect.width * scale, rect.height * scale].join(" "));
    } else {
      this.svg.setAttribute("viewBox", [left, top, width, height].join(" "));
    }
    this.resizePoints();
  }
  resizePoints() {
    const box = this.svg.viewBox.baseVal;
    if (!box.width) return;
    const rect = this.svg.getBoundingClientRect();
    const scale = Math.max(
      box.width / Math.max(rect.width, 1),
      box.height / Math.max(rect.height, 1),
    );
    for (const circle of this.svg.querySelectorAll("circle"))
      circle.setAttribute("r", scale * Number(circle.dataset.radius));
  }
  update(layers, collections) {
    const fragment = document.createDocumentFragment();
    for (const layer of layers)
      for (const f of collections.get(layer.id) || []) {
        const { type, coordinates } = f.geometry;
        const color = f.properties.color || layer.style.color;
        const { opacity, size, dash, marker } = layer.style;
        for (const coords of type.startsWith("Multi")
          ? coordinates
          : [coordinates]) {
          let shape;
          if (layer.geometry === "Point") {
            const [cx, cy] = project(coords);
            const ring = marker === "ring" || f.properties.estimated;
            shape = element("circle", ring ? {
              cx,
              cy,
              r: 0.01,
              fill: color,
              "fill-opacity": 0.12,
              stroke: color,
              "stroke-width": 2,
              "stroke-dasharray": "3 2",
              opacity: opacity ?? 1,
            } : {
              cx,
              cy,
              r: 0.01,
              fill: color,
              stroke: "white",
              "stroke-width": 1,
              opacity: opacity ?? 1,
            });
            shape.dataset.radius = size ?? (ring ? 6 : 5);
          } else if (layer.geometry === "Polygon") {
            shape = element("path", {
              d: coords.map((ring) => path(ring) + " Z").join(" "),
              fill: color,
              "fill-rule": "evenodd",
              "fill-opacity": opacity ?? 0.4,
              stroke: color,
              "stroke-width": 0.65,
            });
          } else {
            shape = element("path", {
              d: path(coords),
              fill: "none",
              stroke: color,
              "stroke-width": size ?? 3,
              "stroke-opacity": opacity ?? 1,
              "stroke-linecap": "round",
              "stroke-linejoin": "round",
              ...(dash && { "stroke-dasharray": dash.map(value => value * (size ?? 3)).join(" ") }),
            });
          }
          shape.setAttribute("vector-effect", "non-scaling-stroke");
          shape.dataset.key = f.properties.key;
          fragment.append(shape);
        }
      }
    this.svg.replaceChildren(fragment);
    this.drawSelection();
    this.resizePoints();
  }
}
