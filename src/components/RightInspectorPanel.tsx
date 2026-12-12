import React, { useState } from 'react';
import { Activity, Eye, EyeOff, Plus, Sliders, Sparkles, Trash2 } from 'lucide-react';
import type {
  AxisConfig,
  CurvePlot,
  DataColumn,
  GraphLayer,
  GraphPage,
  InspectorSelection,
  OriginProject,
  PlotType,
  SymbolShape,
  Workbook,
} from '../types/origin';
import {
  FIT_MODELS,
  computeColumnDescriptiveStats,
  processWorksheetSignal,
  formatSciNumber,
  runLevenbergMarquardtFit,
  runMultiPeakDeconvolution,
  type BaselineMode,
  type BuiltinFitModelId,
  type NormalizeMethod,
  type PeakShapeMode,
} from '../core/mathEngine';
import { COLOR_PALETTES } from '../core/palettesAndPresets';
import { requireEditableWorksheet } from '../core/opjuCellStatus';
import { isOpjuVerificationSheet } from '../core/opjuCellStatus';
import { formatOpjuFieldLabel } from '../core/opjuMigration';

interface Props {
  project: OriginProject;
  activeGraph: GraphPage | null;
  activeWorkbook: Workbook | null;
  selection: InspectorSelection;
  forcedTab?: 'style' | 'fit' | 'signal' | null;
  forcedFitModel?: BuiltinFitModelId | null;
  onSelect: (sel: InspectorSelection) => void;
  onUpdateGraph: (graphId: string, updater: (prev: GraphPage) => GraphPage) => void;
  onUpdateWorkbook: (wbId: string, updater: (prev: Workbook) => Workbook) => void;
  onCreateAnalysisReport: (title: string, content: string) => void;
}

