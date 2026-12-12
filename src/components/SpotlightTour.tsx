import React, { useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, MousePointerClick, Play, X } from 'lucide-react';

export type TourHelperActionId =
  | 'load_practice_basic'
  | 'load_practice_and_plot_preview'
  | 'open_file'
  | 'save_omac';

export interface SpotlightStepDef {
  num: number;
  targetId: string;
  fallbackTargetId?: string;
  zoneTitle: string;
  whatItDoes: string;
  instruction: string;
  inputHint?: string;
  helperLabel?: string;
  helperAction?: TourHelperActionId;
  autoPrepare?: 'practice_sheet' | 'practice_graph_style' | 'practice_linear_fit' | 'practice_double_y';
  preferredSide?: 'bottom' | 'right' | 'left' | 'top';
}

export const SPOTLIGHT_STEPS: SpotlightStepDef[] = [
  {
    num: 1,
    targetId: 'topbar',
    zoneTitle: '1. 顶部工具栏（主控制区）',
    whatItDoes: '按住顶部空白区可拖动窗口，双击可最大化；左侧有「文件」与撤销/重做 (⌘Z)，中央蓝色按钮是唯一主入口「绘图预览」。',
    instruction: '鼠标点左上角「文件」可新建空白工程或打开示例模版；右上角可缩放界面比例（80%–130%）和开关右侧检查器。',
    preferredSide: 'bottom',
  },
  {
    num: 2,
    targetId: 'left-sidebar',
    zoneTitle: '2. 左侧项目目录（多层级管理）',
    whatItDoes: '1 个工程 (.omac) 可包含多级文件夹、多个工作簿、多张图页与分析报告，把整套课题数据统一收纳。',
    instruction: '鼠标点目录右上角「+文件夹」建子目录，双击任意名称直接改名；拖拽数据表或图页进文件夹即可归类。',
    preferredSide: 'right',
  },
  {
    num: 3,
    targetId: 'workbook-grid',
    fallbackTargetId: 'workbook-area',
    zoneTitle: '3. 中央科研数据表（录入与检查）',
    whatItDoes: '含 Long Name / Units / Comments / F(x) / Sparklines 五层表头，默认 50 行且向下滑自动扩展，支持万行 60fps 流畅滚动。',
    instruction: '点击单元格 A1 输入 10、B1 输入 0.15，或直接 ⌘V 粘贴 Excel 多行多列（自动扩充行列）。核对数值右对齐后再作图。',
    inputHint: '缺失测点请保持空白 (--) ，切勿填 0',
    helperLabel: '一键填入本节练习数据',
    helperAction: 'load_practice_basic',
    autoPrepare: 'practice_sheet',
    preferredSide: 'right',
  },
  {
    num: 4,
    targetId: 'add-multi-cols-btn',
    fallbackTargetId: 'workbook-toolbar',
    zoneTitle: '4. 批量新增多列 & 序列填充',
    whatItDoes: '应对多组实验数据或对数坐标采样，支持一次自定义加 N 列，以及一键生成等差/对数 X 轴序列。',
    instruction: '点击高亮的「+ 新增多列...」输入想加的列数与 X/Y 角色；点旁边的「序列填充」可一键生成线性或 Log10 对数序列。',
    autoPrepare: 'practice_sheet',
    preferredSide: 'bottom',
  },
  {
    num: 5,
    targetId: 'open-plot-preview-btn',
    zoneTitle: '5. 绘图预览（先预览，满意再加入）',
    whatItDoes: '点击顶栏唯一的蓝色「绘图预览」按钮打开实时预览窗，不会误触生成一堆空白图表。',
    instruction: '点击高亮的蓝色「绘图预览」→ 在弹窗内自由切换折线/散点/柱状/堆叠并勾选多个 Y 列 → 满意后点「确认加入项目」。',
    helperLabel: '直接打开「绘图预览」体验',
    helperAction: 'load_practice_and_plot_preview',
    autoPrepare: 'practice_sheet',
    preferredSide: 'bottom',
  },
  {
    num: 6,
    targetId: 'graph-top-strip',
    fallbackTargetId: 'open-plot-preview-btn',
    zoneTitle: '6. 坐标轴与期刊样式精修',
    whatItDoes: '一键套用 Origin Classic / ACS / Nature / Science / Elsevier (Times) 规范，点击图上坐标轴即可在右侧精调。',
    instruction: '点击高亮处的「期刊规范」下拉框切换出版风格；或直接点击下方图中的 X/Y 轴在右侧切 Linear / Log10 对数坐标与刻度朝向。',
    inputHint: '轴标题支持上下标：直接输入 T_2 或 cm^-1',
    autoPrepare: 'practice_graph_style',
    preferredSide: 'bottom',
  },
  {
    num: 7,
    targetId: 'workbook-fx-row',
    fallbackTargetId: 'workbook-grid',
    zoneTitle: '7. 基础数据处理（F(x) 公式与屏蔽行）',
    whatItDoes: '绿色 F(x)= 行实时列运算；处理结果自动存为新列不覆盖原始数据，屏蔽行自动跳过拟合。',
    instruction: '在绿色「F(x)=」行任意空列输入 col(B)/max(col(B)) 后按回车；或点左侧行号再点「屏蔽行」标红跳过异常噪点。',
    inputHint: '输入示例：col(B)/max(col(B))',
    autoPrepare: 'practice_sheet',
    preferredSide: 'bottom',
  },
  {
    num: 8,
    targetId: 'right-inspector',
    zoneTitle: '8. 基础拟合与结果判断（线性 → 非线性）',
    whatItDoes: '右侧「拟合」页签支持线性回归、多指数衰减 (ExpDec1–3)、高斯/洛伦兹与多峰分峰积分 (Peak Analyzer)。',
    instruction: '在右侧模型选「Linear (线性回归)」→ 点击「运行拟合 & 叠加参数表」，观察图上红线、R²、收敛状态与参数标准误差。',
    inputHint: '拟合失败排查：检查异常噪点、非数字文本或选错模型',
    autoPrepare: 'practice_linear_fit',
    preferredSide: 'left',
  },
  {
    num: 9,
    targetId: 'graph-left-toolstrip',
    fallbackTargetId: 'graph-top-strip',
    zoneTitle: '9. 多曲线、双 Y 轴与局部放大插图',
    whatItDoes: '双 Y 轴按左右配色区分不同物理量；左侧竖条提供十字读数、框选缩放、参考虚线与画中画插图工具。',
    instruction: '点击左侧竖条第 2 个「十字准星」悬停曲线查看精确数据点来源；点最底部「+」可添加局部放大子图层 (L2)。',
    autoPrepare: 'practice_double_y',
    preferredSide: 'right',
  },
  {
    num: 10,
    targetId: 'graph-export-group',
    fallbackTargetId: 'open-opju-btn',
    zoneTitle: '10. 保存、复制图片、导出与 .opju 排查',
    whatItDoes: 'SVG 矢量适合 AI 拼图，600 DPI PNG 或「复制图片」可直接粘贴进 Word/PPT；⌘S 保存可继续编辑的 .omac 工程。',
    instruction: '点击高亮区的「复制图片 / 矢量 SVG / 600 DPI PNG」出图；导入 .opju 后点顶栏「诊断」核对数据列与原图快照。',
    inputHint: '排错速查：空图点自适应｜断段查空白/屏蔽｜Log10 避 0 负值｜乱码存 UTF-8',
    helperLabel: '导入本地 .opju 文件测试',
    helperAction: 'open_file',
    autoPrepare: 'practice_double_y',
    preferredSide: 'bottom',
  },
];

