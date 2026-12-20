import { belongs, options, symbolColor } from "./query.js";
import { prop, values } from "./dataset.js";
import { placeCard } from "./place-card.js";

export const $ = (id) => document.getElementById(id);
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export const estimateCount = dataset => dataset.data.features.reduce((count, f) => count + (f.properties?.["maptory:location"] === "estimated" ? 1 : 0), 0);

const EYE = '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>';
export function icon(paths) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = paths;
  return svg;
}
// A visibility switch: a real checkbox, drawn as an eye. Without text it is the eye alone, named by `name`.
export function eyeToggle(text, checked, change, name) {
  const row = el("label", undefined, "option eye-option");
  const box = el("input", undefined, "eye");
  box.type = "checkbox";
  box.checked = checked;
  if (name) box.ariaLabel = name;
  box.onchange = () => change(box.checked);
  const mark = el("span", undefined, "eye-mark");
  mark.append(icon(EYE + '<path class="slash" d="m3 3 18 18"/>'));
  row.append(box, mark);
  if (text instanceof Node) row.append(text);
  else if (text) row.append(el("span", text, "layer-name"));
  return row;
}
// Fields that make a readable colour key: two to twelve distinct short values on this layer's records.
export function colorFields(dataset, layer) {
  const found = new Map();
  let seen = 0;
  for (const feature of dataset.data.features) {
    if (!belongs(feature, layer)) continue;
    if (++seen > 5000) break;
    for (const [key, value] of Object.entries(feature.properties ?? {})) {
      if (key.startsWith("maptory:") || value == null || typeof value === "object") continue;
      const text = String(value);
      if (!text || text.length > 40) continue;
      let set = found.get(key);
      if (!set) found.set(key, set = new Set());
      if (set.size <= 12) set.add(text);
    }
  }
  return [...found].filter(([, set]) => set.size >= 2 && set.size <= 12).map(([key, set]) => ({ field: key, values: [...set].sort((a, b) => a.localeCompare(b)) }));
}
const DEFAULT_OPACITY = { Point: 1, LineString: 1, Polygon: 0.4 };
const DEFAULT_SIZE = { Point: 5, LineString: 2 };
const opened = new Set();
let controlCount = 0;
// Control ids restart with each render of the panel, so a re-render gives the same control the same id.
export function resetControlIds() {
  controlCount = 0;
}
export function categories(layer) {
  const { colorField, colors } = layer.style;
  return colorField && colors ? Object.entries(colors) : [];
}
export function styleOptions(source, layer, actions) {
  const { style, geometry } = layer;
  const box = el("div", undefined, "layer-options");
  const idBase = "layer-option-" + (++controlCount);
  function field(text, input) {
    input.id = idBase + "-" + box.children.length;
    input.dataset.focus = `${source.id}|${layer.id}|${text}`;
    const label = el("label", text);
    label.htmlFor = input.id;
    const row = el("div", undefined, "layer-field");
    row.append(label, input);
    box.append(row);
    return input;
  }
  const restyle = (change, final) => actions.restyle(source.id, layer.id, { ...style, ...change }, final);
  const ring = style.marker === "ring";
  if (!ring) {
    const by = field("Colour by", el("select"));
    by.append(new Option("One colour", ""));
    const choices = colorFields(source.dataset, layer);
    if (style.colorField && !choices.some(choice => choice.field === style.colorField))
      choices.unshift({ field: style.colorField, values: null });
    for (const choice of choices) by.append(new Option(choice.field, choice.field));
    by.value = style.colorField ?? "";
    by.onchange = () => {
      const choice = choices.find(item => item.field === by.value);
      if (!choice) {
        const { colorField, colors, ...rest } = style;
        actions.restyle(source.id, layer.id, rest, true, { legend: true });
      } else if (choice.values) {
        const colors = Object.fromEntries(choice.values.map((value, index) => [value, actions.palette(index)]));
        actions.restyle(source.id, layer.id, { ...style, colorField: choice.field, colors }, true, { legend: true });
      }
    };
  }
  if (!style.colorField || ring) {
    const color = field("Colour", el("input"));
    color.type = "color";
    color.value = style.color;
    color.oninput = () => restyle({ color: color.value }, false);
    color.onchange = () => actions.restyle(source.id, layer.id, { ...style, color: color.value }, true, { legend: true });
  }
  const opacity = field("Opacity", el("input"));
  opacity.type = "range";
  opacity.min = 0.05;
  opacity.max = 1;
  opacity.step = 0.05;
  opacity.value = style.opacity ?? DEFAULT_OPACITY[geometry];
  opacity.oninput = () => restyle({ opacity: opacity.valueAsNumber }, false);
  opacity.onchange = () => restyle({ opacity: opacity.valueAsNumber }, true);
  if (geometry !== "Polygon" && !style.zoomSizes) {
    const size = field(geometry === "Point" ? "Point size" : "Line width", el("input"));
    size.type = "range";
    size.min = 1;
    size.max = 24;
    size.step = 1;
    size.value = style.size ?? DEFAULT_SIZE[geometry];
    size.oninput = () => restyle({ size: size.valueAsNumber }, false);
    size.onchange = () => restyle({ size: size.valueAsNumber }, true);
  }
  const buttons = el("div", undefined, "layer-actions");
  for (const [text, run, name] of [
    ["Zoom to", () => actions.zoomTo(source.id, layer.id), `${layer.label}: zoom to the layer`],
    ["Move up", () => actions.move(source.id, layer.id, 1), `${layer.label}: draw above the next layer`],
    ["Move down", () => actions.move(source.id, layer.id, -1), `${layer.label}: draw below the previous layer`],
  ]) {
    const button = el("button", text, "link-button");
    button.type = "button";
    button.ariaLabel = name;
    button.dataset.focus = `${source.id}|${layer.id}|${text}`;
    button.onclick = run;
    buttons.append(button);
  }
  box.append(buttons);
  return box;
}
// A ⋯ button opens its options as a popover over the map, beside the panel. On a phone it rises from above
// the dock instead. Open popovers survive the panel's re-renders, so a slider can be dragged and let go.
const compactPopovers = matchMedia("(max-width: 700px)");
let shown = null;
export function placeOptions() {
  if (!shown?.panel.isConnected || !shown.panel.matches(":popover-open")) return;
  const { panel, button } = shown;
  if (compactPopovers.matches) {
    panel.style.left = panel.style.top = "";
    return;
  }
  const side = button.closest("#explorer")?.getBoundingClientRect() ?? button.getBoundingClientRect();
  if (!button.isConnected) return;
  const anchor = button.getBoundingClientRect();
  const dock = document.querySelector(".shell-dock")?.getBoundingClientRect();
  const floor = (dock?.top ?? innerHeight) - 8;
  panel.style.left = Math.min(side.right + 8, innerWidth - panel.offsetWidth - 8) + "px";
  panel.style.top = Math.max(8, Math.min(anchor.top - 6, floor - panel.offsetHeight)) + "px";
}
addEventListener("resize", placeOptions);
compactPopovers.addEventListener("change", placeOptions);
export function disclosure(key, name, panel, title) {
  const button = el("button", undefined, "shell-icon-button layer-more");
  button.dataset.focus = "more|" + key;
  button.type = "button";
  button.ariaLabel = name;
  button.append(icon('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'));
  panel.id = "layer-panel-" + (++controlCount);
  panel.popover = "auto";
  panel.setAttribute("role", "dialog");
  panel.ariaLabel = name;
  const head = el("div", undefined, "layer-options-head");
  const close = el("button", "×", "shell-icon-button");
  close.type = "button";
  close.ariaLabel = "Close";
  close.onclick = () => {
    panel.hidePopover();
    button.focus();
  };
  head.append(el("strong", title), close);
  panel.prepend(head);
  button.popoverTargetElement = panel;
  button.setAttribute("aria-controls", panel.id);
  button.setAttribute("aria-expanded", "false");
  // beforetoggle runs at once, so a re-render right after the click still knows the popover is open. Removing
  // an open popover from the page fires neither event, which keeps it in the set for the next render.
  panel.addEventListener("beforetoggle", event => {
    if (!panel.isConnected) return;
    if (event.newState === "open") {
      opened.clear();
      opened.add(key);
    } else {
      opened.delete(key);
    }
  });
  panel.addEventListener("toggle", event => {
    if (!panel.isConnected) return;
    const open = event.newState === "open";
    button.setAttribute("aria-expanded", String(open));
    if (open) {
      shown = { panel, button };
      placeOptions();
    } else if (shown?.panel === panel) {
      shown = null;
    }
  });
  // Reopen after a re-render once the new popover is in the document.
  if (opened.has(key)) queueMicrotask(() => {
    if (!panel.isConnected || panel.matches(":popover-open")) return;
    panel.showPopover();
  });
  return button;
}

