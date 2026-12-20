import {
  addSources, workspace, checkWorkspace, layerKey, moveLayer, moveSource, removeSource, renameSource, replaceDataset,
  retitle, sourceOrder, stackedLayers, starterDatasets, workspaceTitle,
  addFolder, duplicateSource, folderList, folderSources, listEntries, moveFolder, moveNode, moveToFolder, parentOf,
  removeFolder, renameFolder, setFolderCollapsed,
} from "./workspace.js";
import { paletteColor } from "./palette.js";
import { bottomSheet } from "./sheet.js";
import { withoutEstimates } from "./repair.js";
import { initEditor } from "./editor.js";
import { initAssistant } from "./assistant.js";
import { deleteMap, listMaps, newMapId, openMap, openWorkspaceStorage, restoreWorkspace, storeWorkspace } from "./workspace-storage.js";
import "./style.css";
import { select, symbolColor } from "./query.js";
import { FallbackMap } from "./fallback-map.js";
import { ViewerMap } from "./map.js";
import { $, details, resultLayer, placeOptions } from "./panels.js";
import { inView, renderSearch, renderSources, sourceVisible } from "./layer-panel.js";
import { onMenuItem, showMenu } from "./menu.js";
import { prop } from "./dataset.js";
import catalog from "./catalog.json";

// Per source: its filters (facets) and the records the current search and filters select.
const explorers = new Map();
const rendered = new Map();
let project, active, mapLayers, selected, viewer, loadNumber = 0, returnFocus;
// One search runs across every source. The list shows one open source and one open layer at a time.
let searchText = "";
const ui = { openSources: new Set(), openLayers: new Set(), view: "all", renaming: null, renamingFolder: null, adding: false };
// Search groups opened beyond their first rows, by layer key.
const more = new Map();
// "Show only this": the visibility of every source from before, for "Show all again".
let solo = null;

function message(id, text) {
  $(id).textContent = text;
  $(id).hidden = !text;
}
// Renderer notices persist; short confirmations borrow the slot and then hand it back.
let noticeTimer, baseNotice = "";
function setBaseNotice(text) {
  baseNotice = text;
  if (!noticeTimer) message("notice", text);
}
// A short confirmation, optionally with one action (such as Undo) that stays clickable while it shows.
function transientNotice(text, action) {
  clearTimeout(noticeTimer);
  message("notice", text);
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "link-button notice-action";
    button.textContent = action.label;
    if (action.stamp !== undefined) button.dataset.stamp = action.stamp;
    button.onclick = () => {
      clearTimeout(noticeTimer);
      noticeTimer = undefined;
      message("notice", baseNotice);
      action.run();
    };
    $("notice").append(" ", button);
  }
  noticeTimer = setTimeout(() => {
    noticeTimer = undefined;
    message("notice", baseNotice);
  }, action ? 8000 : 4000);
}
let storage, storageReadFailed = false, saveNumber = 0, mapId = null;

function storageError(text) {
  $("storage-recovery").hidden = false;
  $("storage-message").textContent = text;
  $("storage-retry").textContent = storageReadFailed && saveNumber
    ? "Replace the local copy"
    : "Try again";
}

async function saveWorkspace() {
  const attempt = ++saveNumber;
  if (storageReadFailed) {
    storageError("The local copy could not be read. You can export the changes made in this session.");
    return;
  }
  try {
    await storeWorkspace(storage, project, active?.id ?? null, mapId ??= newMapId());
    if (attempt === saveNumber) $("storage-recovery").hidden = true;
  } catch {
    if (attempt === saveNumber)
      storageError("The map could not be saved. Try again or export the changes.");
  }
}

$("storage-retry").onclick = async () => {
  if (storageReadFailed) {
    if (!saveNumber) {
      location.reload();
      return;
    }
    if (!window.confirm("The saved local copy will be replaced with this map. Continue?"))
      return;
  }
  const retry = $("storage-retry");
  retry.disabled = true;
  try {
    const connection = await openWorkspaceStorage();
    storage?.close();
    storage = connection;
    storageReadFailed = false;
    await saveWorkspace();
  } catch {
    storageError("Local storage could not be reached. Try again or export the map.");
  } finally {
    retry.disabled = false;
  }
};

const compactExplorer = matchMedia("(max-width: 700px)");
function explorerIsOpen() {
  return compactExplorer.matches
    ? document.body.classList.contains("exploring")
    : !document.body.classList.contains("explorer-collapsed");
}
function syncExplorerToggle() {
  $("toggle-layers").setAttribute("aria-expanded", String(explorerIsOpen()));
}
let assistant;
function explore(open) {
  if (!open) document.querySelector(".layer-options:popover-open")?.hidePopover();
  if (compactExplorer.matches) {
    // On a phone the panel, details and assistant share the space above the bar: one at a time. Hiding the
    // assistant keeps a reply that is still coming.
    if (open && !document.body.classList.contains("exploring")) {
      assistant?.hide();
      sheets.explorer.open();
    }
    document.body.classList.toggle("exploring", open);
  } else document.body.classList.toggle("explorer-collapsed", !open);
  syncExplorerToggle();
}
const sheetHandle = id => $(id).querySelector(":scope > .bottom-sheet-handle");
const sheets = {
  explorer: bottomSheet($("explorer"), sheetHandle("explorer"), {
    name: "Layers",
    compact: compactExplorer,
    close: () => {
      explore(false);
      $("toggle-layers").focus();
    },
  }),
  detail: bottomSheet($("detail"), sheetHandle("detail"), { name: "Details", compact: compactExplorer, close: () => closeDetail(true) }),
};
// On a phone the assistant fills the screen, so the other sheets close when it opens.
new MutationObserver(() => {
  if ($("assistant").hidden || !compactExplorer.matches) return;
  if (explorerIsOpen()) explore(false);
  closeDetail();
}).observe($("assistant"), { attributes: true, attributeFilter: ["hidden"] });
// On a phone the Layers toggle joins the bar, so the bottom of the screen has one bar: Layers and Assistant.
function placePills() {
  if (compactExplorer.matches) document.querySelector(".shell-dock").prepend($("toggle-layers"));
  else document.querySelector(".panel-toggles").append($("toggle-layers"));
}
compactExplorer.addEventListener("change", placePills);
placePills();
compactExplorer.addEventListener("change", syncExplorerToggle);
syncExplorerToggle();
$("panel-list").addEventListener("scroll", placeOptions, { passive: true });
// Map padding that keeps fitted features out from under the floating panels and dock.
function overlayPadding() {
  const map = $("map").getBoundingClientRect();
  const pad = { top: 64, right: 56, bottom: 40, left: 40 };
  const visible = node => node && !node.hidden && node.getClientRects().length && getComputedStyle(node).display !== "none";
  const dock = document.querySelector(".shell-dock");
  if (visible(dock)) pad.bottom = Math.max(pad.bottom, map.bottom - dock.getBoundingClientRect().top + 16);
  for (const panel of [$("explorer")]) {
    if (!visible(panel) || compactExplorer.matches) continue;
    pad.left = Math.max(pad.left, panel.getBoundingClientRect().right - map.left + 24);
  }
  for (const side of [$("assistant"), $("detail"), $("studio")]) {
    if (!visible(side) || (side === $("studio") && !side.open)) continue;
    const rect = side.getBoundingClientRect();
    if (compactExplorer.matches) pad.bottom = Math.max(pad.bottom, map.bottom - rect.top + 16);
    else pad.right = Math.max(pad.right, map.right - rect.left + 24);
  }
  // Never leave less than a third of the map free; shrink the insets proportionally instead.
  for (const [a, b, size] of [["left", "right", map.width], ["top", "bottom", map.height]]) {
    const total = pad[a] + pad[b], limit = size * 2 / 3;
    if (total > limit && total > 0) {
      pad[a] = Math.round(pad[a] * limit / total);
      pad[b] = Math.round(pad[b] * limit / total);
    }
  }
  return pad;
}
function fitFeatures(features, duration = 0) {
  viewer.fit(features, duration, overlayPadding());
}
function closeDetail(restore = false) {
  selected = undefined;
  viewer?.select(null);
  $("detail").hidden = true;
  if (restore && returnFocus?.isConnected) returnFocus.focus();
}
function pick(f, source, focus = false) {
  if (!f) return;
  $("map-tip").hidden = true;
  returnFocus = document.activeElement;
  selected = f;
  active = source;
  if (compactExplorer.matches) explore(false);
  details(source.dataset, f);
  if (compactExplorer.matches) sheets.detail.open();
  viewer?.select(f);
  if (focus) fitFeatures([f], 250);
  $("close").focus({ preventScroll: true });
}
function queryLayers(source) {
  if (source.visible === false) return new Set();
  return new Set(source.dataset.layers.filter(layer => layer.visible !== false).map(layer => layer.id));
}

