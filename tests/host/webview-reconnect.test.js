const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("a recreated VS Code webview restores the current dataset registry", async () => {
  const root = path.join(__dirname, "../..");
  const backend = new EventEmitter();
  backend.start = () => {};
  const requests = [];
  const host = {
    findBackendExecutable: () => "backend",
    BackendProcess: class { constructor() { return backend; } },
    RdkitChemistry: class {},
    DatasetSession: class {
      constructor(process, chemistry, onMessage) { process.on("message", onMessage); }
      request(message) { requests.push(message); }
    },
  };

  let provider;
  const vscode = {
    Uri: { file: filename => filename },
    workspace: { getConfiguration: () => ({ get: (_, fallback) => fallback }) },
    window: {
      createOutputChannel: () => ({ appendLine() {} }),
      registerCustomEditorProvider: (type, editor) => {
        if (type === "msentity.spectrumViewer") provider = editor;
      },
    },
    commands: { registerCommand() {} },
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "vscode/extension.js"), "utf8"), {
    module,
    require: name => name === "vscode" ? vscode : name === path.join(root, "host/index.js") ? host : require(name),
  });
  module.exports.activate({
    extensionPath: root,
    asAbsolutePath: name => path.join(root, name),
    extension: { packageJSON: { contributes: { languages: [] } } },
    subscriptions: [],
  });

  let receive;
  const posted = [];
  const panel = {
    onDidDispose() {},
    webview: {
      asWebviewUri: uri => uri,
      onDidReceiveMessage: callback => { receive = callback; },
      postMessage: message => posted.push(message),
    },
  };
  await provider.resolveCustomEditor({ uri: { fsPath: "/original.msds" } }, panel);
  const emit = message => backend.emit("message", message);
  const dataset = id => ({ id, name: id });
  emit({ type: "backend-ready", dataset: dataset("original") });
  await receive({ type: "webview-ready" });
  assert.equal(posted.at(-1).dataset.id, "original");

  emit({ type: "capabilities", chemistry: { structure_render: true } });
  emit({ type: "dataset-added", dataset: dataset("added") });
  emit({ type: "dataset-added", dataset: dataset("merged") });
  emit({ type: "dataset-page", value: { dataset_id: "added" } });
  emit({ type: "dataset-removed", dataset_id: "original" });
  posted.length = 0;

  await receive({ type: "webview-ready" });
  assert.deepEqual(posted.map(message => message.type), ["viewer-config", "capabilities", "backend-ready"]);
  const snapshot = posted.at(-1);
  assert.deepEqual(Array.from(snapshot.datasets, item => item.id), ["added", "merged"]);
  assert.equal(snapshot.active_dataset_id, "added");

  let onMessage;
  const postedByViewer = [];
  const app = { dataset: {}, innerHTML: "" };
  vm.runInNewContext(fs.readFileSync(path.join(root, "ui/viewer.js"), "utf8"), {
    document: { getElementById: id => id === "app" ? app : null, querySelector: () => null, addEventListener() {} },
    window: { addEventListener: (_, callback) => { onMessage = callback; } },
    acquireVsCodeApi: () => ({ postMessage: message => postedByViewer.push(message) }),
  });
  onMessage({ data: snapshot });
  await receive(postedByViewer.at(-1));
  assert.equal(requests.at(-1).type, "page");
  assert.equal(requests.at(-1).dataset_id, "added");

  emit({ type: "dataset-removed", dataset_id: "added" });
  emit({ type: "dataset-removed", dataset_id: "merged" });
  await receive({ type: "webview-ready" });
  onMessage({ data: posted.at(-1) });
  assert.match(app.innerHTML, /No datasets loaded/);
  assert.equal(requests.length, 1);
});
