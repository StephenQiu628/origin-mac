import { useEffect, useRef, useState } from 'react';
import { FileText, Grid, LineChart, Table2, Upload, X } from 'lucide-react';
import type {
  DataColumn,
  GraphPage,
  InspectorSelection,
  OriginProject,
  PlotType,
  WindowKind,
  Workbook,
  Worksheet,
} from './types/origin';
import { SCIENTIFIC_TEMPLATES } from './templates/scientificTemplates';
import { COLOR_PALETTES } from './core/palettesAndPresets';
import { importTabularFile, parseOpjuArrayBuffer } from './core/opjuParser';
import { MacTopToolbar } from './components/MacTopToolbar';
import { ProjectExplorerSidebar } from './components/ProjectExplorerSidebar';
import { ScientificGraphCanvas } from './components/ScientificGraphCanvas';
import {
  MatrixBookView,
  NoteReportView,
  OriginWorkbookView,
} from './components/OriginWorkbookView';
import { RightInspectorPanel } from './components/RightInspectorPanel';
import { OpjuDiagnosticModal } from './components/OpjuDiagnosticModal';

export function App() {
  const [activeTemplateId, setActiveTemplateId] = useState<string>('peba_lfnmr');
  const [project, setProject] = useState<OriginProject>(() => SCIENTIFIC_TEMPLATES[0].build());
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [selection, setSelection] = useState<InspectorSelection>({ kind: 'page' });
  const [selectedColumnId, setSelectedColumnId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [embeddedPngs, setEmbeddedPngs] = useState<string[]>([]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [statusMessage, setStatusMessage] = useState(
    '就绪 · 支持直接拖入 Origin .opju 工程 / CSV / Excel 文件进行解析与出版级科研作图'
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const findWindowKind = (id: string): WindowKind | null => {
    if (project.graphs.some((g) => g.id === id)) return 'graph';
    if (project.workbooks.some((w) => w.id === id)) return 'workbook';
    if (project.matrices.some((m) => m.id === id)) return 'matrix';
    if (project.notes.some((n) => n.id === id)) return 'note';
    return null;
  };

  const getWindowLabel = (id: string): string => {
    const g = project.graphs.find((x) => x.id === id);
    if (g) return g.name;
    const w = project.workbooks.find((x) => x.id === id);
    if (w) return w.name;
    const m = project.matrices.find((x) => x.id === id);
    if (m) return m.name;
    const n = project.notes.find((x) => x.id === id);
    if (n) return n.name;
    return 'Window';
  };

  const openWindow = (id: string, kind: WindowKind, asSplitSecondary = false) => {
    setProject((prev) => {
      const exists = prev.openTabs.some((t) => t.id === id);
      const nextTabs = exists ? prev.openTabs : [...prev.openTabs, { id, kind }];
      if (asSplitSecondary) {
        return {
          ...prev,
          openTabs: nextTabs,
          splitSecondaryWindowId: prev.splitSecondaryWindowId === id ? null : id,
        };
      }
      return {
        ...prev,
        openTabs: nextTabs,
        activeWindowId: id,
      };
    });
  };

  const closeTab = (id: string) => {
    setProject((prev) => {
      const remaining = prev.openTabs.filter((t) => t.id !== id);
      const nextActive =
        prev.activeWindowId === id ? remaining[0]?.id ?? '' : prev.activeWindowId;
      const nextSplit =
        prev.splitSecondaryWindowId === id ? null : prev.splitSecondaryWindowId;
      return {
        ...prev,
        openTabs: remaining,
        activeWindowId: nextActive,
        splitSecondaryWindowId: nextSplit,
      };
    });
  };

  const handleLoadTemplate = (tplId: string) => {
    const tpl = SCIENTIFIC_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    setActiveTemplateId(tplId);
    setProject(tpl.build());
    setEmbeddedPngs([]);
    setSelection({ kind: 'page' });
    setStatusMessage(`已加载科研模板：${tpl.name}`);
  };

  const handleIncomingFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.opju') || lower.endsWith('.opj')) {
        const buf = await file.arrayBuffer();
        const { project: parsedProj, embeddedPngs: pngs } = parseOpjuArrayBuffer(buf, file.name);
        setProject(parsedProj);
        setEmbeddedPngs(pngs);
        setActiveTemplateId('');
        setSelection({ kind: 'page' });
        const diag = parsedProj.opjuDiagnostics;
        setStatusMessage(
          `成功解析 ${file.name} (${diag?.magicHeader}) · 提取 ${diag?.parsedColumns ?? 0} 列数值 & 重建 ${diag?.parsedGraphs ?? 0} 张科研图`
        );
      } else {
        const imported = await importTabularFile(file);
        setProject(imported);
        setEmbeddedPngs([]);
        setActiveTemplateId('');
        setSelection({ kind: 'page' });
        setStatusMessage(`已导入数据文件：${file.name}`);
      }
    } catch (err) {
      setStatusMessage(
        `读取文件失败 (${file.name}): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleSaveOmacProject = () => {
    const json = JSON.stringify(project, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name || 'OriginMac_Project'}.omac`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`工程已保存为 ${project.name}.omac`);
  };

  const updateGraph = (graphId: string, updater: (prev: GraphPage) => GraphPage) => {
    setProject((prev) => ({
      ...prev,
      graphs: prev.graphs.map((g) => (g.id === graphId ? updater(g) : g)),
    }));
  };

  const updateWorkbook = (wbId: string, updater: (prev: Workbook) => Workbook) => {
    setProject((prev) => ({
      ...prev,
      workbooks: prev.workbooks.map((w) => (w.id === wbId ? updater(w) : w)),
    }));
  };

  const toggleMaskRowFromCanvas = (
    workbookId: string,
    sheetId: string,
    colId: string,
    rowIdx: number
  ) => {
    updateWorkbook(workbookId, (wb) => ({
      ...wb,
      sheets: wb.sheets.map((sh) =>
        sh.id !== sheetId
          ? sh
          : {
              ...sh,
              columns: sh.columns.map((c) => {
                if (c.id !== colId) return c;
                const set = new Set(c.maskedRows);
                if (set.has(rowIdx)) set.delete(rowIdx);
                else set.add(rowIdx);
                return { ...c, maskedRows: Array.from(set).sort((a, b) => a - b) };
              }),
            }
      ),
    }));
  };

  const handleCreateQuickPlot = (
    wb: Workbook,
    sheet: Worksheet,
    xCol: DataColumn,
    yCols: DataColumn[],
    plotType: PlotType
  ) => {
    const xNums = xCol.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const yNums = yCols.flatMap((yc) =>
      yc.values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    );
    const xMinRaw = xNums.length ? Math.min(...xNums) : 0;
    const xMaxRaw = xNums.length ? Math.max(...xNums) : Math.max(1, xCol.values.length - 1);
    const yMinRaw = yNums.length ? Math.min(...yNums) : 0;
    const yMaxRaw = yNums.length ? Math.max(...yNums) : 100;
    const isLogX = xMinRaw > 0 && xMaxRaw / Math.max(xMinRaw, 1e-12) >= 200;
    const xSpan = xMaxRaw - xMinRaw || 1;
    const ySpan = yMaxRaw - yMinRaw || 1;
    const palette = COLOR_PALETTES.origin_classic.colors;

    const stamp = Date.now();
    const newGraph: GraphPage = {
      id: `gr_${stamp}`,
      name: `Graph${project.graphs.length + 1}`,
      longName: `${wb.name} — ${plotType}`,
      folderId: wb.folderId,
      journalPreset: 'origin_classic',
      fontFamily: 'sans',
      baseFontSize: 13,
      widthPx: 740,
      heightPx: 530,
      dpi: 600,
      backgroundColor: '#ffffff',
      activeLayerId: `ly_${stamp}`,
      layers: [
        {
          id: `ly_${stamp}`,
          name: 'Layer 1',
          bounds: { left: 12, top: 8, width: 83, height: 79 },
          xAxis: {
            title: xCol.units ? `${xCol.longName} (${xCol.units})` : xCol.longName || xCol.shortName,
            scale: isLogX ? 'log10' : 'linear',
            autoRange: false,
            min: isLogX ? Number((xMinRaw * 0.8).toPrecision(3)) : Number((xMinRaw - xSpan * 0.04).toPrecision(4)),
            max: isLogX ? Number((xMaxRaw * 1.25).toPrecision(3)) : Number((xMaxRaw + xSpan * 0.04).toPrecision(4)),
            minorTicks: isLogX ? 8 : 1,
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
          yAxis: {
            title: yCols[0].units ? `${yCols[0].longName} (${yCols[0].units})` : yCols[0].longName || 'Intensity',
            scale: 'linear',
            autoRange: false,
            min: Number((yMinRaw >= 0 && yMinRaw < ySpan * 0.15 ? 0 : yMinRaw - ySpan * 0.06).toPrecision(4)),
            max: Number((yMaxRaw + (plotType === 'stacked_offset' ? ySpan * 1.6 : ySpan * 0.12)).toPrecision(4)),
            minorTicks: 1,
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
            id: `cv_${stamp}_${idx}`,
            name: yc.comments || yc.longName || yc.shortName,
            workbookId: wb.id,
            sheetId: sheet.id,
            xColId: xCol.id,
            yColId: yc.id,
            plotType,
            visible: true,
            color: palette[idx % palette.length],
            lineStyle: 'solid',
            lineWidth: 2.0,
            connectMode: 'straight',
            symbolShape: plotType === 'scatter' || plotType === 'line_symbol' ? 'circle' : 'none',
            symbolHollow: idx % 2 === 1,
            symbolSize: 4.5,
            symbolSkip: 1,
            fillArea: plotType === 'area' || plotType === 'column',
            fillOpacity: plotType === 'column' ? 0.85 : 0.2,
            yOffset: plotType === 'stacked_offset' ? idx * ySpan * 0.55 : 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          })),
          legend: {
            visible: true,
            xPct: 58,
            yPct: 5,
            framed: true,
            shadow: false,
            backgroundColor: 'rgba(255,255,255,0.92)',
            fontSize: 11.5,
            columns: 1,
          },
          annotations: [],
        },
      ],
    };

    setProject((prev) => ({
      ...prev,
      graphs: [...prev.graphs, newGraph],
      openTabs: [...prev.openTabs, { id: newGraph.id, kind: 'graph' }],
      activeWindowId: newGraph.id,
      splitSecondaryWindowId: wb.id,
    }));
    setStatusMessage(`已从 ${wb.name} 生成新图 ${newGraph.name}`);
  };

  const handleCreateNewWindow = (kind: 'workbook' | 'graph' | 'note') => {
    const stamp = Date.now();
    const folderId = project.folders[0]?.id ?? 'fld_root';
    if (kind === 'workbook') {
      const wb: Workbook = {
        id: `wb_${stamp}`,
        name: `Book${project.workbooks.length + 1}`,
        longName: '新建科研数据表',
        folderId,
        activeSheetId: `sh_${stamp}`,
        sheets: [
          {
            id: `sh_${stamp}`,
            name: 'Sheet1',
            columns: [
              {
                id: `c_${stamp}_a`,
                shortName: 'A',
                longName: 'X Axis',
                units: '',
                comments: '',
                parameters: [],
                formula: '',
                designation: 'X',
                values: [1, 2, 3, 4, 5, 6, 7, 8],
                maskedRows: [],
              },
              {
                id: `c_${stamp}_b`,
                shortName: 'B',
                longName: 'Y Data',
                units: 'a.u.',
                comments: 'Sample 1',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: [2.1, 4.3, 6.2, 8.5, 10.1, 12.4, 14.0, 16.2],
                maskedRows: [],
              },
            ],
          },
        ],
      };
      setProject((prev) => ({
        ...prev,
        workbooks: [...prev.workbooks, wb],
        openTabs: [...prev.openTabs, { id: wb.id, kind: 'workbook' }],
        activeWindowId: wb.id,
      }));
    } else if (kind === 'graph') {
      const wb = project.workbooks[0];
      const sh = wb?.sheets[0];
      if (wb && sh && sh.columns.length >= 2) {
        const xCol = sh.columns.find((c) => c.designation === 'X') ?? sh.columns[0];
        const yCols = sh.columns.filter((c) => c.id !== xCol.id).slice(0, 2);
        handleCreateQuickPlot(wb, sh, xCol, yCols, 'line_symbol');
      }
    }
  };

  const handleCreateAnalysisReport = (title: string, content: string) => {
    const stamp = Date.now();
    const noteId = `note_${stamp}`;
    const folderId = project.folders[0]?.id ?? 'fld_root';
    setProject((prev) => ({
      ...prev,
      notes: [
        ...prev.notes,
        {
          id: noteId,
          name: title,
          longName: `${title} — 分析报表`,
          folderId,
          createdAt: new Date().toLocaleString(),
          content,
        },
      ],
    }));
    setStatusMessage(`分析已完成并生成统计报表：${title}`);
  };

  // Keyboard shortcuts: Cmd/Ctrl+O, Cmd/Ctrl+S
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        fileInputRef.current?.click();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveOmacProject();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Resolve Active Primary & Optional Split Secondary Window
  const activeGraph =
    project.graphs.find((g) => g.id === project.activeWindowId) ??
    project.graphs.find((g) => g.id === project.splitSecondaryWindowId) ??
    project.graphs[0] ??
    null;

  const activeWorkbook =
    project.workbooks.find((w) => w.id === project.activeWindowId) ??
    project.workbooks.find((w) => w.id === project.splitSecondaryWindowId) ??
    project.workbooks[0] ??
    null;

  const renderWindowSurface = (winId: string) => {
    const g = project.graphs.find((x) => x.id === winId);
    if (g) {
      return (
        <ScientificGraphCanvas
          graph={g}
          workbooks={project.workbooks}
          matrices={project.matrices}
          selection={selection}
          onSelect={setSelection}
          onUpdateGraph={(updater) => updateGraph(g.id, updater)}
          onToggleMaskRow={toggleMaskRowFromCanvas}
        />
      );
    }
    const w = project.workbooks.find((x) => x.id === winId);
    if (w) {
      return (
        <OriginWorkbookView
          workbook={w}
          selectedColumnId={selectedColumnId}
          onSelectColumn={setSelectedColumnId}
          onUpdateWorkbook={(updater) => updateWorkbook(w.id, updater)}
          onQuickPlot={handleCreateQuickPlot}
        />
      );
    }
    const m = project.matrices.find((x) => x.id === winId);
    if (m) return <MatrixBookView matrix={m} />;
    const n = project.notes.find((x) => x.id === winId);
    if (n) return <NoteReportView note={n} />;
    return (
      <div style={{ padding: 32, color: 'var(--text-muted)' }}>
        请从左侧 Project Explorer 选择数据表或科研图表。
      </div>
    );
  };

  const splitActive = Boolean(
    project.splitSecondaryWindowId && project.splitSecondaryWindowId !== project.activeWindowId
  );

  const workbenchClass = [
    'mac-workbench',
    !leftOpen && !rightOpen
      ? 'both-collapsed'
      : !leftOpen
      ? 'left-collapsed'
      : !rightOpen
      ? 'right-collapsed'
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className="origin-app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleIncomingFile(file);
      }}
    >
      <h1 className="sr-only-h1">OriginMac — macOS 原生科研绘图与数据分析工作台</h1>

      <input
        ref={fileInputRef}
        type="file"
        accept=".opju,.opj,.csv,.tsv,.txt,.xlsx,.xls,.omac,.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleIncomingFile(f);
          e.target.value = '';
        }}
      />

      <MacTopToolbar
        project={project}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        splitActive={splitActive}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onToggleSplit={() =>
          setProject((prev) => {
            if (prev.splitSecondaryWindowId) {
              return { ...prev, splitSecondaryWindowId: null };
            }
            const fallback =
              findWindowKind(prev.activeWindowId) === 'graph'
                ? prev.workbooks[0]?.id ?? null
                : prev.graphs[0]?.id ?? null;
            return { ...prev, splitSecondaryWindowId: fallback };
          })
        }
        onOpenFilePicker={() => fileInputRef.current?.click()}
        onSaveOmacProject={handleSaveOmacProject}
        onShowDiagnostics={() => setShowDiagnostics(true)}
        onQuickPlotType={(pt) => {
          const wb = activeWorkbook ?? project.workbooks[0];
          const sh = wb?.sheets[0];
          if (!wb || !sh) return;
          const xCol = sh.columns.find((c) => c.designation === 'X') ?? sh.columns[0];
          const yCols = sh.columns.filter((c) => c.id !== xCol?.id && c.designation === 'Y');
          if (xCol && yCols.length) handleCreateQuickPlot(wb, sh, xCol, yCols, pt);
        }}
        onNewWorkbook={() => handleCreateNewWindow('workbook')}
      />

      {/* Main Three-Pane macOS Workbench */}
      <main className={workbenchClass}>
        {leftOpen ? (
          <ProjectExplorerSidebar
            project={project}
            activeTemplateId={activeTemplateId}
            onSelectWindow={openWindow}
            onToggleFolder={(fldId) =>
              setProject((prev) => ({
                ...prev,
                folders: prev.folders.map((f) =>
                  f.id === fldId ? { ...f, expanded: !f.expanded } : f
                ),
              }))
            }
            onLoadTemplate={handleLoadTemplate}
            onCreateNewWindow={handleCreateNewWindow}
          />
        ) : (
          <div />
        )}

        {/* Center Tabs + Single/Split Canvas */}
        <section className="center-workspace">
          <div className="workspace-tabbar">
            <div className="tabs-scroll">
              {project.openTabs.map((t) => {
                const isActive = project.activeWindowId === t.id;
                const Icon =
                  t.kind === 'graph'
                    ? LineChart
                    : t.kind === 'workbook'
                    ? Table2
                    : t.kind === 'matrix'
                    ? Grid
                    : FileText;
                return (
                  <div
                    key={t.id}
                    className={`ws-tab ${isActive ? 'active' : ''}`}
                    onClick={() => openWindow(t.id, t.kind)}
                  >
                    <Icon
                      size={12}
                      color={
                        t.kind === 'graph'
                          ? '#DC2626'
                          : t.kind === 'workbook'
                          ? '#16A34A'
                          : '#4B5563'
                      }
                    />
                    <span>{getWindowLabel(t.id)}</span>
                    {project.openTabs.length > 1 && (
                      <button
                        className="ws-tab-close"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(t.id);
                        }}
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className={`workspace-panes ${splitActive ? 'split-active' : ''}`}>
            {splitActive && project.splitSecondaryWindowId && (
              <div className="pane-surface">{renderWindowSurface(project.splitSecondaryWindowId)}</div>
            )}
            <div className="pane-surface">{renderWindowSurface(project.activeWindowId)}</div>
          </div>
        </section>

        {rightOpen ? (
          <RightInspectorPanel
            project={project}
            activeGraph={activeGraph}
            activeWorkbook={activeWorkbook}
            selection={selection}
            onSelect={setSelection}
            onUpdateGraph={updateGraph}
            onUpdateWorkbook={updateWorkbook}
            onCreateAnalysisReport={handleCreateAnalysisReport}
          />
        ) : (
          <div />
        )}
      </main>

      {/* Bottom macOS Status Bar */}
      <footer className="mac-statusbar">
        <span>{statusMessage}</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
          Tauri v2 Ready · CPYU/FPC Decoder · SVG/600 DPI PNG
        </span>
      </footer>

      {/* Fullscreen Drag & Drop Overlay */}
      {isDraggingFile && (
        <div className="dropzone-overlay">
          <Upload size={38} color="#2563EB" />
          <div style={{ fontSize: 16, fontWeight: 700, color: '#1E3A8A' }}>
            松开即可导入 Origin .opju 工程或科研数据表
          </div>
          <div style={{ fontSize: 12.5, color: '#3B82F6' }}>
            支持 .opju (CPYU/FPC) / .csv / .xlsx / .omac
          </div>
        </div>
      )}

      {/* OPJU Binary Diagnostics & Embedded Snapshot Modal */}
      {showDiagnostics && project.opjuDiagnostics && (
        <OpjuDiagnosticModal
          diagnostics={project.opjuDiagnostics}
          embeddedPngs={embeddedPngs}
          onClose={() => setShowDiagnostics(false)}
        />
      )}
    </div>
  );
}

export default App;
