const vscode = require("vscode");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATASET_FORMATS = {
  msds: "msentity dataset", msp: "NIST MSP", mgf: "Mascot Generic Format",
  tsv: "Tab-separated spectrum table", csv: "Comma-separated spectrum table"
};

const VIEW_TYPE = "msentity.spectrumViewer";
const SIMILARITY_VIEW_TYPE = "msentity.similarityViewer";
let outputChannel;

function configuredPageSize() {
  const value = Number(vscode.workspace.getConfiguration("msentitySpectrumViewer").get("pageSize", 20));
  return Math.max(1, Math.min(500, value || 20));
}

function configuredStructureSmilesColumn() {
  return String(
    vscode.workspace.getConfiguration("msentitySpectrumViewer").get("structureSmilesColumn", "SMILES") || "SMILES"
  ).trim() || "SMILES";
}

function configuredStructureOptions() {
  const config = vscode.workspace.getConfiguration("msentitySpectrumViewer");
  return {
    structure_smiles_column: configuredStructureSmilesColumn(),
    show_structure_column: config.get("showStructureColumn", true) !== false,
  };
}

function configuredStructurePreviewSize() {
  const config = vscode.workspace.getConfiguration("msentitySpectrumViewer");
  const bounded = (value, fallback) => Math.min(1200, Math.max(200, Number(value) || fallback));
  return {
    width: bounded(config.get("structurePreviewWidth", 560), 560),
    height: bounded(config.get("structurePreviewHeight", 400), 400),
  };
}

function configuredLoadOptions() {
  const config = vscode.workspace.getConfiguration("msentitySpectrumViewer");
  return {
    allowDuplicateColumns: config.get("loading.allowDuplicateColumns", false) === true,
    canonicalizeColumns: config.get("loading.canonicalizeColumns", false) === true,
    canonicalizeAdductTypes: config.get("loading.canonicalizeAdductTypes", false) === true,
    normalizeIntensity: config.get("loading.normalizeIntensity", false) === true,
    specIdPrefix: String(config.get("loading.specIdPrefix", "") || ""),
    inferTypes: config.get("loading.inferTypes", false) === true,
    errorLogLevel: String(config.get("loading.errorLogLevel", "none") || "none"),
    errorLogFile: String(config.get("loading.errorLogFile", "") || ""),
  };
}

// Defaults of the similarity wizard: msentitySpectrumViewer.similarity.*
// over the host library's SIMILARITY_DEFAULTS.
// The m/z tolerance comes from msentitySpectrumViewer.spectrumComparison.tolerance*,
// shared with the spectrum comparison view.
function configuredSimilaritySettings(host) {
  const config = vscode.workspace.getConfiguration("msentitySpectrumViewer.similarity");
  const names = {
    methods: "methods", threshold: "threshold", match_precursor_mz: "matchPrecursorMz",
    intensity_exponent: "intensityExponent",
    include_matched_data: "includeMatchedData", threads: "threads",
  };
  const overrides = {};
  for (const [name, setting] of Object.entries(names)) overrides[name] = config.get(setting);
  const tolerance = configuredMzTolerance(host);
  overrides.precursor_column = vscode.workspace.getConfiguration("msentitySpectrumViewer.spectrumComparison")
    .get("precursorColumn", "");
  overrides.mz_tolerance = host.formatMzTolerance({
    da: tolerance.unit.includes("Da") ? tolerance.da : 0, ppm: tolerance.unit.includes("ppm") ? tolerance.ppm : 0 });
  try {
    return host.similaritySettings(overrides);
  } catch (error) {
    throw new Error(`${error.message} (check the msentitySpectrumViewer.similarity settings)`);
  }
}

// Defaults of the score in the spectrum comparison view:
// msentitySpectrumViewer.spectrumComparison.* over COMPARISON_DEFAULTS.
// The intensity exponent comes from msentitySpectrumViewer.similarity.intensityExponent,
// shared with the similarity wizard.
function configuredComparisonSettings(host) {
  const config = vscode.workspace.getConfiguration("msentitySpectrumViewer.spectrumComparison");
  try {
    return host.comparisonSettings({ method: config.get("method"), tolerance_unit: config.get("toleranceUnit"),
      tolerance_da: config.get("toleranceDa"), tolerance_ppm: config.get("tolerancePpm"),
      intensity_exponent: vscode.workspace.getConfiguration("msentitySpectrumViewer.similarity").get("intensityExponent"),
      precursor_column: config.get("precursorColumn") });
  } catch (error) {
    outputChannel?.appendLine(`[settings] ${error.message}; using the default comparison settings`);
    return host.comparisonSettings();
  }
}

// Most worker threads a similarity calculation may use: one logical core is
// always left for VS Code and the rest of the system.
function maximumSimilarityThreads() {
  const os = require("os");
  const cores = typeof os.availableParallelism === "function" ? os.availableParallelism() : os.cpus().length;
  return Math.max(1, cores - 1);
}

// Unit ("Da", "ppm", or "Da or ppm") and both values of the configured m/z tolerance.
function configuredMzTolerance(host) {
  const settings = configuredComparisonSettings(host);
  return { unit: settings.tolerance_unit, da: settings.tolerance_da, ppm: settings.tolerance_ppm };
}