function renderLayers(project) {
  return stackedLayers(project).map(({ layer, key }) => ({ ...layer, id: key }));
}

function stateOf(source) {
  let state = explorers.get(source.id);
  if (!state) {
    state = { facets: new Map() };
    explorers.set(source.id, state);
  }
  return state;
}
function querySource(source) {
  const state = stateOf(source);
  state.selection = select(source.dataset, queryLayers(source), state.facets, searchText, { hideEstimates: source.showEstimates === false });
}
const allResults = () => project.sources.flatMap(source => stateOf(source).selection?.result ?? []);

function renderMap() {
  rendered.clear();
  const multiple = project.sources.length > 1;
  const collections = new Map();
  for (const source of project.sources) {
    const { selection } = stateOf(source);
    for (const feature of selection.result) {
      const key = String(feature.id);
      rendered.set(multiple ? JSON.stringify([source.id, key]) : key, { source, feature });
    }
    for (const layer of source.dataset.layers) {
      const features = selection.collections.get(layer.id);
      if (!features) continue;
      collections.set(layerKey(source, layer), multiple ? features.map(feature => ({
        ...feature,
        properties: { ...feature.properties, key: JSON.stringify([source.id, feature.properties.key]) },
      })) : features);
    }
  }
  viewer.update(mapLayers, collections);
  // An open review keeps its preview on top of what changed.
  editor.refreshPreview();
}

// The list is drawn again after a change; focus goes back to the same control (by its data-focus key) once any
// open options popover has been reopened.
function focusKey() {
  const node = document.activeElement;
  if (!node || !(($("explorer").contains(node)) || node.closest(".layer-options, #source-menu"))) return null;
  return node.dataset.focus ?? (node.id ? "#" + node.id : null);
}
function restoreFocus(key) {
  if (!key) return;
  queueMicrotask(() => {
    const current = document.activeElement;
    if (current && current !== document.body && current.isConnected) return;
    const target = key.startsWith("#") ? $(key.slice(1)) : document.querySelector(`[data-focus="${CSS.escape(key)}"]`);
    target?.focus({ preventScroll: true });
  });
}

function renderPanel() {
  const list = $("panel-list");
  const scroll = list.scrollTop;
  const focus = focusKey();
  const empty = !project.sources.length;
  $("explorer").classList.toggle("is-empty", empty);
  $("panel-head").hidden = $("panel-foot").hidden = empty;
  $("empty-workspace").hidden = $("empty-open").hidden = !empty;
  $("add-data-panel").hidden = !(empty || ui.adding);
  $("add-data").setAttribute("aria-expanded", String(ui.adding && !empty));
  $("search").disabled = empty;
  editor.importModes(project);
  const counts = {
    all: project.sources.length,
    visible: project.sources.filter(sourceVisible).length,
    filtered: project.sources.filter(source => stateOf(source).facets.size).length,
  };
  for (const [view, count] of Object.entries(counts)) $("count-" + view).textContent = count.toLocaleString("en");
  for (const button of document.querySelectorAll(".list-view")) button.setAttribute("aria-pressed", String(button.dataset.view === ui.view));
  const filtered = sourceOrder(project).filter(source => stateOf(source).facets.size);
  const filters = filtered.reduce((sum, source) => sum + stateOf(source).facets.size, 0);
  $("filter-strip").hidden = !filters;
  $("filter-strip-text").textContent = filters
    ? `${filters} ${filters === 1 ? "filter" : "filters"} on · ${filtered.map(source => source.dataset.title).join(", ")}`
    : "";
  const soloSource = solo && project.sources.find(source => source.id === solo.sourceId);
  $("solo-strip").hidden = !soloSource;
  $("solo-strip-text").textContent = soloSource ? `Showing only ${soloSource.dataset.title}` : "";
  const searching = !empty && Boolean(searchText.trim());
  $("layers").hidden = searching || empty;
  $("search-results").hidden = !searching;
  let guidance = "";
  // Only the list on show stays in the page, so ids such as #filters and #fit are never doubled.
  $(searching ? "layers" : "search-results").replaceChildren();
  if (searching) {
    const found = renderSearch({ project, explorers, search: searchText, more }, panelActions);
    if (!found.layers && !found.records) guidance = `No layers or records match “${searchText.trim()}”.`;
  } else if (!empty) {
    if (!renderSources({ project, explorers, ui }, panelActions))
      guidance = ui.view === "visible" ? "No source is visible on the map." : "No filters are on.";
  } else {
    $("layers").replaceChildren();
    $("search-results").replaceChildren();
  }
  message("no-results", guidance);
  $("clear-explorer").hidden = !(searching && guidance);
  const shown = allResults().length;
  const total = project.sources.reduce((sum, source) => sum + source.dataset.data.features.length, 0);
  $("count").textContent = `${shown.toLocaleString("en")} / ${total.toLocaleString("en")}`;
  $("fit-workspace").hidden = empty;
  $("fit-workspace").disabled = !shown;
  if (selected && !allResults().includes(selected)) closeDetail();
  list.scrollTop = scroll;
  restoreFocus(focus);
}

function refresh() {
  project.sources.forEach(querySource);
  renderMap();
  renderPanel();
}

