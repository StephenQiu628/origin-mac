// Run with: node --import ./scripts/opju-loader.mjs scripts/opju-origin-compare.mjs
//   --source /path/file.opju --output /path/report [--origin-run /path/windows-run]
// No input is modified. An extraction is never itself an interoperability pass.
import { readFileSync, writeFileSync, mkdirSync, lstatSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { resolve, basename, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recoverOpjuDatasets, parseOpjuArrayBuffer } from '../src/core/opjuParser.ts';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const parserPath = fileURLToPath(new URL('../src/core/opjuParser.ts', import.meta.url));
const designationCodes = { Y: 0, None: 1, yEr: 2, X: 3, Label: 4, Z: 5, xEr: 6 };
const numericHex = (value) => { const b = Buffer.alloc(8); b.writeDoubleLE(value); return b.toString('hex'); };
const columnKey = (book, sheet, column) => JSON.stringify([book, sheet, column]);
const rowKey = (book, sheet, column, row) => JSON.stringify([book, sheet, column, row]);
const isArray = Array.isArray;
const validIndex = (value) => Number.isSafeInteger(value) && value >= 1;
export function validStoredReferenceResult(cell, sourceBytes) {
  const r = cell.stored_result, decimal = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
  if (cell.status !== 'reference' || cell.evaluation_status !== 'stored-result' || r?.status !== 'stored-result' ||
      !['number', 'text', 'missing'].includes(r.kind) || !Number.isSafeInteger(sourceBytes) || sourceBytes < 1 ||
      typeof r.treePath !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(r.treePath) ||
      typeof r.reportBook !== 'string' || !r.reportBook || typeof r.reportSheet !== 'string' || !r.reportSheet ||
      ![r.operationUID, r.resultUID].every(n => Number.isInteger(n) && n > 0 && n <= 0xffffffff) ||
      ![r.operationOffset, r.operationEnd, r.cacheOffset, r.cacheEnd].every(n => Number.isSafeInteger(n) && n >= 0 && n <= sourceBytes) ||
      r.operationEnd <= r.operationOffset || r.cacheEnd <= r.cacheOffset ||
      ![`cell://${r.treePath}`, `cell://[${r.reportBook}]${r.reportSheet}!${r.treePath}`].includes(cell.stored_value) ||
      typeof r.rawText !== 'string' || ![r.translatedText, r.displayText].every(v => v === undefined || typeof v === 'string') ||
      !Object.is(cell.evaluated_value, r.value)) return false;
  if (r.kind === 'number') return decimal.test(r.rawText) && Number.isFinite(r.value) && Object.is(Number(r.rawText), r.value) && cell.evaluated_ieee754_le === numericHex(r.value);
  if (r.kind === 'text') return typeof r.value === 'string' && r.value === (r.displayText ?? r.translatedText ?? r.rawText);
  return r.value === null && decimal.test(r.rawText) && Number(r.rawText) === -1.23456789e-300;
}
const normalizedWindowsFile = (value) => {
  // oxlint-disable-next-line eslint/no-control-regex -- reject controls in source identity paths
  if (typeof value !== 'string' || !value || /[\x00-\x1f]/.test(value)) return null;
  let path = value.replace(/\//g, '\\');
  if (/^\\\\\?\\UNC\\/i.test(path)) path = '\\\\' + path.slice(8);
  else if (/^\\\\\?\\[A-Za-z]:\\/.test(path)) path = path.slice(4);
  // A rooted path like \file.opju depends on an implicit current drive and
  // therefore cannot prove the identity of the active project.
  if (!/^(?:[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+\\)/.test(path) || !/\.opju$/i.test(path)) return null;
  return win32.normalize(path).toLowerCase();
};

export function buildMacManifest(bytes, sourcePath = '', parserSha256 = sha256(readFileSync(parserPath))) {
  const records = recoverOpjuDatasets(bytes);
  const { project } = parseOpjuArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), basename(sourcePath) || 'input.opju');
  const byName = new Map(records.map((record) => [record.rawName, record]));
  const counts = { workbooks: project.workbooks.length, worksheets: 0, columns: 0, cells: 0,
    numeric: 0, text: 0, missing: 0, unresolved: 0, references: 0, stored_reference_results: 0, unresolved_metadata: 0 };
  const workbooks = project.workbooks.map((book, bookIndex) => ({
    index_1based: bookIndex + 1, name: book.name, long_name: book.longName,
    sheets: book.sheets.map((sheet) => {
      counts.worksheets++;
      const columns = sheet.columns.map((column, columnIndex) => {
        counts.columns++;
        const source = column.opjuSource;
        const record = byName.get(source.rawDatasetName);
        const unknown = new Set(column.unresolvedRows ?? []);
        const pending = new Map(source.pendingReferences.map((reference) => [reference.rowIndex, reference]));
        counts.unresolved_metadata += source.unresolvedMetadata?.length ?? 0;
        const cells = column.values.map((value, index) => {
          const base = { row_1based: index + 1 };
          counts.cells++;
          if (unknown.has(index)) {
            counts.unresolved++;
            return { ...base, status: 'unresolved', stored_value: null,
              evidence: source.unresolvedRanges.filter((range) => index >= range.startRow && index < range.startRow + range.rowCount) };
          }
          if (pending.has(index)) {
            counts.references++;
            const result = pending.get(index).storedResult;
            if (result) counts.stored_reference_results++;
            return { ...base, status: 'reference', stored_value: value, reference_kind: pending.get(index).kind,
              evaluated_value: result?.value ?? null, evaluation_status: result ? 'stored-result' : 'not_decoded',
              ...(result ? { stored_result: result, ...(result.kind === 'number' ? { evaluated_ieee754_le: numericHex(result.value) } : {}) } : {}) };
          }
          if (typeof value === 'number') {
            counts.numeric++;
            return { ...base, status: 'number', stored_value: value, decimal: Object.is(value, -0) ? '-0' : value.toString(), ieee754_le: numericHex(value) };
          }
          if (typeof value === 'string') { counts.text++; return { ...base, status: 'text', stored_value: value }; }
          counts.missing++;
          return { ...base, status: 'missing', stored_value: null, meaning: 'decoded_empty_or_missing; not an unresolved value' };
        });
        return { index_1based: columnIndex + 1, original_index_1based: source.originalColumnIndex === undefined ? null : source.originalColumnIndex + 1,
          name: column.shortName, long_name: column.longName, units: column.units, comments: column.comments,
          designation: designationCodes[column.designation], rows_reported: record.lastRow, capacity: record.capacity,
          source_dataset: record.rawName, source_type_code: record.dataType, source, cells };
      });
      const firstRecord = byName.get(columns[0]?.source_dataset);
      return { index_1based: firstRecord?.sheetIndex ?? null, name: sheet.name, column_count: columns.length, columns };
    }),
  }));
  return {
    schema: 'originmac-data-manifest/1', generated_utc: new Date().toISOString(),
    source: { path: sourcePath, bytes: bytes.length, sha256: sha256(bytes) },
    parser: { path: parserPath, sha256: parserSha256,
      supporting_sources: ['opjuIndexedStrings.ts', 'opjuReportResults.ts', 'opjuCurveStyle.ts', 'palettesAndPresets.ts'].map((name) => {
        const path = fileURLToPath(new URL(`../src/core/${name}`, import.meta.url));
        return { path, sha256: sha256(readFileSync(path)) };
      }), independently_verified_by_origin: false },
    scope: { all_recognized_datasets: true, basic_column_metadata: true, row_positions: true,
      display_formats: false, formulas_and_masks: false, graph_formatting: false,
      note: 'Recognized file records are not proof of complete Origin object coverage.' },
    counts, workbooks, warnings: project.opjuDiagnostics.warnings,
  };
}

export function readOriginRun(directory) {
  const runDirectory = realpathSync(directory);
  const manifest = JSON.parse(readFileSync(join(runDirectory, 'manifest.json'), 'utf8'));
  // A failed run may not have an inventory; preserve the failure rather than silently
  // constructing an empty "successful" project.
  if (manifest.status === 'failed') return { manifest, inventory: null, cells: [], integrity: { verified: false, reason: 'Collector failed.' } };
  if (!manifest.outputs || typeof manifest.outputs !== 'object' || isArray(manifest.outputs)) throw new Error('Origin manifest has no output hash inventory.');
  const allowedOutput = /^(inventory\.json|cells\.jsonl|cells\.tsv|report_B[1-9][0-9]*_S[1-9][0-9]*\.xml)$/;
  for (const required of ['inventory.json', 'cells.jsonl', 'cells.tsv']) {
    if (!Object.hasOwn(manifest.outputs, required)) throw new Error(`Origin output hash missing: ${required}`);
  }
  // Validate every name before accessing any declared file. In particular, no
  // absolute paths, separators, traversal or arbitrary filenames are accepted.
  for (const name of Object.keys(manifest.outputs)) if (!allowedOutput.test(name)) throw new Error(`Origin output filename is not allowed: ${name}`);
  const checked = new Map();
  for (const [name, expected] of Object.entries(manifest.outputs)) {
    if (!expected || !/^[0-9a-f]{64}$/i.test(expected.sha256 ?? '') || !Number.isSafeInteger(expected.bytes) || expected.bytes < 0) throw new Error(`Invalid Origin output digest: ${name}`);
    const path = join(runDirectory, name), stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile() || realpathSync(path) !== path) throw new Error(`Origin output must be a regular file inside the run: ${name}`);
    const content = readFileSync(path);
    if (content.length !== expected.bytes || sha256(content) !== expected.sha256.toLowerCase()) throw new Error(`Origin output integrity mismatch: ${name}`);
    checked.set(name, content);
  }
  // Parse the already hashed buffers, never reopen a potentially changed file.
  const inventory = JSON.parse(checked.get('inventory.json').toString('utf8'));
  for (const book of inventory.workbooks ?? []) for (const sheet of book.sheets ?? []) {
    if (sheet.report_tree?.status === 'exported') {
      const name = sheet.report_tree.file, expectedName = `report_B${book.index_1based}_S${sheet.index_1based}.xml`;
      if (name !== expectedName || !checked.has(name) || sheet.report_tree.sha256 !== manifest.outputs[name].sha256) {
        throw new Error(`Origin report tree is not covered by its exact output digest: ${name}`);
      }
    }
  }
  const lines = checked.get('cells.jsonl').toString('utf8').split(/\r?\n/).filter((line) => line.length);
  return { manifest, inventory, cells: lines.map((line) => JSON.parse(line)),
    integrity: { verified: true, files: Object.keys(manifest.outputs), hashes: manifest.outputs } };
}