async function chooseLoadOptions(current) {
  const choices = [
    ["allowDuplicateColumns", "Allow duplicate columns", "Combine duplicate MSP/MGF values as quoted CSV instead of discarding the record"],
    ["canonicalizeColumns", "Canonicalize columns", "Convert source field names to canonical msentity names"],
    ["canonicalizeAdductTypes", "Canonicalize adduct types", "Normalize values such as [M+H]1+ to [M+H]+"],
    ["normalizeIntensity", "Normalize intensity", "Scale each spectrum so its base peak is 1"],
    ["inferTypes", "Infer TSV/CSV types", "Read numeric columns as numbers"],
  ];
  const selected = await vscode.window.showQuickPick(
    choices.map(([key, label, description]) => ({ key, label, description, picked: current[key] === true })),
    { title: "Dataset loading options", placeHolder: "Select enabled options", canPickMany: true, ignoreFocusOut: true }
  );
  if (selected === undefined) return null;
  const next = { ...current };
  for (const [key] of choices) next[key] = selected.some(item => item.key === key);
  const prefix = await vscode.window.showInputBox({
    title: "Dataset loading options — SpecID prefix",
    prompt: "Optional. Leave empty to keep the source SpecID unchanged.",
    value: next.specIdPrefix || "", ignoreFocusOut: true
  });
  if (prefix === undefined) return null;
  next.specIdPrefix = prefix;
  const level = await vscode.window.showQuickPick([
    { label: "None", value: "none", description: "Do not write an error log" },
    { label: "Basic", value: "basic", description: "Write line numbers and error messages" },
    { label: "Detail", value: "detail", description: "Also include the source context" },
  ], { title: "Dataset loading options — Error log", placeHolder: `Current: ${next.errorLogLevel}`, ignoreFocusOut: true });
  if (!level) return null;
  next.errorLogLevel = level.value;
  if (level.value !== "none") {
    const file = await vscode.window.showInputBox({
      title: "Dataset loading options — Error log file",
      prompt: "Optional. Leave empty to use msentity's generated log filename.",
      value: next.errorLogFile || "", ignoreFocusOut: true
    });
    if (file === undefined) return null;
    next.errorLogFile = file;
  }
  return next;
}

// Directory of a component shipped with the extension (ui, host, bin). A packaged extension contains them; when the extension runs from the
// repository (vscode/), they are found one level up.
function resourceDir(context, name) {
  const inside = context.asAbsolutePath(name);
  return fs.existsSync(inside) ? inside : path.join(context.extensionPath, "..", name);
}

function loadHost(context) {
  return require(path.join(resourceDir(context, "host"), "index.js"));
}

// The backend executable: MSENTITY_VIEWER_BACKEND, else
// bin/<platform>/ of the package, else the
// repository build (build/backend/).
function resolveBackendExecutable(context, host) {
  return host.findBackendExecutable({
    roots: [context.extensionPath, path.join(context.extensionPath, "..")],
  });
}

function requestColumn(message, writeRequest) {
  writeRequest({ type: message.type, dataset_id: message.datasetId,
    column: message.column, value: message.value ?? "" });
}

class MSEntityDocument {
  constructor(uri, fileType = null, loadOptions = null) {
    this.uri = uri;
    this.fileType = fileType;
    this.loadOptions = loadOptions;
  }
  dispose() {}
}

class MSEntityViewerProvider {
  constructor(context) {
    this.context = context;
    this.spectrumPanels = new Map();
    this.forcedFileTypes = new Map();
    this.forcedLoadOptions = new Map();
  }

  async openCustomDocument(uri) {
    const key = uri.toString();
    const fileType = this.forcedFileTypes.get(key) || null;
    const loadOptions = this.forcedLoadOptions.get(key) || null;
    this.forcedFileTypes.delete(key);
    this.forcedLoadOptions.delete(key);
    return new MSEntityDocument(uri, fileType, loadOptions);
  }

