import React, { useMemo, useState } from 'react';
import { ArrowLeft, Check, Maximize2, Plus, Sparkles, X } from 'lucide-react';
import type { ColorPaletteId, GraphPage, InspectorSelection } from '../types/origin';
import {
  CURATED_PUBLICATION_PALETTES,
  DEFAULT_NATURE_STYLE_OPTIONS,
  NATURE_PALETTE_VARIANTS,
  buildNatureExampleBundles,
  type NatureChartPresetId,
  type NatureSampleBundle,
  type NatureStyleOptions,
} from '../core/natureStylePresets';
import { ScientificGraphCanvas } from './ScientificGraphCanvas';

interface Props {
  hasActiveGraph: boolean;
  activeGraphName?: string;
  options: NatureStyleOptions;
  onChangeOptions: (next: NatureStyleOptions) => void;
  onLoadSampleToWorkspace: (bundle: NatureSampleBundle) => void;
  onApplyPresetToActiveGraph: (
    presetId: NatureChartPresetId,
    options: NatureStyleOptions,
    preserveColors: boolean
  ) => void;
  onClose: () => void;
}

const NOOP_SELECT = (_sel: InspectorSelection) => {};
const NOOP_UPDATE = (_updater: (prev: GraphPage) => GraphPage) => {};