/** Compare already loaded observations. Production callers must obtain `origin`
 * from readOriginRun(); this pure function cannot authenticate an arbitrary
 * caller-constructed in-memory object. The CLI always uses that verified reader.
 */
export function compareWithOrigin(mac, origin, { absoluteTolerance = 0, relativeTolerance = 0 } = {}) {
  if (![absoluteTolerance, relativeTolerance].every((n) => Number.isFinite(n) && n >= 0)) throw new Error('Tolerances must be finite and non-negative.');
  const report = { schema: 'opju-origin-comparison/1', generated_utc: new Date().toISOString(),
    status: 'incomplete', passed: false, source_sha256: mac.source?.sha256, parser_sha256: mac.parser?.sha256,
    policy: { numeric: absoluteTolerance || relativeTolerance ? 'explicit_absolute_plus_relative_tolerance' : 'exact_ieee754', absoluteTolerance, relativeTolerance,
      unresolved_values_fail: true, unevaluated_references_fail: true, missing_reference_rows_fail: true },
    scope: 'Stored worksheet values, row/column identity, names, units, comments and X/Y/error designations. Not graph/display-format/formula/mask compatibility.',
    counts: { exact_numbers: 0, tolerance_numbers: 0, exact_text: 0, missing_matches: 0, raw_reference_matches: 0, compared_cells: 0 },
    issues: [], not_verified: ['Numeric display formats/digits', 'Column formulas and masks', 'Graph styles and objects', 'Complete reversible OPJU writing'] };
  const add = (category, location, message, details = {}) => report.issues.push({ category, location, message, ...details });
  const finish = () => {
    report.passed = report.issues.length === 0;
    report.status = report.passed ? 'passed_for_declared_data_scope' : report.issues.some((i) => ['value_mismatch', 'metadata_mismatch', 'identity_mismatch'].includes(i.category)) ? 'mismatch' : 'incomplete';
    return report;
  };
  if (mac.schema !== 'originmac-data-manifest/1' || !isArray(mac.workbooks)) { add('invalid_mac_manifest', 'project', 'Invalid Mac manifest schema.'); return finish(); }
  if (!origin) { add('reference_unavailable', 'project', 'Windows Origin reference has not been collected.'); return finish(); }
  const { manifest, inventory, cells } = origin;
  if (manifest?.schema !== 'origin-reference/1') add('invalid_reference', 'project', 'Unsupported Origin reference schema.');
  if (manifest?.status !== 'extracted') add('reference_not_complete', 'project', `Reference status is ${manifest?.status}; an error-free extraction is required.`);
  if (!isArray(manifest?.issues) || manifest.issues.length) add('reference_issues', 'project', 'Origin extraction contains issues or lacks an issue list.', { details: manifest?.issues });
  if (origin.integrity?.verified !== true || !manifest?.outputs || !['inventory.json', 'cells.jsonl', 'cells.tsv'].every((name) =>
    /^[0-9a-f]{64}$/i.test(manifest.outputs[name]?.sha256 ?? '') && Number.isSafeInteger(manifest.outputs[name]?.bytes) && manifest.outputs[name].bytes >= 0)) {
    add('reference_integrity', 'project', 'Windows output files have not passed size/SHA-256 verification.', { reason: origin.integrity?.reason });
  }
  const attached = manifest?.environment?.session_mode === 'attached_active_origin';
  const independent = ['independent_com', undefined].includes(manifest?.environment?.session_mode) && manifest?.environment?.progid === 'Origin.Application';
  report.reference_mode = attached ? 'attached_active_origin' : independent ? 'independent_com' : 'unrecognized';
  for (const field of attached ? ['sha256', 'source_after_sha256'] : ['sha256', 'local_copy_sha256', 'source_after_sha256']) {
    if (!/^[0-9a-f]{64}$/i.test(manifest?.source?.[field] ?? '') || manifest.source[field].toLowerCase() !== mac.source.sha256) {
      add('source_mismatch', 'project', `Source identity ${field} differs or is missing.`, { mac: mac.source.sha256, origin: manifest?.source?.[field] });
    }
  }
  if (manifest?.source?.bytes !== mac.source.bytes) add('source_mismatch', 'project', 'File sizes differ.');
  if (attached) {
    if (manifest.environment.runtime !== 'PyOrigin' || manifest.environment.progid !== null) add('reference_session', 'project', 'Attached collection must explicitly identify PyOrigin and must not claim an independent COM instance.');
    if (manifest.source?.session_readonly !== true || manifest.source?.readonly_load !== false) add('reference_session', 'project', 'Attached collection must confirm read-only collection without claiming a readonly Load call.');
    if (manifest.source?.session_modified_before !== false || manifest.source?.session_modified_after !== false) add('reference_session', 'project', 'Active Origin project was modified or its unmodified state could not be established before and after collection.');
    const actual = normalizedWindowsFile(manifest.source?.path);
    const before = normalizedWindowsFile(manifest.source?.active_project_path_before);
    const after = normalizedWindowsFile(manifest.source?.active_project_path_after);
    if (!actual || !before || !after || actual !== before || actual !== after) add('source_mismatch', 'project', 'Active Origin project paths before/after collection do not identify the exact file whose SHA-256 was checked.', { source: manifest.source?.path, before: manifest.source?.active_project_path_before, after: manifest.source?.active_project_path_after });
    if (manifest.source?.local_copy_sha256 != null) add('reference_session', 'project', 'Attached collection must not claim a nonexistent loaded TEMP-copy hash.');
    if (manifest.cleanup?.user_origin_left_open !== true || manifest.cleanup?.owned_origin_closed !== false) add('reference_session', 'project', 'Attached collection must leave the user Origin session open and must not claim to close an owned instance.');
  } else if (independent) {
    if (manifest?.source?.readonly_load !== true) add('reference_not_complete', 'project', 'Reference does not confirm readonly loading.');
    if (manifest?.cleanup?.owned_origin_closed !== true) add('reference_not_complete', 'project', 'The independently created Origin instance was not confirmed closed.');
  } else add('reference_session', 'project', 'Unrecognized Origin reference session mode.');
  if (!manifest?.environment?.origin_version) add('reference_not_complete', 'project', 'Origin version is not recorded.');
  if (!manifest?.finished_utc) add('reference_not_complete', 'project', 'Reference has no completed timestamp.');
  if (manifest?.coverage?.all_worksheet_pages_enumerated !== true || manifest?.coverage?.all_layers_enumerated !== true ||
      manifest?.coverage?.pagebases_worksheet_names_match !== true || manifest?.coverage?.visibility_filter_applied !== false) {
    add('reference_coverage', 'project', 'Reference cannot establish all worksheet/hidden-layer coverage.');
  }
  // PyOrigin GetUpperBound is an active/display bound, not proof that no
  // additional stored rows exist. Exact matches inside that range cannot turn
  // an explicitly incomplete extraction into a complete data-scope pass.
  if ((attached && manifest?.coverage?.physical_storage_complete !== true) || manifest?.coverage?.physical_storage_complete === false) {
    add('reference_coverage', 'project', 'Stored rows outside the Origin active/display ranges have not been verified.', { reason_code: 'physical_storage_outside_active_range_unverified', row_policy: manifest?.coverage?.row_policy });
    report.not_verified.push('Stored worksheet rows outside Origin active/display ranges');
  }
  if (!isArray(inventory?.workbooks) || !isArray(cells)) { add('invalid_reference', 'project', 'Origin inventory/cells are missing.'); return finish(); }
  if (report.issues.some((i) => i.category === 'source_mismatch')) return finish();

  const makeMap = (items, key, label) => {
    const map = new Map();
    for (const item of items) {
      const id = key(item);
      if (map.has(id)) add('duplicate_identity', label, `Duplicate identity ${id}.`);
      else map.set(id, item);
    }
    return map;
  };
  const equalField = (a, b, field, where) => {
    if (a[field] !== b[field]) add('metadata_mismatch', where, `${field} differs.`, { field, mac: a[field], origin: b[field] });
  };
  const originBooks = makeMap(inventory.workbooks, (b) => b.name, 'Origin workbooks');
  const macBooks = makeMap(mac.workbooks, (b) => b.name, 'Mac workbooks');
  const originColumns = new Map();
  let referenceSheets = 0, referenceColumns = 0, expectedReferenceCells = 0;
  for (const book of inventory.workbooks) {
    if (!isArray(book.sheets)) { add('reference_coverage', book.name, 'Missing sheet inventory.'); continue; }
    if (book.sheet_count !== book.sheets.length) add('reference_coverage', book.name, 'Sheet count disagrees with inventory.');
    referenceSheets += book.sheets.length;
    for (const sheet of book.sheets) {
      const where = `[${book.name}]${sheet.name}`;
      if (!validIndex(sheet.index_1based)) add('reference_coverage', where, 'Invalid sheet index.');
      if (sheet.hierarchical === 1 && sheet.report_tree?.status !== 'exported') add('reference_coverage', where, 'Hierarchical report tree was not exported.');
      if (!isArray(sheet.columns)) { add('reference_coverage', where, 'Missing columns.'); continue; }
      if (sheet.column_count !== sheet.columns.length) add('reference_coverage', where, 'Column count disagrees with inventory.');
      referenceColumns += sheet.columns.length;
      for (const column of sheet.columns) {
        const key = columnKey(book.name, sheet.index_1based, column.name);
        if (originColumns.has(key)) add('duplicate_identity', where, `Duplicate column ${column.name}.`);
        originColumns.set(key, { book, sheet, column });
        if (!validIndex(column.index_1based) || !Number.isSafeInteger(column.rows_reported) || column.rows_reported < 0) add('reference_coverage', where, 'Invalid column index or row count.');
        else expectedReferenceCells += column.rows_reported;
        for (const channelName of ['variant', 'numeric', 'text']) {
          const channel = column.channels?.[channelName];
          const empty = channel?.status === 'empty_column' || (attached && channel?.status === 'empty_active_range');
          if (!channel || (channel.status !== 'ok' && !empty) || channel.count !== column.rows_reported || (empty && column.rows_reported !== 0)) {
            add('reference_channel', `${where}!${column.name}`, `${channelName} channel is incomplete.`);
          }
        }
      }
    }
  }
  for (const [field, actual] of Object.entries({ workbooks: inventory.workbooks.length, worksheets: referenceSheets, columns: referenceColumns, cells: cells.length })) {
    if (manifest.counts?.[field] !== actual) add('reference_coverage', 'project', `Manifest ${field} differs from exported inventory.`, { claimed: manifest.counts?.[field], actual });
  }
  if (expectedReferenceCells !== cells.length) add('reference_coverage', 'project', 'Cell count does not equal summed column row counts.', { expected: expectedReferenceCells, actual: cells.length });
  const cellMap = makeMap(cells, (c) => rowKey(c.book, c.sheet_index_1based, c.column, c.row_1based), 'Origin cells');
  for (const cell of cells) {
    const descriptor = originColumns.get(columnKey(cell.book, cell.sheet_index_1based, cell.column));
    if (!descriptor || !validIndex(cell.row_1based) || cell.row_1based > descriptor.column.rows_reported ||
        cell.column_index_1based !== descriptor.column.index_1based || cell.book_index_1based !== descriptor.book.index_1based || cell.sheet !== descriptor.sheet.name) {
      add('reference_coverage', rowKey(cell.book, cell.sheet_index_1based, cell.column, cell.row_1based), 'Cell identity/row lies outside its declared inventory.');
    }
  }
  for (const bookName of originBooks.keys()) if (!macBooks.has(bookName)) add('missing_mac_workbook', bookName, 'Workbook present in Origin but not recovered on Mac.');

  const compareCell = (m, w, where) => {
    if (!w) { add('missing_reference_row', where, 'No exported Origin row.'); return; }
    report.counts.compared_cells++;
    for (const channel of ['variant', 'numeric', 'text']) {
      if (!w[channel] || ['unavailable', 'com_error', 'unsupported_com_value'].includes(w[channel].kind)) {
        add('reference_cell_unavailable', where, `Origin ${channel} observation is unavailable.`, { origin: w[channel] });
        return;
      }
    }
    const rawReference = w.text?.kind === 'text' && /^(cell:\/\/|embedding:)/.test(w.text.value);
    const classifiedReference = ['linked_cell', 'embedded_reference', 'embedded_object_reference'].includes(w.classification);
    if (classifiedReference && !rawReference) {
      add('reference_channel', where, 'Origin reference classification has no raw reference observation.');
      return;
    }
    if (rawReference && m.status !== 'reference') {
      add('unrepresented_reference', where, 'Origin stores a reference here; a resolved number/text alone does not preserve that reference.', { mac: m, origin_reference: w.text.value });
      return;
    }
    if (m.status === 'unresolved') { add('unresolved_mac_value', where, 'Mac value is explicitly unresolved.', { evidence: m.evidence, origin: w.variant }); return; }
    let storedReferenceResult = false;
    if (m.status === 'reference') {
      if (w.text?.kind === 'text' && w.text.value === m.stored_value) report.counts.raw_reference_matches++;
      else add('value_mismatch', where, 'Stored reference differs from Origin TEXT channel.', { mac: m.stored_value, origin: w.text });
      const result = m.stored_result;
      if (m.evaluation_status !== 'stored-result' || !result || result.status !== 'stored-result' || !['number', 'text', 'missing'].includes(result.kind)) {
        add('unevaluated_mac_reference', where, 'Raw reference is retained but its displayed/evaluated result has not been decoded on Mac.', { raw: m.stored_value, origin_evaluated: w.variant });
        return;
      }
      if (!validStoredReferenceResult(m, mac.source.bytes)) {
        add('invalid_mac_manifest', where, 'Stored result and its preserved source text disagree.'); return;
      }
      storedReferenceResult = true;
      m = { ...m, status: result.kind, stored_value: result.value, ieee754_le: m.evaluated_ieee754_le };
    }
    if (m.status === 'number') {
      const n = w.numeric;
      if (n?.kind !== 'number' || typeof n.decimal !== 'string' || w.variant.kind !== 'number' || typeof w.variant.decimal !== 'string') {
        add('value_mismatch', where, 'Origin NUMERIC and VARIANT observations must both be numbers for a Mac numeric cell.', { mac: m, origin_numeric: n, origin_variant: w.variant }); return;
      }
      const expectedHex = /^[0-9a-f]{16}$/i.test(n.ieee754_le ?? '') ? n.ieee754_le.toLowerCase() : null;
      const value = expectedHex ? Buffer.from(expectedHex, 'hex').readDoubleLE() : NaN;
      const decimalValue = Number(n.decimal);
      // IEEE754 is authoritative. JSON/.NET formatting may render negative zero
      // as "0"; retain and compare its sign bit from the byte channel.
      if (!expectedHex || !Number.isFinite(value) || !Number.isFinite(decimalValue) ||
          (numericHex(decimalValue) !== expectedHex && !(decimalValue === 0 && value === 0))) {
        add('reference_numeric_precision', where, 'Origin number lacks consistent IEEE754/G17 evidence.', { origin: n }); return;
      }
      const macValue = /^[0-9a-f]{16}$/i.test(m.ieee754_le ?? '') ? Buffer.from(m.ieee754_le, 'hex').readDoubleLE() : NaN;
      if (typeof m.stored_value !== 'number' || !Number.isFinite(macValue) || !Number.isFinite(m.stored_value) ||
          (numericHex(m.stored_value) !== m.ieee754_le && !(m.stored_value === 0 && macValue === 0))) {
        add('invalid_mac_manifest', where, 'Mac numeric value and its IEEE754 evidence disagree.'); return;
      }
      const variantValue = Number(w.variant.decimal);
      const variantHex = /^[0-9a-f]{16}$/i.test(w.variant.ieee754_le ?? '') ? w.variant.ieee754_le.toLowerCase() : null;
      // Numeric VARIANT integers may lack floating-point bytes. Only exact safe
      // integers may be compared that way; all floating values need byte evidence.
      const variantHasExactDecimal = !variantHex && /^-?(0|[1-9][0-9]*)$/.test(w.variant.decimal) && Number.isSafeInteger(variantValue);
      const observedVariantHex = variantHex ?? (variantHasExactDecimal ? numericHex(variantValue) : null);
      if (!Number.isFinite(variantValue) || !observedVariantHex ||
          (variantHex && numericHex(variantValue) !== variantHex && !(variantValue === 0 && Buffer.from(variantHex, 'hex').readDoubleLE() === 0)) || observedVariantHex !== expectedHex) {
        add('reference_channel', where, 'Origin VARIANT and NUMERIC observations disagree or cannot be checked exactly.', { numeric: n, variant: w.variant });
        return;
      }
      if (m.ieee754_le === expectedHex) report.counts.exact_numbers++;
      else if ((absoluteTolerance || relativeTolerance) && Math.abs(macValue - value) <= absoluteTolerance + relativeTolerance * Math.max(Math.abs(value), Math.abs(macValue))) report.counts.tolerance_numbers++;
      else add('value_mismatch', where, 'Numeric values differ.', { mac: m, origin: n });
      return;
    }
    if (m.status === 'text') {
      const otherText = storedReferenceResult ? w.numeric : w.text;
      if (otherText?.kind === 'text' && otherText.value === m.stored_value && w.variant?.kind === 'text' && w.variant.value === m.stored_value) report.counts.exact_text++;
      else add('value_mismatch', where, 'Text differs from Origin raw/evaluated text.', { mac: m.stored_value, origin_text: w.text, origin_variant: w.variant });
      return;
    }
    if (m.status === 'missing') {
      if (['origin_missing_sentinel', 'nan'].includes(w.variant?.kind) && ['origin_missing_sentinel', 'nan'].includes(w.numeric?.kind)) report.counts.missing_matches++;
      else add('missing_semantics_unconfirmed', where, 'Blank/missing semantics are not established by these Origin observations.', { mac: m, origin: w });
      return;
    }
    add('invalid_mac_manifest', where, `Unsupported Mac cell status ${m.status}.`);
  };

  for (const book of mac.workbooks) {
    const otherBook = originBooks.get(book.name);
    if (!otherBook) { add('missing_reference_workbook', book.name, 'Mac-recognized workbook has no Origin inventory entry; embedded objects are not silently discarded.'); continue; }
    equalField(book, otherBook, 'long_name', book.name);
    const macSheets = makeMap(book.sheets, (s) => s.index_1based, book.name + ' Mac sheets');
    const otherSheets = makeMap(otherBook.sheets, (s) => s.index_1based, book.name + ' Origin sheets');
    for (const index of otherSheets.keys()) if (!macSheets.has(index)) add('missing_mac_sheet', book.name, `Origin sheet ${index} was not recovered.`);
    for (const sheet of book.sheets) {
      const otherSheet = otherSheets.get(sheet.index_1based), where = `[${book.name}]${sheet.name}`;
      if (!otherSheet) { add('missing_reference_sheet', where, 'No matching Origin worksheet index.'); continue; }
      equalField(sheet, otherSheet, 'name', where);
      if (sheet.column_count !== otherSheet.column_count) add('identity_mismatch', where, 'Column counts differ.', { mac: sheet.column_count, origin: otherSheet.column_count });
      const macColumns = makeMap(sheet.columns, (c) => c.name, where + ' Mac columns');
      const otherColumns = makeMap(otherSheet.columns, (c) => c.name, where + ' Origin columns');
      for (const name of otherColumns.keys()) if (!macColumns.has(name)) add('missing_mac_column', where, `Origin column ${name} was not recovered.`);
      for (const column of sheet.columns) {
        const otherColumn = otherColumns.get(column.name), colWhere = `${where}!${column.name}`;
        if (!otherColumn) { add('missing_reference_column', colWhere, 'Mac column has no matching Origin column.'); continue; }
        if (column.original_index_1based === null || column.original_index_1based !== otherColumn.index_1based) add('identity_mismatch', colWhere, 'Original column order is unknown or differs.', { mac: column.original_index_1based, origin: otherColumn.index_1based });
        const unresolvedFields = new Set(column.source?.unresolvedMetadata ?? []);
        for (const field of ['long_name', 'units', 'comments', 'designation']) {
          const sourceName = field === 'long_name' ? 'longName' : field;
          if (unresolvedFields.has(sourceName)) add('unresolved_mac_metadata', colWhere, `${field} is not decoded.`, { raw: column.source?.rawLabelText });
          else equalField(column, otherColumn, field, colWhere);
        }
        if (column.rows_reported !== otherColumn.rows_reported) add('identity_mismatch', colWhere, 'Active column row counts differ; trailing positions are not filled or dropped.', { mac: column.rows_reported, origin: otherColumn.rows_reported });
        const localRows = makeMap(column.cells, (c) => c.row_1based, colWhere + ' Mac cells');
        if (column.cells.length !== column.rows_reported) add('invalid_mac_manifest', colWhere, 'Mac cell array does not cover its declared rows.');
        const max = Math.max(column.rows_reported, otherColumn.rows_reported);
        for (let row = 1; row <= max; row++) {
          const m = localRows.get(row), w = cellMap.get(rowKey(book.name, sheet.index_1based, column.name, row));
          if (!m) add('missing_mac_row', `${colWhere}[${row}]`, 'Origin row is not represented on Mac.');
          else compareCell(m, w, `${colWhere}[${row}]`);
        }
      }
    }
  }
  return finish();
}