function applyProject(next) {
  project = next;
  styleBase = null;
  active = next.sources.find(item => item.id === active?.id) ?? next.sources[0];
  // Sources and layers stay open across changes; those that are gone close.
  const ids = new Set(next.sources.map(source => source.id));
  for (const id of ui.openSources) if (!ids.has(id)) ui.openSources.delete(id);
  for (const key of ui.openLayers) if (!ids.has(JSON.parse(key)[0])) ui.openLayers.delete(key);
  if (ui.renaming && !next.sources.some(source => source.id === ui.renaming)) ui.renaming = null;
  if (ui.renamingFolder && !next.folders?.some(folder => folder.id === ui.renamingFolder)) ui.renamingFolder = null;
  if (solo && !next.sources.some(source => source.id === solo.sourceId)) solo = null;
  mapLayers = renderLayers(next);
  showWorkspaceName();
  $("export").disabled = !next.sources.length;
  message("error", "");
  // Keep the filters of removed sources for Undo, but release their query results.
  for (const state of explorers.values()) state.selection = undefined;
  for (const item of next.sources) querySource(item);
  renderMap();
  renderPanel();
  if (!next.sources.length) closeDetail();
}

function undoAction() {
  const stamp = editor.undoStamp();
  return { label: "Undo", stamp, run: () => {
    if (editor.undoStamp() === stamp) $("undo-studio").click();
  } };
}
// After an Undo point is set, call commitProject: its notice offers Undo for exactly that step.
function commitProject(next, { fit = false, quiet = false } = {}) {
  const wasEmpty = !project?.sources.length;
  const before = new Set(project?.sources.map(item => item.id));
  applyProject(next);
  // Sources added to the map: say so and bring them into view. An opened file (fit) replaces the map instead.
  const added = fit || quiet ? [] : next.sources.filter(item => !before.has(item.id));
  if (added.length) {
    const features = added.flatMap(item => stateOf(item).selection.result);
    if (features.length) fitFeatures(features, wasEmpty ? 0 : 250);
    const records = added.reduce((sum, item) => sum + item.dataset.data.features.length, 0);
    const names = added.length === 1 ? added[0].dataset.title : `${added.length} sources`;
    transientNotice(`Added ${names} · ${records.toLocaleString("en")} ${records === 1 ? "record" : "records"} on the map.`, undoAction());
  } else if (fit) fitResults();
  saveWorkspace();
}

