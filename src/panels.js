import { belongs, options, symbolColor } from "./query.js";
import { prop, values } from "./dataset.js";

export const $ = (id) => document.getElementById(id);
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function block(root, title) {
  root.replaceChildren();
  const section = el("section", undefined, "block");
  section.append(el("h3", title));
  root.append(section);
  return section;
}
const estimateCount = dataset => dataset.data.features.reduce((count, f) => count + (f.properties?.["maptory:location"] === "estimated" ? 1 : 0), 0);

export function layerControls(project, setSourceVisibility, setLayerVisibility, setGroupVisibility, removeEstimates, setEstimateVisibility) {
  const root = $("layers");
  root.replaceChildren();
  // Workspace groups span sources, so they are toggled here, live, like any layer.
  const named = project.groups.map(group => ({
    group,
    members: project.sources.flatMap(source => source.dataset.layers.filter(layer => layer.group === group)),
  })).filter(entry => entry.members.length);
  if (named.length && setGroupVisibility) {
    const section = el("fieldset", undefined, "viewer-source");
    section.append(el("legend", "Groups"));
    for (const { group, members } of named) {
      const row = el("label", undefined, "option");
      const box = el("input");
      box.type = "checkbox";
      box.checked = members.some(layer => layer.visible !== false);
      box.ariaLabel = group + ": show the group";
      box.onchange = () => setGroupVisibility(group, box.checked);
      row.append(box, group);
      section.append(row);
    }
    root.append(section);
  }
  for (const source of project.sources) {
    const section = el("fieldset", undefined, "viewer-source");
    section.append(el("legend", source.dataset.title));
    function checkbox(text, checked, change) {
      const row = el("label", undefined, "option");
      const box = el("input");
      box.type = "checkbox";
      box.checked = checked;
      box.onchange = () => change(box.checked);
      row.append(box, text);
      return row;
    }
    const sourceToggle = checkbox("Show the source", source.visible !== false, visible =>
      setSourceVisibility(source.id, visible),
    );
    sourceToggle.querySelector("input").ariaLabel = source.dataset.title + ": show the source";
    section.append(sourceToggle);
    // Estimates inside ordinary layers (no separate estimate layer) get their own switch and removal.
    const estimates = estimateCount(source.dataset);
    if (estimates && !source.dataset.layers.some(layer => layer.id === "estimated")) {
      const toggle = checkbox(`Show estimated locations (${estimates.toLocaleString("en")})`, source.showEstimates !== false,
        visible => setEstimateVisibility?.(source.id, visible));
      toggle.insertBefore(legendSwatch({ symbol: "ring", color: "rgb(var(--ink-muted))" }), toggle.lastChild);
      section.append(toggle);
      if (removeEstimates) {
        const remove = el("button", "Remove the estimates", "link-button estimate-remove");
        remove.type = "button";
        remove.ariaLabel = `${source.dataset.title}: remove estimated locations`;
        remove.onclick = () => removeEstimates(source.id);
        section.append(remove);
      }
    }
    const groups = new Map();
    for (const layer of source.dataset.layers) {
      if (layer.group && !groups.has(layer.group)) {
        const group = el("fieldset");
        group.append(el("legend", layer.group));
        section.append(group);
        groups.set(layer.group, group);
      }
      const row = checkbox(layer.label, layer.visible !== false,
        visible => setLayerVisibility(source.id, layer.id, visible));
      row.insertBefore(legendSwatch(symbol(layer)), row.lastChild);
      (groups.get(layer.group) ?? section).append(row);
      if (layer.id === "estimated" && removeEstimates && source.dataset.metadata?.assistantEstimates?.length) {
        const remove = el("button", "Remove the estimates", "link-button estimate-remove");
        remove.type = "button";
        remove.ariaLabel = `${source.dataset.title}: remove estimated locations`;
        remove.onclick = () => removeEstimates(source.id);
        (groups.get(layer.group) ?? section).append(remove);
      }
    }
    root.append(section);
  }
}

