import { propose, stackedLayers } from "./workspace.js";

const styleFields = ["color", "size", "opacity"];

function only(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key));
}

function label(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 300;
}

function layerRows(project) {
  return stackedLayers(project).map(({ source, layer, key }) => ({
    key, name: layer.label, source: source.dataset.title,
    sourceId: source.id, layerId: layer.id, geometry: layer.geometry,
    group: layer.group || "", visible: layer.visible !== false, style: layer.style,
  }));
}

export function proposalContext(project) {
  return {
    version: 2,
    baseRevision: project.revision,
    layers: layerRows(project).map(({ key, style, ...row }) => ({
      ...row,
      style: Object.fromEntries(styleFields.filter(field => style[field] !== undefined)
        .map(field => [field, style[field]])),
    })),
  };
}

function selectorKeys(selector, modern) {
  const keys = modern ? ["all", "name", "source", "group", "sourceId", "layerId"] :
    ["all", "name", "source", "group"];
  if (!only(selector, keys)) throw Error("Invalid layer selector.");
  const fields = Object.keys(selector);
  if (!fields.length ||
      ("all" in selector ? selector.all !== true || fields.length !== 1 : !fields.every(field => label(selector[field]))))
    throw Error("Invalid layer selector.");
  if (("sourceId" in selector || "layerId" in selector) &&
      (fields.length !== 2 || !selector.sourceId || !selector.layerId))
    throw Error("Choose source and layer ids together.");
  return fields;
}

export function reviewProposal(project, packet) {
  if (!only(packet, ["version", "id", "summary", "baseRevision", "commands"]) ||
      ![1, 2].includes(packet.version) || !label(packet.id) || !label(packet.summary) ||
      !Array.isArray(packet.commands) || !packet.commands.length || packet.commands.length > 100)
    throw Error("Invalid layer proposal.");
  const modern = packet.version === 2;
  if (modern ? packet.baseRevision !== project.revision : Object.hasOwn(packet, "baseRevision"))
    throw Error("The proposal's workspace version does not match.");

  const rows = layerRows(project);
  const pending = new Map();
  for (const command of packet.commands) {
    if (!only(command, modern ? ["selector", "group", "visible", "style"] : ["selector", "group", "visible"]) ||
        (command.group === undefined && command.visible === undefined && command.style === undefined) ||
        (command.group !== undefined && (typeof command.group !== "string" || command.group.length > 100)) ||
        (command.visible !== undefined && typeof command.visible !== "boolean") ||
        (command.style !== undefined && (!only(command.style, styleFields) || !Object.keys(command.style).length)))
      throw Error("Unsupported layer proposal.");
    const selector = command.selector;
    const keys = selectorKeys(selector, modern);
    const matches = rows.filter(row => selector.all === true ||
      keys.every(key => (pending.get(row.key) ?? row)[key] === selector[key]));
    if (!matches.length) throw Error("A layer or group in the proposal was not found.");
    if (modern && selector.name && matches.length > 1)
      throw Error("Ambiguous layer name. Use source and layer ids.");

    for (const row of matches) {
      const current = pending.get(row.key) ?? row;
      if (command.style?.size !== undefined && (row.geometry === "Polygon" || row.style.zoomSizes))
        throw Error("The proposed layer cannot use a fixed symbol size.");
      pending.set(row.key, {
        ...current,
        group: command.group === undefined ? current.group : command.group.trim(),
        visible: command.visible ?? current.visible,
        style: command.style ? { ...current.style, ...command.style } : current.style,
      });
    }
  }

  const edits = [], changes = [];
  for (const row of rows) {
    const next = pending.get(row.key);
    if (!next) continue;
    const fields = [];
    for (const field of ["visible", "group"])
      if (row[field] !== next[field]) fields.push({ field, before: row[field], after: next[field] });
    for (const field of styleFields)
      if (row.style[field] !== next.style[field])
        fields.push({ field, before: row.style[field], after: next.style[field] });
    if (fields.length) {
      edits.push(next);
      changes.push({ source: row.source, layer: row.name, fields });
    }
  }
  if (!edits.length) throw Error("The proposal does not change the current settings.");
  return {
    project: propose(project, project.revision, edits),
    summary: packet.summary,
    changes,
  };
}
