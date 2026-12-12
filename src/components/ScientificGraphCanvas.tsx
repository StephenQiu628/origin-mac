import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Crosshair,
  Download,
  FileImage,
  Maximize2,
  MousePointer,
  PlusSquare,
  ScanLine,
  ShieldAlert,
  SplitSquareHorizontal,
  SplitSquareVertical,
  Type,
  ZoomIn,
} from 'lucide-react';
import type {
  AxisConfig,
  CanvasToolId,
  CurvePlot,
  GraphAnnotation,
  GraphLayer,
  GraphPage,
  InspectorSelection,
  LineStyleType,
  MatrixBook,
  SymbolShape,
  Workbook,
} from '../types/origin';
import {
  COLOR_PALETTES,
  JOURNAL_PRESETS,
  applyJournalPresetToGraph,
  applyPaletteToGraph,
  parseOriginRichText,
} from '../core/palettesAndPresets';
import {
  CURATED_PUBLICATION_PALETTES,
  DEFAULT_NATURE_STYLE_OPTIONS,
  NATURE_CHART_PRESETS,
  applyNaturePresetToGraph,
  beautifyGraphAsNature,
  type NatureChartPresetId,
} from '../core/natureStylePresets';
import { formatSciNumber } from '../core/mathEngine';
import { graphPngBlob, saveBlob, serializeGraphSvg } from '../core/exportUtils';
import { createAxisTransform, generateTicks, splitMappedSegments, visibleAxisIntervals } from '../core/graphGeometry';
import { barGroupWidth, categoryLabels, collectCurvePoints, errorBarSegments, rescalePlotLayer, resolvePlotColumns } from '../core/plotData';
import { layoutFitTable } from '../core/fitTableLayout';
import type { RichTextSpan } from '../core/palettesAndPresets';

interface Props {
  graph: GraphPage;
  workbooks: Workbook[];
  matrices: MatrixBook[];
  selection: InspectorSelection;
  onSelect: (sel: InspectorSelection) => void;
  onUpdateGraph: (updater: (prev: GraphPage) => GraphPage) => void;
  onToggleMaskRow?: (workbookId: string, sheetId: string, colId: string, rowIdx: number) => void;
  compactPreview?: boolean;
}

function strokeDashArray(style: LineStyleType | undefined, width = 1.5): string | undefined {
  const w = Math.max(width, 1);
  switch (style) {
    case 'dash':
      return `${w * 4.2} ${w * 2.4}`;
    case 'dot':
      return `${w * 1.1} ${w * 2.1}`;
    case 'dashdot':
      return `${w * 4.5} ${w * 2} ${w * 1.1} ${w * 2}`;
    default:
      return undefined;
  }
}

export const SvgRichText: React.FC<{
  text: string;
  richSpans?: RichTextSpan[];
  x: number;
  y: number;
  fontSize: number;
  fill?: string;
  fontFamily?: string;
  fontWeight?: number | string;
  textAnchor?: 'start' | 'middle' | 'end';
  transform?: string;
  onClick?: (e: React.MouseEvent) => void;
  onDoubleClick?: (e: React.MouseEvent) => void;
  style?: React.CSSProperties;
  dataAxisPart?: 'y-title' | 'y-label' | 'y2-title' | 'y2-label';
}> = ({
  text,
  richSpans,
  x,
  y,
  fontSize,
  fill = '#111111',
  fontFamily,
  fontWeight = 500,
  textAnchor = 'middle',
  transform,
  onClick,
  onDoubleClick,
  style,
  dataAxisPart,
}) => {
  const spans = useMemo(() => richSpans ?? parseOriginRichText(text), [text, richSpans]);
  return (
    <text
      x={x}
      y={y}
      fontSize={fontSize}
      fill={fill}
      fontFamily={fontFamily}
      fontWeight={fontWeight}
      textAnchor={textAnchor}
      xmlSpace={richSpans ? 'preserve' : undefined}
      transform={transform}
      data-axis-part={dataAxisPart}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      style={{ cursor: 'pointer', ...style }}
    >
      {spans.map((sp, i) => {
        if (sp.mode === 'sub') {
          return (
            <tspan key={i} fontSize={fontSize * 0.73} dy={fontSize * 0.24}>
              {sp.text}
              <tspan dy={-fontSize * 0.24}>&#8203;</tspan>
            </tspan>
          );
        }
        if (sp.mode === 'sup') {
          return (
            <tspan key={i} fontSize={fontSize * 0.73} dy={-fontSize * 0.34}>
              {sp.text}
              <tspan dy={fontSize * 0.34}>&#8203;</tspan>
            </tspan>
          );
        }
        if (sp.mode === 'italic') {
          return (
            <tspan key={i} fontStyle="italic">
              {sp.text}
            </tspan>
          );
        }
        if (sp.mode === 'bold') {
          return (
            <tspan key={i} fontWeight={700}>
              {sp.text}
            </tspan>
          );
        }
        return <tspan key={i}>{sp.text}</tspan>;
      })}
    </text>
  );
};

function renderOriginSymbol(
  shape: SymbolShape,
  cx: number,
  cy: number,
  size: number,
  color: string,
  hollow: boolean,
  strokeWidth = 1.35,
  key?: React.Key
): React.ReactNode {
  if (shape === 'none' || size <= 0) return null;
  const fill = hollow ? '#ffffff' : color;
  const r = size;

  switch (shape) {
    case 'square':
      return (
        <rect
          key={key}
          x={cx - r * 0.85}
          y={cy - r * 0.85}
          width={r * 1.7}
          height={r * 1.7}
          fill={fill}
          stroke={color}
          strokeWidth={strokeWidth}
        />
      );
    case 'circle':
      return (
        <circle
          key={key}
          cx={cx}
          cy={cy}
          r={r * 0.92}
          fill={fill}
          stroke={color}
          strokeWidth={strokeWidth}
        />
      );
    case 'triangle_up': {
      const h = r * 1.08;
      const pts = `${cx},${cy - h} ${cx - h},${cy + h * 0.82} ${cx + h},${cy + h * 0.82}`;
      return (
        <polygon key={key} points={pts} fill={fill} stroke={color} strokeWidth={strokeWidth} />
      );
    }
    case 'triangle_down': {
      const h = r * 1.08;
      const pts = `${cx},${cy + h} ${cx - h},${cy - h * 0.82} ${cx + h},${cy - h * 0.82}`;
      return (
        <polygon key={key} points={pts} fill={fill} stroke={color} strokeWidth={strokeWidth} />
      );
    }
    case 'diamond': {
      const d = r * 1.15;
      const pts = `${cx},${cy - d} ${cx + d},${cy} ${cx},${cy + d} ${cx - d},${cy}`;
      return (
        <polygon key={key} points={pts} fill={fill} stroke={color} strokeWidth={strokeWidth} />
      );
    }
    case 'star': {
      const outer = r * 1.22;
      const inner = r * 0.5;
      const coords: string[] = [];
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? outer : inner;
        coords.push(`${cx + rad * Math.cos(ang)},${cy + rad * Math.sin(ang)}`);
      }
      return (
        <polygon
          key={key}
          points={coords.join(' ')}
          fill={fill}
          stroke={color}
          strokeWidth={strokeWidth}
        />
      );
    }
    case 'cross':
      return (
        <g key={key} stroke={color} strokeWidth={strokeWidth * 1.15}>
          <line x1={cx - r} y1={cy} x2={cx + r} y2={cy} />
          <line x1={cx} y1={cy - r} x2={cx} y2={cy + r} />
        </g>
      );
  }
}

function buildSmoothSvgPath(pts: { x: number; y: number }[], mode: 'straight' | 'smooth' | 'step'): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  if (mode === 'step') {
    let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` H ${pts[i].x.toFixed(2)} V ${pts[i].y.toFixed(2)}`;
    }
    return d;
  }
  if (mode === 'straight' || pts.length < 3) {
    return pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
      .join(' ');
  }
  // Monotone-safe Catmull-Rom spline
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const tension = 0.16;
    const cp1x = p1.x + (p2.x - p0.x) * tension;
    const cp1y = p1.y + (p2.y - p0.y) * tension;
    const cp2x = p2.x - (p3.x - p1.x) * tension;
    const cp2y = p2.y - (p3.y - p1.y) * tension;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function formatAxisTick(val: number, axis: AxisConfig): string {
  const span = axis.max - axis.min;
  // Tick labels must distinguish a narrow variation on a large DC offset.
  const digits = Math.max(6, Math.min(16, Number.isFinite(span) && span > 0 && val !== 0
    ? Math.ceil(Math.log10(Math.abs(val)) - Math.log10(span)) + 3 : 6));
  if (axis.scale === 'log10') {
    const logValue = Math.log10(val);
    const nearestPower = Math.round(logValue);
    const isPower = val === 10 ** nearestPower;
    const exp = isPower ? nearestPower : Math.floor(logValue);
    if (axis.tickFormat === 'scientific_sup' || Math.abs(exp) >= 4) {
      const [coefficient, scientificExponent] = val.toExponential(digits - 1).split('e');
      return isPower ? `10^{${exp}}` : `${Number(coefficient)}×10^{${Number(scientificExponent)}}`;
    }
    return Number(val.toPrecision(digits)).toString();
  }
  if (axis.tickFormat === 'scientific_sup' && val !== 0) {
    const [mantissa, exponent] = val.toExponential(digits - 1).split('e');
    return `${Number(mantissa)}×10^{${Number(exponent)}}`;
  }
  if (axis.tickFormat === 'fixed_1') return val.toFixed(1);
  if (axis.tickFormat === 'fixed_2') return val.toFixed(2);
  if (Math.abs(val) >= 1e5 || (Math.abs(val) > 0 && Math.abs(val) < 1e-3)) {
    return val.toExponential(digits - 1);
  }
  return Number(val.toPrecision(digits)).toString();
}

function verticalAxisDecoration(graph: GraphPage, layer: GraphLayer, axis: AxisConfig | undefined) {
  const scale = layer.isInset ? 0.78 : 1;
  const tickFontSize = graph.baseFontSize * 0.92 * scale;
  const titleFontSize = graph.baseFontSize * 1.08 * scale;
  const outsideTick = axis && (axis.tickDir === 'out' || axis.tickDir === 'both') ? (layer.isInset ? 5 : 7) : 0;
  // Conservative glyph advances work during SSR/export as well as in the native WebView.
  // Reserve the complete label width; shortening labels would hide numerical precision.
  const labelWidth = axis?.showLabels ? generateTicks(axis).majors.reduce((widest, value) => {
    const width = parseOriginRichText(formatAxisTick(value, axis)).reduce((total, span) => total +
      Array.from(span.text).reduce((sum, char) => sum + (char === '\u200b' ? 0 : char.codePointAt(0)! > 255 ? 1.1 : /[MWmw@%]/.test(char) ? 0.9 : 0.65), 0)
      * tickFontSize * (span.mode === 'sup' || span.mode === 'sub' ? 0.73 : 1), 0);
    return Math.max(widest, width);
  }, 0) : 0;
  const labelOffset = outsideTick + 6;
  const titleOffset = Math.max(layer.isInset ? 32 : 54, labelOffset + labelWidth + titleFontSize + 8);
  const margin = !axis ? 0 : axis.title ? titleOffset + titleFontSize * 0.5 + 12
    : (axis.showLabels ? labelOffset + labelWidth : outsideTick) + 12;
  return { titleOffset, margin };
}

