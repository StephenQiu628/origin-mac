import type { AxisConfig } from '../types/origin';

export interface AxisTransform {
  forward(value: number): number;
  invert(pixel: number): number;
  /** -1 denotes an invalid/omitted value; a break has visible segments 0 and 1. */
  segment(value: number): number;
  gap: { start: number; end: number; center: number } | null;
}

const finite = Number.isFinite;

function linearFraction(value: number, min: number, max: number): number {
  const span = max - min;
  return finite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
}

function logDifference(value: number, reference: number): number {
  const relative = (value - reference) / reference;
  return Math.abs(relative) < 0.5 ? Math.log1p(relative) : Math.log(value) - Math.log(reference);
}

function validAxis(axis: AxisConfig): boolean {
  return finite(axis.min) && finite(axis.max) && axis.min < axis.max
    && (axis.scale === 'linear' || ((axis.scale === 'log10' || axis.scale === 'ln') && axis.min > 0));
}

function validBreak(axis: AxisConfig): boolean {
  const b = axis.axisBreak;
  return !!b?.enabled && finite(b.from) && finite(b.to) && finite(b.positionPct)
    && axis.min < b.from && b.from < b.to && b.to < axis.max && b.positionPct > 0 && b.positionPct < 100;
}

/** All bounds are data bounds, including positive values below 1e-12 and narrow logs. */
export function createAxisTransform(axis: AxisConfig, pxStart: number, pxEnd: number): AxisTransform {
  const invalid = { forward: () => NaN, invert: () => NaN, segment: () => -1, gap: null };
  if (!validAxis(axis) || !finite(pxStart) || !finite(pxEnd) || pxStart === pxEnd
    || (axis.axisBreak?.enabled && !validBreak(axis))) return invalid;
  const logarithmic = axis.scale !== 'linear';
  const fraction = (value: number, min: number, max: number) => logarithmic
    ? logDifference(value, min) / logDifference(max, min) : linearFraction(value, min, max);
  const interpolate = (t: number, min: number, max: number) => {
    if (t === 0) return min;
    if (t === 1) return max;
    if (!logarithmic) return min * (1 - t) + max * t;
    const step = t * logDifference(max, min);
    return Math.abs(step) < 600 ? min * Math.exp(step) : Math.exp(Math.log(min) + step);
  };
  const pixel = (t: number) => pxStart + (axis.reversed ? 1 - t : t) * (pxEnd - pxStart);
  const b = validBreak(axis) ? axis.axisBreak! : null;
  const split = b ? b.positionPct / 100 : 0;
  // Keep the requested break center even when it is close to an axis endpoint.
  const halfGap = Math.min(0.025, split / 2, (1 - split) / 2);
  const left = split - halfGap, right = split + halfGap;
  const segment = (value: number): number => {
    if (!finite(value) || (logarithmic && value <= 0)) return -1;
    if (!b) return 0;
    return value <= b.from ? 0 : value >= b.to ? 1 : -1;
  };
  const forward = (value: number): number => {
    const side = segment(value);
    if (side < 0) return NaN;
    const t = !b ? fraction(value, axis.min, axis.max)
      : side === 0 ? fraction(value, axis.min, b.from) * left
        : right + fraction(value, b.to, axis.max) * (1 - right);
    return pixel(t);
  };
  const invert = (px: number): number => {
    if (!finite(px)) return NaN;
    let t = (px - pxStart) / (pxEnd - pxStart);
    if (axis.reversed) t = 1 - t;
    if (!b) return interpolate(t, axis.min, axis.max);
    // Recover exact endpoints after screen-coordinate subtraction roundoff.
    const tolerance = 8 * Number.EPSILON;
    if (Math.abs(t - left) <= tolerance) return b.from;
    if (Math.abs(t - right) <= tolerance) return b.to;
    if (t > left && t < right) return NaN;
    return t <= left ? interpolate(t / left, axis.min, b.from)
      : interpolate((t - right) / (1 - right), b.to, axis.max);
  };
  return {
    forward, invert, segment,
    gap: b ? { start: Math.min(pixel(left), pixel(right)), end: Math.max(pixel(left), pixel(right)), center: pixel(split) } : null,
  };
}

/** Screen intervals for clipping fills/error bars without painting a break's gap. */
export function visibleAxisIntervals(transform: AxisTransform, start: number, end: number): [number, number][] {
  const lo = Math.min(start, end), hi = Math.max(start, end);
  return transform.gap ? [[lo, transform.gap.start], [transform.gap.end, hi]] : [[lo, hi]];
}

