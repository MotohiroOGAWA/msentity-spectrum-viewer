const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

test("chemistry capabilities control Structure and SMARTS UI", () => {
  const elements = new Map();
  const posted = [];
  let onMessage;
  const app = { dataset: { filename: "sample.msp" }, innerHTML: "" };
  const structureButton = { dataset: { structureIndex: "0" }, handlers: {}, addEventListener(name, handler) { this.handlers[name] = handler; } };
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, value: "", setAttribute() {}, focus() {}, handlers: {},
      addEventListener(name, handler) { this.handlers[name] = handler; }
    });
    return elements.get(id);
  };
  const document = {
    getElementById: id => id === "app" ? app : element(id),
    querySelector: () => null,
    querySelectorAll: selector => selector === "[data-structure-index]" ? [structureButton] : [],
    addEventListener() {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../ui/viewer.js"), "utf8"), {
    Blob, URL, document,
    window: { addEventListener: (_, handler) => { onMessage = handler; } },
    acquireVsCodeApi: () => ({ postMessage: message => posted.push(message) })
  });
  const send = data => onMessage({ data });
  const datasetPage = () => send({ type: "dataset-page", value: {
    dataset_id: "dataset", columns: ["Name", "SMILES"], all_columns: ["Name", "SMILES"],
    rows: [{ Name: "aspirin", SMILES: "CC(=O)Oc1ccccc1C(=O)O" }], row_ids: [0],
    structure_smiles_column: "SMILES", total_rows: 1, total_pages: 1, attributes: {}, tags: []
  } });

  send({ type: "backend-ready", dataset: { id: "dataset", name: "sample.msp" } });
  send({ type: "capabilities", chemistry: { backend: null, smarts_filter: false, structure_render: false } });
  datasetPage();
  assert.doesNotMatch(app.innerHTML, /Structure<\/th>/);
  assert.doesNotMatch(app.innerHTML, /structure-column/);
  assert.doesNotMatch(app.innerHTML, /class="structure-button"/);
  assert.doesNotMatch(app.innerHTML, /SMARTS substructure|SMARTS does not match/);

  send({ type: "capabilities", chemistry: { backend: "rdkit", smarts_filter: true, structure_render: true } });
  assert.ok(app.innerHTML.indexOf("Spectrum</th>") < app.innerHTML.indexOf("Structure</th>"));
  const header = app.innerHTML.slice(app.innerHTML.indexOf("<thead>"));
  assert.ok(header.indexOf("Structure</th>") < header.indexOf(">Name<"));
  assert.match(app.innerHTML, /class="structure-button"[^>]*>[\s\S]*?<svg viewBox="0 0 28 24"/);
  assert.match(app.innerHTML, /M14 3 21\.8 7\.5v9L14 21l-7\.8-4\.5v-9Z/);
  const nodes = app.innerHTML.match(/class="structure-nodes">([\s\S]*?)<\/g>/)[1];
  assert.equal((nodes.match(/<circle /g) || []).length, 6);
  assert.ok(app.innerHTML.indexOf('class="structure-edges"') < app.innerHTML.indexOf('class="structure-nodes"'));
  structureButton.handlers.click();
  assert.equal(posted.at(-1).type, "render-structure");
  assert.equal(posted.at(-1).smiles, "CC(=O)Oc1ccccc1C(=O)O");

  element("filter-button").handlers.click({ stopPropagation() {} });
  element("add-filter").handlers.click();
  assert.match(app.innerHTML, /value="smarts"[^>]*>SMARTS substructure/);
  assert.match(app.innerHTML, /value="smarts_not_match"[^>]*>SMARTS does not match/);
  element("export-button").handlers.click();
  assert.deepEqual(Array.from(posted.at(-1).columns), ["Name", "SMILES"]);
  assert.equal(posted.at(-1).columns.includes("Structure"), false);
  element("settings-button").handlers.click();
  assert.equal(posted.at(-1).type, "open-settings");
});

