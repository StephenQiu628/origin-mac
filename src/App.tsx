import { useEffect, useRef, useState } from 'react';
import { FileText, Grid, LineChart, Table2, Upload, X } from 'lucide-react';
import type {
  GraphPage,
  InspectorSelection,
  OriginProject,
  PlotType,
  ProjectFolder,
  WindowKind,
  Workbook,
} from './types/origin';
import {
  SCIENTIFIC_TEMPLATES,
  buildEmptyOriginProject,
} from './templates/scientificTemplates';
import { importTabularFile, parseOpjuArrayBuffer } from './core/opjuParser';
import { isNativeDesktop, openNativeFiles, watchNativeFileOpen } from './core/nativeBridge';
import { saveBlob } from './core/exportUtils';
import { validateOriginProject } from './core/projectValidation';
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
import { PlotPreviewModal } from './components/PlotPreviewModal';
import { TemplateGalleryModal } from './components/TemplateGalleryModal';

export function App() {
  // Start with a clean, blank Origin project (1 root folder + 1 empty Book1)
  const [project, setProject] = useState<OriginProject>(() => buildEmptyOriginProject());
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(false); // Open the inspector on an explicit graph/object selection or toolbar action.
  const [selection, setSelection] = useState<InspectorSelection>({ kind: 'page' });
  const [selectedColumnId, setSelectedColumnId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [embeddedPngs, setEmbeddedPngs] = useState<string[]>([]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [plotPreviewState, setPlotPreviewState] = useState<{
    open: boolean;
    workbookId?: string;
    selectedYColIds?: string[];
    plotType?: PlotType;
  }>({ open: false });
  const [statusMessage, setStatusMessage] = useState(
    '空白工程就绪 · 可直接输入/粘贴数据、拖入 .opju / CSV / Excel 文件，或点击「绘图预览」创建图表'
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importSequence = useRef(0);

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
    if (kind === 'graph') setRightOpen(true);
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

  const handleNewEmptyProject = () => {
    ++importSequence.current;
    setProject(buildEmptyOriginProject());
    setEmbeddedPngs([]);
    setSelection({ kind: 'page' });
    setRightOpen(false);
    setStatusMessage('已新建空白工程');
  };

  const handleLoadTemplate = (tplId: string) => {
    ++importSequence.current;
    const tpl = SCIENTIFIC_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    const built = tpl.build();
    // Open calmly in single view instead of cramped split view
    setProject({ ...built, splitSecondaryWindowId: null });
    setEmbeddedPngs([]);
    setSelection({ kind: 'page' });
    setRightOpen(true);
    setStatusMessage(`已加载科研示例模版：${tpl.name}`);
  };

  const handleIncomingFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    const sequence = ++importSequence.current;
    setStatusMessage(`正在读取：${file.name}…`);
    try {
      if (lower.endsWith('.opju') || lower.endsWith('.opj')) {
        const buf = await file.arrayBuffer();
        if (sequence !== importSequence.current) return;
        const { project: parsedProj, embeddedPngs: pngs } = parseOpjuArrayBuffer(buf, file.name);
        setProject({ ...parsedProj, splitSecondaryWindowId: null });
        setEmbeddedPngs(pngs);
        setSelection({ kind: 'page' });
        setRightOpen(false);
        const diag = parsedProj.opjuDiagnostics;
        setStatusMessage(
          `${diag?.warnings.length ? '部分恢复' : '已读取'} ${file.name} · ${parsedProj.workbooks.length} 个工作簿 / ${diag?.parsedColumns ?? 0} 列 · 原图与未恢复项见「.opju 诊断」`
        );
      } else {
        const imported = await importTabularFile(file);
        validateOriginProject(imported);
        if (sequence !== importSequence.current) return;
        setProject({ ...imported, splitSecondaryWindowId: null });
        setEmbeddedPngs([]);
        setSelection({ kind: 'page' });
        setRightOpen(false);
        setStatusMessage(`已导入 ${file.name} · ${imported.workbooks.reduce((sum, book) => sum + book.sheets.length, 0)} 张表${imported.tabularImportWarnings?.length ? ` · ${imported.tabularImportWarnings.join('；')}` : ''}`);
      }
    } catch (err) {
      if (sequence !== importSequence.current) return;
      setStatusMessage(
        `读取文件失败 (${file.name}): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const incomingFileRef = useRef(handleIncomingFile);
  useEffect(() => { incomingFileRef.current = handleIncomingFile; });
  useEffect(() => {
    if (!isNativeDesktop()) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void watchNativeFileOpen(
      (file) => incomingFileRef.current(file),
      (error) => { if (!cancelled) setStatusMessage(`打开失败：${String(error)}`); },
    ).then((cleanup) => { if (cancelled) cleanup(); else dispose = cleanup; })
      .catch((error) => setStatusMessage(`文件关联初始化失败：${String(error)}`));
    return () => { cancelled = true; dispose?.(); };
  }, []);

  const handleOpenFilePicker = async () => {
    if (!isNativeDesktop()) { fileInputRef.current?.click(); return; }
    try {
      const files = await openNativeFiles();
      if (files[0]) await handleIncomingFile(files[0]);
    } catch (error) { setStatusMessage(`打开失败：${String(error)}`); }
  };

  const handleSaveOmacProject = async () => {
    try {
      const name = `${project.name || 'OriginMac_Project'}.omac`;
      const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json;charset=utf-8' });
      const path = await saveBlob(blob, name, 'omac');
      setStatusMessage(path ? `工程已保存：${path}` : '已取消保存');
    } catch (error) { setStatusMessage(`保存失败：${String(error)}`); }
  };

  /* ==================== Multi-Level Folder Management ==================== */
  const handleCreateFolder = (parentId: string | null) => {
    const stamp = Date.now();
    const newFolder: ProjectFolder = {
      id: `fld_${stamp}`,
      name: `Folder${project.folders.length + 1}`,
      parentId,
      expanded: true,
    };
    setProject((prev) => ({
      ...prev,
      activeFolderId: newFolder.id,
      folders: [
        ...prev.folders.map((f) => (f.id === parentId ? { ...f, expanded: true } : f)),
        newFolder,
      ],
    }));
  };

  const handleRenameFolder = (folderId: string, nextName: string) => {
    setProject((prev) => ({
      ...prev,
      folders: prev.folders.map((f) => (f.id === folderId ? { ...f, name: nextName } : f)),
    }));
  };

  const handleDeleteFolder = (folderId: string) => {
    setProject((prev) => {
      const target = prev.folders.find((f) => f.id === folderId);
      if (!target || target.parentId === null) return prev;
      const fallbackFolderId = target.parentId;
      return {
        ...prev,
        activeFolderId:
          prev.activeFolderId === folderId ? fallbackFolderId : prev.activeFolderId,
        folders: prev.folders
          .filter((f) => f.id !== folderId)
          .map((f) => (f.parentId === folderId ? { ...f, parentId: fallbackFolderId } : f)),
        workbooks: prev.workbooks.map((w) =>
          w.folderId === folderId ? { ...w, folderId: fallbackFolderId } : w
        ),
        graphs: prev.graphs.map((g) =>
          g.folderId === folderId ? { ...g, folderId: fallbackFolderId } : g
        ),
        matrices: prev.matrices.map((m) =>
          m.folderId === folderId ? { ...m, folderId: fallbackFolderId } : m
        ),
        notes: prev.notes.map((n) =>
          n.folderId === folderId ? { ...n, folderId: fallbackFolderId } : n
        ),
      };
    });
  };

  const handleMoveItemToFolder = (
    itemId: string,
    kind: WindowKind,
    targetFolderId: string
  ) => {
    setProject((prev) => ({
      ...prev,
      folders: prev.folders.map((f) => f.id === targetFolderId ? { ...f, expanded: true } : f),
      workbooks:
        kind === 'workbook'
          ? prev.workbooks.map((w) => (w.id === itemId ? { ...w, folderId: targetFolderId } : w))
          : prev.workbooks,
      graphs:
        kind === 'graph'
          ? prev.graphs.map((g) => (g.id === itemId ? { ...g, folderId: targetFolderId } : g))
          : prev.graphs,
      matrices:
        kind === 'matrix'
          ? prev.matrices.map((m) => (m.id === itemId ? { ...m, folderId: targetFolderId } : m))
          : prev.matrices,
      notes:
        kind === 'note'
          ? prev.notes.map((n) => (n.id === itemId ? { ...n, folderId: targetFolderId } : n))
          : prev.notes,
    }));
  };

  const handleDeleteWindow = (itemId: string, kind: WindowKind) => {
    setProject((prev) => {
      const nextTabs = prev.openTabs.filter((t) => t.id !== itemId);
      const nextActive =
        prev.activeWindowId === itemId ? nextTabs[0]?.id ?? '' : prev.activeWindowId;
      const nextSplit =
        prev.splitSecondaryWindowId === itemId ? null : prev.splitSecondaryWindowId;
      return {
        ...prev,
        workbooks: kind === 'workbook' ? prev.workbooks.filter((w) => w.id !== itemId) : prev.workbooks,
        graphs: kind === 'graph' ? prev.graphs.filter((g) => g.id !== itemId) : prev.graphs,
        matrices: kind === 'matrix' ? prev.matrices.filter((m) => m.id !== itemId) : prev.matrices,
        notes: kind === 'note' ? prev.notes.filter((n) => n.id !== itemId) : prev.notes,
        openTabs: nextTabs,
        activeWindowId: nextActive,
        splitSecondaryWindowId: nextSplit,
      };
    });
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

  const handleConfirmPlotFromPreview = (
    newGraph: GraphPage,
    splitWithWorkbookId: string | null
  ) => {
    setProject((prev) => ({
      ...prev,
      graphs: [...prev.graphs, newGraph],
      openTabs: [...prev.openTabs, { id: newGraph.id, kind: 'graph' }],
      activeWindowId: newGraph.id,
      splitSecondaryWindowId: splitWithWorkbookId,
    }));
    setPlotPreviewState({ open: false });
    setRightOpen(true);
    setStatusMessage(`已确认创建科研图表：${newGraph.name}`);
  };

  const handleCreateNewWorkbook = (folderId: string) => {
    const stamp = Date.now();
    const emptyRows = Array(20).fill(null);
    const wb: Workbook = {
      id: `wb_${stamp}`,
      name: `Book${project.workbooks.length + 1}`,
      longName: `Book${project.workbooks.length + 1}`,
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
              longName: '',
              units: '',
              comments: '',
              parameters: [],
              formula: '',
              designation: 'X',
              values: [...emptyRows],
              maskedRows: [],
            },
            {
              id: `c_${stamp}_b`,
              shortName: 'B',
              longName: '',
              units: '',
              comments: '',
              parameters: [],
              formula: '',
              designation: 'Y',
              values: [...emptyRows],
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
    setStatusMessage(`已在当前目录新建空白数据表 ${wb.name}`);
  };

  const handleCreateAnalysisReport = (title: string, content: string) => {
    const stamp = Date.now();
    const noteId = `note_${stamp}`;
    const folderId = project.activeFolderId || project.folders[0]?.id || 'fld_root';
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

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpenFilePicker();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveOmacProject();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNewEmptyProject();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const activeGraph =
    project.graphs.find((g) => g.id === project.activeWindowId) ??
    project.graphs.find((g) => g.id === project.splitSecondaryWindowId) ??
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
          key={g.id}
          graph={g}
          workbooks={project.workbooks}
          matrices={project.matrices}
          selection={selection}
          onSelect={(sel) => {
            setSelection(sel);
            setRightOpen(true);
          }}
          onUpdateGraph={(updater) => updateGraph(g.id, updater)}
          onToggleMaskRow={toggleMaskRowFromCanvas}
        />
      );
    }
    const w = project.workbooks.find((x) => x.id === winId);
    if (w) {
      return (
        <OriginWorkbookView
          key={`${w.id}:${w.activeSheetId}`}
          workbook={w}
          selectedColumnId={selectedColumnId}
          onSelectColumn={setSelectedColumnId}
          onUpdateWorkbook={(updater) => updateWorkbook(w.id, updater)}
          onOpenPlotPreview={(wbId, yIds) =>
            setPlotPreviewState({ open: true, workbookId: wbId, selectedYColIds: yIds })
          }
          onOpenFilePicker={() => void handleOpenFilePicker()}
          onOpenTemplates={() => setShowTemplates(true)}
        />
      );
    }
    const m = project.matrices.find((x) => x.id === winId);
    if (m) return <MatrixBookView matrix={m} />;
    const n = project.notes.find((x) => x.id === winId);
    if (n) return <NoteReportView note={n} />;
    return (
      <div className="empty-center-welcome">
        <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
          OriginMac 科研工作台
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
          从左侧项目目录打开工作表/图表，或直接将 `.opju` 文件拖入窗口。
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button className="tb-btn primary" onClick={() => void handleOpenFilePicker()}>
            打开 .opju / 数据文件
          </button>
          <button
            className="tb-btn subtle-outline"
            onClick={() => handleCreateNewWorkbook(project.activeFolderId || 'fld_root')}
          >
            新建空白数据表
          </button>
          <button className="tb-btn subtle-outline" onClick={() => setShowTemplates(true)}>
            科研示例模版库...
          </button>
        </div>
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
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          setIsDraggingFile(false);
          handleIncomingFile(e.dataTransfer.files[0]);
        }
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

      {/* Single Clean Unified macOS Toolbar (44px, Zero Fake Traffic Lights) */}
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
        onNewEmptyProject={handleNewEmptyProject}
        onOpenFilePicker={() => void handleOpenFilePicker()}
        onSaveOmacProject={handleSaveOmacProject}
        onOpenTemplatesModal={() => setShowTemplates(true)}
        onShowDiagnostics={() => setShowDiagnostics(true)}
        onOpenPlotPreview={() =>
          setPlotPreviewState({
            open: true,
            workbookId: activeWorkbook?.id,
          })
        }
        onNewWorkbook={() =>
          handleCreateNewWorkbook(project.activeFolderId || project.folders[0]?.id || 'fld_root')
        }
      />

      {/* Clean Three-Pane macOS Workbench */}
      <main className={workbenchClass}>
        {leftOpen ? (
          <ProjectExplorerSidebar
            project={project}
            onSelectWindow={openWindow}
            onSelectFolder={(fldId) => setProject((p) => ({ ...p, activeFolderId: fldId }))}
            onToggleFolder={(fldId) =>
              setProject((prev) => ({
                ...prev,
                folders: prev.folders.map((f) =>
                  f.id === fldId ? { ...f, expanded: !f.expanded } : f
                ),
              }))
            }
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onMoveItemToFolder={handleMoveItemToFolder}
            onDeleteWindow={handleDeleteWindow}
            onCreateNewWorkbook={handleCreateNewWorkbook}
            onOpenPlotPreview={() =>
              setPlotPreviewState({ open: true, workbookId: activeWorkbook?.id })
            }
          />
        ) : (
          <div />
        )}

        {/* Center Tabs + Single/Split Canvas */}
        <section className="center-workspace">
          {project.openTabs.length > 0 && (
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
                      <button
                        className="ws-tab-close"
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(t.id);
                        }}
                      >
                        <X size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className={`workspace-panes ${splitActive ? 'split-active' : ''}`}>
            {splitActive && project.splitSecondaryWindowId && (
              <div className="pane-surface">{renderWindowSurface(project.splitSecondaryWindowId)}</div>
            )}
            <div className="pane-surface">{renderWindowSurface(project.activeWindowId)}</div>
          </div>
        </section>

        {rightOpen ? (
          <RightInspectorPanel
            key={activeGraph?.id ?? `${activeWorkbook?.id ?? 'empty'}:${activeWorkbook?.activeSheetId ?? ''}`}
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

      {/* Subtle Bottom Status Bar */}
      <footer className="mac-statusbar" role="status">
        <span title={statusMessage}>{statusMessage}</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
          OriginMac · .opju / CSV / Excel
        </span>
      </footer>

      {/* Fullscreen File Drag & Drop Overlay */}
      {isDraggingFile && (
        <div className="dropzone-overlay">
          <Upload size={38} color="#2563EB" />
          <div style={{ fontSize: 16, fontWeight: 700, color: '#1E3A8A' }}>
            松开即可导入 Origin .opju 工程或数据文件
          </div>
          <div style={{ fontSize: 12.5, color: '#3B82F6' }}>
            支持 .opju (CPYU/FPC) / .csv / .xlsx / .omac
          </div>
        </div>
      )}

      {/* Interactive Plot Preview & Builder Modal */}
      {plotPreviewState.open && (
        <PlotPreviewModal
          project={project}
          initialWorkbookId={plotPreviewState.workbookId}
          initialSelectedYColIds={plotPreviewState.selectedYColIds}
          initialPlotType={plotPreviewState.plotType}
          onCancel={() => setPlotPreviewState({ open: false })}
          onConfirm={handleConfirmPlotFromPreview}
        />
      )}

      {/* On-Demand Scientific Template Gallery Modal */}
      {showTemplates && (
        <TemplateGalleryModal
          onSelectTemplate={handleLoadTemplate}
          onClose={() => setShowTemplates(false)}
        />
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