export interface MappedPoint { x: number; y: number; rawX: number; rawY: number; rowIdx: number }

/** Preserve missing/masked row gaps and also split direct jumps across either break. */
export function splitMappedSegments<T extends MappedPoint>(points: T[], x: AxisTransform, y: AxisTransform): T[][] {
  const segments: T[][] = [];
  let previous: T | undefined;
  for (const point of points) {
    if (!finite(point.x) || !finite(point.y) || x.segment(point.rawX) < 0 || y.segment(point.rawY) < 0) {
      previous = undefined;
      continue;
    }
    if (!previous || previous.rowIdx + 1 !== point.rowIdx
      || x.segment(previous.rawX) !== x.segment(point.rawX)
      || y.segment(previous.rawY) !== y.segment(point.rawY)) segments.push([point]);
    else segments[segments.length - 1].push(point);
    previous = point;
  }
  return segments;
}

function niceStep(min: number, max: number, count = 5): number {
  const raw = max / count - min / count;
  if (!(raw > 0)) return Number.MIN_VALUE;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  if (magnitude === 0) return Number.MIN_VALUE;
  const normalized = raw / magnitude;
  return (normalized < 1.5 ? 1 : normalized < 3.2 ? 2 : normalized < 7 ? 5 : 10) * magnitude;
}

function linearTicks(min: number, max: number, requestedStep: number | undefined, minorCount: number) {
  let step = requestedStep && finite(requestedStep) && requestedStep > 0 ? requestedStep : niceStep(min, max);
  // A tiny manual step must never lock the renderer in a non-advancing loop.
  const intervals = (max / step - min / step);
  if (!finite(intervals) || intervals > 200) step = niceStep(min, max, 100);
  if (!(step > 0) || !finite(step)) return { majors: [min, max], minors: [] };
  const quotient = min / step;
  const first = Math.abs(quotient) < 1e15 ? Math.ceil(quotient) * step : min;
  const majors: number[] = [], minors: number[] = [];
  for (let i = 0; i <= 202; i++) {
    const value = first + i * step;
    if (value > max) break;
    if (value >= min && finite(value)) majors.push(value === 0 ? 0 : value);
  }
  for (let i = -1; i <= 202 && minors.length < 2000; i++) {
    const anchor = first + i * step;
    if (anchor > max) break;
    for (let j = 1; j <= minorCount; j++) {
      const value = anchor + j / (minorCount + 1) * step;
      if (value > min && value < max && finite(value)) minors.push(value);
    }
  }
  return { majors: [...new Set(majors)], minors: [...new Set(minors)] };
}

/** Finite ticks in the actual domain; narrow log ranges get useful in-range labels. */
export function generateTicks(axis: AxisConfig): { majors: number[]; minors: number[] } {
  if (!validAxis(axis) || (axis.axisBreak?.enabled && !validBreak(axis))) return { majors: [], minors: [] };
  const minorCount = finite(axis.minorTicks) ? Math.max(0, Math.min(20, Math.floor(axis.minorTicks))) : 0;
  let ticks: { majors: number[]; minors: number[] };
  if (axis.scale === 'linear') ticks = linearTicks(axis.min, axis.max, axis.majorStep, minorCount);
  else {
    const base = axis.scale === 'log10' ? 10 : Math.E;
    const logBase = Math.log(base);
    const from = Math.floor(Math.log(axis.min) / logBase), to = Math.ceil(Math.log(axis.max) / logBase);
    const majors: number[] = [], minors: number[] = [];
    const stride = Math.max(1, Math.ceil((to - from) / 200));
    for (let exponent = from; exponent <= to; exponent += stride) {
      const value = base ** exponent;
      if (finite(value) && value >= axis.min && value <= axis.max) majors.push(value);
      if (stride === 1) for (let j = 1; j <= minorCount; j++) {
        const minor = axis.scale === 'log10' && minorCount === 8
          ? value * (j + 1) : Math.exp((exponent + j / (minorCount + 1)) * logBase);
        if (finite(minor) && minor > axis.min && minor < axis.max && minors.length < 2000) minors.push(minor);
      }
    }
    ticks = majors.length >= 2 ? { majors, minors } : linearTicks(axis.min, axis.max, undefined, minorCount);
  }
  const transform = createAxisTransform(axis, 0, 1);
  const keep = (values: number[]) => [...new Set(values.filter((value) =>
    finite(value) && value >= axis.min && value <= axis.max && transform.segment(value) >= 0))];
  const majors = keep(ticks.majors), majorSet = new Set(majors);
  return { majors, minors: keep(ticks.minors).filter((value) => !majorSet.has(value)) };
}
