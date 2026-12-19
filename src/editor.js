import { addSources, layerKey, propose, checkWorkspace, removeSource, replaceDataset, stackedLayers, moveLayer } from "./workspace.js";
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

function detailFieldControls(dataset, update) {
  const panel = document.createElement("details");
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
      update(dataset.details.fields.map(field => field.field).filter(field => visible.has(field)));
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

function layerStyleControls(layer, onPreview) {
  const panel = document.createElement("details");
  const heading = document.createElement("summary");
  heading.textContent = layer.label + " style";
  panel.className = "layer-style";
  panel.append(heading);
  const fields = document.createElement("div");
  fields.className = "style-fields";
  function input(text, type, value) {
    const label = document.createElement("label"), field = document.createElement("input");
    field.type = type;
    field.value = value;
    label.append(text, field);
    fields.append(label);
    return field;
  }
  const { style, geometry } = layer;
  const color = input("Base colour", "color", style.color);
  const opacity = input("Opacity (0–1)", "number", style.opacity ?? "");
  opacity.min = 0;
  opacity.max = 1;
  opacity.step = "any";
  let size;
  if (geometry !== "Polygon" && !style.zoomSizes) {
    size = input(geometry === "Point" ? "Point radius (px)" : "Line width (px)", "number", style.size ?? "");
    size.min = 0;
    size.max = 64;
    size.step = "any";
  }
  if (style.colorField || style.zoomSizes) {
    const hint = document.createElement("small");
    hint.textContent = [
      style.colorField ? "Colours bound to a data field are kept." : "",
      style.zoomSizes ? "Zoom-dependent widths are kept." : "",
    ].filter(Boolean).join(" ");
    panel.append(hint);
  }
  const preview = document.createElement("button");
  preview.type = "button";
  preview.textContent = "Preview the style";
  preview.onclick = () => {
    if (!opacity.reportValidity() || (size && !size.reportValidity())) return;
    const next = { ...style, color: color.value };
    for (const [key, field] of [["opacity", opacity], ["size", size]]) {
      if (!field) continue;
      if (field.value === "") delete next[key];
      else next[key] = field.valueAsNumber;
    }
    onPreview(next);
  };
  panel.append(fields, preview);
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

const tabs = ["sources", "layers", "proposals"];
function showTab(name, focus = false) {
  for (const tab of tabs) {
    const button = el("studio-tab-" + tab), selected = tab === name;
    button.setAttribute("aria-selected", String(selected));
    button.tabIndex = selected ? 0 : -1;
    el("studio-panel-" + tab).hidden = !selected;
    if (selected && focus) button.focus();
  }
}
for (const [index, tab] of tabs.entries()) {
  const button = el("studio-tab-" + tab);
  button.onclick = () => showTab(tab);
  button.onkeydown = event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    showTab(tabs[(index + step + tabs.length) % tabs.length], true);
  };
}

export function initEditor(current, apply, preview) {
  let draft,
    base,
    epoch = 0,
    pendingImport,
    changed = false,
    undo;
  const dialog = el("studio"),
    applyButton = el("apply-studio"),
    status = el("studio-status");
  // The footer reflects whether the draft differs from the workspace on screen.
  function syncFooter() {
    applyButton.disabled = !changed || pendingImport !== undefined;
    el("studio-dirty").textContent = changed ? "There are unapplied changes." : "No changes.";
  }
  function touched() {
    changed = true;
    syncFooter();
  }
  function previewDraft() {
    const review = el("proposal-review");
    review.hidden = true;
    review.replaceChildren();
    preview(draft);
  }
  function mutated() {
    epoch++;
    touched();
  }
  function paintStack(focusKey, focusStep) {
    const list = el("studio-layer-order");
    const entries = stackedLayers(draft).reverse();
    el("studio-stack").hidden = entries.length === 0;
    list.replaceChildren();
    for (const [index, { key, source, layer }] of entries.entries()) {
      const row = document.createElement("li"), name = document.createElement("span");
      const actions = document.createElement("div");
      name.textContent = layer.label;
      const title = document.createElement("small");
      title.textContent = source.dataset.title;
      name.append(title);
      for (const [step, text] of [[1, "Forward"], [-1, "Back"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = text;
        button.ariaLabel = source.dataset.title + " · " + layer.label + ": move " + (step === 1 ? "forward" : "back");
        button.disabled = step === 1 ? index === 0 : index === entries.length - 1;
        button.onclick = () => {
          draft = moveLayer(draft, key, step);
          mutated();
          paintStack(key, step);
          previewDraft();
        };
        actions.append(button);
      }
      row.append(name, actions);
      list.append(row);
      if (key === focusKey) {
        const buttons = [...actions.children];
        const focused = buttons[focusStep === 1 ? 0 : 1];
        (focused.disabled ? buttons.find(button => !button.disabled) : focused)?.focus();
      }
    }
  }

  function paintImportModes() {
    const select = el("saved-lists-mode");
    const previous = select.value;
    select.replaceChildren(new Option("New source", '["new"]'));
    let targets = 0;
    for (const [index, source] of draft.sources.entries()) {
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
    const list = el("studio-layers"), sources = el("studio-sources"), reviews = el("studio-records");
    list.replaceChildren();
    sources.replaceChildren();
    reviews.replaceChildren();
    el("source-count").textContent = draft.sources.length + " " + noun(draft.sources.length, "source");
    if (!draft.sources.length) {
      const empty = document.createElement("p");
      empty.textContent = "No data sources yet. Start by adding a file.";
      sources.append(empty);
    }
    const reviewSections = new Map();
    for (const [index, source] of draft.sources.entries()) {
      const row = document.createElement("div"), info = document.createElement("div");
      row.className = "source-row";
      const title = document.createElement("strong"), summary = document.createElement("small");
      title.textContent = source.dataset.title;
      const audit = reviewSavedLists(source.dataset) ?? reviewTable(source.dataset);
      const labels = reviewSavedLists(source.dataset) ? savedReviewLabels : reviewLabels;
      const parts = [source.dataset.data.features.length.toLocaleString("en") + " map " + noun(source.dataset.data.features.length, "record"),
        source.dataset.layers.length + " " + noun(source.dataset.layers.length, "layer")];
      const missing = audit ? Object.entries(audit.counts).filter(([key, count]) => key !== "mapped" && count) : [];
      for (const [key, count] of missing) parts.push(countLabel(labels, key, count));
      if (source.visible === false) parts.push("hidden on the map");
      summary.textContent = parts.join(" · ");
      info.append(title, summary);
      if (missing.length) {
        summary.classList.add("source-warning");
        const inspect = document.createElement("button");
        inspect.type = "button";
        inspect.className = "link-button source-inspect";
        inspect.textContent = "Review the records";
        inspect.setAttribute("aria-label", source.dataset.title + ": review the records");
        inspect.onclick = () => {
          const target = reviewSections.get(source.id);
          const records = target?.querySelector(".record-review");
          if (records) records.open = true;
          target?.scrollIntoView({ block: "start", behavior: "smooth" });
          (records?.querySelector("summary") ?? target)?.focus();
        };
        info.append(inspect);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "source-remove";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", source.dataset.title + ": remove the source");
      remove.onclick = () => {
        draft = removeSource(draft, source.id);
        mutated();
        paint();
        const nextRemove = sources.querySelectorAll(".source-remove");
        (nextRemove[Math.min(index, nextRemove.length - 1)] ?? el("studio-file")).focus();
        status.textContent = source.dataset.title + " is ready to be removed. Press Apply to save the change.";
      };
      row.append(info, remove);
      sources.append(row);
    }
    for (const source of draft.sources) {
      const d = source.dataset;
      const section = document.createElement("section"),
        h = document.createElement("h3");
      const records = Object.values(d.records?.rows ?? {});
      const savedReview = reviewSavedLists(d);
      const audit = savedReview ?? reviewTable(d);
      const labels = savedReview ? savedReviewLabels : reviewLabels;
      h.textContent = d.title;
      section.append(h);
      const summary = document.createElement("small");
      summary.textContent = (records.length || d.data.features.length) + " " + noun(records.length || d.data.features.length, "record") + " · " + d.data.features.length + " on the map";
      section.append(summary);
      // Table mapping and record review belong with the source, on the Sources tab.
      const review = document.createElement("section"), reviewHeading = document.createElement("h3");
      review.className = "record-source";
      review.dataset.source = source.id;
      review.tabIndex = -1;
      reviewHeading.textContent = d.title;
      review.append(reviewHeading);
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
          const select = document.createElement("select");
          select.ariaLabel = label;
          select.append(
            new Option("Choose " + label.toLowerCase(), ""),
            ...d.details.fields.map((f) => new Option(f.label, f.field)),
          );
          select.value = mapping[key];
          select.onchange = () => {
            mapping[key] = select.value;
          };
          fieldset.append(select);
        }
        const update = document.createElement("button");
        update.textContent = "Preview the mapping";
        update.onclick = () => {
          try {
            draft = propose(
              draft,
              draft.revision,
              [],
              [{ ...mapping, source: source.id }],
            );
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
        const records_ = recordReview(d, records, audit, labels);
        records_.classList.add("record-review");
        review.append(records_);
      }
      // Places kept without a pin (e.g. saved places whose location could not be verified), with the reason.
      const unlocated = Object.values(d.records?.unlocated ?? {});
      if (unlocated.length) {
        const list = recordReview(d, unlocated, null, {}, record => record.location_reason ?? "");
        list.classList.add("unlocated-review");
        list.querySelector("summary").textContent = `Places without a pin (${unlocated.length.toLocaleString("en")})`;
        review.append(list);
      }
      if (audit || d.metadata?.tableMapping || records.length || unlocated.length || estimates.length) {
        reviews.append(review);
        reviewSections.set(source.id, review);
      }
      if (d.details.fields.length)
        section.append(detailFieldControls(d, fields => {
          draft.sources.find(item => item.id === source.id).dataset.details.visibleFields = fields;
          draft.revision++;
          mutated();
          previewDraft();
        }));
      for (const layer of d.layers) {
        const key = layerKey(source, layer);
        const label = document.createElement("label"),
          group = document.createElement("input");
        group.value = layer.group || "";
        group.placeholder = "Group name";
        group.setAttribute("list", "group-names");
        group.ariaLabel = layer.label + ": group";
        group.maxLength = 100;
        const change = style => {
          try {
            draft = propose(draft, draft.revision, [
              { key, visible: layer.visible !== false, group: group.value, style },
            ]);
            mutated();
            groups();
            previewDraft();
          } catch (error) {
            status.textContent = error.message;
          }
        };
        group.onchange = () => change();
        label.className = "studio-layer-name";
        label.append(layer.label, group);
        section.append(label, layerStyleControls(layer, change));
      }
      list.append(section);
    }
    groups();
    paintStack();
    paintImportModes();
    previewDraft();
  }
  function groups() {
    el("group-names").replaceChildren(
      ...draft.groups.map((g) => new Option(g, g)),
    );
  }
  function open() {
    if (dialog.open) return;
    base = current();
    if (!base) return;
    draft = structuredClone(base);
    epoch++;
    status.textContent = "";
    pendingImport = undefined;
    changed = false;
    el("saved-lists-mode").value = '["new"]';
    showTab("sources");
    paint();
    syncFooter();
    dialog.showModal();
    el("studio-open").setAttribute("aria-expanded", "true");
  }
  async function add(files) {
    if (!files.length) return;
    const token = ++epoch;
    const mode = JSON.parse(el("saved-lists-mode").value || '["new"]');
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
      draft = addSources(draft, data, mode);
      el("saved-lists-mode").value = '["new"]';
      showTab("sources");
      touched();
      paint();
      const savedAction = data.some(isSavedTable) ? mode[0] : "new";
      status.textContent = {
        merge: "Saved places are ready to merge.",
        replace: "The selected source's content is ready to be replaced.",
      }[savedAction] ?? data.length + " " + noun(data.length, "source") + " ready to add.";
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
  el("studio-open").onclick = open;
  el("empty-add").onclick = open;
  el("studio-file").onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    await add(files);
  };
  document.addEventListener("dragover", (e) => {
    if (e.dataTransfer.types.includes("Files")) e.preventDefault();
  });
  document.addEventListener("drop", (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    if (!dialog.open) open();
    if (dialog.open) add([...e.dataTransfer.files]);
  });
  el("copy-chat-context").onclick = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(proposalContext(draft), null, 2));
      status.textContent = "Layer list and workspace version copied.";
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
      if (base !== current()) throw Error("The project changed. Open the editor again.");
      const review = reviewProposal(draft, packet);
      draft = review.project;
      touched();
      showTab("proposals");
      paint();
      renderProposal(review);
      status.textContent = "The proposal is ready. Review the changes and apply them.";
      el("proposal-review").focus();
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

  applyButton.onclick = () => {
    if (base !== current()) {
      status.textContent = "The project changed. Open the editor again.";
      return;
    }
    try {
      const next = checkWorkspace(draft);
      undo = base;
      apply(next);
      el("undo-studio").hidden = false;
      dialog.close();
    } catch (e) {
      status.textContent = e.message;
    }
  };
  el("undo-studio").onclick = () => {
    if (undo) apply(undo);
    undo = null;
    el("undo-studio").hidden = true;
  };
  el("studio-cancel").onclick = () => dialog.close();
  dialog.onclose = () => {
    el("studio-open").setAttribute("aria-expanded", "false");
    epoch++;
    preview(null);
  };
  return {
    setUndo(previous = null) {
      undo = previous;
      el("undo-studio").hidden = !undo;
    },
    // Opens Studio on Sources with a column mapping from the assistant applied to the draft, showing its rows.
    reviewMapping(mapping) {
      open();
      if (!dialog.open) return;
      try {
        if (base !== current()) throw Error("The project changed. Open the editor again.");
        draft = propose(draft, draft.revision, [], [mapping]);
        epoch++;
        touched();
        showTab("sources");
        paint();
        const section = [...el("studio-records").children].find(item => item.dataset.source === mapping.source);
        const records = section?.querySelector(".record-review");
        if (records) records.open = true;
        section?.scrollIntoView({ block: "start" });
        section?.focus();
        status.textContent = "The assistant's column mapping is in the preview. Review the rows and press Apply to save.";
      } catch (error) {
        status.textContent = error.message;
      }
    },
    // Opens Studio on Sources with a repaired table from the assistant: it replaces an applied source in the draft,
    // or joins the draft as a new source when it was a file attached to the panel.
    reviewRepair({ sourceId, dataset }) {
      open();
      if (!dialog.open) return;
      try {
        if (base !== current()) throw Error("The project changed. Open the editor again.");
        let id = sourceId;
        if (sourceId) {
          draft = replaceDataset(draft, sourceId, dataset);
        } else {
          draft = addSources(draft, [structuredClone(dataset)]);
          id = draft.sources.at(-1).id;
        }
        epoch++;
        touched();
        showTab("sources");
        paint();
        const section = [...el("studio-records").children].find(item => item.dataset.source === id);
        const records = section?.querySelector(".record-review");
        if (records) records.open = true;
        section?.scrollIntoView({ block: "start" });
        section?.focus();
        status.textContent = "The assistant's fixes are in the preview. Review the changes and press Apply to save.";
      } catch (error) {
        status.textContent = error.message;
      }
    },
    // Opens Studio on the Proposals tab with a proposal from elsewhere (the assistant), through the same review.
    review(packet) {
      open();
      if (!dialog.open) return;
      return loadProposal(async () => packet);
    },
  };
}
