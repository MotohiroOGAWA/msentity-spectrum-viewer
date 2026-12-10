"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

let chromium;
try { ({ chromium } = require("playwright")); } catch { /* optional in npm test */ }

const ROOT = path.resolve(__dirname, "../..");
const skip = !chromium;

async function openViewer(options = {}) {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 900, height: 650 } });
  await page.setContent('<!doctype html><html><body><div id="app" data-filename="test.msds"></div></body></html>');
  await page.addStyleTag({ path: path.join(ROOT, "ui/viewer.css") });
  await page.addInitScript(() => {});
  await page.evaluate(viewerOptions => {
    window.msentityViewerOptions = viewerOptions;
    if (viewerOptions.blockInlineStyles) {
      const csp = document.createElement("meta");
      csp.httpEquiv = "Content-Security-Policy";
      csp.content = "style-src-attr 'none'";
      document.head.append(csp);
    }
    window.__trace = { messages: [], scrollTo: [], raf: 0, mutations: 0, appReplacements: 0, copied: [] };
    const innerHTML = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
    Object.defineProperty(Element.prototype, "innerHTML", { configurable: true,
      get: innerHTML.get,
      set(value) { if (this.id === "app") window.__trace.appReplacements++; innerHTML.set.call(this, value); }
    });
    const originalScrollTo = window.scrollTo.bind(window);
    window.scrollTo = (...args) => { window.__trace.scrollTo.push(args); originalScrollTo(...args); };
    const originalRaf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = callback => { window.__trace.raf++; return originalRaf(callback); };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async text => { window.__trace.copied.push(text); }
    }});
    const columns = Array.from({ length: 14 }, (_, i) => `Column_${String(i).padStart(2, "0")}`);
    const row = Object.fromEntries(columns.map((column, i) => [column, `${column}_value_${"x".repeat(22 + i)}`]));
    const value = { dataset_id: "dataset", page: 0, page_size: 20, total_rows: 1, total_pages: 1,
      row_offset: 0, all_columns: columns, columns, rows: [row], row_ids: [0], spectra: [{ mz: [], intensity: [] }] };
    window.msentityViewerHost = {
      postMessage(message) {
        window.__trace.messages.push(message);
        if (message.type === "webview-ready") setTimeout(() => window.postMessage({ type: "backend-ready", dataset: { id: "dataset", name: "dataset" } }, "*"));
        if (message.type === "ready" || message.type === "page-request") {
          const reply = () => window.postMessage({ type: "dataset-page", value }, "*");
          if (message.type === "page-request" && viewerOptions.holdPageReply) window.replyToPageRequest = reply;
          else setTimeout(reply);
        }
        if (message.type === "edit-cell") setTimeout(() => window.postMessage({ type: "metadata-updated",
          dataset_id: message.datasetId, row_id: message.rowId, column: message.column, value: `${message.value}_edited` }, "*"));
      }
    };
    new MutationObserver(records => { window.__trace.mutations += records.length; })
      .observe(document.getElementById("app"), { childList: true, subtree: true });
  }, options);
  await page.addScriptTag({ path: path.join(ROOT, "ui/viewer.js") });
  await page.waitForSelector('[data-edit-column="Column_13"]');
  await page.waitForTimeout(50);
  return { browser, page };
}

async function snapshot(page, targetSelector) {
  return page.evaluate(selector => {
    const wrap = document.querySelector(".table-wrap"), table = document.querySelector(".dataset-table");
    const tbody = table.tBodies[0], target = document.querySelector(selector);
    window.__tableRef ??= table; window.__tbodyRef ??= tbody;
    const rect = element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
    return {
      sameTable: window.__tableRef === table, sameTbody: window.__tbodyRef === tbody,
      scrollLeft: wrap.scrollLeft, windowX: window.scrollX, windowY: window.scrollY,
      tableRect: rect(table), cellRect: rect(target),
      widths: [...table.querySelectorAll("thead th")].map(th => th.getBoundingClientRect().width),
      active: document.activeElement?.outerHTML?.slice(0, 120), trace: JSON.parse(JSON.stringify(window.__trace)),
    };
  }, targetSelector);
}