const markdownEscape = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
export function renderComparisonMarkdown(mac, comparison) {
  const lines = ['# OPJU 与 Windows Origin 数据核对', '',
    `- 状态：**${comparison.passed ? '仅本报告明确的数据范围通过' : '未通过 / 尚未完成'}**（${comparison.status}）`,
    `- 原文件 SHA-256：\`${mac.source.sha256}\``, `- 解析器 SHA-256：\`${mac.parser.sha256}\``,
    `- 已识别：${mac.counts.workbooks} 工作簿、${mac.counts.worksheets} 工作表、${mac.counts.columns} 列；${mac.counts.numeric} 数值、${mac.counts.text} 普通文本、${mac.counts.missing} 已解码空/缺失位置。`,
    `- 明确未解码：${mac.counts.unresolved} 个位置；${mac.counts.references} 个原始引用中，${mac.counts.stored_reference_results ?? 0} 个已读取保存结果，${mac.counts.references - (mac.counts.stored_reference_results ?? 0)} 个尚未恢复结果；另有 ${mac.counts.unresolved_metadata} 个未解析列属性。`,
    '- 未解析不是零，也不是已确认的原始空白；引用原文不等于分析结果。',
    `- 数值比较：${comparison.policy.numeric}；绝对容差 ${comparison.policy.absoluteTolerance}，相对容差 ${comparison.policy.relativeTolerance}。`,
    '- 本报告不证明数值显示格式、公式/掩码、图形样式或 OPJU 可逆写回。', '', '## 未解析位置', '',
    '| 工作簿 / 工作表 / 列 | 行（1 基） | 原字节位置 | 原字节（十六进制） | 原因 |', '|---|---:|---:|---|---|'];
  for (const book of mac.workbooks) for (const sheet of book.sheets) for (const column of sheet.columns) {
    for (const range of column.source.unresolvedRanges) {
      lines.push(`| ${markdownEscape(`[${book.name}]${sheet.name}!${column.name}`)} | ${range.startRow + 1}–${range.startRow + range.rowCount} | ${range.sourceOffset} | \`${range.rawBytesHex}${range.rawBytesTruncated ? '…' : ''}\` | ${markdownEscape(range.reason)} |`);
    }
  }
  lines.push('', '## 核对差异与阻塞', '', '| 位置 | 分类 | 说明 |', '|---|---|---|');
  for (const issue of comparison.issues) lines.push(`| ${markdownEscape(issue.location)} | ${issue.category} | ${markdownEscape(issue.message)} |`);
  if (!comparison.issues.length) lines.push('| 全部声明范围 | 通过 | 所有检查通过；范围外能力仍未验证。 |');
  lines.push('', '## 尚未验证的范围', '');
  for (const item of comparison.not_verified) lines.push(`- ${markdownEscape(item)}`);
  lines.push('', '逐格原值、IEEE754 位模式、原始引用及完整差异详情见相邻 JSON 文件。', '');
  return lines.join('\n');
}

