import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAlignedSignalSeries,
  evaluateWorksheetColumnFormula,
  safeEvalCustom,
} from '../src/core/mathEngine.ts';
import { parseEditedCellValue, parseTabularCellValue, formatCsvCell } from '../src/core/cellEditing.ts';
import { createAxisTransform } from '../src/core/axisTransform.ts';
import type { AxisConfig, DataColumn, Worksheet } from '../src/types/origin.ts';

test('cell edits retain unsafe integers and underflowing scientific text exactly', () => {
  for (const text of ['9007199254740993', '-9007199254740993', '1e-999', '-4.2e-999', '1e999']) {
    assert.equal(parseEditedCellValue(text, null, 'Y'), text);
    assert.equal(parseTabularCellValue(text), text);
  }
  assert.equal(parseTabularCellValue('  label  ', 'Label'), '  label  ');
});

test('comparisons and boolean expressions never turn missing cells into real zeros or ones', () => {
  const column: DataColumn = { id: 'A', shortName: 'A', longName: '', units: '', comments: '', parameters: [],
    formula: '', designation: 'Y', values: [null, 2], maskedRows: [] };
  const sheet: Worksheet = { id: 's', name: 's', columns: [column] };
  for (const expression of ['col(A)>0', '!col(A)', 'col(A)&&1', '1&&col(A)', '0||col(A)']) {
    assert.equal(evaluateWorksheetColumnFormula(sheet, expression)[0], null);
  }
});

test('cell editing preserves decimals, scientific notation, leading-zero text IDs, and null vs empty string', () => {
  assert.equal(parseEditedCellValue('1.05', null, 'Y'), 1.05);
  assert.equal(parseEditedCellValue('-5.25', null, 'Y'), -5.25);
  assert.equal(parseEditedCellValue('1e-3', null, 'Y'), 0.001);
  assert.equal(parseEditedCellValue('0', null, 'Y'), 0);
  assert.equal(parseEditedCellValue('0.05', null, 'Y'), 0.05);
  assert.equal(parseEditedCellValue('001', null, 'Y'), '001');
  assert.equal(parseEditedCellValue('-007', null, 'Y'), '-007');
  assert.equal(parseEditedCellValue('123', null, 'Label'), '123');
  assert.equal(parseEditedCellValue('', 42, 'Y'), null);
  assert.equal(parseEditedCellValue('', '', 'Y'), '');
  assert.equal(parseTabularCellValue('001', 'Y'), '001');
  assert.equal(parseTabularCellValue('--', 'Y'), null);
  assert.equal(formatCsvCell('a, "b"'), '"a, ""b"""');
});

test('F(x)= column formula preserves null missing values without coercing to 0 and computes accurate aggregates', () => {
  const sheet: Worksheet = {
    id: 'sh1',
    name: 'Sheet1',
    columns: [
      {
        id: 'c1',
        shortName: 'A',
        longName: 'X',
        units: '',
        comments: '',
        parameters: [],
        formula: '',
        designation: 'X',
        values: [1, 2, 3, 4],
        maskedRows: [],
      },
      {
        id: 'c2',
        shortName: 'B',
        longName: 'Y',
        units: '',
        comments: '',
        parameters: [],
        formula: '',
        designation: 'Y',
        values: [10, null, '', 30],
        maskedRows: [],
      },
    ],
  };

  // Row 2 (null) and Row 3 ('') must stay null rather than becoming 0
  const doubled = evaluateWorksheetColumnFormula(sheet, 'col(B) * 2 + 1');
  assert.deepEqual(doubled, [21, null, null, 61]);

  // min(col(B)) must be 10 (not 0!), mean(col(B)) must be 20 (not 10!)
  const normalized = evaluateWorksheetColumnFormula(sheet, '(col(B) - min(col(B))) / (max(col(B)) - min(col(B)))');
  assert.deepEqual(normalized, [0, null, null, 1]);

  const meanCheck = evaluateWorksheetColumnFormula(sheet, 'mean(col(B))');
  assert.deepEqual(meanCheck, [20, 20, 20, 20]);
});

