"use strict";
// Browser test of the precursor m/z column choice; skipped when Playwright is not installed.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
let chromium = null;
try { ({ chromium } = require("playwright")); } catch { chromium = null; }
const skip = chromium ? false : "Playwright is not installed";
const ui = (name) => fs.readFileSync(path.join(__dirname, "../../ui", name), "utf8");

test("the toolbar selects the precursor m/z column of each dataset", { skip }, async () => {
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 700 } });
    await page.setContent('<div id="app"></div>');
    await page.evaluate(() => { window.messages = []; window.acquireVsCodeApi = () => ({ postMessage: (m) => messages.push(m) }); });
    await page.addStyleTag({ content: ui("viewer.css") });
    await page.addScriptTag({ content: ui("viewer.js") });
    const send = (data) => page.evaluate((data) => window.dispatchEvent(new MessageEvent("message", { data })), data);
    const last = (type) => page.evaluate((type) => messages.findLast((m) => m.type === type), type);
    const requests = () => page.evaluate(() => messages.filter((m) => m.type === "page-request").length);
    const select = page.locator("#precursor-column");
    const show = (id, columns) => send({ type: "dataset-page", value: { dataset_id: id, columns, row_ids: [0],
      rows: [Object.fromEntries(columns.map((c) => [c, "1"]))], spectra: [{ mz: [1], intensity: [1] }],
      total_rows: 1, total_pages: 1, attributes: {}, tags: [] } });
    const first = ["Name", "pepmass", "Mine", "Other"];
    const configure = (precursorColumn) => send({ type: "viewer-config", options: { behavior: { precursorColumn } } });

    await send({ type: "backend-ready", dataset: { id: "a", name: "a.msds" } });
    await show("a", first);
    // Detected, then the configured default (any case), ignored when the dataset lacks it.
    assert.equal(await select.inputValue(), "");
    assert.equal(await select.locator("option").first().innerText(), "Auto (pepmass)");
    await configure("mine");
    assert.equal(await select.inputValue(), "Mine");
    await configure("Absent");
    assert.equal(await select.inputValue(), "");
    await configure("Mine");

    // Without a neutral loss filter a choice needs no new page.
    await select.selectOption("Other");
    assert.equal(await requests(), 0);
    await page.locator("[data-spectrum-index]").first().click();
    assert.equal((await last("open-spectrum")).payload.precursorColumn, "Other");

    await page.locator("#filter-button").click();
    await page.locator("[data-add-group]").first().click();
    await page.locator('[data-group-id]:not([data-group-id="0"]) [data-add-peak-filter]').click();
    await page.locator('input[value="neutral_loss"]').check();
    await page.locator("#apply-filters").click();
    const sent = async () => (await last("page-request")).filters.children[0].children[0].precursor_column;
    assert.equal(await sent(), "Other");
    await show("a", first);
    // With one, the choice is applied at once; "" overrides the default.
    await select.selectOption("");
    assert.equal(await requests(), 2);
    assert.equal(await sent(), "");
    await show("a", first);
    await page.locator('[data-sort-column="Other"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Use as precursor m/z" }).click();
    assert.equal(await sent(), "Other");
    await show("a", first);
    assert.equal(await select.inputValue(), "Other");
    // Saved filters stay independent of the column.
    await page.locator("#filter-button").click();
    await page.locator("#save-filters").click();
    assert.doesNotMatch((await last("save-filters")).text, /precursor_column/);
    // Calculate similarity starts from the choice.
    await send({ type: "similarity-options", active_dataset_id: "a", defaults: { precursor_column: "Mine" },
      datasets: [{ id: "a", name: "a", columns: first, total_rows: 1 }] });
    assert.equal(await page.locator("#similarity-precursor").inputValue(), "Other");
    await page.locator("#close-similarity-form").click();

    // Every dataset has its own choice.
    await send({ type: "dataset-added", dataset: { id: "b", name: "b.msds" } });
    await show("b", ["Name", "Mine", "Other"]);
    assert.equal(await select.inputValue(), "Mine");
    assert.equal(await select.locator("option").first().innerText(), "Auto (none found)");
    await page.locator("#dataset-select").click();
    await page.locator('[data-dataset-id="a"].dataset-option').click();
    await show("a", first);
    assert.equal(await select.inputValue(), "Other");

    await send({ type: "viewer-config", options: { controls: { precursorColumn: false } } });
    assert.equal(await select.count(), 0);
  } finally {
    await browser.close();
  }
});
