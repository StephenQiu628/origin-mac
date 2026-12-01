/** Read-only numerical smoke test on the hash-verified research sample.
 * Run: node tests/pebaMathCheck.ts [path/to/sample.opju]
 * This is NOT an Origin truth comparison; unresolved data are excluded as paired
 * original rows, never filled with zero. Units and X/Y bindings remain tentative.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { runLevenbergMarquardtFit, runMultiPeakDeconvolution } from '../src/core/mathEngine.ts';

// The production parser uses bundler-style extensionless imports. Keep this
// resolver local to this validation process; no production loader/dependency changes.
registerHooks({ resolve(specifier, context, nextResolve) {
  try { return nextResolve(specifier, context); }
  catch (error) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/.test(specifier)) return nextResolve(`${specifier}.ts`, context);
    throw error;
  }
} });
const { recoverOpjuDatasets } = await import('../src/core/opjuParser.ts');
const path = process.argv[2] || new URL('../validation/fixtures/peba-original.opju', import.meta.url);
const bytes = readFileSync(path);
const sha256 = createHash('sha256').update(bytes).digest('hex');
assert.equal(sha256, '0b74bbf99a8cde0f8356ceb8c41423bd6b536839a6488b06bc9428ffd568ccf8');
const datasets = recoverOpjuDatasets(bytes);
const reports = [];
for (const [xName, yName] of [['Book1_A', 'Book1_B'], ['Book1_C', 'Book1_D']]) {
  const xColumn = datasets.find((column) => column.rawName === xName)!;
  const yColumn = datasets.find((column) => column.rawName === yName)!;
  assert.ok(xColumn && yColumn);
  const rows: number[] = [], xs: number[] = [], ys: number[] = [];
  for (let row = 0; row < yColumn.values.length; row++) {
    const x = xColumn.values[row], y = yColumn.values[row];
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) {
      rows.push(row); xs.push(x); ys.push(y);
    }
  }
  const decay = runLevenbergMarquardtFit(xs, ys, 'ExpDec3', { logSpaceSample: true });
  assert.ok(decay.params.every(Number.isFinite), 'Overflowing time constants must not be reported');
  if (decay.status === 'singular') assert.equal(decay.converged, false);
  const spectrum = runMultiPeakDeconvolution(xs, ys, { baselineMode: 'none', shape: 'log_gaussian', maxPeaks: 3 });
  assert.ok(spectrum.envelopeY.every(Number.isFinite));
  assert.equal(spectrum.areaCoordinate, 'log10_x');
  const max = Math.max(...ys), maxIndex = ys.indexOf(max);
  assert.ok(maxIndex > 0 && maxIndex < ys.length - 1, 'Recovered sample has an interior peak, not simple positive-amplitude decay');
  reports.push({ tentativeColumns: [xName, yName], totalRows: yColumn.values.length,
    pairedKnownRows: rows.length, unresolvedRows: yColumn.unresolvedRows.length,
    peak: { originalRow: rows[maxIndex], x: xs[maxIndex], y: max },
    decayAttempt: { status: decay.status, rSquare: decay.rSquare, params: decay.params },
    exploratoryLogGaussian: { status: spectrum.status, rSquare: spectrum.rSquare,
      areaCoordinate: spectrum.areaCoordinate,
      peaks: spectrum.peaks.map(({ center, area, areaPercent }) => ({ center, area, areaPercent })) },
  });
}
console.log(JSON.stringify({ sha256,
  scope: 'Partial recovered values only; no independent Origin readback. Tentative column pairing and units. Model-integrated areas include gaps and are not validated spin or mass fractions.',
  reports }, null, 2));