function assertStable(before, after) {
  assert.equal(after.sameTable, true); assert.equal(after.sameTbody, true);
  assert.equal(after.scrollLeft, before.scrollLeft);
  assert.equal(after.windowX, before.windowX); assert.equal(after.windowY, before.windowY);
  assert.deepEqual(after.tableRect, before.tableRect);
  assert.deepEqual(after.cellRect, before.cellRect);
  assert.deepEqual(after.widths, before.widths);
  assert.equal(after.trace.appReplacements, before.trace.appReplacements);
}

test("locked cell left-click preserves the table without copying by default", { skip }, async () => {
  const { browser, page } = await openViewer();
  try {
    const selector = '[data-edit-column="Column_13"]';
    await page.evaluate(() => { const wrap = document.querySelector(".table-wrap"); wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth - 80; });
    const before = await snapshot(page, selector);
    const box = await page.locator(selector).boundingBox();
    await page.mouse.click(box.x + Math.min(20, box.width / 2), box.y + box.height / 2);
    await page.waitForTimeout(80);
    const after = await snapshot(page, selector);
    console.log("VIEWER_CELL_CLICK", JSON.stringify({ before, after }));
    assertStable(before, after);
    assert.equal(after.trace.copied.length, 0);
    assert.equal(after.trace.messages.some(message => message.type === "page-request"), false);
    assert.equal(after.trace.scrollTo.length, before.trace.scrollTo.length);
    assert.equal(after.trace.raf, before.trace.raf);
  } finally { await browser.close(); }
});

test("locked cell click remains stable after applying a filter", { skip }, async () => {
  const { browser, page } = await openViewer({ holdPageReply: true });
  try {
    await page.locator("#filter-button").click();
    await page.locator("#add-filter").click();
    await page.locator("#apply-filters").click();
    await page.waitForFunction(() => typeof window.replyToPageRequest === "function");
    await page.evaluate(() => window.replyToPageRequest());
    await page.waitForFunction(() => document.querySelector(".pagination")?.textContent.includes("rows/page"));
    const selector = '[data-edit-column="Column_13"]';
    await page.evaluate(() => { const wrap = document.querySelector(".table-wrap"); wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth - 80; });
    const before = await snapshot(page, selector);
    const box = await page.locator(selector).boundingBox();
    await page.mouse.click(box.x + 20, box.y + box.height / 2, { button: "right" });
    await page.waitForTimeout(50);
    const after = await snapshot(page, selector);
    console.log("VIEWER_FILTERED_CELL_CLICK", JSON.stringify({ before, after }));
    assertStable(before, after);
    assert.equal(after.trace.copied.at(-1)?.startsWith("Column_13_value"), true);
    const pageRequests = after.trace.messages.filter(message => message.type === "page-request");
    assert.equal(pageRequests.length, 1);
  } finally { await browser.close(); }
});

