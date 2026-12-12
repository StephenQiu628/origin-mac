import { withWorkbooks } from './core/projectEditing';
import { ProjectAssetView } from './components/ProjectAssetView';
import { assetFromFile, isImageFile, serializeProject } from './core/projectFile';
import { isNativeDesktop, openNativeFiles, watchNativeFileOpen } from './core/nativeBridge';
import { saveFile } from './core/fileExport';
import { useEffect, useRef, useState } from 'react';
import { Image as ImageIcon, FileText, Grid, LineChart, Table2, Upload, X } from 'lucide-react';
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
import { isOpjuVerificationSheet } from './core/opjuCellStatus';
import { createEditableMigrationCopy } from './core/opjuMigration';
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
import { NatureStyleGalleryView } from './components/NatureStyleGalleryView';
import {
  DEFAULT_NATURE_STYLE_OPTIONS,
  applyNaturePresetToGraph,
  type NatureChartPresetId,
  type NatureSampleBundle,
  type NatureStyleOptions,
} from './core/natureStylePresets';
import {
  SPOTLIGHT_STEPS,
  SpotlightTour,
  type TourHelperActionId,
} from './components/SpotlightTour';

export function App() {
  const [project, setProject] = useState<OriginProject>(() => buildEmptyOriginProject());
  const [undoStack, setUndoStack] = useState<OriginProject[]>([]);
  const [redoStack, setRedoStack] = useState<OriginProject[]>([]);

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(false);
  const [forcedInspectorTab, setForcedInspectorTab] = useState<'style' | 'fit' | 'signal' | null>(null);
  const [uiZoomPct, setUiZoomPct] = useState<number>(100);
  const [selection, setSelection] = useState<InspectorSelection>({ kind: 'page' });
  const [selectedColumnId, setSelectedColumnId] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [embeddedPngs, setEmbeddedPngs] = useState<string[]>([]);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [showNatureGallery, setShowNatureGallery] = useState(false);
  const [natureOptions, setNatureOptions] = useState<NatureStyleOptions>(
    DEFAULT_NATURE_STYLE_OPTIONS
  );
  const [spotlightStep, setSpotlightStep] = useState<number | null>(null);
  const [plotPreviewState, setPlotPreviewState] = useState<{
    open: boolean;
    workbookId?: string;
    selectedYColIds?: string[];
    plotType?: PlotType;
  }>({ open: false });
  const [statusMessage, setStatusMessage] = useState(
    '空白工程就绪 · 可直接输入/粘贴数据、拖入 .opju / CSV / Excel，或点击顶部「绘图预览」'
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);

  /** History-tracked project mutation for reliable Cmd+Z / Shift+Cmd+Z Undo/Redo */
  const mutateProject = (
    updater: (prev: OriginProject) => OriginProject,
    recordHistory = true
  ) => {
    setProject((prev) => {
      const next = updater(prev);
      if (next === prev) return prev;
      if (recordHistory) {
        setUndoStack((s) => [...s.slice(-39), prev]);
        setRedoStack([]);
      }
      return next;
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r.slice(-39), project]);
    setProject(previous);
    setStatusMessage('已撤销上一步操作');
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s.slice(-39), project]);
    setProject(next);
    setStatusMessage('已重做操作');
  };

  const findWindowKind = (id: string): WindowKind | null => {
    if (project.graphs.some((g) => g.id === id)) return 'graph';
    if (project.workbooks.some((w) => w.id === id)) return 'workbook';
    if (project.matrices.some((m) => m.id === id)) return 'matrix';
    if (project.notes.some((n) => n.id === id)) return 'note';
    if (project.assets?.some((a) => a.id === id)) return 'asset';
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
    const asset = project.assets?.find((a) => a.id === id);
    if (asset) return asset.name;
    return 'Window';
  };

  const openWindow = (id: string, kind: WindowKind, asSplitSecondary = false) => {
    setShowNatureGallery(false);
    if (kind === 'graph') setRightOpen(true);
    mutateProject((prev) => {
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
    }, false);
  };

  const closeTab = (id: string) => {
    mutateProject((prev) => {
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
    }, false);
  };

  const handleNewEmptyProject = () => {
    setShowNatureGallery(false);
    mutateProject(() => buildEmptyOriginProject(), true);
    setEmbeddedPngs([]);
    setSelection({ kind: 'page' });
    setRightOpen(false);
    setStatusMessage('已新建空白工程');
  };

  const handleLoadNatureSampleToWorkspace = (bundle: NatureSampleBundle) => {
    const stamp = Date.now().toString(36);
    const folderId = project.activeFolderId || project.folders[0]?.id || 'folder_root';
    const newWbId = `${bundle.workbook.id}_${stamp}`;
    const newGraphId = `${bundle.graph.id}_${stamp}`;
    const clonedWb: Workbook = {
      ...structuredClone(bundle.workbook),
      id: newWbId,
      folderId,
    };
    const clonedGraph: GraphPage = {
      ...structuredClone(bundle.graph),
      id: newGraphId,
      folderId,
      layers: bundle.graph.layers.map((ly) => ({
        ...structuredClone(ly),
        curves: ly.curves.map((cv) => ({
          ...structuredClone(cv),
          workbookId: newWbId,
        })),
      })),
    };

    mutateProject((prev) => ({
      ...prev,
      workbooks: [...prev.workbooks, clonedWb],
      graphs: [...prev.graphs, clonedGraph],
      openTabs: [
        ...prev.openTabs,
        { id: newWbId, kind: 'workbook' },
        { id: newGraphId, kind: 'graph' },
      ],
      activeWindowId: newGraphId,
    }));
    setShowNatureGallery(false);
    setRightOpen(true);
    setSelection({ kind: 'page' });
    setStatusMessage(`已载入「${bundle.preset.title}」样例到工作区，可直接编辑或导出 600 DPI 图像`);
  };

  const handleApplyNaturePresetToActiveGraph = (
    presetId: NatureChartPresetId,
    options: NatureStyleOptions,
    preserveColors: boolean
  ) => {
    const targetGraph =
      project.graphs.find((g) => g.id === project.activeWindowId) ?? project.graphs[0];
    if (!targetGraph) return;
    updateGraph(targetGraph.id, (prev) =>
      applyNaturePresetToGraph(prev, presetId, options, preserveColors)
    );
    setShowNatureGallery(false);
    setRightOpen(true);
    setStatusMessage(`已将 Nature 样式预设套用到 ${targetGraph.name}`);
  };

  const handleLoadTemplate = (tplId: string) => {
    setShowNatureGallery(false);
    const tpl = SCIENTIFIC_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    const built = tpl.build();
    mutateProject(() => ({ ...built, splitSecondaryWindowId: null }), true);
    setEmbeddedPngs([]);
    setSelection({ kind: 'page' });
    setRightOpen(true);
    setStatusMessage(`已加载科研示例模版：${tpl.name}`);
  };

  const handleIncomingFile = async (file: File) => {
    const lower = file.name.toLowerCase();
    try {
      if (isImageFile(file.name)) {
        await handleAddAttachment(file);
        return;
      }
      if (lower.endsWith('.opju') || lower.endsWith('.opj')) {
        const buf = await file.arrayBuffer();
        const { project: parsedProj, embeddedPngs: pngs } = parseOpjuArrayBuffer(buf, file.name);
        mutateProject(() => ({ ...parsedProj, splitSecondaryWindowId: null }), true);
        setShowNatureGallery(false);
        setEmbeddedPngs(pngs);
        setSelection({ kind: 'page' });
        setRightOpen(parsedProj.graphs.length > 0);
        const diag = parsedProj.opjuDiagnostics;
        setStatusMessage(
          `${diag?.warnings.length ? '部分恢复' : '已读取'} ${file.name} (${diag?.magicHeader}) · ${parsedProj.workbooks.length} 个工作簿 / ${diag?.parsedColumns ?? 0} 列 & ${diag?.parsedGraphs ?? 0} 张图 · 详情见「.opju 诊断」`
        );
      } else {
        const imported = await importTabularFile(file);
        if (!lower.endsWith('.omac') && !lower.endsWith('.json')) {
          for (const book of imported.workbooks) for (const sheet of book.sheets) for (const col of sheet.columns) {
            col.originalValues ??= [...col.values];
            col.originalMetadata ??= { longName: col.longName, units: col.units, comments: col.comments, parameters: [...col.parameters] };
          }
        }
        mutateProject(() => imported, true);
        setShowNatureGallery(false);
        setEmbeddedPngs([]);
        setSelection({ kind: 'page' });
        setRightOpen(false);
        const warningsText = imported.tabularImportWarnings?.length
          ? ` · ${imported.tabularImportWarnings.join('；')}`
          : '';
        setStatusMessage(
          `${lower.endsWith('.omac') || lower.endsWith('.json') ? '已打开工程' : '已导入数据文件'}：${file.name}${warningsText}`
        );
      }
    } catch (err) {
      setStatusMessage(
        `读取文件失败 (${file.name}): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  };

  const handleAddAttachment = async (file: File) => {
    const asset = await assetFromFile(file, project.activeFolderId);
    mutateProject((prev) => ({ ...prev, assets: [...(prev.assets ?? []), asset],
      openTabs: [...prev.openTabs, { id: asset.id, kind: 'asset' }], activeWindowId: asset.id }));
    setShowNatureGallery(false);
    setRightOpen(false);
    setStatusMessage(`已内嵌原文件：${file.name}`);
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
      for (const file of files) await handleIncomingFile(file);
    } catch (error) { setStatusMessage(`打开失败：${String(error)}`); }
  };

  const handlePickAttachments = async () => {
    if (!isNativeDesktop()) { attachmentInputRef.current?.click(); return; }
    try {
      for (const file of await openNativeFiles()) await handleAddAttachment(file);
    } catch (error) { setStatusMessage(`添加附件失败：${String(error)}`); }
  };

  const handleSaveOmacProject = async () => {
    try {
      const json = await serializeProject(project);
      const path = await saveFile(new Blob([json], { type: 'application/json;charset=utf-8' }), `${project.name || 'OriginMac_Project'}.omac`);
      setStatusMessage(path ? `工程已保存：${path}` : '已取消保存');
    } catch (error) { setStatusMessage(`保存失败：${String(error)}`); }
  };

  /* ==================== Multi-Level Folder & Window Management ==================== */
  const handleCreateFolder = (parentId: string | null) => {
    const stamp = Date.now();
    const newFolder: ProjectFolder = {
      id: `fld_${stamp}`,
      name: `Folder${project.folders.length + 1}`,
      parentId,
      expanded: true,
    };
    mutateProject((prev) => ({
      ...prev,
      activeFolderId: newFolder.id,
      folders: [
        ...prev.folders.map((f) => (f.id === parentId ? { ...f, expanded: true } : f)),
        newFolder,
      ],
    }));
  };

  const handleRenameFolder = (folderId: string, nextName: string) => {
    mutateProject((prev) => ({
      ...prev,
      folders: prev.folders.map((f) => (f.id === folderId ? { ...f, name: nextName } : f)),
    }));
  };

  const handleRenameWindow = (itemId: string, kind: WindowKind, nextName: string) => {
    mutateProject((prev) => ({
      ...prev,
      assets: kind === 'asset' ? (prev.assets ?? []).map((a) => a.id === itemId ? { ...a, name: nextName } : a) : prev.assets,
      workbooks:
        kind === 'workbook'
          ? prev.workbooks.map((w) => (w.id === itemId ? { ...w, name: nextName } : w))
          : prev.workbooks,
      graphs:
        kind === 'graph'
          ? prev.graphs.map((g) => (g.id === itemId ? { ...g, name: nextName } : g))
          : prev.graphs,
      matrices:
        kind === 'matrix'
          ? prev.matrices.map((m) => (m.id === itemId ? { ...m, name: nextName } : m))
          : prev.matrices,
      notes:
        kind === 'note'
          ? prev.notes.map((n) => (n.id === itemId ? { ...n, name: nextName } : n))
          : prev.notes,
    }));
  };

  const handleDeleteFolder = (folderId: string) => {
    mutateProject((prev) => {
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
        assets: prev.assets?.map((a) => a.folderId === folderId ? { ...a, folderId: fallbackFolderId } : a),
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
    mutateProject((prev) => ({
      ...prev,
      assets: kind === 'asset' ? prev.assets?.map((a) => a.id === itemId ? { ...a, folderId: targetFolderId } : a) : prev.assets,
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
    mutateProject((prev) => {
      const nextTabs = prev.openTabs.filter((t) => t.id !== itemId);
      const nextActive =
        prev.activeWindowId === itemId ? nextTabs[0]?.id ?? '' : prev.activeWindowId;
      const nextSplit =
        prev.splitSecondaryWindowId === itemId ? null : prev.splitSecondaryWindowId;
      return {
        ...prev,
        ...withWorkbooks(prev, kind === 'workbook' ? prev.workbooks.filter((w) => w.id !== itemId) : prev.workbooks),
        ...(kind === 'graph' ? { graphs: prev.graphs.filter((g) => g.id !== itemId) } : {}),
        matrices: kind === 'matrix' ? prev.matrices.filter((m) => m.id !== itemId) : prev.matrices,
        notes: kind === 'note' ? prev.notes.filter((n) => n.id !== itemId) : prev.notes,
        assets: kind === 'asset' ? prev.assets?.filter((a) => a.id !== itemId) : prev.assets,
        openTabs: nextTabs,
        activeWindowId: nextActive,
        splitSecondaryWindowId: nextSplit,
      };
    });
  };

  const updateGraph = (graphId: string, updater: (prev: GraphPage) => GraphPage) => {
    mutateProject((prev) => ({
      ...prev,
      graphs: prev.graphs.map((g) => (g.id === graphId ? updater(g) : g)),
    }));
  };

  const updateWorkbook = (wbId: string, updater: (prev: Workbook) => Workbook) => {
    mutateProject((prev) => withWorkbooks(prev,
      prev.workbooks.map((w) => w.id === wbId ? updater(w) : w)));

  };

  const toggleMaskRowFromCanvas = (
    workbookId: string,
    sheetId: string,
    colId: string,
    rowIdx: number
  ) => {
    const sourceSheet = project.workbooks
      .find((wb) => wb.id === workbookId)
      ?.sheets.find((sh) => sh.id === sheetId);
    if (sourceSheet && isOpjuVerificationSheet(sourceSheet)) {
      setStatusMessage('OPJU 原始数据核对表为只读，未修改屏蔽状态。');
      return;
    }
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

  const handleCloneOpjuEditableCopy = (workbookId: string) => {
    try {
      const { project: nextProj, newGraphIds } = createEditableMigrationCopy(project, workbookId);
      mutateProject(() => nextProj, true);
      if (newGraphIds.length > 0) setRightOpen(true);
      setStatusMessage(
        `已生成可编辑工作副本${newGraphIds.length ? `及 ${newGraphIds.length} 张关联图表副本` : ''}（原 OPJU 核对表保持只读）`
      );
    } catch (error) {
      setStatusMessage(`生成可编辑副本失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const handleConfirmPlotFromPreview = (
    newGraph: GraphPage,
    splitWithWorkbookId: string | null
  ) => {
    mutateProject((prev) => ({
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
    const emptyRows = Array(50).fill(null);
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
    mutateProject((prev) => ({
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
    mutateProject((prev) => ({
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

  /* ==================== Keyboard Shortcuts (Cmd+Z / Shift+Cmd+Z / Cmd+O / Cmd+S / Zoom) ==================== */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      if ((e.metaKey || e.ctrlKey) && !isEditingText && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        void handleOpenFilePicker();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveOmacProject();
      } else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNewEmptyProject();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        setUiZoomPct((z) => Math.min(130, z + 10));
      } else if ((e.metaKey || e.ctrlKey) && e.key === '-') {
        e.preventDefault();
        setUiZoomPct((z) => Math.max(80, z - 10));
      } else if ((e.metaKey || e.ctrlKey) && e.key === '0') {
        e.preventDefault();
        setUiZoomPct(100);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  /* ==================== Practice Scene Builders for Spotlight Tour ==================== */
  const loadPracticeSheet = (openPreviewImmediately = false) => {
    const wbId = 'wb_tutorial_practice';
    const shId = 'sh_tutorial_practice';
    const practiceProj: OriginProject = {
      id: `proj_tut_${Date.now()}`,
      name: '入门练习 — 标准曲线数据',
      folders: [{ id: 'fld_tut', name: 'Tutorial_Practice', parentId: null, expanded: true }],
      activeFolderId: 'fld_tut',
      workbooks: [
        {
          id: wbId,
          name: 'PracticeBook',
          longName: '新手入门标准练习表',
          folderId: 'fld_tut',
          activeSheetId: shId,
          sheets: [
            {
              id: shId,
              name: 'Data1',
              columns: [
                {
                  id: 'tut_x',
                  shortName: 'A',
                  longName: 'Concentration',
                  units: 'mg/L',
                  comments: 'Standard Series',
                  parameters: [],
                  formula: '',
                  designation: 'X',
                  values: [0, 10, 20, 30, 40, 50, 60, 70, 80],
                  maskedRows: [],
                },
                {
                  id: 'tut_y1',
                  shortName: 'B',
                  longName: 'Absorbance',
                  units: 'a.u.',
                  comments: 'Sample A (含空白与噪点)',
                  parameters: [],
                  formula: '',
                  designation: 'Y',
                  values: [0.02, 0.14, 0.27, null, 0.52, 1.38, 0.77, 0.91, 1.03],
                  maskedRows: [5],
                },
                {
                  id: 'tut_y2',
                  shortName: 'C',
                  longName: 'Absorbance',
                  units: 'a.u.',
                  comments: 'Sample B (对照组)',
                  parameters: [],
                  formula: '',
                  designation: 'Y',
                  values: [0.01, 0.11, 0.21, 0.31, 0.42, 0.51, 0.62, 0.72, 0.83],
                  maskedRows: [],
                },
                {
                  id: 'tut_err',
                  shortName: 'D',
                  longName: 'Std Dev',
                  units: 'a.u.',
                  comments: '±SD (n=3)',
                  parameters: [],
                  formula: '',
                  designation: 'yEr',
                  values: [0.01, 0.02, 0.02, 0.03, 0.03, 0.04, 0.03, 0.04, 0.04],
                  maskedRows: [],
                },
              ],
            },
          ],
        },
      ],
      graphs: [],
      matrices: [],
      notes: [],
      openTabs: [{ id: wbId, kind: 'workbook' }],
      activeWindowId: wbId,
      splitSecondaryWindowId: null,
    };
    setProject(practiceProj);
    setRightOpen(false);
    if (openPreviewImmediately) {
      setSpotlightStep(null);
      setPlotPreviewState({
        open: true,
        workbookId: wbId,
        selectedYColIds: ['tut_y1', 'tut_y2'],
        plotType: 'line_symbol',
      });
    }
  };

  const loadLinearFitPractice = () => {
    const wbId = 'wb_lin_fit';
    const shId = 'sh_lin_fit';
    const grId = 'gr_lin_fit';
    setProject({
      id: `proj_lin_${Date.now()}`,
      name: '入门练习 — 线性回归拟合',
      folders: [{ id: 'fld_lin', name: 'Linear_Fit_Practice', parentId: null, expanded: true }],
      activeFolderId: 'fld_lin',
      workbooks: [
        {
          id: wbId,
          name: 'Calibration',
          longName: '吸光度-浓度标准工作曲线',
          folderId: 'fld_lin',
          activeSheetId: shId,
          sheets: [
            {
              id: shId,
              name: 'Sheet1',
              columns: [
                {
                  id: 'lx',
                  shortName: 'A',
                  longName: 'Concentration, c',
                  units: 'mg/L',
                  comments: 'Standards',
                  parameters: [],
                  formula: '',
                  designation: 'X',
                  values: [0, 5, 10, 15, 20, 25, 30, 35, 40],
                  maskedRows: [],
                },
                {
                  id: 'ly',
                  shortName: 'B',
                  longName: 'Absorbance, A',
                  units: 'a.u.',
                  comments: 'Measured Absorbance',
                  parameters: [],
                  formula: '',
                  designation: 'Y',
                  values: [0.012, 0.145, 0.268, 0.402, 0.519, 0.655, 0.774, 0.908, 1.031],
                  maskedRows: [],
                },
              ],
            },
          ],
        },
      ],
      graphs: [
        {
          id: grId,
          name: 'Graph1',
          longName: '标准曲线线性拟合练习图',
          folderId: 'fld_lin',
          journalPreset: 'origin_classic',
          fontFamily: 'sans',
          baseFontSize: 13,
          widthPx: 720,
          heightPx: 520,
          dpi: 600,
          backgroundColor: '#ffffff',
          activeLayerId: 'ly_lin1',
          layers: [
            {
              id: 'ly_lin1',
              name: 'Layer 1',
              bounds: { left: 12, top: 8, width: 83, height: 79 },
              xAxis: {
                title: 'Concentration, c (mg/L)',
                scale: 'linear',
                autoRange: false,
                min: -2,
                max: 43,
                majorStep: 10,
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
              yAxis: {
                title: 'Absorbance, A (a.u.)',
                scale: 'linear',
                autoRange: false,
                min: 0,
                max: 1.15,
                majorStep: 0.2,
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
              curves: [
                {
                  id: 'cv_lin_raw',
                  name: 'Measured Standards',
                  workbookId: wbId,
                  sheetId: shId,
                  xColId: 'lx',
                  yColId: 'ly',
                  plotType: 'scatter',
                  visible: true,
                  color: '#111111',
                  lineStyle: 'solid',
                  lineWidth: 1.8,
                  connectMode: 'straight',
                  symbolShape: 'circle',
                  symbolHollow: false,
                  symbolSize: 5.5,
                  symbolSkip: 1,
                  fillArea: false,
                  fillOpacity: 0,
                  yOffset: 0,
                  errorBarCapWidth: 6,
                  errorBarLineWidth: 1.2,
                },
              ],
              legend: {
                visible: true,
                xPct: 5,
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
        },
      ],
      matrices: [],
      notes: [],
      openTabs: [
        { id: grId, kind: 'graph' },
        { id: wbId, kind: 'workbook' },
      ],
      activeWindowId: grId,
      splitSecondaryWindowId: null,
    });
  };

  const handleTourHelperAction = (action: TourHelperActionId) => {
    if (action === 'load_practice_basic') {
      loadPracticeSheet(false);
    } else if (action === 'load_practice_and_plot_preview') {
      loadPracticeSheet(true);
    } else if (action === 'open_file') {
      setSpotlightStep(null);
      void handleOpenFilePicker();
    } else if (action === 'save_omac') {
      setSpotlightStep(null);
      handleSaveOmacProject();
    }
  };

  const isBlankSheet =
    project.graphs.length === 0 &&
    project.workbooks.every((wb) =>
      wb.sheets.every((sh) =>
        sh.columns.every((c) => c.values.every((v) => v === null || v === ''))
      )
    );

  const handleChangeSpotlightStep = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(SPOTLIGHT_STEPS.length - 1, nextIdx));
    const stepDef = SPOTLIGHT_STEPS[clamped];
    setSpotlightStep(clamped);
    setStatusMessage(`新手引导 (${stepDef.num}/${SPOTLIGHT_STEPS.length})：${stepDef.zoneTitle.replace(/^\d+\.\s*/, '')}`);

    if (stepDef.targetId === 'left-sidebar') setLeftOpen(true);
    if (stepDef.autoPrepare === 'practice_sheet') {
      if (isBlankSheet || findWindowKind(project.activeWindowId) !== 'workbook') {
        loadPracticeSheet(false);
      }
      setRightOpen(false);
    } else if (stepDef.autoPrepare === 'practice_graph_style') {
      const built = SCIENTIFIC_TEMPLATES[0].build();
      setProject({ ...built, splitSecondaryWindowId: null });
      setForcedInspectorTab('style');
      setRightOpen(true);
    } else if (stepDef.autoPrepare === 'practice_linear_fit') {
      loadLinearFitPractice();
      setForcedInspectorTab('fit');
      setRightOpen(true);
    } else if (stepDef.autoPrepare === 'practice_double_y') {
      const built = SCIENTIFIC_TEMPLATES[1].build();
      setProject({ ...built, splitSecondaryWindowId: null });
      setRightOpen(false);
    }
  };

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
          workbook={w}
          selectedColumnId={selectedColumnId}
          onSelectColumn={setSelectedColumnId}
          onUpdateWorkbook={(updater) => updateWorkbook(w.id, updater)}
          onOpenPlotPreview={(wbId, yIds) =>
            setPlotPreviewState({ open: true, workbookId: wbId, selectedYColIds: yIds })
          }
          onOpenFilePicker={handleOpenFilePicker}
          onOpenTemplates={() => setShowTemplates(true)}
          onCloneEditableCopy={handleCloneOpjuEditableCopy}
        />
      );
    }
    const asset = project.assets?.find((x) => x.id === winId);
    if (asset) return <ProjectAssetView key={asset.id} asset={asset} onStatus={setStatusMessage} onUpdate={(next) => mutateProject((prev) => ({ ...prev, assets: prev.assets?.map((a) => a.id === next.id ? next : a) }))} />;
    const m = project.matrices.find((x) => x.id === winId);
    if (m) return <MatrixBookView matrix={m} />;
    const n = project.notes.find((x) => x.id === winId);
    if (n) return <NoteReportView note={n} />;
    return (
      <div className="empty-center-welcome">
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text-primary)' }}>
          OriginMac 科研工作台
        </div>
        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
          从左侧项目目录打开工作表/图表，或直接将 `.opju` 文件拖入窗口。
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <button className="tb-btn subtle-outline" onClick={handleOpenFilePicker}>
            导入 .opju / 数据文件
          </button>
          <button
            className="tb-btn subtle-outline"
            onClick={() => handleCreateNewWorkbook(project.activeFolderId || 'fld_root')}
          >
            新建空白数据表
          </button>
          <button className="tb-btn" onClick={() => setShowTemplates(true)}>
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
    'apple-workbench',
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
        accept=".opju,.opj,.csv,.tsv,.txt,.xlsx,.xls,.omac,.json,.png,.jpg,.jpeg,.svg,.tif,.tiff,.pdf,.eps,.webp,.gif,.bmp,.avif"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleIncomingFile(f);
          e.target.value = '';
        }}
      />

      {/* Scheme A: Single Clean 48px Apple Pro Top Bar */}
      <input ref={attachmentInputRef} type="file" hidden multiple onChange={async (event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        try { for (const file of files) await handleAddAttachment(file); }
        catch (error) { setStatusMessage(`添加附件失败：${String(error)}`); }
      }} />
      <MacTopToolbar
        onAddAttachment={handlePickAttachments}
        project={project}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        splitActive={splitActive}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        uiZoomPct={uiZoomPct}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onChangeUiZoom={setUiZoomPct}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onToggleSplit={() =>
          mutateProject((prev) => {
            if (prev.splitSecondaryWindowId) {
              return { ...prev, splitSecondaryWindowId: null };
            }
            const fallback =
              findWindowKind(prev.activeWindowId) === 'graph'
                ? prev.workbooks[0]?.id ?? null
                : prev.graphs[0]?.id ?? null;
            return { ...prev, splitSecondaryWindowId: fallback };
          }, false)
        }
        onNewEmptyProject={handleNewEmptyProject}
        onOpenFilePicker={handleOpenFilePicker}
        onSaveOmacProject={handleSaveOmacProject}
        onOpenTemplatesModal={() => setShowTemplates(true)}
        onStartSpotlightTour={(idx = 0) => handleChangeSpotlightStep(idx)}
        onShowDiagnostics={() => setShowDiagnostics(true)}
        natureGalleryOpen={showNatureGallery}
        onToggleNatureGallery={() => setShowNatureGallery((v) => !v)}
        onOpenPlotPreview={() => {
          setShowNatureGallery(false);
          setPlotPreviewState({
            open: true,
            workbookId: activeWorkbook?.id,
          });
        }}
        onNewWorkbook={() => {
          setShowNatureGallery(false);
          handleCreateNewWorkbook(project.activeFolderId || project.folders[0]?.id || 'fld_root');
        }}
      />

      {/* Scheme A: Clean 1px-Hairline 3-Pane Workbench */}
      <main
        className={workbenchClass}
        style={uiZoomPct !== 100 ? { zoom: uiZoomPct / 100 } : undefined}
      >
        {leftOpen ? (
          <ProjectExplorerSidebar
            project={project}
            onSelectWindow={openWindow}
            onSelectFolder={(fldId) =>
              mutateProject((p) => ({ ...p, activeFolderId: fldId }), false)
            }
            onToggleFolder={(fldId) =>
              mutateProject(
                (prev) => ({
                  ...prev,
                  folders: prev.folders.map((f) =>
                    f.id === fldId ? { ...f, expanded: !f.expanded } : f
                  ),
                }),
                false
              )
            }
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onOpenPlotPreview={() => setPlotPreviewState({ open: true })}
            onRenameWindow={handleRenameWindow}
            onDeleteFolder={handleDeleteFolder}
            onMoveItemToFolder={handleMoveItemToFolder}
            onDeleteWindow={handleDeleteWindow}
            onCreateNewWorkbook={handleCreateNewWorkbook}
          />
        ) : (
          <div />
        )}

        {/* Pure Crisp White Primary Stage */}
        <section className="center-stage">
          {showNatureGallery ? (
            <NatureStyleGalleryView
              hasActiveGraph={project.graphs.length > 0}
              activeGraphName={activeGraph?.name ?? project.graphs[0]?.name}
              options={natureOptions}
              onChangeOptions={setNatureOptions}
              onLoadSampleToWorkspace={handleLoadNatureSampleToWorkspace}
              onApplyPresetToActiveGraph={handleApplyNaturePresetToActiveGraph}
              onClose={() => setShowNatureGallery(false)}
            />
          ) : (
            <>
              {project.openTabs.length > 0 && (
                <div className="stage-tabbar">
                  {project.openTabs.map((t) => {
                    const isActive = project.activeWindowId === t.id;
                    const Icon =
                      t.kind === 'graph'
                        ? LineChart
                        : t.kind === 'workbook'
                        ? Table2
                        : t.kind === 'matrix'
                        ? Grid
                        : t.kind === 'asset' ? ImageIcon : FileText;
                    return (
                      <div
                        key={t.id}
                        className={`stage-tab ${isActive ? 'active' : ''}`}
                        onClick={() => openWindow(t.id, t.kind)}
                      >
                        <Icon size={13} color={isActive ? '#111827' : '#6B7280'} />
                        <span>{getWindowLabel(t.id)}</span>
                        <button
                          className="stage-tab-close"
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
              )}

              <div className={`workspace-panes ${splitActive ? 'split-active' : ''}`}>
                {splitActive && project.splitSecondaryWindowId && (
                  <div className="pane-surface">{renderWindowSurface(project.splitSecondaryWindowId)}</div>
                )}
                <div className="pane-surface">{renderWindowSurface(project.activeWindowId)}</div>
              </div>
            </>
          )}
        </section>

        {rightOpen ? (
          <RightInspectorPanel
            project={project}
            activeGraph={activeGraph}
            activeWorkbook={activeWorkbook}
            selection={selection}
            forcedTab={forcedInspectorTab}
            forcedFitModel={spotlightStep === 7 ? 'Linear' : null}
            onSelect={setSelection}
            onUpdateGraph={updateGraph}
            onUpdateWorkbook={updateWorkbook}
            onCreateAnalysisReport={handleCreateAnalysisReport}
          />
        ) : (
          <div />
        )}
      </main>

      {/* Quiet Minimal Status Bar */}
      <footer className="mac-statusbar">
        <span>{statusMessage}</span>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
          OriginMac v0.6.1 · ⌘Z 撤销 · ⌘± 缩放
        </span>
      </footer>

      {/* Fullscreen File Drag & Drop Overlay */}
      {isDraggingFile && (
        <div className="dropzone-overlay">
          <Upload size={38} color="#2563EB" />
          <div style={{ fontSize: 16, fontWeight: 600, color: '#1E3A8A' }}>
            松开即可导入 Origin .opju 工程或数据文件
          </div>
          <div style={{ fontSize: 12.5, color: '#2563EB' }}>
            支持 .opju (CPYU/FPC) / .csv / .xlsx / .omac
          </div>
        </div>
      )}

      {/* Interactive Plot Preview Modal */}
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

      {/* On-Demand Template Gallery Modal */}
      {showTemplates && (
        <TemplateGalleryModal
          onSelectTemplate={handleLoadTemplate}
          onClose={() => setShowTemplates(false)}
        />
      )}

      {/* Brand-New Scheme A 10-Step Spotlight Tour */}
      {spotlightStep !== null && (
        <SpotlightTour
          stepIndex={spotlightStep}
          onChangeStep={handleChangeSpotlightStep}
          onTriggerHelper={handleTourHelperAction}
          onClose={() => {
            setSpotlightStep(null);
            setForcedInspectorTab(null);
          }}
        />
      )}

      {/* OPJU Binary Diagnostics & Migration Report Modal */}
      {showDiagnostics && project.opjuDiagnostics && (
        <OpjuDiagnosticModal
          diagnostics={project.opjuDiagnostics}
          embeddedPngs={embeddedPngs}
          project={project}
          onSelectGraph={(gid) => {
            setShowDiagnostics(false);
            openWindow(gid, 'graph');
          }}
          onClose={() => setShowDiagnostics(false)}
        />
      )}
    </div>
  );
}

export default App;
