import test from 'node:test';
import assert from 'node:assert/strict';
import type { AxisConfig } from '../src/types/origin.ts';
import { createAxisTransform, generateTicks, splitMappedSegments, visibleAxisIntervals } from '../src/core/graphGeometry.ts';

const axis = (overrides: Partial<AxisConfig> = {}): AxisConfig => ({
  title: 'axis', scale: 'linear', min: 0, max: 10, autoRange: false,
  minorTicks: 8, showLine: true, showOppositeLine: true, tickDir: 'in', oppositeTickDir: 'in',
  showLabels: true, showMajorGrid: false, showMinorGrid: false, lineWidth: 1, color: '#000', tickFormat: 'auto',
  ...overrides,
});
const near = (actual: number, expected: number, relative = 1e-12) =>
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= relative * Math.max(Math.abs(expected), Number.MIN_VALUE), `${actual} != ${expected}`);

test('linear, ln and log10 transforms use actual bounds in both pixel directions and reversed axes', () => {
  for (const scale of ['linear', 'ln', 'log10'] as const) for (const reversed of [false, true]) {
    for (const [start, end] of [[10, 510], [510, 10]]) {
      const transform = createAxisTransform(axis({ scale, min: 2, max: 3, reversed }), start, end);
      assert.equal(transform.forward(2), reversed ? end : start);
      assert.equal(transform.forward(3), reversed ? start : end);
      for (const value of [2, 2.01, 2.25, 2.7, 3]) near(transform.invert(transform.forward(value)), value);
    }
  }
});

test('narrow logarithmic domains below 1e-12 are not clamped or expanded to a decade', () => {
  for (const scale of ['ln', 'log10'] as const) {
    const transform = createAxisTransform(axis({ scale, min: 2e-18, max: 3e-18 }), 0, 600);
    near(transform.forward(2.5e-18), Math.log(1.25) / Math.log(1.5) * 600);
    assert.equal(transform.forward(3e-18), 600);
    for (const value of [2e-18, 2.25e-18, 2.99e-18, 3e-18]) near(transform.invert(transform.forward(value)), value);
    assert.ok(Number.isNaN(transform.forward(0)));
    assert.ok(Number.isNaN(transform.forward(-1)));
  }
});

test('log inverse handles many decades without intermediate exponential overflow', () => {
  const transform = createAxisTransform(axis({ scale: 'log10', min: 1e-300, max: 1e300 }), 0, 1000);
  near(transform.invert(500), 1, 2e-12);
  for (const value of [1e-300, 1e-200, 1, 1e200, 1e300]) near(transform.invert(transform.forward(value)), value, 2e-12);
});

test('broken axes invert both pieces, reject omitted values and invert their blank gap to NaN', () => {
  for (const scale of ['linear', 'ln', 'log10'] as const) for (const reversed of [false, true]) {
    const config = axis({ scale, min: 1, max: 100, reversed, axisBreak: { enabled: true, from: 5, to: 50, positionPct: 30 } });
    const transform = createAxisTransform(config, 600, 100);
    for (const value of [1, 2, 5, 50, 75, 100]) near(transform.invert(transform.forward(value)), value);
    assert.ok(Number.isNaN(transform.forward(10)));
    assert.ok(Number.isNaN(transform.invert(transform.gap!.center)));
    assert.equal(transform.segment(5), 0); assert.equal(transform.segment(50), 1);
    assert.equal(transform.gap!.center, reversed ? 250 : 450);
    const intervals = visibleAxisIntervals(transform, 600, 100);
    assert.equal(intervals[0][0], 100); assert.equal(intervals[1][1], 600);
    assert.ok(intervals[0][1] < intervals[1][0]);
  }
});

test('curve segments retain original row gaps and split consecutive rows crossing either break', () => {
  const x = createAxisTransform(axis({ axisBreak: { enabled: true, from: 3, to: 7, positionPct: 50 } }), 0, 100);
  const y = createAxisTransform(axis(), 100, 0);
  const points = [
    { rawX: 1, rawY: 1, rowIdx: 0 }, { rawX: 2, rawY: 2, rowIdx: 1 },
    { rawX: 8, rawY: 8, rowIdx: 2 }, { rawX: 9, rawY: 9, rowIdx: 4 },
    { rawX: 5, rawY: 5, rowIdx: 5 }, { rawX: 10, rawY: 10, rowIdx: 6 },
  ].map(p => ({ ...p, x: x.forward(p.rawX), y: y.forward(p.rawY) }));
  assert.deepEqual(splitMappedSegments(points, x, y).map(segment => segment.map(p => p.rowIdx)), [[0, 1], [2], [4], [6]]);
  const yBreak = createAxisTransform(axis({ axisBreak: { enabled: true, from: 3, to: 7, positionPct: 50 } }), 100, 0);
  const xPlain = createAxisTransform(axis(), 0, 100);
  assert.equal(splitMappedSegments(points.slice(0, 3).map(p => ({ ...p, x: xPlain.forward(p.rawX), y: yBreak.forward(p.rawY) })), xPlain, yBreak).length, 2);
});

test('log ticks cover small and narrow domains with finite in-range unique values', () => {
  for (const scale of ['log10', 'ln'] as const) for (const [min, max] of [[1e-18, 1e-16], [2e-18, 3e-18], [1.001, 1.009]]) {
    const ticks = generateTicks(axis({ scale, min, max }));
    assert.ok(ticks.majors.length >= 2, `${scale} ${min}..${max}`);
    assert.ok([...ticks.majors, ...ticks.minors].every(value => Number.isFinite(value) && value >= min && value <= max));
    assert.equal(new Set(ticks.majors).size, ticks.majors.length);
  }
  assert.deepEqual(generateTicks(axis({ scale: 'log10', min: 1e-18, max: 1e-16 })).majors, [1e-18, 1e-17, 1e-16]);
});

test('break ticks omit hidden values and pathological manual steps remain bounded', () => {
  const config = axis({ axisBreak: { enabled: true, from: 3, to: 7, positionPct: 50 }, majorStep: 1e-300 });
  const ticks = generateTicks(config);
  assert.ok(ticks.majors.length <= 203 && ticks.minors.length <= 2000);
  assert.ok([...ticks.majors, ...ticks.minors].every(value => value <= 3 || value >= 7));
  const large = generateTicks(axis({ min: 1e8, max: 1e8 + 1, majorStep: 1e-30 }));
  assert.ok(large.majors.length > 1 && large.majors.length <= 203);
});

test('invalid ranges and breaks never invent a valid geometry', () => {
  for (const config of [axis({ min: 1, max: 1 }), axis({ scale: 'log10', min: 0 }), axis({ max: Infinity }),
    axis({ axisBreak: { enabled: true, from: 7, to: 3, positionPct: 50 } })]) {
    const transform = createAxisTransform(config, 0, 100);
    assert.ok(Number.isNaN(transform.forward(1)) && Number.isNaN(transform.invert(50)));
    assert.deepEqual(generateTicks(config), { majors: [], minors: [] });
  }
});
