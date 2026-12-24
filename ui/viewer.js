(() => {
  // The VS Code webview API, or a host object { postMessage(message) } provided by
  // the embedding page as window.msentityViewerHost (see ui/README.md).
  const vscode = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : window.msentityViewerHost;
  const app = document.getElementById("app");
  const filename = app.dataset.filename || "dataset";
  const defaultControls = { reload: true, filter: true, export: true, more: true, editLock: true,
    metadata: true, columns: true, precursorColumn: true, assignSpecId: true, structureCounts: true,
    similarity: true, loadingOptions: true, settings: true };
  let viewerOptions = { controls: { ...defaultControls }, behavior: {
    copyLockedCells: true, lockedCellCopyGesture: "rightClick", showCopyNotifications: true, precursorColumn: ""
  }, settings: [] };
  let viewerSettings = {};
  let settingsOpen = false;
  let editingUnlocked = false;
  function configureViewer(options = {}) {
    viewerOptions = {
      ...viewerOptions, ...options,
      controls: { ...viewerOptions.controls, ...(options.controls || {}) },
      behavior: { ...viewerOptions.behavior, ...(options.behavior || {}) },
      settings: Array.isArray(options.settings) ? options.settings.map(item => ({ ...item })) : viewerOptions.settings,
    };
    for (const item of viewerOptions.settings) {
      if (!(item.id in viewerSettings)) viewerSettings[item.id] = item.value ?? item.defaultValue ?? (item.type === "boolean" ? false : "");
      if (item.value !== undefined) viewerSettings[item.id] = item.value;
    }
    if (options.values) viewerSettings = { ...viewerSettings, ...options.values };
  }
  configureViewer(window.msentityViewerOptions || {});
  const showControl = name => viewerOptions.controls[name] !== false;

  const toolbarIcon = name => `<svg class="toolbar-icon icon-${name}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${({
    add: '<path d="M12 4v16M4 12h16"/>',
    remove: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
    reload: '<path d="M20 4v6h-6M20 10a8 8 0 1 0 .2 5"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    metadata: '<path d="M14 3H5v18h14V8l-5-5v5h5M8 12h8M8 16h8"/>',
    columns: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M11 3v18M3 10h18M6 6h2m6 0h4M6 14h2m6 0h4"/>',
    filter: '<path d="M3 4h18l-7 9v6l-4 2v-8L3 4Z"/>',
    save: '<path d="M4 3h13l4 4v14H3V3h1ZM7 3v6h9V3M7 21v-7h10v7"/>',
    openFolder: '<path d="M3 19V5h7l2 2h8v4m-1 8H3l4-8h16l-4 8Z"/>',
    specid: '<path d="M3 3h9l9 9-9 9-9-9V3Z"/><circle cx="7.5" cy="7.5" r="1"/>',
    export: '<path d="M12 16V3m-5 5 5-5 5 5M5 12H3v9h18v-9h-2"/>',
    similarity: '<path d="M5 20V13m7 7V4m7 16V9" stroke-width="3"/>',
    structureCount: '<circle cx="7" cy="6.5" r="3.5"/><path d="m9.6 9.1 2.4 2.4M3 20v-4h2.7v4M7.2 20v-7h2.7v7M11.4 20v-5h2.7v5M2 20h13"/><path d="m18.5 11 3.5 2v4l-3.5 2-3.5-2v-4l3.5-2Z"/><circle cx="18.5" cy="15" r="1.5"/>',
    settings: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4M4.9 4.9l2.8 2.8m8.6 8.6 2.8 2.8M19.1 4.9l-2.8 2.8m-8.6 8.6-2.8 2.8"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M16 10V7a4 4 0 0 0-7.5-2"/>',
    copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    check: '<path d="m4 12.5 5 5L20 6.5"/>',
    zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M7.5 10.5h6M10.5 7.5v6"/>',
    zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5M7.5 10.5h6"/>',
    zoomReset: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.5"/>',
  })[name]}</svg>`;

  let value = null;
  let metadataOpen = false;
  let metadataDraft = null;
  let metadataBusy = false;
  const changedDatasets = new Set();

  function metadataForm() {
    if (!metadataOpen) return "";
    if (!metadataDraft) metadataDraft = {
      description: value.description || "",
      tags: (value.tags || []).join("\n"),
      attributes: Object.entries(value.attributes || {}).map(([key, val]) => ({ key, value: val }))
    };
    return `<section class="metadata-panel" aria-label="Dataset metadata">
      <h3>Dataset metadata</h3>
      <label>Description<textarea id="metadata-description">${esc(metadataDraft.description)}</textarea></label>
      <label>Tags (one per line)<textarea id="metadata-tags">${esc(metadataDraft.tags)}</textarea></label>
      <div>Attributes</div>
      ${metadataDraft.attributes.map((item, i) => `<div class="attribute-row">
        <input aria-label="Attribute name" data-attribute-key="${i}" value="${esc(item.key)}" placeholder="Name">
        <input aria-label="Attribute value" data-attribute-value="${i}" value="${esc(item.value)}" placeholder="Value">
        <button data-remove-attribute="${i}" aria-label="Remove attribute">×</button></div>`).join("")}
      <button id="add-attribute">Add attribute</button>
      <p>Apply updates the loaded dataset. Export as MSDS to preserve description, attributes and tags.
      Reload or closing the viewer discards changes that have not been exported.</p>
      <button id="apply-metadata" ${metadataBusy ? "disabled" : ""}>Apply</button>
      <button id="cancel-metadata">Cancel</button>
    </section>`;
  }

  function settingsForm() {
    if (!settingsOpen) return "";
    const visible = viewerOptions.settings.filter(item => item.hidden !== true);
    return `<section class="viewer-settings" aria-label="Viewer settings"><header><h3>Settings</h3><button id="close-viewer-settings" aria-label="Close settings">×</button></header>
      ${visible.length ? visible.map(item => {
        const id = esc(item.id), value = viewerSettings[item.id];
        if (item.type === "boolean") return `<label><input type="checkbox" data-viewer-setting="${id}" ${value ? "checked" : ""}> ${esc(item.label || item.id)}</label>`;
        if (item.type === "select") return `<label>${esc(item.label || item.id)}<select data-viewer-setting="${id}">${(item.options || []).map(option => { const optionValue = typeof option === "object" ? option.value : option, label = typeof option === "object" ? option.label : option; return `<option value="${esc(optionValue)}" ${String(value) === String(optionValue) ? "selected" : ""}>${esc(label)}</option>`; }).join("")}</select></label>`;
        return `<label>${esc(item.label || item.id)}<input data-viewer-setting="${id}" type="${item.type === "number" ? "number" : "text"}" value="${esc(value)}" ${item.min == null ? "" : `min="${esc(item.min)}"`} ${item.max == null ? "" : `max="${esc(item.max)}"`} ${item.step == null ? "" : `step="${esc(item.step)}"`}></label>`;
      }).join("") : "<p>No visible settings.</p>"}
    </section>`;
  }

  // Calculate similarity form: opened by similarity-options (datasets and the
  // host's defaults); every choice is sent at once as similarity-submit.
  const SIMILARITY_FORM_DEFAULTS = { methods: ["cosine"], precursor_column: "", threshold: 0.8,
    match_precursor_mz: true,
    mz_tolerance: "0.01Da,10ppm", intensity_exponent: 1, include_matched_data: true };
  // Score methods (one result column each); the last two need a precursor m/z.
  const SIMILARITY_METHODS = [["cosine", "Cosine"], ["reverse_cosine", "Reverse cosine"],
    ["modified_cosine", "Modified cosine"], ["bonanza", "BONANZA"],
    ["entropy", "Weighted entropy"], ["unweighted_entropy", "Unweighted entropy"]];
  const SIMILARITY_PRECURSOR_METHODS = ["modified_cosine", "bonanza"];
  const SIMILARITY_TOLERANCE_UNITS = ["Da or ppm", "Da", "ppm"];
  let similarityForm = null;
  const similarityDataset = id => similarityForm?.datasets.find(dataset => dataset.id === id);
  const defaultSimilarityKey = dataset => dataset?.columns?.includes("SpecID") ? "SpecID" : dataset?.columns?.[0] || "";

  function openSimilarityForm(message) {
    const defaults = { ...SIMILARITY_FORM_DEFAULTS, ...(message.defaults || {}) };
    const datasets = Array.isArray(message.datasets) ? message.datasets : [];
    const first = datasets.find(dataset => dataset.id === message.active_dataset_id) || datasets[0];
    const second = datasets.find(dataset => dataset !== first);
    // The host's tolerance { unit, da, ppm }, or the units of defaults.mz_tolerance ("0.01Da,10ppm").
    const tolerance = { unit: "", da: "0.01", ppm: "10" };
    if (SIMILARITY_TOLERANCE_UNITS.includes(message.tolerance?.unit)) {
      Object.assign(tolerance, { unit: message.tolerance.unit, da: String(message.tolerance.da ?? tolerance.da),
        ppm: String(message.tolerance.ppm ?? tolerance.ppm) });
    } else {
      for (const term of String(defaults.mz_tolerance).split(",")) {
        const match = /^\s*(\S+?)\s*(da|ppm)\s*$/i.exec(term);
        if (match) tolerance[match[2].toLowerCase()] = match[1];
      }
      const units = ["Da", "ppm"].filter(unit => new RegExp(unit, "i").test(String(defaults.mz_tolerance)));
      tolerance.unit = units.length === 2 ? "Da or ppm" : units[0] || "Da or ppm";
    }
    const maximumThreads = Number.isSafeInteger(message.max_threads) && message.max_threads >= 1
      ? message.max_threads : Math.max(1, (navigator.hardwareConcurrency || 2) - 1);
    const threads = Number.isSafeInteger(defaults.threads) && defaults.threads >= 1 ? defaults.threads : 1;
    similarityForm = {
      datasets, mode: "library_search", dataset1: first?.id || "", dataset2: second?.id || "file", referencePath: "",
      key1: defaultSimilarityKey(first), key2: defaultSimilarityKey(second),
      methods: SIMILARITY_METHODS.map(([m]) => m).filter(m =>
        (Array.isArray(defaults.methods) ? defaults.methods : defaults.method ? [defaults.method] : ["cosine"]).includes(m)),
      precursorColumn: precursorChoices.has(first?.id) && first.id === activeDatasetId ? precursorColumn()
        : typeof defaults.precursor_column === "string" ? defaults.precursor_column : "",
      threshold: String(defaults.threshold), toleranceUnit: tolerance.unit, toleranceDa: tolerance.da, tolerancePpm: tolerance.ppm,
      exponent: String(defaults.intensity_exponent), threads: String(Math.min(threads, maximumThreads)), maximumThreads,
      includeMatchedData: defaults.include_matched_data !== false,
      matchPrecursorMz: defaults.match_precursor_mz !== false,
      choosingReference: false, submitting: false, error: "",
    };
  }

  // The m/z tolerance text of the form's unit ("0.01Da,10ppm", "10ppm", or "0.01Da"),
  // or null unless each value of the unit is a positive number.
  function similarityTolerance(form) {
    const terms = [[form.toleranceDa, "Da"], [form.tolerancePpm, "ppm"]]
      .filter(([, unit]) => form.toleranceUnit.includes(unit))
      .map(([text, unit]) => ({ number: String(text).trim() ? Number(text) : NaN, unit }));
    if (terms.some(term => !Number.isFinite(term.number) || term.number <= 0)) return null;
    return terms.map(term => `${term.number}${term.unit}`).join(",");
  }

  // The first reason the form cannot be submitted, or "".
  function similarityFormProblem(form) {
    const libraryMode = form.mode === "library_search";
    const first = similarityDataset(form.dataset1), second = similarityDataset(form.dataset2);
    if (!first) return libraryMode ? "Choose the query dataset." : "Choose the first dataset.";
    if (libraryMode && form.dataset2 === "file" && !form.referencePath) return "Choose a reference file.";
    if (libraryMode && form.dataset2 !== "file" && !second) return "Choose a reference library.";
    if (!libraryMode && !second) return form.datasets.length < 2 ? "Add a second dataset for metadata-key matching." : "Choose the second dataset.";
    if (second && second.id === first.id) return "Choose two different datasets.";
    if (!libraryMode && (!first.columns.includes(form.key1) || !second.columns.includes(form.key2))) return "Choose a key column for both datasets.";
    if (!form.methods.length) return "Select at least one similarity method.";
    const threshold = Number(form.threshold);
    if (libraryMode && (!String(form.threshold).trim() || !Number.isFinite(threshold) || threshold < 0 || threshold > 1)) return "Score threshold must be a number from 0 to 1.";
    if (!similarityTolerance(form)) return `Enter a positive m/z tolerance in ${form.toleranceUnit === "Da or ppm" ? "Da and ppm" : form.toleranceUnit}.`;
    const exponent = Number(form.exponent);
    if (!String(form.exponent).trim() || !Number.isFinite(exponent) || exponent <= 0) return "Intensity exponent must be a positive number.";
    const threads = Number(form.threads);
    if (!Number.isSafeInteger(threads) || threads < 1 || threads > form.maximumThreads) return `Threads must be an integer from 1 to ${form.maximumThreads}.`;
    return "";
  }

  function similarityPreview(form) {
    const count = dataset => Number.isFinite(Number(dataset?.total_rows)) ? Number(dataset.total_rows) : null;
    const spectra = (n, label) => n === null ? `every ${label} spectrum` : `${n.toLocaleString()} ${label} spectr${n === 1 ? "um" : "a"}`;
    const first = similarityDataset(form.dataset1), second = similarityDataset(form.dataset2);
    const n1 = count(first), n2 = count(second);
    const lines = [];
    if (form.mode === "library_search") {
      const reference = form.dataset2 === "file"
        ? (form.referencePath ? `every spectrum in ${form.referencePath.split(/[\\/]/).pop()}` : "a reference file")
        : `${spectra(n2, "reference")} (${second?.name || "—"})`;
      const candidateCount = !form.matchPrecursorMz && n1 !== null && n2 !== null && form.dataset2 !== "file"
        ? ` = <strong>${(n1 * n2).toLocaleString()}</strong> pairs` : "";
      lines.push(`<strong>Library search</strong>: ${spectra(n1, "query")} (${esc(first?.name || "—")}) × ${esc(reference)}${candidateCount}`);
    } else {
      lines.push(`<strong>Key matching</strong>: ${esc(first?.name || "—")} <code>${esc(form.key1)}</code> = ${esc(second?.name || "—")} <code>${esc(form.key2)}</code>${n1 !== null && n2 !== null ? ` · at most <strong>${Math.min(n1, n2).toLocaleString()}</strong> pairs` : ""}`);
      lines.push("Missing keys and keys found on only one side are skipped; non-missing keys must be unique.");
    }
    const tolerance = similarityTolerance(form);
    const methods = SIMILARITY_METHODS.filter(([m]) => form.methods.includes(m)).map(([, label]) => label);
    lines.push(`${methods.length ? esc(methods.join(", ")) : "No method"} similarity · m/z ${tolerance ? esc(tolerance.replace("Da", " Da").replace("ppm", " ppm").replace(",", " or ")) : "—"} · intensity<sup>${esc(form.exponent)}</sup> · ${esc(form.threads)} thread${Number(form.threads) === 1 ? "" : "s"}`);
    const filterByPrecursor = form.mode === "library_search" && form.matchPrecursorMz;
    if (filterByPrecursor || form.methods.some(m => SIMILARITY_PRECURSOR_METHODS.includes(m))) {
      const column = form.precursorColumn ? `<code>${esc(form.precursorColumn)}</code>` : "PrecursorMZ, precursor_mz, PEPMASS, or ParentMZ";
      lines.push(`Precursor m/z from ${column}. ${filterByPrecursor
        ? "Only pairs with exactly equal precursor m/z values are compared. Missing values are skipped."
        : "Pairs with a missing value get an empty modified cosine / BONANZA."}`);
    }
    lines.push(`${form.mode === "library_search" ? `Saves pairs where ${form.methods.length > 1 ? "any method scores" : "the score is"} ≥ ${esc(form.threshold)}` : "Saves the scores of every matched pair"} ${form.includeMatchedData ? "with the matched spectra and metadata" : "as indices and scores only (lightweight)"}.`);
    lines.push("Uses all spectra of the selected datasets, including unsaved edits; table filters do not apply.");
    return lines.map(line => `<p>${line}</p>`).join("");
  }

  function similarityFormMarkup() {
    if (!similarityForm) return "";
    const form = similarityForm, libraryMode = form.mode === "library_search";
    const first = similarityDataset(form.dataset1), second = similarityDataset(form.dataset2);
    const option = (value, label, selected) => `<option value="${esc(value)}" ${selected ? "selected" : ""}>${esc(label)}</option>`;
    const datasetSelect = (id, value, items, extra = "") => `<select id="${id}">${items.map(d => option(d.id, d.name, d.id === value)).join("")}${extra}</select>`;
    const others = form.datasets.filter(d => d.id !== form.dataset1);
    const keySelect = (id, dataset, value) => `<select id="${id}" ${dataset ? "" : "disabled"}>${(dataset?.columns || []).map(c => option(c, c, c === value)).join("")}</select>`;
    const problem = similarityFormProblem(form);
    const busy = form.submitting || form.choosingReference;
    return `<div class="modal-backdrop" id="similarity-backdrop"><section class="similarity-form" role="dialog" aria-modal="true" aria-labelledby="similarity-form-title">
      <header><strong id="similarity-form-title">Calculate similarity</strong><button id="close-similarity-form" class="modal-close" aria-label="Close">×</button></header>
      <fieldset class="similarity-mode"><legend>Pairing</legend>
        <label><input type="radio" name="similarity-mode" value="library_search" ${libraryMode ? "checked" : ""}> Library search <span>query versus reference spectra</span></label>
        <label><input type="radio" name="similarity-mode" value="by_key" ${libraryMode ? "" : "checked"}> Match by metadata key <span>records sharing the same ID or other key</span></label>
      </fieldset>
      <div class="similarity-grid">
        <label for="similarity-dataset1">${libraryMode ? "Query dataset" : "First dataset"}</label>${datasetSelect("similarity-dataset1", form.dataset1, form.datasets)}
        ${libraryMode ? `<label for="similarity-dataset2">Reference library</label><div class="similarity-reference">${datasetSelect("similarity-dataset2", form.dataset2, others, option("file", "File…", form.dataset2 === "file"))}${form.dataset2 === "file" ? `<button id="similarity-browse" class="secondary-button" ${busy ? "disabled" : ""}>Browse…</button><span class="similarity-path" title="${esc(form.referencePath)}">${esc(form.referencePath || (form.choosingReference ? "Choosing…" : "No file chosen"))}</span>` : ""}</div>`
          : `<label for="similarity-dataset2">Second dataset</label>${datasetSelect("similarity-dataset2", form.dataset2, others)}
             <label for="similarity-key1">Key (first)</label>${keySelect("similarity-key1", first, form.key1)}
             <label for="similarity-key2">Key (second)</label>${keySelect("similarity-key2", second, form.key2)}`}
        <span>Methods</span><div class="similarity-methods" role="group" aria-label="Similarity methods">${SIMILARITY_METHODS.map(([m, label]) => `<label class="similarity-check"><input type="checkbox" id="similarity-method-${m}" data-similarity-method="${m}" ${form.methods.includes(m) ? "checked" : ""}> ${esc(label)}</label>`).join("")}</div>
        ${libraryMode ? `<span>Candidate pairs</span><label class="similarity-check"><input id="similarity-match-precursor" type="checkbox" ${form.matchPrecursorMz ? "checked" : ""}> Require matching precursor m/z</label>` : ""}
        ${(libraryMode && form.matchPrecursorMz) || form.methods.some(m => SIMILARITY_PRECURSOR_METHODS.includes(m)) ? `<label for="similarity-precursor">Precursor m/z</label><select id="similarity-precursor">${option("", "Detect (PrecursorMZ, PEPMASS, …)", !form.precursorColumn)}${[...new Set([...(first?.columns || []), ...(second?.columns || [])])].map(c => option(c, c, c === form.precursorColumn)).join("")}</select>` : ""}
        ${libraryMode ? `<label for="similarity-threshold">Score threshold</label><input id="similarity-threshold" data-similarity-field="threshold" type="number" min="0" max="1" step="0.05" value="${esc(form.threshold)}">` : ""}
        <label for="similarity-tolerance-unit">m/z tolerance</label><div class="similarity-tolerance"><select id="similarity-tolerance-unit" aria-label="m/z tolerance unit">${SIMILARITY_TOLERANCE_UNITS.map(unit => option(unit, unit, form.toleranceUnit === unit)).join("")}</select>${[["Da", "toleranceDa", 0.001], ["ppm", "tolerancePpm", 1]].filter(([unit]) => form.toleranceUnit.includes(unit)).map(([unit, field, step]) => `<span>±</span><input id="similarity-tolerance-${unit.toLowerCase()}" data-similarity-field="${field}" type="number" min="0" step="${step}" value="${esc(form[field])}" aria-label="m/z tolerance in ${unit}"> ${unit}`).join(" <span>or</span> ")}</div>
        <label for="similarity-exponent">Intensity exponent</label><input id="similarity-exponent" data-similarity-field="exponent" type="number" min="0" step="0.1" value="${esc(form.exponent)}">
        <label for="similarity-threads">Threads</label><div class="similarity-threads"><input id="similarity-threads" data-similarity-field="threads" type="number" min="1" max="${form.maximumThreads}" step="1" value="${esc(form.threads)}"><span>1–${form.maximumThreads} (one logical core is kept free)</span></div>
        <span>Result</span><label class="similarity-check"><input id="similarity-include" type="checkbox" ${form.includeMatchedData ? "checked" : ""}> Include matched spectra and metadata</label>
      </div>
      <p class="similarity-hint">With Da or ppm, a peak matches within either tolerance (ppm of the mean m/z of two peaks). Intensity exponent 0.5 is the square root.</p>
      <div class="similarity-preview" id="similarity-preview" aria-live="polite">${similarityPreview(form)}</div>
      <div class="similarity-problem" id="similarity-problem" role="alert">${esc(form.error || problem)}</div>
      <footer><button id="cancel-similarity-form" class="secondary-button">Cancel</button><button id="submit-similarity-form" class="dataset-primary secondary-button" ${problem || busy ? "disabled" : ""}>${form.submitting ? "Choosing where to save…" : "Calculate and save…"}</button></footer>
    </section></div>`;
  }

  let selectedColumns = [];
  let knownColumnsKey = "";
  let loadingPage = false;
  let datasetMenuOpen = false;
  let moreActionsOpen = false;
  let columnMenuOpen = false;
  let columnMenuScrollTop = 0;
  let filterMenuOpen = false;
  // A top-level AND group preserves the former flat-filter semantics.
  let filters = { logic: "and", children: [] };
  let rowSort = [];
  let filterSequence = 0;
  let filterFileError = "";
  let selectedSpectrumIndex = null;
  let loadingProgress = null;
  let exporting = false;
  let exportProgress = null;
  let calculatingSimilarity = false;
  let similarityProgress = null;
  const similarityProgressText = () => `Calculating similarity…${similarityProgress === null ? "" : ` ${similarityProgress.toFixed(1)}%`}`;
  let assigningSpecId = false;
  let calculatingStructureCounts = false;
  let structureCounts = null;
  let chemistryCapabilities = { backend: null, smarts_filter: false, structure_render: false, structure_count: false };
  let structurePreview = null;
  let datasetOptions = [];
  let activeDatasetId = "";
  const datasetPages = new Map();
  const tableViews = new Map();
  const columnWidths = new Map();
  const resettingColumnWidths = new Set();
  const tableView = datasetId => {
    const key = String(datasetId || "");
    if (!tableViews.has(key)) tableViews.set(key, { scrollLeft: 0 });
    return tableViews.get(key);
  };
  const widthsFor = datasetId => {
    const key = String(datasetId || "");
    if (!columnWidths.has(key)) columnWidths.set(key, new Map());
    return columnWidths.get(key);
  };
  function captureTableView() {
    const wrap = document.querySelector(".table-wrap[data-dataset-id]");
    if (wrap) {
      const view = tableView(wrap.dataset.datasetId);
      view.scrollLeft = wrap.scrollLeft;
    }
  }
  function restoreTableView() {
    const wrap = document.querySelector(".table-wrap[data-dataset-id]");
    if (!wrap) return;
    const datasetId = wrap.dataset.datasetId;
    const savedView = tableView(datasetId);
    const scrollLeft = savedView.scrollLeft;
    wrap.scrollLeft = scrollLeft;
  }
  function applyColumnWidths() {
    // Assign widths through the DOM style API, which works in the webview CSP.
    const table = document.querySelector(".dataset-table");
    if (!table) return;
    const headers = [...table.querySelectorAll("thead th[data-column-key]")];
    const cols = [...table.querySelectorAll("colgroup col")];
    const widths = widthsFor(activeDatasetId);
    const keys = headers.map(header => header.dataset.columnKey);
    if (keys.some(key => !widths.has(key))) {
      if (loadingPage || resettingColumnWidths.has(activeDatasetId)) return;
      // Read all automatic widths before applying any, so measurement cannot
      // change the layout of the remaining columns.
      const measured = headers.map(header => Math.round(header.getBoundingClientRect().width));
      keys.forEach((key, index) => {
        if (!widths.has(key)) widths.set(key, measured[index]);
      });
    }
    for (const [index, key] of keys.entries()) {
      const width = widths.get(key);
      cols[index].style.width = cols[index].style.minWidth = cols[index].style.maxWidth = `${width}px`;
    }
    table.classList.add("has-custom-widths");
    fixTableWidth(table, widths, keys);
  }
  function fixTableWidth(table, widths, keys) {
    if (!keys.length || !keys.every(key => Number.isFinite(widths.get(key)))) return;
    const width = keys.reduce((sum, key) => sum + widths.get(key), 0);
    table.style.width = table.style.minWidth = `${width}px`;
  }
  const resizeHandle = key => `<span class="column-resize-handle" data-resize-column="${esc(key)}" title="Drag to resize column" aria-hidden="true"></span>`;

  const esc = (v) => String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
  const display = (v) => v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v);
  const columns = () => Array.isArray(value?.all_columns) ? value.all_columns.map(String) : Array.isArray(value?.columns) ? value.columns.map(String) : [];
  const rows = () => Array.isArray(value?.rows) ? value.rows : [];
  const spectra = () => Array.isArray(value?.spectra) ? value.spectra : [];
  const page = () => Number.isInteger(value?.page) ? value.page : 0;
  const pageSize = () => Number.isInteger(value?.page_size) ? value.page_size : 20;
  const rowOffset = () => Number.isInteger(value?.row_offset) ? value.row_offset : page() * pageSize();
  const totalRows = () => Number.isInteger(value?.total_rows) ? value.total_rows : rows().length;
  const pageCount = () => Number.isInteger(value?.total_pages) ? value.total_pages : Math.max(1, Math.ceil(totalRows() / pageSize()));
  const filterCount = group => (group?.children || []).reduce((n, child) => n + (child.children ? filterCount(child) : 1), 0);
  const findFilter = (group, id) => {
    for (const child of group.children || []) {
      if (child.id === id) return { node: child, parent: group };
      if (child.children) { const found = findFilter(child, id); if (found) return found; }
    }
    return null;
  };

  const columnFilterOperators = () => [
    ["text_eq", "= (text)"], ["numeric_eq", "= (number)"], ["!=", "!= (text)"], ["contains", "contains"],
    [">", "> (number)"], [">=", ">= (number)"], ["<", "< (number)"], ["<=", "<= (number)"], ["is_missing", "is missing"], ["is_not_missing", "is not missing"],
    ...(chemistryCapabilities.smarts_filter ? [["smarts", "SMARTS substructure"], ["smarts_not_match", "SMARTS does not match"]] : [])
  ];

  function parseFilterFile(text) {
    let preset;
    try {
      preset = JSON.parse(text.replace(/^\uFEFF/, ""));
    } catch {
      throw new Error("Invalid JSON.");
    }
    if (preset?.version !== 1 || !Array.isArray(preset.filters?.children)) {
      throw new Error("Expected a version 1 filter file.");
    }

    const availableColumns = new Set(columns());
    const operators = new Set(columnFilterOperators().map(([operator]) => operator));
    let sequence = 0;
    const readNode = (node, root = false) => {
      if (!node || typeof node !== "object" || Array.isArray(node)) {
        throw new Error("Invalid filter condition.");
      }
      const id = root ? 0 : ++sequence;
      if (Array.isArray(node.children)) {
        if (node.logic !== "and" && node.logic !== "or") {
          throw new Error("Filter group logic must be AND or OR.");
        }
        return { id, logic: node.logic, children: node.children.map(child => readNode(child)) };
      }

      const { operator, column, value, mz, tolerance, tolerance_unit, intensity } = node;
      if (operator === "spectrum_peak" || operator === "neutral_loss") {
        const numberField = field => field === "" ||
          ((typeof field === "string" || typeof field === "number") &&
            String(field).trim() !== "" && Number.isFinite(Number(field)));
        if (![mz, tolerance, intensity].every(numberField) ||
            Number(tolerance) < 0 || Number(intensity) < 0 || Number(intensity) > 1 ||
            !["Da", "ppm"].includes(tolerance_unit)) {
          throw new Error("Invalid peak filter settings.");
        }
        return { id, operator, mz, tolerance, tolerance_unit, intensity };
      }

      if (!operators.has(operator)) {
        throw new Error(`Unsupported filter operator: ${String(operator)}.`);
      }
      if (!availableColumns.has(column)) {
        throw new Error(`Column is unavailable in this dataset: ${String(column)}.`);
      }
      if (typeof value !== "string" && typeof value !== "number") {
        throw new Error("Invalid column filter value.");
      }
      return { id, operator, column, value };
    };

    const restored = readNode(preset.filters, true);
    filterSequence = sequence;
    return restored;
  }

  function ensureColumns() {
    const cols = columns();
    const key = JSON.stringify(cols);
    if (key !== knownColumnsKey) {
      knownColumnsKey = key;
      selectedColumns = [...cols];
    }
  }

  function titleFor(row, index) {
    return String(row?.Name ?? row?.name ?? row?.TITLE ?? row?.Title ?? row?.ID ?? row?.id ?? `Spectrum ${index + 1}`);
  }

  // Precursor m/z column of the active dataset: the user's choice in the toolbar,
  // else the configured default (behavior.precursorColumn) when the dataset has
  // it, else "" (detect it).
  const PRECURSOR_COLUMNS = ["PrecursorMZ", "precursor_mz", "PEPMASS", "ParentMZ"];
  const precursorChoices = new Map();   // dataset id → column, or "" for detection
  const findColumn = name => columns().find(c => c === name) ?? columns().find(c => c.toLowerCase() === name.toLowerCase());
  function precursorColumn() {
    const choice = precursorChoices.get(activeDatasetId);
    if (choice === "" || columns().includes(choice)) return choice;
    const fallback = String(viewerOptions.behavior.precursorColumn || "").trim();
    return (fallback && findColumn(fallback)) || "";
  }
  const usesPrecursor = group => (group.children || []).some(child => child.children ? usesPrecursor(child) : child.operator === "neutral_loss");
  function setPrecursorColumn(column) {
    precursorChoices.set(activeDatasetId, column);
    if (usesPrecursor(filters)) refreshView();
    else render();
  }
  // The filters as sent to the backend: neutral losses name the precursor column.
  function requestFilters(group = filters) {
    return { ...group, children: group.children.map(child => child.children ? requestFilters(child)
      : child.operator === "neutral_loss" ? { ...child, precursor_column: precursorColumn() } : child) };
  }

  function viewRequest(pageNumber = 0) {
    return { type: "page-request", page: pageNumber, datasetId: activeDatasetId, filters: requestFilters(), sort: rowSort, columns: selectedColumns };
  }

  function refreshView() {
    structureCounts = null;
    loadingPage = true;
    selectedSpectrumIndex = null;
    render();
    vscode.postMessage(viewRequest(0));
  }

  function requestPage(requested) {
    const target = Math.min(pageCount() - 1, Math.max(0, Number(requested) || 0));
    if (target === page() || loadingPage) return;
    captureTableView();
    loadingPage = true;
    selectedSpectrumIndex = null;
    // Keep the current table in place while the next page is fetched. Replacing
    // it here would briefly expose the browser's default table layout before
    // the saved widths are applied to the incoming page.
    const wrap = document.querySelector(".table-wrap");
    wrap?.classList.add("page-loading");
    wrap?.setAttribute("aria-busy", "true");
    for (const control of [document.getElementById("prev-page"), document.getElementById("next-page"), document.getElementById("page-input")]) {
      if (control) control.disabled = true;
    }
    const pageStatus = document.querySelector(".pagination > :last-child");
    if (pageStatus) pageStatus.textContent = "Loading…";
    vscode.postMessage(viewRequest(target));
  }

  function toggleColumn(column) {
    columnMenuScrollTop = document.getElementById("column-menu")?.scrollTop || 0;
    selectedColumns = selectedColumns.includes(column)
      ? selectedColumns.filter((x) => x !== column)
      : columns().filter((x) => x === column || selectedColumns.includes(x));
    render();
  }

  function moveColumn(column, offset) {
    columnMenuScrollTop = document.getElementById("column-menu")?.scrollTop || 0;
    const index = selectedColumns.indexOf(column);
    const target = index + offset;
    if (index < 0 || target < 0 || target >= selectedColumns.length) return;
    [selectedColumns[index], selectedColumns[target]] = [selectedColumns[target], selectedColumns[index]];
    render();
  }

  function renderLoading(text = "Loading msentity dataset…") {
    const progress = loadingProgress;
    const percent = Math.max(0, Math.min(100, Number(progress?.percent) || 0));
    const details = progress ? `${percent.toFixed(1)}% · ${Number(progress.processed || 0).toLocaleString()} / ${Number(progress.total || 0).toLocaleString()} bytes · ${Number(progress.success || 0).toLocaleString()} spectra` : "Reading the file…";
    app.innerHTML = `<div class="status"><div class="loading-card"><div class="loading-title">${esc(text)}</div><progress max="100" value="${percent}"></progress><div class="loading-details">${esc(details)}</div><button class="secondary-button" id="loading-options-button">Change loading options and reload</button></div></div>`;
    document.getElementById("loading-options-button")?.addEventListener("click", () =>
      vscode.postMessage({ type: "change-load-options" }));
  }

  function renderError(title, message) {
    app.innerHTML = `<div class="status"><div class="error-card"><h2>${esc(title)}</h2><pre>${esc(message)}</pre><button class="secondary-button" id="show-logs">Show logs</button></div></div>`;
    document.getElementById("show-logs")?.addEventListener("click", () => vscode.postMessage({ type: "show-logs" }));
  }

  function setColumnSort(column, mode, direction) {
    const index = rowSort.findIndex(item => item.column === column);
    if (!direction) {
      const current = rowSort[index];
      direction = current?.mode === mode ? (current.direction === "asc" ? "desc" : null) : "asc";
    }
    if (!direction) rowSort.splice(index, 1);
    else if (index === -1) rowSort.push({ column, mode, direction });
    else rowSort[index] = { column, mode, direction };
    refreshView();
  }

  function openColumnHeaderMenu(event, header) {
    if (loadingPage) return;
    event.preventDefault();
    event.stopPropagation();
    document.querySelector(".column-header-menu")?.remove();

    const trigger = header.querySelector("[data-sort-column]");
    const menu = document.createElement("div");
    menu.className = "more-actions-menu column-header-menu";
    menu.setAttribute("role", "menu");
    const addAction = (label, run) => {
      const action = document.createElement("button");
      action.className = "more-action";
      action.setAttribute("role", "menuitem");
      action.textContent = label;
      action.addEventListener("click", () => {
        trigger.focus({ preventScroll: true });
        run();
      });
      menu.append(action);
    };
    const column = trigger.dataset.sortColumn;
    for (const [mode, label] of [["text", "text"], ["numeric", "number"]]) {
      addAction(`Sort as ${label} (ascending)`, () => setColumnSort(column, mode, "asc"));
      addAction(`Sort as ${label} (descending)`, () => setColumnSort(column, mode, "desc"));
    }
    if (showControl("precursorColumn")) addAction("Use as precursor m/z", () => setPrecursorColumn(column));
    if (showControl("columnValueCounts")) {
      const divider = document.createElement("div");
      divider.className = "more-actions-divider";
      divider.setAttribute("role", "separator");
      menu.append(divider);
      addAction("Show value counts", () => vscode.postMessage({
        type: "column-value-counts", datasetId: activeDatasetId, column, filters: requestFilters()
      }));
    }
    app.append(menu);

    const bounds = trigger.getBoundingClientRect();
    const x = event.clientX || bounds.left;
    const y = event.clientY || bounds.bottom;
    menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight))}px`;
    const actions = [...menu.querySelectorAll("button")];
    menu.addEventListener("focusout", e => {
      if (!menu.contains(e.relatedTarget)) menu.remove();
    });
    menu.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        trigger.focus({ preventScroll: true });
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        const next = (actions.indexOf(document.activeElement) + step + actions.length) % actions.length;
        actions[next].focus({ preventScroll: true });
      }
    });
    actions[0].focus({ preventScroll: true });
  }

  function render() {
    captureTableView();
    if (!datasetOptions.length && !activeDatasetId && value === null) {
      app.innerHTML = `<div class="viewer"><div class="toolbar"><span class="summary">No datasets</span><button id="add-dataset" class="secondary-button dataset-primary">${toolbarIcon("add")} Add dataset</button></div><div class="status"><div><p>No datasets loaded.</p><p>Add a dataset or drop MSDS, MSP, MGF, TSV, or CSV files here.</p></div></div></div>`;
      document.getElementById("add-dataset")?.addEventListener("click", () => vscode.postMessage({type: "add-dataset"}));
      return;
    }
    if (!value) return renderLoading();
    ensureColumns();
    const pageRows = rows().map((row, index) => ({ row, index }));
    const cols = columns();
    const allSelected = cols.length > 0 && selectedColumns.length === cols.length;
    const start = rows().length ? rowOffset() + 1 : 0;
    const end = rowOffset() + rows().length;
    const smilesColumn = value?.structure_smiles_column || null;
    const showStructureColumn = value?.show_structure_column !== false && chemistryCapabilities.structure_render && Boolean(smilesColumn);
    const sortFor = (column) => {
      const index = rowSort.findIndex((item) => item.column === column);
      return index < 0 ? null : { ...rowSort[index], priority: index + 1 };
    };
    const columnKeys = ["row", "spectrum", ...(showStructureColumn ? ["structure"] : []), ...selectedColumns.map(c => `metadata:${c}`)];

    const columnMenu = columnMenuOpen ? `
      <div class="column-menu" id="column-menu">
        <div class="column-menu-heading"><strong>Columns</strong><button id="add-column-toggle" title="Add column" aria-label="Add metadata column" aria-expanded="false">+</button></div>
        <form id="add-column-form" class="add-column-form" hidden>
          <strong>Add column</strong>
          <input id="new-column-name" aria-label="New column name" placeholder="Column name" required>
          <input id="new-column-value" aria-label="Initial column value" placeholder="Initial value (blank by default)" value="">
          <button type="submit">Add</button>
          <small>Applies to all spectra in this dataset.</small>
        </form>
        <button class="column-option" data-action="all-columns"><span class="checkmark ${allSelected ? "checked" : ""}">✓</span><strong>All columns</strong></button>
        ${cols.map((c) => `<div class="column-option"><button class="column-toggle" data-column="${esc(c)}"><span class="checkmark ${selectedColumns.includes(c) ? "checked" : ""}">✓</span><span>${esc(c)}</span></button>${selectedColumns.includes(c) ? `<span class="column-order"><button data-move-column="${esc(c)}" data-offset="-1" title="Move left" ${selectedColumns.indexOf(c) === 0 ? "disabled" : ""}>↑</button><button data-move-column="${esc(c)}" data-offset="1" title="Move right" ${selectedColumns.indexOf(c) === selectedColumns.length - 1 ? "disabled" : ""}>↓</button></span>` : ""}</div>`).join("")}
      </div>` : "";

    const renderFilterGroup = (group, root = false) => `<fieldset class="filter-group" data-group-id="${group.id || 0}"><legend>${root ? "Match" : "Group"}
      <select data-group-logic aria-label="Group logic"><option value="and" ${group.logic !== "or" ? "selected" : ""}>AND</option><option value="or" ${group.logic === "or" ? "selected" : ""}>OR</option></select>
      ${root ? "" : '<button class="remove-group" title="Remove group">×</button>'}</legend>
      ${(group.children || []).map(filter => filter.children ? renderFilterGroup(filter) : (() => { const spectral = ["spectrum_peak", "neutral_loss"].includes(filter.operator); return `<div class="filter-row ${spectral ? "spectrum-filter-row" : ""}" data-filter-id="${filter.id}">
          ${spectral ? `<fieldset class="peak-kind"><legend>Peak type</legend><label><input data-filter-field="operator" name="peak-type-${filter.id}" type="radio" value="spectrum_peak" ${filter.operator === "spectrum_peak" ? "checked" : ""}>Product ion</label><label><input data-filter-field="operator" name="peak-type-${filter.id}" type="radio" value="neutral_loss" ${filter.operator === "neutral_loss" ? "checked" : ""}>Neutral loss</label></fieldset><label class="mz-tolerance"><span>m/z</span><input data-filter-field="mz" type="number" step="any" value="${esc(filter.mz)}" placeholder="123.45" aria-label="m/z"><span>±</span><input data-filter-field="tolerance" type="number" min="0" step="any" value="${esc(filter.tolerance)}" placeholder="0.01" aria-label="Tolerance"><select data-filter-field="tolerance_unit" aria-label="Tolerance unit"><option value="Da" ${filter.tolerance_unit !== "ppm" ? "selected" : ""}>Da</option><option value="ppm" ${filter.tolerance_unit === "ppm" ? "selected" : ""}>ppm</option></select></label><label class="intensity-filter"><span>Min intensity</span><input data-intensity-slider type="range" min="0" max="1" step="0.01" value="${esc(filter.intensity ?? 0)}" aria-label="Minimum normalized intensity slider"><input data-filter-field="intensity" type="number" min="0" max="1" step="0.01" value="${esc(filter.intensity ?? 0)}" aria-label="Minimum normalized intensity"></label>` : `<select data-filter-target aria-label="Column">${cols.map((c) => `<option value="${esc(c)}" ${c === filter.column ? "selected" : ""}>${esc(c)}</option>`).join("")}</select><select data-filter-field="operator" aria-label="Operator">${columnFilterOperators().map(([op, label]) => `<option value="${esc(op)}" ${op === filter.operator ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>
          <input data-filter-field="value" value="${esc(filter.value)}" placeholder="Value" />`}
          <button class="remove-filter" title="Remove filter">×</button></div>`; })()).join("")}
      <div class="filter-add-actions"><button ${root ? 'id="add-filter"' : ""} data-add-filter>+ Column filter</button><button ${root ? 'id="add-peak-filter"' : ""} data-add-peak-filter>+ Peak filter</button><button data-add-group>+ Group</button></div>
    </fieldset>`;
    const filterMenu = filterMenuOpen ? `
      <div class="filter-menu" id="filter-menu">
        <div class="filter-title"><strong>Filters</strong></div>${renderFilterGroup(filters, true)}
        ${filterFileError ? `<p role="alert">${esc(filterFileError)}</p>` : ""}
        <div class="filter-actions"><button id="save-filters" class="secondary-button filter-file-button" title="Save filters as JSON" aria-label="Save filters as JSON">${toolbarIcon("save")}</button><button id="load-filters" class="secondary-button filter-file-button" title="Load filters from JSON" aria-label="Load filters from JSON">${toolbarIcon("openFolder")}</button><button id="clear-filters" class="secondary-button" ${filterCount(filters) ? "" : "disabled"}>Clear</button><button id="apply-filters">Apply</button></div>
      </div>` : "";

    app.innerHTML = `
      <div class="viewer">
        <div class="toolbar">
          <div class="dataset-info">
            <button id="dataset-select" class="dataset-trigger" value="${esc(activeDatasetId)}" ${loadingPage || metadataBusy ? "disabled" : ""} aria-label="Active dataset" aria-haspopup="true" aria-expanded="${datasetMenuOpen}" aria-controls="dataset-menu"><span>${esc(datasetOptions.find(d => d.id === activeDatasetId)?.name || filename)}</span>${toolbarIcon("chevron")}</button>
            <div class="summary">${totalRows().toLocaleString()} spectra${structureCounts && structureCounts.total_rows === totalRows() ? ` · ${Number(structureCounts.unique_smiles).toLocaleString()} unique SMILES · ${Number(structureCounts.canonical_structures).toLocaleString()} canonical structures` : ""} · ${selectedColumns.length}/${cols.length} columns${changedDatasets.has(activeDatasetId) ? ' · Modified' : ''}</div>
            <div class="dataset-menu" id="dataset-menu" ${datasetMenuOpen ? "" : "hidden"}>
              <div class="dataset-menu-actions">
                <button class="secondary-button dataset-primary" id="add-dataset" title="Add dataset" aria-label="Add dataset">${toolbarIcon("add")}</button>
                <button class="secondary-button" id="remove-dataset" title="Remove active dataset" aria-label="Remove dataset" ${!activeDatasetId || loadingPage || metadataBusy ? "disabled" : ""}>${toolbarIcon("remove")}</button>
                <button class="secondary-button" id="merge-datasets" title="Merge datasets" aria-label="Merge datasets" ${datasetOptions.length < 2 ? "disabled" : ""}>Merge</button>
              </div>
              <div class="dataset-options" role="listbox" aria-label="Datasets">
                ${datasetOptions.map(d => `<button class="dataset-option" role="option" aria-selected="${d.id === activeDatasetId}" data-dataset-id="${esc(d.id)}"><span>${esc(d.name)}</span>${d.id === activeDatasetId ? '<span aria-hidden="true">✓</span>' : ''}</button>`).join("")}
              </div>
            </div>
          </div>
          <div class="toolbar-group view-actions">
            ${showControl("reload") ? `<button class="secondary-button" id="reload-button" title="Reload dataset from disk">${toolbarIcon("reload")}<span>Reload</span></button>` : ""}
            ${showControl("filter") ? `<div class="filters"><button class="secondary-button" id="filter-button" aria-expanded="${filterMenuOpen}" aria-controls="filter-menu">${toolbarIcon("filter")}<span class="menu-action-label">Filter</span>${filterCount(filters) ? ` <span class="filter-count">${filterCount(filters)}</span>` : ""}</button>${filterMenu}</div>` : ""}
            ${showControl("export") ? `<button class="secondary-button" id="export-button" ${exporting || loadingPage || metadataBusy ? "disabled" : ""} title="Export dataset (Ctrl+S)">${toolbarIcon("export")}<span class="menu-action-label">${exporting ? `Exporting…${exportProgress == null ? "" : ` ${exportProgress.toFixed(1)}%`}` : "Export"}</span></button>` : ""}
          </div>
          ${showControl("precursorColumn") ? `<label class="toolbar-group precursor-column" title="Column of the precursor m/z of this dataset, used by neutral loss filters and spectrum comparison. The default is set in Settings."><span>Precursor m/z</span><select id="precursor-column" ${loadingPage ? "disabled" : ""}><option value="">Auto (${esc(PRECURSOR_COLUMNS.map(findColumn).find(Boolean) || "none found")})</option>${cols.map(c => `<option value="${esc(c)}" ${c === precursorColumn() ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>` : ""}
          ${showControl("more") ? `<div class="more-actions columns">
            <button class="secondary-button" id="more-actions-button" aria-haspopup="menu" aria-controls="more-actions-menu" aria-expanded="${moreActionsOpen}"><span>More ...</span></button>
            <div id="more-actions-menu" class="more-actions-menu" role="menu" aria-label="Dataset actions" ${moreActionsOpen ? "" : "hidden"}>
              ${showControl("metadata") ? `<button class="more-action" role="menuitem" id="metadata-button" ${loadingPage ? "disabled" : ""}>${toolbarIcon("metadata")}<span class="menu-action-label">Metadata</span></button>` : ""}
              ${showControl("columns") ? `<button class="more-action" role="menuitem" id="columns-button" aria-expanded="${columnMenuOpen}" aria-controls="column-menu">${toolbarIcon("columns")}<span class="menu-action-label">Columns</span></button>` : ""}
              ${showControl("assignSpecId") ? `<button class="more-action" role="menuitem" id="assign-spec-id-button" ${assigningSpecId || loadingPage || exporting ? "disabled" : ""}>${toolbarIcon("specid")}<span class="menu-action-label">${assigningSpecId ? "Assigning SpecID…" : "Assign SpecID"}</span></button>` : ""}
              ${showControl("structureCounts") && chemistryCapabilities.structure_count ? `<button class="more-action" role="menuitem" id="structure-counts-button" ${calculatingStructureCounts || loadingPage ? "disabled" : ""}>${toolbarIcon("structureCount")}<span class="menu-action-label">${calculatingStructureCounts ? "Counting structures…" : "Count SMILES and structures"}</span></button>` : ""}
              <div class="more-actions-divider" role="separator"></div>
              ${showControl("similarity") ? `<button class="more-action" role="menuitem" id="similarity-button" ${calculatingSimilarity || datasetOptions.length < 1 ? "disabled" : ""} title="Run a library search or compare matching metadata keys">${toolbarIcon("similarity")}<span class="menu-action-label">${calculatingSimilarity ? similarityProgressText() : "Calculate similarity"}</span></button>` : ""}
              <div class="more-actions-divider" role="separator"></div>
              ${showControl("loadingOptions") ? `<button class="more-action" role="menuitem" id="loading-options-button">${toolbarIcon("reload")}<span class="menu-action-label">Loading options and reload</span></button>` : ""}
              ${showControl("settings") ? `<button class="more-action" role="menuitem" id="settings-button">${toolbarIcon("settings")}<span class="menu-action-label">Settings</span></button>` : ""}
            </div>
            ${columnMenu}
          </div>` : ""}
          ${showControl("editLock") ? `<button class="secondary-button edit-lock-button ${editingUnlocked ? "unlocked" : "locked"}" id="edit-lock-button" aria-pressed="${editingUnlocked}" title="${editingUnlocked ? "Lock cells to prevent editing" : "Unlock cells to allow editing"}" aria-label="${editingUnlocked ? "Lock table editing" : "Unlock table editing"}">${toolbarIcon(editingUnlocked ? "unlock" : "lock")}</button>` : ""}
        </div>
        ${metadataForm()}
        ${settingsForm()}
        <div class="table-wrap" data-dataset-id="${esc(activeDatasetId)}"><table class="dataset-table"><colgroup>${columnKeys.map(key => `<col data-column-key="${esc(key)}">`).join("")}</colgroup><thead><tr><th class="row-column" data-column-key="row">${resizeHandle("row")}Row</th><th class="spectrum-column" data-column-key="spectrum">${resizeHandle("spectrum")}Spectrum</th>${showStructureColumn ? `<th class="structure-column" data-column-key="structure">${resizeHandle("structure")}Structure</th>` : ""}${selectedColumns.map((c) => { const item = sortFor(c), key = `metadata:${c}`; return `<th data-column-key="${esc(key)}"><button class="table-sort" data-sort-column="${esc(c)}" title="Click: text ascending → descending → remove sort. Right-click for sort options.">${esc(c)}<span>${item ? `${item.mode === "numeric" ? "123 · " : ""}${item.priority}${item.direction === "asc" ? "▲" : "▼"}` : ""}</span></button>${resizeHandle(key)}</th>`; }).join("")}</tr></thead><tbody>
          ${pageRows.length ? pageRows.map(({ row, index }) => { const smiles = smilesColumn ? String(row?.[smilesColumn] ?? "").trim() : ""; return `<tr class="${selectedSpectrumIndex === index ? "selected-record" : ""}"><td class="row-column">${rowOffset() + index + 1}</td><td class="spectrum-column"><button class="spectrum-button" data-spectrum-index="${index}" title="Show spectrum ${rowOffset() + index + 1}"><svg viewBox="0 0 28 22"><path d="M2 19h24M4 18V13m4 5V7m4 11v-4m4 4V3m4 15V9m4 9v-7"/></svg></button></td>${showStructureColumn ? `<td class="structure-column">${smiles ? `<button class="structure-button" data-structure-index="${index}" aria-label="View structure" title="View structure"><svg viewBox="0 0 28 24" aria-hidden="true" focusable="false"><path class="structure-edges" d="M14 3 21.8 7.5v9L14 21l-7.8-4.5v-9Z"/><g class="structure-nodes"><circle cx="14" cy="3" r="2.1"/><circle cx="21.8" cy="7.5" r="2.1"/><circle cx="21.8" cy="16.5" r="2.1"/><circle cx="14" cy="21" r="2.1"/><circle cx="6.2" cy="16.5" r="2.1"/><circle cx="6.2" cy="7.5" r="2.1"/></g></svg></button>` : ""}</td>` : ""}${selectedColumns.map((c) => `<td ${editingUnlocked ? 'tabindex="0"' : ""} data-edit-row="${index}" data-edit-column="${esc(c)}" class="${editingUnlocked ? "editable-cell" : "locked-cell"}" title="${editingUnlocked ? `Double-click or press Enter to edit: ${esc(display(row?.[c]))}` : `${viewerOptions.behavior.lockedCellCopyGesture === "leftClick" ? "Click" : "Right-click"} to copy the complete value`}">${esc(display(row?.[c]))}</td>`).join("")}</tr>`; }).join("") : `<tr><td colspan="${selectedColumns.length + 2 + (showStructureColumn ? 1 : 0)}" class="empty">No spectra match the filters.</td></tr>`}
        </tbody></table></div>
        <div class="pagination"><div class="pagination-summary"><span>${start}–${end} of ${totalRows()}</span><span id="similarity-progress" class="similarity-progress" role="status">${calculatingSimilarity ? similarityProgressText() : ""}</span></div><div class="page-controls"><button id="prev-page" ${page() === 0 || loadingPage ? "disabled" : ""}>‹</button><span><input id="page-input" type="number" min="1" max="${pageCount()}" value="${page() + 1}" ${loadingPage ? "disabled" : ""}/> / ${pageCount()}</span><button id="next-page" ${page() >= pageCount() - 1 || loadingPage ? "disabled" : ""}>›</button></div><span>${loadingPage ? "Loading…" : `${pageSize()} rows/page`}</span></div>
        ${similarityFormMarkup()}
        ${structurePreview ? `<div class="structure-backdrop" id="structure-backdrop"><section class="structure-preview" role="dialog" aria-modal="true" aria-labelledby="structure-title"><header><strong id="structure-title">Structure</strong><div class="structure-zoom-controls"${structurePreview.url ? "" : " hidden"}><button id="structure-zoom-out" class="structure-tool-button" title="Zoom out (−)" aria-label="Zoom out">${toolbarIcon("zoomOut")}</button><span id="structure-zoom-level" aria-live="polite">${Math.round(structurePreview.view.scale * 100)}%</span><button id="structure-zoom-in" class="structure-tool-button" title="Zoom in (+)" aria-label="Zoom in">${toolbarIcon("zoomIn")}</button><button id="structure-zoom-reset" class="structure-tool-button" title="Reset zoom and position (0, or double-click)" aria-label="Reset zoom and position">${toolbarIcon("zoomReset")}</button></div><div class="structure-copy-controls"${structurePreview.url ? "" : " hidden"}><button id="copy-structure-png" class="structure-tool-button structure-image-copy" data-copy-format="png" title="Copy structure as PNG (transparent background)" aria-label="Copy structure as PNG">${toolbarIcon("copy")}<span>PNG</span></button><button id="copy-structure-svg" class="structure-tool-button structure-image-copy" data-copy-format="svg" title="Copy structure as SVG (transparent background)" aria-label="Copy structure as SVG">${toolbarIcon("copy")}<span>SVG</span></button></div><button id="close-structure" class="modal-close" aria-label="Close structure preview">×</button></header><div class="structure-canvas" id="structure-canvas" title="${structurePreview.url ? "Wheel to zoom, drag to move, double-click to reset" : ""}">${structurePreview.url ? `<img id="structure-image" draggable="false" style="transform: ${structureTransform()}" src="${esc(structurePreview.url)}" alt="Chemical structure for ${esc(structurePreview.smiles)}">` : `<span>Rendering structure…</span>`}</div><div class="structure-smiles"><code>${esc(structurePreview.smiles)}</code><button id="copy-structure-smiles" class="structure-tool-button" aria-label="Copy SMILES" title="Copy SMILES">${toolbarIcon("copy")}</button></div></section></div>` : ""}
      </div>`;

    applyColumnWidths();
    restoreTableView();
    document.querySelectorAll("th[data-column-key]").forEach(header => {
      if (!header.querySelector("[data-sort-column]")) return;
      header.addEventListener("contextmenu", event => openColumnHeaderMenu(event, header));
      header.addEventListener("keydown", event => {
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          openColumnHeaderMenu(event, header);
        }
      });
    });
    document.querySelectorAll(".column-resize-handle").forEach(handle => handle.addEventListener("pointerdown", event => {
      event.preventDefault(); event.stopPropagation();
      const table = handle.closest("table"), headers = [...table.querySelectorAll("thead th[data-column-key]")];
      const wrap = table.closest(".table-wrap");
      const cols = [...table.querySelectorAll("colgroup col")];
      const currentWidths = widthsFor(activeDatasetId);
      // Freeze every current automatic width on the first resize. This keeps
      // the other columns from moving while one divider is dragged.
      for (const [headerIndex, header] of headers.entries()) {
        if (!currentWidths.has(header.dataset.columnKey)) currentWidths.set(header.dataset.columnKey, Math.round(header.getBoundingClientRect().width));
        const frozenWidth = currentWidths.get(header.dataset.columnKey);
        cols[headerIndex].style.width = cols[headerIndex].style.minWidth = cols[headerIndex].style.maxWidth = `${frozenWidth}px`;
      }
      table.classList.add("has-custom-widths");
      fixTableWidth(table, currentWidths, headers.map(item => item.dataset.columnKey));
      const header = handle.closest("th"), key = handle.dataset.resizeColumn;
      const index = headers.indexOf(header), col = cols[index];
      const startX = event.clientX, startWidth = currentWidths.get(key);
      document.body.classList.add("resizing-column");
      const move = moveEvent => {
        const width = Math.max(48, Math.round(startWidth + moveEvent.clientX - startX));
        currentWidths.set(key, width);
        col.style.width = col.style.minWidth = col.style.maxWidth = `${width}px`;
        fixTableWidth(table, currentWidths, headers.map(item => item.dataset.columnKey));
      };
      const finish = () => {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", finish);
        document.removeEventListener("pointercancel", finish);
        document.body.classList.remove("resizing-column");
        if (wrap) tableView(wrap.dataset.datasetId).scrollLeft = wrap.scrollLeft;
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", finish);
      document.addEventListener("pointercancel", finish);
    }));

    document.getElementById("precursor-column")?.addEventListener("change", event => {
      setPrecursorColumn(event.target.value);
      document.getElementById("precursor-column")?.focus?.();
    });
    const moreButton = document.getElementById("more-actions-button");
    const menuItems = () => [...document.querySelectorAll("#more-actions-menu button:not(:disabled)")];
    moreButton?.addEventListener("click", (e) => {
      e.stopPropagation();
      moreActionsOpen = !moreActionsOpen;
      datasetMenuOpen = false; columnMenuOpen = false; filterMenuOpen = false;
      render();
      if (moreActionsOpen) menuItems()[0]?.focus();
      else document.getElementById("more-actions-button")?.focus();
    });
    moreButton?.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); moreActionsOpen = true; columnMenuOpen = false; filterMenuOpen = false; render();
        const items = menuItems(); (e.key === "ArrowUp" ? items.at(-1) : items[0])?.focus();
      }
    });
    document.getElementById("edit-lock-button")?.addEventListener("click", () => {
      editingUnlocked = !editingUnlocked;
      render();
    });
    document.getElementById("more-actions-menu")?.addEventListener("keydown", (e) => {
      const items = menuItems(); const index = items.indexOf(document.activeElement);
      let next;
      if (e.key === "ArrowDown") next = (index + 1) % items.length;
      else if (e.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = items.length - 1;
      if (next != null) { e.preventDefault(); items[next]?.focus(); }
    });
    document.getElementById("metadata-button")?.addEventListener("click", () => { moreActionsOpen = false; metadataOpen = !metadataOpen; render();
      document.getElementById("metadata-description")?.focus?.(); });
    document.getElementById("metadata-description")?.addEventListener("input", (e) => { metadataDraft.description = e.target.value; });
    document.getElementById("metadata-tags")?.addEventListener("input", (e) => { metadataDraft.tags = e.target.value; });
    document.querySelectorAll("[data-attribute-key]").forEach(el => el.addEventListener("input", () => { metadataDraft.attributes[Number(el.dataset.attributeKey)].key = el.value; }));
    document.querySelectorAll("[data-attribute-value]").forEach(el => el.addEventListener("input", () => { metadataDraft.attributes[Number(el.dataset.attributeValue)].value = el.value; }));
    document.querySelectorAll("[data-remove-attribute]").forEach(el => el.addEventListener("click", () => { metadataDraft.attributes.splice(Number(el.dataset.removeAttribute), 1); render(); }));
    document.getElementById("add-attribute")?.addEventListener("click", () => { metadataDraft.attributes.push({ key: "", value: "" }); render(); });
    document.getElementById("cancel-metadata")?.addEventListener("click", () => { metadataDraft = null; metadataOpen = false; render(); });
    document.getElementById("apply-metadata")?.addEventListener("click", () => {
      const keys = metadataDraft.attributes.map(item => item.key);
      if (keys.some(key => !key.trim()) || new Set(keys).size !== keys.length) {
        vscode.postMessage({ type: "edit-error-notification", message: "Attribute names must be nonempty and unique." }); return;
      }
      metadataBusy = true;
      vscode.postMessage({ type: "update-metadata", datasetId: activeDatasetId,
        description: metadataDraft.description,
        attributes: Object.fromEntries(metadataDraft.attributes.map(item => [item.key, item.value])),
        tags: metadataDraft.tags.split("\n").map(tag => tag.trim()).filter(Boolean) });
      render();
    });
    document.getElementById("remove-dataset")?.addEventListener("click", () => { datasetMenuOpen = false; render(); vscode.postMessage({ type: "remove-dataset", datasetId: activeDatasetId }); });
    document.querySelectorAll("[data-edit-row]").forEach(el => {
      const edit = () => {
        if (loadingPage || !editingUnlocked) return;
        const index = Number(el.dataset.editRow);
        vscode.postMessage({ type: "edit-cell", datasetId: activeDatasetId,
          rowId: value.row_ids[index], column: el.dataset.editColumn, value: rows()[index][el.dataset.editColumn] });
      };
      el.addEventListener("dblclick", edit);
      el.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); edit(); } });
      const copyCell = async event => {
        if (editingUnlocked || viewerOptions.behavior.copyLockedCells === false) return;
        const expectedEvent = viewerOptions.behavior.lockedCellCopyGesture === "leftClick" ? "click" : "contextmenu";
        if (event.type !== expectedEvent) return;
        if (event.type === "contextmenu") event.preventDefault();
        const index = Number(el.dataset.editRow);
        const cellValue = rows()[index]?.[el.dataset.editColumn];
        const text = cellValue == null ? "" : typeof cellValue === "object" ? JSON.stringify(cellValue) : String(cellValue);
        try {
          await navigator.clipboard.writeText(text);
          if (viewerOptions.behavior.showCopyNotifications !== false) {
            vscode.postMessage({ type: "copy-notification", message: `Copied ${el.dataset.editColumn}.` });
          }
        } catch (error) {
          vscode.postMessage({ type: "clipboard-error", message: error?.message || "Could not copy the cell value." });
        }
      };
      el.addEventListener("click", copyCell);
      el.addEventListener("contextmenu", copyCell);
    });

    document.getElementById("add-column-toggle")?.addEventListener("click", () => {
      const form = document.getElementById("add-column-form");
      form.hidden = !form.hidden;
      document.getElementById("add-column-toggle").setAttribute("aria-expanded", String(!form.hidden));
    });
    document.getElementById("add-column-form")?.addEventListener("submit", event => {
      event.preventDefault();
      vscode.postMessage({ type: "add-column", datasetId: activeDatasetId,
        column: document.getElementById("new-column-name").value,
        value: document.getElementById("new-column-value").value });
    });

    const restoredColumnMenu = document.getElementById("column-menu");
    if (restoredColumnMenu) restoredColumnMenu.scrollTop = columnMenuScrollTop;

    document.getElementById("columns-button")?.addEventListener("click", (e) => { e.stopPropagation(); datasetMenuOpen = false; moreActionsOpen = false; columnMenuOpen = !columnMenuOpen; filterMenuOpen = false; render();
      document.getElementById("add-column-toggle")?.focus?.(); });
    document.querySelector("[data-action='all-columns']")?.addEventListener("click", () => { columnMenuScrollTop = document.getElementById("column-menu")?.scrollTop || 0; selectedColumns = allSelected ? [] : [...cols]; render(); });
    document.querySelectorAll("[data-column]").forEach((el) => el.addEventListener("click", () => toggleColumn(el.dataset.column)));
    document.querySelectorAll("[data-move-column]").forEach((el) => el.addEventListener("click", () => moveColumn(el.dataset.moveColumn, Number(el.dataset.offset))));
    document.getElementById("filter-button")?.addEventListener("click", (e) => { e.stopPropagation(); datasetMenuOpen = false; moreActionsOpen = false; filterMenuOpen = !filterMenuOpen; filterFileError = ""; columnMenuOpen = false; render();
      document.querySelector("[data-add-filter]")?.focus?.(); });
    document.getElementById("add-filter")?.addEventListener("click", () => { filters.children.push({ id: ++filterSequence, column: cols[0] || "", operator: "text_eq", value: "" }); render(); });
    document.getElementById("add-peak-filter")?.addEventListener("click", () => { filters.children.push({ id: ++filterSequence, operator: "spectrum_peak", mz: "", tolerance: "", tolerance_unit: "Da", intensity: "0" }); render(); });
    document.querySelectorAll("[data-group-id]").forEach(fieldset => {
      const id = Number(fieldset.dataset.groupId);
      const group = id === 0 ? filters : findFilter(filters, id)?.node;
      fieldset.querySelector(":scope > legend [data-group-logic]")?.addEventListener("change", event => { group.logic = event.target.value; });
      if (id !== 0) fieldset.querySelector(":scope > .filter-add-actions [data-add-filter]")?.addEventListener("click", () => { group.children.push({ id: ++filterSequence, column: cols[0] || "", operator: "text_eq", value: "" }); render(); });
      if (id !== 0) fieldset.querySelector(":scope > .filter-add-actions [data-add-peak-filter]")?.addEventListener("click", () => { group.children.push({ id: ++filterSequence, operator: "spectrum_peak", mz: "", tolerance: "", tolerance_unit: "Da", intensity: "0" }); render(); });
      fieldset.querySelector(":scope > .filter-add-actions [data-add-group]")?.addEventListener("click", () => { group.children.push({ id: ++filterSequence, logic: "and", children: [] }); render(); });
      fieldset.querySelector(":scope > legend .remove-group")?.addEventListener("click", () => { const found = findFilter(filters, id); if (found) found.parent.children = found.parent.children.filter(item => item !== found.node); render(); });
    });
    document.querySelectorAll("[data-filter-id]").forEach((row) => {
      const found = findFilter(filters, Number(row.dataset.filterId));
      const filter = found.node;
      row.querySelector("[data-filter-target]")?.addEventListener("change", (event) => {
        filter.column = event.target.value;
      });
      row.querySelectorAll("[data-filter-field]").forEach((control) => control.addEventListener("input", () => { filter[control.dataset.filterField] = control.value; }));
      const slider = row.querySelector("[data-intensity-slider]");
      const intensityInput = row.querySelector('[data-filter-field="intensity"]');
      slider?.addEventListener("input", () => { filter.intensity = slider.value; intensityInput.value = slider.value; });
      intensityInput?.addEventListener("input", () => { slider.value = intensityInput.value; });
      row.querySelector(".remove-filter")?.addEventListener("click", () => { found.parent.children = found.parent.children.filter(item => item !== filter); render(); });
    });
    document.getElementById("save-filters")?.addEventListener("click", () => {
      const text = JSON.stringify({ version: 1, filters }, (key, value) => key === "id" ? undefined : value, 2);
      vscode.postMessage({ type: "save-filters", text: text + "\n" });
    });
    document.getElementById("load-filters")?.addEventListener("click", () => {
      vscode.postMessage({ type: "load-filters", datasetId: activeDatasetId });
    });
    document.getElementById("clear-filters")?.addEventListener("click", () => { filters = { logic: "and", children: [] }; refreshView(); });
    document.getElementById("apply-filters")?.addEventListener("click", refreshView);
    document.querySelectorAll("[data-sort-column]").forEach((el) => el.addEventListener("click", () => {
      setColumnSort(el.dataset.sortColumn, "text");
    }));
    document.getElementById("dataset-select")?.addEventListener("click", (e) => {
      e.stopPropagation(); datasetMenuOpen = !datasetMenuOpen;
      moreActionsOpen = false; columnMenuOpen = false; filterMenuOpen = false; render();
      if (datasetMenuOpen) document.querySelector('.dataset-option[aria-selected="true"]')?.focus();
      else document.getElementById("dataset-select")?.focus();
    });
    const switchDataset = datasetId => {
      datasetMenuOpen = false;
      moreActionsOpen = false; columnMenuOpen = false; filterMenuOpen = false;
      metadataDraft = null; metadataOpen = false;
      activeDatasetId = datasetId;
      structureCounts = null;
      calculatingStructureCounts = false;
      const savedPage = datasetPages.get(activeDatasetId) ?? 0;
      loadingPage = true;
      selectedSpectrumIndex = null;
      filters = { logic: "and", children: [] };
      rowSort = [];
      selectedColumns = [];
      knownColumnsKey = "";
      render();
      vscode.postMessage(viewRequest(savedPage));
    };
    document.getElementById("dataset-select")?.addEventListener("change", event => switchDataset(event.currentTarget.value));
    document.querySelectorAll(".dataset-option[data-dataset-id]").forEach(el => el.addEventListener("click", () => switchDataset(el.dataset.datasetId)));
    document.getElementById("dataset-menu")?.addEventListener("keydown", e => {
      const items = [...document.querySelectorAll("#dataset-menu button:not(:disabled)")];
      const index = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); items[(index + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      }
    });
    document.getElementById("similarity-button")?.addEventListener("click", () => {
      moreActionsOpen = false; calculatingSimilarity = true; render();
      vscode.postMessage({ type: "calculate-similarity", datasetId: activeDatasetId });
    });
    bindSimilarityForm();
    document.getElementById("settings-button")?.addEventListener("click", () => {
      moreActionsOpen = false;
      if (viewerOptions.settings.length) { settingsOpen = true; render(); }
      else { render(); vscode.postMessage({ type: "open-settings" }); }
    });
    document.getElementById("close-viewer-settings")?.addEventListener("click", () => { settingsOpen = false; render(); });
    document.querySelectorAll("[data-viewer-setting]").forEach(control => control.addEventListener("change", () => {
      const definition = viewerOptions.settings.find(item => item.id === control.dataset.viewerSetting);
      const value = definition?.type === "boolean" ? control.checked : definition?.type === "number" ? Number(control.value) : control.value;
      viewerSettings[control.dataset.viewerSetting] = value;
      vscode.postMessage({ type: "viewer-settings-change", id: control.dataset.viewerSetting, value, values: { ...viewerSettings } });
    }));
    document.getElementById("loading-options-button")?.addEventListener("click", () => {
      columnWidths.delete(activeDatasetId);
      resettingColumnWidths.add(activeDatasetId);
      moreActionsOpen = false; render(); vscode.postMessage({ type: "change-load-options", datasetId: activeDatasetId, filters: requestFilters(), sort: rowSort });
    });
    document.getElementById("add-dataset")?.addEventListener("click", () => { datasetMenuOpen = false; render(); vscode.postMessage({ type: "add-dataset" }); });
    document.getElementById("merge-datasets")?.addEventListener("click", () => { datasetMenuOpen = false; render(); vscode.postMessage({ type: "choose-merge-datasets", datasets: datasetOptions }); });
    document.getElementById("assign-spec-id-button")?.addEventListener("click", () => {
      moreActionsOpen = false; assigningSpecId = true;
      render();
      vscode.postMessage({ type: "assign-spec-id", datasetId: activeDatasetId, hasSpecId: columns().includes("SpecID") });
    });
    document.getElementById("structure-counts-button")?.addEventListener("click", () => {
      moreActionsOpen = false;
      calculatingStructureCounts = true;
      render();
      vscode.postMessage({ type: "calculate-structure-counts", datasetId: activeDatasetId, filters: requestFilters() });
    });
    document.getElementById("export-button")?.addEventListener("click", requestExport);
    document.getElementById("reload-button")?.addEventListener("click", () => { columnWidths.delete(activeDatasetId); resettingColumnWidths.add(activeDatasetId); structureCounts = null; loadingPage = true; selectedSpectrumIndex = null; render(); vscode.postMessage({ type: "reload", datasetId: activeDatasetId, filters: requestFilters(), sort: rowSort }); });
    document.getElementById("prev-page")?.addEventListener("click", () => requestPage(page() - 1));
    document.getElementById("next-page")?.addEventListener("click", () => requestPage(page() + 1));
    const pageInput = document.getElementById("page-input");
    const go = () => { const n = Number.parseInt(pageInput.value, 10); if (Number.isFinite(n)) requestPage(n - 1); };
    pageInput?.addEventListener("change", go);
    pageInput?.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    document.querySelectorAll("[data-spectrum-index]").forEach((el) => el.addEventListener("click", () => openSpectrum(Number(el.dataset.spectrumIndex))));
    document.querySelectorAll("[data-structure-index]").forEach((el) => el.addEventListener("click", () => {
      const row = rows()[Number(el.dataset.structureIndex)] || {};
      const smiles = smilesColumn ? String(row[smilesColumn] ?? "").trim() : "";
      if (!chemistryCapabilities.structure_render || !smiles) return;
      closeStructurePreview();
      structurePreview = { smiles, url: null, view: defaultStructureView() };
      render();
      vscode.postMessage({ type: "render-structure", smiles });
    }));
    document.getElementById("close-structure")?.addEventListener("click", () => { closeStructurePreview(); render(); });
    document.getElementById("structure-backdrop")?.addEventListener("click", event => { if (event.target.id === "structure-backdrop") { closeStructurePreview(); render(); } });
    bindStructureZoom();
    document.getElementById("copy-structure-smiles")?.addEventListener("click", copyStructureSmiles);
    document.querySelectorAll("[data-copy-format]").forEach(el => el.addEventListener("click", () => copyStructureImage(el.dataset.copyFormat)));
  }

  function bindSimilarityForm() {
    const form = similarityForm;
    if (!form) return;
    // Rerender after a choice that changes the form, keeping the focus on the changed control.
    const rerender = id => { form.error = ""; render(); document.getElementById(id)?.focus(); };
    const close = () => { similarityForm = null; render(); };
    const chooseReference = () => { form.choosingReference = true; vscode.postMessage({ type: "choose-similarity-reference" }); };
    const refresh = () => {
      form.error = "";
      const problem = similarityFormProblem(form);
      document.getElementById("similarity-preview").innerHTML = similarityPreview(form);
      document.getElementById("similarity-problem").textContent = problem;
      document.getElementById("submit-similarity-form").disabled = Boolean(problem) || form.submitting || form.choosingReference;
    };
    document.querySelectorAll('[name="similarity-mode"]').forEach(input => input.addEventListener("change", () => {
      form.mode = input.value;
      const others = form.datasets.filter(d => d.id !== form.dataset1);
      if (form.mode === "by_key" && !similarityDataset(form.dataset2)) {
        form.dataset2 = others[0]?.id || ""; form.key2 = defaultSimilarityKey(others[0]);
      }
      rerender(input.id);
    }));
    document.getElementById("similarity-dataset1")?.addEventListener("change", event => {
      form.dataset1 = event.target.value; form.key1 = defaultSimilarityKey(similarityDataset(form.dataset1));
      if (form.dataset2 === form.dataset1) {
        const other = form.datasets.find(d => d.id !== form.dataset1);
        form.dataset2 = other?.id || (form.mode === "library_search" ? "file" : ""); form.key2 = defaultSimilarityKey(other);
      }
      rerender(event.target.id);
    });
    document.getElementById("similarity-dataset2")?.addEventListener("change", event => {
      form.dataset2 = event.target.value; form.key2 = defaultSimilarityKey(similarityDataset(form.dataset2));
      if (form.dataset2 === "file" && !form.referencePath) chooseReference();
      rerender(event.target.id);
    });
    document.getElementById("similarity-browse")?.addEventListener("click", () => { chooseReference(); rerender("similarity-browse"); });
    document.querySelectorAll("[data-similarity-method]").forEach(input => input.addEventListener("change", () => {
      const chosen = new Set(form.methods);
      if (input.checked) chosen.add(input.dataset.similarityMethod); else chosen.delete(input.dataset.similarityMethod);
      form.methods = SIMILARITY_METHODS.map(([m]) => m).filter(m => chosen.has(m));
      rerender(input.id);
    }));
    document.getElementById("similarity-match-precursor")?.addEventListener("change", event => {
      form.matchPrecursorMz = event.target.checked;
      rerender(event.target.id);
    });
    document.getElementById("similarity-precursor")?.addEventListener("change", event => { form.precursorColumn = event.target.value; refresh(); });
    for (const [id, field] of [["similarity-key1", "key1"], ["similarity-key2", "key2"]]) {
      document.getElementById(id)?.addEventListener("change", event => { form[field] = event.target.value; refresh(); });
    }
    document.querySelectorAll("[data-similarity-field]").forEach(input => input.addEventListener("input", () => {
      form[input.dataset.similarityField] = input.value; refresh();
    }));
    document.getElementById("similarity-tolerance-unit")?.addEventListener("change", event => { form.toleranceUnit = event.target.value; rerender(event.target.id); });
    document.getElementById("similarity-include")?.addEventListener("change", event => { form.includeMatchedData = event.target.checked; refresh(); });
    document.getElementById("close-similarity-form")?.addEventListener("click", close);
    document.getElementById("cancel-similarity-form")?.addEventListener("click", close);
    document.getElementById("similarity-backdrop")?.addEventListener("click", event => { if (event.target.id === "similarity-backdrop") close(); });
    document.getElementById("submit-similarity-form")?.addEventListener("click", () => {
      if (similarityFormProblem(form) || form.submitting) return;
      const libraryMode = form.mode === "library_search", file = libraryMode && form.dataset2 === "file";
      form.submitting = true; form.error = "";
      vscode.postMessage({
        type: "similarity-submit", mode: form.mode, dataset1: form.dataset1,
        dataset2: file ? undefined : form.dataset2, reference_path: file ? form.referencePath : undefined,
        parameters: {
          methods: form.methods, precursor_column: form.precursorColumn,
          mz_tolerance: similarityTolerance(form), intensity_exponent: Number(form.exponent),
          include_matched_data: form.includeMatchedData, threads: Number(form.threads),
          ...(libraryMode ? { threshold: Number(form.threshold), match_precursor_mz: form.matchPrecursorMz }
            : { key1: form.key1, key2: form.key2 }),
        },
      });
      rerender("submit-similarity-form");
    });
  }

  const STRUCTURE_MIN_SCALE = 0.2, STRUCTURE_MAX_SCALE = 20, STRUCTURE_ZOOM_STEP = 1.25;
  function defaultStructureView() { return { scale: 1, x: 0, y: 0 }; }
  function structureTransform() {
    const view = structurePreview?.view || defaultStructureView();
    return `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  }
  function applyStructureView() {
    const image = document.getElementById("structure-image");
    if (image) image.style.transform = structureTransform();
    const level = document.getElementById("structure-zoom-level");
    if (level && structurePreview) level.textContent = `${Math.round(structurePreview.view.scale * 100)}%`;
  }
  // Zoom by `factor` keeping the canvas point (mx, my), relative to the canvas
  // centre, fixed on screen. The image is centred in the canvas and scales
  // around its own centre, so a point q of the image is drawn at t + s·q.
  function zoomStructure(factor, mx = 0, my = 0) {
    if (!structurePreview?.url) return;
    const view = structurePreview.view;
    const scale = Math.min(STRUCTURE_MAX_SCALE, Math.max(STRUCTURE_MIN_SCALE, view.scale * factor));
    const ratio = scale / view.scale;
    view.x = mx - ratio * (mx - view.x);
    view.y = my - ratio * (my - view.y);
    view.scale = scale;
    applyStructureView();
  }
  function resetStructureView() {
    if (!structurePreview) return;
    structurePreview.view = defaultStructureView();
    applyStructureView();
  }
  function bindStructureZoom() {
    const canvas = document.getElementById("structure-canvas");
    if (!canvas || !structurePreview?.url) return;
    const centreOffset = event => {
      const rect = canvas.getBoundingClientRect();
      return [event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2];
    };
    canvas.addEventListener("wheel", event => {
      event.preventDefault();
      const [mx, my] = centreOffset(event);
      zoomStructure(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0015)), mx, my);
    }, { passive: false });
    let drag = null;
    canvas.addEventListener("pointerdown", event => {
      if (event.button !== 0) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, viewX: structurePreview.view.x, viewY: structurePreview.view.y };
      canvas.setPointerCapture?.(event.pointerId);
      canvas.classList.add("dragging");
      event.preventDefault();
    });
    canvas.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.id || !structurePreview) return;
      structurePreview.view.x = drag.viewX + event.clientX - drag.x;
      structurePreview.view.y = drag.viewY + event.clientY - drag.y;
      applyStructureView();
    });
    const endDrag = event => {
      if (!drag || event.pointerId !== drag.id) return;
      drag = null;
      canvas.classList.remove("dragging");
    };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("dblclick", resetStructureView);
    document.getElementById("structure-zoom-in")?.addEventListener("click", () => zoomStructure(STRUCTURE_ZOOM_STEP));
    document.getElementById("structure-zoom-out")?.addEventListener("click", () => zoomStructure(1 / STRUCTURE_ZOOM_STEP));
    document.getElementById("structure-zoom-reset")?.addEventListener("click", resetStructureView);
  }

  // Briefly swap the button's icon to a check mark after a successful copy.
  const copyFeedbackTimers = {}, copyButtonTitles = {};
  function showCopied(id) {
    const button = document.getElementById(id);
    const icon = button?.querySelector?.(".toolbar-icon");
    if (!button) return;
    const restoreTitle = copyButtonTitles[id] ??= button.title;
    if (icon) icon.outerHTML = toolbarIcon("check"); else button.innerHTML = toolbarIcon("check");
    button.title = "Copied";
    clearTimeout(copyFeedbackTimers[id]);
    copyFeedbackTimers[id] = setTimeout(() => {
      const current = document.getElementById(id);
      if (!current) return;
      const check = current.querySelector?.(".icon-check");
      if (check) check.outerHTML = toolbarIcon("copy"); else current.innerHTML = toolbarIcon("copy");
      current.title = restoreTitle;
    }, 1500);
  }

  // RDKit draws a white <rect> over the whole canvas as the first element;
  // dropping it gives a transparent background. The XML declaration is
  // removed because it names a legacy encoding while the blob is UTF-8.
  function transparentStructureSvg(svg) {
    return String(svg)
      .replace(/^\s*<\?xml[^>]*\?>\s*/, "")
      .replace(/<rect\b[^>]*fill:\s*#fff(?:fff)?\b[^>]*?(?:\/>|>\s*<\/rect>)/i, "");
  }

  function structureSvgSize(svg) {
    const attr = name => Number.parseFloat(String(svg).match(new RegExp(`<svg\\b[^>]*\\s${name}=['"]([\\d.]+)`))?.[1]);
    return { width: attr("width") || 560, height: attr("height") || 400 };
  }

  function structurePng(svg) {
    const { width, height } = structureSvgSize(svg);
    const scale = 2; // high-resolution PNG for documents and slides
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
      const picture = new Image();
      picture.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
        canvas.getContext("2d").drawImage(picture, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG image could not be created.")), "image/png");
      };
      picture.onerror = () => { URL.revokeObjectURL(url); reject(new Error("PNG image could not be created.")); };
      picture.src = url;
    });
  }

  async function copyStructureImage(format) {
    if (!structurePreview?.svg) return;
    const svg = transparentStructureSvg(structurePreview.svg);
    const notify = message => {
      if (viewerOptions.behavior.showCopyNotifications !== false) vscode.postMessage({ type: "copy-notification", message });
    };
    try {
      if (!navigator.clipboard) throw new Error("Clipboard access is not available in this VS Code environment.");
      const canWriteImages = typeof navigator.clipboard.write === "function" && typeof ClipboardItem !== "undefined";
      if (format === "png") {
        if (!canWriteImages) throw new Error("Image clipboard access is not available in this VS Code environment.");
        await navigator.clipboard.write([new ClipboardItem({ "image/png": structurePng(svg) })]);
        showCopied("copy-structure-png");
        notify("Copied structure as PNG.");
      } else {
        try {
          if (!canWriteImages) throw new Error();
          await navigator.clipboard.write([new ClipboardItem({ "image/svg+xml": new Blob([svg], { type: "image/svg+xml" }) })]);
          notify("Copied structure as SVG.");
        } catch {
          await navigator.clipboard.writeText(svg);
          notify("Copied the structure SVG source (this environment does not support SVG images on the clipboard).");
        }
        showCopied("copy-structure-svg");
      }
    } catch (error) {
      vscode.postMessage({ type: "clipboard-error", message: error?.message || "Could not copy the structure image." });
    }
  }

  async function copyStructureSmiles() {
    const smiles = structurePreview?.smiles;
    if (!smiles) return;
    try {
      await navigator.clipboard.writeText(smiles);
      showCopied("copy-structure-smiles");
      if (viewerOptions.behavior.showCopyNotifications !== false) {
        vscode.postMessage({ type: "copy-notification", message: "Copied SMILES." });
      }
    } catch (error) {
      vscode.postMessage({ type: "clipboard-error", message: error?.message || "Could not copy the SMILES." });
    }
  }

  function closeStructurePreview() {
    if (structurePreview?.url) URL.revokeObjectURL(structurePreview.url);
    structurePreview = null;
  }

  function openSpectrum(index) {
    const spectrum = spectra()[index] ?? { mz: [], intensity: [] };
    const row = rows()[index] ?? {};
    const globalIndex = rowOffset() + index;
    selectedSpectrumIndex = index;
    render();
    vscode.postMessage({
      type: "open-spectrum",
      payload: {
        spectrum,
        row,
        columns: columns(),
        globalIndex,
        rowId: value.row_ids[index],
        title: titleFor(row, globalIndex),
        precursorColumn: precursorColumn(),
        datasetId: activeDatasetId,
        datasetName: value.dataset_name || filename,
        datasetPath: value.dataset_path || ""
      }
    });
  }

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (message?.type === "filter-file-loaded") {
      if (message.datasetId !== activeDatasetId || !value) return;
      try {
        filters = parseFilterFile(message.text);
      } catch (error) {
        filterFileError = `Could not load filters: ${error.message}`;
        render();
        return;
      }
      filterFileError = "";
      refreshView();
    } else if (message?.type === "viewer-config") {
      configureViewer(message.options || message);
      settingsOpen = false;
      render();
    } else if (message?.type === "backend-ready") {
      loadingProgress = null;
      if (Array.isArray(message.datasets)) {
        datasetOptions = message.datasets;
        activeDatasetId = message.active_dataset_id || datasetOptions[0]?.id || "";
        if (!activeDatasetId) {
          render();
          return;
        }
        datasetPages.set(activeDatasetId, 0);
      } else if (message.dataset) {
        datasetOptions = [message.dataset];
        activeDatasetId = message.dataset.id;
        datasetPages.set(activeDatasetId, 0);
      }
      vscode.postMessage({ type: "ready", datasetId: activeDatasetId });
    } else if (message?.type === "capabilities") {
      chemistryCapabilities = { ...chemistryCapabilities, ...(message.chemistry || {}) };
      render();
    } else if (message?.type === "dataset-added") {
      metadataDraft = null; metadataOpen = false;
      const dataset = message.dataset;
      if (dataset && !datasetOptions.some((item) => item.id === dataset.id)) datasetOptions.push(dataset);
      if (dataset) {
        activeDatasetId = dataset.id;
        structureCounts = null;
        calculatingStructureCounts = false;
        filters = { logic: "and", children: [] };
        rowSort = [];
        selectedColumns = [];
        knownColumnsKey = "";
        if (!datasetPages.has(activeDatasetId)) datasetPages.set(activeDatasetId, 0);
      }
    } else if (message?.type === "dataset-reloaded") {
      structureCounts = null;
      columnWidths.delete(String(message.dataset_id || ""));
      resettingColumnWidths.add(String(message.dataset_id || ""));
      changedDatasets.delete(message.dataset_id);
      if (activeDatasetId === message.dataset_id) metadataDraft = null;
    } else if (message?.type === "dataset-removed") {
      datasetOptions = datasetOptions.filter(item => item.id !== message.dataset_id);
      datasetPages.delete(message.dataset_id);
      precursorChoices.delete(message.dataset_id);
      changedDatasets.delete(message.dataset_id);
      if (activeDatasetId === message.dataset_id) {
        activeDatasetId = datasetOptions[0]?.id || "";
        structureCounts = null;
        calculatingStructureCounts = false;
        filters = { logic: "and", children: [] }; rowSort = []; selectedColumns = []; knownColumnsKey = "";
        metadataDraft = null; metadataOpen = false; datasetMenuOpen = false;
        moreActionsOpen = false; columnMenuOpen = false; filterMenuOpen = false;
        selectedSpectrumIndex = null;
        loadingPage = Boolean(activeDatasetId);
        if (activeDatasetId) vscode.postMessage(viewRequest(datasetPages.get(activeDatasetId) || 0));
        else value = null;
      }
      render();
    } else if (message?.type === "column-added" || message?.type === "peak-columns-updated" || message?.type === "peak-record") {
      structureCounts = null;
      if (message.type !== "peak-record" || message.modified) changedDatasets.add(message.dataset_id);
      if (message.dataset_id === activeDatasetId) {
        if (message.type === "column-added") {
          const updatedColumns = [...columns(), message.column];
          selectedColumns.push(message.column);
          value.all_columns = updatedColumns;
          knownColumnsKey = JSON.stringify(updatedColumns);
        }
        if (message.type === "peak-record") {
          const index = value.row_ids.indexOf(message.row_id);
          if (index >= 0) value.spectra[index] = { ...value.spectra[index], ...message.spectrum };
        } else {
          loadingPage = true;
          vscode.postMessage(viewRequest(page()));
        }
      }
      render();
    } else if (message?.type === "metadata-updated") {
      structureCounts = null;
      metadataBusy = false;
      changedDatasets.add(message.dataset_id);
      if (activeDatasetId === message.dataset_id) {
        if (message.metadata) {
          // Rebuild the form only after replacing the old values with the
          // metadata accepted by the backend.
          value = { ...value, ...message.metadata };
          metadataDraft = null;
          render();
        } else if (message.row_id !== undefined && message.column !== undefined) {
          // Update the accepted edit in place. Cell editing must not rebuild
          // the table because that disturbs scroll and column geometry.
          const index = value?.row_ids?.findIndex(rowId => String(rowId) === String(message.row_id)) ?? -1;
          if (index >= 0) {
            value.rows[index][message.column] = message.value;
            for (const cell of document.querySelectorAll("[data-edit-row][data-edit-column]")) {
              if (Number(cell.dataset.editRow) === index && cell.dataset.editColumn === message.column) {
                cell.textContent = display(message.value);
                cell.title = editingUnlocked ? `Double-click or press Enter to edit: ${display(message.value)}`
                  : `${viewerOptions.behavior.lockedCellCopyGesture === "leftClick" ? "Click" : "Right-click"} to copy the complete value`;
              }
            }
          }
        }
      }
    } else if (message?.type === "edit-error") {
      metadataBusy = false;
      render();
      vscode.postMessage({ type: "edit-error-notification", message: message.message });
    } else if (message?.type === "loading-progress") {
      loadingProgress = message;
      renderLoading(`Reading ${String(message.file_type || "dataset").toUpperCase()}…`);
    } else if (message?.type === "dataset-page") {
      value = message.value;
      activeDatasetId = String(value?.dataset_id || activeDatasetId);
      resettingColumnWidths.delete(activeDatasetId);
      datasetPages.set(activeDatasetId, Number.isInteger(value?.page) ? value.page : 0);
      loadingProgress = null;
      loadingPage = false;
      columnMenuOpen = false;
      filterMenuOpen = false;
      selectedSpectrumIndex = null;
      render();
    } else if (message?.type === "structure-rendered") {
      closeStructurePreview();
      const blob = new Blob([String(message.svg || "")], { type: "image/svg+xml" });
      structurePreview = { smiles: String(message.smiles || ""), svg: String(message.svg || ""), url: URL.createObjectURL(blob), view: defaultStructureView() };
      render();
      document.getElementById("close-structure")?.focus();
    } else if (message?.type === "structure-counts") {
      calculatingStructureCounts = false;
      if (message.dataset_id === activeDatasetId) structureCounts = message;
      render();
    } else if (message?.type === "structure-counts-error") {
      calculatingStructureCounts = false;
      render();
      vscode.postMessage({ type: "structure-counts-error-notification", message: message.message || "Could not count structures." });
    } else if (message?.type === "chemistry-error") {
      closeStructurePreview();
      render();
      vscode.postMessage({ type: "chemistry-error-notification", message: message.message || "Chemistry operation failed." });
    } else if (message?.type === "filter-error") {
      loadingPage = false;
      render();
      vscode.postMessage({ type: "filter-error-notification", message: message.message || "Invalid filter." });
    } else if (message?.type === "spec-id-complete") {
      assigningSpecId = false;
      changedDatasets.add(message.dataset_id);
      if (message.dataset_id === activeDatasetId) {
        if (!selectedColumns.includes("SpecID")) selectedColumns.push("SpecID");
        loadingPage = true;
        selectedSpectrumIndex = null;
        vscode.postMessage(viewRequest(page()));
      }
      render();
      vscode.postMessage({ type: "spec-id-notification", totalRows: message.total_rows });
    } else if (message?.type === "spec-id-cancelled" || message?.type === "spec-id-error") {
      assigningSpecId = false;
      render();
      if (message.type === "spec-id-error") vscode.postMessage({ type: "spec-id-error-notification", message: message.message });
    } else if (message?.type === "export-start") {
      exporting = true;
      exportProgress = 0;
      render();
    } else if (message?.type === "export-progress") {
      exporting = true;
      exportProgress = Number.isFinite(Number(message.percent)) ? Number(message.percent) : null;
      render();
    } else if (message?.type === "export-complete") {
      exporting = false;
      exportProgress = null;
      render();
      vscode.postMessage({ type: "export-notification", path: message.path, totalRows: message.total_rows });
    } else if (message?.type === "export-cancelled") {
      exporting = false;
      exportProgress = null;
      render();
    } else if (message?.type === "export-error") {
      exporting = false;
      exportProgress = null;
      render();
      vscode.postMessage({ type: "export-error-notification", message: message.message });
    } else if (message?.type === "similarity-options") {
      calculatingSimilarity = false;
      openSimilarityForm(message);
      render();
      document.getElementById("submit-similarity-form")?.focus();
    } else if (message?.type === "similarity-reference" && similarityForm) {
      similarityForm.choosingReference = false;
      if (message.path) { similarityForm.referencePath = String(message.path); similarityForm.dataset2 = "file"; }
      render();
    } else if (message?.type === "similarity-save-cancelled" && similarityForm) {
      similarityForm.submitting = false;
      render();
    } else if (message?.type === "similarity-form-error" && similarityForm) {
      similarityForm.submitting = false;
      similarityForm.error = String(message.message || "Could not start the calculation.");
      render();
    } else if (message?.type === "similarity-start") {
      similarityForm = null;
      calculatingSimilarity = true;
      similarityProgress = null;
      render();
    } else if (message?.type === "similarity-progress") {
      similarityProgress = Number.isFinite(message.percent) ? message.percent : null;
      const status = document.getElementById("similarity-progress");
      if (calculatingSimilarity && status) {
        const text = similarityProgressText();
        status.textContent = text;
        const menuLabel = document.querySelector("#similarity-button .menu-action-label");
        if (menuLabel) menuLabel.textContent = text;
      } else {
        calculatingSimilarity = true;
        render();
      }
    } else if (["similarity-complete", "similarity-cancelled", "similarity-error"].includes(message?.type)) {
      calculatingSimilarity = false;
      if (message.type !== "similarity-complete") similarityForm = null;
      similarityProgress = null;
      render();
      if (message.type === "similarity-error") vscode.postMessage({ type: "similarity-error-notification", message: message.message });
    } else if (message?.type === "error") {
      calculatingSimilarity = false;
      exporting = false;
      exportProgress = null;
      renderError(message.title || "Error", message.message || "Unknown error");
    }
  });

  window.msentityDatasetViewer = {
    configure(options) { configureViewer(options); render(); },
    getOptions() { return JSON.parse(JSON.stringify(viewerOptions)); },
    getSettings() { return { ...viewerSettings }; },
    setSetting(id, value) {
      viewerSettings[id] = value;
      vscode.postMessage({ type: "viewer-settings-change", id, value, values: { ...viewerSettings } });
      render();
    },
  };

  function requestExport() {
    if (!value || !activeDatasetId || exporting || loadingPage || metadataBusy) return;
    datasetMenuOpen = false; moreActionsOpen = false; columnMenuOpen = false; filterMenuOpen = false;
    exporting = true; render();
    vscode.postMessage({type: "export-dataset", datasetId: activeDatasetId,
      datasetPath: value.dataset_path, filters: requestFilters(), sort: rowSort, columns: selectedColumns});
  }

  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (!e.repeat) requestExport();
      return;
    }
    if (e.key === "Escape" && similarityForm) {
      e.preventDefault(); similarityForm = null; render();
    } else if (e.key === "Escape" && structurePreview) {
      e.preventDefault(); closeStructurePreview(); render();
    } else if (structurePreview?.url && !e.ctrlKey && !e.metaKey && !e.altKey && ["+", "=", "-", "0"].includes(e.key)) {
      e.preventDefault();
      if (e.key === "0") resetStructureView();
      else zoomStructure(e.key === "-" ? 1 / STRUCTURE_ZOOM_STEP : STRUCTURE_ZOOM_STEP);
    } else if (e.key === "Escape" && (datasetMenuOpen || moreActionsOpen || columnMenuOpen || filterMenuOpen)) {
      const focusTarget = datasetMenuOpen ? "dataset-select" : columnMenuOpen ? "columns-button" : filterMenuOpen ? "filter-button" : "more-actions-button";
      e.preventDefault(); datasetMenuOpen = false; moreActionsOpen = false; columnMenuOpen = false; filterMenuOpen = false;
      render(); document.getElementById(focusTarget)?.focus();
    }
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.(".column-header-menu")) document.querySelector(".column-header-menu")?.remove();
    if (datasetMenuOpen && !e.target.closest?.(".dataset-info")) { datasetMenuOpen = false; render(); }
    else if (moreActionsOpen && !e.target.closest?.(".more-actions")) { moreActionsOpen = false; render(); }
    else if (columnMenuOpen && !e.target.closest?.(".columns")) { columnMenuOpen = false; render(); }
    else if (filterMenuOpen && !e.target.closest?.(".filters")) { filterMenuOpen = false; render(); }
  });

  let dragDepth = 0;
  const isFileDrag = e => [...(e.dataTransfer?.types || [])].some(t => ["Files", "text/uri-list", "CodeFiles"].includes(t));
  document.addEventListener("dragenter", e => {
    if (!isFileDrag(e)) return;
    e.preventDefault(); dragDepth++; app.classList.add("dataset-drop-active");
  });
  document.addEventListener("dragover", e => {
    if (!isFileDrag(e)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = "copy";
  });
  document.addEventListener("dragleave", () => {
    if (--dragDepth <= 0) { dragDepth = 0; app.classList.remove("dataset-drop-active"); }
  });
  document.addEventListener("drop", async e => {
    if (!isFileDrag(e)) return;
    e.preventDefault(); dragDepth = 0; app.classList.remove("dataset-drop-active");
    const supported = name => /\.(msds|msp|mgf|tsv|csv)$/i.test(name);
    const codeFiles = e.dataTransfer.getData("CodeFiles");
    const uris = e.dataTransfer.getData("text/uri-list").split(/\r?\n/).filter(u => u && !u.startsWith("#"));
    try {
      if (codeFiles) {
        const paths = JSON.parse(codeFiles).filter(supported);
        if (!paths.length) throw new Error("Drop an MSDS, MSP, MGF, TSV, or CSV file.");
        vscode.postMessage({type: "drop-datasets", paths});
      } else if (uris.length && uris.every(u => /^(file|vscode-remote):/.test(u))) {
        const selected = uris.filter(u => supported(u.split(/[?#]/)[0]));
        if (!selected.length) throw new Error("Drop an MSDS, MSP, MGF, TSV, or CSV file.");
        vscode.postMessage({type: "drop-datasets", uris: selected});
      } else {
        const files = [...e.dataTransfer.files].filter(f => supported(f.name));
        if (!files.length) throw new Error("Drop an MSDS, MSP, MGF, TSV, or CSV file.");
        for (const file of files) {
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = () => reject(new Error(`Could not read ${file.name}`)); reader.readAsDataURL(file);
          });
          vscode.postMessage({type: "drop-datasets", files: [{name: file.name, data}]});
        }
      }
    } catch (error) { vscode.postMessage({type: "edit-error-notification", message: error.message}); }
  });

  renderLoading();
  // Messages posted before this point would be lost: the host holds them
  // until it receives this.
  vscode.postMessage({ type: "webview-ready" });
})();