test("structure preview supports zoom and pan", () => {
  const elements = new Map();
  let onMessage, onKeydown;
  const app = { dataset: { filename: "sample.msp" }, innerHTML: "" };
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, value: "", style: {}, textContent: "", classList: { add() {}, remove() {} },
      setAttribute() {}, setPointerCapture() {}, focus() {}, handlers: {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
      addEventListener(name, handler) { this.handlers[name] = handler; }
    });
    return elements.get(id);
  };
  const document = {
    getElementById: id => id === "app" ? app : element(id),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (name, handler) => { if (name === "keydown") onKeydown = handler; }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../ui/viewer.js"), "utf8"), {
    Blob, URL, document,
    window: { addEventListener: (_, handler) => { onMessage = handler; } },
    acquireVsCodeApi: () => ({ postMessage() {} })
  });
  const send = data => onMessage({ data });
  send({ type: "backend-ready", dataset: { id: "dataset", name: "sample.msp" } });
  send({ type: "capabilities", chemistry: { backend: "rdkit", smarts_filter: true, structure_render: true } });
  send({ type: "dataset-page", value: {
    dataset_id: "dataset", columns: ["SMILES"], all_columns: ["SMILES"], rows: [{ SMILES: "CCO" }], row_ids: [0],
    structure_smiles_column: "SMILES", total_rows: 1, total_pages: 1, attributes: {}, tags: []
  } });
  send({ type: "structure-rendered", smiles: "CCO", svg: "<svg xmlns='http://www.w3.org/2000/svg'/>" });
  assert.match(app.innerHTML, /id="structure-zoom-in"/);
  assert.match(app.innerHTML, /id="copy-structure-png"[^>]*aria-label="Copy structure as PNG"/);
  assert.match(app.innerHTML, /id="copy-structure-svg"[^>]*aria-label="Copy structure as SVG"/);
  assert.match(app.innerHTML, /transform: translate\(0px, 0px\) scale\(1\)/);

  const canvas = element("structure-canvas"), image = element("structure-image");
  element("structure-zoom-in").handlers.click();
  assert.equal(image.style.transform, "translate(0px, 0px) scale(1.25)");
  assert.equal(element("structure-zoom-level").textContent, "125%");

  // Wheel zoom keeps the point under the cursor fixed.
  canvas.handlers.wheel({ preventDefault() {}, deltaY: -100, deltaMode: 0, clientX: 300, clientY: 150 });
  const [, x, y, scale] = image.style.transform.match(/translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([\d.e]+)\)/).map(Number);
  assert.ok(scale > 1.25);
  assert.ok(Math.abs(x - (100 - (scale / 1.25) * 100)) < 1e-9);
  assert.equal(y, 0);

  canvas.handlers.pointerdown({ button: 0, pointerId: 1, clientX: 10, clientY: 10, preventDefault() {} });
  canvas.handlers.pointermove({ pointerId: 1, clientX: 40, clientY: 30 });
  canvas.handlers.pointerup({ pointerId: 1 });
  assert.match(image.style.transform, new RegExp(`translate\\(${x + 30}px, 20px\\)`));

  onKeydown({ key: "0", preventDefault() {} });
  assert.equal(image.style.transform, "translate(0px, 0px) scale(1)");
  onKeydown({ key: "-", preventDefault() {} });
  assert.equal(image.style.transform, "translate(0px, 0px) scale(0.8)");
  canvas.handlers.dblclick();
  assert.equal(image.style.transform, "translate(0px, 0px) scale(1)");
});

test("structure preview copies the SMILES with an icon button", async () => {
  const elements = new Map();
  const posted = [], copied = [];
  let onMessage;
  const app = { dataset: { filename: "sample.msp" }, innerHTML: "" };
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: true, value: "", style: {}, innerHTML: "", title: "", classList: { add() {}, remove() {} },
      setAttribute() {}, focus() {}, handlers: {},
      addEventListener(name, handler) { this.handlers[name] = handler; }
    });
    return elements.get(id);
  };
  const document = {
    getElementById: id => id === "app" ? app : element(id),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../ui/viewer.js"), "utf8"), {
    Blob, URL, document, setTimeout, clearTimeout,
    navigator: { clipboard: { writeText: async text => { copied.push(text); } } },
    window: { addEventListener: (_, handler) => { onMessage = handler; } },
    acquireVsCodeApi: () => ({ postMessage: message => posted.push(message) })
  });
  const send = data => onMessage({ data });
  send({ type: "backend-ready", dataset: { id: "dataset", name: "sample.msp" } });
  send({ type: "capabilities", chemistry: { backend: "rdkit", smarts_filter: true, structure_render: true } });
  send({ type: "dataset-page", value: {
    dataset_id: "dataset", columns: ["SMILES"], all_columns: ["SMILES"], rows: [{ SMILES: "CCO" }], row_ids: [0],
    structure_smiles_column: "SMILES", total_rows: 1, total_pages: 1, attributes: {}, tags: []
  } });
  send({ type: "structure-rendered", smiles: "CCO", svg: "<svg xmlns='http://www.w3.org/2000/svg'/>" });
  const markup = app.innerHTML.match(/<button id="copy-structure-smiles"[\s\S]*?<\/button>/)[0];
  assert.match(markup, /aria-label="Copy SMILES"/);
  assert.match(markup, /<svg class="toolbar-icon icon-copy"/);
  assert.doesNotMatch(markup.replace(/<[^>]*>/g, ""), /\S/, "icon only, no visible text");

  await element("copy-structure-smiles").handlers.click();
  assert.deepEqual(copied, ["CCO"]);
  assert.match(element("copy-structure-smiles").innerHTML, /icon-check/);
  assert.equal(posted.at(-1).type, "copy-notification");
});

test("structure images are copied with a transparent background", () => {
  const source = fs.readFileSync(path.join(__dirname, "../../ui/viewer.js"), "utf8");
  const helpers = new Function(`${source.slice(source.indexOf("  function transparentStructureSvg"), source.indexOf("  function structurePng"))}
    return { transparentStructureSvg, structureSvgSize };`)();
  const rdkitSvg = `<?xml version='1.0' encoding='iso-8859-1'?>
<svg version='1.1' baseProfile='full' xmlns='http://www.w3.org/2000/svg' xml:space='preserve'
width='560px' height='400px' viewBox='0 0 560 400'>
<!-- END OF HEADER -->
<rect style='opacity:1.0;fill:#FFFFFF;stroke:none' width='560.0' height='400.0' x='0.0' y='0.0'> </rect>
<path class='bond-0 atom-0 atom-1' d='M 300.5,328.0 L 448.3,328.0' style='fill:none;stroke:#000000' />
</svg>`;
  const svg = helpers.transparentStructureSvg(rdkitSvg);
  assert.doesNotMatch(svg, /<rect/);
  assert.doesNotMatch(svg, /<\?xml/);
  assert.match(svg, /^<svg /);
  assert.match(svg, /class='bond-0 atom-0 atom-1'/);
  assert.deepEqual({ ...helpers.structureSvgSize(svg) }, { width: 560, height: 400 });
});
