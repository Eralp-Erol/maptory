import { addSources, propose, checkWorkspace, replaceDataset, sourceOrder } from "./workspace.js";
import { proposalContext, reviewProposal } from "./proposals.js";
import { prop } from "./dataset.js";
import { descriptions } from "./panels.js";
import { isSavedCollection, isSavedTable, reviewSavedLists } from "./saved-lists.js";
import { readSource, reviewTable } from "./table-import.js";
import { withoutEstimates } from "./repair.js";

const el = (id) => document.getElementById(id);
const reviewLabels = {
  mapped: "on the map",
  unmapped: "missing location",
  invalid: "invalid coordinates",
  estimated: "estimated location",
};

const savedReviewLabels = { mapped: "on the map", unknown: "location unknown", conflicts: "conflicting locations" };
// The status labels above name one record; counts use these, singular for one and plural otherwise.
const countLabels = {
  mapped: ["on the map", "on the map"], unmapped: ["missing location", "missing locations"],
  invalid: ["invalid coordinates", "invalid coordinates"], estimated: ["estimated location", "estimated locations"],
  unknown: ["location unknown", "locations unknown"], conflicts: ["location conflict", "location conflicts"],
};
const countLabel = (labels, key, count) =>
  count.toLocaleString("en") + " " + (countLabels[key]?.[count === 1 ? 0 : 1] ?? labels[key]);
const noun = (count, one, many = one + "s") => (count === 1 ? one : many);

// Every cell the assistant changed, with the file's value beside the new one.
// Rule repairs are summarized per rule and column; the cell list is capped so a 50,000-row table stays responsive.
function repairList(repairs) {
  const panel = document.createElement("details"), heading = document.createElement("summary"), items = document.createElement("ul");
  panel.className = "repair-review";
  panel.open = true;
  heading.textContent = `Assistant fixes (${repairs.length.toLocaleString("en")})`;
  const byRule = new Map();
  for (const repair of repairs.filter(repair => repair.rule)) {
    const key = `${repair.rule} · ${repair.column}`;
    byRule.set(key, (byRule.get(key) ?? 0) + 1);
  }
  if (byRule.size) {
    const rules = document.createElement("ul");
    rules.className = "repair-rules";
    for (const [key, count] of byRule) {
      const item = document.createElement("li");
      item.textContent = `Rule ${key}: ${count.toLocaleString("en")} ${noun(count, "cell")}`;
      rules.append(item);
    }
    panel.append(rules);
  }
  for (const repair of repairs.slice(0, 200)) {
    const item = document.createElement("li"), cell = document.createElement("span"), was = document.createElement("del"),
      now = document.createElement("ins"), why = document.createElement("small");
    cell.textContent = `Row ${Number(repair.row) + 2 || repair.row} · ${repair.column}: `;
    was.textContent = repair.before == null || repair.before === "" ? "(empty)" : String(repair.before);
    now.textContent = repair.after === "" ? "(empty)" : repair.after;
    why.textContent = repair.reason;
    item.append(cell, was, " → ", now, why);
    items.append(item);
  }
  if (repairs.length > 200) {
    const more = document.createElement("li");
    more.textContent = `… and ${(repairs.length - 200).toLocaleString("en")} more ${noun(repairs.length - 200, "fix", "fixes")} (the fixed CSV has them all)`;
    items.append(more);
  }
  panel.prepend(heading);
  panel.append(items);
  return panel;
}

