import { workspace, checkWorkspace, layerKey, replaceDataset, stackedLayers } from "./workspace.js";
import { withoutEstimates } from "./repair.js";
import {initEditor} from "./editor.js";
import { initAssistant } from "./assistant.js";
import { openWorkspaceStorage, restoreWorkspace, storeWorkspace } from "./workspace-storage.js";
import "./style.css";
import { select } from "./query.js";
import { FallbackMap } from "./fallback-map.js";
import { ViewerMap } from "./map.js";
import { $, controls, details, layerControls, results, workspaceLegend } from "./panels.js";
import catalog from "./catalog.json";

const explorers = new Map();
const rendered = new Map();
let project, active, mapLayers, selected, viewer, loadNumber = 0, returnFocus;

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
function transientNotice(text) {
  clearTimeout(noticeTimer);
  message("notice", text);
  noticeTimer = setTimeout(() => {
    noticeTimer = undefined;
    message("notice", baseNotice);
  }, 4000);
}
let storage, storageReadFailed = false, saveNumber = 0;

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
    await storeWorkspace(storage, project, active?.id ?? null);
    if (attempt === saveNumber) $("storage-recovery").hidden = true;
  } catch {
    if (attempt === saveNumber)
      storageError("The workspace could not be saved. Try again or export the changes.");
  }
}