function preview(draft) {
  if (!draft) {
    mapLayers = renderLayers(project);
    renderMap();
    return;
  }
  const collections = new Map();
  for (const source of draft.sources) {
    const { dataset } = source;
    const state = explorers.get(source.id);
    const items = select(dataset, queryLayers(source), state?.facets ?? new Map(), searchText, { hideEstimates: source.showEstimates === false });
    for (const layer of dataset.layers) {
      collections.set(layerKey(source, layer), items.collections.get(layer.id) ?? []);
    }
  }
  viewer.update(renderLayers(draft), collections);
}
const editor = initEditor(() => project, (next, { undo = false } = {}) => commitProject(next, { quiet: undo }), preview);
// A notice's Undo belongs to its own step: once a later change sets a new Undo point, the old button goes away.
editor.onUndoChange(stamp => {
  for (const button of document.querySelectorAll("#notice .notice-action[data-stamp]"))
    if (Number(button.dataset.stamp) !== stamp) button.remove();
});
const setUndo = editor.setUndo;
assistant = initAssistant({
  context: () => {
    const state = active && { search: searchText, facets: stateOf(active).facets };
    return { project, active, state, shown: active ? stateOf(active).selection?.result.length ?? 0 : 0 };
  },
  applyView: applyAssistantView,
  reviewProposal: packet => editor.review(packet),
  reviewMapping: mapping => editor.reviewMapping(mapping),
  reviewRepair: repair => editor.reviewRepair(repair),
  // The owner pressed "Add to map" on something the assistant found: one new source, undoable from the notice.
  addToMap: dataset => {
    if (project?.sources.some(source => source.dataset.id === dataset.id)) throw Error("This is already on the map.");
    const next = addSources(project, [structuredClone(dataset)]);
    setUndo(project);
    commitProject(next);
    return next.sources.at(-1).dataset.data.features.length;
  },
});
function resetView() {
  explorers.clear();
  searchText = "";
  $("search").value = "";
  more.clear();
  solo = null;
  Object.assign(ui, { openSources: new Set(), openLayers: new Set(), view: "all", renaming: null, renamingFolder: null, adding: false });
}
async function openFile(raw) {
  const next = raw.format === "maptory-workspace" ? checkWorkspace(raw) : workspace([raw]);
  const previous = project?.sources.length ? project : null;
  // A file opens as a new map: the open one waits in the map menu, as with New map.
  if (previous && storage && !storageReadFailed) {
    const result = await switchMap(null);
    if (!result) return;
    commitProject(next, { fit: true });
    transientNotice(`Opened ${workspaceTitle(next)} as a new map. ${result.leaving} is saved in the map menu.`);
    return;
  }
  // Without working storage there is only one map: the file replaces it, reversibly through Undo.
  resetView();
  // Replacing a map stays reversible through the same Undo.
  setUndo(previous);
  commitProject(next, { fit: true });
  if (previous) transientNotice("Map opened. Undo brings back the previous map.", undoAction());
}
// Saved maps: the map menu lists them; opening one saves the open map first, so nothing is lost. Undo and the
// assistant's conversation belong to one map, so both start fresh.
async function switchMap(id, { keep = true } = {}) {
  if (storageReadFailed || !storage) {
    storageError("The local copy could not be read, so other maps cannot be opened. Export this map first.");
    return null;
  }
  const leaving = workspaceTitle(project);
  try {
    // An empty map is not kept as a saved map.
    // A map that was never saved yet (such as a starting package) gets its id now.
    const opened = await openMap(storage, id, keep && project.sources.length ? { project, activeSourceId: active?.id ?? null, mapId: mapId ??= newMapId() } : null);
    mapId = opened.mapId;
    refreshMaps();
    closeDetail();
    resetView();
    setUndo(null);
    assistant?.reset();
    active = opened.project.sources.find(source => source.id === opened.activeSourceId);
    if (active) ui.openSources.add(active.id);
    applyProject(opened.project);
    fitResults();
    return { opened, leaving };
  } catch (error) {
    // A storage failure shows in the storage bar, which stays until it is resolved; a saved map that fails its
    // checks says what is wrong with it.
    if (error instanceof DOMException || !error?.message)
      storageError("That map could not be opened, because this browser could not save just now. The open map stays as it is.");
    else transientNotice("That map could not be opened: " + error.message);
    return null;
  }
}
async function newMap() {
  if (!project.sources.length) return;
  const result = await switchMap(null);
  if (!result) return;
  transientNotice(`${result.leaving} is saved in the map menu. This is a new, empty map.`);
  explore(true);
}
async function deleteCurrentMap() {
  const title = workspaceTitle(project);
  if (!window.confirm(`Delete "${title}" from this browser? This cannot be undone. Export it first to keep a copy.`)) return;
  const [next] = savedMaps;
  const result = await switchMap(next?.id ?? null, { keep: false });
  if (!result) return;
  transientNotice(`Deleted ${title}.` + (next ? ` Opened ${next.title}.` : ""));
  if (!next) explore(true);
}
const ago = time => {
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return new Date(time).toLocaleDateString("en", { day: "numeric", month: "short", year: new Date(time).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
};
// The list at the top of the map menu: the open map (checked), then the saved ones, most recent first. Saved maps
// change only when one is opened, made or deleted, so the list is read then and the menu opens with it at once.
let savedMaps = [];
async function refreshMaps() {
  savedMaps = storage && !storageReadFailed ? await listMaps(storage).catch(() => []) : [];
  if ($("map-menu").matches(":popover-open")) renderMapList();
}
function renderMapList() {
  const list = $("map-list");
  const saved = savedMaps;
  const item = (title, sources, note, current, run) => {
    const row = document.createElement("button");
    row.type = "button";
    row.setAttribute("role", "menuitemradio");
    row.setAttribute("aria-checked", String(current));
    row.className = "map-choice";
    const name = document.createElement("span");
    name.className = "map-choice-title";
    name.textContent = title;
    const meta = document.createElement("span");
    meta.className = "map-choice-meta";
    meta.textContent = `${sources} ${sources === 1 ? "source" : "sources"} · ${note}`;
    row.append(name, meta);
    onMenuItem(row, run ?? (() => {}));
    return row;
  };
  list.replaceChildren(item(workspaceTitle(project), project.sources.length, "open", true, null),
    ...saved.map(map => item(map.title, map.sources, ago(map.updated), false, async () => {
      const result = await switchMap(map.id);
      if (result) transientNotice(`Opened ${workspaceTitle(result.opened.project)}. ${result.leaving} is saved in the map menu.`);
    })));
  const separator = document.createElement("div");
  separator.className = "menu-sep";
  separator.setAttribute("role", "separator");
  list.append(separator);
}
$("map-menu").addEventListener("beforetoggle", event => { if (event.newState === "open") renderMapList(); });

function showWorkspaceName() {
  const name = workspaceTitle(project);
  $("workspace-name-text").textContent = name;
  $("workspace-name").title = name;
  // Both stay disabled in the page until the first map has loaded.
  $("workspace-name").disabled = $("add-data").disabled = false;
  $("map-rename").disabled = $("map-new").disabled = $("map-proposal").disabled = $("map-delete").disabled = !project.sources.length;
  document.title = project.sources.length ? name + " · maptory" : "maptory";
}

function editSource(sourceId, edit) {
  const previous = project.sources.find(source => source.id === sourceId);
  const source = edit(previous);
  project = {
    ...project,
    sources: project.sources.map(item => item === previous ? source : item),
    revision: project.revision + 1,
  };
  styleBase = null;
  if (active === previous) active = source;
  mapLayers = renderLayers(project);
  querySource(source);
  renderMap();
  renderPanel();
  saveWorkspace();
}

function setSourceVisibility(sourceId, visible) {
  editSource(sourceId, source => ({ ...source, visible }));
}

// Estimated locations can always be dropped in one step; Undo brings them back.
function removeEstimates(sourceId) {
  const previous = project;
  const source = project.sources.find(item => item.id === sourceId);
  if (!source?.dataset.metadata?.assistantEstimates?.length) return;
  const next = replaceDataset(project, sourceId, withoutEstimates(source.dataset));
  setUndo(previous);
  commitProject(next);
  transientNotice(`${source.dataset.title}: estimated locations removed.`, undoAction());
}

function setEstimateVisibility(sourceId, visible) {
  editSource(sourceId, source => ({ ...source, showEstimates: visible }));
}

function setLayerVisibility(sourceId, layerId, visible) {
  editSource(sourceId, source => ({
    ...source,
    dataset: {
      ...source.dataset,
      layers: source.dataset.layers.map(layer => layer.id === layerId ? { ...layer, visible } : layer),
    },
  }));
}

// Sources switched on or off together (a group, "Show only this"): one save, one redraw.
function setVisibilities(next) {
  project = { ...next, revision: project.revision + 1 };
  styleBase = null;
  active = project.sources.find(source => source.id === active?.id) ?? active;
  mapLayers = renderLayers(project);
  project.sources.forEach(querySource);
  renderMap();
  renderPanel();
  saveWorkspace();
}
function setGroupVisibility(group, visible) {
  setVisibilities({
    ...project,
    sources: project.sources.map(source => source.dataset.layers.some(layer => layer.group === group) ? {
      ...source,
      dataset: {
        ...source.dataset,
        layers: source.dataset.layers.map(layer => layer.group === group ? { ...layer, visible } : layer),
      },
    } : source),
  });
}
function showOnly(sourceId) {
  const previous = project;
  const restore = solo?.restore ?? new Map(project.sources.map(source => [source.id, source.visible !== false]));
  solo = { sourceId, restore };
  setUndo(previous);
  setVisibilities({ ...project, sources: project.sources.map(source => ({ ...source, visible: source.id === sourceId })) });
  ui.openSources.add(sourceId);
  renderPanel();
}
function showAllAgain() {
  if (!solo) return;
  const previous = project;
  const { restore } = solo;
  solo = null;
  setUndo(previous);
  setVisibilities({ ...project, sources: project.sources.map(source => ({ ...source, visible: restore.get(source.id) ?? true })) });
  $("search").focus();
}

// Live styling from the layer options. A drag previews without saving; letting go saves, and Undo returns to the
// style from before the drag. Any other change in between starts a new Undo point.
let styleBase = null;
function restyleLayer(sourceId, layerId, style, final, { legend = false } = {}) {
  if (!styleBase) styleBase = project;
  const previous = project.sources.find(source => source.id === sourceId);
  const source = {
    ...previous,
    dataset: {
      ...previous.dataset,
      layers: previous.dataset.layers.map(layer => layer.id === layerId ? { ...layer, style } : layer),
    },
  };
  // The package's hand-made legend describes its original colours; a colour change takes over with a generated one.
  if (legend && final) delete source.dataset.legend;
  project = { ...project, sources: project.sources.map(item => item === previous ? source : item), revision: project.revision + 1 };
  if (active === previous) active = source;
  mapLayers = renderLayers(project);
  querySource(source);
  renderMap();
  if (!final) return;
  const base = styleBase;
  styleBase = null;
  setUndo(base);
  renderPanel();
  saveWorkspace();
}
function zoomTo(sourceId, layerId) {
  const source = project.sources.find(item => item.id === sourceId);
  const { selection } = stateOf(source);
  const features = layerId ? selection.collections.get(layerId) ?? [] : selection.result;
  if (!features.length) {
    transientNotice(`Nothing to show from ${source.dataset.title}: it is hidden or no records match.`);
    return;
  }
  if (compactExplorer.matches) explore(false);
  fitFeatures(features, 250);
}
function moveStack(sourceId, layerId, step) {
  const source = project.sources.find(item => item.id === sourceId);
  const layer = source.dataset.layers.find(item => item.id === layerId);
  const key = layerKey(source, layer);
  const next = moveLayer(project, key, step);
  if (next === project) {
    transientNotice(`${layer.label} is already drawn ${step > 0 ? "on top" : "at the bottom"}.`);
    return;
  }
  setUndo(project);
  commitProject(next, { quiet: true });
  const stack = stackedLayers(next);
  const index = stack.findIndex(entry => entry.key === key);
  const neighbour = stack[index - step]?.layer;
  transientNotice(neighbour ? `${layer.label} is now drawn ${step > 0 ? "above" : "below"} ${neighbour.label}.` : `${layer.label} moved.`, undoAction());
}
function moveSourceTo(sourceId, index) {
  const source = project.sources.find(item => item.id === sourceId);
  const next = moveSource(project, sourceId, index);
  if (next === project) return;
  setUndo(project);
  commitProject(next, { quiet: true });
  const list = sourceOrder(next);
  const below = list[list.findIndex(item => item.id === sourceId) + 1];
  transientNotice(below ? `${source.dataset.title} is now drawn above ${below.dataset.title}.` : `${source.dataset.title} is now drawn at the bottom.`, undoAction());
}
function removeWorkspaceSource(sourceId) {
  const previous = project;
  const source = project.sources.find(item => item.id === sourceId);
  const next = removeSource(project, sourceId);
  setUndo(previous);
  commitProject(next);
  transientNotice(`Removed ${source.dataset.title}.`, undoAction());
  (next.sources.length ? $("search") : $("toggle-layers")).focus();
}
function finishRename(sourceId, value, save) {
  ui.renaming = null;
  const next = save ? renameSource(project, sourceId, value) : project;
  if (next === project) {
    renderPanel();
  } else {
    setUndo(project);
    commitProject(next, { quiet: true });
    transientNotice(`Renamed to ${next.sources.find(item => item.id === sourceId).dataset.title}.`, undoAction());
  }
  document.querySelector(`[data-focus="${CSS.escape("open|" + sourceId)}"]`)?.focus();
}
// Folders: an item's index among its siblings (in its folder, or at the top level).
function listIndex(id) {
  const find = nodes => {
    const index = nodes.findIndex(node => node.id === id);
    if (index >= 0) return index;
    for (const node of nodes) if (node.children) { const inner = find(node.children); if (inner >= 0) return inner; }
    return -1;
  };
  return find(listEntries(project));
}
const folderOf = folderId => project.folders?.find(folder => folder.id === folderId);
const itemName = id => project.sources.find(source => source.id === id)?.dataset.title ?? folderOf(id)?.title;
// Where an item ended up among its siblings, said as what it is now drawn above.
function placeNotice(next, id) {
  const find = nodes => {
    const index = nodes.findIndex(node => node.id === id);
    if (index >= 0) return nodes[index + 1] ?? null;
    for (const node of nodes) if (node.children) { const found = find(node.children); if (found !== undefined) return found; }
    return undefined;
  };
  const below = find(listEntries(next));
  const name = node => node.source?.dataset.title ?? node.folder?.title;
  return below ? `${itemName(id)} is now drawn above ${name(below)}.` : `${itemName(id)} is now drawn at the bottom${parentOf(next, id) ? " of " + parentOf(next, id).title : ""}.`;
}
// A folder change with its own Undo and notice; focus goes back to the row it was made from.
function commitFolderChange(next, text, focus) {
  if (next === project) return renderPanel();
  setUndo(project);
  commitProject(next, { quiet: true });
  transientNotice(text, undoAction());
  if (focus) document.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus();
}
// A new folder: holding a source (from its menu), or empty at the top of the list or of a folder.
function newFolder(sourceId = null, parentId = null) {
  const taken = new Set((project.folders ?? []).map(folder => folder.title));
  let title = "New folder";
  for (let n = 2; taken.has(title); n++) title = `New folder ${n}`;
  try {
    const { project: next, folder } = addFolder(project, title, sourceId ? [sourceId] : [], parentId);
    setUndo(project);
    commitProject(next, { quiet: true });
    transientNotice(sourceId ? `${itemName(sourceId)} is now in a new folder.`
      : parentId ? `New folder in ${folderOf(parentId).title}.` : "New folder. Drag layers into it.", undoAction());
    folderActions.renameFolder(folder.id);
  } catch (error) {
    transientNotice(error.message);
  }
}
function setFolderVisibility(folderId, visible) {
  const inside = new Set(folderSources(project, folderId).map(source => source.id));
  setVisibilities({ ...project, sources: project.sources.map(source => inside.has(source.id) ? { ...source, visible } : source) });
}
const folderActions = {
  newFolder,
  setFolderVisibility,
  folderList,
  // Drag and drop in the list: into a folder (null: the top level) at an index among what is there.
  moveNode(id, parentId, index) {
    const was = parentOf(project, id);
    let next;
    try {
      next = moveNode(project, id, parentId, index);
    } catch (error) {
      return transientNotice(error.message);
    }
    const target = parentId && folderOf(parentId);
    if (target?.collapsed) next = setFolderCollapsed(next, parentId, false);
    commitFolderChange(next, (target?.id ?? null) === (was?.id ?? null) ? placeNotice(next, id)
      : target ? `Moved ${itemName(id)} to ${target.title}.` : `Took ${itemName(id)} out of ${was.title}.`, "grip|" + id);
  },
  moveToFolder(id, folderId) {
    const was = parentOf(project, id);
    const next = moveToFolder(project, id, folderId);
    commitFolderChange(next, folderId ? `Moved ${itemName(id)} to ${folderOf(folderId).title}.`
      : `Took ${itemName(id)} out of ${was.title}.`, "open|" + id);
  },
  duplicateSource(sourceId) {
    const { project: next, source } = duplicateSource(project, sourceId);
    commitFolderChange(next, `Made a copy: ${source.dataset.title}. Drag it into another folder to keep it there too.`, "open|" + source.id);
  },
  collapseFolder(folderId, collapsed) {
    project = setFolderCollapsed(project, folderId, collapsed);
    renderPanel();
    saveWorkspace();
  },
  // A closed folder opened by holding something over it stays open once the drop lands inside it.
  openFolder(folderId) {
    project = setFolderCollapsed(project, folderId, false);
  },
  moveFolder: (folderId, step) => folderActions.moveFolderTo(folderId, listIndex(folderId) + step),
  moveFolderTo(folderId, index) {
    const next = moveFolder(project, folderId, index);
    commitFolderChange(next, placeNotice(next, folderId), "grip|" + folderId);
  },
  renameFolder(folderId) {
    ui.renamingFolder = folderId;
    renderPanel();
    const input = document.querySelector(".folder-row .source-rename");
    input?.focus();
    input?.select();
  },
  finishFolderRename(folderId, value, save) {
    ui.renamingFolder = null;
    const next = save ? renameFolder(project, folderId, value) : project;
    commitFolderChange(next, `Renamed to ${next.folders?.find(folder => folder.id === folderId)?.title}.`, "open|" + folderId);
    if (next === project) document.querySelector(`[data-focus="${CSS.escape("open|" + folderId)}"]`)?.focus();
  },
  removeFolder(folderId) {
    const title = folderOf(folderId).title;
    commitFolderChange(removeFolder(project, folderId), `Ungrouped ${title}; its contents stay on the map.`);
  },
  zoomToFolder(folderId) {
    const features = folderSources(project, folderId).flatMap(source => stateOf(source).selection.result);
    if (!features.length) {
      transientNotice(`Nothing to show from ${folderOf(folderId).title}: it is empty, hidden or no records match.`);
      return;
    }
    if (compactExplorer.matches) explore(false);
    fitFeatures(features, 250);
  },
};
function scrollToItem(selector) {
  if (!explorerIsOpen()) return;
  queueMicrotask(() => document.querySelector(selector)?.scrollIntoView({ block: "nearest" }));
}
const panelActions = {
  setSourceVisibility, setLayerVisibility, setGroupVisibility, removeEstimates, setEstimateVisibility,
  restyle: restyleLayer,
  zoomTo,
  move: moveStack,
  removeSource: removeWorkspaceSource,
  stack: stackedLayers,
  sourceOrder,
  key: layerKey,
  palette: paletteColor,
  queryLayers,
  refresh,
  // Several sources and layers can be open at once; the one opened last becomes the active source.
  openSource(sourceId, open = true) {
    if (open) {
      ui.openSources.add(sourceId);
      active = project.sources.find(source => source.id === sourceId) ?? active;
    } else {
      ui.openSources.delete(sourceId);
      for (const key of ui.openLayers) if (JSON.parse(key)[0] === sourceId) ui.openLayers.delete(key);
    }
    renderPanel();
  },
  openLayer(key, { filters = false, open = true } = {}) {
    if (!open) ui.openLayers.delete(key);
    else {
      ui.openLayers.add(key);
      ui.openSources.add(JSON.parse(key)[0]);
      active = project.sources.find(source => source.id === JSON.parse(key)[0]) ?? active;
    }
    renderPanel();
    if (filters) queueMicrotask(() => document.querySelector(".layer-body select, .layer-body #groups input")?.focus());
  },
  clearFacet(sourceId, field) {
    explorers.get(sourceId)?.facets.delete(field);
    refresh();
  },
  solo: showOnly,
  reviewSource: sourceId => editor.reviewSource(sourceId),
  moveSource: (sourceId, step) => moveSourceTo(sourceId, listIndex(sourceId) + step),
  moveSourceTo,
  listEntries,
  ...folderActions,
  renameSource(sourceId) {
    ui.renaming = sourceId;
    renderPanel();
    const input = document.querySelector(".source-rename");
    input?.focus();
    input?.select();
  },
  finishRename,
  // From a search result back to the list, with that layer open.
  reveal(sourceId, key) {
    searchText = "";
    $("search").value = "";
    more.clear();
    if (!inView(project.sources.find(source => source.id === sourceId), ui.view, explorers)) ui.view = "all";
    ui.openSources.add(sourceId);
    ui.openLayers.add(key);
    refresh();
    scrollToItem(`.layer-item[data-layer="${CSS.escape(key)}"]`);
    document.querySelector(`[data-focus="${CSS.escape("open|" + key)}"]`)?.focus();
  },
  pick: (feature, source) => pick(feature, source, true),
  // More rows of one group; focus moves to the first new row.
  showMore(key, shown) {
    more.set(key, shown + 20);
    renderPanel();
    document.querySelector(`[data-focus="${CSS.escape(`result|${key}|${shown}`)}"]`)?.focus();
  },
  fitResults: () => {
    if (compactExplorer.matches) explore(false);
    fitResults(250);
  },
};

// The map's name sits at the top. It opens a menu: Rename, New map, Open and Export the map file.
function editWorkspaceName() {
  const input = $("workspace-name-input");
  input.value = project.title ?? workspaceTitle(project);
  $("workspace-name").hidden = true;
  input.hidden = false;
  input.focus();
  input.select();
}
function finishWorkspaceName(save) {
  const input = $("workspace-name-input");
  if (input.hidden) return;
  input.hidden = true;
  $("workspace-name").hidden = false;
  const value = input.value.replace(/\s+/g, " ").trim();
  if (save && value !== (project.title ?? workspaceTitle(project))) {
    const previous = project;
    // Typing the default name back keeps the map without a title of its own.
    project = retitle(project, value && value !== workspaceTitle({ ...project, title: undefined }) ? value : "");
    setUndo(previous);
    showWorkspaceName();
    saveWorkspace();
    transientNotice(project.title ? `Map renamed to ${project.title}.` : "Map name reset.", undoAction());
  }
  $("workspace-name").focus();
}
$("workspace-name").onclick = () => showMenu($("map-menu"), $("workspace-name"));
onMenuItem($("map-rename"), editWorkspaceName);
onMenuItem($("map-new"), newMap);
onMenuItem($("map-delete"), deleteCurrentMap);
onMenuItem($("open"), () => requestOpen());
onMenuItem($("export"), () => exportWorkspace());
onMenuItem($("map-proposal"), () => editor.openProposalFile());
$("workspace-name-input").onkeydown = event => {
  if (event.key === "Enter") { event.preventDefault(); finishWorkspaceName(true); }
  else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finishWorkspaceName(false); }
};
$("workspace-name-input").onblur = () => finishWorkspaceName(true);

function pickMapRecord(key) {
  const hit = rendered.get(key);
  if (!hit) return;
  // The list follows the map: the picked record's source and layer open, and the list scrolls to them.
  const layer = resultLayer(hit.source.dataset, hit.feature, queryLayers(hit.source));
  // During a search the results stay; the list shows the record's place once the search is cleared.
  if (!inView(hit.source, ui.view, explorers)) ui.view = "all";
  ui.openSources.add(hit.source.id);
  if (layer) ui.openLayers.add(layerKey(hit.source, layer));
  if (!searchText.trim()) {
    renderPanel();
    if (layer) scrollToItem(`.layer-item[data-layer="${CSS.escape(layerKey(hit.source, layer))}"]`);
  }
  pick(hit.feature, hit.source);
  // Keep the picked record in view beside the details card.
  viewer.reveal([hit.feature], overlayPadding());
}

function recordTitle(dataset, feature) {
  return String(prop(feature.properties, dataset.details.titleField) || feature.id);
}

// Several records under one click: list them in the details card and let the owner choose.
function pickMapRecords(keys) {
  const hits = keys.map(key => [key, rendered.get(key)]).filter(([, hit]) => hit);
  if (hits.length < 2) {
    if (hits.length) pickMapRecord(hits[0][0]);
    return;
  }
  closeDetail();
  returnFocus = document.activeElement;
  if (compactExplorer.matches) explore(false);
  $("detail-title").textContent = `${hits.length} records here`;
  const list = document.createElement("div");
  list.className = "pick-list";
  for (const [key, { source, feature }] of hits) {
    const { dataset } = source;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "result";
    const title = document.createElement("span");
    title.className = "result-title";
    title.textContent = recordTitle(dataset, feature);
    button.append(title);
    const layer = resultLayer(dataset, feature, queryLayers(source));
    const meta = document.createElement("span");
    meta.className = "result-meta";
    const dot = document.createElement("span");
    dot.className = "result-dot";
    dot.setAttribute("aria-hidden", "true");
    if (layer) dot.style.setProperty("--swatch", symbolColor(feature, layer.style));
    meta.append(dot, [layer?.label, project.sources.length > 1 ? dataset.title : ""].filter(Boolean).join(" · "));
    button.append(meta);
    button.onclick = () => pickMapRecord(key);
    list.append(button);
  }
  $("fields").replaceChildren(list);
  $("detail").hidden = false;
  if (compactExplorer.matches) sheets.detail.open();
  list.querySelector("button").focus({ preventScroll: true });
}

// A tooltip with the record title under a mouse pointer (not shown for touch).
function hoverRecords(keys, point) {
  const tip = $("map-tip");
  const hits = keys.map(key => rendered.get(key)).filter(Boolean);
  if (!hits.length || !point) {
    tip.hidden = true;
    return;
  }
  const [{ source, feature }] = hits;
  tip.textContent = recordTitle(source.dataset, feature) + (hits.length > 1 ? ` · +${hits.length - 1} more` : "");
  tip.hidden = false;
  const box = $("map").getBoundingClientRect(), size = tip.getBoundingClientRect();
  tip.style.left = Math.min(point.x + 14, box.width - size.width - 8) + "px";
  tip.style.top = (point.y + 18 + size.height > box.height ? point.y - size.height - 10 : point.y + 18) + "px";
}

function fitResults(duration = 0) {
  if (!project.sources.length) return;
  fitFeatures(allResults(), duration);
}

// Assistant view actions go through the same state as typing a search or choosing a filter.
function setExplorerState(source, search, facets) {
  searchText = search;
  $("search").value = search;
  more.clear();
  const state = stateOf(source);
  state.facets.clear();
  for (const [field, set] of facets) state.facets.set(field, new Set(set));
  active = source;
  if (!search.trim()) ui.openSources.add(source.id);
  refresh();
}
function applyAssistantView(view) {
  const source = project.sources.find(item => item.id === view.sourceId);
  const state = stateOf(source);
  const before = { activeId: active.id, sourceId: source.id, search: searchText, facets: new Map(state.facets) };
  setExplorerState(source, view.search ?? searchText, view.facets ?? state.facets);
  if (view.fit) fitResults(250);
  return () => {
    // A removed source has no view to return to.
    const target = project.sources.find(item => item.id === before.sourceId);
    if (!target) return false;
    setExplorerState(target, before.search, before.facets);
    active = project.sources.find(item => item.id === before.activeId) ?? active;
    return true;
  };
}

// The theme follows the system until the owner picks one; the choice is remembered in this browser.
const THEME_KEY = "maptory.theme";
function storedTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch { return null; }
}
function applyTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  $("theme").setAttribute("aria-pressed", String(dark));
  document.querySelector('meta[name="theme-color"]').content = dark ? "#121214" : "#faf8f4";
}
const startDark = storedTheme() ? storedTheme() === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
applyTheme(startDark);
// Map, satellite or hybrid, apart from the theme; remembered in this browser.
const BASEMAP_KEY = "maptory.basemap";
const BASEMAP_LABELS = { map: "Map", satellite: "Satellite", hybrid: "Hybrid" };
function storedBasemap() {
  try { return localStorage.getItem(BASEMAP_KEY); } catch { return null; }
}
function showBasemap(basemap) {
  $("basemap").ariaLabel = "Basemap: " + BASEMAP_LABELS[basemap];
  for (const item of $("basemap-menu").querySelectorAll("[data-basemap]"))
    item.setAttribute("aria-checked", String(item.dataset.basemap === basemap));
}
const startBasemap = BASEMAP_LABELS[storedBasemap()] ? storedBasemap() : "map";
showBasemap(startBasemap);
try {
  viewer = new ViewerMap($("map"), pickMapRecord, setBaseNotice, {
    dark: startDark,
    basemap: startBasemap,
    onReady: () => { $("map-loading").hidden = true; },
    onPickMany: pickMapRecords,
    onHover: hoverRecords,
  });
  // Undo and the theme switch sit with the zoom buttons, so they move with them when a side panel opens.
  const tools = document.querySelector(".map-tools");
  tools.classList.add("maplibregl-ctrl", "maplibregl-ctrl-group");
  viewer.map.addControl({ onAdd: () => tools, onRemove: () => {} }, "top-right");
} catch (error) {
  console.error("maptory: MapLibre initialization failed", error);
  viewer = new FallbackMap($("map"), pickMapRecord);
  // The basic view draws no basemap, so there is nothing to switch.
  $("basemap").hidden = true;
  $("map-loading").hidden = true;
  // Technical detail stays in the console; the notice explains the consequence.
  setBaseNotice("Basic map view · WebGL is not available in this browser; the data is drawn in a simple view.");
}