function writeAtomic(path, text) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try { writeFileSync(temporary, text, { flag: 'wx' }); renameSync(temporary, path); }
  finally { rmSync(temporary, { force: true }); }
}

function main(args) {
  const options = new Map();
  for (let i = 0; i < args.length; i += 2) {
    if (!['--source', '--output', '--origin-run', '--expected-sha256', '--absolute-tolerance', '--relative-tolerance'].includes(args[i]) || !args[i + 1]) throw new Error(`Invalid argument ${args[i]}`);
    options.set(args[i], args[i + 1]);
  }
  if (!options.has('--source') || !options.has('--output')) throw new Error('Required: --source file.opju --output report-directory [--origin-run directory]');
  const source = resolve(options.get('--source')), output = resolve(options.get('--output'));
  if (['mac-manifest.json', 'comparison.json', 'comparison.md'].some((name) => join(output, name) === source)) throw new Error('Source must not be one of the report output files.');
  mkdirSync(output, { recursive: true });
  const writeNonPass = (status, message) => {
    const report = { schema: 'opju-origin-comparison/1', generated_utc: new Date().toISOString(), source_path: source,
      expected_source_sha256: options.get('--expected-sha256') ?? null, status, passed: false,
      issues: [{ category: status === 'running' ? 'comparison_in_progress' : 'execution_failed', location: 'project', message }] };
    writeAtomic(join(output, 'comparison.json'), JSON.stringify(report, null, 2) + '\n');
    writeAtomic(join(output, 'comparison.md'), `# OPJU 与 Windows Origin 数据核对\n\n**未通过 / 尚未完成**（${status}）\n\n${markdownEscape(message)}\n\n前次核对结果已失效，本轮没有数据正确性通过结论。\n`);
  };
  try {
    // Invalidate any previous pass before source I/O or parsing can fail.
    writeNonPass('running', 'New verification started; prior results are not valid for this run.');
    const bytes = readFileSync(source), mac = buildMacManifest(bytes, source);
    if (options.has('--expected-sha256') && options.get('--expected-sha256').toLowerCase() !== mac.source.sha256) throw new Error('Source SHA-256 differs from expected; verification is blocked.');
    let origin = null;
    if (options.has('--origin-run')) {
      try { origin = readOriginRun(resolve(options.get('--origin-run'))); }
      catch (error) {
        origin = { manifest: { schema: 'origin-reference/1', status: 'invalid_reference', issues: [] }, inventory: null, cells: [],
          integrity: { verified: false, reason: error instanceof Error ? error.message : String(error) } };
      }
    }
    const comparison = compareWithOrigin(mac, origin, { absoluteTolerance: Number(options.get('--absolute-tolerance') ?? 0), relativeTolerance: Number(options.get('--relative-tolerance') ?? 0) });
    if (sha256(readFileSync(source)) !== mac.source.sha256) throw new Error('Source changed during reading; verification is blocked.');
    writeAtomic(join(output, 'mac-manifest.json'), JSON.stringify(mac, null, 2) + '\n');
    writeAtomic(join(output, 'comparison.md'), renderComparisonMarkdown(mac, comparison));
    // Publish the machine-readable final state only after all related files exist.
    writeAtomic(join(output, 'comparison.json'), JSON.stringify(comparison, null, 2) + '\n');
    console.log(JSON.stringify({ source_sha256: mac.source.sha256, counts: mac.counts, status: comparison.status, passed: comparison.passed, issues: comparison.issues.length, output }, null, 2));
    process.exitCode = comparison.passed ? 0 : 2;
  } catch (error) {
    writeNonPass('failed', error instanceof Error ? error.message : String(error));
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