// Filters for one source, shown on its open layer: the package's own filter fields, then short categorical fields
// of the layer. A joined field (such as a line with its own record) gets a searchable list instead of a menu.
export function filterFields(d, layer) {
  const fields = [...d.filters];
  if (layer) for (const { field } of colorFields(d, layer))
    if (!fields.some(f => f.field === field) && fields.length < 8) fields.push({ field, label: field });
  return fields;
}
export function filterControls(container, groupsContainer, d, layer, facets, refresh) {
  container.replaceChildren();
  groupsContainer.replaceChildren();
  const fields = filterFields(d, layer);
  if (!fields.length) return;
  const filters = el("section", undefined, "block");
  filters.append(el("h3", "Filters"));
  for (const f of fields) {
    const join = d.details.related?.find(j => j.field === f.field);
    if (join) {
      groupControls(groupsContainer, d, f, join, facets, refresh);
      continue;
    }
    const row = el("label", undefined, "filter"),
      input = el("select");
    input.dataset.focus = `filter|${d.id}|${f.field}`;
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
  if (filters.childElementCount > 1) container.append(filters);
}

export function symbol(layer) {
  return {
    label: layer.label,
    color: layer.style.color,
    symbol: layer.geometry === "Point" ? (layer.style.marker === "ring" ? "ring" : "dot") :
      layer.geometry === "Polygon" ? "area" : layer.style.dash ? "dash" : "line",
    opacity: layer.style.opacity,
  };
}

export function legendSwatch(entry) {
  const swatch = el("span", undefined, "swatch " + entry.symbol);
  swatch.setAttribute("aria-hidden", "true");
  swatch.style.setProperty("--swatch", entry.color);
  swatch.style.opacity = entry.opacity ?? 1;
  return swatch;
}

const groupSearches = new Map();
function groupControls(root, dataset, filter, join, facets, refresh) {
  const section = el("section", undefined, "block");
  const entries = options(dataset, filter);
  const records = dataset.records[join.table];
  const visible = new Set(facets.get(filter.field) ?? entries.map(o => o.value));
  const buttons = [];
  const search = el("input");
  search.type = "search";
  // The panel is drawn again after each change; the typed text and the focused row carry over.
  search.dataset.focus = `group-search|${dataset.id}|${filter.field}`;
  search.value = groupSearches.get(search.dataset.focus) ?? "";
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
    button.dataset.focus = `group|${dataset.id}|${filter.field}|${value}`;
    button.setAttribute("aria-label", String(title));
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
    groupSearches.set(search.dataset.focus, search.value);
    const q = search.value.trim().toLowerCase().replace(/\u0307/g, "");
    for (const [key, button] of buttons) button.hidden = !(key + " " + button.textContent).toLowerCase().replace(/\u0307/g, "").includes(q);
  };
  if (search.value) search.oninput();
  section.append(el("h3", filter.label), search, actions, rows);
  root.append(section);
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
  // Large whole numbers get thousands separators; smaller ones (years, codes) and decimals stay as written.
  if (typeof value === "number" && Number.isInteger(value) && Math.abs(value) >= 10000)
    return document.createTextNode(value.toLocaleString("en"));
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
const CARD_ICONS = {
  star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11A6.5 6.5 0 0 1 18.5 10c0 5.4-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  website: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.4 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.4-3.5-8.5s1-5.9 3.5-8.5Z"/>',
  phone: '<path d="M5 4h3.5l1.5 4-2 1.5a10 10 0 0 0 6.5 6.5l1.5-2 4 1.5V19a1.5 1.5 0 0 1-1.6 1.5A15.5 15.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4Z"/>',
  email: '<rect x="3.5" y="5.5" width="17" height="13" rx="1.5"/><path d="m4 7 8 6 8-6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  map: '<path d="m3.5 6.5 5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13"/>',
};
const FACTS_SHOWN = 6;
// The card for one record: header facts, picture, description, address, links, then the other fields.
function cardElement(d, f, card, layer) {
  const box = el("div", undefined, "place-card");
  const meta = el("p", undefined, "place-meta");
  if (layer) {
    const dot = el("span", undefined, "place-dot");
    dot.style.background = symbolColor(f, layer.style);
    dot.setAttribute("aria-hidden", "true");
    meta.append(dot, el("span", layer.label, "place-layer"));
  }
  if (card.rating) {
    const rating = el("span", undefined, "place-rating");
    rating.append(icon(CARD_ICONS.star), el("strong", card.rating.score.toLocaleString("en")), ` / ${card.rating.scale}`);
    if (card.reviews != null) rating.append(el("span", ` (${card.reviews.toLocaleString("en")})`, "sub"));
    rating.ariaLabel = `Rated ${card.rating.score} out of ${card.rating.scale}` + (card.reviews != null ? `, ${card.reviews} reviews` : "");
    meta.append(rating);
  } else if (card.reviews != null) meta.append(el("span", `${card.reviews.toLocaleString("en")} reviews`, "sub"));
  if (card.price) meta.append(el("span", card.price, "place-price"));
  if (meta.children.length) box.append(meta);
  if (card.chips.length) {
    const chips = el("ul", undefined, "place-chips");
    chips.ariaLabel = "Categories";
    for (const chip of card.chips) {
      const item = el("li", chip.text, "place-chip");
      if (chip.color) item.style.setProperty("--chip", chip.color);
      chips.append(item);
    }
    box.append(chips);
  }
  if (card.image) {
    // Loaded from the record's own site, without a referrer. The frame stays hidden until a real picture has
    // loaded: one that fails, never arrives or is a tiny placeholder or tracking pixel shows nothing at all.
    const figure = el("figure", undefined, "place-image");
    figure.hidden = true;
    const img = el("img");
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.alt = card.title;
    img.onerror = () => figure.remove();
    img.onload = () => {
      if (img.naturalWidth < 48 || img.naturalHeight < 48) figure.remove();
      else figure.hidden = false;
    };
    img.src = card.image;
    figure.append(img);
    box.append(figure);
  }
  if (card.description) {
    const description = el("p", card.description, "place-description");
    box.append(description);
    if (card.description.length > 260 || card.description.split("\n").length > 4) {
      description.classList.add("clamped");
      const more = el("button", "More", "link-button place-more");
      more.type = "button";
      more.setAttribute("aria-expanded", "false");
      more.onclick = () => {
        const open = description.classList.toggle("clamped") === false;
        more.textContent = open ? "Less" : "More";
        more.setAttribute("aria-expanded", String(open));
      };
      box.append(more);
    }
  }
  const row = (iconPaths, nodes, cls) => {
    const line = el("div", undefined, "place-row " + cls);
    const body = el("div");
    body.append(...nodes);
    line.append(icon(iconPaths), body);
    return line;
  };
  if (card.address.length) box.append(row(CARD_ICONS.pin, card.address.map(line => el("span", line)), "place-address"));
  if (card.hours) box.append(row(CARD_ICONS.clock, [el("span", card.hours)], "place-hours"));
  const links = [...card.links, ...(card.osm ? [{ kind: "map", label: "OpenStreetMap", href: card.osm }] : [])];
  if (links.length) {
    const list = el("ul", undefined, "place-links");
    for (const link of links) {
      const a = el("a");
      a.href = link.href;
      if (/^https?:/.test(link.href)) { a.target = "_blank"; a.rel = "noopener noreferrer"; }
      a.append(icon(CARD_ICONS[link.kind] ?? CARD_ICONS.link), el("span", link.label));
      const item = el("li");
      item.append(a);
      list.append(item);
    }
    box.append(list);
  }
  if (card.facts.length) {
    // Short records show every row; long ones keep the first few in view and the rest one click away.
    const head = card.facts.length > FACTS_SHOWN + 2 ? card.facts.slice(0, FACTS_SHOWN) : card.facts;
    box.append(descriptions(f.properties, head));
    const rest = card.facts.slice(head.length);
    if (rest.length) {
      const fold = el("details", undefined, "place-more-details");
      fold.append(el("summary", `More details (${rest.length})`), descriptions(f.properties, rest));
      box.append(fold);
    }
  }
  return box;
}
export function details(d, f) {
  const { fields, visibleFields } = d.details;
  const shown = visibleFields ? fields.filter(field => visibleFields.includes(field.field)) : fields;
  const layer = resultLayer(d, f);
  const card = placeCard(d, f, shown, layer);
  const heading = $("detail-title");
  heading.replaceChildren();
  if (card.rank != null) {
    const badge = el("span", `N° ${card.rank}`, "place-rank");
    badge.ariaLabel = `Number ${card.rank}`;
    heading.append(badge, " ");
  }
  heading.append(card.title);
  const target = $("fields");
  target.replaceChildren(cardElement(d, f, card, layer));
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
export function resultLayer(d, f, enabled) {
  return d.layers.find(layer => (!enabled || enabled.has(layer.id)) && belongs(f, layer));
}
