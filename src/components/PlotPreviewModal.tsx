import React, { useMemo, useState } from 'react';
import {
  Activity,
  AreaChart,
  BarChart3,
  Check,
  Layers,
  LineChart,
  ScatterChart,
  X,
} from 'lucide-react';
import type {
  AxisScaleType,
  ColorPaletteId,
  GraphPage,
  JournalPresetId,
  MatrixBook,
  OriginProject,
  PlotType,
  Workbook,
} from '../types/origin';
import {
  COLOR_PALETTES,
  JOURNAL_PRESETS,
  applyJournalPresetToGraph,
  applyPaletteToGraph,
} from '../core/palettesAndPresets';
import { CURATED_PUBLICATION_PALETTES } from '../core/natureStylePresets';
import { ScientificGraphCanvas } from './ScientificGraphCanvas';
import { categoryLabels, collectCurvePoints, rescalePlotLayer } from '../core/plotData';

interface Props {
  project: OriginProject;
  initialWorkbookId?: string;
  initialSelectedYColIds?: string[];
  initialPlotType?: PlotType;
  onCancel: () => void;
  onConfirm: (graph: GraphPage, openSplitWithWorkbookId: string | null) => void;
}

const PLOT_TYPE_OPTIONS: {
  id: PlotType;
  label: string;
  desc: string;
  icon: React.FC<{ size?: number }>;
}[] = [
  { id: 'line', label: '折线图', desc: 'Line', icon: Activity },
  { id: 'scatter', label: '散点图', desc: 'Scatter', icon: ScatterChart },
  { id: 'line_symbol', label: '点线图', desc: 'Line+Symbol', icon: LineChart },
  { id: 'stacked_offset', label: '堆叠偏移图', desc: 'Stacked Y', icon: Layers },
  { id: 'column', label: '分组柱状图', desc: 'Column', icon: BarChart3 },
  { id: 'area', label: '面积填充', desc: 'Area', icon: AreaChart },
];