export const NatureStyleGalleryView: React.FC<Props> = ({
  hasActiveGraph,
  activeGraphName,
  options,
  onChangeOptions,
  onLoadSampleToWorkspace,
  onApplyPresetToActiveGraph,
  onClose,
}) => {
  const [preserveColors, setPreserveColors] = useState(false);
  const [zoomedPresetId, setZoomedPresetId] = useState<NatureChartPresetId | null>(null);
  const [appliedPresetId, setAppliedPresetId] = useState<NatureChartPresetId | null>(null);

  const bundles = useMemo(() => buildNatureExampleBundles(options), [options]);
  const zoomedBundle = useMemo(
    () => bundles.find((b) => b.preset.id === zoomedPresetId) ?? null,
    [bundles, zoomedPresetId]
  );

  const activePalette = NATURE_PALETTE_VARIANTS[options.palette];

  const handleApply = (presetId: NatureChartPresetId) => {
    onApplyPresetToActiveGraph(presetId, options, preserveColors);
    setAppliedPresetId(presetId);
    window.setTimeout(() => {
      setAppliedPresetId((cur) => (cur === presetId ? null : cur));
    }, 1800);
  };

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        background: '#F8FAFC',
        overflow: 'hidden',
      }}
    >
      {/* Top Header & Live Parameter Switch Bar */}
      <div
        style={{
          background: '#FFFFFF',
          borderBottom: '1px solid #E5E7EB',
          padding: '14px 22px 12px',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
            marginBottom: 12,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
              <h2
                style={{
                  margin: 0,
                  fontSize: 16,
                  fontWeight: 700,
                  color: '#111827',
                  letterSpacing: '-0.01em',
                }}
              >
                Nature 系列常用科研图样例对比
              </h2>
              <span style={{ fontSize: 12, color: '#6B7280' }}>
                全部由当前矢量引擎实时渲染 · 640×460 单栏比例 · 600 DPI 导出规范
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <button
              className="tb-btn subtle-outline"
              style={{ height: 30, fontSize: 12 }}
              onClick={() => onChangeOptions(DEFAULT_NATURE_STYLE_OPTIONS)}
            >
              还原推荐默认
            </button>
            <button
              className="tb-btn subtle-outline"
              style={{ height: 30, fontSize: 12 }}
              onClick={onClose}
            >
              <ArrowLeft size={13} /> 返回工作区
            </button>
          </div>
        </div>

        {/* Interactive Style Controls Row */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 14,
            fontSize: 11.5,
            color: '#4B5563',
          }}
        >
          {/* Frame Style */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>坐标轴</span>
            <div
              style={{
                display: 'inline-flex',
                background: '#F3F4F6',
                padding: 2,
                borderRadius: 6,
                border: '1px solid #E5E7EB',
              }}
            >
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, frameStyle: 'l_open' })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: options.frameStyle === 'l_open' ? 600 : 500,
                  background: options.frameStyle === 'l_open' ? '#FFFFFF' : 'transparent',
                  color: options.frameStyle === 'l_open' ? '#111827' : '#6B7280',
                  boxShadow: options.frameStyle === 'l_open' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                L 型开放轴
              </button>
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, frameStyle: 'closed_box' })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: options.frameStyle === 'closed_box' ? 600 : 500,
                  background: options.frameStyle === 'closed_box' ? '#FFFFFF' : 'transparent',
                  color: options.frameStyle === 'closed_box' ? '#111827' : '#6B7280',
                  boxShadow:
                    options.frameStyle === 'closed_box' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                四边细框
              </button>
            </div>
          </div>

          {/* Bar Outline */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>柱体描边</span>
            <div
              style={{
                display: 'inline-flex',
                background: '#F3F4F6',
                padding: 2,
                borderRadius: 6,
                border: '1px solid #E5E7EB',
              }}
            >
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, barOutline: 'thin' })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: options.barOutline === 'thin' ? 600 : 500,
                  background: options.barOutline === 'thin' ? '#FFFFFF' : 'transparent',
                  color: options.barOutline === 'thin' ? '#111827' : '#6B7280',
                  boxShadow: options.barOutline === 'thin' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                0.85px 细黑边
              </button>
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, barOutline: 'none' })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: options.barOutline === 'none' ? 600 : 500,
                  background: options.barOutline === 'none' ? '#FFFFFF' : 'transparent',
                  color: options.barOutline === 'none' ? '#111827' : '#6B7280',
                  boxShadow: options.barOutline === 'none' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                无描边纯色
              </button>
            </div>
          </div>

          {/* Symbol Fill */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>符号填充</span>
            <div
              style={{
                display: 'inline-flex',
                background: '#F3F4F6',
                padding: 2,
                borderRadius: 6,
                border: '1px solid #E5E7EB',
              }}
            >
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, symbolFill: 'solid' })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: options.symbolFill === 'solid' ? 600 : 500,
                  background: options.symbolFill === 'solid' ? '#FFFFFF' : 'transparent',
                  color: options.symbolFill === 'solid' ? '#111827' : '#6B7280',
                  boxShadow: options.symbolFill === 'solid' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                实心
              </button>
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, symbolFill: 'hollow' })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: options.symbolFill === 'hollow' ? 600 : 500,
                  background: options.symbolFill === 'hollow' ? '#FFFFFF' : 'transparent',
                  color: options.symbolFill === 'hollow' ? '#111827' : '#6B7280',
                  boxShadow: options.symbolFill === 'hollow' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                白底空心
              </button>
            </div>
          </div>

          {/* Legend Frame */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>图例</span>
            <div
              style={{
                display: 'inline-flex',
                background: '#F3F4F6',
                padding: 2,
                borderRadius: 6,
                border: '1px solid #E5E7EB',
              }}
            >
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, legendFramed: false })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: !options.legendFramed ? 600 : 500,
                  background: !options.legendFramed ? '#FFFFFF' : 'transparent',
                  color: !options.legendFramed ? '#111827' : '#6B7280',
                  boxShadow: !options.legendFramed ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                无框透明
              </button>
              <button
                type="button"
                onClick={() => onChangeOptions({ ...options, legendFramed: true })}
                style={{
                  border: 'none',
                  borderRadius: 4,
                  padding: '4px 9px',
                  fontSize: 11.5,
                  fontWeight: options.legendFramed ? 600 : 500,
                  background: options.legendFramed ? '#FFFFFF' : 'transparent',
                  color: options.legendFramed ? '#111827' : '#6B7280',
                  boxShadow: options.legendFramed ? '0 1px 2px rgba(0,0,0,0.06)' : 'none',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                细框白底
              </button>
            </div>
          </div>

          {/* Palette Selector (12 Curated Publication Palettes) */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>配色</span>
            <select
              className="insp-select"
              style={{ width: 196, height: 27, fontSize: 11.5 }}
              value={options.palette}
              onChange={(e) =>
                onChangeOptions({ ...options, palette: e.target.value as ColorPaletteId })
              }
            >
              {CURATED_PUBLICATION_PALETTES.map((pid) => (
                <option key={pid} value={pid}>
                  {NATURE_PALETTE_VARIANTS[pid].label}
                </option>
              ))}
            </select>
            {/* Active Palette Color Swatch Strip */}
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 2 }}>
              {activePalette.colors.slice(0, 6).map((hex) => (
                <span
                  key={hex}
                  title={hex}
                  style={{
                    width: 12,
                    height: 12,
                    borderRadius: 2,
                    background: hex,
                    border: '1px solid rgba(15,23,42,0.12)',
                    display: 'inline-block',
                  }}
                />
              ))}
            </div>
          </div>

          {hasActiveGraph && (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                marginLeft: 'auto',
                cursor: 'pointer',
                color: '#374151',
                fontWeight: 500,
                whiteSpace: 'nowrap',
              }}
            >
              <input
                type="checkbox"
                checked={preserveColors}
                onChange={(e) => setPreserveColors(e.target.checked)}
              />
              套用到当前图时保留原色
            </label>
          )}
        </div>
      </div>

      {/* Scrollable 2-Column Publication Chart Grid */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '20px 24px 36px',
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))',
            gap: 20,
            maxWidth: 1320,
            margin: '0 auto',
          }}
        >
          {bundles.map((bundle) => {
            const isApplied = appliedPresetId === bundle.preset.id;
            return (
              <article
                key={bundle.preset.id}
                style={{
                  background: '#FFFFFF',
                  border: '1px solid #E5E7EB',
                  borderRadius: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  overflow: 'hidden',
                }}
              >
                {/* Card Header */}
                <div
                  style={{
                    padding: '13px 16px 10px',
                    borderBottom: '1px solid #F1F5F9',
                    display: 'flex',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12,
                          fontWeight: 600,
                          color: '#6B7280',
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {bundle.preset.indexLabel}.
                      </span>
                      <h3
                        style={{
                          margin: 0,
                          fontSize: 14,
                          fontWeight: 700,
                          color: '#111827',
                        }}
                      >
                        {bundle.preset.title}
                      </h3>
                      <span style={{ fontSize: 11.5, color: '#6B7280' }}>
                        {bundle.preset.englishTitle}
                      </span>
                    </div>
                    <div
                      style={{
                        marginTop: 4,
                        fontSize: 11.5,
                        color: '#6B7280',
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      {bundle.preset.useCase} · {bundle.preset.specSummary}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="icon-btn"
                    title="1:1 放大细看字号与刻度"
                    onClick={() => setZoomedPresetId(bundle.preset.id)}
                  >
                    <Maximize2 size={14} />
                  </button>
                </div>

                {/* Live Rendered SVG Publication Graph */}
                <div
                  onClick={() => setZoomedPresetId(bundle.preset.id)}
                  title="点击 1:1 放大查看细节"
                  style={{
                    background: '#FFFFFF',
                    padding: '6px 10px 4px',
                    cursor: 'zoom-in',
                    display: 'flex',
                    justifyContent: 'center',
                  }}
                >
                  <ScientificGraphCanvas
                    graph={bundle.graph}
                    workbooks={[bundle.workbook]}
                    matrices={[]}
                    selection={{ kind: 'page' }}
                    onSelect={NOOP_SELECT}
                    onUpdateGraph={NOOP_UPDATE}
                    compactPreview
                  />
                </div>

                {/* Card Footer Actions */}
                <div
                  style={{
                    padding: '10px 16px',
                    borderTop: '1px solid #F1F5F9',
                    background: '#FAFAFB',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <button
                    type="button"
                    className="tb-btn subtle-outline"
                    style={{ height: 28, fontSize: 11.5 }}
                    onClick={() => setZoomedPresetId(bundle.preset.id)}
                  >
                    <Maximize2 size={12} /> 1:1 放大查看
                  </button>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="tb-btn subtle-outline"
                      style={{ height: 28, fontSize: 11.5 }}
                      onClick={() => onLoadSampleToWorkspace(bundle)}
                    >
                      <Plus size={12} /> 载入样例到画布
                    </button>
                    {hasActiveGraph && (
                      <button
                        type="button"
                        className="tb-btn primary"
                        style={{ height: 28, fontSize: 11.5, padding: '0 11px' }}
                        onClick={() => handleApply(bundle.preset.id)}
                      >
                        {isApplied ? (
                          <>
                            <Check size={12} /> 已套用
                          </>
                        ) : (
                          <>
                            <Sparkles size={12} /> 套用到 {activeGraphName || '当前图'}
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* 1:1 Full-Size Lightbox Inspector */}
      {zoomedBundle && (
        <div className="mac-modal-backdrop" onClick={() => setZoomedPresetId(null)}>
          <div
            className="mac-modal-card"
            style={{ width: 'min(760px, 94vw)', maxHeight: '92vh' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mac-modal-header">
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                <span>
                  {zoomedBundle.preset.indexLabel}. {zoomedBundle.preset.title}
                </span>
                <span style={{ fontSize: 11.5, fontWeight: 400, color: '#6B7280' }}>
                  100% 原始排版比例 (640×460)
                </span>
              </div>
              <button
                className="tb-btn"
                style={{ height: 24, padding: '0 6px' }}
                onClick={() => setZoomedPresetId(null)}
              >
                <X size={15} />
              </button>
            </div>
            <div
              className="mac-modal-body"
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 12,
                background: '#F8FAFC',
              }}
            >
              <div
                style={{
                  background: '#FFFFFF',
                  border: '1px solid #E5E7EB',
                  borderRadius: 6,
                  padding: 8,
                  width: 660,
                  maxWidth: '100%',
                }}
              >
                <ScientificGraphCanvas
                  graph={zoomedBundle.graph}
                  workbooks={[zoomedBundle.workbook]}
                  matrices={[]}
                  selection={{ kind: 'page' }}
                  onSelect={NOOP_SELECT}
                  onUpdateGraph={NOOP_UPDATE}
                  compactPreview
                />
              </div>
              <div
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 11.5,
                  color: '#4B5563',
                }}
              >
                <span>{zoomedBundle.preset.specSummary}</span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="tb-btn subtle-outline"
                    style={{ height: 28, fontSize: 11.5 }}
                    onClick={() => {
                      const target = zoomedBundle;
                      setZoomedPresetId(null);
                      onLoadSampleToWorkspace(target);
                    }}
                  >
                    <Plus size={12} /> 载入样例到画布编辑
                  </button>
                  {hasActiveGraph && (
                    <button
                      type="button"
                      className="tb-btn primary"
                      style={{ height: 28, fontSize: 11.5 }}
                      onClick={() => {
                        handleApply(zoomedBundle.preset.id);
                        setZoomedPresetId(null);
                      }}
                    >
                      <Sparkles size={12} /> 套用到当前图
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