export function controls(d, facets, refresh) {
  $("groups").replaceChildren();
  $("filters").replaceChildren();
  if (d.filters.length) {
    const filters = block($("filters"), "Filters");
    for (const f of d.filters) {
      const join = d.details.related?.find(j => j.field === f.field);
      if (join) {
        groupControls(d, f, join, facets, refresh);
        continue;
      }
      const row = el("label", undefined, "filter"),
        input = el("select");
      input.append(new Option("All", ""));
      for (const o of options(d, f)) input.append(new Option(o.label, o.value));
      input.value = facets.get(f.field)?.values().next().value ?? "";
      input.onchange = () => {
        if (input.value) facets.set(f.field, new Set([input.value]));
        else facets.delete(f.field);
        refresh();
      };
      const label = el("span", f.label);
      label.title = f.label;
      row.append(label, input);
      filters.append(row);
    }
  }
}

function symbol(layer) {
  return {
    label: layer.label,
    color: layer.style.color,
    symbol: layer.geometry === "Point" ? (layer.style.marker === "ring" ? "ring" : "dot") :
      layer.geometry === "Polygon" ? "area" : layer.style.dash ? "dash" : "line",
    opacity: layer.style.opacity,
  };
}

function legendSwatch(entry) {
  const swatch = el("span", undefined, "swatch " + entry.symbol);
  swatch.setAttribute("aria-hidden", "true");
  swatch.style.setProperty("--swatch", entry.color);
  swatch.style.opacity = entry.opacity ?? 1;
  return swatch;
}