// Estimated locations with their OpenStreetMap source, and one button that drops them all from the draft.
function estimateList(estimates, remove) {
  const panel = document.createElement("details"), heading = document.createElement("summary"), items = document.createElement("ul");
  panel.className = "repair-review estimate-review";
  panel.open = true;
  heading.textContent = `Estimated locations (${estimates.length})`;
  for (const estimate of estimates.slice(0, 200)) {
    const item = document.createElement("li"), why = document.createElement("small");
    item.textContent = `Row ${Number(estimate.row) + 2 || estimate.row} · ${estimate.lat.toFixed(5)}, ${estimate.lon.toFixed(5)} · OpenStreetMap ${estimate.candidate}: ${estimate.label}`;
    why.textContent = estimate.reason;
    item.append(why);
    items.append(item);
  }
  if (estimates.length > 200) {
    const more = document.createElement("li");
    more.textContent = `… and ${(estimates.length - 200).toLocaleString("en")} more ${noun(estimates.length - 200, "estimate")}`;
    items.append(more);
  }
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Remove the estimates";
  button.onclick = remove;
  panel.append(heading, items, button);
  return panel;
}

function recordReview(dataset, rows, audit, labels, note) {
  const panel = document.createElement("details");
  const heading = document.createElement("summary");
  const search = document.createElement("input");
  const items = document.createElement("ul");
  const status = document.createElement("select");
  heading.textContent = "Review the records";
  search.type = "search";
  search.placeholder = "Search the records";
  search.ariaLabel = search.placeholder;
  status.ariaLabel = "Location status";
  status.append(new Option("All records", ""));
  for (const [value, label] of Object.entries(labels))
    status.append(new Option(label, value));
  const records = audit?.rows ?? rows.map(record => ({ record }));
  const show = () => {
    items.replaceChildren();
    const term = search.value.toLowerCase().replace(/\u0307/g, "");
    for (const entry of records.filter(({ record, status: state }) =>
      (!status.value || status.value === state) &&
      Object.values(record).some(value => String(value).toLowerCase().replace(/\u0307/g, "").includes(term))
    ).slice(0, 100)) {
      const row = document.createElement("li");
      row.textContent = String(prop(entry.record, dataset.details.titleField) ?? "Untitled record");
      if (entry.status || note) {
        const label = document.createElement("small");
        label.textContent = entry.status ? labels[entry.status] : note(entry.record);
        row.append(label);
      }
      items.append(row);
    }
    if (!items.childElementCount) {
      const empty = document.createElement("li");
      empty.textContent = "No matches found.";
      items.append(empty);
    }
  };
  panel.ontoggle = () => { if (panel.open) show(); };
  search.oninput = status.onchange = show;
  panel.append(heading, search);
  if (audit) panel.append(status);
  panel.append(items);
  return panel;
}

const changeLabels = {
  visible: "Visibility", group: "Group", color: "Base colour", size: "Symbol size", opacity: "Opacity",
};
function changeValue(value) {
  if (typeof value === "boolean") return value ? "Show" : "Hide";
  if (value === "") return "No group";
  return String(value ?? "Default");
}

function renderProposal(review) {
  const root = el("proposal-review");
  const heading = document.createElement("h3");
  heading.textContent = review.summary;
  root.append(heading);
  for (const { source, layer, fields } of review.changes) {
    const block = document.createElement("div"), name = document.createElement("h4");
    const list = document.createElement("ul");
    name.textContent = source + " · " + layer;
    for (const { field, before, after } of fields) {
      const row = document.createElement("li");
      row.textContent = changeLabels[field] + " · " + changeValue(before) + " → " + changeValue(after);
      list.append(row);
    }
    block.append(name, list);
    root.append(block);
  }
  root.hidden = false;
}


