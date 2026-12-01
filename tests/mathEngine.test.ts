import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FIT_MODELS, runLevenbergMarquardtFit as fit, runMultiPeakDeconvolution as peaks,
  computeBaseline, savitzkyGolaySmooth, differentiateSeries, integrateSeries,
  normalizeSeries, processWorksheetSignal, evaluateWorksheetColumnFormula,
} from '../src/core/mathEngine.ts';
import type { DataColumn, Worksheet } from '../src/types/origin.ts';

const near = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} ± ${tolerance}`);
const grid = (start: number, end: number, n: number) => Array.from({ length: n }, (_, i) => start + (end - start) * i / (n - 1));
const column = (id: string, designation: 'X' | 'Y', values: DataColumn['values'], maskedRows: number[] = []): DataColumn => ({
  id, shortName: id, longName: id, units: '', comments: '', parameters: [], formula: '', designation, values, maskedRows,
});
const sheet = (x: DataColumn['values'], y: DataColumn['values'], masked: number[] = []): Worksheet => ({
  id: 'sheet', name: 'test', columns: [column('A', 'X', x), column('B', 'Y', y, masked)],
});

test('OLS parameters, residual variance and covariance match a hand-calculated regression', () => {
  const result = fit([0, 1, 2, 3, 4], [1, 2, 1, 3, 5], 'Linear');
  assert.equal(result.status, 'converged');
  near(result.params[0], 0.6); near(result.params[1], 0.9);
  near(result.rss, 3.1); near(result.reducedChiSq, 3.1 / 3);
  near(result.stdErrors[0], Math.sqrt(3.1 / 3 * 0.6));
  near(result.stdErrors[1], Math.sqrt(3.1 / 3 / 10));
  near(result.rSquare, 1 - 3.1 / 11.2);
});

test('centered OLS handles a large X offset and quadratic/cubic coefficients', () => {
  const xs = grid(1e9, 1e9 + 100, 101);
  const line = fit(xs, xs.map((x) => 4 + 0.25 * x), 'Linear');
  near(line.params[0], 4, 1e-4); near(line.params[1], 0.25, 1e-12);
  for (const [model, p] of [['Poly2', [3, -2, 0.5]], ['Poly3', [3, -2, 0.5, 0.2]]] as const) {
    const x = grid(-4, 4, 51), y = x.map((v) => p.reduce((s, c, j) => s + c * v ** j, 0));
    fit(x, y, model).params.forEach((v, j) => near(v, p[j]));
  }
});

test('ExpDec3 recovers known amplitudes and positive sorted time constants', () => {
  const xs = grid(0, 50, 251), expected = [0.3, 5, 0.5, 3, 4, 1.5, 15];
  const ys = xs.map((x) => 0.3 + 5 * Math.exp(-x / 0.5) + 3 * Math.exp(-x / 4) + 1.5 * Math.exp(-x / 15));
  const result = fit(xs, ys, 'ExpDec3');
  assert.equal(result.converged, true);
  result.params.forEach((v, i) => near(v, expected[i], 1e-6));
  assert.ok(result.rss < 1e-16);
});

test('ExpDec3 resolves separated scales on a logarithmically sampled time axis', () => {
  const xs = grid(-4, 3, 260).map((x) => 10 ** x), expected = [0.1, 3, 0.02, 2, 1, 1, 100];
  const ys = xs.map((x) => 0.1 + 3 * Math.exp(-x / 0.02) + 2 * Math.exp(-x) + Math.exp(-x / 100));
  const result = fit(xs, ys, 'ExpDec3', { logSpaceSample: true });
  assert.equal(result.converged, true);
  result.params.forEach((v, i) => near(v, expected[i], 1e-5));
});

test('high R² cannot substitute for convergence, and zero iterations means zero iterations', () => {
  const xs = grid(0, 10, 100), ys = xs.map((x) => 1 + 4 * Math.exp(-x / 2));
  const result = fit(xs, ys, 'ExpDec1', { initialParams: [1.01, 4.01, 2.01], maxIter: 0 });
  assert.ok(result.rSquare > 0.99);
  assert.equal(result.converged, false); assert.equal(result.status, 'max_iterations'); assert.equal(result.iterations, 0);
  assert.ok(result.stdErrors.every(Number.isNaN));
});

test('LM does not mistake a large DC offset for convergence of a small signal', () => {
  const xs = grid(0, 100, 101), ys = xs.map((x) => 1e8 + 1e-6 * x);
  const result = fit(xs, ys, 'Linear', { initialParams: [1e8, 0] });
  assert.equal(result.converged, true);
  assert.ok(result.iterations > 1);
  near(result.params[1], 1e-6, 2e-9);
  assert.ok(result.rSquare > 0.99999);
  // Even a few representable ULPs of variation cannot be replaced by a flat fit.
  const tiny = fit(xs, xs.map((x) => 1e8 + 1e-10 * x), 'Linear', { initialParams: [1e8, 0] });
  assert.ok(tiny.params[1] > 0);
  assert.ok(!tiny.converged || tiny.rSquare > 0.99);
});

test('negative R² and undefined constant-response R² are not reported as perfect fits', () => {
  const result = fit([0, 1, 2, 3], [0, 1, 2, 3], 'Linear', { initialParams: [10, 0], fixedMask: [true, true] });
  assert.ok(result.rSquare < 0);
  const constant = fit([0, 1, 2, 3], [1, 1, 1, 1], 'Linear');
  assert.ok(Number.isNaN(constant.rSquare));
});

test('indistinguishable exponential components do not receive finite invented uncertainties', () => {
  const xs = grid(0, 20, 200), p = [1, 2, 3, 4, 3, 1, 3];
  const result = fit(xs, xs.map((x) => 1 + 7 * Math.exp(-x / 3)), 'ExpDec3', { initialParams: p });
  assert.equal(result.status, 'singular'); assert.equal(result.converged, false);
  assert.ok(result.stdErrors.every(Number.isNaN));
});

test('fixed parameters use the free-parameter degrees of freedom', () => {
  const xs = grid(0, 5, 61), ys = xs.map((x, i) => 2 + 3 * Math.exp(-x / 0.8) + 0.001 * Math.sin(i));
  const result = fit(xs, ys, 'ExpDec1', { initialParams: [2, 2, 1], fixedMask: [true, false, false] });
  near(result.params[0], 2); near(result.stdErrors[0], 0);
  assert.equal(result.dof, xs.length - 2); near(result.params[2], 0.8, 0.001);
});

test('invalid domain, malformed data and inadequate degrees of freedom are rejected', () => {
  assert.throws(() => fit([0, 1], [1], 'Linear'));
  assert.throws(() => fit([0, 1, 2], [1, NaN, 3], 'Linear'));
  assert.throws(() => fit([1, 1, 1], [1, 2, 3], 'Linear'));
  assert.throws(() => fit([0, 1, 2], [1, 2, 3], 'ExpDec3'));
  assert.throws(() => fit([0, 1, 2, 3], [1, 2, 3, 4], 'Custom', { customExpr: 'not_a_valid_function(x)' }));
  assert.throws(() => fit([0, 1, 2, 3], [1, 2, 3, 4], 'ExpDec1', { initialParams: [0, 1, -1] }));
  assert.ok(Number.isNaN(FIT_MODELS.Allometric1.evaluate(0, [1, 0.5])));
});

test('Gaussian deconvolution recovers centers, FWHM and analytic area', () => {
  const xs = grid(-10, 10, 401);
  const ys = xs.map((x) => 5 * Math.exp(-0.5 * ((x + 3) / 0.7) ** 2) + 3 * Math.exp(-0.5 * ((x - 2) / 1.1) ** 2));
  const result = peaks(xs, ys, { baselineMode: 'none', shape: 'gaussian', maxPeaks: 2 });
  assert.equal(result.converged, true); assert.equal(result.areaCoordinate, 'x'); assert.equal(result.peaks.length, 2);
  near(result.peaks[0].center, -3, 1e-6); near(result.peaks[1].center, 2, 1e-6);
  near(result.peaks[0].fwhm, 2 * Math.sqrt(2 * Math.log(2)) * 0.7, 1e-6);
  near(result.peaks[0].area, 5 * 0.7 * Math.sqrt(2 * Math.PI), 1e-6);
  near(result.peaks.reduce((s, p) => s + p.areaPercent, 0), 100);
});

test('log Gaussian areas are defined in log10 X, not physical X or assumed spin fractions', () => {
  const u = grid(-3, 3, 601), xs = u.map((v) => 10 ** v);
  const ys = u.map((v) => 4 * Math.exp(-0.5 * ((v + 1) / 0.2) ** 2) + 2 * Math.exp(-0.5 * ((v - 1) / 0.3) ** 2));
  const result = peaks(xs, ys, { baselineMode: 'none', shape: 'log_gaussian', maxPeaks: 2 });
  assert.equal(result.areaCoordinate, 'log10_x'); assert.equal(result.converged, true);
  near(result.peaks[0].center, 0.1, 1e-6); near(result.peaks[1].center, 10, 1e-5);
  near(result.peaks[0].area, 4 * 0.2 * Math.sqrt(2 * Math.PI), 1e-6);
  near(result.peaks[0].areaPercent, 100 * 0.8 / 1.4, 1e-5);
  assert.throws(() => peaks([-1, 0, 1, 2, 3, 4], [0, 1, 3, 1, 0, 0], { baselineMode: 'none', shape: 'log_gaussian', maxPeaks: 1 }));
});

test('Lorentzian finite-interval area matches its antiderivative on a coarse grid', () => {
  const xs = grid(-8, 8, 65), height = 4, center = 0.5, width = 0.8;
  const ys = xs.map((x) => height / (1 + ((x - center) / width) ** 2));
  const result = peaks(xs, ys, { baselineMode: 'none', shape: 'lorentzian', maxPeaks: 1 });
  assert.equal(result.converged, true);
  near(result.peaks[0].area, height * width * (Math.atan((8 - center) / width) - Math.atan((-8 - center) / width)), 1e-6);
  near(result.peaks[0].fwhm, 2 * width, 1e-6);
});

test('peak R² measures original observations, including negative baseline residuals', () => {
  const xs = grid(-5, 5, 101), ys = xs.map((x, i) => 2 * Math.exp(-x * x / 2) + 0.15 * Math.sin(i));
  const result = peaks(xs, ys, { baselineMode: 'none', shape: 'gaussian', maxPeaks: 1 });
  const mean = ys.reduce((s, y) => s + y, 0) / ys.length;
  const rss = ys.reduce((s, y, i) => s + (y - result.envelopeY[i]) ** 2, 0);
  const tss = ys.reduce((s, y) => s + (y - mean) ** 2, 0);
  near(result.rSquare, 1 - rss / tss, 1e-12);
  const stopped = peaks(xs, ys, { baselineMode: 'none', shape: 'gaussian', maxPeaks: 1, maxIter: 0 });
  assert.equal(stopped.converged, false);
});

test('ALS satisfies its weighted penalized least-squares normal equations', () => {
  const xs = grid(0, 1, 151), ys = xs.map((x) => 2 + x + 3 * Math.exp(-(((x - 0.5) / 0.06) ** 2)));
  const baseline = computeBaseline(xs, ys, 'als_smooth');
  // Independent operator application DᵀD verifies the actual ALS objective.
  const penalty = Array(xs.length).fill(0);
  for (let i = 0; i < xs.length - 2; i++) {
    const curvature = baseline[i] - 2 * baseline[i + 1] + baseline[i + 2];
    penalty[i] += curvature; penalty[i + 1] -= 2 * curvature; penalty[i + 2] += curvature;
  }
  for (let i = 0; i < xs.length; i++) {
    const w = ys[i] > baseline[i] ? 0.001 : 0.999;
    near(w * (baseline[i] - ys[i]) + 1e5 * penalty[i], 0, 2e-8);
    near(baseline[i], 2 + xs[i], 0.025);
  }
});

test('SG preserves quadratics at every point including endpoints', () => {
  const ys = grid(0, 20, 21).map((x) => 3 - 2 * x + x * x);
  savitzkyGolaySmooth(ys, 9).forEach((y, i) => near(y, ys[i], 1e-10));
  assert.throws(() => savitzkyGolaySmooth(ys, 8));
});

test('nonuniform three-point derivatives recover a quadratic and trapezoids integrate a line', () => {
  const xs = [0, 0.1, 0.8, 2, 3.7], ys = xs.map((x) => 2 + 3 * x + 4 * x * x);
  differentiateSeries(xs, ys).forEach((v, i) => near(v, 3 + 8 * xs[i]));
  differentiateSeries(xs, xs.map(() => 1e12)).forEach((v) => near(v, 0, 0));
  near(integrateSeries(xs, xs.map((x) => 2 + 3 * x)).totalArea, 2 * 3.7 + 1.5 * 3.7 ** 2);
  assert.throws(() => integrateSeries([0, 1, 1], [1, 2, 3]));
  assert.throws(() => normalizeSeries([0, 1], [0, 0], 'area_1'));
});

test('worksheet signal operations preserve row identity, nulls, masks and segmented derivatives', () => {
  const input = sheet([0, 1, 2, 3, 4, 5, 6], [0, 1, null, 9, 16, 25, 36], [4]);
  const result = processWorksheetSignal(input, 'B', 'diff');
  assert.deepEqual(result.maskedRows, [4]);
  assert.deepEqual(result.values, [1, 1, null, null, null, 11, 11]);
  const normalized = processWorksheetSignal(input, 'B', 'normalize');
  assert.equal(normalized.values.length, 7); assert.equal(normalized.values[2], null); assert.equal(normalized.values[4], null);
  near(normalized.values[6]!, 1);
  assert.throws(() => processWorksheetSignal(input, 'B', 'integrate'));
});

test('worksheet SG rejects irregular X and never invents X from row numbers', () => {
  assert.throws(() => processWorksheetSignal(sheet([1, 2, 4, 8], [1, 2, 3, 4]), 'B', 'smooth'));
  assert.throws(() => processWorksheetSignal({ id: 's', name: 's', columns: [column('B', 'Y', [1, 2, 3])] }, 'B', 'smooth'));
  const input = sheet([0, 1, null, 3], [1, 2, 3, 4]);
  assert.deepEqual(processWorksheetSignal(input, 'B', 'normalize').values, [0.25, 0.5, null, 1]);
});

test('column formulas retain double precision and missing values', () => {
  const exact = 1.2345678901234567;
  const input = sheet([0, 1, 2], [exact, null, 2]);
  assert.deepEqual(evaluateWorksheetColumnFormula(input, 'col(B)'), [exact, null, 2]);
});

test('column formulas correctly substitute negative numbers and reject nonexistent columns', () => {
  const input = sheet([-2, -1, 0, 1, 2], [-3, -2, -1, 0, 1]);
  assert.deepEqual(evaluateWorksheetColumnFormula(input, 'col(A)^2'), [4, 1, 0, 1, 4]);
  assert.deepEqual(evaluateWorksheetColumnFormula(input, 'col(A)-col(B)'), [1, 1, 1, 1, 1]);
  assert.deepEqual(evaluateWorksheetColumnFormula(input, 'min(col(B))^2'), [9, 9, 9, 9, 9]);
  assert.throws(() => evaluateWorksheetColumnFormula(input, 'max(col(MISSING))+1'));
  assert.throws(() => evaluateWorksheetColumnFormula(input, 'col(MISSING)+1'));
  assert.deepEqual(evaluateWorksheetColumnFormula(sheet([0, 1], [null, null]), 'mean(col(B))'), [null, null]);
});