export function workspaceLegend(project) {
  const root = $("legend");
  root.replaceChildren();
  const sources = project.sources.filter(source =>
    source.visible !== false && source.dataset.layers.some(layer => layer.visible !== false),
  );
  if (!sources.length) return;
  const legend = block(root, "Legend");
  for (const source of sources) {
    const d = source.dataset;
    const group = el("div", undefined, "legend-source");
    if (project.sources.length > 1) group.append(el("h4", d.title));
    for (const entry of d.legend ?? d.layers.map(symbol)) {
      const layer = d.layers.find(layer => layer.label === entry.label);
      if (layer?.visible === false) continue;
      const style = layer ? { ...entry, color: layer.style.color, opacity: layer.style.opacity } : entry;
      const row = el("div", undefined, "option");
      row.append(legendSwatch(style), entry.label);
      group.append(row);
    }
    if (source.showEstimates !== false && !d.layers.some(layer => layer.id === "estimated") && estimateCount(d)) {
      const row = el("div", undefined, "option");
      row.append(legendSwatch({ symbol: "ring", color: "rgb(var(--ink-muted))" }), "Estimated location (OpenStreetMap)");
      group.append(row);
    }
    legend.append(group);
  }
}
function groupControls(dataset, filter, join, facets, refresh) {
  const section = el("section", undefined, "block");
  const entries = options(dataset, filter);
  const records = dataset.records[join.table];
  const visible = new Set(facets.get(filter.field) ?? entries.map(o => o.value));
  const buttons = [];
  const search = el("input");
  search.type = "search";
  search.placeholder = filter.label + ": search";
  search.setAttribute("aria-label", search.placeholder);
  const actions = el("div", undefined, "group-actions");
  const rows = el("div", undefined, "group-list");
  function apply() {
    if (visible.size === entries.length) facets.delete(filter.field);
    else facets.set(filter.field, visible);
    for (const [key, button] of buttons) {
      button.setAttribute("aria-pressed", String(visible.has(key)));
    }
    refresh();
  }
  for (const [label, all] of [["Show all", true], ["Hide all", false]]) {
    const button = el("button", label);
    button.onclick = () => {
      visible.clear();
      if (all) entries.forEach(o => visible.add(o.value));
      apply();
    };
    actions.append(button);
  }
  for (const {value, label} of entries) {
    const record = prop(records, value);
    const title = record?.[join.titleField] || label;
    const button = el("button", undefined, "group-row");
    button.setAttribute("aria-label", value);
    button.setAttribute("aria-pressed", String(visible.has(value)));
    const dot = el("span", undefined, "group-color");
    if (/^#[0-9a-f]{6}$/i.test(record?.color)) dot.style.backgroundColor = record.color;
    const eye = document.createElementNS("http://www.w3.org/2000/svg","svg");
    eye.setAttribute("viewBox","0 0 24 24");
    eye.setAttribute("aria-hidden","true");
    eye.innerHTML = '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="m3 3 18 18"/>';
    button.append(dot, el("span", title), eye);
    button.onclick = () => {
      if (visible.has(value)) visible.delete(value); else visible.add(value);
      apply();
    };
    buttons.push([value, button]); rows.append(button);
  }
  search.oninput = () => {
    const q = search.value.trim().toLowerCase().replace(/\u0307/g, "");
    for (const [key, button] of buttons) button.hidden = !(key + " " + button.textContent).toLowerCase().replace(/\u0307/g, "").includes(q);
  };
  section.append(el("h3", filter.label), search, actions, rows);
  $("groups").append(section);
}
function content(value) {
  if (Array.isArray(value) && value.length === 1) return content(value[0]);
  if (Array.isArray(value)) {
    const ul = el("ul");
    for (const item of value) {
      const li = el("li");
      li.append(content(item));
      ul.append(li);
    }
    return ul;
  }
  if (value && typeof value === "object")
    return descriptions(
      value,
      Object.keys(value).map((field) => ({ field, label: field })),
    );
  return document.createTextNode(String(value ?? ""));
}
export function descriptions(object, fields) {
  const dl = el("dl");
  for (const { field, label } of fields) {
    const v = prop(object, field);
    if (v == null || v === "" || (Array.isArray(v) && !v.length)) continue;
    const dd = el("dd");
    dd.append(content(v));
    dl.append(el("dt", label), dd);
  }
  return dl;
}
export function details(d, f) {
  $("detail-title").textContent =
    prop(f.properties, d.details.titleField) || String(f.id);
  const target = $("fields");
  const { fields, visibleFields } = d.details;
  const shown = visibleFields ? fields.filter(field => visibleFields.includes(field.field)) : fields;
  target.replaceChildren(descriptions(f.properties, shown));
  // An assistant estimate says so above the fields, with where it came from.
  if (f.properties?.["maptory:location"] === "estimated") {
    const estimate = d.metadata?.assistantEstimates?.find(item => item.row === String(f.id));
    const note = el("p", undefined, "estimate-note");
    note.append(el("strong", "Estimated location"),
      document.createTextNode(` · source: OpenStreetMap${estimate ? ` (${estimate.candidate}) · ${estimate.label}` : ""}. ` +
        (estimate?.previous ? "The source data had only a rough location." : "The file has no location.")));
    target.prepend(note);
  }
  for (const join of d.details.related ?? []) {
    const keys = values(prop(f.properties, join.field));
    if (!keys.length) continue;
    target.append(el("h3", join.label));
    for (const key of keys) {
      const record = d.records[join.table][key],
        fold = el("details");
      fold.open = keys.length === 1;
      fold.append(
        el("summary", prop(record, join.titleField) ?? key),
        descriptions(record, join.fields),
      );
      target.append(fold);
    }
  }
  $("detail").hidden = false;
}
function resultLayer(d, f, enabled) {
  return d.layers.find(layer => (!enabled || enabled.has(layer.id)) && belongs(f, layer));
}
export function results(d, features, pick, enabled) {
  const list = $("list");
  list.replaceChildren();
  $("count").textContent =
    features.length.toLocaleString("en") +
    " / " +
    d.data.features.length.toLocaleString("en");
  if (!features.length) return;
  let offset = 0;
  function page() {
    for (const f of features.slice(offset, offset + 30)) {
      const title = prop(f.properties, d.details.titleField) || String(f.id);
      const b = el("button", undefined, "result");
      b.append(el("span", title, "result-title"));
      // Keep the accessible name the record title; the layer line is a visual cue.
      b.setAttribute("aria-label", String(title));
      const layer = resultLayer(d, f, enabled);
      if (layer) {
        const meta = el("span", undefined, "result-meta");
        const dot = el("span", undefined, "result-dot");
        dot.setAttribute("aria-hidden", "true");
        dot.style.setProperty("--swatch", symbolColor(f, layer.style));
        meta.append(dot, document.createTextNode(layer.label));
        b.append(meta);
      }
      b.onclick = () => pick(f);
      list.append(b);
    }
    offset += 30;
    if (offset < features.length) {
      const more = el("button", "Show more", "result");
      more.onclick = () => {
        more.remove();
        page();
      };
      list.append(more);
    }
  }
  page();
}