export const PlotPreviewModal: React.FC<Props> = ({
  project,
  initialWorkbookId,
  initialSelectedYColIds,
  initialPlotType = 'line_symbol',
  onCancel,
  onConfirm,
}) => {
  const defaultWb: Workbook | undefined =
    project.workbooks.find((w) => w.id === initialWorkbookId) ?? project.workbooks[0];

  const [previewId] = useState(() => `gr_preview_${crypto.randomUUID()}`);
  const [wbId, setWbId] = useState<string>(defaultWb?.id ?? '');
  const activeWb = project.workbooks.find((w) => w.id === wbId) ?? defaultWb;

  const [sheetId, setSheetId] = useState<string>(
    activeWb?.activeSheetId ?? activeWb?.sheets[0]?.id ?? ''
  );
  const activeSheet =
    activeWb?.sheets.find((s) => s.id === sheetId) ?? activeWb?.sheets[0];

  const defaultXCol =
    activeSheet?.columns.find((c) => c.designation === 'X') ?? activeSheet?.columns[0];
  const [xColId, setXColId] = useState<string>(defaultXCol?.id ?? '');

  const [yColIds, setYColIds] = useState<string[]>(() => {
    if (initialSelectedYColIds && initialSelectedYColIds.length > 0) {
      const valid = initialSelectedYColIds.filter((id) => activeSheet?.columns.some(c => c.id === id && c.id !== defaultXCol?.id && c.designation !== 'yEr' && c.designation !== 'xEr'));
      if (valid.length) return valid;
    }
    return (
      activeSheet?.columns
        .filter((c) => c.id !== defaultXCol?.id && c.designation === 'Y')
        .map((c) => c.id) ?? []
    );
  });

  const [yErrByY, setYErrByY] = useState<Record<string, string>>({});
  const [xErrByY, setXErrByY] = useState<Record<string, string>>({});
  const [rightYIds, setRightYIds] = useState<string[]>([]);
  const [rightYScale, setRightYScale] = useState<AxisScaleType>('linear');
  const [plotType, setPlotType] = useState<PlotType>(initialPlotType);
  const [histogramMode, setHistogramMode] = useState<boolean>(false);
  const [journalPreset, setJournalPreset] = useState<JournalPresetId>('nature');
  const [colorPalette, setColorPalette] = useState<ColorPaletteId>('nature_npg');
  const [xScale, setXScale] = useState<AxisScaleType>('linear');
  const [yScale, setYScale] = useState<AxisScaleType>('linear');
  const [xReversed, setXReversed] = useState<boolean>(false);
  const [graphName, setGraphName] = useState<string>(
    `Graph${project.graphs.length + 1}`
  );
  const [openSplit, setOpenSplit] = useState<boolean>(false);

  const handleWorkbookChange = (nextWbId: string) => {
    setWbId(nextWbId);
    const nextWb = project.workbooks.find((w) => w.id === nextWbId);
    const nextSh = nextWb?.sheets[0];
    setSheetId(nextSh?.id ?? '');
    const nextX = nextSh?.columns.find((c) => c.designation === 'X') ?? nextSh?.columns[0];
    setXColId(nextX?.id ?? '');
    setYColIds(
      nextSh?.columns
        .filter((c) => c.id !== nextX?.id && c.designation === 'Y')
        .map((c) => c.id) ?? []
    );
    setYErrByY({}); setXErrByY({}); setRightYIds([]);
  };

  const handleSheetChange = (nextSheetId: string) => {
    setSheetId(nextSheetId);
    const nextSh = activeWb?.sheets.find((s) => s.id === nextSheetId);
    const nextX = nextSh?.columns.find((c) => c.designation === 'X') ?? nextSh?.columns[0];
    setXColId(nextX?.id ?? '');
    setYColIds(
      nextSh?.columns
        .filter((c) => c.id !== nextX?.id && c.designation === 'Y')
        .map((c) => c.id) ?? []
    );
    setYErrByY({}); setXErrByY({}); setRightYIds([]);
  };

  const toggleYCol = (colId: string) => {
    setYColIds((prev) =>
      prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId]
    );
  };

  const previewGraph: GraphPage | null = useMemo(() => {
    if (!activeWb || !activeSheet) return null;
    const xCol = activeSheet.columns.find((c) => c.id === xColId);
    if (!xCol) return null;
    const yCols = activeSheet.columns.filter((c) => yColIds.includes(c.id) && c.id !== xCol.id);
    if (!xCol || yCols.length === 0) return null;

    // Raw paired rows determine an additive stacked offset; axis-domain filtering follows the offset.
    const rawPoints = yCols.flatMap(yc => collectCurvePoints({
      workbookId: activeWb.id, sheetId: activeSheet.id, xColId: xCol.id, yColId: yc.id, yOffset: 0,
    } as GraphPage['layers'][number]['curves'][number], [activeWb], xScale, 'linear').filter(p => !p.masked));
    if (!rawPoints.length) return null;
    const yMinRaw = rawPoints.reduce((a, p) => Math.min(a, p.y), Infinity);
    const yMaxRaw = rawPoints.reduce((a, p) => Math.max(a, p.y), -Infinity);
    const ySpan = yMaxRaw - yMinRaw || Math.abs(yMinRaw) || 1;
    const palette = COLOR_PALETTES[colorPalette].colors;

    const baseGraph: GraphPage = {
      id: previewId,
      name: graphName.trim() || `Graph${project.graphs.length + 1}`,
      longName: `${activeWb.name} — ${activeSheet.name}`,
      folderId: project.activeFolderId || activeWb.folderId,
      journalPreset,
      fontFamily: JOURNAL_PRESETS[journalPreset].fontFamily,
      baseFontSize: JOURNAL_PRESETS[journalPreset].baseFontSize,
      widthPx: 660,
      heightPx: 470,
      dpi: 600,
      backgroundColor: '#ffffff',
      activeLayerId: `${previewId}_layer`,
      layers: [
        {
          id: `${previewId}_layer`,
          name: 'Layer 1',
          bounds: { left: 13, top: 8, width: 82, height: 78 },
          xAxis: {
            title: xCol.units
              ? `${xCol.longName || xCol.shortName} (${xCol.units})`
              : xCol.longName || xCol.shortName,
            scale: xScale,
            autoRange: false,
            min: xScale === 'linear' ? 0 : 1, max: xScale === 'linear' ? 1 : 10,
            minorTicks: xScale !== 'linear' ? 8 : 1,
            showLine: true,
            showOppositeLine: true,
            tickDir: 'in',
            oppositeTickDir: 'in',
            showLabels: true,
            showMajorGrid: false,
            showMinorGrid: false,
            lineWidth: 1.5,
            color: '#111111',
            tickFormat: 'auto',
            reversed: xReversed,
          },
          yAxis: {
            title: yCols.length > 1 ? 'Y' : yCols[0].units
              ? `${yCols[0].longName || yCols[0].shortName} (${yCols[0].units})`
              : yCols[0].longName || yCols[0].shortName,
            scale: yScale,
            autoRange: false,
            min: yScale === 'linear' ? 0 : 1, max: yScale === 'linear' ? 1 : 10,
            minorTicks: yScale !== 'linear' ? 8 : 1,
            showLine: true,
            showOppositeLine: true,
            tickDir: 'in',
            oppositeTickDir: 'in',
            showLabels: true,
            showMajorGrid: false,
            showMinorGrid: false,
            lineWidth: 1.5,
            color: '#111111',
            tickFormat: 'auto',
          },
          curves: yCols.map((yc, idx) => ({
            id: `cv_p_${idx}`,
            name: yc.comments || yc.longName || yc.shortName,
            workbookId: activeWb.id,
            sheetId: activeSheet.id,
            xColId: xCol.id,
            yColId: yc.id,
            yErrColId: yErrByY[yc.id] || undefined,
            xErrColId: xErrByY[yc.id] || undefined,
            useRightY: rightYIds.includes(yc.id),
            plotType,
            visible: true,
            color: palette[idx % palette.length],
            lineStyle: 'solid',
            lineWidth: 2.0,
            connectMode: 'straight',
            symbolShape:
              plotType === 'scatter' || plotType === 'line_symbol'
                ? (['circle', 'square', 'triangle_up', 'diamond'] as const)[idx % 4]
                : 'none',
            symbolHollow: idx % 2 === 1,
            symbolSize: 4.5,
            symbolSkip: 1,
            fillArea: plotType === 'area' || plotType === 'column',
            fillOpacity: plotType === 'column' ? (histogramMode ? 0.78 : 0.88) : 0.2,
            barWidthPct: plotType === 'column' ? (histogramMode ? 90 : 66) : undefined,
            yOffset: plotType === 'stacked_offset' ? idx * ySpan * 0.65 : 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.05,
          })),
          legend: {
            visible: true,
            xPct: 58,
            yPct: 5,
            framed: journalPreset !== 'nature',
            shadow: false,
            backgroundColor: journalPreset === 'nature' ? 'transparent' : 'rgba(255,255,255,0.92)',
            fontSize: journalPreset === 'nature' ? 10.5 : 11.5,
            columns: 1,
          },
          annotations: [],
        },
      ],
    };

    const layer = baseGraph.layers[0];
    if (layer.curves.some(curve => curve.useRightY)) layer.y2Axis = { ...layer.yAxis, title: 'Y (右)', scale: rightYScale,
      min: rightYScale === 'linear' ? 0 : 1, max: rightYScale === 'linear' ? 1 : 10 };
    const hasPairs = layer.curves.some(curve => collectCurvePoints(curve, [activeWb], xScale,
      curve.useRightY ? rightYScale : yScale).some(point => !point.masked));
    if (!hasPairs) return null;
    baseGraph.layers = [rescalePlotLayer(layer, [activeWb])];
    return applyPaletteToGraph(applyJournalPresetToGraph(baseGraph, journalPreset), colorPalette);
  }, [
    previewId,
    activeWb,
    activeSheet,
    xColId,
    yColIds,
    yErrByY,
    xErrByY,
    rightYIds,
    rightYScale,
    plotType,
    histogramMode,
    journalPreset,
    colorPalette,
    xScale,
    yScale,
    xReversed,
    graphName,
    project.graphs.length,
    project.activeFolderId,
  ]);

  const handleConfirm = () => {
    if (!previewGraph) return;
    const stamp = Date.now();
    const finalized: GraphPage = {
      ...previewGraph,
      id: `gr_${stamp}`,
      activeLayerId: `ly_${stamp}`,
      layers: previewGraph.layers.map((ly) => ({
        ...ly,
        id: `ly_${stamp}`,
        curves: ly.curves.map((cv, i) => ({ ...cv, id: `cv_${stamp}_${i}` })),
      })),
    };
    onConfirm(finalized, openSplit && activeWb ? activeWb.id : null);
  };

  const emptyMatrices: MatrixBook[] = [];

  return (
    <div className="mac-modal-backdrop" onClick={onCancel}>
      <div
        className="mac-modal-card"
        style={{ width: 'min(1040px, 94vw)', maxHeight: '88vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mac-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LineChart size={16} color="#2563EB" />
            <span>绘图设置与实时预览 (Plot Setup)</span>
          </div>
          <button className="tb-btn" style={{ height: 24, padding: '0 6px' }} onClick={onCancel}>
            <X size={15} />
          </button>
        </div>

        <div className="plot-preview-grid">
          {/* Left Configuration Column */}
          <div className="plot-preview-controls">
            <div className="insp-group">
              <div className="insp-group-title">1. 选择图型（点击即刻切换右侧预览）</div>
              <div className="plot-type-card-grid">
                {PLOT_TYPE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = plotType === opt.id && !(opt.id === 'column' && histogramMode);
                  return (
                    <button
                      key={opt.id}
                      className={`plot-type-card ${active ? 'active' : ''}`}
                      onClick={() => {
                        setPlotType(opt.id);
                        setHistogramMode(false);
                      }}
                    >
                      <Icon size={15} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
                <button
                  className={`plot-type-card ${plotType === 'column' && histogramMode ? 'active' : ''}`}
                  onClick={() => {
                    setPlotType('column');
                    setHistogramMode(true);
                  }}
                >
                  <BarChart3 size={15} />
                  <span>分布直方图</span>
                </button>
              </div>
            </div>

            <div className="insp-group">
              <div className="insp-group-title">2. 数据列映射 (X / Y / 误差棒)</div>
              <div className="insp-row">
                <span className="insp-label">工作簿 / 表</span>
                <div className="insp-grid-2">
                  <select
                    className="insp-select"
                    value={activeWb?.id ?? ''}
                    onChange={(e) => handleWorkbookChange(e.target.value)}
                  >
                    {project.workbooks.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  <select
                    className="insp-select"
                    value={activeSheet?.id ?? ''}
                    onChange={(e) => handleSheetChange(e.target.value)}
                  >
                    {(activeWb?.sheets ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="insp-row">
                <span className="insp-label">X 轴列</span>
                <select
                  className="insp-select"
                  value={xColId}
                  onChange={(e) => { setXColId(e.target.value); setYColIds(ids => ids.filter(id => id !== e.target.value)); }}
                >
                  {(activeSheet?.columns ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.shortName} ({c.designation}) {c.longName ? `— ${c.longName}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 4 }}>
                  勾选要绘制的 Y 轴数据列：
                </div>
                <div className="y-col-checklist">
                  {(activeSheet?.columns ?? [])
                    .filter((c) => c.id !== xColId)
                    .map((c) => {
                      const checked = yColIds.includes(c.id);
                      return (
                        <label key={c.id} className={`y-col-chip ${checked ? 'checked' : ''}`}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleYCol(c.id)}
                          />
                          <span>
                            <strong>{c.shortName}</strong>
                            {c.longName || c.comments ? ` · ${c.comments || c.longName}` : ''}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>

              {activeSheet?.columns.filter(c => yColIds.includes(c.id) && c.id !== xColId).map(y => (
                <div key={y.id} style={{ marginTop: 8, borderTop: '1px solid var(--border-color)', paddingTop: 6 }}>
                  <div style={{ fontSize: 11, marginBottom: 4 }}>{y.shortName} · 误差与坐标</div>
                  <div className="insp-grid-2">
                    {(['Y', 'X'] as const).map(direction => (
                      <select key={direction} aria-label={`${y.shortName} ${direction} 误差列`} className="insp-select"
                        disabled={direction === 'X' && !!categoryLabels(activeSheet.columns.find(c => c.id === xColId), xScale)}
                        value={(direction === 'Y' ? yErrByY : xErrByY)[y.id] ?? ''}
                        onChange={e => (direction === 'Y' ? setYErrByY : setXErrByY)(prev => ({ ...prev, [y.id]: e.target.value }))}>
                        <option value="">无 {direction} 误差</option>
                        {activeSheet.columns.filter(c => c.id !== xColId && c.id !== y.id).map(c => (
                          <option key={c.id} value={c.id}>{c.shortName} ({c.designation}) {c.longName}</option>
                        ))}
                      </select>
                    ))}
                  </div>
                  <label style={{ display: 'flex', gap: 4, marginTop: 4, fontSize: 11 }}>
                    <input type="checkbox" checked={rightYIds.includes(y.id)} onChange={e => setRightYIds(prev =>
                      e.target.checked ? [...prev, y.id] : prev.filter(id => id !== y.id))} />使用右 Y 轴
                  </label>
                </div>
              ))}
              <div style={{ marginTop: 8, fontSize: 11, color: 'var(--text-secondary)' }}>
                误差列按同一行提供 ± 幅度。缺失、负值及被屏蔽的误差不显示；分类 X 不使用数值误差棒。
              </div>
            </div>

            <div className="insp-group" style={{ marginBottom: 0 }}>
              <div className="insp-group-title">3. 坐标与排版样式</div>
              <div className="insp-row">
                <span className="insp-label">图表名称</span>
                <input
                  className="insp-input"
                  value={graphName}
                  onChange={(e) => setGraphName(e.target.value)}
                />
              </div>
              <div className="insp-row">
                <span className="insp-label">排版样式</span>
                <select
                  className="insp-select"
                  value={journalPreset}
                  onChange={(e) => {
                    const nextPreset = e.target.value as JournalPresetId;
                    setJournalPreset(nextPreset);
                    setColorPalette(JOURNAL_PRESETS[nextPreset].palette);
                  }}
                >
                  {Object.values(JOURNAL_PRESETS).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="insp-row">
                <span className="insp-label">配色方案</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <select
                    className="insp-select"
                    value={colorPalette}
                    onChange={(e) => setColorPalette(e.target.value as ColorPaletteId)}
                  >
                    {CURATED_PUBLICATION_PALETTES.map((pid) => (
                      <option key={pid} value={pid}>
                        {COLOR_PALETTES[pid].label}
                      </option>
                    ))}
                  </select>
                  <div style={{ display: 'flex', gap: 3, marginTop: 5 }}>
                    {(COLOR_PALETTES[colorPalette]?.colors ?? []).slice(0, 8).map((hex) => (
                      <span
                        key={hex}
                        title={hex}
                        style={{
                          flex: 1,
                          height: 7,
                          borderRadius: 2,
                          background: hex,
                          border: '1px solid rgba(15,23,42,0.1)',
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>
              <div className="insp-row">
                <span className="insp-label">X / Y 尺度</span>
                <div className="insp-grid-2">
                  <select
                    className="insp-select"
                    value={xScale}
                    onChange={(e) => setXScale(e.target.value as AxisScaleType)}
                  >
                    <option value="linear">X: 线性</option>
                    <option value="log10">X: Log10 对数</option>
                  </select>
                  <select
                    className="insp-select"
                    value={yScale}
                    onChange={(e) => setYScale(e.target.value as AxisScaleType)}
                  >
                    <option value="linear">Y: 线性</option>
                    <option value="log10">Y: Log10 对数</option>
                  </select>
                </div>
              </div>
              {rightYIds.some(id => yColIds.includes(id) && id !== xColId) && <div className="insp-row">
                <span className="insp-label">右 Y 尺度</span>
                <select className="insp-select" value={rightYScale} onChange={e => setRightYScale(e.target.value as AxisScaleType)}>
                  <option value="linear">线性</option><option value="log10">Log10 对数</option>
                </select>
              </div>}
              <div className="insp-row">
                <span className="insp-label">附加选项</span>
                <div style={{ display: 'flex', gap: 12, fontSize: 11 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={xReversed}
                      onChange={(e) => setXReversed(e.target.checked)}
                    />
                    X 轴反向
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <input
                      type="checkbox"
                      checked={openSplit}
                      onChange={(e) => setOpenSplit(e.target.checked)}
                    />
                    加入后表图分屏
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* Right Live Interactive Preview Column */}
          <div className="plot-preview-stage">
            <div className="plot-preview-badge">
              实时效果预览 · 确定后才会加入左侧工程目录
            </div>
            {previewGraph ? (
              <div className="plot-preview-canvas-box">
                <ScientificGraphCanvas
                  graph={previewGraph}
                  workbooks={project.workbooks}
                  matrices={emptyMatrices}
                  selection={{ kind: 'page' }}
                  onSelect={() => {}}
                  onUpdateGraph={() => {}}
                  compactPreview
                />
              </div>
            ) : (
              <div className="plot-preview-empty">
                <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>
                  当前选列没有可绘制的 X/Y 数据对
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', maxWidth: 320, textAlign: 'center' }}>
                  请选择有效的同一行 X/Y 数据。纯文本 X 在线性轴上按分类显示；混合 X 仅使用数值行。对数轴仅显示正值；缺失行断线，屏蔽点不参与曲线和自动范围。
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="mac-modal-footer">
          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
            提示：在预览阶段随意切换图型不会产生多余图表窗口
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="tb-btn subtle-outline" onClick={onCancel}>
              取消
            </button>
            <button
              id="confirm-create-plot-btn"
              className="tb-btn primary"
              disabled={!previewGraph}
              onClick={handleConfirm}
            >
              <Check size={14} /> 确认加入项目
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