test("locked cell right-click copies the complete untruncated value in place", { skip }, async () => {
  const { browser, page } = await openViewer();
  try {
    const selector = '[data-edit-column="Column_13"]';
    await page.evaluate(() => { const wrap = document.querySelector(".table-wrap"); wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth - 80; });
    const before = await snapshot(page, selector);
    await page.locator(selector).click({ button: "right", position: { x: 20, y: 20 } });
    await page.waitForTimeout(30);
    const after = await snapshot(page, selector);
    assertStable(before, after);
    assert.equal(after.trace.copied.at(-1), "Column_13_value_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
    assert.equal(after.trace.messages.at(-1)?.type, "copy-notification");
  } finally { await browser.close(); }
});

test("copy gesture can be changed to left-click and its notification disabled", { skip }, async () => {
  const { browser, page } = await openViewer({ behavior: {
    lockedCellCopyGesture: "leftClick", showCopyNotifications: false
  } });
  try {
    const selector = '[data-edit-column="Column_13"]';
    await page.locator(selector).click({ position: { x: 20, y: 20 } });
    await page.waitForTimeout(30);
    const state = await snapshot(page, selector);
    assert.equal(state.trace.copied.at(-1), "Column_13_value_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
    assert.equal(state.trace.messages.some(message => message.type === "copy-notification"), false);
    assert.match(await page.locator(selector).getAttribute("title"), /^Click to copy/);
  } finally { await browser.close(); }
});

test("edit start and accepted value update preserve table DOM and position", { skip }, async () => {
  const { browser, page } = await openViewer();
  try {
    await page.locator("#edit-lock-button").click();
    const selector = '[data-edit-column="Column_13"]';
    await page.evaluate(() => { const wrap = document.querySelector(".table-wrap"); wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth - 80; });
    const before = await snapshot(page, selector);
    const box = await page.locator(selector).boundingBox();
    await page.mouse.dblclick(box.x + 20, box.y + box.height / 2);
    await page.waitForTimeout(50);
    const after = await snapshot(page, selector);
    console.log("VIEWER_CELL_EDIT", JSON.stringify({ before, after }));
    assertStable(before, after);
    assert.match(await page.locator(selector).textContent(), /_edited$/);
    assert.match(after.active, /^<td/);
  } finally { await browser.close(); }
});

test("column resize preserves table DOM and viewport without correction frames", { skip }, async () => {
  const { browser, page } = await openViewer();
  try {
    const target = '[data-edit-column="Column_13"]';
    const handle = '[data-resize-column="metadata:Column_12"]';
    await page.evaluate(() => { const wrap = document.querySelector(".table-wrap"); wrap.scrollLeft = wrap.scrollWidth - wrap.clientWidth - 80; });
    const before = await snapshot(page, target);
    await page.evaluate(selector => {
      const resizeHandle = document.querySelector(selector);
      const startX = resizeHandle.getBoundingClientRect().x + resizeHandle.getBoundingClientRect().width / 2;
      resizeHandle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: startX, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: startX - 20, pointerId: 1 }));
      document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: startX - 20, pointerId: 1 }));
    }, handle);
    await page.waitForTimeout(30);
    const after = await snapshot(page, target);
    console.log("VIEWER_COLUMN_RESIZE", JSON.stringify({ before, after }));
    assert.equal(after.sameTable, true); assert.equal(after.sameTbody, true);
    assert.equal(after.scrollLeft, before.scrollLeft);
    assert.equal(after.windowX, before.windowX); assert.equal(after.windowY, before.windowY);
    assert.equal(after.tableRect.x, before.tableRect.x); assert.equal(after.tableRect.y, before.tableRect.y);
    assert.equal(after.trace.appReplacements, before.trace.appReplacements);
    assert.equal(after.trace.raf, before.trace.raf);
    assert.ok(after.widths[14] < before.widths[14]);
  } finally { await browser.close(); }
});