  async resolveCustomEditor(document, webviewPanel) {
    const isSimilarity = path.extname(document.uri.fsPath).toLowerCase() === ".mssim";
    const languageId = isSimilarity ? "msentity-similarity" : "msentity-dataset";
    const icon = this.context.extension.packageJSON.contributes.languages.find(({ id }) => id === languageId)?.icon;
    if (icon) {
      webviewPanel.iconPath = {
        light: vscode.Uri.joinPath(this.context.extensionUri, icon.light),
        dark: vscode.Uri.joinPath(this.context.extensionUri, icon.dark),
      };
    }
    const webview = webviewPanel.webview;
    const uiDir = resourceDir(this.context, "ui");
    webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.file(uiDir)] };

    const pageSize = configuredPageSize();
    const loadOptions = document.loadOptions || configuredLoadOptions();
    // Only explicit per-file choices are pinned. Entries without an override
    // receive the latest workspace settings on every Reload.
    const datasetLoadOptions = new Map();
    if (document.loadOptions) datasetLoadOptions.set(document.uri.fsPath, document.loadOptions);
    const host = loadHost(this.context);
    const executable = resolveBackendExecutable(this.context, host);

    outputChannel.appendLine(`[open] ${document.uri.fsPath}`);
    outputChannel.appendLine(`[backend] ${executable || "(not found)"}`);

    const droppedDirectories = new Set();
    let disposed = false;
    // The webview announces "webview-ready" once it listens for messages;
    // until then backend messages are held so that none is lost.
    let webviewReady = false;
    const held = [];
    let backendReady;
    let capabilities;
    let startupStatus;
    const datasets = new Map();
    let activeDatasetId;
    const send = (message) => {
      if (disposed) return;
      if (!backendReady && ["loading-progress", "error"].includes(message.type)) startupStatus = message;
      if (webviewReady) webview.postMessage(message);
      else held.push(message);
    };
    if (!executable) {
      const listener = webview.onDidReceiveMessage((message) => {
        if (message?.type !== "webview-ready") return;
        webview.postMessage({
          type: "error",
          title: "Viewer backend not found",
          message: "msentity-viewer-backend is not part of this installation. Install the extension package for your platform."
        });
      });
      webviewPanel.onDidDispose(() => listener.dispose());
      webview.html = getDatasetWebviewHtml(webview, uiDir, document.uri, isSimilarity);
      return;
    }

    const backend = new host.BackendProcess({
      executable, mode: isSimilarity ? "similarity" : "dataset", file: document.uri.fsPath,
      pageSize: isSimilarity ? undefined : pageSize, fileType: document.fileType || undefined,
      loadOptions: isSimilarity ? {} : loadOptions,
    });
    // Dataset viewers go through a session (SMARTS filters, structures);
    // similarity viewers talk to the backend directly.
    // Datasets of the last similarity-options, which similarity-submit chooses from.
    let similarityDatasets = [];
    const onBackendMessage = (message) => {
      if (message.type === "backend-ready") {
        backendReady = message;
        if (message.dataset) {
          datasets.set(message.dataset.id, message.dataset);
          activeDatasetId = message.dataset.id;
        }
      } else if (message.type === "capabilities") {
        capabilities = message;
      } else if (message.type === "dataset-added" && message.dataset) {
        datasets.set(message.dataset.id, message.dataset);
        activeDatasetId = message.dataset.id;
      } else if (message.type === "dataset-removed") {
        datasets.delete(message.dataset_id);
        if (activeDatasetId === message.dataset_id) activeDatasetId = datasets.keys().next().value;
      } else if (message.type === "dataset-page" && datasets.has(message.value?.dataset_id)) {
        activeDatasetId = message.value.dataset_id;
      }
      if (message.type === "column-value-counts") {
        if (disposed) return;
        if (message.error) vscode.window.showErrorMessage(`Could not count column values: ${message.error}`);
        else this.showValueCounts(document.uri, message);
        return;
      }
      if (message.type === "similarity-options") {
        // The Calculate similarity form (ui/viewer.js) starts from the configured defaults.
        similarityDatasets = Array.isArray(message.datasets) ? message.datasets : [];
        try {
          message = { ...message, defaults: configuredSimilaritySettings(host), tolerance: configuredMzTolerance(host),
            max_threads: maximumSimilarityThreads() };
        } catch (error) {
          message = { type: "similarity-error", message: error.message || String(error) };
        }
      } else if (message.type === "similarity-complete") {
        vscode.commands.executeCommand("vscode.openWith", vscode.Uri.file(message.path), SIMILARITY_VIEW_TYPE)
          .catch((error) => vscode.window.showErrorMessage(String(error)));
      } else if (message.type === "similarity-match") {
        this.showSpectrum(document.uri, message.query, message.reference, message.method);
      }
      if (["peak-columns-updated", "peak-record"].includes(message.type)) {
        this.spectrumPanels.get(document.uri.toString())?.panel.webview.postMessage(message);
      }
      send(message);
    };
    const session = isSimilarity
      ? null
      : new host.DatasetSession(backend, this.chemistry(host), onBackendMessage);
    if (isSimilarity) backend.on("message", onBackendMessage);
    backend.on("log", (line, stream) => outputChannel.appendLine(`[backend ${stream}] ${line}`));
    backend.on("error", (error) => {
      outputChannel.appendLine(`[spawn error] ${String(error)}`);
      send({
        type: "error",
        title: "Could not start the viewer backend",
        message: `${error.message}\n\nCheck the viewer logs or reinstall the extension.`
      });
    });
    backend.on("exit", (code, signal) => {
      outputChannel.appendLine(`[backend exit] code=${code} signal=${signal}`);
      if (!disposed && code !== 0 && code !== null) {
        send({
          type: "error",
          title: "msentity backend stopped",
          message: `The viewer backend exited with code ${code}. Open “MS Entity: Show Spectrum Viewer Logs” for details.`
        });
      }
    });
    backend.start();

    const writeRequest = (request) => {
      if (session) session.request(request);
      else backend.send(request);
    };

    const messageDisposable = webview.onDidReceiveMessage(async (message) => {
      switch (message?.type) {
        case "webview-ready": {
          const reconnecting = webviewReady;
          webviewReady = true;
          if (isSimilarity) webview.postMessage({ type: "similarity-viewer-config",
            scoreColumnOrder: vscode.workspace.getConfiguration("msentitySpectrumViewer.similarity", document.uri).get("scoreColumnOrder")
          });
          else webview.postMessage({ type: "viewer-config", options: { behavior: {
            copyLockedCells: vscode.workspace.getConfiguration("msentitySpectrumViewer").get("copyLockedCells", true) !== false,
            lockedCellCopyGesture: vscode.workspace.getConfiguration("msentitySpectrumViewer").get("lockedCellCopyGesture", "rightClick"),
            showCopyNotifications: vscode.workspace.getConfiguration("msentitySpectrumViewer").get("showCopyNotifications", true) !== false,
            precursorColumn: vscode.workspace.getConfiguration("msentitySpectrumViewer.spectrumComparison").get("precursorColumn", "")
          } } });
          if (!reconnecting) {
            for (const pending of held.splice(0)) webview.postMessage(pending);
          } else if (backendReady) {
            // Moving a tab can recreate its webview while the backend stays alive.
            if (capabilities) webview.postMessage(capabilities);
            webview.postMessage(isSimilarity ? backendReady : {
              ...backendReady, datasets: [...datasets.values()], active_dataset_id: activeDatasetId
            });
          } else if (startupStatus) {
            webview.postMessage(startupStatus);
          }
          break;
        }
        case "ready":
          writeRequest({ type: "page", page: 0, dataset_id: message.datasetId,
            ...configuredStructureOptions() });
          break;
        case "coverage-request":
          // Similarity result: peak intensity coverage plot data (answer similarity-coverage).
          writeRequest({ type: "coverage", filters: message.filters, side: message.side, score: message.score,
            x_bins: message.x_bins, y_bins: message.y_bins, x_range: message.x_range,
            y_range: message.y_range, max_points: message.max_points, request_id: message.request_id });
          break;
        case "page-request":
          writeRequest({
            type: "page", page: Number(message.page) || 0, dataset_id: message.datasetId,
            filters: message.filters, sort: message.sort, columns: message.columns, bins: message.bins,
            score: message.score, page_size: isSimilarity ? message.page_size : undefined,
            ...configuredStructureOptions()
          });
          break;
        case "column-value-counts":
          if (!isSimilarity && typeof message.column === "string") {
            writeRequest({ type: message.type, dataset_id: message.datasetId,
              column: message.column, filters: message.filters });
          }
          break;
        case "render-structure":
          writeRequest({ type: "render-structure", smiles: message.smiles,
            ...configuredStructurePreviewSize() });
          break;
        case "calculate-structure-counts":
          writeRequest({ type: "calculate-structure-counts", dataset_id: message.datasetId,
            filters: message.filters, ...configuredStructureOptions() });
          break;
        case "add-column":
          await requestColumn(message, writeRequest);
          break;
        case "update-metadata":
          writeRequest({ type: "update-metadata", dataset_id: message.datasetId,
            description: message.description, attributes: message.attributes, tags: message.tags });
          break;
        case "edit-cell": {
          const result = await vscode.window.showInputBox({
            title: `Edit ${message.column}`,
            value: String(message.value ?? ""),
            prompt: "Edit spectrum metadata. Export to save the change.",
            ignoreFocusOut: true
          });
          if (result !== undefined && !disposed) writeRequest({
            type: "update-cell", dataset_id: message.datasetId,
            row_id: message.rowId, column: message.column, value: result
          });
          break;
        }
        case "remove-dataset": {
          const choice = await vscode.window.showWarningMessage(
            "Remove this dataset from the viewer? Changes that have not been exported will be discarded. The file remains on disk.",
            { modal: true }, "Remove dataset"
          );
          if (choice === "Remove dataset" && !disposed) {
            writeRequest({ type: "remove-dataset", dataset_id: message.datasetId });
            this.spectrumPanels.get(document.uri.toString())?.panel.dispose();
          }
          break;
        }
        case "edit-error-notification":
          vscode.window.showErrorMessage(String(message.message));
          break;
        case "copy-notification":
          vscode.window.showInformationMessage(String(message.message || "Copied to clipboard."));
          break;
        case "clipboard-error":
          vscode.window.showErrorMessage(String(message.message || "Could not copy to clipboard."));
          break;
        case "open-settings":
          vscode.commands.executeCommand(
            "workbench.action.openSettings",
            `@ext:${this.context.extension.packageJSON.publisher}.${this.context.extension.packageJSON.name}${isSimilarity ? " similarity" : ""}`
          );
          break;
        case "change-load-options": {
          if (isSimilarity) break;
          const next = await chooseLoadOptions(
            datasetLoadOptions.get(message.datasetId) || configuredLoadOptions());
          if (!next || disposed) break;
          datasetLoadOptions.set(message.datasetId, next);
          writeRequest({ type: "reload", dataset_id: message.datasetId,
            filters: message.filters, sort: message.sort, bins: message.bins,
            page_size: configuredPageSize(), load_options: next, ...configuredStructureOptions() });
          break;
        }
        case "chemistry-error-notification":
        case "filter-error-notification":
        case "structure-counts-error-notification":
          vscode.window.showErrorMessage(String(message.message));
          break;
        case "assign-spec-id": {
          try {
            const prefix = await vscode.window.showInputBox({
              title: "Assign SpecID",
              prompt: "Prefix for sequential IDs (e.g. SP → SP01…SP12 for 12 spectra). Applies to all spectra in the selected dataset, in original order. Export to save; Reload discards changes.",
              placeHolder: "Optional prefix",
              value: "",
              ignoreFocusOut: true
            });
            if (prefix === undefined || disposed) {
              send({ type: "spec-id-cancelled" });
              break;
            }
            let overwrite = false;
            if (message.hasSpecId) {
              const choice = await vscode.window.showWarningMessage(
                "Replace all existing SpecID values in the selected dataset?",
                { modal: true }, "Replace SpecID"
              );
              if (choice !== "Replace SpecID" || disposed) {
                send({ type: "spec-id-cancelled" });
                break;
              }
              overwrite = true;
            }
            if (!backend.running) {
              throw new Error("The viewer backend is not running. Reopen the viewer and try again.");
            }
            writeRequest({ type: "assign-spec-id", dataset_id: message.datasetId, prefix, overwrite });
          } catch (error) {
            send({ type: "spec-id-error", message: error.message || String(error) });
          }
          break;
        }
        case "spec-id-notification":
          vscode.window.showInformationMessage(`Assigned SpecID to ${Number(message.totalRows) || 0} spectra. Use Export… to save the changes.`);
          break;
        case "spec-id-error-notification":
          vscode.window.showErrorMessage(String(message.message || "Could not assign SpecID."));
          break;
        case "reload":
          writeRequest({ type: "reload", dataset_id: message.datasetId, filters: message.filters,
            sort: message.sort, bins: message.bins, score: message.score,
            page_size: isSimilarity ? message.page_size : configuredPageSize(),
            load_options: datasetLoadOptions.get(message.datasetId) || configuredLoadOptions(),
            ...configuredStructureOptions() });
          break;
        case "calculate-similarity":
          writeRequest({ type: "similarity-options", dataset_id: message.datasetId });
          break;
        case "choose-similarity-reference": {
          const files = await vscode.window.showOpenDialog({
            title: "Choose reference dataset",
            canSelectMany: false,
            filters: { "Mass spectrum datasets": Object.keys(DATASET_FORMATS) }
          });
          if (!disposed) send({ type: "similarity-reference", path: files?.[0]?.fsPath || null });
          break;
        }
        case "similarity-submit":
          try {
            await this.startSimilarity(message, similarityDatasets, document.uri, writeRequest, send,
              () => disposed, configuredSimilaritySettings(host), host);
          } catch (error) {
            send({ type: "similarity-form-error", message: error.message || String(error) });
          }
          break;
        case "similarity-error-notification":
          vscode.window.showErrorMessage(String(message.message || "Could not calculate similarity."));
          break;
        case "export-similarity": {
          try {
            const format = message.format;
            if (!["tsv", "csv", "mssim", "parquet"].includes(format)) {
              throw new Error("Choose TSV, CSV, MSSIM, or Parquet.");
            }
            const name = path.basename(document.uri.fsPath, ".mssim");
            const target = await vscode.window.showSaveDialog({
              defaultUri: vscode.Uri.joinPath(document.uri, "..", `${name}-filtered.${format}`),
              filters: { "Similarity results": [format] }
            });
            if (!target || disposed) { send({ type: "export-cancelled" }); break; }
            if (path.extname(target.fsPath).toLowerCase() !== `.${format}`) {
              throw new Error(`Use the .${format} extension for this export.`);
            }
            const fields = ["tsv", "csv"].includes(format) ? { columns: message.columns, peak_sides: message.peak_sides } : {};
            writeRequest({ type: "export", path: target.fsPath, filters: message.filters, sort: message.sort, ...fields });
          } catch (error) { send({ type: "error", message: error.message || String(error) }); }
          break;
        }
        case "set-similarity-annotations":
          if (isSimilarity) writeRequest({ type: "set-annotations", description: message.description,
            tags: message.tags, attributes: message.attributes });
          break;
        case "open-similarity-match":
          writeRequest({ type: "match", row: Number(message.resultIndex), score: message.score });
          break;
        case "drop-datasets": {
          try {
            const supported = name => Object.hasOwn(DATASET_FORMATS, path.extname(name).slice(1).toLowerCase());
            for (const droppedPath of message.paths || []) {
              if (typeof droppedPath !== "string" || !path.isAbsolute(droppedPath) || !supported(droppedPath)) throw new Error("Unsupported dropped dataset path.");
              writeRequest({ type: "add-dataset", path: droppedPath });
            }
            for (const value of message.uris || []) {
              const uri = vscode.Uri.parse(value);
              if (!["file", "vscode-remote"].includes(uri.scheme) || !supported(uri.path)) throw new Error("Unsupported dropped dataset URI.");
              writeRequest({ type: "add-dataset", path: uri.fsPath });
            }
            for (const file of message.files || []) {
              if (!file || typeof file.name !== "string" || path.basename(file.name) !== file.name || file.name.includes("\\") || !supported(file.name) || typeof file.data !== "string") throw new Error("Unsupported dropped dataset file.");
              const directory = await fs.promises.mkdtemp(path.join(require("os").tmpdir(), "msentity-drop-"));
              droppedDirectories.add(directory);
              if (disposed) { await fs.promises.rm(directory, { recursive: true, force: true }); break; }
              const target = path.join(directory, file.name);
              await fs.promises.writeFile(target, Buffer.from(file.data, "base64"));
              if (!disposed) writeRequest({ type: "add-dataset", path: target });
            }
          } catch (error) {
            vscode.window.showErrorMessage(`Could not add dropped dataset: ${error.message || String(error)}`);
          }
          break;
        }
        case "add-dataset": {
          const selected = await vscode.window.showOpenDialog({
            title: "Add dataset to this viewer",
            canSelectMany: false,
            filters: { "Mass spectrum datasets": Object.keys(DATASET_FORMATS) }
          });
          if (selected?.[0]) writeRequest({ type: "add-dataset", path: selected[0].fsPath });
          break;
        }
        case "merge-datasets":
          writeRequest({ type: "merge-datasets", dataset_ids: message.datasetIds, name: message.name });
          break;
        case "choose-merge-datasets": {
          const choices = await vscode.window.showQuickPick((message.datasets || []).map(dataset => ({
            label: String(dataset.name), description: String(dataset.id), dataset
          })), { title: "Merge datasets", placeHolder: "Select two or more registered datasets", canPickMany: true, ignoreFocusOut: true });
          if (!choices || choices.length < 2 || disposed) {
            if (choices) vscode.window.showErrorMessage("Select at least two datasets to merge.");
            break;
          }
          const name = await vscode.window.showInputBox({ title: "Merged dataset name", value: "merged_dataset", ignoreFocusOut: true });
          if (name !== undefined && !disposed) writeRequest({ type: "merge-datasets", dataset_ids: choices.map(item => item.dataset.id), name });
          break;
        }
        case "save-filters": {
          try {
            const target = await vscode.window.showSaveDialog({
              defaultUri: vscode.Uri.joinPath(document.uri, "..", "filters.json"),
              filters: { JSON: ["json"] }
            });
            if (!target) break;
            const outputUri = /\.json$/i.test(target.path) ? target : target.with({ path: target.path + ".json" });
            await vscode.workspace.fs.writeFile(outputUri, Buffer.from(message.text, "utf8"));
            vscode.window.showInformationMessage(`Saved filters to ${path.basename(outputUri.path)}`);
          } catch (error) {
            vscode.window.showErrorMessage(`Could not save filters: ${error.message}`);
          }
          break;
        }
        case "load-filters": {
          try {
            const files = await vscode.window.showOpenDialog({
              canSelectMany: false,
              filters: { JSON: ["json"] }
            });
            if (!files?.length) break;
            const bytes = await vscode.workspace.fs.readFile(files[0]);
            send({ type: "filter-file-loaded", datasetId: message.datasetId, text: Buffer.from(bytes).toString("utf8") });
          } catch (error) {
            vscode.window.showErrorMessage(`Could not load filters: ${error.message}`);
          }
          break;
        }
        case "export-dataset": {
          const format = await vscode.window.showQuickPick(Object.keys(DATASET_FORMATS), {
            title: "Export msentity dataset",
            placeHolder: "Choose the output format"
          });
          if (!format) {
            send({ type: "export-cancelled" });
            break;
          }
          const sourcePath = String(message.datasetPath || document.uri.fsPath);
          const sourceName = path.basename(sourcePath, path.extname(sourcePath));
          const target = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.joinPath(document.uri, "..", `${sourceName}.${format}`),
            filters: { [DATASET_FORMATS[format]]: [format] }
          });
          if (target) {
            const selectedExtension = path.extname(target.fsPath);
            const exportPath = selectedExtension.toLowerCase() === `.${format}`
              ? target.fsPath
              : selectedExtension
                ? `${target.fsPath.slice(0, -selectedExtension.length)}.${format}`
                : `${target.fsPath}.${format}`;
            writeRequest({
              type: "export", path: exportPath, file_type: format, dataset_id: message.datasetId,
              filters: message.filters, sort: message.sort, columns: message.columns
            });
          } else send({ type: "export-cancelled" });
          break;
        }
        case "open-spectrum":
          this.showSpectrum(document.uri, message.payload);
          this.spectrumPanels.get(document.uri.toString()).editRequest = writeRequest;
          break;
        case "save-similarity-image":
          try {
            const savedPath = await this.saveImage(document.uri, message);
            send(savedPath
              ? { type: "image-save-complete", path: savedPath }
              : { type: "image-save-cancelled" });
          } catch (error) {
            outputChannel.appendLine(`[similarity image export] ${error?.stack || String(error)}`);
            send({ type: "image-save-error", message: error?.message || String(error) });
          }
          break;
        case "export-notification":
          vscode.window.showInformationMessage(`Exported ${Number(message.totalRows) || 0} spectra to ${path.basename(String(message.path || "dataset"))}`);
          break;
        case "export-error-notification":
          vscode.window.showErrorMessage(String(message.message || "Could not export dataset."));
          break;
        case "show-logs":
          outputChannel.show(true);
          break;
      }
    });

    webviewPanel.onDidDispose(() => {
      disposed = true;
      messageDisposable.dispose();
      backend.stop();
      for (const directory of droppedDirectories) {
        fs.promises.rm(directory, { recursive: true, force: true }).catch(error => outputChannel?.appendLine(`Dropped dataset cleanup: ${error.message}`));
      }
    });
    webview.html = getDatasetWebviewHtml(webview, uiDir, document.uri, isSimilarity);
  }

  // RDKit (WebAssembly, in a worker thread), shared by all viewers and started
  // on first use. Without the bundled @rdkit/rdkit the features are off.
  chemistry(host) {
    if (!this.chemistryProvider) {
      this.chemistryProvider = new host.RdkitChemistry({ log: (line) => outputChannel.appendLine(`[${line}]`) });
    }
    return this.chemistryProvider;
  }

  // `defaults`: similarity settings (host similaritySettings()) shown as the initial choices.
  // host: the host library (parseMzTolerance / formatMzTolerance check the m/z tolerance input).
  // Starts a calculation chosen in the Calculate similarity form (similarity-submit):
  // validates the choices, asks where to save the result, and sends calculate-similarity.
  // Invalid choices throw; a cancelled save dialog answers similarity-save-cancelled.
  async startSimilarity(form, datasets, documentUri, writeRequest, send, isDisposed, defaults, host) {
    const mode = form?.mode;
    if (!["library_search", "by_key"].includes(mode)) throw new Error("Choose how spectra are paired.");
    const datasetById = (id) => datasets.find((dataset) => dataset.id === id);
    const first = datasetById(form.dataset1);
    if (!first) throw new Error(mode === "library_search" ? "Choose the query dataset." : "Choose the first dataset.");
    const second = datasetById(form.dataset2);
    if (second?.id === first.id) throw new Error("Choose two different datasets.");
    const referencePath = mode === "library_search" && !second && typeof form.reference_path === "string"
      && form.reference_path ? form.reference_path : undefined;
    if (mode === "library_search" && !second && !referencePath) throw new Error("Choose a reference dataset or file.");
    if (mode === "by_key" && !second) throw new Error("Choose the second dataset for metadata-key matching.");

    const chosen = form.parameters || {};
    const settings = host.similaritySettings({
      methods: chosen.methods ?? (chosen.method ? [chosen.method] : undefined),
      precursor_column: chosen.precursor_column ?? defaults.precursor_column,
      threshold: chosen.threshold, mz_tolerance: chosen.mz_tolerance,
      match_precursor_mz: chosen.match_precursor_mz ?? defaults.match_precursor_mz,
      intensity_exponent: chosen.intensity_exponent, include_matched_data: chosen.include_matched_data,
      threads: chosen.threads ?? defaults.threads
    });
    const maximumThreads = maximumSimilarityThreads();
    if (settings.threads > maximumThreads) {
      throw new Error(`Use at most ${maximumThreads} threads; one logical core is kept free.`);
    }
    const parameters = {
      methods: [...settings.methods], precursor_column: settings.precursor_column,
      threads: settings.threads, mz_tolerance: settings.mz_tolerance,
      intensity_exponent: settings.intensity_exponent, include_matched_data: settings.include_matched_data
    };
    if (mode === "library_search") {
      parameters.threshold = settings.threshold;
      parameters.match_precursor_mz = settings.match_precursor_mz;
    } else {
      for (const [index, dataset] of [first, second].entries()) {
        const key = chosen[`key${index + 1}`];
        if (!dataset.columns.includes(key)) throw new Error(`Choose a key column of ${dataset.name}.`);
        parameters[`key${index + 1}`] = key;
      }
    }

    const target = await vscode.window.showSaveDialog({
      title: "Save similarity results",
      defaultUri: vscode.Uri.joinPath(documentUri, "..", "similarity.mssim"),
      filters: { "msentity similarity": ["mssim"] }
    });
    if (isDisposed()) return;
    if (!target) return send({ type: "similarity-save-cancelled" });
    if (path.extname(target.fsPath).toLowerCase() !== ".mssim") throw new Error("Use the .mssim extension.");
    send({ type: "similarity-start" });
    writeRequest({
      type: "calculate-similarity", mode,
      dataset1: first.id, dataset2: second?.id, reference_path: referencePath,
      parameters, path: target.fsPath
    });
  }

  showSpectrum(documentUri, payload, comparisonBottom = null, comparisonMethod = "cosine") {
    if (!payload || typeof payload !== "object") return;
    const key = documentUri.toString();
    let entry = this.spectrumPanels.get(key);

    if (!entry) {
      const panel = vscode.window.createWebviewPanel(
        "msentity.spectrumPlot",
        "Mass Spectrum",
        { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: [vscode.Uri.file(resourceDir(this.context, "ui"))]
        }
      );
      panel.webview.html = getSpectrumWebviewHtml(panel.webview, resourceDir(this.context, "ui"));
      entry = { panel, ready: false, latest: payload, comparisonBottom, comparisonMethod };
      this.spectrumPanels.set(key, entry);

      panel.webview.onDidReceiveMessage(async (message) => {
        if (message?.type === "add-peak-column" && entry.editRequest) {
          await requestColumn(message, entry.editRequest);
        } else if (message?.type === "get-peak-record" && entry.editRequest) {
          entry.editRequest({ type: message.type, dataset_id: message.datasetId, row_id: message.rowId });
        } else if (message?.type === "edit-peak-cell" && entry.editRequest) {
          const value = await vscode.window.showInputBox({
            title: `Edit peak annotation: ${message.column}`,
            value: String(message.value ?? ""), ignoreFocusOut: true,
            prompt: "Export the dataset as MSDS to save peak annotations."
          });
          if (value !== undefined) entry.editRequest({
            type: "update-peak-cell", dataset_id: message.datasetId, row_id: message.rowId,
            peak_index: message.peakIndex, column: message.column, value
          });
        } else if (message?.type === "ready") {
          entry.ready = true;
          panel.webview.postMessage({ type: "comparison-settings", ...configuredComparisonSettings(loadHost(this.context)) });
          if (entry.latest && entry.comparisonBottom) {
            panel.webview.postMessage({
              type: "spectrum-comparison", top: entry.latest,
              bottom: entry.comparisonBottom, method: entry.comparisonMethod
            });
          } else if (entry.latest) {
            panel.webview.postMessage({ type: "spectrum", payload: entry.latest });
          }
        } else if (message?.type === "save-image") {
          this.saveImage(documentUri, message);
        } else if (message?.type === "save-peaks") {
          this.savePeaks(documentUri, message).catch((error) => {
            outputChannel.appendLine(`[peak export] ${error?.stack || String(error)}`);
            vscode.window.showErrorMessage(error?.message || String(error));
          });
        } else if (message?.type === "copy-notification") {
          vscode.window.showInformationMessage(String(message.message || "Copied to clipboard."));
        } else if (message?.type === "clipboard-error") {
          vscode.window.showErrorMessage(String(message.message || "Could not copy to clipboard."));
        } else if (message?.type === "export-error") {
          vscode.window.showErrorMessage(String(message.message || "Could not export spectrum image."));
        }
      });
      panel.onDidDispose(() => this.spectrumPanels.delete(key));

      const config = vscode.workspace.getConfiguration("msentitySpectrumViewer");
      if (config.get("spectrumFloatingWindow", true)) {
        // VS Code 1.85+ supports floating editor windows. createWebviewPanel cannot
        // target one directly, so make the new spectrum editor active and move it.
        setTimeout(async () => {
          try {
            await vscode.commands.executeCommand("workbench.action.moveEditorToNewWindow");
          } catch (error) {
            outputChannel.appendLine(`[floating window] Could not move spectrum editor: ${String(error)}`);
          }
        }, 0);
      }
    } else {
      entry.latest = payload;
      entry.comparisonBottom = comparisonBottom;
      entry.comparisonMethod = comparisonMethod;
      // Reveal in its current location. Omitting a view column is important when
      // the panel lives in a floating VS Code window because specifying a column
      // would move it back into the main window.
      entry.panel.reveal(undefined, true);
    }

    entry.latest = payload;
    entry.comparisonBottom = comparisonBottom;
    entry.comparisonMethod = comparisonMethod;
    entry.panel.title = comparisonBottom
      ? `${payload.title || "Query"} ↔ ${comparisonBottom.title || "Reference"} · Mass Spectrum`
      : `${payload.title || `Spectrum ${(payload.globalIndex ?? 0) + 1}`} · Mass Spectrum`;
    if (entry.ready) {
      entry.panel.webview.postMessage(comparisonBottom
        ? { type: "spectrum-comparison", top: payload, bottom: comparisonBottom, method: comparisonMethod }
        : { type: "spectrum", payload });
    }
  }

  async saveImage(documentUri, message) {
    const filename = String(message?.filename || "spectrum.svg").replace(/[^\w.-]+/g, "_");
    const bytes = Array.isArray(message?.bytes) ? Uint8Array.from(message.bytes) : null;
    if (!bytes?.length) throw new Error("The generated image is empty.");
    const parentUri = vscode.Uri.file(path.dirname(documentUri.fsPath));
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.joinPath(parentUri, filename),
      filters: filename.endsWith(".png") ? { "PNG image": ["png"] } : { "SVG image": ["svg"] }
    });
    if (!target) return null;
    await vscode.workspace.fs.writeFile(target, bytes);
    vscode.window.showInformationMessage(`Saved ${path.basename(target.fsPath)}`);
    return target.fsPath;
  }

  showValueCounts(documentUri, result) {
    const uiDir = resourceDir(this.context, "ui");
    const panel = vscode.window.createWebviewPanel(
      "msentity.valueCounts", `Value counts · ${result.column}`, vscode.ViewColumn.Active,
      { enableScripts: true, localResourceRoots: [vscode.Uri.file(uiDir)] }
    );
    const settings = () => {
      const config = vscode.workspace.getConfiguration("msentitySpectrumViewer", documentUri);
      return { mode: config.get("valueCountsViewMode", "scroll"), pageSize: config.get("valueCountsPageSize", 100) };
    };
    const configListener = vscode.workspace.onDidChangeConfiguration(event => {
      if (["valueCountsViewMode", "valueCountsPageSize"].some(key =>
        event.affectsConfiguration(`msentitySpectrumViewer.${key}`, documentUri))) {
        panel.webview.postMessage({ type: "value-counts-settings", settings: settings() });
      }
    });
    const listener = panel.webview.onDidReceiveMessage(async message => {
      if (message?.type === "webview-ready") {
        await panel.webview.postMessage({ ...result, settings: settings() });
      } else if (message?.type === "open-value-counts-settings") {
        const { publisher, name } = this.context.extension.packageJSON;
        await vscode.commands.executeCommand("workbench.action.openSettings", `@ext:${publisher}.${name} value counts`);
      } else if (message?.type === "save-value-counts") {
        try {
          await this.saveDelimitedTable(documentUri, {
            basename: `${result.dataset_name}-${result.column}-counts`.replace(/\./g, "_"),
            sourcePath: result.dataset_path,
            title: "Save value counts",
            content: format => formatValueCounts(result, format)
          });
        } catch (error) {
          vscode.window.showErrorMessage(`Could not save value counts: ${error.message}`);
        }
      }
    });
    panel.onDidDispose(() => {
      listener.dispose();
      configListener.dispose();
    });
    panel.webview.html = getDatasetWebviewHtml(panel.webview, uiDir, documentUri, false, "value-counts");
  }

  savePeaks(documentUri, message) {
    return this.saveDelimitedTable(documentUri, {
      basename: message?.basename || "spectrum",
      sourcePath: message?.sourcePath,
      title: "Save spectrum peaks",
      content: format => message?.contents?.[format]
    });
  }

  async saveDelimitedTable(documentUri, { basename, sourcePath, title, content }) {
    const formats = {
      tsv: { label: "TSV", description: "Tab-separated values", filter: "Tab-separated values" },
      csv: { label: "CSV", description: "Comma-separated values", filter: "Comma-separated values" }
    };
    const selected = await vscode.window.showQuickPick(
      Object.entries(formats).map(([format, details]) => ({ ...details, format })),
      { title, placeHolder: "Choose the output format" }
    );
    if (!selected) return null;
    const filename = `${String(basename).replace(/[^\w.-]+/g, "_").replace(/\.(?:tsv|csv)$/i, "")}.${selected.format}`;
    const sourceUri = sourcePath ? vscode.Uri.file(sourcePath) : documentUri;
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.joinPath(sourceUri, "..", filename),
      filters: { [selected.filter]: [selected.format] }
    });
    if (!target) return null;
    const chosenExtension = path.extname(target.fsPath);
    const outputPath = chosenExtension.toLowerCase() === `.${selected.format}`
      ? target.fsPath
      : chosenExtension
        ? `${target.fsPath.slice(0, -chosenExtension.length)}.${selected.format}`
        : `${target.fsPath}.${selected.format}`;
    const outputUri = outputPath === target.fsPath ? target : vscode.Uri.file(outputPath);
    const data = content(selected.format);
    if (typeof data !== "string") throw new Error(`${selected.label} data is unavailable.`);
    await vscode.workspace.fs.writeFile(outputUri, Buffer.from(data, "utf8"));
    vscode.window.showInformationMessage(`Saved ${path.basename(outputPath)}`);
    return outputPath;
  }

  dispose() {
    this.chemistryProvider?.stop();
    this.chemistryProvider = null;
    for (const { panel } of this.spectrumPanels.values()) panel.dispose();
    this.spectrumPanels.clear();
  }

  openAs(uri, fileType) {
    const target = uri || vscode.window.activeTextEditor?.document?.uri;
    if (!target) {
      vscode.window.showWarningMessage("Select a dataset file first.");
      return;
    }
    this.forcedFileTypes.set(target.toString(), fileType);
    return vscode.commands.executeCommand("vscode.openWith", target, VIEW_TYPE);
  }
}

