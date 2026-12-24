"use strict";
// Column creation, peak annotations, peak filters, and MSDS round trip.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { spawnSync } = require("node:child_process");
const { skip, runBackend, tempDir, ofType, parse, BACKEND } = require("./helpers");

test("columns, peak edits, peak filters, and MSDS round trip", { skip }, () => {
  const tmp = tempDir();
  try {
    const source = tmp.file("source.tsv", "Name\tPrecursorMZ\tPeak\na\t250\t200,20;100,10\nb\t100\t50,5\n");
    const other = tmp.file("other.tsv", "Name\tPeak\nother\t70,7\n");
    const output = tmp.file("edited.msds");
    const messages = runBackend("dataset", source, [
      { type: "add-dataset", path: other },
      { type: "add-column", column: "Note" },
      { type: "add-column", column: "Group", value: "sample" },
      { type: "add-column", column: "Note", value: "overwrite" },
      { type: "add-column", column: "  " },
      { type: "add-peak-column", column: "Annotation" },
      { type: "add-peak-column", column: "Quality", value: "unchecked" },
      { type: "add-peak-column", column: "mz" },
      { type: "update-peak-cell", row_id: 0, peak_index: 1, column: "Annotation", value: "fragment <A>" },
      { type: "get-peak-record", row_id: 0 },
      { type: "page", filters: [{ column: "Name", operator: "text_eq", value: "b" }] },
      { type: "page", filters: [{ operator: "spectrum_peak", mz: 100, tolerance: 0.1, tolerance_unit: "Da", intensity: 0.5 }] },
      { type: "page", filters: [{ operator: "neutral_loss", mz: 150, tolerance: 2000, tolerance_unit: "ppm", intensity: 0.5 }] },
      { type: "page", dataset_id: other },
      { type: "export", path: output, file_type: "msds" },
      { type: "add-dataset", path: output },
      { type: "update-peak-cell", row_id: 0, peak_index: 99, column: "Annotation", value: "invalid" },
    ]);
    assert.deepEqual(messages.filter((m) => ["error", "export-error"].includes(m.type)), []);
    assert.equal(ofType(messages, "edit-error").length, 4);
    const records = ofType(messages, "peak-record");
    assert.equal(records[0].spectrum.metadata[1].Annotation, "fragment <A>");
    assert.equal(records[0].spectrum.metadata[0].Annotation, "");
    const pages = ofType(messages, "dataset-page").map((m) => m.value);
    assert.equal(pages[1].rows[0].Note, "");
    assert.equal(pages[1].rows[0].Group, "sample");
    assert.equal(pages[1].spectra[0].metadata[0].Quality, "unchecked");
    assert.deepEqual(pages[2].rows.map((r) => r.Name), ["a"]);   // peak at 100 with ≥ 50 %
    assert.deepEqual(pages[3].rows.map((r) => r.Name), ["a"]);   // loss 250 - 100 = 150
    assert.ok(!pages[4].columns.includes("Note"));               // other dataset unchanged
    assert.deepEqual(pages[4].spectra[0].metadata_columns, []);
    assert.equal(pages[5].spectra[0].metadata[1].Annotation, "fragment <A>");
    assert.equal(pages[5].spectra[1].metadata[0].Annotation, "");
    assert.equal(pages[5].rows[1].Group, "sample");
  } finally {
    tmp.cleanup();
  }
});

test("neutral loss filters skip rows without a numeric precursor and log them once", { skip }, () => {
  const tmp = tempDir();
  try {
    const source = tmp.file("source.tsv",
      "Name\tPrecursorMZ\tOther\tPeak\na\t250\t\t100,10\nb\t\t250\t100,10\nc\tn/a\t250 99\t100,10\nd\t300\t300\t100,10\n");
    const loss = (column) => ({ operator: "neutral_loss", mz: 150, tolerance: 0.1, tolerance_unit: "Da", intensity: 0,
      ...(column === undefined ? {} : { precursor_column: column }) });
    const name = (value) => ({ column: "Name", operator: "text_eq", value });
    const requests = [
      { type: "page", filters: [loss()] },
      { type: "page", filters: [loss("")], page: 1 },
      { type: "page", filters: [loss("Other")] },
      { type: "page", filters: { logic: "and", children: [name("a"), loss()] } },
      { type: "page", filters: { logic: "or", children: [name("b"), loss()] } },
      { type: "page", filters: [loss("Unknown")] },
    ];
    const result = spawnSync(BACKEND, ["dataset", source], { encoding: "utf8", timeout: 60000,
      input: requests.map((request) => JSON.stringify(request) + "\n").join("") });
    const messages = parse(result.stdout);
    assert.deepEqual(ofType(messages, "dataset-page").map((m) => m.value.rows.map((r) => r.Name)),
      [["a"], ["a"], ["b", "c"], ["a"], ["a", "b"]]);
    assert.match(ofType(messages, "filter-error")[0].message, /Unknown/);
    const skipped = (count, total, column) =>
      `warning: source.tsv: neutral loss filter: skipped ${count} of ${total} evaluated rows (no positive numeric precursor m/z in ${column})`;
    // Once for the first two requests; none when AND leaves only row a.
    assert.deepEqual(result.stderr.split(/\r?\n/).filter((line) => line.startsWith("warning:")),
      [skipped(2, 4, "PrecursorMZ"), skipped(1, 4, "Other"), skipped(1, 3, "PrecursorMZ")]);
  } finally {
    tmp.cleanup();
  }
});

test("value counts cover filtered rows across pages and include in-memory edits", { skip }, () => {
  const tmp = tempDir();
  try {
    const source = tmp.file("source.tsv",
      "Name\tGroup\tPeak\na\tx\t100,10\nb\tx\t100,10\nc\ty\t100,10\nd\ty\t100,10\n");
    const filters = [{ column: "Group", operator: "text_eq", value: "x" }];
    const messages = runBackend("dataset", source, [
      { type: "page", filters },
      { type: "update-cell", row_id: 1, column: "Name", value: "a" },
      { type: "column-value-counts", column: "Name", request_id: 1 },
      { type: "column-value-counts", column: "Name", filters },
      { type: "column-value-counts", column: "Unknown" },
    ], ["--page-size", "1"]);
    assert.equal(ofType(messages, "dataset-page")[0].value.rows.length, 1);
    const [all, filtered, unknown] = ofType(messages, "column-value-counts");
    assert.equal(all.request_id, 1);
    assert.equal(all.total_rows, 4);
    assert.deepEqual(all.rows, [
      { value: "a", count: 2 }, { value: "c", count: 1 }, { value: "d", count: 1 },
    ]);
    assert.equal(filtered.total_rows, 2);
    assert.deepEqual(filtered.rows, [{ value: "a", count: 2 }]);
    assert.match(unknown.error, /Unknown column/);
  } finally {
    tmp.cleanup();
  }
});
