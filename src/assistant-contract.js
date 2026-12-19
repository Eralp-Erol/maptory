// The app side of the local Claude assistant: the workspace brief Claude reads and the validation every returned
// action passes before it touches the map or the Studio draft. What Claude is told and the reply schema live in
// assistant-prompt.js, which the dev-server bridge imports. No DOM here, so Node tests can import it.
import { options } from "./query.js";
import { prop, values } from "./dataset.js";
import { reviewProposal } from "./proposals.js";
import { reviewTable } from "./table-import.js";
import { reviewSavedLists } from "./saved-lists.js";
import { propose } from "./workspace.js";
import { repairCounts, repairDataset } from "./repair.js";

const VALUES_PER_FIELD = 60;
const quote = value => JSON.stringify(String(value));
// Lower case without a locale; dropping the combining dot lets "istanbul" match "İstanbul" ("İ" lowers to "i̇").
const lower = value => String(value).toLowerCase().replace(/\u0307/g, "");

function valueCounts(dataset, filter) {
  const counts = new Map(options(dataset, filter).map(option => [option.value, 0]));
  for (const feature of dataset.data.features)
    for (const value of new Set(values(prop(feature.properties, filter.field))))
      if (counts.has(value)) counts.set(value, counts.get(value) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

// A compact, deterministic description of the workspace. Feature geometry and record rows stay out of it.
export function workspaceBrief(project, attachment) {
  const lines = [`Workspace: ${project.sources.length} source${project.sources.length === 1 ? "" : "s"}, revision ${project.revision}.`];
  for (const source of project.sources) sourceLines(lines, source);
  if (attachment) {
    lines.push("", `File attached to the panel ${quote(attachment.name)}. Not in the workspace yet; the data tools show it under this id too.`);
    sourceLines(lines, attachment, "Attached file");
  }
  return lines.join("\n");
}

function sourceLines(lines, source, kind = "Source") {
  {
    const { dataset } = source;
    lines.push("", `${kind} ${quote(dataset.title)} id=${quote(source.id)}${source.visible === false ? " (hidden)" : ""}: ${dataset.data.features.length} map records.`);
    lines.push("Layers:");
    for (const layer of dataset.layers) {
      const style = ["color", "size", "opacity"].filter(key => layer.style[key] !== undefined)
        .map(key => `${key} ${layer.style[key]}`).join(", ");
      lines.push(`- ${quote(layer.label)} layerId=${quote(layer.id)}: ${layer.geometry}, ${layer.visible === false ? "hidden" : "visible"}` +
        `${layer.group ? ", group " + quote(layer.group) : ""}${style ? ", " + style : ""}`);
    }
    if (dataset.filters.length) {
      lines.push("Filter fields (value: record count):");
      for (const filter of dataset.filters) {
        const counts = valueCounts(dataset, filter);
        const shown = counts.slice(0, VALUES_PER_FIELD).map(([value, count]) => `${quote(value)}: ${count}`).join(", ");
        const more = counts.length > VALUES_PER_FIELD ? ` (+${counts.length - VALUES_PER_FIELD} more values)` : "";
        lines.push(`- field ${quote(filter.field)} ${quote(filter.label)}: ${shown}${more}`);
      }
    } else lines.push("No filter fields; only free-text search is available.");
    const fields = dataset.details.fields.map(field => field.label ?? field.field).filter(Boolean);
    if (fields.length) lines.push("Detail fields: " + fields.map(quote).join(", ") + ".");
    const mapping = dataset.metadata?.tableMapping;
    const audit = reviewSavedLists(dataset) ?? reviewTable(dataset);
    if (audit) {
      const counts = Object.entries(audit.counts).map(([status, count]) => `${status} ${count}`).join(", ");
      lines.push(mapping
        ? `Imported table. Column mapping: title ${quote(mapping.title)}, latitude ${quote(mapping.lat)}, longitude ${quote(mapping.lon)}. Rows: ${counts}.`
        : `Saved place lists. Rows: ${counts}.`);
    }
    const repairs = dataset.metadata?.assistantRepairs?.length;
    if (repairs) lines.push(`Earlier, ${repairs} cells were fixed by the assistant.`);
  }
}

export function viewSummary(source, state, shown) {
  if (!source) return "Current view: the workspace is empty.";
  const filters = [...state.facets].map(([field, set]) => `${field}=${[...set].join("|")}`).join(", ");
  return `Current view: source ${quote(source.dataset.title)} id=${quote(source.id)}; search ${quote(state.search)}; filters ${filters || "none"}; ${shown} / ${source.dataset.data.features.length} records shown.`;
}

// Turns a reply action into a view the app can apply, or throws a reason the owner can read.
export function checkView(action, project, activeId) {
  if (action?.type !== "view") throw Error("Unknown action type.");
  const source = project.sources.find(item => item.id === (action.source ?? activeId));
  if (!source) throw Error(`"${action.source ?? ""}" is not a source.`);
  const view = { sourceId: source.id, fit: action.fit === true };
  if (action.search !== undefined) {
    if (typeof action.search !== "string" || action.search.length > 200) throw Error("Invalid search text.");
    view.search = action.search;
  }
  if (action.filters !== undefined) {
    if (!action.filters || typeof action.filters !== "object" || Array.isArray(action.filters))
      throw Error("Invalid filters.");
    view.facets = new Map();
    for (const [field, wanted] of Object.entries(action.filters)) {
      const filter = source.dataset.filters.find(item => item.field === field);
      if (!filter) throw Error(`${source.dataset.title}: no "${field}" filter.`);
      if (!Array.isArray(wanted)) throw Error(`The "${filter.label}" filter values are invalid.`);
      if (!wanted.length) continue;
      const known = new Map(options(source.dataset, filter).map(option => [lower(option.value), option.value]));
      const set = new Set();
      for (const value of wanted) {
        const match = known.get(lower(value));
        if (match === undefined) throw Error(`The "${filter.label}" filter has no "${value}" value.`);
        set.add(match);
      }
      view.facets.set(field, set);
    }
  }
  return view;
}

// A proposal action becomes a version 2 packet pinned to the revision Claude was shown. Checking it here as well
// as in Studio lets the panel explain a stale or invalid proposal before anything opens.
export function checkProposal(action, project, revision) {
  if (action?.type !== "proposal") throw Error("Unknown action type.");
  if (project.revision !== revision) throw Error("The workspace changed in the meantime. Ask for the proposal again.");
  const summary = typeof action.summary === "string" && action.summary.trim() ? action.summary.trim() : "Assistant's layer proposal";
  const packet = { version: 2, id: "assistant-" + revision, summary: summary.slice(0, 300), baseRevision: revision, commands: action.commands };
  const review = reviewProposal(project, packet);
  return { packet, layers: review.changes.length };
}

// A mapping action is previewed on a copy first, so the panel can say how many rows it would put on the map.
export function checkMapping(action, project, revision) {
  if (action?.type !== "mapping") throw Error("Unknown action type.");
  if (project.revision !== revision) throw Error("The workspace changed in the meantime. Ask for the proposal again.");
  const source = project.sources.find(item => item.id === action.source);
  const current = source?.dataset.metadata?.tableMapping;
  if (!current) throw Error("This source is not a table whose columns can be mapped.");
  const text = value => (typeof value === "string" ? value : "");
  const mapping = { source: source.id, title: text(action.title) || current.title, lat: text(action.lat), lon: text(action.lon) };
  const next = propose(project, revision, [], [mapping]);
  const before = reviewTable(source.dataset).counts.mapped;
  const after = reviewTable(next.sources.find(item => item.id === source.id).dataset).counts.mapped;
  return { mapping, source: source.dataset.title, before, after, total: Object.keys(source.dataset.records.rows).length };
}

// A repair targets either an applied table source (pinned to the revision Claude saw) or the file attached to the
// panel, which is not in the workspace yet. The repaired dataset is built here so the panel can count it.
export function checkRepair(action, project, revision, attachment, candidates = []) {
  if (action?.type !== "repair") throw Error("Unknown action type.");
  const attached = attachment && action.source === attachment.id;
  if (!attached && project.revision !== revision) throw Error("The workspace changed in the meantime. Ask for the proposal again.");
  const source = attached ? attachment : project.sources.find(item => item.id === action.source);
  if (!source) throw Error("The source to fix was not found.");
  const text = value => (typeof value === "string" ? value : undefined);
  const mapping = { title: text(action.title) || undefined, lat: text(action.lat), lon: text(action.lon) };
  const dataset = repairDataset(source.dataset, { mapping, edits: action.edits ?? [], estimates: action.estimates ?? [], candidates, rules: action.rules });
  const rules = dataset.rulePreviews ?? [];
  const added = (dataset.metadata.assistantRepairs?.length ?? 0) - (source.dataset.metadata.assistantRepairs?.length ?? 0);
  const changedMapping = JSON.stringify(dataset.metadata.tableMapping) !== JSON.stringify(source.dataset.metadata.tableMapping);
  const counts = repairCounts(source.dataset, dataset);
  if (!added && !changedMapping && counts.estimates <= 0) throw Error("The proposal changes nothing in the file.");
  const ruleCells = (dataset.metadata.assistantRepairs ?? []).slice(source.dataset.metadata.assistantRepairs?.length ?? 0).filter(repair => repair.rule).length;
  return { attached: Boolean(attached), sourceId: source.id, title: dataset.title, dataset, edits: added - ruleCells, ruleCells, rules,
    mapping: dataset.metadata.tableMapping, changedMapping, ...counts };
}

export function describeView(view, project) {
  const source = project.sources.find(item => item.id === view.sourceId);
  const parts = [];
  if (project.sources.length > 1) parts.push(source.dataset.title);
  if (view.search !== undefined) parts.push(view.search ? `search "${view.search}"` : "search cleared");
  if (view.facets) {
    const labels = [...view.facets].map(([field, set]) =>
      `${source.dataset.filters.find(f => f.field === field)?.label ?? field}: ${[...set].join(", ")}`);
    parts.push(labels.length ? labels.join(" · ") : "filters cleared");
  }
  if (view.fit) parts.push("shown on the map");
  return parts.join(" · ") || "view";
}