// The Review panel. Files to add and proposals from the assistant are prepared in a draft, shown on the map as a
// preview, and only reach the map with "Add to map" (or "Apply"). It never removes or restyles what is already
// on the map: that happens in the Layers panel, with Undo. So a review stays valid while the map changes; it is
// laid onto the map as it is when it is applied.
// Which fields a record's details show, with an example record that follows the choice.
function detailFieldControls(dataset, update) {
  const panel = document.createElement("details");
  panel.className = "detail-fields";
  const heading = document.createElement("summary");
  heading.textContent = "Detail fields";
  panel.append(heading);
  const visible = new Set(dataset.details.visibleFields ?? dataset.details.fields.map(field => field.field));
  const sample = dataset.data.features[0]?.properties;
  const preview = document.createElement("div");
  preview.className = "detail-field-preview";
  function showPreview() {
    if (sample) preview.replaceChildren(descriptions(sample, dataset.details.fields.filter(entry => visible.has(entry.field))));
  }
  for (const { label, field } of dataset.details.fields) {
    const row = document.createElement("label");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = visible.has(field);
    toggle.onchange = () => {
      if (toggle.checked) visible.add(field);
      else visible.delete(field);
      update(dataset.details.fields.map(entry => entry.field).filter(entry => visible.has(entry)));
      showPreview();
    };
    row.append(toggle, label);
    panel.append(row);
  }
  if (sample) {
    const title = document.createElement("small");
    title.textContent = "Example record";
    panel.append(title, preview);
    showPreview();
  }
  return panel;
}

