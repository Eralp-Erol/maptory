// The Layers panel: one list of sources (a source is one data set) with their layers. Sources come as collapsed
// rows, so thirty of them still fit; one source and one of its layers are open at a time, and the open layer shows
// its legend and filters. Sources can be gathered in folders, which collapse, hide and move as one. A search finds
// layers by name and records across every layer, grouped by layer.
import { belongs, fold, symbolColor } from "./query.js";
import { prop } from "./dataset.js";
import {
  $, categories, disclosure, estimateCount, eyeToggle, filterControls, filterFields, icon, legendSwatch,
  resetControlIds, resultLayer, styleOptions, symbol,
} from "./panels.js";
import { fillMenu, showMenu } from "./menu.js";

export const ICONS = {
  chevron: '<path d="m9 6 6 6-6 6"/>',
  filter: '<path d="M4 5h16l-6 7.5V19l-4 1v-7.5z"/>',
  grip: '<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
  more: '<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  solo: '<circle cx="12" cy="12" r="3"/><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/>',
  zoom: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4-4M8.5 11h5M11 8.5v5"/>',
  expand: '<path d="m7 10 5 5 5-5"/>',
  collapse: '<path d="m7 14 5-5 5 5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
  rows: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/>',
  folderAdd: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/><path d="M12 11v5M9.5 13.5h5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
  folderOut: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5Z"/><path d="M9.5 13.5h5"/>',
};
// A line icon in the interface's stroke.
export function svg(paths) {
  const node = icon(paths);
  for (const [name, value] of Object.entries({ fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round" }))
    node.setAttribute(name, value);
  return node;
}
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, cls, name) {
  const node = el("button", text, cls);
  node.type = "button";
  if (name) node.ariaLabel = name;
  return node;
}
const plural = (count, one, many = one + "s") => `${count.toLocaleString("en")} ${count === 1 ? one : many}`;

// A source counts as visible when it and at least one of its layers are switched on.
export const sourceVisible = source => source.visible !== false && source.dataset.layers.some(layer => layer.visible !== false);
export function inView(source, view, explorers) {
  if (view === "visible") return sourceVisible(source);
  if (view === "filtered") return (explorers.get(source.id)?.facets.size ?? 0) > 0;
  return true;
}

// The swatch for a layer row: the package's own legend entry for it when there is one, else its style.
function layerSymbol(dataset, layer) {
  const entry = dataset.legend?.find(item => item.layerId === layer.id) ??
    dataset.legend?.find(item => !item.layerId && item.label === layer.label);
  const keyed = categories(layer);
  if (keyed.length) return { ...symbol(layer), color: keyed[0][1] };
  return entry ? { ...symbol(layer), symbol: entry.symbol ?? symbol(layer).symbol, color: layer.style.color } : symbol(layer);
}
// Up to four colours of a source's layers, for its collapsed row.
function swatchColors(dataset) {
  const colors = dataset.layers.flatMap(layer => {
    const keyed = categories(layer);
    return keyed.length ? keyed.slice(0, 3).map(([, color]) => color) : [layer.style.color];
  });
  return [...new Set(colors)].slice(0, 4);
}

// A package legend entry belongs to the layer it names by id or, without an id, by the layer's label.
function legendLayer(dataset, entry) {
  return entry.layerId
    ? dataset.layers.find(layer => layer.id === entry.layerId)
    : dataset.layers.find(layer => layer.label === entry.label);
}
// Legend entries that belong to no layer (a symbol shared by several, say) form the source's own key.
function sourceKey(dataset) {
  const entries = (dataset.legend ?? []).filter(entry => !legendLayer(dataset, entry));
  if (!entries.length) return null;
  const box = el("div", undefined, "layer-key source-key");
  box.ariaLabel = dataset.title + ": key";
  for (const entry of entries) {
    const row = el("div", undefined, "option");
    row.append(legendSwatch(entry), el("span", entry.label, "key-label"));
    box.append(row);
  }
  return box;
}

// The legend of the open layer: its colour key with the number of records for each value, or the package's own
// legend entries for it.
function layerLegend(dataset, layer, showEstimates) {
  const keyed = categories(layer);
  const box = el("div", undefined, "layer-key");
  if (keyed.length) {
    const counts = new Map();
    let seen = 0;
    for (const feature of dataset.data.features) {
      if (!belongs(feature, layer) || ++seen > 50000) continue;
      const value = String(prop(feature.properties, layer.style.colorField) ?? "");
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    for (const [value, color] of keyed) {
      const row = el("div", undefined, "option");
      row.append(legendSwatch({ ...symbol(layer), color }), el("span", value, "key-label"));
      const count = counts.get(value);
      if (count) row.append(el("span", count.toLocaleString("en"), "key-count"));
      box.append(row);
    }
  } else {
    for (const entry of (dataset.legend ?? []).filter(item => legendLayer(dataset, item) === layer)) {
      const row = el("div", undefined, "option");
      // An entry tied to a layer by its label alone takes the layer's colour, as the map does.
      const color = entry.layerId ? entry.color : layer.style.color;
      row.append(legendSwatch({ ...symbol(layer), ...entry, color, opacity: layer.style.opacity }), el("span", entry.label, "key-label"));
      box.append(row);
    }
  }
  // Estimated locations inside an ordinary layer are drawn as rings, so the key says so.
  if (showEstimates && !dataset.layers.some(item => item.id === "estimated")) {
    const estimated = dataset.data.features.filter(feature =>
      feature.properties?.["maptory:location"] === "estimated" && belongs(feature, layer)).length;
    if (estimated) {
      const row = el("div", undefined, "option");
      row.append(legendSwatch({ symbol: "ring", color: "rgb(var(--ink-muted))" }),
        el("span", "Estimated location (OpenStreetMap)", "key-label"), el("span", estimated.toLocaleString("en"), "key-count"));
      box.append(row);
    }
  }
  return box.childElementCount ? box : null;
}

function filterLabel(dataset, field) {
  return dataset.filters.find(filter => filter.field === field)?.label ?? field;
}
function chips(source, facets, actions) {
  const box = el("div", undefined, "filter-chips");
  for (const [field, set] of facets) {
    const text = `${filterLabel(source.dataset, field)}: ${[...set].join(", ")}`;
    const chip = button(undefined, "filter-chip", `Remove the filter ${text}`);
    chip.dataset.focus = `chip|${source.id}|${field}`;
    chip.append(el("span", text), svg(ICONS.close));
    chip.onclick = () => actions.clearFacet(source.id, field);
    box.append(chip);
  }
  return box;
}

function layerItem(model, source, layer, actions) {
  const { dataset } = source;
  const key = actions.key(source, layer);
  const open = model.ui.openLayers.has(key);
  const facets = model.explorers.get(source.id)?.facets ?? new Map();
  const item = el("li", undefined, "layer-item");
  item.dataset.layer = key;
  const row = el("div", undefined, "layer-row");
  row.classList.toggle("open", open);
  row.classList.toggle("dim", layer.visible === false);
  const eye = eyeToggle(null, layer.visible !== false, visible => actions.setLayerVisibility(source.id, layer.id, visible), layer.label);
  eye.querySelector("input").dataset.focus = "eye|" + key;
  const name = button(undefined, "layer-open");
  name.setAttribute("aria-expanded", String(open));
  name.dataset.focus = "open|" + key;
  name.append(legendSwatch(layerSymbol(dataset, layer)), el("span", layer.label, "layer-label"));
  name.onclick = () => actions.openLayer(key, { open: !open });
  row.append(eye, name);
  if (filterFields(dataset, layer).length) {
    const filter = button(undefined, "shell-icon-button layer-filter", `${layer.label}: filters`);
    filter.dataset.focus = "filter|" + key;
    filter.setAttribute("aria-pressed", String(facets.size > 0));
    filter.append(svg(ICONS.filter));
    filter.onclick = () => actions.openLayer(key, { filters: true });
    row.append(filter);
  }
  const options = styleOptions(source, layer, actions);
  row.append(disclosure(key, layer.label + ": layer options", options, layer.label));
  item.append(row, options);
  if (layer.id === "estimated" && actions.removeEstimates && dataset.metadata?.assistantEstimates?.length) {
    const remove = button("Remove the estimates", "link-button estimate-remove", `${dataset.title}: remove estimated locations`);
    remove.onclick = () => actions.removeEstimates(source.id);
    item.append(remove);
  }
  if (open) {
    const body = el("div", undefined, "layer-body");
    if (facets.size) body.append(chips(source, facets, actions));
    const legend = layerLegend(dataset, layer, source.showEstimates !== false);
    if (legend) body.append(legend);
    const filters = el("div"), groups = el("div");
    filters.id = "filters";
    groups.id = "groups";
    filterControls(filters, groups, dataset, layer, facets, actions.refresh);
    body.append(filters, groups);
    item.append(body);
  }
  return item;
}

function sourceBody(model, source, actions, order, id) {
  const { dataset } = source;
  const body = el("div", undefined, "source-body");
  body.id = id;
  if (dataset.source) {
    const credit = el("a", "Source · " + dataset.source.title, "source-credit");
    credit.href = dataset.source.url;
    credit.target = "_blank";
    credit.rel = "noopener noreferrer";
    body.append(credit);
  }
  // Estimates inside ordinary layers (no separate estimate layer) get their own switch and removal.
  const estimates = estimateCount(dataset);
  if (estimates && !dataset.layers.some(layer => layer.id === "estimated")) {
    const text = `Show estimated locations (${estimates.toLocaleString("en")})`;
    const label = el("span", undefined, "layer-name");
    label.append(legendSwatch({ symbol: "ring", color: "rgb(var(--ink-muted))" }), document.createTextNode(text));
    body.append(eyeToggle(label, source.showEstimates !== false, visible => actions.setEstimateVisibility(source.id, visible), text));
    if (actions.removeEstimates) {
      const remove = button("Remove the estimates", "link-button estimate-remove", `${dataset.title}: remove estimated locations`);
      remove.onclick = () => actions.removeEstimates(source.id);
      body.append(remove);
    }
  }
  // Layers run top to bottom in drawing order: the layer drawn last (on top) comes first.
  const layers = [...dataset.layers].sort((a, b) =>
    (order.get(actions.key(source, b)) ?? 0) - (order.get(actions.key(source, a)) ?? 0));
  const list = el("ul", undefined, "layer-list");
  list.ariaLabel = dataset.title + ": layers";
  for (const layer of layers) list.append(layerItem(model, source, layer, actions));
  body.append(list);
  const key = sourceKey(dataset);
  if (key) body.append(key);
  return body;
}

// The ⋯ menu of a source. One menu element serves every row, so a re-render of the list never loses it.
function sourceMenuElement() {
  let menu = $("source-menu");
  if (!menu) {
    menu = el("div", undefined, "map-menu source-menu");
    menu.id = "source-menu";
    menu.popover = "auto";
    menu.setAttribute("role", "menu");
    document.body.append(menu);
  }
  return menu;
}
// "Move to" entries for every folder an item may go into, indented by level.
const indent = level => "\u2002".repeat(level * 2);
function moveTargets(model, id, skip, actions) {
  return model.folders.filter(({ folder }) => folder.id !== model.parent?.id && !skip.has(folder.id))
    .map(({ folder, level }) => [`${indent(level)}Move to ${folder.title}`, () => actions.moveToFolder(id, folder.id), { icon: ICONS.folder }]);
}
function sourceMenu(model, source, actions, opener) {
  const menu = sourceMenuElement();
  menu.ariaLabel = source.dataset.title;
  // Move up and down stay among the source's siblings: in its folder, or at the top level.
  const { siblings, parent } = model;
  const index = siblings.indexOf(source.id);
  const open = model.ui.openSources.has(source.id);
  fillMenu(menu, [
    ["Show only this", () => actions.solo(source.id), { icon: ICONS.solo, disabled: model.project.sources.length < 2 }],
    ["Zoom to", () => actions.zoomTo(source.id), { icon: ICONS.zoom }],
    [open ? "Collapse layers" : "Expand layers", () => actions.openSource(source.id, !open), { icon: open ? ICONS.collapse : ICONS.expand }],
    "-",
    ["Move up", () => actions.moveSource(source.id, -1), { icon: ICONS.up, disabled: index <= 0 }],
    ["Move down", () => actions.moveSource(source.id, 1), { icon: ICONS.down, disabled: index >= siblings.length - 1 }],
    ["Rename", () => actions.renameSource(source.id), { icon: ICONS.pen }],
    ["Duplicate", () => actions.duplicateSource(source.id), { icon: ICONS.copy }],
    ["Records and details", () => actions.reviewSource(source.id), { icon: ICONS.rows }],
    "-",
    ...moveTargets(model, source.id, new Set(), actions),
    ["New folder…", () => actions.newFolder(source.id), { icon: ICONS.folderAdd }],
    ...(parent ? [[`Take out of ${parent.title}`, () => actions.moveToFolder(source.id, null), { icon: ICONS.folderOut }]] : []),
    "-",
    ["Remove", () => actions.removeSource(source.id), { icon: ICONS.trash, danger: true }],
  ], svg);
  showMenu(menu, opener, { beside: opener.closest("#explorer") });
}

const folderIds = nodes => nodes.flatMap(node => node.folder ? [node.id, ...folderIds(node.children)] : []);
// The ⋯ menu of a folder, in the same menu element.
function folderMenu(model, node, actions, opener) {
  sourceMenuElement();
  const menu = $("source-menu");
  const { folder } = node;
  menu.ariaLabel = folder.title;
  const { siblings, parent } = model;
  const index = siblings.indexOf(folder.id);
  fillMenu(menu, [
    ["Zoom to", () => actions.zoomToFolder(folder.id), { icon: ICONS.zoom }],
    [folder.collapsed ? "Expand folder" : "Collapse folder", () => actions.collapseFolder(folder.id, !folder.collapsed),
      { icon: folder.collapsed ? ICONS.expand : ICONS.collapse }],
    "-",
    ["Move up", () => actions.moveFolder(folder.id, -1), { icon: ICONS.up, disabled: index <= 0 }],
    ["Move down", () => actions.moveFolder(folder.id, 1), { icon: ICONS.down, disabled: index >= siblings.length - 1 }],
    ["Rename", () => actions.renameFolder(folder.id), { icon: ICONS.pen }],
    ["New subfolder", () => actions.newFolder(null, folder.id), { icon: ICONS.folderAdd }],
    "-",
    ...moveTargets(model, folder.id, new Set([folder.id, ...folderIds(node.children)]), actions),
    ...(parent ? [[`Take out of ${parent.title}`, () => actions.moveToFolder(folder.id, null), { icon: ICONS.folderOut }]] : []),
    ["Ungroup", () => actions.removeFolder(folder.id), { icon: ICONS.folderOut }],
  ], svg);
  showMenu(menu, opener, { beside: opener.closest("#explorer") });
}

// Drag a source or folder by its grip anywhere in the list: above or below a row puts it next to that row, the
// middle of a folder row puts it inside the folder. A grip pressed and let go without moving opens the item
// instead; the arrow keys move it one place among its siblings.
const nodeId = li => li.dataset.source ?? li.dataset.folder;
const parentFolder = li => li.parentElement.closest("li.folder-item")?.dataset.folder ?? null;
const siblingItems = li => [...li.parentElement.children].filter(child => nodeId(child));
const HOVER_OPEN_MS = 600;

function dragItem(event, item, expand, moveNode, openFolder) {
  if (event.button !== 0) return;
  const grip = event.currentTarget, start = event.clientY;
  const panel = item.closest("#explorer");
  const root = item.closest("#layers");
  let moved = false, drop = null;
  // Closed folders opened by holding something over them: their item and the contents shown for the drag.
  const opened = new Map();
  let hover = null, hoverTimer;
  const hoverOver = li => {
    if (hover === li) return;
    hover = li;
    clearTimeout(hoverTimer);
    if (li?.openForDrop && !opened.has(li) && !item.contains(li))
      hoverTimer = setTimeout(() => {
        if (hover === li) opened.set(li, li.openForDrop());
      }, HOVER_OPEN_MS);
  };
  grip.setPointerCapture(event.pointerId);
  const clear = () => root.querySelectorAll(".drop-before, .drop-after, .drop-into, .dragging")
    .forEach(node => node.classList.remove("drop-before", "drop-after", "drop-into", "dragging"));
  grip.onpointermove = move => {
    if (!moved && Math.abs(move.clientY - start) < 5) return;
    moved = true;
    clear();
    item.classList.add("dragging");
    // Near the panel's top or bottom edge, the list scrolls.
    const box = panel.getBoundingClientRect();
    if (move.clientY < box.top + 32) panel.scrollTop -= 12;
    else if (move.clientY > box.bottom - 32) panel.scrollTop += 12;
    const rows = [...root.querySelectorAll("li.source-item > .source-row, li.folder-empty")]
      .filter(row => !item.contains(row) && row.offsetParent);
    const row = rows.find(candidate => move.clientY < candidate.getBoundingClientRect().bottom) ?? rows.at(-1);
    drop = null;
    if (!row) return;
    const rect = row.getBoundingClientRect(), y = (move.clientY - rect.top) / rect.height;
    if (row.classList.contains("folder-empty")) {
      drop = { parent: parentFolder(row), index: 0, into: true };
      row.classList.add("drop-into");
      return;
    }
    const li = row.parentElement, folder = li.dataset.folder;
    const open = folder && li.querySelector(":scope > .folder-sources");
    if (folder && y > 0.25 && (y < 0.75 || open)) {
      // The middle of a folder row (or the lower part of an open one) drops inside it.
      drop = { parent: folder, index: y < 0.75 ? Infinity : 0, into: true };
      row.classList.add("drop-into");
      hoverOver(li);
      return;
    }
    hoverOver(null);
    const after = y >= (folder ? 0.75 : 0.5);
    const siblings = siblingItems(li);
    let index = siblings.indexOf(li) + (after ? 1 : 0);
    const from = siblings.indexOf(item);
    if (from >= 0 && from < index) index--;
    drop = { parent: parentFolder(li), index };
    li.classList.add(after ? "drop-after" : "drop-before");
  };
  grip.onpointerup = grip.onpointercancel = up => {
    grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
    clearTimeout(hoverTimer);
    clear();
    if (!moved) {
      if (up.type === "pointerup") expand.click();
      return;
    }
    const done = up.type === "pointerup" && drop;
    // A folder opened for the drag stays open when the drop lands inside it; the others close again.
    const target = done && drop.parent ? root.querySelector(`li[data-folder="${CSS.escape(drop.parent)}"]`) : null;
    const keep = [...opened.keys()].filter(li => li.contains(target));
    for (const [li, inner] of opened) if (!keep.includes(li)) inner.remove();
    for (const li of keep) openFolder?.(li.dataset.folder);
    if (done) moveNode(nodeId(item), drop.parent, drop.index);
  };
}

function sourceItem(model, source, actions, order, reorder, n) {
  const { ui, explorers } = model;
  const { dataset } = source;
  const open = ui.openSources.has(source.id);
  const facets = explorers.get(source.id)?.facets ?? new Map();
  const item = el("li", undefined, "source-item");
  item.dataset.source = source.id;
  const row = el("div", undefined, "source-row");
  row.classList.toggle("open", open);
  row.classList.toggle("dim", !sourceVisible(source));
  const bodyId = "source-body-" + n;
  const eye = eyeToggle(null, source.visible !== false, visible => actions.setSourceVisibility(source.id, visible), dataset.title + ": show the source");
  eye.classList.add("source-eye");
  eye.querySelector("input").dataset.focus = "eye|" + source.id;
  let expand;
  if (ui.renaming === source.id) {
    expand = el("input", undefined, "source-rename");
    expand.value = dataset.title;
    expand.maxLength = 120;
    expand.ariaLabel = "Source name";
    expand.dataset.focus = "rename|" + source.id;
    let done = false;
    const finish = save => {
      if (done) return;
      done = true;
      actions.finishRename(source.id, expand.value, save);
    };
    expand.onkeydown = event => {
      if (event.key === "Enter") { event.preventDefault(); finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
    };
    expand.onblur = () => finish(true);
  } else {
    expand = button(undefined, "source-expand");
    expand.setAttribute("aria-expanded", String(open));
    if (open) expand.setAttribute("aria-controls", bodyId);
    expand.dataset.focus = "open|" + source.id;
    const chevron = el("span", undefined, "chev");
    chevron.append(svg(ICONS.chevron));
    const name = el("span", dataset.title, "source-name");
    name.title = dataset.title;
    expand.append(chevron, name);
    if (facets.size) {
      const mark = el("span", undefined, "filter-mark");
      mark.title = plural(facets.size, "filter") + " on";
      mark.append(svg(ICONS.filter), el("span", ", filtered", "sr"));
      expand.append(mark);
    }
    const swatches = el("span", undefined, "swatches");
    swatches.setAttribute("aria-hidden", "true");
    for (const color of swatchColors(dataset)) {
      const dot = el("i");
      dot.style.background = color;
      swatches.append(dot);
    }
    const count = el("span", String(dataset.layers.length), "layer-count");
    count.setAttribute("aria-hidden", "true");
    expand.append(swatches, count, el("span", `, ${plural(dataset.layers.length, "layer")}`, "sr"));
    expand.onclick = () => actions.openSource(source.id, !open);
  }
  const more = button(undefined, "shell-icon-button layer-more source-more", dataset.title + ": source options");
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  more.dataset.focus = "menu|" + source.id;
  more.append(svg(ICONS.more));
  more.onclick = () => sourceMenu(model, source, actions, more);
  row.append(expand, eye, more);
  if (reorder && ui.renaming !== source.id) {
    const grip = button(undefined, "source-grip", `Move ${dataset.title}`);
    grip.title = "Drag to move it, also into a folder, or use the arrow keys";
    grip.dataset.focus = "grip|" + source.id;
    grip.append(svg(ICONS.grip));
    grip.onpointerdown = event => dragItem(event, item, expand, actions.moveNode, actions.openFolder);
    grip.onkeydown = event => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      actions.moveSource(source.id, step);
    };
    row.prepend(grip);
  }
  item.append(row);
  if (open) item.append(sourceBody(model, source, actions, order, bodyId));
  return item;
}

export function renderSources(model, actions) {
  const { project, ui, explorers } = model;
  resetControlIds();
  const root = $("layers");
  root.replaceChildren();
  // Map groups span sources, so they are switched here, above the sources.
  const named = project.groups.map(group => ({
    group,
    members: project.sources.flatMap(source => source.dataset.layers.filter(layer => layer.group === group)),
  })).filter(entry => entry.members.length);
  if (named.length && ui.view === "all") {
    const groups = el("fieldset", undefined, "group-toggles");
    groups.append(el("legend", "Groups"));
    for (const { group, members } of named)
      groups.append(eyeToggle(group, members.some(layer => layer.visible !== false),
        visible => actions.setGroupVisibility(group, visible), group + ": show the group"));
    root.append(groups);
  }
  const order = new Map(actions.stack(project).map((entry, index) => [entry.key, index]));
  const list = el("ul", undefined, "source-list");
  list.ariaLabel = "Sources";
  let n = 0;
  // The list is a tree in drawing order: what is drawn on top comes first. Folders can hold folders.
  const tree = actions.listEntries(project);
  const shared = { ...model, folders: actions.folderList(project) };
  const reorder = ui.view === "all" && project.sources.length + (project.folders?.length ?? 0) > 1;
  const sourcesIn = nodes => nodes.flatMap(node => node.source ? [node.source] : sourcesIn(node.children));
  const renderNodes = (nodes, parent, into) => {
    const siblings = nodes.map(node => node.id);
    for (const node of nodes) {
      const context = { ...shared, siblings, parent };
      if (node.source) {
        if (!inView(node.source, ui.view, explorers)) continue;
        into.append(sourceItem(context, node.source, actions, order, reorder, ++n));
        continue;
      }
      const members = sourcesIn(node.children);
      const shown = members.filter(source => inView(source, ui.view, explorers));
      // Empty folders show in the full list, where things can be dragged into them.
      if (!shown.length && (ui.view !== "all" || members.length)) continue;
      const item = folderItem(context, node, members, actions, reorder);
      const contents = () => {
        const inner = el("ul", undefined, "source-list folder-sources");
        inner.ariaLabel = node.folder.title + ": contents";
        renderNodes(node.children, node.folder, inner);
        if (!node.children.length) inner.append(el("li", "Empty · drag layers here", "folder-empty"));
        return inner;
      };
      if (!node.folder.collapsed) item.append(contents());
      // A closed folder opens for a moment while something is held over it, so it can be dropped at a place inside.
      else item.openForDrop = () => {
        const inner = contents();
        item.append(inner);
        return inner;
      };
      into.append(item);
    }
  };
  renderNodes(tree, null, list);
  if (list.children.length) root.append(list);
  return n;
}

// A folder's row: its name and number of sources, one switch for all of them, and its ⋯ menu.
function folderItem(model, node, sources, actions, reorder) {
  const { folder } = node;
  const item = el("li", undefined, "source-item folder-item");
  item.dataset.folder = folder.id;
  const row = el("div", undefined, "source-row folder-row");
  // An empty folder is not hidden: it simply has nothing to show yet.
  const visible = !sources.length || sources.some(sourceVisible);
  row.classList.toggle("dim", !visible);
  const eye = eyeToggle(null, !sources.length || sources.some(source => source.visible !== false),
    show => actions.setFolderVisibility(folder.id, show), folder.title + ": show the folder");
  eye.classList.add("source-eye");
  eye.querySelector("input").dataset.focus = "eye|" + folder.id;
  let expand;
  if (model.ui.renamingFolder === folder.id) {
    expand = el("input", undefined, "source-rename");
    expand.value = folder.title;
    expand.maxLength = 120;
    expand.ariaLabel = "Folder name";
    expand.dataset.focus = "rename|" + folder.id;
    let done = false;
    const finish = save => {
      if (done) return;
      done = true;
      actions.finishFolderRename(folder.id, expand.value, save);
    };
    expand.onkeydown = event => {
      if (event.key === "Enter") { event.preventDefault(); finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
    };
    expand.onblur = () => finish(true);
  } else {
    expand = button(undefined, "source-expand folder-expand");
    expand.setAttribute("aria-expanded", String(!folder.collapsed));
    expand.dataset.focus = "open|" + folder.id;
    const chevron = el("span", undefined, "chev");
    chevron.append(svg(ICONS.chevron));
    const mark = el("span", undefined, "folder-mark");
    mark.append(svg(ICONS.folder));
    const name = el("span", folder.title, "source-name");
    name.title = folder.title;
    const count = el("span", String(sources.length), "layer-count");
    count.setAttribute("aria-hidden", "true");
    expand.append(chevron, mark, name, count, el("span", `, folder, ${plural(sources.length, "source")}`, "sr"));
    expand.onclick = () => actions.collapseFolder(folder.id, !folder.collapsed);
  }
  const more = button(undefined, "shell-icon-button layer-more source-more", folder.title + ": folder options");
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  more.dataset.focus = "menu|" + folder.id;
  more.append(svg(ICONS.more));
  more.onclick = () => folderMenu(model, node, actions, more);
  row.append(expand, eye, more);
  if (reorder && model.ui.renamingFolder !== folder.id) {
    const grip = button(undefined, "source-grip", `Move ${folder.title}`);
    grip.title = "Drag to move it, also into another folder, or use the arrow keys";
    grip.dataset.focus = "grip|" + folder.id;
    grip.append(svg(ICONS.grip));
    grip.onpointerdown = event => dragItem(event, item, expand, actions.moveNode, actions.openFolder);
    grip.onkeydown = event => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      actions.moveFolder(folder.id, step);
    };
    row.prepend(grip);
  }
  item.append(row);
  return item;
}

function resultButton(source, layer, feature, actions, focus) {
  const { dataset } = source;
  const title = String(prop(feature.properties, dataset.details.titleField) || feature.id);
  const result = button(undefined, "result");
  result.setAttribute("aria-label", title);
  result.dataset.focus = focus;
  const dot = el("span", undefined, "result-dot");
  dot.setAttribute("aria-hidden", "true");
  if (layer) dot.style.setProperty("--swatch", symbolColor(feature, layer.style));
  result.append(dot, el("span", title, "result-title"));
  result.onclick = () => actions.pick(feature, source);
  return result;
}

// Search mode: layers whose name matches, then records grouped by the layer they are drawn in.
export function renderSearch(model, actions) {
  const { project, explorers, search, more } = model;
  resetControlIds();
  const root = $("search-results");
  root.replaceChildren();
  const q = fold(search.trim());
  // Sources come in the list's order, the one drawn on top first.
  const sources = actions.sourceOrder(project);
  const layers = sources.flatMap(source => source.dataset.layers
    .filter(layer => fold(layer.label).includes(q) || fold(source.dataset.title).includes(q))
    .map(layer => ({ source, layer })));
  if (layers.length) {
    const section = el("section", undefined, "search-section");
    const head = el("h3");
    head.append("Layers ", el("span", layers.length.toLocaleString("en"), "sub"));
    section.append(head);
    for (const { source, layer } of layers) {
      const key = actions.key(source, layer);
      const row = el("div", undefined, "layer-row search-layer");
      row.classList.toggle("dim", layer.visible === false || source.visible === false);
      const eye = eyeToggle(null, layer.visible !== false, visible => actions.setLayerVisibility(source.id, layer.id, visible), layer.label);
      eye.querySelector("input").dataset.focus = "eye|" + key;
      const name = button(undefined, "layer-open", `${layer.label}, ${source.dataset.title}: show in the list`);
      name.dataset.focus = "reveal|" + key;
      name.append(legendSwatch(layerSymbol(source.dataset, layer)), el("span", layer.label, "layer-label"),
        el("span", "· " + source.dataset.title, "sub"));
      name.onclick = () => actions.reveal(source.id, key);
      row.append(eye, name);
      section.append(row);
    }
    root.append(section);
  }
  const groups = new Map();
  let total = 0;
  for (const source of sources) {
    const enabled = actions.queryLayers(source);
    for (const feature of explorers.get(source.id)?.selection?.result ?? []) {
      const layer = resultLayer(source.dataset, feature, enabled);
      const key = layer ? actions.key(source, layer) : source.id;
      let group = groups.get(key);
      if (!group) groups.set(key, group = { source, layer, features: [] });
      group.features.push(feature);
      total++;
    }
  }
  if (total) {
    const section = el("section", undefined, "search-section");
    const head = el("div", undefined, "search-head");
    const title = el("h3");
    title.append("Records ", el("span", `${total.toLocaleString("en")} in ${plural(groups.size, "layer")}`, "sub"));
    const fit = button(undefined, "results-fit", "Show results on the map");
    fit.id = "fit";
    fit.title = "Show results on the map";
    fit.append(svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.5"/>'), "Show");
    fit.onclick = actions.fitResults;
    head.append(title, fit);
    section.append(head);
    const list = el("div");
    list.id = "list";
    for (const [key, { source, layer, features }] of groups) {
      const heading = el("h4", undefined, "result-group");
      heading.append(layer?.label ?? source.dataset.title);
      if (layer && project.sources.length > 1) heading.append(el("span", " · " + source.dataset.title, "sub"));
      list.append(heading);
      const shown = more.get(key) ?? 3;
      features.slice(0, shown).forEach((feature, index) => list.append(resultButton(source, layer, feature, actions, `result|${key}|${index}`)));
      if (features.length > shown) {
        const rest = features.length - shown;
        const next = button(`+${rest.toLocaleString("en")} more in ${layer?.label ?? source.dataset.title}`, "link-button result-more");
        next.dataset.focus = "more-results|" + key;
        next.onclick = () => actions.showMore(key, shown);
        list.append(next);
      }
    }
    section.append(list);
    root.append(section);
  }
  return { layers: layers.length, records: total };
}