test("column context menu requests counts and the result table offers export", { skip }, async () => {
  const { browser, page } = await openViewer();
  try {
    const heading = page.locator('[data-sort-column="Column_00"]');
    await heading.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Show value counts" }).click();
    const request = await page.evaluate(() => window.__trace.messages.at(-1));
    assert.equal(request.type, "column-value-counts");
    assert.equal(request.datasetId, "dataset");
    assert.equal(request.column, "Column_00");

    const result = await browser.newPage();
    await result.setContent('<div id="app"></div>');
    await result.addStyleTag({ path: path.join(ROOT, "ui/viewer.css") });
    await result.evaluate(() => {
      window.acquireVsCodeApi = () => ({ postMessage(message) { window.lastRequest = message; } });
    });
    await result.addScriptTag({ path: path.join(ROOT, "ui/value-counts.js") });
    await result.evaluate(() => window.postMessage({
      type: "column-value-counts", column: "Column_00", dataset_name: "dataset",
      rows: [{ value: "<unique>", count: 2 },
        ...Array.from({ length: 100 }, (_, index) => ({ value: `value ${index}`, count: 1 }))],
      total_rows: 102
    }, "*"));
    await result.getByRole("cell", { name: "value 99", exact: true }).waitFor();
    assert.equal(await result.getByRole("button", { name: "Next page" }).count(), 0);
    const cells = await result.getByRole("row").nth(1).getByRole("cell").allTextContents();
    assert.deepEqual(cells, ["<unique>", "2"]);

    const widths = () => result.getByRole("columnheader").evaluateAll(headers =>
      headers.map(header => header.getBoundingClientRect().width));
    const initial = await widths();
    assert.ok(initial[0] + initial[1] < 300, `Unexpected initial widths: ${initial}`);
    const valueHeading = result.locator('[data-counts-sort="value"]');
    for (let click = 0; click < 3; click++) {
      await valueHeading.click();
      assert.deepEqual(await widths(), initial);
    }
    for (const index of [0, 1]) {
      const handle = await result.locator(".column-resize-handle").nth(index).boundingBox();
      const x = handle.x + handle.width / 2;
      const y = handle.y + handle.height / 2;
      await result.mouse.move(x, y);
      await result.mouse.down();
      await result.mouse.move(x + 50, y, { steps: 3 });
      await result.mouse.up();
    }
    const resized = await widths();
    assert.deepEqual(resized, initial.map(width => Math.round(width) + 50));
    await result.evaluate(() => window.postMessage({
      type: "value-counts-settings", settings: { mode: "pages", pageSize: 25 }
    }, "*"));
    const pageInput = result.getByRole("spinbutton", { name: "Page number" });
    assert.equal(await pageInput.getAttribute("max"), "5");
    assert.equal(await result.locator("tbody tr").count(), 25);
    await result.getByRole("button", { name: "Next page" }).click();
    assert.equal(await pageInput.inputValue(), "2");
    await pageInput.fill("5");
    await pageInput.press("Enter");
    assert.equal(await pageInput.inputValue(), "5");
    assert.equal(await result.locator("tbody tr").count(), 1);
    assert.deepEqual(await widths(), resized);

    const countSort = result.locator('[data-counts-sort="count"]');
    const valueSort = result.locator('[data-counts-sort="value"]');
    const firstValue = () => result.locator("tbody td").first().textContent();
    await countSort.click();
    assert.equal(await pageInput.inputValue(), "1");
    assert.equal(await firstValue(), "value 0");
    await valueSort.click();
    assert.match(await valueSort.getAttribute("aria-label"), /ascending, priority 2/);
    await valueSort.click();
    assert.equal(await firstValue(), "value 99");
    await countSort.click();
    assert.equal(await firstValue(), "<unique>");
    await countSort.click();
    assert.match(await valueSort.getAttribute("aria-label"), /descending, priority 1/);
    await valueSort.click();
    assert.equal(await firstValue(), "<unique>");

    await result.getByRole("button", { name: "Settings" }).click();
    assert.deepEqual(await result.evaluate(() => window.lastRequest), { type: "open-value-counts-settings" });
    await result.getByRole("button", { name: "Export CSV / TSV" }).click();
    assert.deepEqual(await result.evaluate(() => window.lastRequest), { type: "save-value-counts" });
  } finally {
    await browser.close();
  }
});

test("metadata header clicks sort text and the context menu offers explicit numeric sorting", { skip }, async () => {
  const { browser, page } = await openViewer();
  try {
    const heading = page.locator('[data-sort-column="Column_00"]');
    const lastSort = () => page.evaluate(() =>
      window.__trace.messages.filter(message => message.type === "page-request").at(-1).sort);
    await heading.click();
    assert.deepEqual(await lastSort(), [{ column: "Column_00", mode: "text", direction: "asc" }]);
    await page.waitForFunction(() => !document.querySelector(".table-wrap").classList.contains("page-loading"));
    await heading.click({ button: "right" });
    assert.equal(await page.getByRole("menuitem", { name: "Sort as text (descending)" }).count(), 1);
    assert.equal(await page.getByRole("menuitem", { name: "Sort as number (ascending)" }).count(), 1);
    await page.getByRole("menuitem", { name: "Sort as number (descending)" }).click();
    assert.deepEqual(await lastSort(), [{ column: "Column_00", mode: "numeric", direction: "desc" }]);
    await heading.click();
    assert.deepEqual(await lastSort(), [{ column: "Column_00", mode: "text", direction: "asc" }]);
  } finally {
    await browser.close();
  }
});


