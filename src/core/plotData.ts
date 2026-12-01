import type { AxisConfig, AxisScaleType, CurvePlot, DataColumn, GraphLayer, Workbook } from '../types/origin';
import type { AxisTransform } from './graphGeometry';

export interface PlotPoint {
  rowIdx: number;
  x: number;
  y: number;
  sourceY: number;
  masked: boolean;
  xErr?: number;
  yErr?: number;
}

/** Text categories have explicit row coordinates; mixed columns never turn text into numbers. */
export function categoryLabels(column: DataColumn | undefined, scale: AxisScaleType): (string | null)[] | null {
  if (!column || scale !== 'linear') return null;
  let hasText = false;
  for (const value of column.values) {
    if (value === null || value === '') continue;
    if (typeof value !== 'string') return null;
    if (value.trim()) hasText = true;
  }
  return hasText ? column.values.map(value => typeof value === 'string' && value.trim() ? value : null) : null;
}

export function resolvePlotColumns(curve: CurvePlot, workbooks: Workbook[]) {
  const wb = workbooks.find(book => book.id === curve.workbookId);
  // A broken reference must not silently bind to the first sheet.
  const sh = wb?.sheets.find(sheet => sheet.id === curve.sheetId);
  return { wb, sh,
    xCol: sh?.columns.find(col => col.id === curve.xColId),
    yCol: sh?.columns.find(col => col.id === curve.yColId),
    xErrCol: sh?.columns.find(col => col.id === curve.xErrColId),
    yErrCol: sh?.columns.find(col => col.id === curve.yErrColId),
  };
}

/** One row-pairing rule for preview, renderer, rescale and data reader. */
export function collectCurvePoints(curve: CurvePlot, workbooks: Workbook[], xScale: AxisScaleType, yScale: AxisScaleType): PlotPoint[] {
  const { xCol, yCol, xErrCol, yErrCol } = resolvePlotColumns(curve, workbooks);
  if (!xCol || !yCol || !Number.isFinite(curve.yOffset ?? 0)) return [];
  const labels = categoryLabels(xCol, xScale);
  const masks = new Set([...xCol.maskedRows, ...yCol.maskedRows]);
  const xErrMasks = new Set(xErrCol?.maskedRows), yErrMasks = new Set(yErrCol?.maskedRows);
  const error = (col: DataColumn | undefined, masked: Set<number>, row: number) => {
    const value = col?.values[row];
    return !masked.has(row) && typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const points: PlotPoint[] = [];
  for (let rowIdx = 0; rowIdx < Math.min(xCol.values.length, yCol.values.length); rowIdx++) {
    const x = labels ? labels[rowIdx] === null ? NaN : rowIdx : xCol.values[rowIdx];
    const sourceY = yCol.values[rowIdx];
    if (typeof x !== 'number' || typeof sourceY !== 'number' || !Number.isFinite(x) || !Number.isFinite(sourceY)) continue;
    const y = sourceY + (curve.yOffset ?? 0);
    if (!Number.isFinite(y) || (xScale !== 'linear' && x <= 0) || (yScale !== 'linear' && y <= 0)) continue;
    points.push({ rowIdx, x, y, sourceY, masked: masks.has(rowIdx),
      xErr: labels ? undefined : error(xErrCol, xErrMasks, rowIdx), yErr: error(yErrCol, yErrMasks, rowIdx) });
  }
  return points;
}

type Extent = { min: number; max: number };
const emptyExtent = (): Extent => ({ min: Infinity, max: -Infinity });
const include = (extent: Extent, value: number, scale: AxisScaleType) => {
  if (Number.isFinite(value) && (scale === 'linear' || value > 0)) {
    extent.min = Math.min(extent.min, value); extent.max = Math.max(extent.max, value);
  }
};

/** Keep binary64 data bounds; rounding belongs to tick labels, never to axis domains. */
export function paddedPlotRange(min: number, max: number, scale: AxisScaleType, padding = 0.06): Extent | null {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max || (scale !== 'linear' && min <= 0)) return null;
  let lo: number, hi: number;
  if (scale !== 'linear') {
    const relative = (max - min) / min;
    const span = relative < 0.5 ? Math.log1p(relative) : Math.log(max) - Math.log(min);
    const pad = Math.max(span * padding, span === 0 ? 0.1 : 8 * Number.EPSILON);
    lo = min * Math.exp(-pad); hi = max * Math.exp(pad);
    lo = lo > 0 && Number.isFinite(lo) ? Math.min(lo, min) : min;
    hi = Number.isFinite(hi) ? Math.max(hi, max) : max;
  } else {
    const pad = max > min ? max * padding - min * padding : (Math.abs(min) || 1) * padding;
    lo = min - pad; hi = max + pad;
    if (!Number.isFinite(lo)) lo = min;
    if (!Number.isFinite(hi)) hi = max;
  }
  // Adjacent/subnormal floats may not move under fractional padding.
  if (!(lo < hi)) {
    const delta = Math.max(Math.abs(min) * Number.EPSILON * 2, Number.MIN_VALUE);
    lo = min - delta; hi = max + delta;
    if (!Number.isFinite(lo) || (scale !== 'linear' && lo <= 0)) lo = min;
    if (!Number.isFinite(hi)) hi = max;
  }
  return lo < hi ? { min: lo, max: hi } : null;
}