$("storage-retry").onclick = async () => {
  if (storageReadFailed) {
    if (!saveNumber) {
      location.reload();
      return;
    }
    if (!window.confirm("The saved local copy will be replaced with this workspace. Continue?"))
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
    storageError("Local storage could not be reached. Try again or export the workspace.");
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
  $("browse").setAttribute("aria-expanded", String(explorerIsOpen()));
}
function explore(open) {
  if (compactExplorer.matches) document.body.classList.toggle("exploring", open);
  else document.body.classList.toggle("explorer-collapsed", !open);
  syncExplorerToggle();
}
compactExplorer.addEventListener("change", syncExplorerToggle);
syncExplorerToggle();
$("layer-panel").addEventListener("toggle", () => {
  $("toggle-layers").setAttribute("aria-expanded", String($("layer-panel").matches(":popover-open")));
});
// Map padding that keeps fitted features out from under the floating panels and dock.
function overlayPadding() {
  const map = $("map").getBoundingClientRect();
  const pad = { top: 64, right: 56, bottom: 40, left: 40 };
  const visible = node => node && !node.hidden && node.getClientRects().length && getComputedStyle(node).display !== "none";
  const dock = document.querySelector(".shell-dock");
  if (visible(dock)) pad.bottom = Math.max(pad.bottom, map.bottom - dock.getBoundingClientRect().top + 16);
  const rail = document.querySelector(".map-panel-actions");
  if (visible(rail)) pad.bottom = Math.max(pad.bottom, map.bottom - rail.getBoundingClientRect().top + 12);
  for (const panel of [$("explorer"), $("layer-panel")]) {
    if (!visible(panel) || compactExplorer.matches) continue;
    pad.left = Math.max(pad.left, panel.getBoundingClientRect().right - map.left + 24);
  }
  const assistant = $("assistant");
  if (visible(assistant)) {
    const rect = assistant.getBoundingClientRect();
    if (compactExplorer.matches) pad.bottom = Math.max(pad.bottom, map.bottom - rect.top + 16);
    else pad.right = Math.max(pad.right, map.right - rect.left + 24);
  }
  const detail = $("detail");
  if (visible(detail)) {
    const rect = detail.getBoundingClientRect();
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
function pick(f, focus = false) {
  if (!f) return;
  returnFocus = document.activeElement;
  selected = f;
  if (compactExplorer.matches) explore(false);
  details(active.dataset, f);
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

function querySource(source) {
  let state = explorers.get(source.id);
  if (!state) {
    state = { search: "", facets: new Map() };
    explorers.set(source.id, state);
  }
  state.selection = select(source.dataset, queryLayers(source), state.facets, state.search, { hideEstimates: source.showEstimates === false });
}

function renderMap() {
  rendered.clear();
  const multiple = project.sources.length > 1;
  const collections = new Map();
  for (const source of project.sources) {
    const { selection } = explorers.get(source.id);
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
}

function renderResults() {
  const state = explorers.get(active.id);
  const { result } = state.selection;
  const hasQuery = Boolean(state.search.trim() || state.facets.size);
  if (selected && !result.includes(selected)) closeDetail();
  results(active.dataset, result, feature => pick(feature, true), queryLayers(active));
  $("fit").disabled = !result.length;
  $("fit-workspace").disabled = !project.sources.some(source => explorers.get(source.id).selection.result.length);
  $("clear-explorer").hidden = !hasQuery || !!result.length || active.visible === false;
  let guidance = "";
  if (!result.length) {
    if (active.visible === false) guidance = "This source is hidden. You can show it from the Layers menu.";
    else if (!active.dataset.data.features.length) guidance = "No locations to show on the map. Review the records in Data and layers.";
    else if (hasQuery) guidance = "No results match the search and filters.";
    else guidance = "No results in the visible layers. Check the layer settings.";
  }
  message("no-results", guidance);
}

function refresh() {
  if (explorers.get(active.id).search.trim()) $("results").open = true;
  querySource(active);
  renderMap();
  renderResults();
}

function rememberViewport() {
  const state = explorers.get(active?.id);
  if (state) state.viewport = viewer.captureViewport();
}

function activateSource(source, restoreViewport) {
  if (!source || source === active) return;
  rememberViewport();
  active = source;
  showSource();
  const { viewport } = explorers.get(source.id);
  if (restoreViewport && viewport !== undefined) viewer.restoreViewport(viewport);
  saveWorkspace();
}

function applyProject(next, source = next.sources.find(item => item.id === active?.id) ?? next.sources[0]) {
  if (source?.id !== active?.id) rememberViewport();
  project = next;
  active = source;
  mapLayers = renderLayers(next);
  layerControls(next, setSourceVisibility, setLayerVisibility, setGroupVisibility, removeEstimates, setEstimateVisibility);
  workspaceLegend(next);
  const menu = $("active-source");
  const multiple = next.sources.length > 1;
  menu.replaceChildren(...next.sources.map(item => new Option(item.dataset.title, item.id)));
  $("source-picker").hidden = !multiple;
  $("workspace-meta").hidden = !multiple;
  $("workspace-meta").textContent = multiple ? `Workspace · ${next.sources.length} sources` : "";
  $("search").disabled = $("fit").disabled = $("toggle-layers").disabled = !source;
  $("search").hidden = !source;
  $("empty-workspace").hidden = !!source;
  $("results").hidden = !source;
  $("fit-workspace").hidden = !multiple;
  $("export").disabled = !next.sources.length;
  message("error", "");
  // Preserve the explorer and viewport for undo, but release removed sources' query results.
  for (const state of explorers.values()) state.selection = undefined;
  for (const item of next.sources) querySource(item);
  renderMap();
  if (source) {
    showSource();
    return;
  }
  closeDetail();
  message("no-results", "");
  $("clear-explorer").hidden = true;
  $("search").value = "";
  $("title").textContent = "Empty workspace";
  document.title = "maptory";
  $("source").textContent = "";
  $("source").removeAttribute("href");
  for (const id of ["layers", "groups", "filters", "legend", "list", "count"])
    $(id).replaceChildren();
}

function commitProject(next, source, fit = false) {
  const wasEmpty = !active;
  applyProject(next, source);
  if (fit || (wasEmpty && active && explorers.get(active.id).viewport === undefined)) fitResults();
  saveWorkspace();
}

$("active-source").onchange = e => activateSource(
  project.sources.find(source => source.id === e.target.value), true,
);

function preview(draft) {
  if (!draft) {
    renderMap();
    return;
  }
  const collections = new Map();
  for (const source of draft.sources) {
    const { dataset } = source;
    const state = explorers.get(source.id);
    const items = select(dataset, queryLayers(source), state?.facets ?? new Map(), state?.search ?? "", { hideEstimates: source.showEstimates === false });
    for (const layer of dataset.layers) {
      collections.set(layerKey(source, layer), items.collections.get(layer.id) ?? []);
    }
  }
  viewer.update(renderLayers(draft), collections);
}
const editor = initEditor(() => project, commitProject, preview);
const setUndo = editor.setUndo;
initAssistant({
  context: () => {
    const state = active && explorers.get(active.id);
    return { project, active, state, shown: state?.selection?.result.length ?? 0 };
  },
  applyView: applyAssistantView,
  reviewProposal: packet => editor.review(packet),
  reviewMapping: mapping => editor.reviewMapping(mapping),
  reviewRepair: repair => editor.reviewRepair(repair),
});
function openFile(raw) {
  const next = raw.format === "maptory-workspace" ? checkWorkspace(raw) : workspace([raw]);
  const previous = project?.sources.length ? project : null;
  explorers.clear();
  commitProject(next, next.sources[0], true);
  // Replacing a non-empty workspace stays reversible through the same undo as Studio.
  setUndo(previous);
  if (previous) transientNotice("Workspace opened. Use Undo to go back to the previous one.");
}

function showSource() {
  const { dataset } = active;
  const { facets, search } = explorers.get(active.id);
  closeDetail();
  $("active-source").value = active.id;
  $("search").value = search;
  const scoped = project.sources.length > 1;
  $("search").placeholder = scoped ? `Search "${dataset.title}"…` : "Search the data…";
  $("search-label").textContent = scoped ? `${dataset.title}: search` : "Search the data";
  $("title").textContent = dataset.title;
  $("title").title = dataset.title;
  document.title = dataset.title + " · maptory";
  const src = $("source");
  src.textContent = dataset.source ? "Source · " + dataset.source.title : "";
  if (dataset.source) src.href = dataset.source.url;
  else src.removeAttribute("href");
  controls(dataset, facets, refresh);
  renderResults();
}

function editSource(sourceId, edit) {
  const previous = project.sources.find(source => source.id === sourceId);
  const source = edit(previous);
  project = {
    ...project,
    sources: project.sources.map(item => item === previous ? source : item),
    revision: project.revision + 1,
  };
  if (active === previous) active = source;
  querySource(source);
  renderMap();
  workspaceLegend(project);
  renderResults();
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
  commitProject(next, next.sources.find(item => item.id === active?.id) ?? next.sources[0]);
  setUndo(previous);
  transientNotice(`${source.dataset.title}: estimated locations removed. Use Undo to go back.`);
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

function setGroupVisibility(group, visible) {
  project = {
    ...project,
    sources: project.sources.map(source => source.dataset.layers.some(layer => layer.group === group) ? {
      ...source,
      dataset: {
        ...source.dataset,
        layers: source.dataset.layers.map(layer => layer.group === group ? { ...layer, visible } : layer),
      },
    } : source),
    revision: project.revision + 1,
  };
  active = project.sources.find(source => source.id === active?.id) ?? active;
  for (const source of project.sources) querySource(source);
  renderMap();
  layerControls(project, setSourceVisibility, setLayerVisibility, setGroupVisibility, removeEstimates, setEstimateVisibility);
  workspaceLegend(project);
  renderResults();
  saveWorkspace();
}

function pickMapRecord(key) {
  const hit = rendered.get(key);
  if (!hit) return;
  const switched = hit.source !== active;
  activateSource(hit.source, false);
  if (switched) transientNotice(`Searched source: ${hit.source.dataset.title}`);
  pick(hit.feature);
}

function fitResults(duration = 0) {
  if (active) fitFeatures(explorers.get(active.id).selection.result, duration);
}

// Assistant view actions go through the same explorer state as typing a search or choosing a filter.
function setExplorerState(source, search, facets) {
  const state = explorers.get(source.id);
  state.search = search;
  state.facets.clear();
  for (const [field, set] of facets) state.facets.set(field, new Set(set));
  querySource(source);
  renderMap();
  if (source === active) showSource();
  else activateSource(source, false);
  if (search.trim()) $("results").open = true;
}
function applyAssistantView(view) {
  const source = project.sources.find(item => item.id === view.sourceId);
  const state = explorers.get(source.id);
  const before = { activeId: active.id, sourceId: source.id, search: state.search, facets: new Map(state.facets) };
  setExplorerState(source, view.search ?? state.search, view.facets ?? state.facets);
  if (view.fit) fitResults(250);
  return () => {
    // A removed source has no view to return to.
    const target = project.sources.find(item => item.id === before.sourceId);
    if (!target) return false;
    setExplorerState(target, before.search, before.facets);
    const back = project.sources.find(item => item.id === before.activeId);
    if (back && back !== active) activateSource(back, false);
    return true;
  };
}

try {
  viewer = new ViewerMap($("map"), pickMapRecord, setBaseNotice);
} catch (error) {
  console.error("maptory: MapLibre initialization failed", error);
  viewer = new FallbackMap($("map"), pickMapRecord);
  // Technical detail stays in the console; the notice explains the consequence.
  setBaseNotice("Basic map view · WebGL is not available in this browser; the data is drawn in a simple view.");
}

for (const { title, path } of catalog.examples) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = title;
  button.onclick = async () => {
    const emptyWorkspace = project;
    if (!emptyWorkspace || emptyWorkspace.sources.length) return;
    const request = ++loadNumber;
    const current = () => request === loadNumber && project === emptyWorkspace;
    try {
      const response = await fetch(path);
      if (!response.ok) throw Error("The example map could not be loaded.");
      const raw = await response.json();
      if (current()) openFile(raw);
    } catch (error) {
      if (current()) message("error", error.message);
    }
  };
  $("example-maps").append(button);
}

function requestOpen() {
  if (!project?.sources.length) {
    $("file").click();
    return;
  }
  $("open-confirm").showModal();
}
$("open").onclick = requestOpen;
$("empty-open").onclick = requestOpen;
$("open-cancel").onclick = () => $("open-confirm").close();
$("open-export").onclick = () => exportWorkspace();
$("open-replace").onclick = () => {
  $("open-confirm").close();
  $("file").click();
};
$("file").onchange = async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || !project) return;
  const n = ++loadNumber;
  try {
    if (file.size > 100 * 1024 * 1024)
      throw Error("Over the 100 MB file limit.");
    const raw = JSON.parse(await file.text());
    if (n === loadNumber) openFile(raw);
  } catch (e) {
    if (n === loadNumber) message("error", e.message);
  }
};
function exportName(project, dataset, wholeWorkspace, date = new Date()) {
  const base = wholeWorkspace && project.sources.length > 1
    ? "maptory-workspace-" + date.toISOString().slice(0, 10)
    : (dataset?.id ?? "workspace");
  return base.replace(/[^\p{L}\d_-]/gu, "-") + ".maptory.json";
}
function exportWorkspace() {
  if (!project?.sources.length) return;
  const dataset = active?.dataset;
  const whole = project.sources.length !== 1 || project.groups.length || project.layerOrder?.length || active?.visible === false;
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(whole ? project : dataset) + "\n"], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = exportName(project, dataset, whole);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("export").onclick = exportWorkspace;
$("search").oninput = event => {
  explorers.get(active.id).search = event.target.value;
  refresh();
};
$("fit").onclick = () => {
  if (compactExplorer.matches) explore(false);
  fitResults(250);
};
$("fit-workspace").onclick = () => fitFeatures(
  project.sources.flatMap(source => explorers.get(source.id).selection.result),
  250,
);
$("clear-explorer").onclick = () => {
  const state = explorers.get(active.id);
  state.search = "";
  state.facets.clear();
  querySource(active);
  renderMap();
  showSource();
  $("search").focus();
};
$("browse").onclick = event => {
  closeDetail();
  const open = !explorerIsOpen();
  explore(open);
  if (open && event.detail === 0) $("explorer-close").focus();
};
$("theme").onclick = () => {
  const dark = document.documentElement.classList.toggle("dark");
  $("theme").setAttribute("aria-pressed", String(dark));
  viewer?.setTheme(dark);
};
$("explorer-close").onclick = () => {
  explore(false);
  $("browse").focus();
};
$("close").onclick = () => closeDetail(true);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || $("studio").open || $("layer-panel").matches(":popover-open")) return;
  if (selected) closeDetail(true);
  else if (explorerIsOpen() && (compactExplorer.matches || $("explorer").contains(document.activeElement))) {
    explore(false);
    $("browse").focus();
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
      const source = saved.project.sources.find(item => item.id === saved.activeSourceId);
      applyProject(saved.project, source);
      fitResults();
      return;
    }
    // A fresh install starts empty. VITE_MAPTORY_INITIAL can name a package to open first (the tests use it).
    const initial = import.meta.env.VITE_MAPTORY_INITIAL;
    if (!initial) {
      applyProject(workspace([]));
      return;
    }
    const response = await fetch(initial);
    if (!response.ok) throw Error("The initial data could not be loaded.");
    applyProject(workspace([await response.json()]));
    fitResults();
  } catch (error) {
    applyProject(workspace([]));
    message("error", error.message);
  } finally {
    $("open").disabled = false;
    $("studio-open").disabled = false;
  }
}
start();