test('formula & custom fit evaluators reject arbitrary JS code execution payloads', () => {
  const sheet: Worksheet = {
    id: 'sh_sec',
    name: 'Sec',
    columns: [
      {
        id: 'c1',
        shortName: 'A',
        longName: 'X',
        units: '',
        comments: '',
        parameters: [],
        formula: '',
        designation: 'X',
        values: [1, 2, 3],
        maskedRows: [],
      },
    ],
  };

  const payloads = [
    '(() => { throw new Error("pwned"); })()',
    'globalThis.process.exit(1)',
    'constructor.constructor("return 42")()',
    'Math.sin(1)',
    'eval("1+1")',
  ];

  for (const payload of payloads) {
    assert.deepEqual(evaluateWorksheetColumnFormula(sheet, payload), []);
    assert.ok(Number.isNaN(safeEvalCustom(2, [1, 2, 3], payload)));
  }

  // Valid mathematical custom fit expressions still evaluate accurately
  assert.ok(Math.abs(safeEvalCustom(2, [3, 0.5, 1], 'a * exp(-b * x) + c') - (3 * Math.exp(-1) + 1)) < 1e-12);
  assert.ok(Math.abs(safeEvalCustom(2, [2, 3, 1], 'a * x^2 + b * x + c') - 15) < 1e-12);
});

test('signal processing preserves row alignment across null cells and skips maskedRows', () => {
  const xCol: DataColumn = {
    id: 'cx',
    shortName: 'A',
    longName: 'X',
    units: '',
    comments: '',
    parameters: [],
    formula: '',
    designation: 'X',
    values: [0, 1, 2, 3, 4, 5],
    maskedRows: [],
  };
  const yCol: DataColumn = {
    id: 'cy',
    shortName: 'B',
    longName: 'Y',
    units: '',
    comments: '',
    parameters: [],
    formula: '',
    designation: 'Y',
    values: [0, 2, null, 1000, 8, 10],
    maskedRows: [3], // row 3 is a masked outlier (1000)
  };

  // Differentiating y = 2x with missing row 2 and masked outlier row 3 should yield slope 2 at valid rows and null at rows 2 & 3
  const diff = computeAlignedSignalSeries(xCol, yCol, 'diff');
  assert.ok(diff);
  assert.equal(diff.values.length, 6);
  assert.equal(diff.values[0], 2);
  assert.equal(diff.values[1], 2);
  assert.equal(diff.values[2], null);
  assert.equal(diff.values[3], null);
  assert.equal(diff.values[4], 2);
  assert.equal(diff.values[5], 2);

  // Normalize max_1 must ignore masked outlier 1000 so max is 10
  const norm = computeAlignedSignalSeries(xCol, yCol, 'normalize', { normMethod: 'max_1' });
  assert.ok(norm);
  assert.deepEqual(norm.values, [0, 0.2, null, null, 0.8, 1]);
});

test('axis transform invert() accurately reverses forward() with axisBreak and reversed/log scales', () => {
  const brokenAxis: AxisConfig = {
    title: 'X',
    scale: 'linear',
    autoRange: false,
    min: 0,
    max: 100,
    minorTicks: 1,
    showLine: true,
    showOppositeLine: true,
    tickDir: 'in',
    oppositeTickDir: 'in',
    showLabels: true,
    showMajorGrid: false,
    showMinorGrid: false,
    lineWidth: 1.5,
    color: '#111',
    tickFormat: 'auto',
    axisBreak: { enabled: true, from: 20, to: 80, positionPct: 45 },
  };

  const tr = createAxisTransform(brokenAxis, 100, 600);
  for (const x of [0, 5, 15, 20, 80, 90, 100]) {
    const px = tr.forward(x);
    const inv = tr.invert(px);
    assert.ok(Math.abs(inv - x) < 1e-9, `expected invert(forward(${x})) ≈ ${x}, got ${inv}`);
  }

  // Reversed broken axis
  const revTr = createAxisTransform({ ...brokenAxis, reversed: true }, 100, 600);
  for (const x of [0, 10, 20, 80, 95, 100]) {
    assert.ok(Math.abs(revTr.invert(revTr.forward(x)) - x) < 1e-9);
  }

  // Ultra-small scientific log10 range (1e-30 .. 1e-24)
  const logAxis: AxisConfig = { ...brokenAxis, scale: 'log10', min: 1e-30, max: 1e-24, axisBreak: undefined };
  const logTr = createAxisTransform(logAxis, 50, 550);
  const sampleVal = 1e-27;
  const invLog = logTr.invert(logTr.forward(sampleVal));
  assert.ok(Math.abs(Math.log10(invLog) - Math.log10(sampleVal)) < 1e-9);
});