// Example maps always join the map as more layers, whether it is empty or not; Undo takes them off again.
function addExample(raw) {
  const datasets = raw.format === "maptory-workspace" ? checkWorkspace(structuredClone(raw)).sources.map(source => source.dataset) : [raw];
  const next = addSources(project, structuredClone(datasets));
  setUndo(project);
  ui.adding = false;
  commitProject(next);
  if (!explorerIsOpen() && !compactExplorer.matches) explore(true);
}
function exampleButton({ title, path }) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = title;
  button.onclick = async () => {
    const before = project;
    const request = ++loadNumber;
    const current = () => request === loadNumber && project === before;
    // A slow download shows on the button itself, so the click never looks ignored.
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.dataset.loading = "Loading…";
    try {
      const response = await fetch(path);
      if (!response.ok) throw Error("The example map couldn't be loaded. Check the connection and try again.");
      const raw = await response.json();
      if (current()) {
        addExample(raw);
        $("search").focus();
      }
    } catch (error) {
      if (current()) message("error", error.message);
    } finally {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      delete button.dataset.loading;
    }
  };
  return button;
}
for (const example of catalog.examples) $("example-maps").append(exampleButton(example));

function requestOpen() {
  // Only when the local copy can't be read does a file replace the map, so only then is there anything to confirm.
  if (project?.sources.length && (storageReadFailed || !storage)) {
    $("open-confirm").showModal();
    return;
  }
  chooseFile();
}
function chooseFile() {
  // Opening a file changes the map, so a review in progress is closed first.
  if ($("studio").open) {
    $("studio-x").click();
    if ($("studio").open) return;
  }
  $("file").click();
}
$("empty-open").onclick = requestOpen;
$("open-cancel").onclick = () => $("open-confirm").close();
$("open-export").onclick = () => exportWorkspace();
$("open-replace").onclick = () => {
  $("open-confirm").close();
  chooseFile();
};
$("file").onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || !project) return;
  const n = ++loadNumber;
  try {
    if (file.size > 100 * 1024 * 1024)
      throw Error("Over the 100 MB file limit.");
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      throw Error(`${file.name} isn't a valid maptory or GeoJSON file. Tables (CSV) are added with Add data.`);
    }
    if (n === loadNumber) await openFile(raw);
  } catch (e) {
    if (n === loadNumber) message("error", e.message);
  }
};
function exportName(project, dataset, wholeMap, date = new Date()) {
  // A named map is saved under its name.
  const base = wholeMap && project.title ? project.title.trim().replace(/\s+/g, "-")
    : wholeMap && project.sources.length > 1 ? "maptory-map-" + date.toISOString().slice(0, 10)
    : (dataset?.id ?? "map");
  return base.replace(/[^\p{L}\d_-]/gu, "-") + ".maptory.json";
}
function exportWorkspace() {
  if (!project?.sources.length) return;
  const dataset = active?.dataset;
  const whole = project.sources.length !== 1 || project.groups.length || project.layerOrder?.length || project.folders?.length || project.title || active?.visible === false;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(whole ? project : dataset) + "\n"], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = exportName(project, dataset, whole);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Typing waits for a short pause before the query, map and list are rebuilt, which keeps large files responsive.