export function initEditor(current, apply, preview) {
  let draft,
    base,
    epoch = 0,
    pendingImport,
    changed = false,
    undo = null,
    stamp = 0,
    // Sources the draft adds or replaces, and a proposal to lay onto the map again if it changed meanwhile.
    touchedIds = new Set(),
    proposal = null,
    mode = "sources";
  const undoListeners = [];
  const dialog = el("studio"),
    applyButton = el("apply-studio"),
    status = el("studio-status");
  function setUndo(previous = null) {
    undo = previous;
    stamp++;
    el("undo-studio").disabled = !undo;
    for (const listener of undoListeners) listener(stamp);
  }
  const adds = () => [...touchedIds].some(id => !base.sources.some(source => source.id === id));
  // The footer reflects whether the draft differs from the map on screen.
  function syncFooter() {
    applyButton.disabled = !changed || pendingImport !== undefined;
    applyButton.textContent = adds() ? "Add to map" : "Apply";
    el("studio-dirty").textContent = changed ? "There are unapplied changes." : "No changes.";
  }
  function touched() {
    changed = true;
    syncFooter();
  }
  // The preview is the draft laid onto the map as it is now, so changes made meanwhile in the Layers panel show too.
  function previewDraft() {
    const now = current();
    let shown = draft;
    if (now !== base) {
      try { shown = rebase(now); } catch { shown = draft; }
    }
    preview(shown);
  }
  function mutated() {
    epoch++;
    touched();
  }
  function showMode(next, fileTools = false) {
    mode = next;
    el("studio-panel-sources").hidden = next !== "sources";
    el("studio-panel-proposals").hidden = next !== "proposals";
    el("proposal-file-tools").hidden = !fileTools;
  }

  // "How to add saved places" sits with the file chooser in the Layers panel; its targets are the map's sources.
  function importModes(project = current()) {
    const select = el("saved-lists-mode");
    const previous = select.value;
    select.replaceChildren(new Option("New source", '["new"]'));
    let targets = 0;
    // Numbered as in the Layers list, top first.
    for (const [index, source] of (project ? sourceOrder(project) : []).entries()) {
      if (!isSavedCollection(source.dataset)) continue;
      const label = (index + 1) + ". " + source.dataset.layers.map(layer => layer.label).slice(0, 2).join(", ");
      select.append(
        new Option("Merge · " + label, JSON.stringify(["merge", source.id])),
        new Option("Replace · " + label, JSON.stringify(["replace", source.id])),
      );
      targets++;
    }
    if ([...select.options].some(option => option.value === previous)) select.value = previous;
    el("saved-lists-target").hidden = !targets;
  }

  function paint() {
    const reviews = el("studio-records");
    reviews.replaceChildren();
    for (const source of draft.sources) {
      if (!touchedIds.has(source.id)) continue;
      const d = source.dataset;
      const records = Object.values(d.records?.rows ?? {});
      const savedReview = reviewSavedLists(d);
      const audit = savedReview ?? reviewTable(d);
      const labels = savedReview ? savedReviewLabels : reviewLabels;
      const review = document.createElement("section"), heading = document.createElement("h3");
      review.className = "record-source";
      review.dataset.source = source.id;
      review.tabIndex = -1;
      heading.textContent = d.title;
      const summary = document.createElement("small");
      summary.className = "import-review-summary";
      const located = d.data.features.length;
      summary.textContent = [
        `${(records.length || located).toLocaleString("en")} ${noun(records.length || located, "record")}`,
        `${located.toLocaleString("en")} on the map`,
        `${d.layers.length} ${noun(d.layers.length, "layer")}`,
        changed && base.sources.some(item => item.id === source.id) ? "replaces the layers on the map" : "",
      ].filter(Boolean).join(" · ");
      review.append(heading, summary);
      if (audit) {
        const counts = document.createElement("small");
        counts.className = "import-review-counts";
        counts.textContent = Object.entries(audit.counts).map(([key, count]) => countLabel(labels, key, count)).join(" · ");
        review.append(counts);
      }
      const repairs = d.metadata?.assistantRepairs ?? [];
      if (repairs.length) review.append(repairList(repairs));
      const estimates = d.metadata?.assistantEstimates ?? [];
      if (estimates.length) review.append(estimateList(estimates, () => {
        draft = replaceDataset(draft, source.id, withoutEstimates(d));
        mutated();
        paint();
        status.textContent = "Estimated locations were removed from the draft.";
      }));
      if (d.metadata?.tableMapping) {
        const mapping = { ...d.metadata.tableMapping };
        const fieldset = document.createElement("fieldset");
        const legend = document.createElement("legend");
        legend.textContent = "Field mapping";
        fieldset.append(legend);
        for (const [key, label] of [
          ["title", "Title"],
          ["lat", "Latitude"],
          ["lon", "Longitude"],
        ]) {
          const field = document.createElement("label"), select = document.createElement("select");
          field.className = "mapping-field";
          field.append(label, select);
          select.append(
            new Option("Choose " + label.toLowerCase(), ""),
            ...d.details.fields.map((f) => new Option(f.label, f.field)),
          );
          select.value = mapping[key];
          select.onchange = () => {
            mapping[key] = select.value;
          };
          fieldset.append(field);
        }
        const update = document.createElement("button");
        update.type = "button";
        update.textContent = "Preview the mapping";
        update.onclick = () => {
          try {
            draft = propose(draft, draft.revision, [], [{ ...mapping, source: source.id }]);
            mutated();
            paint();
          } catch (e) {
            status.textContent = e.message;
          }
        };
        fieldset.append(update);
        review.append(fieldset);
      }
      if (records.length) {
        const list = recordReview(d, records, audit, labels);
        list.classList.add("record-review");
        review.append(list);
      }
      // Places kept without a pin (e.g. saved places whose location could not be verified), with the reason.
      const unlocated = Object.values(d.records?.unlocated ?? {});
      if (unlocated.length) {
        const list = recordReview(d, unlocated, null, {}, record => record.location_reason ?? "");
        list.classList.add("unlocated-review");
        list.querySelector("summary").textContent = `Places without a pin (${unlocated.length.toLocaleString("en")})`;
        review.append(list);
      }
      if (d.details.fields.length) review.append(detailFieldControls(d, fields => {
        const now = draft.sources.find(item => item.id === source.id).dataset;
        draft = replaceDataset(draft, source.id, { ...now, details: { ...now.details, visibleFields: fields } });
        mutated();
        previewDraft();
      }));
      reviews.append(review);
    }
    syncFooter();
    previewDraft();
  }
  function open(next = "sources", fileTools = false) {
    if (!dialog.open) {
      base = current();
      if (!base) return;
      draft = structuredClone(base);
      epoch++;
      status.textContent = "";
      pendingImport = undefined;
      changed = false;
      touchedIds = new Set();
      proposal = null;
      el("proposal-review").hidden = true;
      el("proposal-review").replaceChildren();
      // Not modal: the map and the Layers panel stay usable while the review is open.
      dialog.show();
    }
    showMode(next, fileTools);
    paint();
  }
  // Reads files into the review. Called from the file chooser in the Layers panel and for files dropped on the map.
  async function add(files) {
    if (!files.length || !current()) return;
    const importMode = JSON.parse(el("saved-lists-mode").value || '["new"]');
    open("sources");
    const token = ++epoch;
    pendingImport = token;
    syncFooter();
    const reading = "Reading files…";
    status.textContent = reading;
    try {
      const data = [];
      for (const file of files) {
        try {
          if (file.size > 100 * 1024 * 1024)
            throw Error("Over the 100 MB file limit.");
          data.push(readSource(file.name, await file.text()));
        } catch (error) {
          throw Error(file.name + " · " + error.message);
        }
      }
      if (token !== epoch || !dialog.open) return;
      const before = new Set(draft.sources.map(source => source.id));
      draft = addSources(draft, data, importMode);
      for (const source of draft.sources) if (!before.has(source.id)) touchedIds.add(source.id);
      const savedAction = data.some(isSavedTable) ? importMode[0] : "new";
      if (savedAction !== "new") touchedIds.add(importMode[1]);
      el("saved-lists-mode").value = '["new"]';
      touched();
      paint();
      status.textContent = {
        merge: "Saved places are ready to merge.",
        replace: "The selected source's content is ready to be replaced.",
      }[savedAction] ?? data.length + " " + noun(data.length, "source") + " ready to add.";
      el("studio-records").lastElementChild?.focus();
    } catch (e) {
      if (token === epoch && dialog.open) status.textContent = e.message;
    } finally {
      if (pendingImport === token) {
        pendingImport = undefined;
        syncFooter();
        if (status.textContent === reading) status.textContent = "";
      }
    }
  }
  // Files dragged over the map show where they go; dropped, they open the review with the files in the preview.
  const dropHint = el("drop-hint");
  document.addEventListener("dragover", (e) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    dropHint.hidden = !current() || !!e.target.closest?.("#assistant");
  });
  document.addEventListener("dragleave", (e) => {
    if (!e.relatedTarget) dropHint.hidden = true;
  });
  document.addEventListener("drop", (e) => {
    dropHint.hidden = true;
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    add([...e.dataTransfer.files]);
  });
  el("copy-chat-context").onclick = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(proposalContext(draft), null, 2));
      status.textContent = "Layer list and map version copied.";
    } catch {
      status.textContent = "The layer list could not be copied.";
    }
  };

  async function loadProposal(load) {
    const token = ++epoch;
    status.textContent = "Reading the layer proposal…";
    try {
      const packet = await load();
      if (token !== epoch || !dialog.open) return;
      const review = reviewProposal(draft, packet);
      draft = review.project;
      proposal = packet;
      touched();
      showMode("proposals", !el("proposal-file-tools").hidden);
      paint();
      const root = el("proposal-review");
      root.replaceChildren();
      renderProposal(review);
      status.textContent = "The proposal is ready. Review the changes and apply them.";
      root.focus();
    } catch (error) {
      if (token === epoch && dialog.open) status.textContent = error.message;
    }
  }

  el("proposal-file").onchange = event => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    return loadProposal(async () => {
      if (file.size > 128 * 1024) throw Error("Over the 128 KB proposal file limit.");
      return JSON.parse(await file.text());
    });
  };

  // The draft laid onto the map as it is now: added sources join it, replaced ones are swapped in, and a
  // proposal is checked against it again.
  function rebase(now) {
    let next = now;
    const before = new Set(base.sources.map(source => source.id));
    for (const id of touchedIds) {
      const source = draft.sources.find(item => item.id === id);
      if (!source) continue;
      if (!before.has(id)) next = { ...next, sources: [...next.sources, structuredClone(source)], revision: next.revision + 1 };
      else if (next.sources.some(item => item.id === id)) next = replaceDataset(next, id, source.dataset);
      else throw Error(`${source.dataset.title} was removed from the map. Close the review and add the file again.`);
    }
    if (proposal) {
      try {
        next = reviewProposal(next, proposal).project;
      } catch {
        throw Error("The map changed after this proposal was made. Ask the assistant for a new one.");
      }
    }
    return next;
  }
  applyButton.onclick = () => {
    try {
      const now = current();
      const next = checkWorkspace(now === base ? draft : rebase(now));
      setUndo(now);
      apply(next);
      dialog.close();
    } catch (e) {
      status.textContent = e.message;
    }
  };
  el("undo-studio").onclick = () => {
    if (!undo) return;
    const previous = undo;
    setUndo(null);
    apply(previous, { undo: true });
  };
  // Closing with unapplied changes asks first, whether from Discard, the × button or Esc.
  function requestClose() {
    if (changed && !window.confirm("Discard the unapplied changes?")) return false;
    dialog.close();
    return true;
  }
  el("studio-cancel").onclick = requestClose;
  el("studio-x").onclick = requestClose;
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    requestClose();
  });
  // A dialog opened without showModal gets no Esc of its own.
  dialog.addEventListener("keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    if (requestClose()) el("search").focus();
  });
  dialog.onclose = () => {
    epoch++;
    proposal = null;
    touchedIds = new Set();
    preview(null);
  };
  // Opens the review with the assistant's result for one source and shows its rows.
  function showSource(id) {
    paint();
    const section = [...el("studio-records").children].find(item => item.dataset.source === id);
    const records = section?.querySelector(".record-review");
    if (records) records.open = true;
    section?.scrollIntoView({ block: "start" });
    section?.focus();
  }
  return {
    setUndo,
    undoStamp: () => stamp,
    refreshPreview() {
      if (dialog.open) previewDraft();
    },
    onUndoChange(listener) {
      undoListeners.push(listener);
    },
    add,
    importModes,
    // A source already on the map, opened from its menu: its rows, places without a pin and detail fields.
    reviewSource(sourceId) {
      open("sources");
      if (!dialog.open || !draft.sources.some(source => source.id === sourceId)) return;
      touchedIds.add(sourceId);
      showSource(sourceId);
    },
    // A column mapping from the assistant, applied to the draft.
    reviewMapping(mapping) {
      open("sources");
      if (!dialog.open) return;
      try {
        draft = propose(draft, draft.revision, [], [mapping]);
        touchedIds.add(mapping.source);
        mutated();
        showSource(mapping.source);
        status.textContent = "The assistant's column mapping is in the preview. Review the rows and press Apply to save.";
      } catch (error) {
        status.textContent = error.message;
      }
    },
    // A repaired table from the assistant: it replaces a source on the map, or joins as a new source when it was
    // a file attached to the assistant.
    reviewRepair({ sourceId, dataset }) {
      open("sources");
      if (!dialog.open) return;
      try {
        let id = sourceId;
        if (sourceId) {
          draft = replaceDataset(draft, sourceId, dataset);
        } else {
          draft = addSources(draft, [structuredClone(dataset)]);
          id = draft.sources.at(-1).id;
        }
        touchedIds.add(id);
        mutated();
        showSource(id);
        status.textContent = "The assistant's fixes are in the preview. Review the changes and press Apply to save.";
      } catch (error) {
        status.textContent = error.message;
      }
    },
    // A layer proposal from the assistant, through the same review.
    review(packet) {
      open("proposals");
      if (!dialog.open) return;
      return loadProposal(async () => packet);
    },
    // The proposal file workflow, from the map menu: copy the layer list for a chat, then choose its answer.
    openProposalFile() {
      open("proposals", true);
      el("copy-chat-context").focus();
    },
  };
}