test("metadata sorting preserves column widths and horizontal scroll while the backend responds", { skip }, async () => {
  const { browser, page } = await openViewer({ blockInlineStyles: true, holdPageReply: true });
  try {
    const heading = page.locator('[data-sort-column="Column_10"]');
    await heading.scrollIntoViewIfNeeded();
    const layout = () => page.locator(".table-wrap").evaluate(wrap => ({
      scrollLeft: wrap.scrollLeft,
      widths: [...wrap.querySelectorAll("th")].map(th => th.getBoundingClientRect().width),
    }));
    const original = await layout();
    assert.ok(original.scrollLeft > 0);
    await heading.click();
    assert.equal(await page.locator("#page-input").isDisabled(), true);
    assert.deepEqual(await layout(), original);
    await page.evaluate(() => window.replyToPageRequest());
    await page.waitForFunction(() => !document.getElementById("page-input").disabled);
    assert.deepEqual(await layout(), original);
  } finally {
    await browser.close();
  }
});

test("filter JSON restores nested conditions and leaves them intact on invalid import", { skip }, async () => {
  const { browser, page } = await openViewer({ holdPageReply: true });
  try {
    const filters = {
      logic: "or",
      children: [
        { column: "Column_01", operator: "contains", value: "example" },
        { logic: "and", children: [
          { operator: "neutral_loss", mz: "18", tolerance: "10", tolerance_unit: "ppm", intensity: "0.2" }
        ] }
      ]
    };
    await page.locator("#filter-button").click();
    const loadButton = page.getByRole("button", { name: "Load filters from JSON" });
    const saveButton = page.getByRole("button", { name: "Save filters as JSON" });
    assert.equal(await loadButton.getAttribute("title"), "Load filters from JSON");
    assert.equal(await saveButton.getAttribute("title"), "Save filters as JSON");
    await loadButton.click();
    assert.equal(await page.evaluate(() => window.__trace.messages.at(-1).type), "load-filters");

    const load = text => page.evaluate(text => {
      window.postMessage({ type: "filter-file-loaded", datasetId: "dataset", text }, "*");
    }, text);
    await load(JSON.stringify({ version: 1, filters }));
    await page.locator('[data-filter-field="mz"]').waitFor();
    const request = await page.evaluate(() => window.__trace.messages.findLast(message => message.type === "page-request"));
    assert.equal(request.page, 0);
    assert.equal(request.filters.children[1].children[0].operator, "neutral_loss");
    await page.evaluate(() => window.replyToPageRequest());
    await page.locator("#filter-menu").waitFor({ state: "hidden" });
    await page.locator("#filter-button").click();

    await page.locator("#save-filters").click();
    const saved = await page.evaluate(() => window.__trace.messages.findLast(message => message.type === "save-filters").text);
    assert.deepEqual(JSON.parse(saved), { version: 1, filters });

    filters.children[0].column = "Missing";
    await load(JSON.stringify({ version: 1, filters }));
    await page.getByRole("alert").filter({ hasText: "Column is unavailable" }).waitFor();
    await load("{");
    await page.getByRole("alert").filter({ hasText: "Invalid JSON" }).waitFor();
    await page.locator("#save-filters").click();
    assert.equal(await page.evaluate(() => window.__trace.messages.findLast(message => message.type === "save-filters").text), saved);
    assert.equal(await page.evaluate(() => window.__trace.messages.filter(message => message.type === "page-request").length), 1);
  } finally {
    await browser.close();
  }
});