let searchTimer;
$("search").oninput = event => {
  searchText = event.target.value;
  more.clear();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refresh, 150);
};
$("fit-workspace").onclick = () => fitResults(250);
$("clear-explorer").onclick = () => {
  searchText = "";
  $("search").value = "";
  more.clear();
  refresh();
  $("search").focus();
};
for (const button of document.querySelectorAll(".list-view"))
  button.onclick = () => {
    ui.view = ui.view === button.dataset.view && button.dataset.view !== "all" ? "all" : button.dataset.view;
    renderPanel();
  };
$("collapse-all").onclick = () => {
  ui.openSources.clear();
  ui.openLayers.clear();
  renderPanel();
};
$("clear-filters").onclick = () => {
  for (const state of explorers.values()) state.facets.clear();
  if (ui.view === "filtered") ui.view = "all";
  refresh();
  $("search").focus();
};
$("show-all-again").onclick = showAllAgain;
$("add-folder").onclick = () => newFolder();
// The Layers panel can be made wider or narrower on desktop; the width is remembered on this device.
{
  const handle = $("explorer-resize"), panel = $("explorer"), KEY = "maptory.panelWidth", DEFAULT = 320, MIN = 280;
  const max = () => Math.max(MIN, Math.min(640, Math.round(innerWidth * 0.6)));
  const setWidth = (width, save = true) => {
    const value = Math.round(Math.max(MIN, Math.min(max(), width)));
    document.documentElement.style.setProperty("--shell-panel-width", value + "px");
    handle.setAttribute("aria-valuenow", String(value));
    handle.setAttribute("aria-valuemin", String(MIN));
    handle.setAttribute("aria-valuemax", String(max()));
    if (save) localStorage.setItem(KEY, String(value));
  };
  setWidth(Number(localStorage.getItem(KEY)) || DEFAULT, false);
  const place = () => {
    const box = panel.getBoundingClientRect();
    handle.hidden = !box.width || compactExplorer.matches;
    handle.style.top = box.top + "px";
    handle.style.left = box.right - 5 + "px";
    handle.style.height = box.height + "px";
  };
  place();
  new ResizeObserver(place).observe(panel);
  new MutationObserver(place).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  addEventListener("resize", place);
  handle.onpointerdown = event => {
    if (event.button !== 0) return;
    handle.setPointerCapture(event.pointerId);
    handle.classList.add("active");
    const left = panel.getBoundingClientRect().left;
    handle.onpointermove = move => setWidth(move.clientX - left);
    handle.onpointerup = handle.onpointercancel = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
      handle.classList.remove("active");
    };
  };
  handle.ondblclick = () => setWidth(DEFAULT);
  handle.onkeydown = event => {
    const now = Number(handle.getAttribute("aria-valuenow"));
    const next = { ArrowLeft: now - 16, ArrowRight: now + 16, Home: MIN, End: max() }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setWidth(next);
  };
}
$("add-data").onclick = () => {
  ui.adding = !ui.adding;
  renderPanel();
  if (ui.adding) queueMicrotask(() => $("add-data-panel").scrollIntoView({ block: "nearest" }));
};
$("studio-file").onchange = async event => {
  const files = [...event.target.files];
  event.target.value = "";
  ui.adding = false;
  renderPanel();
  await editor.add(files);
};
$("toggle-layers").onclick = () => {
  closeDetail();
  explore(!explorerIsOpen());
};
$("theme").onclick = () => {
  const dark = !document.documentElement.classList.contains("dark");
  applyTheme(dark);
  try { localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); } catch {}
  viewer?.setTheme(dark);
};
$("basemap").onclick = () => showMenu($("basemap-menu"), $("basemap"), { before: true });
for (const item of $("basemap-menu").querySelectorAll("[data-basemap]"))
  onMenuItem(item, () => {
    const basemap = item.dataset.basemap;
    showBasemap(basemap);
    try { localStorage.setItem(BASEMAP_KEY, basemap); } catch {}
    viewer?.setBasemap?.(basemap);
  });