function formatValueCounts({ column, rows }, format) {
  const delimiter = format === "csv" ? "," : "\t";
  const encode = value => {
    if (value == null) return "";
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    return text === "" || text.includes(delimiter) || /["\r\n]/.test(text)
      ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = [column, column === "Count" ? "Occurrences" : "Count"].map(encode).join(delimiter);
  return [header, ...rows.map(({ value, count }) => `${encode(value)}${delimiter}${count}`)].join("\r\n") + "\r\n";
}

function getDatasetWebviewHtml(webview, uiDir, documentUri, isSimilarity = false, component) {
  const scriptUri = webview.asWebviewUri(vscode.Uri.file(path.join(uiDir, component ? `${component}.js` : isSimilarity ? "similarity.js" : "viewer.js")));
  const styleUri = webview.asWebviewUri(vscode.Uri.file(path.join(uiDir, isSimilarity ? "similarity.css" : "viewer.css")));
  const nonce = crypto.randomBytes(16).toString("base64");
  const filename = path.basename(documentUri.fsPath).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[c]));
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>${filename} · msentity</title>
</head>
<body>
  <div id="app" data-filename="${filename}"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

function getSpectrumWebviewHtml(webview, uiDir) {
  const scriptUri = webview.asWebviewUri(vscode.Uri.file(path.join(uiDir, "spectrum.js")));
  const styleUri = webview.asWebviewUri(vscode.Uri.file(path.join(uiDir, "spectrum.css")));
  const nonce = crypto.randomBytes(16).toString("base64");
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob: data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <link rel="stylesheet" href="${styleUri}" />
  <title>Mass Spectrum</title>
</head>
<body>
  <div id="spectrum-app" class="spectrum-status">Select a spectrum record.</div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

function activate(context) {
  outputChannel = vscode.window.createOutputChannel("msentity Spectrum Viewer");
  context.subscriptions.push(outputChannel);

  const provider = new MSEntityViewerProvider(context);
  context.subscriptions.push(provider);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: false
    })
  );

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(SIMILARITY_VIEW_TYPE, provider, {
      webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: false
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("msentitySpectrumViewer.openAs", async (uri) => {
      const target = uri || vscode.window.activeTextEditor?.document?.uri;
      if (!target) {
        vscode.window.showWarningMessage("Select a dataset file first.");
        return;
      }
      const fileType = await vscode.window.showQuickPick(Object.keys(DATASET_FORMATS), {
        title: "MS Entity: Open as",
        placeHolder: "Choose the dataset format"
      });
      if (!fileType) return;
      return provider.openAs(target, fileType);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("msentitySpectrumViewer.open", async (uri) => {
      const target = uri || vscode.window.activeTextEditor?.document?.uri;
      if (!target) {
        vscode.window.showWarningMessage("Select a dataset file first, or use “MS Entity: Open as...”.");
        return;
      }
      await vscode.commands.executeCommand("vscode.openWith", target,
        path.extname(target.fsPath).toLowerCase() === ".mssim" ? SIMILARITY_VIEW_TYPE : VIEW_TYPE);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("msentitySpectrumViewer.showLogs", () => outputChannel.show(true))
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