function interpolatePaletteColor(paletteColors: string[], t01: number): string {
  const t = Math.min(1, Math.max(0, t01));
  const scaled = t * (paletteColors.length - 1);
  const idx = Math.min(paletteColors.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const c1 = paletteColors[idx];
  const c2 = paletteColors[idx + 1];
  const parseHex = (h: string) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
  const [r1, g1, b1] = parseHex(c1);
  const [r2, g2, b2] = parseHex(c2);
  const r = Math.round(r1 + (r2 - r1) * frac);
  const g = Math.round(g1 + (g2 - g1) * frac);
  const b = Math.round(b1 + (b2 - b1) * frac);
  return `rgb(${r},${g},${b})`;
}

export const ScientificGraphCanvas: React.FC<Props> = ({
  graph,
  workbooks,
  matrices,
  selection,
  onSelect,
  onUpdateGraph,
  onToggleMaskRow,
  compactPreview = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [exportMessage, setExportMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const [activeTool, setActiveTool] = useState<CanvasToolId>('pointer');
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [cursorReadout, setCursorReadout] = useState<{
    svgX: number;
    svgY: number;
    label: string;
  } | null>(null);
  const [dragBox, setDragBox] = useState<{
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    layerId: string;
  } | null>(null);
  const [draggingItem, setDraggingItem] = useState<{
    type: 'legend' | 'annotation' | 'inset';
    layerId: string;
    annotationId?: string;
    startSvgX: number;
    startSvgY: number;
    origXPct: number;
    origYPct: number;
  } | null>(null);

  const fontStack =
    graph.fontFamily === 'serif'
      ? "'STIX Two Text', 'Times New Roman', Times, serif"
      : "Arial, 'Helvetica Neue', Inter, sans-serif";

  // Helper to lookup column arrays
  const resolveCurveData = (curve: CurvePlot) => resolvePlotColumns(curve, workbooks);

  const clientToSvgPoint = (e: React.MouseEvent): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * graph.widthPx,
      y: ((e.clientY - rect.top) / rect.height) * graph.heightPx,
    };
  };

  const getLayerPixelRect = (layer: GraphLayer) => {
    const requestedLeft = (layer.bounds.left / 100) * graph.widthPx;
    const requestedWidth = (layer.bounds.width / 100) * graph.widthPx;
    const leftMargin = layer.yAxis.title && !layer.isInset
      ? verticalAxisDecoration(graph, layer, layer.yAxis).margin : 0;
    const x0 = Math.max(requestedLeft, Math.min(leftMargin, requestedLeft + requestedWidth * 0.4));
    // The same fitted rectangle drives curves, clipping, annotations and mouse coordinates.
    const availableWidth = graph.widthPx - x0 - verticalAxisDecoration(graph, layer, layer.y2Axis).margin;
    return { x0, y0: (layer.bounds.top / 100) * graph.heightPx,
      w: Math.max(1, Math.min(requestedWidth - (x0 - requestedLeft), availableWidth)),
      h: (layer.bounds.height / 100) * graph.heightPx };
  };

  const rescaleActiveLayer = () => {
    onUpdateGraph(prev => ({ ...prev, layers: prev.layers.map(layer =>
      layer.id === prev.activeLayerId ? rescalePlotLayer(layer, workbooks) : layer) }));
  };

  const addInsetLayer = () => {
    onUpdateGraph((prev) => {
      const mainLayer = prev.layers.find(layer => layer.id === prev.activeLayerId) ?? prev.layers[0];
      if (!mainLayer) return prev;
      const newId = `ly_inset_${Date.now()}`;
      const insetAxis = (axis: AxisConfig, start: number, end: number): AxisConfig => {
        const transform = createAxisTransform({ ...axis, reversed: false }, 0, 1);
        return { ...axis, title: '', min: transform.invert(start), max: transform.invert(end),
          majorStep: undefined, axisBreak: undefined, lineWidth: 1.15 };
      };
      const insetX = insetAxis(mainLayer.xAxis, 0.15, 0.45);
      const insetY = insetAxis(mainLayer.yAxis, 0.05, 0.55);
      const insetY2 = mainLayer.y2Axis ? insetAxis(mainLayer.y2Axis, 0.05, 0.55) : undefined;
      if (![insetX, insetY, ...(insetY2 ? [insetY2] : [])].every(axis => Number.isFinite(axis.min) && Number.isFinite(axis.max) && axis.min < axis.max)) return prev;

      const insetLayer: GraphLayer = {
        id: newId,
        name: `Layer ${prev.layers.length + 1} (Inset Zoom)`,
        isInset: true,
        bounds: { left: 56, top: 14, width: 33, height: 31 },
        zoomSourceRect: {
          enabled: true,
          xMin: insetX.min,
          xMax: insetX.max,
          yMin: insetY.min,
          yMax: insetY.max,
        },
        backgroundColor: '#ffffff',
        xAxis: insetX,
        yAxis: insetY,
        y2Axis: insetY2,
        curves: mainLayer.curves.map((cv) => ({
          ...cv,
          id: `${cv.id}_in_${Date.now()}`,
          lineWidth: Math.max(1.2, cv.lineWidth * 0.8),
          symbolSize: Math.max(3.5, cv.symbolSize * 0.78),
        })),
        legend: {
          visible: false,
          xPct: 5,
          yPct: 5,
          framed: false,
          shadow: false,
          backgroundColor: 'transparent',
          fontSize: 10,
          columns: 1,
        },
        annotations: [],
      };
      return {
        ...prev,
        activeLayerId: newId,
        layers: [...prev.layers, insetLayer],
      };
    });
  };

  /* ==================== Export Vector SVG / 600 DPI PNG / Print PDF ==================== */
  const exportGraph = async (format: 'svg' | 'png') => {
    if (!svgRef.current || exporting) return;
    setExporting(true);
    setExportMessage('正在导出…');
    try {
      const source = serializeGraphSvg(svgRef.current, graph.widthPx, graph.heightPx);
      const blob = format === 'svg'
        ? new Blob([source], { type: 'image/svg+xml;charset=utf-8' })
        : await graphPngBlob(source, graph.widthPx, graph.heightPx, 600);
      const name = format === 'svg'
        ? `${graph.name}_${graph.journalPreset}.svg`
        : `${graph.name}_600DPI.png`;
      const path = await saveBlob(blob, name, format);
      setExportMessage(path ? `已保存：${path}` : '已取消导出');
    } catch (error) {
      setExportMessage(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    } finally { setExporting(false); }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const pt = clientToSvgPoint(e);
    if (!pt) return;

    if (draggingItem) {
      const dx = pt.x - draggingItem.startSvgX;
      const dy = pt.y - draggingItem.startSvgY;
      onUpdateGraph((prev) => ({
        ...prev,
        layers: prev.layers.map((ly) => {
          if (ly.id !== draggingItem.layerId) return ly;
          const rect = getLayerPixelRect(ly);
          if (draggingItem.type === 'inset') {
            return {
              ...ly,
              bounds: {
                ...ly.bounds,
                left: Math.min(85, Math.max(2, draggingItem.origXPct + (dx / prev.widthPx) * 100)),
                top: Math.min(85, Math.max(2, draggingItem.origYPct + (dy / prev.heightPx) * 100)),
              },
            };
          }
          const nextX = Math.min(92, Math.max(1, draggingItem.origXPct + (dx / rect.w) * 100));
          const nextY = Math.min(92, Math.max(1, draggingItem.origYPct + (dy / rect.h) * 100));
          if (draggingItem.type === 'legend') {
            return { ...ly, legend: { ...ly.legend, xPct: nextX, yPct: nextY } };
          }
          if (draggingItem.type === 'annotation' && draggingItem.annotationId) {
            return {
              ...ly,
              annotations: ly.annotations.map((ann) =>
                ann.id === draggingItem.annotationId ? { ...ann, xPct: nextX, yPct: nextY } : ann
              ),
            };
          }
          return ly;
        }),
      }));
      return;
    }

    if (dragBox) {
      setDragBox((prev) => (prev ? { ...prev, x1: pt.x, y1: pt.y } : null));
      return;
    }

    const activeLayer =
      graph.layers.find((l) => l.id === graph.activeLayerId) ?? graph.layers[0];
    if (!activeLayer) return;
    const { x0, y0, w, h } = getLayerPixelRect(activeLayer);
    const xTrans = createAxisTransform(activeLayer.xAxis, x0, x0 + w);
    const yTrans = createAxisTransform(activeLayer.yAxis, y0 + h, y0);

    if (activeTool === 'screen_reader') {
      const xv = xTrans.invert(pt.x);
      const yv = yTrans.invert(pt.y);
      setCursorReadout({
        svgX: pt.x,
        svgY: pt.y,
        label: `Screen Reader  X = ${formatSciNumber(xv, 5)}   Y = ${formatSciNumber(yv, 5)}`,
      });
    } else if (activeTool === 'data_reader') {
      // Snap to nearest visible curve point
      let bestDist = Infinity;
      let bestInfo: { svgX: number; svgY: number; label: string } | null = null;

      for (const cv of activeLayer.curves) {
        if (!cv.visible) continue;
        const { wb, sh, xCol, yCol } = resolveCurveData(cv);
        if (!xCol || !yCol) continue;
        const yAxisObj = cv.useRightY && activeLayer.y2Axis ? activeLayer.y2Axis : activeLayer.yAxis;
        const yTr = createAxisTransform(yAxisObj, y0 + h, y0);
        if (cv.useRightY && !activeLayer.y2Axis) continue;
        const labels = categoryLabels(xCol, activeLayer.xAxis.scale);
        for (const point of collectCurvePoints(cv, workbooks, activeLayer.xAxis.scale, yAxisObj.scale)) {
          if (point.masked) continue;
          const { x: xv, y: yv, sourceY: yRaw, rowIdx: i } = point;
          const sx = xTrans.forward(xv);
          const sy = yTr.forward(yv);
          const dist = Math.hypot(sx - pt.x, sy - pt.y);
          if (dist < bestDist) {
            bestDist = dist;
            bestInfo = {
              svgX: sx,
              svgY: sy,
              label: `[${wb?.name ?? ''}]${sh?.name ?? ''}!${yCol.shortName}[${i + 1}]   X = ${labels?.[i] ?? formatSciNumber(xv, 5)}   Y = ${formatSciNumber(yRaw, 5)}`,
            };
          }
        }
      }
      setCursorReadout(bestInfo);
    } else {
      setCursorReadout(null);
    }
  };

  const handleSvgMouseDown = (e: React.MouseEvent) => {
    const pt = clientToSvgPoint(e);
    if (!pt) return;
    const activeLayer =
      graph.layers.find((l) => l.id === graph.activeLayerId) ?? graph.layers[0];
    if (!activeLayer) return;
    const { x0, y0, w, h } = getLayerPixelRect(activeLayer);
    const xTrans = createAxisTransform(activeLayer.xAxis, x0, x0 + w);
    const yTrans = createAxisTransform(activeLayer.yAxis, y0 + h, y0);

    if (activeTool === 'zoom_box' || activeTool === 'mask_brush') {
      setDragBox({
        x0: pt.x,
        y0: pt.y,
        x1: pt.x,
        y1: pt.y,
        layerId: activeLayer.id,
      });
      return;
    }

    if (
      activeTool === 'add_text' ||
      activeTool === 'add_vline' ||
      activeTool === 'add_hline' ||
      activeTool === 'add_arrow'
    ) {
      const xPct = Math.min(92, Math.max(4, ((pt.x - x0) / w) * 100));
      const yPct = Math.min(92, Math.max(4, ((pt.y - y0) / h) * 100));
      const dataX = xTrans.invert(pt.x);
      const dataY = yTrans.invert(pt.y);
      if ((activeTool === 'add_vline' && !Number.isFinite(dataX)) || (activeTool === 'add_hline' && !Number.isFinite(dataY))) return;
      const newAnn: GraphAnnotation =
        activeTool === 'add_vline'
          ? {
              id: `ann_${Date.now()}`,
              type: 'refline',
              refAxis: 'vertical',
              dataX,
              xPct,
              yPct: 16,
              text: `X = ${dataX}`,
              color: '#C92A2A',
              lineStyle: 'dash',
            }
          : activeTool === 'add_hline'
          ? {
              id: `ann_${Date.now()}`,
              type: 'refline',
              refAxis: 'horizontal',
              dataY,
              xPct: 76,
              yPct,
              text: `Y = ${dataY}`,
              color: '#1A56DB',
              lineStyle: 'dash',
            }
          : activeTool === 'add_arrow'
          ? {
              id: `ann_${Date.now()}`,
              type: 'arrow',
              xPct,
              yPct,
              x2Pct: Math.min(95, xPct + 12),
              y2Pct: Math.max(5, yPct - 12),
              text: 'Feature Peak',
              color: '#111111',
            }
          : {
              id: `ann_${Date.now()}`,
              type: 'text',
              xPct,
              yPct,
              text: '双击右侧检查器修改标注文本 (支持 T_2, cm^-1)',
              color: '#111111',
              fontSize: 12,
              bold: false,
            };

      onUpdateGraph((prev) => ({
        ...prev,
        layers: prev.layers.map((ly) =>
          ly.id === activeLayer.id ? { ...ly, annotations: [...ly.annotations, newAnn] } : ly
        ),
      }));
      onSelect({ kind: 'annotation', layerId: activeLayer.id, annotationId: newAnn.id });
      setActiveTool('pointer');
    }
  };

  const handleSvgMouseUp = () => {
    if (draggingItem) {
      setDraggingItem(null);
      return;
    }
    if (dragBox) {
      const layer = graph.layers.find((l) => l.id === dragBox.layerId);
      if (layer && Math.abs(dragBox.x1 - dragBox.x0) > 6 && Math.abs(dragBox.y1 - dragBox.y0) > 6) {
        const { x0, y0, w, h } = getLayerPixelRect(layer);
        const xTrans = createAxisTransform(layer.xAxis, x0, x0 + w);
        const yTrans = createAxisTransform(layer.yAxis, y0 + h, y0);
        const minPxX = Math.min(dragBox.x0, dragBox.x1);
        const maxPxX = Math.max(dragBox.x0, dragBox.x1);
        const minPxY = Math.min(dragBox.y0, dragBox.y1);
        const maxPxY = Math.max(dragBox.y0, dragBox.y1);

        if (activeTool === 'zoom_box') {
          const vx1 = xTrans.invert(minPxX);
          const vx2 = xTrans.invert(maxPxX);
          const vy1 = yTrans.invert(maxPxY);
          const vy2 = yTrans.invert(minPxY);
          if (![vx1, vx2, vy1, vy2].every(Number.isFinite)) { setDragBox(null); return; }
          const y2Transform = layer.y2Axis ? createAxisTransform(layer.y2Axis, y0 + h, y0) : null;
          const y2Values = y2Transform ? [y2Transform.invert(maxPxY), y2Transform.invert(minPxY)] : null;
          if (y2Values && !y2Values.every(Number.isFinite)) { setDragBox(null); return; }
          onUpdateGraph((prev) => ({
            ...prev,
            layers: prev.layers.map((ly) =>
              ly.id === layer.id
                ? {
                    ...ly,
                    ...(ly.y2Axis && y2Values ? { y2Axis: { ...ly.y2Axis,
                      min: Math.min(...y2Values), max: Math.max(...y2Values), majorStep: undefined,
                      axisBreak: ly.y2Axis.axisBreak ? { ...ly.y2Axis.axisBreak, enabled: ly.y2Axis.axisBreak.enabled && ly.y2Axis.axisBreak.from > Math.min(...y2Values) && ly.y2Axis.axisBreak.to < Math.max(...y2Values) } : undefined,
                    } } : {}),
                    xAxis: {
                      ...ly.xAxis,
                      min: Math.min(vx1, vx2),
                      max: Math.max(vx1, vx2),
                      axisBreak: ly.xAxis.axisBreak ? { ...ly.xAxis.axisBreak, enabled: ly.xAxis.axisBreak.enabled && ly.xAxis.axisBreak.from > Math.min(vx1, vx2) && ly.xAxis.axisBreak.to < Math.max(vx1, vx2) } : undefined,
                      majorStep: undefined,
                    },
                    yAxis: {
                      ...ly.yAxis,
                      min: Math.min(vy1, vy2),
                      max: Math.max(vy1, vy2),
                      axisBreak: ly.yAxis.axisBreak ? { ...ly.yAxis.axisBreak, enabled: ly.yAxis.axisBreak.enabled && ly.yAxis.axisBreak.from > Math.min(vy1, vy2) && ly.yAxis.axisBreak.to < Math.max(vy1, vy2) } : undefined,
                      majorStep: undefined,
                    },
                  }
                : ly
            ),
          }));
        } else if (activeTool === 'mask_brush' && onToggleMaskRow) {
          const toggled = new Set<string>();
          for (const cv of layer.curves) {
            if (!cv.visible || cv.isFittedCurve || (cv.useRightY && !layer.y2Axis)) continue;
            const { wb, sh, yCol } = resolveCurveData(cv);
            if (!wb || !sh || !yCol) continue;
            const yAxis = cv.useRightY ? layer.y2Axis! : layer.yAxis;
            const yTransform = createAxisTransform(yAxis, y0 + h, y0);
            for (const point of collectCurvePoints(cv, workbooks, layer.xAxis.scale, yAxis.scale)) {
              const sx = xTrans.forward(point.x), sy = yTransform.forward(point.y);
              const key = JSON.stringify([wb.id, sh.id, yCol.id, point.rowIdx]);
              if (sx >= minPxX && sx <= maxPxX && sy >= minPxY && sy <= maxPxY && !toggled.has(key)) {
                toggled.add(key);
                onToggleMaskRow(wb.id, sh.id, yCol.id, point.rowIdx);
              }
            }
          }
        }
      }
      setDragBox(null);
    }
  };

  return (
    <div className="graph-workspace-wrap">
      {/* Origin Classic Left Vertical Graphic Toolbox */}
      {!compactPreview && (
      <div className="graph-left-toolstrip" role="toolbar" aria-label="Graph Canvas Tools">
        <button
          id="tool-pointer"
          className={`canvas-tool-btn ${activeTool === 'pointer' ? 'active' : ''}`}
          title="Pointer 选择/直接拖拽图例、标注、插图"
          onClick={() => setActiveTool('pointer')}
        >
          <MousePointer size={15} />
        </button>
        <button
          id="tool-data-reader"
          className={`canvas-tool-btn ${activeTool === 'data_reader' ? 'active' : ''}`}
          title="Data Reader 曲线数据点精确吸附读取器"
          onClick={() => setActiveTool('data_reader')}
        >
          <Crosshair size={15} />
        </button>
        <button
          id="tool-screen-reader"
          className={`canvas-tool-btn ${activeTool === 'screen_reader' ? 'active' : ''}`}
          title="Screen Reader 屏幕任意坐标读取器"
          onClick={() => setActiveTool('screen_reader')}
        >
          <ScanLine size={15} />
        </button>
        <button
          id="tool-zoom-box"
          className={`canvas-tool-btn ${activeTool === 'zoom_box' ? 'active' : ''}`}
          title="Zoom In 框选局部坐标放大"
          onClick={() => setActiveTool('zoom_box')}
        >
          <ZoomIn size={15} />
        </button>
        <button
          id="tool-rescale"
          className="canvas-tool-btn"
          title="Rescale to Show All 一键自适应坐标范围"
          onClick={rescaleActiveLayer}
        >
          <Maximize2 size={14} />
        </button>
        <button
          id="tool-mask-brush"
          className={`canvas-tool-btn ${activeTool === 'mask_brush' ? 'active' : ''}`}
          title="Mask Points 框选屏蔽/恢复异常噪点"
          onClick={() => setActiveTool('mask_brush')}
        >
          <ShieldAlert size={15} />
        </button>
        <div style={{ width: 20, height: 1, background: 'var(--border-subtle)', margin: '3px 0' }} />
        <button
          id="tool-add-text"
          className={`canvas-tool-btn ${activeTool === 'add_text' ? 'active' : ''}`}
          title="Text Tool 点击画布添加富文本标注 (支持上下标)"
          onClick={() => setActiveTool('add_text')}
        >
          <Type size={15} />
        </button>
        <button
          id="tool-add-arrow"
          className={`canvas-tool-btn ${activeTool === 'add_arrow' ? 'active' : ''}`}
          title="Arrow Tool 点击添加特征峰指示箭头"
          onClick={() => setActiveTool('add_arrow')}
        >
          <ArrowUpRight size={15} />
        </button>
        <button
          id="tool-add-vline"
          className={`canvas-tool-btn ${activeTool === 'add_vline' ? 'active' : ''}`}
          title="Vertical Reference Line 添加垂直特征峰参考虚线"
          onClick={() => setActiveTool('add_vline')}
        >
          <SplitSquareHorizontal size={15} />
        </button>
        <button
          id="tool-add-hline"
          className={`canvas-tool-btn ${activeTool === 'add_hline' ? 'active' : ''}`}
          title="Horizontal Reference Line 添加水平参考虚线"
          onClick={() => setActiveTool('add_hline')}
        >
          <SplitSquareVertical size={15} />
        </button>
        <button
          id="tool-add-inset"
          className="canvas-tool-btn"
          title="Add Inset Zoom Layer 添加画中画局部放大图层 (Layer 2)"
          onClick={addInsetLayer}
        >
          <PlusSquare size={15} />
        </button>
      </div>
      )}

      {/* Main Graph Stage */}
      <div className="graph-stage-main">
        {/* Top Context Mini-Bar: Layer Switcher + Journal Preset + Export */}
        {!compactPreview && (
        <div className="graph-top-strip">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-secondary)' }}>
              图层:
            </span>
            {graph.layers.map((ly, idx) => (
              <button
                key={ly.id}
                id={`layer-pill-${idx + 1}`}
                className={`tb-btn ${graph.activeLayerId === ly.id ? 'active' : 'subtle-outline'}`}
                style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                onClick={() => {
                  onUpdateGraph((prev) => ({ ...prev, activeLayerId: ly.id }));
                  onSelect({ kind: 'layer', layerId: ly.id });
                }}
              >
                L{idx + 1} {ly.isInset ? '(插图)' : ''}
              </button>
            ))}

            <div className="toolbar-sep" />
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
              期刊:
            </span>
            <select
              id="journal-preset-select"
              className="insp-select"
              style={{ width: 152, height: 25, fontSize: 11 }}
              value={graph.journalPreset}
              onChange={(e) => {
                const preset = e.target.value as GraphPage['journalPreset'];
                onUpdateGraph((prev) => applyJournalPresetToGraph(prev, preset));
              }}
            >
              {Object.values(JOURNAL_PRESETS).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>

            <select
              id="nature-preset-apply-select"
              className="insp-select"
              style={{ width: 154, height: 25, fontSize: 11 }}
              defaultValue=""
              title="对当前图表一键套用 Nature 排版规范（适合 .opju 迁移后的图表快速美化）"
              onChange={(e) => {
                const val = e.target.value;
                if (!val) return;
                if (val === '__beautify_npg') {
                  onUpdateGraph((prev) =>
                    beautifyGraphAsNature(prev, DEFAULT_NATURE_STYLE_OPTIONS, false)
                  );
                } else if (val === '__beautify_keep_colors') {
                  onUpdateGraph((prev) =>
                    beautifyGraphAsNature(prev, DEFAULT_NATURE_STYLE_OPTIONS, true)
                  );
                } else {
                  onUpdateGraph((prev) =>
                    applyNaturePresetToGraph(
                      prev,
                      val as NatureChartPresetId,
                      DEFAULT_NATURE_STYLE_OPTIONS,
                      false
                    )
                  );
                }
                e.target.value = '';
              }}
            >
              <option value="">一键 Nature 美化...</option>
              <option value="__beautify_npg">智能美化（保留原图型 + NPG色）</option>
              <option value="__beautify_keep_colors">智能美化（保留原图型 + 原色）</option>
              {NATURE_CHART_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  套用 {p.indexLabel}. {p.title}
                </option>
              ))}
            </select>

            <select
              id="quick-palette-select"
              className="insp-select"
              style={{ width: 146, height: 25, fontSize: 11 }}
              defaultValue=""
              title="一键切换当前图表的顶刊配色方案（不改变图型与坐标轴）"
              onChange={(e) => {
                const palId = e.target.value as keyof typeof COLOR_PALETTES;
                if (!palId) return;
                onUpdateGraph((prev) => applyPaletteToGraph(prev, palId));
                e.target.value = '';
              }}
            >
              <option value="">切换配色方案...</option>
              {CURATED_PUBLICATION_PALETTES.map((pid) => (
                <option key={pid} value={pid}>
                  {COLOR_PALETTES[pid].label}
                </option>
              ))}
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <button
              id="zoom-out-canvas"
              className="tb-btn subtle-outline"
              style={{ height: 24, padding: '0 7px' }}
              onClick={() => setZoomScale((z) => Math.max(0.6, Number((z - 0.1).toFixed(2))))}
            >
              −
            </button>
            <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', minWidth: 38, textAlign: 'center' }}>
              {Math.round(zoomScale * 100)}%
            </span>
            <button
              id="zoom-in-canvas"
              className="tb-btn subtle-outline"
              style={{ height: 24, padding: '0 7px' }}
              onClick={() => setZoomScale((z) => Math.min(1.6, Number((z + 0.1).toFixed(2))))}
            >
              +
            </button>

            <div className="toolbar-sep" />
            <button
              id="export-svg-btn"
              className="tb-btn subtle-outline"
              style={{ height: 25 }}
              onClick={() => void exportGraph('svg')} disabled={exporting}
              title="导出无损纯矢量 SVG (可直接拖入 Adobe Illustrator / CorelDRAW 排版)"
            >
              <Download size={13} /> 矢量 SVG
            </button>
            <button
              id="export-png-btn"
              className="tb-btn primary"
              style={{ height: 25 }}
              onClick={() => void exportGraph('png')} disabled={exporting}
              title={`导出 600 DPI PNG · ${(graph.widthPx / 96 * 25.4).toFixed(1)} × ${(graph.heightPx / 96 * 25.4).toFixed(1)} mm`}
            >
              <FileImage size={13} /> 600 DPI PNG
            </button>
          </div>
        </div>
        )}

        {exportMessage && !compactPreview && <div role="status" className="export-status">{exportMessage}</div>}
        {/* WYSIWYG White Publication Paper Viewport */}
        <div
          className="graph-paper-viewport"
          style={compactPreview ? { padding: 12, background: 'transparent' } : undefined}
        >
          <div
            className="graph-paper-card"
            style={
              compactPreview
                ? {
                    width: '100%',
                    maxWidth: graph.widthPx,
                    aspectRatio: `${graph.widthPx} / ${graph.heightPx}`,
                  }
                : {
                    width: graph.widthPx * zoomScale,
                    height: graph.heightPx * zoomScale,
                  }
            }
          >
            <svg
              ref={svgRef}
              width="100%"
              height="100%"
              viewBox={`0 0 ${graph.widthPx} ${graph.heightPx}`}
              style={{
                display: 'block',
                background: graph.backgroundColor || '#ffffff',
                cursor:
                  activeTool === 'data_reader' || activeTool === 'screen_reader'
                    ? 'crosshair'
                    : activeTool === 'zoom_box' || activeTool === 'mask_brush'
                    ? 'cell'
                    : 'default',
              }}
              onMouseMove={handleMouseMove}
              onMouseDown={handleSvgMouseDown}
              onMouseUp={handleSvgMouseUp}
              onMouseLeave={() => setCursorReadout(null)}
            >
              <defs>
                <marker
                  id="origin-arrowhead"
                  markerWidth="8"
                  markerHeight="6"
                  refX="7"
                  refY="3"
                  orient="auto"
                >
                  <polygon points="0 0, 8 3, 0 6" fill="#111111" />
                </marker>
                {graph.layers.map((ly) => {
                  const r = getLayerPixelRect(ly);
                  return (
                    <clipPath key={`clip_${ly.id}`} id={`layer_clip_${ly.id}`}>
                      <rect x={r.x0} y={r.y0} width={r.w} height={r.h} />
                    </clipPath>
                  );
                })}
                {graph.layers.flatMap((ly) => {
                  const r = getLayerPixelRect(ly);
                  const xTransform = createAxisTransform(ly.xAxis, r.x0, r.x0 + r.w);
                  const xs = visibleAxisIntervals(xTransform, r.x0, r.x0 + r.w);
                  return ([['left', ly.yAxis], ['right', ly.y2Axis ?? ly.yAxis]] as const).map(([side, yAxis]) => {
                    const yTransform = createAxisTransform(yAxis, r.y0 + r.h, r.y0);
                    const ys = visibleAxisIntervals(yTransform, r.y0, r.y0 + r.h);
                    return <clipPath key={`curve_clip_${ly.id}_${side}`} id={`curve_clip_${ly.id}_${side}`}>
                      {xs.flatMap(([left, right], xi) => ys.map(([top, bottom], yi) =>
                        <rect key={`${xi}_${yi}`} x={left} y={top} width={right - left} height={bottom - top} />
                      ))}
                    </clipPath>;
                  });
                })}
              </defs>

              <rect
                x={0}
                y={0}
                width={graph.widthPx}
                height={graph.heightPx}
                fill={graph.backgroundColor || '#ffffff'}
                onClick={() => onSelect({ kind: 'page' })}
              />

              {/* Render Zoom Callout Connector from Layer 1 to any Inset Layer */}
              {graph.layers.map((ly) => {
                if (!ly.isInset || !ly.zoomSourceRect?.enabled || !graph.layers[0]) return null;
                const parent = graph.layers[0];
                const pr = getLayerPixelRect(parent);
                const ir = getLayerPixelRect(ly);
                const pxTr = createAxisTransform(parent.xAxis, pr.x0, pr.x0 + pr.w);
                const pyTr = createAxisTransform(parent.yAxis, pr.y0 + pr.h, pr.y0);
                const sx1 = pxTr.forward(ly.zoomSourceRect.xMin);
                const sx2 = pxTr.forward(ly.zoomSourceRect.xMax);
                const sy1 = pyTr.forward(ly.zoomSourceRect.yMax);
                const sy2 = pyTr.forward(ly.zoomSourceRect.yMin);
                if (![sx1, sx2, sy1, sy2].every(Number.isFinite)) return null;
                const rx = Math.min(sx1, sx2);
                const ry = Math.min(sy1, sy2);
                const rw = Math.abs(sx2 - sx1);
                const rh = Math.abs(sy2 - sy1);

                return (
                  <g key={`zoom_callout_${ly.id}`}>
                    <rect
                      x={rx}
                      y={ry}
                      width={rw}
                      height={rh}
                      fill="rgba(26, 86, 219, 0.04)"
                      stroke="#4B5563"
                      strokeWidth={1}
                      strokeDasharray="4 3"
                    />
                    <line
                      x1={rx + rw}
                      y1={ry}
                      x2={ir.x0}
                      y2={ir.y0}
                      stroke="#6B7280"
                      strokeWidth={0.9}
                      strokeDasharray="3 3"
                    />
                    <line
                      x1={rx + rw}
                      y1={ry + rh}
                      x2={ir.x0}
                      y2={ir.y0 + ir.h}
                      stroke="#6B7280"
                      strokeWidth={0.9}
                      strokeDasharray="3 3"
                    />
                  </g>
                );
              })}

              {/* Render Each Layer in Order */}
              {graph.layers.map((layer) => {
                const { x0, y0, w, h } = getLayerPixelRect(layer);
                const xTrans = createAxisTransform(layer.xAxis, x0, x0 + w);
                const yTrans = createAxisTransform(layer.yAxis, y0 + h, y0);
                const y2Trans = layer.y2Axis
                  ? createAxisTransform(layer.y2Axis, y0 + h, y0)
                  : null;

                const firstCurve = layer.curves.find(curve => curve.visible);
                const categoricalLabels = firstCurve && layer.curves.filter(curve => curve.visible).every(curve =>
                  curve.workbookId === firstCurve.workbookId && curve.sheetId === firstCurve.sheetId && curve.xColId === firstCurve.xColId)
                  ? categoryLabels(resolveCurveData(firstCurve).xCol, layer.xAxis.scale) : null;
                const xTicks = categoricalLabels ? {
                  majors: categoricalLabels.flatMap((label, row) => label !== null && row >= layer.xAxis.min && row <= layer.xAxis.max && xTrans.segment(row) >= 0 ? [row] : []),
                  minors: [],
                } : generateTicks(layer.xAxis);
                const yTicks = generateTicks(layer.yAxis);
                const y2Ticks = layer.y2Axis ? generateTicks(layer.y2Axis) : null;

                const fontScale = layer.isInset ? 0.78 : 1;
                const tickFontSize = graph.baseFontSize * 0.92 * fontScale;
                const titleFontSize = graph.baseFontSize * 1.08 * fontScale;
                const leftTitleX = x0 - verticalAxisDecoration(graph, layer, layer.yAxis).titleOffset;
                const rightTitleX = x0 + w + verticalAxisDecoration(graph, layer, layer.y2Axis).titleOffset;
                const majorLen = layer.isInset ? 5 : 7;
                const minorLen = layer.isInset ? 3 : 4;

                // Count column curves for grouped bar width positioning
                const columnCurves = layer.curves.filter(
                  (c) => c.visible && c.plotType === 'column' && (!c.useRightY || !!layer.y2Axis)
                );

                const columnPixels = categoricalLabels ? categoricalLabels.map((_, row) => xTrans.forward(row))
                  : columnCurves.flatMap(curve => collectCurvePoints(curve, workbooks,
                    layer.xAxis.scale, curve.useRightY ? layer.y2Axis!.scale : layer.yAxis.scale)
                    .filter(point => !point.masked).map(point => xTrans.forward(point.x)));

                // Optional 2D Matrix Heatmap & Contour
                const matrixObj = layer.matrixSourceId
                  ? matrices.find((m) => m.id === layer.matrixSourceId)
                  : undefined;

                return (
                  <g key={layer.id}>
                    {/* Layer Background */}
                    <rect
                      x={x0}
                      y={y0}
                      width={w}
                      height={h}
                      fill={layer.backgroundColor === 'transparent' ? 'none' : layer.backgroundColor || (layer.isInset ? '#ffffff' : 'none')}
                      onMouseDown={(e) => {
                        if (layer.isInset && activeTool === 'pointer' && e.altKey) {
                          const pt = clientToSvgPoint(e);
                          if (pt) {
                            e.stopPropagation();
                            setDraggingItem({
                              type: 'inset',
                              layerId: layer.id,
                              startSvgX: pt.x,
                              startSvgY: pt.y,
                              origXPct: layer.bounds.left,
                              origYPct: layer.bounds.top,
                            });
                          }
                        }
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateGraph((p) => ({ ...p, activeLayerId: layer.id }));
                        onSelect({ kind: 'layer', layerId: layer.id });
                      }}
                    />

                    {/* Gridlines */}
                    {layer.xAxis.showMajorGrid &&
                      xTicks.majors.map((tv, idx) => {
                        const px = xTrans.forward(tv);
                        return (
                          <line
                            key={`xg_${idx}`}
                            x1={px}
                            y1={y0}
                            x2={px}
                            y2={y0 + h}
                            stroke="#E5E7EB"
                            strokeWidth={0.9}
                            strokeDasharray="3 3"
                          />
                        );
                      })}
                    {layer.yAxis.showMajorGrid &&
                      yTicks.majors.map((tv, idx) => {
                        const py = yTrans.forward(tv);
                        return (
                          <line
                            key={`yg_${idx}`}
                            x1={x0}
                            y1={py}
                            x2={x0 + w}
                            y2={py}
                            stroke="#E5E7EB"
                            strokeWidth={0.9}
                            strokeDasharray="3 3"
                          />
                        );
                      })}

                    {/* Clipped Data Plot Area */}
                    <g clipPath={`url(#layer_clip_${layer.id})`}>
                      {/* 2D Matrix Contour / Heatmap */}
                      {matrixObj && (() => {
                        const palette = COLOR_PALETTES[matrixObj.palette]?.colors ?? COLOR_PALETTES.viridis.colors;
                        let zMin = Infinity,
                          zMax = -Infinity;
                        for (const row of matrixObj.values) {
                          for (const v of row) {
                            if (v < zMin) zMin = v;
                            if (v > zMax) zMax = v;
                          }
                        }
                        const zSpan = zMax - zMin || 1;
                        const cellW = w / matrixObj.cols + 0.6;
                        const cellH = h / matrixObj.rows + 0.6;
                        return (
                          <g>
                            {matrixObj.values.map((row, rIdx) =>
                              row.map((val, cIdx) => {
                                const cx = x0 + (cIdx / matrixObj.cols) * w;
                                const cy = y0 + h - ((rIdx + 1) / matrixObj.rows) * h;
                                const col = interpolatePaletteColor(palette, (val - zMin) / zSpan);
                                return (
                                  <rect
                                    key={`mc_${rIdx}_${cIdx}`}
                                    x={cx}
                                    y={cy}
                                    width={cellW}
                                    height={cellH}
                                    fill={col}
                                  />
                                );
                              })
                            )}
                            {/* Parity line T1 = T2 when log-log */}
                            {layer.xAxis.scale === 'log10' && layer.yAxis.scale === 'log10' && (
                              <line
                                x1={xTrans.forward(Math.max(layer.xAxis.min, layer.yAxis.min))}
                                y1={yTrans.forward(Math.max(layer.xAxis.min, layer.yAxis.min))}
                                x2={xTrans.forward(Math.min(layer.xAxis.max, layer.yAxis.max))}
                                y2={yTrans.forward(Math.min(layer.xAxis.max, layer.yAxis.max))}
                                stroke="rgba(255,255,255,0.75)"
                                strokeWidth={1.4}
                                strokeDasharray="5 4"
                              />
                            )}
                          </g>
                        );
                      })()}

                      {/* Reference Lines inside Plot Box */}
                      {layer.annotations
                        .filter((a) => a.type === 'refline')
                        .map((ann) => {
                          if (ann.refAxis === 'horizontal' && ann.dataY !== undefined) {
                            const py = yTrans.forward(ann.dataY);
                            if (!Number.isFinite(py)) return null;
                            return (
                              <g
                                key={ann.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelect({
                                    kind: 'annotation',
                                    layerId: layer.id,
                                    annotationId: ann.id,
                                  });
                                }}
                              >
                                <line
                                  x1={x0}
                                  y1={py}
                                  x2={x0 + w}
                                  y2={py}
                                  stroke={ann.color || '#4B5563'}
                                  strokeWidth={1.25}
                                  strokeDasharray={strokeDashArray(ann.lineStyle || 'dash', 1.2)}
                                />
                                {ann.text && (
                                  <SvgRichText
                                    text={ann.text}
                                    x={x0 + (ann.xPct / 100) * w}
                                    y={py - 5}
                                    fontSize={tickFontSize * 0.9}
                                    fill={ann.color || '#374151'}
                                    fontFamily={fontStack}
                                  />
                                )}
                              </g>
                            );
                          }
                          if (ann.dataX !== undefined) {
                            const px = xTrans.forward(ann.dataX);
                            if (!Number.isFinite(px)) return null;
                            return (
                              <g
                                key={ann.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelect({
                                    kind: 'annotation',
                                    layerId: layer.id,
                                    annotationId: ann.id,
                                  });
                                }}
                              >
                                <line
                                  x1={px}
                                  y1={y0}
                                  x2={px}
                                  y2={y0 + h}
                                  stroke={ann.color || '#4B5563'}
                                  strokeWidth={1.25}
                                  strokeDasharray={strokeDashArray(ann.lineStyle || 'dot', 1.2)}
                                />
                                {ann.text && (
                                  <SvgRichText
                                    text={ann.text}
                                    x={px + 5}
                                    y={y0 + (ann.yPct / 100) * h}
                                    fontSize={tickFontSize * 0.88}
                                    fill={ann.color || '#374151'}
                                    fontFamily={fontStack}
                                    textAnchor="start"
                                  />
                                )}
                              </g>
                            );
                          }
                          return null;
                        })}

                      {/* Data Curves */}
                      {layer.curves.map((curve) => {
                        if (!curve.visible) return null;
                        if (curve.useRightY && !layer.y2Axis) return null;
                        const activeYTrans = curve.useRightY ? y2Trans! : yTrans;
                        const activeYAxis = curve.useRightY ? layer.y2Axis! : layer.yAxis;
                        const points = collectCurvePoints(curve, workbooks, layer.xAxis.scale, activeYAxis.scale);
                        const mapped = points.map(point => ({ ...point, rawX: point.x, rawY: point.y,
                          x: xTrans.forward(point.x), y: activeYTrans.forward(point.y) }))
                          .filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
                        const validPts = mapped.filter(point => !point.masked);
                        const maskedPts = mapped.filter(point => point.masked);
                        const renderErrors = (pt: typeof validPts[number], centerX = pt.x, color = curve.color) => {
                          const cap = curve.errorBarCapWidth ?? 5;
                          const xShift = centerX - pt.x;
                          const yParts = errorBarSegments(activeYAxis, activeYTrans, pt.rawY, pt.yErr ?? 0);
                          const xParts = errorBarSegments(layer.xAxis, xTrans, pt.rawX, pt.xErr ?? 0);
                          return <g key={`err_${pt.rowIdx}`} data-error-row={pt.rowIdx} stroke={color} strokeWidth={curve.errorBarLineWidth ?? 1.2}>
                            {yParts.map((part, index) => <g key={`y${index}`} data-error-axis="y">
                              <line x1={centerX} y1={part.start} x2={centerX} y2={part.end} />
                              {part.capStart && <line x1={centerX - cap / 2} y1={part.start} x2={centerX + cap / 2} y2={part.start} />}
                              {part.capEnd && <line x1={centerX - cap / 2} y1={part.end} x2={centerX + cap / 2} y2={part.end} />}
                            </g>)}
                            {xParts.map((part, index) => <g key={`x${index}`} data-error-axis="x">
                              <line x1={part.start + xShift} y1={pt.y} x2={part.end + xShift} y2={pt.y} />
                              {part.capStart && <line x1={part.start + xShift} y1={pt.y - cap / 2} x2={part.start + xShift} y2={pt.y + cap / 2} />}
                              {part.capEnd && <line x1={part.end + xShift} y1={pt.y - cap / 2} x2={part.end + xShift} y2={pt.y + cap / 2} />}
                            </g>)}
                          </g>;
                        };

                        const isSelected =
                          selection.kind === 'curve' && selection.curveId === curve.id;

                        // Grouped Column Bar Chart & Frequency Histograms + Error Bars
                        if (curve.plotType === 'column') {
                          const groupIdx = Math.max(0, columnCurves.findIndex((c) => c.id === curve.id));
                          const groupTotal = Math.max(1, columnCurves.length);
                          const unitStepPx = barGroupWidth(columnPixels, w, curve.barWidthPct);
                          const singleBarW = unitStepPx / groupTotal;
                          const baseline = (curve.fillBaselineY ?? 0) + (curve.yOffset ?? 0);
                          const basePy = activeYTrans.forward(activeYAxis.scale === 'linear' ? baseline : Math.max(baseline, activeYAxis.min));

                          return (
                            <g
                              key={curve.id}
                              data-curve-id={curve.id}
                              clipPath={`url(#curve_clip_${layer.id}_${curve.useRightY && layer.y2Axis ? 'right' : 'left'})`}
                              style={{ cursor: 'pointer' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelect({ kind: 'curve', layerId: layer.id, curveId: curve.id });
                              }}
                            >
                              {validPts.map((pt) => {
                                const leftX =
                                  pt.x - unitStepPx / 2 + groupIdx * singleBarW + singleBarW * 0.06;
                                const bw = singleBarW * 0.88;
                                const breakEdge = activeYAxis.axisBreak && activeYTrans.segment(pt.rawY) === 0
                                  ? activeYAxis.axisBreak.from : activeYAxis.axisBreak?.to;
                                const visibleBase = Number.isFinite(basePy) ? basePy
                                  : breakEdge !== undefined ? activeYTrans.forward(breakEdge) : NaN;
                                if (!Number.isFinite(visibleBase)) return null;
                                const topY = Math.min(pt.y, visibleBase);
                                const bh = Math.abs(visibleBase - pt.y);
                                const centerBarX = leftX + bw / 2;

                                return (
                                  <g key={pt.rowIdx} data-source-row={pt.rowIdx}>
                                    <rect
                                      data-plot-bar={curve.id}
                                      x={leftX}
                                      y={topY}
                                      width={bw}
                                      height={bh}
                                      fill={curve.color}
                                      fillOpacity={curve.fillOpacity ?? 0.85}
                                      stroke={curve.lineWidth > 0 ? '#111111' : 'none'}
                                      strokeWidth={curve.lineWidth}
                                    />
                                    {renderErrors(pt, centerBarX, '#111111')}
                                  </g>
                                );
                              })}
                            </g>
                          );
                        }

                        // Line / Scatter / Line+Symbol / Area / Peak Fill / Stacked Offset
                        const showLine = curve.plotType !== 'scatter';
                        const showSymbols =
                          curve.plotType === 'scatter' ||
                          curve.plotType === 'line_symbol' ||
                          curve.symbolShape !== 'none';
                        // Missing rows and direct jumps across either axis break are gaps.
                        const segments = splitMappedSegments(validPts, xTrans, activeYTrans);
                        const pathD = showLine
                          ? segments.map((points) => buildSmoothSvgPath(points, curve.connectMode)).join(' ')
                          : '';

                        const baselineDataY = (curve.fillBaselineY ?? 0) + (curve.yOffset ?? 0);
                        const basePy = activeYTrans.forward(activeYAxis.scale === 'linear'
                          ? baselineDataY : Math.max(baselineDataY, activeYAxis.min));

                        const areaPathD = Number.isFinite(basePy) && (curve.fillArea || curve.plotType === 'area' || curve.plotType === 'peak_fill')
                          ? segments.filter((points) => points.length >= 2).map((points) =>
                            `${buildSmoothSvgPath(points, curve.connectMode)} L ${points.at(-1)!.x.toFixed(2)} ${basePy.toFixed(2)} L ${points[0].x.toFixed(2)} ${basePy.toFixed(2)} Z`
                          ).join(' ')
                          : '';

                        return (
                          <g
                            key={curve.id}
                            data-curve-id={curve.id}
                            clipPath={`url(#curve_clip_${layer.id}_${curve.useRightY && layer.y2Axis ? 'right' : 'left'})`}
                            style={{ cursor: 'pointer' }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect({ kind: 'curve', layerId: layer.id, curveId: curve.id });
                            }}
                          >
                            {areaPathD && (
                              <path
                                d={areaPathD}
                                fill={curve.color}
                                fillOpacity={curve.fillOpacity || 0.22}
                                stroke="none"
                              />
                            )}
                            {/* Invisible wider hit target for effortless clicking */}
                            {pathD && (
                              <path
                                d={pathD}
                                fill="none"
                                stroke="transparent"
                                strokeWidth={Math.max(10, curve.lineWidth * 4)}
                              />
                            )}
                            {pathD && (
                              <path
                                d={pathD}
                                data-plot-line={curve.id}
                                fill="none"
                                stroke={curve.color}
                                data-export-stroke-width={curve.lineWidth}
                                strokeWidth={isSelected ? curve.lineWidth + 0.7 : curve.lineWidth}
                                strokeDasharray={strokeDashArray(curve.lineStyle, curve.lineWidth)}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            )}

                            {/* Error columns are optional and are masked independently of the data point. */}
                            {validPts.map(pt => renderErrors(pt))}

                            {/* Geometric Symbols */}
                            {showSymbols && curve.symbolShape !== 'none' && (
                              <g opacity={curve.symbolOpacity}>
                                {validPts.map((pt, idx) => {
                                  const skip = Math.max(1, curve.symbolSkip || 1);
                                  if (idx % skip !== 0) return null;
                                  return renderOriginSymbol(
                                    curve.symbolShape,
                                    pt.x,
                                    pt.y,
                                    curve.symbolSize,
                                    curve.color,
                                    curve.symbolHollow,
                                    Math.max(1.2, curve.lineWidth * 0.72),
                                    `sym_${pt.rowIdx}`
                                  );
                                })}
                              </g>
                            )}

                            {/* Masked Outlier Red Crosses */}
                            {maskedPts.map((mp) => (
                              <g key={`msk_${mp.rowIdx}`} stroke="#DC2626" strokeWidth={1.6}>
                                <line x1={mp.x - 4} y1={mp.y - 4} x2={mp.x + 4} y2={mp.y + 4} />
                                <line x1={mp.x - 4} y1={mp.y + 4} x2={mp.x + 4} y2={mp.y - 4} />
                              </g>
                            ))}
                          </g>
                        );
                      })}
                    </g>

                    {/* ==================== Crisp Origin 4-Sided Axis Box & Ticks ==================== */}
                    {/* Bottom X Axis */}
                    {layer.xAxis.showLine && (
                      <line
                        x1={x0}
                        y1={y0 + h}
                        x2={x0 + w}
                        y2={y0 + h}
                        stroke={layer.xAxis.color}
                        strokeWidth={layer.xAxis.lineWidth}
                        strokeLinecap="square"
                        style={{ cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'xAxis' });
                        }}
                      />
                    )}
                    {/* Top Opposite Mirror Line */}
                    {layer.xAxis.showOppositeLine && (
                      <line
                        x1={x0}
                        y1={y0}
                        x2={x0 + w}
                        y2={y0}
                        stroke={layer.xAxis.color}
                        strokeWidth={layer.xAxis.lineWidth}
                        strokeLinecap="square"
                      />
                    )}
                    {/* Left Y Axis */}
                    {layer.yAxis.showLine && (
                      <line
                        x1={x0}
                        y1={y0}
                        x2={x0}
                        y2={y0 + h}
                        stroke={layer.yAxis.color}
                        strokeWidth={layer.yAxis.lineWidth}
                        strokeLinecap="square"
                        style={{ cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'yAxis' });
                        }}
                      />
                    )}
                    {/* Right Opposite Mirror Line OR Independent Y2 Axis */}
                    {(layer.yAxis.showOppositeLine || layer.y2Axis) && (
                      <line
                        x1={x0 + w}
                        y1={y0}
                        x2={x0 + w}
                        y2={y0 + h}
                        stroke={layer.y2Axis ? layer.y2Axis.color : layer.yAxis.color}
                        strokeWidth={layer.y2Axis ? layer.y2Axis.lineWidth : layer.yAxis.lineWidth}
                        strokeLinecap="square"
                        style={{ cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({
                            kind: 'axis',
                            layerId: layer.id,
                            axisKey: layer.y2Axis ? 'y2Axis' : 'yAxis',
                          });
                        }}
                      />
                    )}

                    {/* X Major & Minor Ticks + Labels */}
                    {xTicks.majors.map((tv, idx) => {
                      const px = xTrans.forward(tv);
                      if (px < x0 - 1 || px > x0 + w + 1) return null;
                      const dir = layer.xAxis.tickDir;
                      const yIn = dir === 'in' || dir === 'both' ? y0 + h - majorLen : y0 + h;
                      const yOut = dir === 'out' || dir === 'both' ? y0 + h + majorLen : y0 + h;

                      const catIndex = Math.round(tv);
                      const labelText =
                        categoricalLabels &&
                        Math.abs(tv - catIndex) < 1e-4 &&
                        categoricalLabels[catIndex] != null
                          ? categoricalLabels[catIndex]
                          : formatAxisTick(tv, layer.xAxis);

                      return (
                        <g key={`xt_${idx}`}>
                          {dir !== 'none' && (
                            <line
                              x1={px}
                              y1={yIn}
                              x2={px}
                              y2={yOut}
                              stroke={layer.xAxis.color}
                              strokeWidth={layer.xAxis.lineWidth}
                            />
                          )}
                          {layer.xAxis.showOppositeLine && layer.xAxis.oppositeTickDir !== 'none' && (
                            <line
                              x1={px}
                              y1={y0}
                              x2={px}
                              y2={
                                layer.xAxis.oppositeTickDir === 'out'
                                  ? y0 - majorLen
                                  : y0 + majorLen
                              }
                              stroke={layer.xAxis.color}
                              strokeWidth={layer.xAxis.lineWidth}
                            />
                          )}
                          {layer.xAxis.showLabels && (
                            <SvgRichText
                              text={labelText}
                              x={px}
                              y={yOut + tickFontSize * 1.15}
                              fontSize={tickFontSize}
                              fill={layer.xAxis.color}
                              fontFamily={fontStack}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'xAxis' });
                              }}
                            />
                          )}
                        </g>
                      );
                    })}
                    {xTicks.minors.map((tv, idx) => {
                      const px = xTrans.forward(tv);
                      if (px <= x0 || px >= x0 + w) return null;
                      const dir = layer.xAxis.tickDir;
                      return (
                        <g key={`xtm_${idx}`}>
                          {dir !== 'none' && (
                            <line
                              x1={px}
                              y1={dir === 'in' || dir === 'both' ? y0 + h - minorLen : y0 + h}
                              x2={px}
                              y2={dir === 'out' || dir === 'both' ? y0 + h + minorLen : y0 + h}
                              stroke={layer.xAxis.color}
                              strokeWidth={layer.xAxis.lineWidth * 0.85}
                            />
                          )}
                          {layer.xAxis.showOppositeLine && layer.xAxis.oppositeTickDir !== 'none' && (
                            <line
                              x1={px}
                              y1={y0}
                              x2={px}
                              y2={y0 + minorLen}
                              stroke={layer.xAxis.color}
                              strokeWidth={layer.xAxis.lineWidth * 0.85}
                            />
                          )}
                        </g>
                      );
                    })}

                    {/* X Axis Break Double Slash Marks */}
                    {xTrans.gap && (() => {
                      const bx = xTrans.gap.center;
                      return (
                        <g stroke={layer.xAxis.color} strokeWidth={layer.xAxis.lineWidth}>
                          <rect x={bx - 4} y={y0 + h - 4} width={8} height={8} fill="#ffffff" stroke="none" />
                          <line x1={bx - 5} y1={y0 + h + 5} x2={bx - 1} y2={y0 + h - 5} />
                          <line x1={bx + 1} y1={y0 + h + 5} x2={bx + 5} y2={y0 + h - 5} />
                        </g>
                      );
                    })()}

                    {/* Left Y Major & Minor Ticks + Labels */}
                    {yTicks.majors.map((tv, idx) => {
                      const py = yTrans.forward(tv);
                      if (py < y0 - 1 || py > y0 + h + 1) return null;
                      const dir = layer.yAxis.tickDir;
                      const xIn = dir === 'in' || dir === 'both' ? x0 + majorLen : x0;
                      const xOut = dir === 'out' || dir === 'both' ? x0 - majorLen : x0;

                      return (
                        <g key={`yt_${idx}`}>
                          {dir !== 'none' && (
                            <line
                              x1={xOut}
                              y1={py}
                              x2={xIn}
                              y2={py}
                              stroke={layer.yAxis.color}
                              strokeWidth={layer.yAxis.lineWidth}
                            />
                          )}
                          {layer.yAxis.showOppositeLine &&
                            !layer.y2Axis &&
                            layer.yAxis.oppositeTickDir !== 'none' && (
                              <line
                                x1={x0 + w}
                                y1={py}
                                x2={
                                  layer.yAxis.oppositeTickDir === 'out'
                                    ? x0 + w + majorLen
                                    : x0 + w - majorLen
                                }
                                y2={py}
                                stroke={layer.yAxis.color}
                                strokeWidth={layer.yAxis.lineWidth}
                              />
                            )}
                          {layer.yAxis.showLabels && (
                            <SvgRichText
                              text={formatAxisTick(tv, layer.yAxis)}
                              dataAxisPart="y-label"
                              x={xOut - 6}
                              y={py + tickFontSize * 0.34}
                              fontSize={tickFontSize}
                              fill={layer.yAxis.color}
                              fontFamily={fontStack}
                              textAnchor="end"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'yAxis' });
                              }}
                            />
                          )}
                        </g>
                      );
                    })}
                    {yTicks.minors.map((tv, idx) => {
                      const py = yTrans.forward(tv);
                      if (py <= y0 || py >= y0 + h) return null;
                      const dir = layer.yAxis.tickDir;
                      return (
                        <g key={`ytm_${idx}`}>
                          {dir !== 'none' && (
                            <line
                              x1={dir === 'out' || dir === 'both' ? x0 - minorLen : x0}
                              y1={py}
                              x2={dir === 'in' || dir === 'both' ? x0 + minorLen : x0}
                              y2={py}
                              stroke={layer.yAxis.color}
                              strokeWidth={layer.yAxis.lineWidth * 0.85}
                            />
                          )}
                          {layer.yAxis.showOppositeLine &&
                            !layer.y2Axis &&
                            layer.yAxis.oppositeTickDir !== 'none' && (
                              <line
                                x1={x0 + w}
                                y1={py}
                                x2={x0 + w - minorLen}
                                y2={py}
                                stroke={layer.yAxis.color}
                                strokeWidth={layer.yAxis.lineWidth * 0.85}
                              />
                            )}
                        </g>
                      );
                    })}

                    {/* Optional Double-Y Right Axis (y2Axis) */}
                    {layer.y2Axis &&
                      y2Trans &&
                      y2Ticks &&
                      y2Ticks.majors.map((tv, idx) => {
                        const py = y2Trans.forward(tv);
                        if (py < y0 - 1 || py > y0 + h + 1) return null;
                        const y2 = layer.y2Axis!;
                        const xIn = y2.tickDir === 'in' || y2.tickDir === 'both' ? x0 + w - majorLen : x0 + w;
                        const xOut = y2.tickDir === 'out' || y2.tickDir === 'both' ? x0 + w + majorLen : x0 + w;
                        return (
                          <g key={`y2t_${idx}`}>
                            <line
                              x1={xIn}
                              y1={py}
                              x2={xOut}
                              y2={py}
                              stroke={y2.color}
                              strokeWidth={y2.lineWidth}
                            />
                            {y2.showLabels && <SvgRichText
                              dataAxisPart="y2-label"
                              text={formatAxisTick(tv, y2)}
                              x={xOut + 6}
                              y={py + tickFontSize * 0.34}
                              fontSize={tickFontSize}
                              fill={y2.color}
                              fontFamily={fontStack}
                              textAnchor="start"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'y2Axis' });
                              }}
                            />}
                          </g>
                        );
                      })}
                    {layer.y2Axis &&
                      y2Trans &&
                      y2Ticks &&
                      y2Ticks.minors.map((tv, idx) => {
                        const py = y2Trans.forward(tv);
                        if (py <= y0 || py >= y0 + h) return null;
                        const y2 = layer.y2Axis!;
                        const dir = y2.tickDir;
                        if (dir === 'none') return null;
                        return (
                          <line
                            key={`y2tm_${idx}`}
                            x1={dir === 'in' || dir === 'both' ? x0 + w - minorLen : x0 + w}
                            y1={py}
                            x2={dir === 'out' || dir === 'both' ? x0 + w + minorLen : x0 + w}
                            y2={py}
                            stroke={y2.color}
                            strokeWidth={y2.lineWidth * 0.85}
                          />
                        );
                      })}

                    {/* Matrix 2D Colorbar on Right Side */}
                    {matrixObj && (() => {
                      const palette = COLOR_PALETTES[matrixObj.palette]?.colors ?? COLOR_PALETTES.viridis.colors;
                      const cbX = x0 + w + 18;
                      const cbW = 14;
                      const steps = 40;
                      let zMin = Infinity,
                        zMax = -Infinity;
                      for (const r of matrixObj.values) {
                        for (const v of r) {
                          if (v < zMin) zMin = v;
                          if (v > zMax) zMax = v;
                        }
                      }
                      return (
                        <g>
                          {Array.from({ length: steps }, (_, i) => {
                            const frac = i / (steps - 1);
                            return (
                              <rect
                                key={i}
                                x={cbX}
                                y={y0 + h - ((i + 1) / steps) * h}
                                width={cbW}
                                height={h / steps + 0.6}
                                fill={interpolatePaletteColor(palette, frac)}
                              />
                            );
                          })}
                          <rect
                            x={cbX}
                            y={y0}
                            width={cbW}
                            height={h}
                            fill="none"
                            stroke="#111111"
                            strokeWidth={1.2}
                          />
                          {[0, 0.25, 0.5, 0.75, 1].map((f, idx) => {
                            const py = y0 + h - f * h;
                            const val = zMin + f * (zMax - zMin);
                            return (
                              <g key={idx}>
                                <line x1={cbX + cbW - 4} y1={py} x2={cbX + cbW} y2={py} stroke="#111111" />
                                <text
                                  x={cbX + cbW + 5}
                                  y={py + 4}
                                  fontSize={tickFontSize * 0.85}
                                  fontFamily={fontStack}
                                  fill="#111111"
                                >
                                  {Math.round(val)}
                                </text>
                              </g>
                            );
                          })}
                          <SvgRichText
                            text={matrixObj.zTitle}
                            x={cbX + cbW + 40}
                            y={y0 + h / 2}
                            fontSize={titleFontSize * 0.9}
                            fontWeight={600}
                            fontFamily={fontStack}
                            transform={`rotate(-90, ${cbX + cbW + 40}, ${y0 + h / 2})`}
                          />
                        </g>
                      );
                    })()}

                    {/* Axis Titles */}
                    {layer.xAxis.title && (
                      <SvgRichText
                        text={layer.xAxis.title}
                        x={x0 + w / 2}
                        y={y0 + h + (layer.isInset ? 28 : 44)}
                        fontSize={titleFontSize}
                        fontWeight={600}
                        fill={layer.xAxis.color}
                        fontFamily={fontStack}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'xAxis' });
                        }}
                      />
                    )}
                    {layer.yAxis.title && (
                      <SvgRichText
                        text={layer.yAxis.title}
                        dataAxisPart="y-title"
                        x={leftTitleX}
                        y={y0 + h / 2}
                        fontSize={titleFontSize}
                        fontWeight={600}
                        fill={layer.yAxis.color}
                        fontFamily={fontStack}
                        transform={`rotate(-90, ${leftTitleX}, ${y0 + h / 2})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'yAxis' });
                        }}
                      />
                    )}
                    {layer.y2Axis?.title && (
                      <SvgRichText
                        dataAxisPart="y2-title"
                        text={layer.y2Axis.title}
                        x={rightTitleX}
                        y={y0 + h / 2}
                        fontSize={titleFontSize}
                        fontWeight={600}
                        fill={layer.y2Axis.color}
                        fontFamily={fontStack}
                        transform={`rotate(-90, ${rightTitleX}, ${y0 + h / 2})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect({ kind: 'axis', layerId: layer.id, axisKey: 'y2Axis' });
                        }}
                      />
                    )}

                    {/* ==================== Draggable Origin Legend Box ==================== */}
                    {layer.legend.visible && layer.curves.some((c) => c.visible) && (() => {
                      const visCurves = layer.curves.filter((c) => c.visible);
                      const lx = x0 + (layer.legend.xPct / 100) * w;
                      const ly = y0 + (layer.legend.yPct / 100) * h;
                      const lFont = layer.legend.fontSize * fontScale;
                      const rowH = lFont * 1.62;
                      const maxChars = Math.max(
                        12,
                        ...visCurves.map((c) => c.name.replace(/[_^{}\\]/g, '').length)
                      );
                      const boxW = Math.min(w * 0.68, 42 + maxChars * lFont * 0.56);
                      const boxH = visCurves.length * rowH + 10;

                      return (
                        <g
                          style={{ cursor: activeTool === 'pointer' ? 'grab' : 'pointer' }}
                          onMouseDown={(e) => {
                            if (activeTool !== 'pointer') return;
                            const pt = clientToSvgPoint(e);
                            if (!pt) return;
                            e.stopPropagation();
                            onSelect({ kind: 'legend', layerId: layer.id });
                            setDraggingItem({
                              type: 'legend',
                              layerId: layer.id,
                              startSvgX: pt.x,
                              startSvgY: pt.y,
                              origXPct: layer.legend.xPct,
                              origYPct: layer.legend.yPct,
                            });
                          }}
                        >
                          <rect
                            x={lx}
                            y={ly}
                            width={boxW}
                            height={boxH}
                            fill={layer.legend.backgroundColor || 'rgba(255,255,255,0.92)'}
                            stroke={layer.legend.framed ? '#111111' : 'transparent'}
                            strokeWidth={1.0}
                          />
                          {visCurves.map((cv, idx) => {
                            const cy = ly + 6 + idx * rowH + rowH * 0.48;
                            const sampleX1 = lx + 8;
                            const sampleX2 = lx + 34;
                            const midX = (sampleX1 + sampleX2) / 2;

                            return (
                              <g key={cv.id}>
                                {cv.plotType === 'column' || cv.plotType === 'peak_fill' ? (
                                  <rect
                                    x={sampleX1 + 2}
                                    y={cy - 4.5}
                                    width={22}
                                    height={9}
                                    fill={cv.color}
                                    fillOpacity={cv.plotType === 'peak_fill' ? 0.35 : cv.fillOpacity ?? 0.85}
                                    stroke={
                                      cv.plotType === 'column'
                                        ? cv.lineWidth > 0
                                          ? '#111111'
                                          : 'none'
                                        : cv.color
                                    }
                                    strokeWidth={cv.plotType === 'column' ? Math.min(cv.lineWidth, 1.0) : 1.1}
                                  />
                                ) : (
                                  <>
                                    {cv.plotType !== 'scatter' && (
                                      <line
                                        x1={sampleX1}
                                        y1={cy}
                                        x2={sampleX2}
                                        y2={cy}
                                        stroke={cv.color}
                                        strokeWidth={cv.lineWidth}
                                        strokeDasharray={strokeDashArray(cv.lineStyle, cv.lineWidth)}
                                      />
                                    )}
                                    {(cv.plotType === 'scatter' ||
                                      cv.plotType === 'line_symbol' ||
                                      cv.symbolShape !== 'none') &&
                                      renderOriginSymbol(
                                        cv.symbolShape,
                                        midX,
                                        cy,
                                        Math.min(5, cv.symbolSize),
                                        cv.color,
                                        cv.symbolHollow,
                                        1.3
                                      )}
                                  </>
                                )}
                                <SvgRichText
                                  text={cv.name}
                                  x={sampleX2 + 7}
                                  y={cy + lFont * 0.34}
                                  fontSize={lFont}
                                  fill="#111111"
                                  fontFamily={fontStack}
                                  textAnchor="start"
                                />
                              </g>
                            );
                          })}
                        </g>
                      );
                    })()}

                    {/* ==================== Draggable Origin Embedded Fit Tables, Text, Arrows & Brackets ==================== */}
                    {layer.annotations
                      .filter((a) => a.type !== 'refline')
                      .map((ann) => {
                        const ax = x0 + (ann.xPct / 100) * w;
                        const ay = y0 + (ann.yPct / 100) * h;

                        const startDrag = (e: React.MouseEvent, visibleAnchor?: { xPct: number; yPct: number }) => {
                          if (activeTool !== 'pointer') return;
                          const pt = clientToSvgPoint(e);
                          if (!pt) return;
                          e.stopPropagation();
                          onSelect({
                            kind: 'annotation',
                            layerId: layer.id,
                            annotationId: ann.id,
                          });
                          setDraggingItem({
                            type: 'annotation',
                            layerId: layer.id,
                            annotationId: ann.id,
                            startSvgX: pt.x,
                            startSvgY: pt.y,
                            origXPct: visibleAnchor?.xPct ?? ann.xPct,
                            origYPct: visibleAnchor?.yPct ?? ann.yPct,
                          });
                        };

                        if (ann.type === 'fit_table' && ann.fitTableRows) {
                          const tFont = 10.5 * fontScale;
                          const table = layoutFitTable(ann.fitTableTitle || 'Curve Fit', ann.fitTableRows, tFont, 300 * fontScale);
                          // Long formulas grow rows, never overlap or get clipped. Exceptionally tall tables
                          // fit as one SVG group, preserving all text and the same export/drag geometry.
                          const tableScale = Math.min(1, (graph.widthPx - 16) / table.width, (graph.heightPx - 16) / table.height);
                          const tableX = Math.max(8, Math.min(ax, graph.widthPx - table.width * tableScale - 8));
                          const tableY = Math.max(8, Math.min(ay, graph.heightPx - table.height * tableScale - 8));
                          const visibleAnchor = { xPct: (tableX - x0) / w * 100, yPct: (tableY - y0) / h * 100 };
                          const textLines = (lines: typeof table.header, x: number, top: number, size: number, lineHeight: number, color: string, bold = false) =>
                            lines.map((line, lineIndex) => <SvgRichText key={lineIndex} text="" richSpans={line.spans}
                              x={x} y={top + table.padding + size + lineIndex * lineHeight} fontSize={size}
                              fontWeight={bold ? 700 : 500} fill={color} fontFamily={fontStack} textAnchor="start" />);

                          return (
                            <g key={ann.id} data-fit-table={ann.id}
                              transform={`translate(${tableX}, ${tableY}) scale(${tableScale})`}
                              style={{ cursor: 'grab' }} onMouseDown={e => startDrag(e, visibleAnchor)}>
                              <rect data-fit-table-box="true" x={0} y={0} width={table.width} height={table.height}
                                fill="#ffffff" fillOpacity={0.96} stroke="#111111" strokeWidth={1} />
                              <rect x={0} y={0} width={table.width} height={table.headerHeight}
                                fill="#F3F4F6" stroke="#111111" strokeWidth={0.8} />
                              <g data-fit-table-header="true">
                                {textLines(table.header, table.padding, 0, tFont, table.headerLineHeight, '#111111', true)}
                              </g>
                              <line data-fit-table-divider="true" x1={table.firstColumnWidth} y1={table.headerHeight}
                                x2={table.firstColumnWidth} y2={table.height} stroke="#9CA3AF" strokeWidth={0.7} />
                              {table.rows.map((row, rowIndex) => <g key={rowIndex} data-fit-row={rowIndex}
                                data-row-top={row.top} data-row-height={row.height}>
                                {rowIndex > 0 && <line x1={0} y1={row.top} x2={table.width} y2={row.top} stroke="#D1D5DB" strokeWidth={0.65} />}
                                <g data-fit-cell="label">
                                  {textLines(row.label, table.padding, row.top, table.bodyFontSize, table.bodyLineHeight, '#374151')}
                                </g>
                                <g data-fit-cell="value">
                                  {textLines(row.value, table.firstColumnWidth + table.padding, row.top, table.bodyFontSize, table.bodyLineHeight, '#111111')}
                                </g>
                              </g>)}
                            </g>
                          );
                        }

                        if (ann.type === 'significance') {
                          const sx1 =
                            ann.dataX !== undefined ? xTrans.forward(ann.dataX) : ax;
                          const sx2 =
                            ann.dataX2 !== undefined ? xTrans.forward(ann.dataX2) : ax + 80;
                          const sy =
                            ann.dataY !== undefined ? yTrans.forward(ann.dataY) : ay;
                          if (![sx1, sx2, sy].every(Number.isFinite)) return null;
                          return (
                            <g key={ann.id} onMouseDown={startDrag} style={{ cursor: 'pointer' }}>
                              <path
                                d={`M ${sx1} ${sy + 7} V ${sy} H ${sx2} V ${sy + 7}`}
                                fill="none"
                                stroke={ann.color || '#111111'}
                                strokeWidth={1.2}
                              />
                              <text
                                x={(sx1 + sx2) / 2}
                                y={sy - 5}
                                textAnchor="middle"
                                fontSize={11}
                                fontWeight={700}
                                fontFamily={fontStack}
                                fill={ann.color || '#111111'}
                              >
                                {ann.text || '***'}
                              </text>
                            </g>
                          );
                        }

                        if (ann.type === 'arrow') {
                          const x2 = x0 + ((ann.x2Pct ?? ann.xPct + 10) / 100) * w;
                          const y2 = y0 + ((ann.y2Pct ?? ann.yPct - 10) / 100) * h;
                          return (
                            <g key={ann.id} onMouseDown={startDrag} style={{ cursor: 'grab' }}>
                              <line
                                x1={x2}
                                y1={y2}
                                x2={ax}
                                y2={ay}
                                stroke={ann.color || '#111111'}
                                strokeWidth={1.4}
                                markerEnd="url(#origin-arrowhead)"
                              />
                              {ann.text && (
                                <SvgRichText
                                  text={ann.text}
                                  x={x2}
                                  y={y2 - 5}
                                  fontSize={ann.fontSize || 11.5}
                                  fill={ann.color || '#111111'}
                                  fontFamily={fontStack}
                                />
                              )}
                            </g>
                          );
                        }

                        return (
                          <g key={ann.id} onMouseDown={startDrag} style={{ cursor: 'grab' }}>
                            <SvgRichText
                              text={ann.text || ''}
                              x={ax}
                              y={ay}
                              fontSize={ann.fontSize || 12}
                              fontWeight={ann.bold ? 700 : 500}
                              fill={ann.color || '#111111'}
                              fontFamily={fontStack}
                              textAnchor="start"
                            />
                          </g>
                        );
                      })}
                  </g>
                );
              })}

              {/* Interactive Data/Screen Reader Target Crosshair */}
              {cursorReadout && (
                <g pointerEvents="none" data-export-exclude="true">
                  <line
                    x1={cursorReadout.svgX - 10}
                    y1={cursorReadout.svgY}
                    x2={cursorReadout.svgX + 10}
                    y2={cursorReadout.svgY}
                    stroke="#DC2626"
                    strokeWidth={1.5}
                  />
                  <line
                    x1={cursorReadout.svgX}
                    y1={cursorReadout.svgY - 10}
                    x2={cursorReadout.svgX}
                    y2={cursorReadout.svgY + 10}
                    stroke="#DC2626"
                    strokeWidth={1.5}
                  />
                  <rect
                    x={cursorReadout.svgX - 5}
                    y={cursorReadout.svgY - 5}
                    width={10}
                    height={10}
                    fill="none"
                    stroke="#DC2626"
                    strokeWidth={1.4}
                  />
                </g>
              )}

              {/* Interactive Zoom / Mask Selection Box */}
              {dragBox && (
                <rect data-export-exclude="true"
                  x={Math.min(dragBox.x0, dragBox.x1)}
                  y={Math.min(dragBox.y0, dragBox.y1)}
                  width={Math.abs(dragBox.x1 - dragBox.x0)}
                  height={Math.abs(dragBox.y1 - dragBox.y0)}
                  fill={
                    activeTool === 'mask_brush'
                      ? 'rgba(220, 38, 38, 0.12)'
                      : 'rgba(26, 86, 219, 0.10)'
                  }
                  stroke={activeTool === 'mask_brush' ? '#DC2626' : '#1A56DB'}
                  strokeWidth={1.3}
                  strokeDasharray="4 3"
                  pointerEvents="none"
                />
              )}
            </svg>
          </div>

          {cursorReadout && <div className="readout-hud">{cursorReadout.label}</div>}
        </div>
      </div>
    </div>
  );
};