interface Props {
  stepIndex: number;
  onChangeStep: (nextIndex: number) => void;
  onTriggerHelper: (action: TourHelperActionId) => void;
  onClose: () => void;
}

interface BoxRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const SpotlightTour: React.FC<Props> = ({
  stepIndex,
  onChangeStep,
  onTriggerHelper,
  onClose,
}) => {
  const step = SPOTLIGHT_STEPS[stepIndex] ?? SPOTLIGHT_STEPS[0];
  const [rect, setRect] = useState<BoxRect | null>(null);

  const measureTarget = () => {
    const primary = document.querySelector(`[data-tour-id="${step.targetId}"]`);
    const fallback = step.fallbackTargetId
      ? document.querySelector(`[data-tour-id="${step.fallbackTargetId}"]`)
      : null;
    const el = (primary ?? fallback) as HTMLElement | null;
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    const pad = 6;
    setRect({
      top: Math.max(0, r.top - pad),
      left: Math.max(0, r.left - pad),
      width: Math.min(window.innerWidth - Math.max(0, r.left - pad), r.width + pad * 2),
      height: Math.min(window.innerHeight - Math.max(0, r.top - pad), r.height + pad * 2),
    });
  };

  useLayoutEffect(() => {
    measureTarget();
    const t1 = window.setTimeout(measureTarget, 80);
    const t2 = window.setTimeout(measureTarget, 240);
    window.addEventListener('resize', measureTarget);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', measureTarget);
    };
  }, [stepIndex, step.targetId, step.fallbackTargetId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const cardW = 356;
  const cardH = 350;

  let cardLeft = Math.round((vw - cardW) / 2);
  let cardTop = Math.round((vh - cardH) / 2);

  if (rect) {
    const side = step.preferredSide ?? 'bottom';
    if (side === 'right' && rect.left + rect.width + 18 + cardW < vw) {
      cardLeft = rect.left + rect.width + 16;
      cardTop = Math.min(vh - cardH - 16, Math.max(58, rect.top));
    } else if (side === 'left' && rect.left - 18 - cardW > 0) {
      cardLeft = rect.left - cardW - 16;
      cardTop = Math.min(vh - cardH - 20, Math.max(58, vh - cardH - 24));
    } else if (side === 'bottom' && rect.top + rect.height + 16 + cardH < vh) {
      cardLeft = Math.min(vw - cardW - 16, Math.max(16, rect.left));
      cardTop = rect.top + rect.height + 14;
    } else if (rect.top - 16 - cardH > 0) {
      cardLeft = Math.min(vw - cardW - 16, Math.max(16, rect.left));
      cardTop = rect.top - cardH - 14;
    } else {
      cardLeft = Math.min(vw - cardW - 16, Math.max(16, rect.left + 20));
      cardTop = Math.min(vh - cardH - 16, Math.max(60, rect.top + 20));
    }
  }

  return (
    <div className="spotlight-root" aria-live="polite">
      {rect ? (
        <>
          <div className="spotlight-shade" style={{ top: 0, left: 0, width: '100vw', height: rect.top }} />
          <div className="spotlight-shade" style={{ top: rect.top, left: 0, width: rect.left, height: rect.height }} />
          <div
            className="spotlight-shade"
            style={{
              top: rect.top,
              left: rect.left + rect.width,
              width: Math.max(0, vw - (rect.left + rect.width)),
              height: rect.height,
            }}
          />
          <div
            className="spotlight-shade"
            style={{
              top: rect.top + rect.height,
              left: 0,
              width: '100vw',
              height: Math.max(0, vh - (rect.top + rect.height)),
            }}
          />
          <div
            className="spotlight-focus-ring"
            style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
          />
        </>
      ) : (
        <div className="spotlight-shade" style={{ inset: 0 }} />
      )}

      <div className="spotlight-card" style={{ left: cardLeft, top: cardTop, width: cardW }}>
        <div className="spotlight-card-header">
          <select
            className="spotlight-step-select"
            value={stepIndex}
            onChange={(e) => onChangeStep(Number(e.target.value))}
          >
            {SPOTLIGHT_STEPS.map((s, idx) => (
              <option key={s.num} value={idx}>
                {s.num}/{SPOTLIGHT_STEPS.length} · {s.zoneTitle.replace(/^\d+\.\s*/, '')}
              </option>
            ))}
          </select>
          <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={onClose} title="退出引导 (Esc)">
            <X size={14} />
          </button>
        </div>

        <div className="spotlight-card-body">
          <div className="spotlight-zone-title">{step.zoneTitle}</div>
          <div className="spotlight-desc">{step.whatItDoes}</div>

          <div className="spotlight-action-box">
            <div className="spotlight-action-label">
              <MousePointerClick size={12} /> 操作指令（可直接点击高亮区实操）
            </div>
            <div className="spotlight-action-text">{step.instruction}</div>
          </div>

          {step.inputHint && <div className="spotlight-hint-pill">{step.inputHint}</div>}

          {step.helperAction && step.helperLabel && (
            <button
              className="tb-btn subtle-outline"
              style={{ marginTop: 9, width: '100%', justifyContent: 'center', height: 28 }}
              onClick={() => onTriggerHelper(step.helperAction!)}
            >
              <Play size={11} /> {step.helperLabel}
            </button>
          )}
        </div>

        <div className="spotlight-card-footer">
          <button
            className="tb-btn"
            style={{ height: 26, fontSize: 11.5 }}
            disabled={stepIndex <= 0}
            onClick={() => onChangeStep(stepIndex - 1)}
          >
            <ArrowLeft size={12} /> 上一步
          </button>

          <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
            {stepIndex + 1} / {SPOTLIGHT_STEPS.length}
          </span>

          {stepIndex < SPOTLIGHT_STEPS.length - 1 ? (
            <button
              className="tb-btn primary"
              style={{ height: 26, fontSize: 11.5 }}
              onClick={() => onChangeStep(stepIndex + 1)}
            >
              下一步 <ArrowRight size={12} />
            </button>
          ) : (
            <button
              className="tb-btn primary"
              style={{ height: 26, fontSize: 11.5 }}
              onClick={onClose}
            >
              <Check size={12} /> 完成引导
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