$("close").onclick = () => closeDetail(true);
document.addEventListener("keydown", (e) => {
  // An open options popover or menu takes Esc for itself.
  if (e.key !== "Escape" || $("studio").open || document.querySelector(".layer-options:popover-open, .map-menu:popover-open")) return;
  if (!$("detail").hidden) closeDetail(true);
  else if (explorerIsOpen() && (compactExplorer.matches || $("explorer").contains(document.activeElement))) {
    explore(false);
    $("toggle-layers").focus();
  }
});
async function start() {
  try {
    let saved;
    try {
      storage = await openWorkspaceStorage();
      saved = await restoreWorkspace(storage);
    } catch {
      storageReadFailed = true;
      applyProject(workspace([]));
      storageError("The local copy could not be read. You can export new changes.");
      return;
    }
    if (saved) {
      mapId = saved.mapId;
      refreshMaps();
      active = saved.project.sources.find(item => item.id === saved.activeSourceId);
      // The source you were working in opens again in the list.
      if (active) ui.openSources.add(active.id);
      applyProject(saved.project);
      fitResults();
      return;
    }
    // A fresh install opens the example maps as ordinary sources, to look around in and remove at will; the
    // copy is saved at once, so they come back only on a new install. VITE_MAPTORY_INITIAL names one package to
    // open instead (the tests use it).
    const initial = import.meta.env.VITE_MAPTORY_INITIAL;
    if (!initial) {
      await openStarterMap();
      return;
    }
    const response = await fetch(initial);
    if (!response.ok) throw Error("The initial data could not be loaded.");
    applyProject(workspace([await response.json()]));
    fitResults();
  } catch (error) {
    applyProject(workspace([]));
    message("error", error.message);
  }
}
async function openStarterMap() {
  const datasets = await starterDatasets(catalog.examples);
  if (!datasets.length) {
    applyProject(workspace([]));
    return;
  }
  applyProject(addSources(workspace([]), datasets));
  saveWorkspace();
  fitResults();
}
start();