function applyRange(axis: AxisConfig, extent: Extent): AxisConfig {
  const range = paddedPlotRange(extent.min, extent.max, axis.scale);
  if (!range) {
    // An empty axis has no measured range. Preserve an existing valid viewport;
    // otherwise use an explicit neutral viewport so the project remains valid.
    if (Number.isFinite(axis.min) && Number.isFinite(axis.max) && axis.min < axis.max && (axis.scale === 'linear' || axis.min > 0)) return axis;
    return { ...axis, min: axis.scale === 'linear' ? 0 : 1, max: axis.scale === 'linear' ? 1 : 10,
      majorStep: undefined, axisBreak: undefined };
  }
  const b = axis.axisBreak;
  const axisBreak = b?.enabled && !(range.min < b.from && b.from < b.to && b.to < range.max) ? { ...b, enabled: false } : b;
  return { ...axis, ...range, majorStep: undefined, axisBreak };
}

/** Bounds include only drawable row pairs, errors, fills and offsets, with independent Y axes. */
export function rescalePlotLayer(layer: GraphLayer, workbooks: Workbook[]): GraphLayer {
  if (layer.matrixSourceId) return layer;
  const x = emptyExtent(), y = emptyExtent(), y2 = emptyExtent();
  for (const curve of layer.curves) {
    if (!curve.visible || (curve.useRightY && !layer.y2Axis)) continue;
    const yAxis = curve.useRightY ? layer.y2Axis! : layer.yAxis;
    const targetY = curve.useRightY ? y2 : y;
    const points = collectCurvePoints(curve, workbooks, layer.xAxis.scale, yAxis.scale).filter(p => !p.masked);
    const categorical = categoryLabels(resolvePlotColumns(curve, workbooks).xCol, layer.xAxis.scale);
    for (const point of points) {
      include(x, point.x, layer.xAxis.scale); include(targetY, point.y, yAxis.scale);
      if (point.xErr !== undefined) { include(x, point.x - point.xErr, layer.xAxis.scale); include(x, point.x + point.xErr, layer.xAxis.scale); }
      if (point.yErr !== undefined) { include(targetY, point.y - point.yErr, yAxis.scale); include(targetY, point.y + point.yErr, yAxis.scale); }
    }
    if (points.length && (curve.plotType === 'column' || curve.fillArea || curve.plotType === 'area' || curve.plotType === 'peak_fill')) {
      include(targetY, (curve.fillBaselineY ?? 0) + (curve.yOffset ?? 0), yAxis.scale);
    }
    // Reserve half a real category/nearest-X interval so outer bars are not cropped.
    if (points.length && (categorical || curve.plotType === 'column')) {
      const log = layer.xAxis.scale !== 'linear';
      const positions = [...new Set(points.map(p => log ? Math.log(p.x) : p.x))].sort((a, b) => a - b);
      let step = Infinity;
      for (let i = 1; i < positions.length; i++) step = Math.min(step, positions[i] - positions[i - 1]);
      if (categorical) step = 1;
      if (!Number.isFinite(step)) step = log ? Math.log(2) : 1;
      const left = positions[0] - step / 2, right = positions.at(-1)! + step / 2;
      include(x, log ? Math.exp(left) : left, layer.xAxis.scale);
      include(x, log ? Math.exp(right) : right, layer.xAxis.scale);
    }
  }
  return { ...layer, xAxis: applyRange(layer.xAxis, x), yAxis: applyRange(layer.yAxis, y),
    ...(layer.y2Axis ? { y2Axis: applyRange(layer.y2Axis, y2) } : {}) };
}

export function barGroupWidth(pixels: number[], viewportWidth: number, widthPct = 68): number {
  const positions = [...new Set(pixels.filter(Number.isFinite))].sort((a, b) => a - b);
  let spacing = Infinity;
  for (let i = 1; i < positions.length; i++) spacing = Math.min(spacing, positions[i] - positions[i - 1]);
  if (!Number.isFinite(spacing)) spacing = viewportWidth / 2;
  return Math.max(0, Math.min(spacing, viewportWidth) * Math.max(0, Math.min(100, widthPct)) / 100);
}

/** Error intervals are clipped to valid axis pieces, keeping a positive log-side arm visible. */
export function errorBarSegments(axis: AxisConfig, transform: AxisTransform, center: number, error: number) {
  if (!Number.isFinite(center) || !Number.isFinite(error) || error <= 0) return [];
  const lower = center - error, upper = center + error;
  const b = axis.axisBreak;
  const domains = b?.enabled ? [[axis.min, b.from], [b.to, axis.max]] : [[axis.min, axis.max]];
  return domains.flatMap(([min, max]) => {
    const from = Math.max(lower, min), to = Math.min(upper, max);
    if (from > to) return [];
    const start = transform.forward(from), end = transform.forward(to);
    return Number.isFinite(start) && Number.isFinite(end)
      ? [{ start, end, capStart: from === lower, capEnd: to === upper }] : [];
  });
}
