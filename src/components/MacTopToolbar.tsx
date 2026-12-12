import React, { useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Binary,
  BookOpen,
  ChevronDown,
  Columns2,
  Compass,
  FilePlus2,
  FolderOpen,
  LineChart,
  Maximize2,
  Palette,
  PanelLeft,
  PanelRight,
  Plus,
  Redo2,
  Save,
  Table2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { OriginProject } from '../types/origin';

interface Props {
  project: OriginProject;
  leftOpen: boolean;
  rightOpen: boolean;
  splitActive: boolean;
  canUndo: boolean;
  canRedo: boolean;
  uiZoomPct: number;
  onUndo: () => void;
  onRedo: () => void;
  onChangeUiZoom: (nextPct: number) => void;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onToggleSplit: () => void;
  onNewEmptyProject: () => void;
  onOpenFilePicker: () => void;
  onAddAttachment: () => void;
  onSaveOmacProject: () => void;
  onOpenTemplatesModal: () => void;
  onStartSpotlightTour: (startStep?: number) => void;
  onShowDiagnostics: () => void;
  natureGalleryOpen?: boolean;
  onToggleNatureGallery: () => void;
  onOpenPlotPreview: () => void;
  onNewWorkbook: () => void;
}

export const MacTopToolbar: React.FC<Props> = ({
  project,
  leftOpen,
  rightOpen,
  splitActive,
  canUndo,
  canRedo,
  uiZoomPct,
  onUndo,
  onRedo,
  onChangeUiZoom,
  onToggleLeft,
  onToggleRight,
  onToggleSplit,
  onNewEmptyProject,
  onOpenFilePicker,
  onAddAttachment,
  onSaveOmacProject,
  onOpenTemplatesModal,
  onStartSpotlightTour,
  onShowDiagnostics,
  natureGalleryOpen,
  onToggleNatureGallery,
  onOpenPlotPreview,
  onNewWorkbook,
}) => {
  const [fileMenuOpen, setFileMenuOpen] = useState(false);

  const isTauriDesktop =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

  const isInteractiveTarget = (el: EventTarget | null): boolean => {
    if (!(el instanceof HTMLElement)) return false;
    return Boolean(el.closest('button, input, select, a, [role="menu"], .apple-dropdown'));
  };

  const handleToolbarMouseDown = (e: React.MouseEvent) => {
    if (!isTauriDesktop || e.button !== 0 || e.detail > 1) return;
    if (isInteractiveTarget(e.target)) return;
    getCurrentWindow().startDragging().catch(() => {});
  };

  const handleToolbarDoubleClick = (e: React.MouseEvent) => {
    if (!isTauriDesktop) return;
    if (isInteractiveTarget(e.target)) return;
    getCurrentWindow().toggleMaximize().catch(() => {});
  };

  const handleToggleWindowMaximize = () => {
    if (isTauriDesktop) {
      getCurrentWindow().toggleMaximize().catch(() => {});
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  };

  return (
    <header
      data-tour-id="topbar"
      className={`apple-topbar ${isTauriDesktop ? 'is-tauri-mac' : ''}`}
      data-tauri-drag-region
      onMouseDown={handleToolbarMouseDown}
      onDoubleClick={handleToolbarDoubleClick}
      onMouseLeave={() => setFileMenuOpen(false)}
    >
      {/* Left Cluster: Sidebar Toggle, File Menu, Undo/Redo, Quick + */}
      <div className="topbar-left" data-tauri-drag-region>
        <button
          className={`icon-btn ${leftOpen ? 'active' : ''}`}
          title="显示/隐藏左侧项目目录"
          onClick={onToggleLeft}
        >
          <PanelLeft size={16} />
        </button>

        <div className="menu-anchor">
          <button
            data-tour-id="file-menu-btn"
            className={`tb-btn ${fileMenuOpen ? 'active' : ''}`}
            onClick={() => setFileMenuOpen((v) => !v)}
          >
            <span>文件</span>
            <ChevronDown size={12} />
          </button>

          {fileMenuOpen && (
            <div className="apple-dropdown" role="menu">
              <button
                className="apple-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onNewEmptyProject();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <FilePlus2 size={13} /> 新建空白工程
                </span>
                <span className="shortcut-hint">⇧⌘N</span>
              </button>
              <button
                className="apple-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onOpenFilePicker();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <FolderOpen size={13} /> 打开工程 / 导入数据...
                </span>
                <span className="shortcut-hint">⌘O</span>
              </button>
              <button
                className="apple-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onNewWorkbook();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Table2 size={13} /> 新建空白数据表
                </span>
              </button>
              <button className="apple-dropdown-item" onClick={() => { setFileMenuOpen(false); onAddAttachment(); }}>添加图片 / 原文件附件...</button>
              <div className="apple-dropdown-divider" />
              <button
                className="apple-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onSaveOmacProject();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Save size={13} /> 保存工程 (.omac)
                </span>
                <span className="shortcut-hint">⌘S</span>
              </button>
              <div className="apple-dropdown-divider" />
              <button
                className="apple-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onOpenTemplatesModal();
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <BookOpen size={13} /> 科研示例模版库...
                </span>
              </button>
              <button
                className="apple-dropdown-item"
                onClick={() => {
                  setFileMenuOpen(false);
                  onStartSpotlightTour(0);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <Compass size={13} /> 聚光灯新手引导 (10步)
                </span>
              </button>
            </div>
          )}
        </div>

        <div className="topbar-sep" />

        <button
          className="icon-btn"
          disabled={!canUndo}
          onClick={onUndo}
          title="撤销 (⌘Z)"
        >
          <Undo2 size={15} />
        </button>
        <button
          className="icon-btn"
          disabled={!canRedo}
          onClick={onRedo}
          title="重做 (⇧⌘Z)"
        >
          <Redo2 size={15} />
        </button>
        <button
          className="icon-btn"
          onClick={onNewWorkbook}
          title="新建空白数据表 (Workbook)"
        >
          <Plus size={16} />
        </button>

        <div className="topbar-project-title" data-tauri-drag-region title="按住拖动窗口 · 双击缩放">
          <span className="name" data-tauri-drag-region>
            {project.name}
          </span>
          {project.opjuDiagnostics && (
            <span className="format-chip">
              {project.opjuDiagnostics.magicHeader.split(/\s+/)[0]}
            </span>
          )}
        </div>
      </div>

      {/* Center Cluster: Quiet Monochrome Utility Icons + SOLE Royal Blue Primary CTA (Concept A!) */}
      <div className="topbar-center" data-tauri-drag-region>
        <button
          id="open-opju-btn"
          data-tour-id="open-opju-btn"
          className="tb-btn"
          onClick={onOpenFilePicker}
          title="导入 Origin .opju 工程、CSV 或 Excel 文件 (⌘O)"
        >
          <FolderOpen size={15} /> 导入数据
        </button>

        <button
          className="icon-btn"
          onClick={onSaveOmacProject}
          title="保存 .omac 工程 (⌘S)"
        >
          <Save size={15} />
        </button>

        <button
          className={`icon-btn ${splitActive ? 'active' : ''}`}
          title="切换表图并排分屏联动"
          onClick={onToggleSplit}
        >
          <Columns2 size={15} />
        </button>

        {project.opjuDiagnostics && (
          <button
            id="opju-diag-btn"
            data-tour-id="opju-diag-btn"
            className="tb-btn"
            onClick={onShowDiagnostics}
            title="查看 .opju 二进制解析诊断与原图对照"
          >
            <Binary size={15} /> 诊断
          </button>
        )}

        <button
          id="open-nature-gallery-btn"
          className={`tb-btn ${natureGalleryOpen ? 'active' : ''}`}
          onClick={onToggleNatureGallery}
          title="预览与对比 Nature 系列常用科研图样式样例"
        >
          <Palette size={14} /> Nature 样式
        </button>

        <div className="topbar-sep" />

        {/* THE ONLY ROYAL BLUE PRIMARY ACTION BUTTON ON THE ENTIRE SCREEN */}
        <button
          id="open-plot-preview-btn"
          data-tour-id="open-plot-preview-btn"
          className="tb-btn primary"
          onClick={onOpenPlotPreview}
          title="打开实时绘图预览：自由切换图型与数据列，确认后再加入项目"
        >
          <LineChart size={14} /> 绘图预览
        </button>
      </div>

      {/* Right Cluster: Quiet Zoom, Spotlight Tour, Inspector, Maximize */}
      <div className="topbar-right" data-tauri-drag-region>
        <div className="zoom-pill" title="界面缩放 (⌘- / ⌘+ / 点击重置 100%)">
          <button onClick={() => onChangeUiZoom(Math.max(80, uiZoomPct - 10))} title="缩小">
            <ZoomOut size={12} />
          </button>
          <button onClick={() => onChangeUiZoom(100)} title="还原 100%">
            {uiZoomPct}%
          </button>
          <button onClick={() => onChangeUiZoom(Math.min(130, uiZoomPct + 10))} title="放大">
            <ZoomIn size={12} />
          </button>
        </div>

        <button
          id="open-tutorial-btn"
          data-tour-id="open-tutorial-btn"
          className="icon-btn"
          title="启动聚光灯新手引导（高亮目标区域，手把手教点哪里、填什么）"
          onClick={() => onStartSpotlightTour(0)}
        >
          <Compass size={16} />
        </button>

        <button
          className={`icon-btn ${rightOpen ? 'active' : ''}`}
          title="显示/隐藏右侧属性与拟合检查器"
          onClick={onToggleRight}
        >
          <PanelRight size={16} />
        </button>

        <button
          className="icon-btn"
          title="最大化 / 还原窗口"
          onClick={handleToggleWindowMaximize}
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </header>
  );
};