export const RightInspectorPanel: React.FC<Props> = ({
  project,
  activeGraph,
  activeWorkbook,
  selection,
  forcedTab,
  forcedFitModel,
  onSelect,
  onUpdateGraph,
  onUpdateWorkbook,
  onCreateAnalysisReport,
}) => {
  const [analysisError, setAnalysisError] = useState('');
  const runAnalysis = (action: () => void) => {
    setAnalysisError('');
    try { action(); } catch (error) { setAnalysisError(error instanceof Error ? error.message : String(error)); }
  };
  const [tab, setTab] = useState<'style' | 'fit' | 'signal'>(forcedTab ?? (activeGraph ? 'style' : 'signal'));
  React.useEffect(() => { if (forcedTab) setTab(forcedTab); }, [forcedTab]);

  // Nonlinear Fit Controls
  const [fitModel, setFitModel] = useState<BuiltinFitModelId>(forcedFitModel ?? 'Linear');
  React.useEffect(() => { if (forcedFitModel) setFitModel(forcedFitModel); }, [forcedFitModel]);
  const [customFormula, setCustomFormula] = useState('a * exp(-b * x) + c');
  const [selectedCurveIdForFit, setSelectedCurveIdForFit] = useState<string>('');
  const [lastFitSummary, setLastFitSummary] = useState<string>('');

  // Peak Analyzer Controls
  const [baselineMode, setBaselineMode] = useState<BaselineMode>('min_constant');
  const [peakShape, setPeakShape] = useState<PeakShapeMode>('gaussian');
  const [maxPeaks, setMaxPeaks] = useState<number>(3);
  const [lastPeakSummary, setLastPeakSummary] = useState<string>('');

  // Signal Processing Controls
  const [sgWindow, setSgWindow] = useState<number>(9);
  const [normMethod, setNormMethod] = useState<NormalizeMethod>('max_1');
  const [signalTargetColId, setSignalTargetColId] = useState<string>('');

  const activeLayer: GraphLayer | null = activeGraph
    ? activeGraph.layers.find((l) => l.id === activeGraph.activeLayerId) ?? activeGraph.layers[0] ?? null
    : null;

  const updateActiveLayer = (updater: (ly: GraphLayer) => GraphLayer) => {
    if (!activeGraph || !activeLayer) return;
    onUpdateGraph(activeGraph.id, (g) => ({
      ...g,
      layers: g.layers.map((ly) => (ly.id === activeLayer.id ? updater(ly) : ly)),
    }));
  };

  const resolveCurveXy = (curve: CurvePlot): { xs: number[]; ys: number[] } => {
    const wb = project.workbooks.find((w) => w.id === curve.workbookId);
    const sh = wb?.sheets.find((s) => s.id === curve.sheetId) ?? wb?.sheets[0];
    const xCol = sh?.columns.find((c) => c.id === curve.xColId);
    const yCol = sh?.columns.find((c) => c.id === curve.yColId);
    if (!xCol || !yCol) return { xs: [], ys: [] };
    if (sh) requireEditableWorksheet(sh);

    const masked = new Set([...(xCol.maskedRows ?? []), ...(yCol.maskedRows ?? [])]);
    const xs: number[] = [];
    const ys: number[] = [];
    const len = Math.min(xCol.values.length, yCol.values.length);
    for (let i = 0; i < len; i++) {
      if (masked.has(i)) continue;
      const xv = xCol.values[i];
      const yv = yCol.values[i];
      if (typeof xv === 'number' && typeof yv === 'number' && Number.isFinite(yv) && Number.isFinite(xv)) {
        xs.push(xv);
        ys.push(yv);
      }
    }
    return { xs, ys };
  };

  const targetCurve =
    activeLayer?.curves.find((c) => c.id === selectedCurveIdForFit) ??
    (selection.kind === 'curve'
      ? activeLayer?.curves.find((c) => c.id === selection.curveId)
      : undefined) ??
    activeLayer?.curves.find((c) => !c.isFittedCurve) ??
    activeLayer?.curves[0];

  /* ==================== Execute Nonlinear Curve Fit ==================== */
  const handleRunNonlinearFit = () => {
    if (!activeGraph || !activeLayer || !targetCurve) return;
    const { xs, ys } = resolveCurveXy(targetCurve);
    if (xs.length < 3) throw new Error('至少需要 3 个未屏蔽的有效 X/Y 数据对。');

    const result = runLevenbergMarquardtFit(xs, ys, fitModel, {
      customExpr: customFormula,
      logSpaceSample: activeLayer.xAxis.scale === 'log10',
    });

    // Write fitted curve columns into source workbook
    const wb = project.workbooks.find((w) => w.id === targetCurve.workbookId) ?? project.workbooks[0];
    if (!wb) return;
    const sh = wb.sheets.find((s) => s.id === targetCurve.sheetId) ?? wb.sheets[0];
    if (!sh) return;
    if (isOpjuVerificationSheet(sh)) {
      setLastFitSummary('OPJU 原始核对表为只读，请先在工作表顶部点击「生成可编辑副本」后再执行拟合。');
      return;
    }

    const stamp = Date.now();
    const fitXId = `col_fit_x_${stamp}`;
    const fitYId = `col_fit_y_${stamp}`;
    const nextLetter = (idx: number) =>
      idx < 26 ? String.fromCharCode(65 + idx) : `F${idx + 1}`;

    const fitXCol: DataColumn = {
      id: fitXId,
      shortName: nextLetter(sh.columns.length),
      longName: `FitX (${result.modelName})`,
      units: '',
      comments: `${result.modelName} X`,
      parameters: [],
      formula: '',
      designation: 'X',
      values: result.fittedX,
      maskedRows: [],
    };
    const fitYCol: DataColumn = {
      id: fitYId,
      shortName: nextLetter(sh.columns.length + 1),
      longName: `FitY (${result.modelName})`,
      units: '',
      comments: `Fit (${targetCurve.name}) R²=${result.rSquare.toFixed(4)}`,
      parameters: [],
      formula: '',
      designation: 'Y',
      values: result.fittedY,
      maskedRows: [],
    };

    onUpdateWorkbook(wb.id, (prev) => ({
      ...prev,
      sheets: prev.sheets.map((s) =>
        s.id === sh.id ? { ...s, columns: [...s.columns, fitXCol, fitYCol] } : s
      ),
    }));

    const fitCurve: CurvePlot = {
      id: `cv_fit_${stamp}`,
      name: `${result.modelName} ${result.converged ? "Fit" : "未收敛"} (R²=${result.rSquare.toFixed(4)})`,
      workbookId: wb.id,
      sheetId: sh.id,
      xColId: fitXId,
      yColId: fitYId,
      useRightY: targetCurve.useRightY,
      plotType: 'line',
      visible: true,
      color: '#E6192E',
      lineStyle: 'solid',
      lineWidth: 2.3,
      connectMode: 'smooth',
      symbolShape: 'none',
      symbolHollow: false,
      symbolSize: 4,
      symbolSkip: 1,
      fillArea: false,
      fillOpacity: 0,
      yOffset: targetCurve.yOffset || 0,
      errorBarCapWidth: 6,
      errorBarLineWidth: 1.2,
      isFittedCurve: true,
    };

    updateActiveLayer((ly) => ({
      ...ly,
      curves: [...ly.curves, fitCurve],
      annotations: [
        ...ly.annotations.filter((a) => a.type !== 'fit_table'),
        {
          id: `ann_fit_${stamp}`,
          type: 'fit_table',
          xPct: 48,
          yPct: 18,
          fitTableTitle: `Curve Fit (${result.modelName})`,
          fitTableRows: [{ label: "状态", value: result.converged ? "已收敛" : result.message }, ...result.summaryTableRows],
        },
      ],
    }));

    const reportText = [
      `曲线对象: ${targetCurve.name}；仅使用 ${xs.length} 个已恢复、未屏蔽的 X/Y 数据对。缺失值未填充。`,
      `拟合模型: ${result.modelName} (${result.equation})`,
      `迭代次数: ${result.iterations} | 收敛状态: ${result.status} — ${result.message}`,
      `R-Square (COD): ${result.rSquare.toFixed(6)} | Adj. R-Square: ${result.adjRSquare.toFixed(6)} | 未加权残差方差: ${formatSciNumber(result.reducedChiSq, 5)}`,
      '',
      '参数估值与标准误差 (Value ± StdErr):',
      ...result.paramNames.map(
        (pn, i) => `  - ${pn} = ${formatSciNumber(result.params[i], 5)} ± ${formatSciNumber(result.stdErrors[i], 4)}`
      ),
    ].join('\n');

    setLastFitSummary(
      ` ${result.converged ? "已收敛" : "未收敛"} · R² = ${result.rSquare.toFixed(5)} · ${result.message}`
    );
    onCreateAnalysisReport(`FitReport_${result.modelName}`, reportText);
  };

  /* ==================== Execute Multi-Peak Deconvolution ==================== */
  const handleRunPeakAnalyzer = () => {
    if (!activeGraph || !activeLayer || !targetCurve) return;
    const { xs, ys } = resolveCurveXy(targetCurve);
    if (xs.length < 6) throw new Error('分峰至少需要 6 个未屏蔽的有效 X/Y 数据对。');

    const pkRes = runMultiPeakDeconvolution(xs, ys, {
      baselineMode,
      shape: peakShape,
      maxPeaks,
    });
    if (pkRes.peaks.length === 0) {
      setLastPeakSummary('未检测到显著特征峰，请尝试调小峰数量或切换曲线。');
      return;
    }

    const wb = project.workbooks.find((w) => w.id === targetCurve.workbookId) ?? project.workbooks[0];
    if (!wb) return;
    const sh = wb.sheets.find((s) => s.id === targetCurve.sheetId) ?? wb.sheets[0];
    if (!sh) return;
    if (isOpjuVerificationSheet(sh)) {
      setLastPeakSummary('OPJU 原始核对表为只读，请先在工作表顶部点击「生成可编辑副本」后再执行分峰。');
      return;
    }

    const stamp = Date.now();
    const pkPalette = ['#2B8A3E', '#E67700', '#1A56DB', '#9333EA', '#0891B2', '#BE185D'];
    const newCols: DataColumn[] = [];
    const newCurves: CurvePlot[] = [];

    const pxId = `col_pk_x_${stamp}`;
    newCols.push({
      id: pxId,
      shortName: `PX`,
      longName: 'Peak Fit X',
      units: '',
      comments: 'Deconvolution Grid',
      parameters: [],
      formula: '',
      designation: 'X',
      values: xs,
      maskedRows: [],
    });

    pkRes.peaks.forEach((pk, idx) => {
      const pyId = `col_pk_y_${stamp}_${idx}`;
      const color = pkPalette[idx % pkPalette.length];
      newCols.push({
        id: pyId,
        shortName: `P${pk.index}`,
        longName: `Peak ${pk.index} (xc=${formatSciNumber(pk.center, 3)})`,
        units: '',
        comments: `Peak ${pk.index}: ${pk.areaPercent.toFixed(1)}%`,
        parameters: [],
        formula: '',
        designation: 'Y',
        values: pk.curveY,
        maskedRows: [],
      });
      newCurves.push({
        id: `cv_pk_${stamp}_${idx}`,
        name: `Peak ${pk.index}: xc=${formatSciNumber(pk.center, 3)} (${pk.areaPercent.toFixed(1)}%)`,
        workbookId: wb.id,
        sheetId: sh.id,
        xColId: pxId,
        yColId: pyId,
        plotType: 'peak_fill',
        visible: true,
        color,
        lineStyle: 'dash',
        lineWidth: 1.5,
        connectMode: 'smooth',
        symbolShape: 'none',
        symbolHollow: false,
        symbolSize: 4,
        symbolSkip: 1,
        fillArea: true,
        fillOpacity: 0.24,
        yOffset: targetCurve.yOffset || 0,
        errorBarCapWidth: 6,
        errorBarLineWidth: 1.2,
        isFittedCurve: true,
      });
    });

    // Cumulative Envelope
    const envId = `col_pk_env_${stamp}`;
    newCols.push({
      id: envId,
      shortName: 'Env',
      longName: 'Cumulative Peak Fit',
      units: '',
      comments: `R²=${pkRes.rSquare.toFixed(4)}`,
      parameters: [],
      formula: '',
      designation: 'Y',
      values: pkRes.envelopeY,
      maskedRows: [],
    });
    newCurves.push({
      id: `cv_pk_env_${stamp}`,
      name: `Peak Envelope (R²=${pkRes.rSquare.toFixed(4)})`,
      workbookId: wb.id,
      sheetId: sh.id,
      xColId: pxId,
      yColId: envId,
      plotType: 'line',
      visible: true,
      color: '#E6192E',
      lineStyle: 'solid',
      lineWidth: 2.0,
      connectMode: 'smooth',
      symbolShape: 'none',
      symbolHollow: false,
      symbolSize: 4,
      symbolSkip: 1,
      fillArea: false,
      fillOpacity: 0,
      yOffset: targetCurve.yOffset || 0,
      errorBarCapWidth: 6,
      errorBarLineWidth: 1.2,
      isFittedCurve: true,
    });

    onUpdateWorkbook(wb.id, (prev) => ({
      ...prev,
      sheets: prev.sheets.map((s) =>
        s.id === sh.id ? { ...s, columns: [...s.columns, ...newCols] } : s
      ),
    }));

    updateActiveLayer((ly) => ({
      ...ly,
      curves: [...ly.curves, ...newCurves],
      annotations: [
        ...ly.annotations.filter((a) => a.type !== 'fit_table'),
        {
          id: `ann_pk_tbl_${stamp}`,
          type: 'fit_table',
          xPct: 5,
          yPct: 45,
          fitTableTitle: `Peak Deconvolution (R²=${pkRes.rSquare.toFixed(4)})`,
          fitTableRows: pkRes.peaks.map((pk) => ({
            label: `Peak ${pk.index} (xc=${formatSciNumber(pk.center, 3)})`,
            value: `Area ${pk.areaPercent.toFixed(1)}% | FWHM ${formatSciNumber(pk.fwhm, 3)}`,
          })),
        },
      ],
    }));

    const reportText = [
      `分峰对象: ${targetCurve.name} | 峰型: ${peakShape} | 基线模式: ${baselineMode} | 有效数据对: ${xs.length}（缺失值未填充）`,
      `整体拟合优度 R² = ${pkRes.rSquare.toFixed(5)} | 收敛状态: ${pkRes.status} | 迭代: ${pkRes.iterations}`,
      `积分坐标: ${pkRes.areaCoordinate}；${pkRes.message}`,
      '',
      '各解卷积子峰定量结果:',
      ...pkRes.peaks.map(
        (pk) =>
          `  - Peak ${pk.index}: 峰中心 xc = ${formatSciNumber(pk.center, 5)} | 峰高 = ${formatSciNumber(pk.amplitude, 4)} | 半峰宽 FWHM = ${formatSciNumber(pk.fwhm, 4)} | 积分面积占比 = ${pk.areaPercent.toFixed(2)}%`
      ),
    ].join('\n');

    setLastPeakSummary(`${pkRes.converged ? "已收敛" : "未收敛"} · ${pkRes.peaks.length} 个子峰 · R² = ${pkRes.rSquare.toFixed(4)} · 面积坐标 ${pkRes.areaCoordinate}`);
    onCreateAnalysisReport('Peak_Area_Report', reportText);
  };

  /* ==================== Signal Processing & Descriptive Stats ==================== */
  const activeSheet =
    activeWorkbook?.sheets.find((s) => s.id === activeWorkbook.activeSheetId) ??
    activeWorkbook?.sheets[0] ??
    null;

  const targetSigCol =
    activeSheet?.columns.find((c) => c.id === signalTargetColId) ??
    activeSheet?.columns.find((c) => c.designation === 'Y') ??
    activeSheet?.columns[1] ??
    null;

  const handleSignalOp = (op: 'smooth' | 'normalize' | 'diff' | 'integrate' | 'stats') => {
    if (!activeWorkbook || !activeSheet || !targetSigCol) return;
    requireEditableWorksheet(activeSheet);
    if (op === 'stats') {
      const yCols = activeSheet.columns.filter((c) => c.designation !== 'X');
      const lines = yCols.map((c) => {
        const st = computeColumnDescriptiveStats(c);
        return `${c.shortName} (${st.colName}): N=${st.n}, Mean=${formatSciNumber(st.mean, 5)}, SD=${formatSciNumber(st.sd, 4)}, SE=${formatSciNumber(st.se, 4)}, Min=${formatSciNumber(st.min, 4)}, Median=${formatSciNumber(st.median, 4)}, Max=${formatSciNumber(st.max, 4)}`;
      });
      onCreateAnalysisReport('Descriptive_Stats', lines.join('\n'));
      return;
    }
    if (isOpjuVerificationSheet(activeSheet)) {
      onCreateAnalysisReport(
        'OPJU_ReadOnly_Notice',
        '当前工作表为 OPJU 原始数据核对表（只读）。为避免覆盖原始字节溯源，请先在工作表顶部点击「生成可编辑副本（含图表）」，再执行平滑、归一化、微分或积分。'
      );
      return;
    }

    const processed = processWorksheetSignal(activeSheet, targetSigCol.id, op, { sgWindow, normMethod });
    const suffix = op === 'smooth' ? `SG(${sgWindow})` : op === 'normalize' ? 'Norm' : op === 'diff' ? 'dY/dX' : 'Integ';
    const newCol: DataColumn = {
      id: `col_sig_${Date.now()}`,
      shortName: `${targetSigCol.shortName}_${suffix}`,
      longName: `${targetSigCol.longName || targetSigCol.shortName} [${suffix}]`,
      units: op === 'normalize' ? '' : op === 'diff' || op === 'integrate' ? '' : targetSigCol.units,
      comments: `${targetSigCol.comments || targetSigCol.shortName} (${suffix})`,
      parameters: [],
      formula: '',
      designation: 'Y',
      values: processed.values,
      maskedRows: processed.maskedRows,
    };

    onUpdateWorkbook(activeWorkbook.id, (prev) => ({
      ...prev,
      sheets: prev.sheets.map((s) =>
        s.id === activeSheet.id ? { ...s, columns: [...s.columns, newCol] } : s
      ),
    }));
  };

  /* ==================== Axis Sub-Editor Helper ==================== */
  const renderAxisEditor = (axisKey: 'xAxis' | 'yAxis' | 'y2Axis', axis: AxisConfig, title: string) => (
    <details
      className="insp-group"
      open={selection.kind === 'axis' && selection.axisKey === axisKey}
    >
      <summary className="insp-group-title" style={{ cursor: 'pointer', listStyle: 'none', marginBottom: 6 }}>
        <span>▸ {title}</span>
        <span style={{ fontSize: 10, color: 'var(--accent-blue)' }}>{axis.scale.toUpperCase()}</span>
      </summary>
      <div className="insp-row">
        <span className="insp-label">轴标题</span>
        <input
          className="insp-input"
          value={axis.title}
          onChange={(e) =>
            updateActiveLayer((ly) => ({
              ...ly,
              [axisKey]: { ...axis, title: e.target.value },
            }))
          }
        />
      </div>
      <div className="insp-row">
        <span className="insp-label">坐标尺度</span>
        <select
          className="insp-select"
          value={axis.scale}
          onChange={(e) =>
            updateActiveLayer((ly) => ({
              ...ly,
              [axisKey]: {
                ...axis,
                scale: e.target.value as AxisConfig['scale'],
                min: e.target.value === 'log10' && axis.min <= 0 ? 0.01 : axis.min,
                minorTicks: e.target.value === 'log10' ? 8 : 1,
              },
            }))
          }
        >
          <option value="linear">Linear (线性坐标)</option>
          <option value="log10">Log10 (对数坐标)</option>
          <option value="ln">Ln (自然对数)</option>
        </select>
      </div>
      <div className="insp-row">
        <span className="insp-label">From / To</span>
        <div className="insp-grid-2">
          <input
            type="number"
            className="insp-input"
            value={axis.min}
            onChange={(e) =>
              updateActiveLayer((ly) => ({
                ...ly,
                [axisKey]: { ...axis, min: Number(e.target.value) },
              }))
            }
          />
          <input
            type="number"
            className="insp-input"
            value={axis.max}
            onChange={(e) =>
              updateActiveLayer((ly) => ({
                ...ly,
                [axisKey]: { ...axis, max: Number(e.target.value) },
              }))
            }
          />
        </div>
      </div>
      <div className="insp-row">
        <span className="insp-label">刻度朝向</span>
        <select
          className="insp-select"
          value={axis.tickDir}
          onChange={(e) =>
            updateActiveLayer((ly) => ({
              ...ly,
              [axisKey]: { ...axis, tickDir: e.target.value as AxisConfig['tickDir'] },
            }))
          }
        >
          <option value="in">In (内向刻度 · SCI 默认)</option>
          <option value="out">Out (外向刻度)</option>
          <option value="both">In & Out (双向)</option>
          <option value="none">None (隐藏)</option>
        </select>
      </div>
      <div className="insp-row">
        <span className="insp-label">线框与选项</span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11 }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <input
              type="checkbox"
              checked={axis.showOppositeLine}
              onChange={(e) =>
                updateActiveLayer((ly) => ({
                  ...ly,
                  [axisKey]: { ...axis, showOppositeLine: e.target.checked },
                }))
              }
            />
            对边闭合框
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <input
              type="checkbox"
              checked={Boolean(axis.reversed)}
              onChange={(e) =>
                updateActiveLayer((ly) => ({
                  ...ly,
                  [axisKey]: { ...axis, reversed: e.target.checked },
                }))
              }
            />
            反向坐标
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <input
              type="checkbox"
              checked={axis.showMajorGrid}
              onChange={(e) =>
                updateActiveLayer((ly) => ({
                  ...ly,
                  [axisKey]: { ...axis, showMajorGrid: e.target.checked },
                }))
              }
            />
            网格线
          </label>
        </div>
      </div>
      {axis.scale === 'linear' && (
        <div className="insp-row">
          <span className="insp-label">断轴 //</span>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11 }}>
            <input
              type="checkbox"
              checked={Boolean(axis.axisBreak?.enabled)}
              onChange={(e) => {
                const span = axis.max - axis.min;
                updateActiveLayer((ly) => ({
                  ...ly,
                  [axisKey]: {
                    ...axis,
                    axisBreak: {
                      enabled: e.target.checked,
                      from: axis.axisBreak?.from ?? Number((axis.min + span * 0.35).toPrecision(3)),
                      to: axis.axisBreak?.to ?? Number((axis.min + span * 0.65).toPrecision(3)),
                      positionPct: axis.axisBreak?.positionPct ?? 48,
                    },
                  },
                }));
              }}
            />
            启用 Origin 双斜杠断轴
          </label>
        </div>
      )}
    </details>
  );

  return (
    <aside className="right-inspector" aria-label="Plot Details & Scientific Analysis">
      {analysisError && <div role="alert" className="analysis-error">{analysisError}</div>}
      <div className="inspector-tabs">
        <button
          id="insp-tab-style"
          className={`insp-tab-btn ${tab === 'style' ? 'active' : ''}`}
          onClick={() => setTab('style')}
        >
          <Sliders size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
          图形样式
        </button>
        <button
          id="insp-tab-fit"
          className={`insp-tab-btn ${tab === 'fit' ? 'active' : ''}`}
          onClick={() => setTab('fit')}
        >
          <Sparkles size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
          拟合与分峰
        </button>
        <button
          id="insp-tab-signal"
          className={`insp-tab-btn ${tab === 'signal' ? 'active' : ''}`}
          onClick={() => setTab('signal')}
        >
          <Activity size={11} style={{ marginRight: 3, verticalAlign: '-1px' }} />
          信号与统计
        </button>
      </div>

      <div className="inspector-body">
        {/* ==================== TAB 1: Plot Details & Axis Inspector ==================== */}
        {tab === 'style' && (
          <>
            {!activeGraph || !activeLayer ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 12 }}>
                请先打开或激活一个科研图表（Graph）以编辑坐标轴、曲线与出版样式。
              </div>
            ) : (
              <>
                {/* Layer Curves List */}
                <div className="insp-group">
                  <div className="insp-group-title">
                    <span>图层曲线 ({activeLayer.curves.length})</span>
                    <select
                      className="insp-select"
                      style={{ width: 112, height: 22, fontSize: 10.5 }}
                      value=""
                      onChange={(e) => {
                        const pal = COLOR_PALETTES[e.target.value as keyof typeof COLOR_PALETTES];
                        if (!pal) return;
                        updateActiveLayer((ly) => ({
                          ...ly,
                          curves: ly.curves.map((c, idx) => ({
                            ...c,
                            color: pal.colors[idx % pal.colors.length],
                          })),
                        }));
                      }}
                    >
                      <option value="">一键套用色板...</option>
                      {Object.entries(COLOR_PALETTES).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {activeLayer.curves.map((cv) => {
                      const isSel = selection.kind === 'curve' && selection.curveId === cv.id;
                      return (
                        <div
                          key={cv.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '4px 6px',
                            borderRadius: 5,
                            background: isSel ? 'var(--bg-active)' : '#ffffff',
                            border: `1px solid ${isSel ? 'var(--accent-blue)' : 'var(--border-faint)'}`,
                            cursor: 'pointer',
                          }}
                          onClick={() =>
                            onSelect({ kind: 'curve', layerId: activeLayer.id, curveId: cv.id })
                          }
                        >
                          <span
                            style={{
                              width: 10,
                              height: 10,
                              borderRadius: 2,
                              background: cv.color,
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              flex: 1,
                              fontSize: 11.5,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {cv.name}
                          </span>
                          <button
                            style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 2 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateActiveLayer((ly) => ({
                                ...ly,
                                curves: ly.curves.map((c) =>
                                  c.id === cv.id ? { ...c, visible: !c.visible } : c
                                ),
                              }));
                            }}
                          >
                            {cv.visible ? <Eye size={12} /> : <EyeOff size={12} color="#9CA3AF" />}
                          </button>
                          <button
                            style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 2 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              updateActiveLayer((ly) => ({
                                ...ly,
                                curves: ly.curves.filter((c) => c.id !== cv.id),
                              }));
                            }}
                          >
                            <Trash2 size={12} color="#9CA3AF" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Curve Details */}
                {selection.kind === 'curve' && (() => {
                  const cv = activeLayer.curves.find((c) => c.id === selection.curveId);
                  if (!cv) return null;
                  const patchCurve = (patch: Partial<CurvePlot>) =>
                    updateActiveLayer((ly) => ({
                      ...ly,
                      curves: ly.curves.map((c) => (c.id === cv.id ? { ...c, ...patch } : c)),
                    }));
                  return (
                    <div className="insp-group">
                      <div className="insp-group-title">
                        <span>曲线样式: {cv.name}</span>
                      </div>
                      {cv.opjuSource && (
                        <div
                          style={{
                            marginBottom: 8,
                            padding: '6px 8px',
                            borderRadius: 5,
                            background: '#f0f7ff',
                            border: '1px solid #cce0ff',
                            fontSize: 10.5,
                            lineHeight: 1.45,
                            color: '#1e3a8a',
                          }}
                        >
                          <div style={{ fontWeight: 600 }}>OPJU 原样式迁移来源</div>
                          <div>
                            已还原：
                            {Object.keys(cv.opjuSource.recovered).length
                              ? Object.keys(cv.opjuSource.recovered)
                                  .map(formatOpjuFieldLabel)
                                  .join('、')
                              : '无（仅数据绑定）'}
                          </div>
                          {cv.opjuSource.unresolvedFields.length > 0 && (
                            <div style={{ color: '#475569' }}>
                              默认项：
                              {cv.opjuSource.unresolvedFields.map(formatOpjuFieldLabel).join('、')}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="insp-row">
                        <span className="insp-label">图型 (Type)</span>
                        <select
                          className="insp-select"
                          value={cv.plotType}
                          onChange={(e) => patchCurve({ plotType: e.target.value as PlotType })}
                        >
                          <option value="line">Line (折线)</option>
                          <option value="scatter">Scatter (散点)</option>
                          <option value="line_symbol">Line + Symbol (点线)</option>
                          <option value="column">Column (柱状图)</option>
                          <option value="area">Area (面积填充)</option>
                          <option value="peak_fill">Peak Fill (分峰填充)</option>
                          <option value="stacked_offset">Stacked Y Offset (偏移瀑布)</option>
                        </select>
                      </div>
                      <div className="insp-row">
                        <span className="insp-label">颜色 / 线宽</span>
                        <div className="insp-grid-2">
                          <input
                            type="color"
                            className="insp-input"
                            style={{ padding: 2 }}
                            value={cv.color}
                            onChange={(e) => patchCurve({ color: e.target.value })}
                          />
                          <input
                            type="number"
                            step="0.2"
                            min="0.5"
                            max="6"
                            className="insp-input"
                            value={cv.lineWidth}
                            onChange={(e) => patchCurve({ lineWidth: Number(e.target.value) })}
                          />
                        </div>
                      </div>
                      <div className="insp-row">
                        <span className="insp-label">符号形状</span>
                        <select
                          className="insp-select"
                          value={cv.symbolShape}
                          onChange={(e) => patchCurve({ symbolShape: e.target.value as SymbolShape })}
                        >
                          <option value="none">None (无符号)</option>
                          <option value="circle">Circle (圆形 ●/○)</option>
                          <option value="square">Square (方形 ■/□)</option>
                          <option value="triangle_up">Triangle Up (▲/△)</option>
                          <option value="triangle_down">Triangle Down (▼/▽)</option>
                          <option value="diamond">Diamond (菱形 ◆/◇)</option>
                          <option value="star">Star (五角星 ★)</option>
                          <option value="cross">Cross (+)</option>
                        </select>
                      </div>
                      <div className="insp-row">
                        <span className="insp-label">符号大小/空心</span>
                        <div className="insp-grid-2">
                          <input
                            type="number"
                            step="0.5"
                            min="2"
                            max="12"
                            className="insp-input"
                            value={cv.symbolSize}
                            onChange={(e) => patchCurve({ symbolSize: Number(e.target.value) })}
                          />
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
                            <input
                              type="checkbox"
                              checked={cv.symbolHollow}
                              onChange={(e) => patchCurve({ symbolHollow: e.target.checked })}
                            />
                            白底空心
                          </label>
                        </div>
                      </div>
                      <div className="insp-row">
                        <span className="insp-label">Y 垂直偏移</span>
                        <input
                          type="number"
                          className="insp-input"
                          value={cv.yOffset}
                          onChange={(e) => patchCurve({ yOffset: Number(e.target.value) })}
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* Axis Editors */}
                {(selection.kind !== 'axis' || selection.axisKey === 'xAxis') &&
                  renderAxisEditor('xAxis', activeLayer.xAxis, 'X 坐标轴 (Bottom)')}
                {(selection.kind !== 'axis' || selection.axisKey === 'yAxis') &&
                  renderAxisEditor('yAxis', activeLayer.yAxis, 'Y 坐标轴 (Left)')}
                {activeLayer.y2Axis &&
                  renderAxisEditor('y2Axis', activeLayer.y2Axis, 'Y2 右侧副轴 (Right)')}

                {/* Legend & Page Typography */}
                <div className="insp-group">
                  <div className="insp-group-title">
                    <span>图例与字体排版</span>
                  </div>
                  <div className="insp-row">
                    <span className="insp-label">图例开关</span>
                    <div style={{ display: 'flex', gap: 10, fontSize: 11 }}>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <input
                          type="checkbox"
                          checked={activeLayer.legend.visible}
                          onChange={(e) =>
                            updateActiveLayer((ly) => ({
                              ...ly,
                              legend: { ...ly.legend, visible: e.target.checked },
                            }))
                          }
                        />
                        显示图例
                      </label>
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <input
                          type="checkbox"
                          checked={activeLayer.legend.framed}
                          onChange={(e) =>
                            updateActiveLayer((ly) => ({
                              ...ly,
                              legend: { ...ly.legend, framed: e.target.checked },
                            }))
                          }
                        />
                        黑边框
                      </label>
                    </div>
                  </div>
                  <div className="insp-row">
                    <span className="insp-label">出版字体</span>
                    <div className="insp-grid-2">
                      <select
                        className="insp-select"
                        value={activeGraph.fontFamily}
                        onChange={(e) =>
                          onUpdateGraph(activeGraph.id, (g) => ({
                            ...g,
                            fontFamily: e.target.value as 'sans' | 'serif',
                          }))
                        }
                      >
                        <option value="sans">Arial (无衬线)</option>
                        <option value="serif">Times / STIX (衬线)</option>
                      </select>
                      <input
                        type="number"
                        min={9}
                        max={22}
                        className="insp-input"
                        value={activeGraph.baseFontSize}
                        onChange={(e) =>
                          onUpdateGraph(activeGraph.id, (g) => ({
                            ...g,
                            baseFontSize: Number(e.target.value),
                          }))
                        }
                      />
                    </div>
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {/* ==================== TAB 2: Nonlinear Curve Fit & Peak Analyzer ==================== */}
        {tab === 'fit' && (
          <>
            <div className="insp-group">
              <div className="insp-group-title">
                <span>1. 非线性曲线拟合 (LM Solver)</span>
              </div>
              <div className="insp-row">
                <span className="insp-label">目标曲线</span>
                <select
                  className="insp-select"
                  value={targetCurve?.id || ''}
                  onChange={(e) => setSelectedCurveIdForFit(e.target.value)}
                >
                  {(activeLayer?.curves ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="insp-row">
                <span className="insp-label">拟合模型</span>
                <select
                  id="fit-model-select"
                  className="insp-select"
                  value={fitModel}
                  onChange={(e) => setFitModel(e.target.value as BuiltinFitModelId)}
                >
                  {Object.values(FIT_MODELS).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              {fitModel === 'Custom' && (
                <div className="insp-row">
                  <span className="insp-label">公式 f(x)</span>
                  <input
                    className="insp-input"
                    value={customFormula}
                    onChange={(e) => setCustomFormula(e.target.value)}
                  />
                </div>
              )}
              <button
                id="run-nonlinear-fit-btn"
                className="tb-btn primary"
                style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
                onClick={() => runAnalysis(handleRunNonlinearFit)}
                disabled={!targetCurve}
              >
                <Sparkles size={13} /> 运行拟合 & 叠加参数表
              </button>
              {lastFitSummary && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                  {lastFitSummary}
                </div>
              )}
            </div>

            <div className="insp-group">
              <div className="insp-group-title">
                <span>2. 多峰分峰积分 (Peak Analyzer)</span>
              </div>
              <div className="insp-row">
                <span className="insp-label">基线扣除</span>
                <select
                  className="insp-select"
                  value={baselineMode}
                  onChange={(e) => setBaselineMode(e.target.value as BaselineMode)}
                >
                  <option value="min_constant">最小值基线 (Constant Min)</option>
                  <option value="linear_endpoints">两端点线性基线 (Linear)</option>
                  <option value="als_smooth">ALS 自适应平滑基线</option>
                  <option value="none">不扣除基线 (Zero)</option>
                </select>
              </div>
              <div className="insp-row">
                <span className="insp-label">峰型函数</span>
                <select
                  className="insp-select"
                  value={peakShape}
                  onChange={(e) => setPeakShape(e.target.value as PeakShapeMode)}
                >
                  <option value="log_gaussian">Log-Gaussian (LF-NMR T2 谱专用)</option>
                  <option value="gaussian">Gaussian (高斯峰 · XRD/DSC)</option>
                  <option value="lorentzian">Lorentzian (洛伦兹峰 · FTIR/Raman)</option>
                </select>
              </div>
              <div className="insp-row">
                <span className="insp-label">最大寻峰数</span>
                <input
                  type="number"
                  min={1}
                  max={8}
                  className="insp-input"
                  value={maxPeaks}
                  onChange={(e) => setMaxPeaks(Number(e.target.value))}
                />
              </div>
              <button
                id="run-peak-analyzer-btn"
                className="tb-btn subtle-outline"
                style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
                onClick={() => runAnalysis(handleRunPeakAnalyzer)}
                disabled={!targetCurve}
              >
                <Plus size={13} /> 自动寻峰解卷积 & 面积积分
              </button>
              {lastPeakSummary && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--accent-blue)' }}>
                  {lastPeakSummary}
                </div>
              )}
            </div>
          </>
        )}

        {/* ==================== TAB 3: Signal Processing & Statistics ==================== */}
        {tab === 'signal' && (
          <div className="insp-group">
            <div className="insp-group-title">
              <span>信号处理与列统计 ({activeWorkbook?.name ?? '无活动表'})</span>
            </div>
            {!activeSheet ? (
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                请打开一个数据表以运行平滑、归一化、导数、积分或描述性统计。
              </div>
            ) : (
              <>
                <div className="insp-row">
                  <span className="insp-label">目标数据列</span>
                  <select
                    className="insp-select"
                    value={targetSigCol?.id || ''}
                    onChange={(e) => setSignalTargetColId(e.target.value)}
                  >
                    {activeSheet.columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.shortName}: {c.longName || c.comments || 'Col'}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="insp-row">
                  <span className="insp-label">S-G 平滑窗</span>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <input
                      type="number"
                      min={5}
                      max={35}
                      step={2}
                      className="insp-input"
                      value={sgWindow}
                      onChange={(e) => setSgWindow(Number(e.target.value))}
                    />
                    <button
                      className="tb-btn subtle-outline"
                      style={{ height: 26, flexShrink: 0 }}
                      onClick={() => runAnalysis(() => handleSignalOp('smooth'))}
                    >
                      平滑
                    </button>
                  </div>
                </div>

                <div className="insp-row">
                  <span className="insp-label">归一化方式</span>
                  <div style={{ display: 'flex', gap: 5 }}>
                    <select
                      className="insp-select"
                      value={normMethod}
                      onChange={(e) => setNormMethod(e.target.value as NormalizeMethod)}
                    >
                      <option value="max_1">Max = 1</option>
                      <option value="range_0_1">[0, 1] 极差</option>
                      <option value="range_0_100">[0, 100] %</option>
                      <option value="area_1">积分面积 = 1</option>
                      <option value="z_score">Z-Score</option>
                    </select>
                    <button
                      className="tb-btn subtle-outline"
                      style={{ height: 26, flexShrink: 0 }}
                      onClick={() => runAnalysis(() => handleSignalOp('normalize'))}
                    >
                      执行
                    </button>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 10 }}>
                  <button className="tb-btn subtle-outline" style={{ justifyContent: 'center' }} onClick={() => runAnalysis(() => handleSignalOp('diff'))}>
                    求一阶导数 dY/dX
                  </button>
                  <button className="tb-btn subtle-outline" style={{ justifyContent: 'center' }} onClick={() => runAnalysis(() => handleSignalOp('integrate'))}>
                    数值积分 ∫YdX
                  </button>
                </div>

                <button
                  className="tb-btn primary"
                  style={{ width: '100%', justifyContent: 'center', marginTop: 8 }}
                  onClick={() => runAnalysis(() => handleSignalOp('stats'))}
                >
                  生成全表描述性统计报表 (Mean / SD / SE)
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
