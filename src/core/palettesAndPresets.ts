import type { ColorPaletteId, GraphPage, JournalPresetId } from '../types/origin';

export const COLOR_PALETTES: Record<ColorPaletteId, { label: string; colors: string[] }> = {
  nature_npg: {
    label: 'Nature NPG (经典珊瑚青靛)',
    colors: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#DC0000'],
  },
  nature_materials: {
    label: 'Nature Materials (沉稳科研质感)',
    colors: ['#1F2937', '#C84B31', '#2B5B84', '#2A8C7A', '#7C639F', '#B67B3A', '#4B7B9D', '#8C3B4A'],
  },
  nature_energy: {
    label: 'Nature Energy (青绿暖橙高对比)',
    colors: ['#0F766E', '#EA580C', '#1D4ED8', '#7E22CE', '#059669', '#CA8A04', '#BE123C', '#334155'],
  },
  nature_morandi: {
    label: 'Nature Morandi (低饱和柔雾系)',
    colors: ['#5B7B94', '#C97B63', '#6D9886', '#8E7DBE', '#D4A373', '#7A8B99', '#B56576', '#4A6670'],
  },
  nature_nordic: {
    label: 'Nature Physics (极简冷灰蓝)',
    colors: ['#1E3A5F', '#4A7C9B', '#D95F43', '#3D9970', '#8A6D9B', '#C9973E', '#52606D', '#A4384E'],
  },
  lancet_pub: {
    label: 'The Lancet (柳叶刀经典)',
    colors: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F', '#FDAF91', '#AD002A', '#6C757D'],
  },
  nejm_pub: {
    label: 'NEJM (医学顶刊对比)',
    colors: ['#BC3C29', '#0072B5', '#E18727', '#20854E', '#7876B1', '#6F99AD', '#C99700', '#EE4C97'],
  },
  cell_press: {
    label: 'Cell Press (明快实验区分)',
    colors: ['#D62728', '#1F77B4', '#2CA02C', '#9467BD', '#FF7F0E', '#17BECF', '#8C564B', '#E377C2'],
  },
  science_aaas: {
    label: 'Science (AAAS)',
    colors: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280', '#BB0021', '#5F559B', '#A20056'],
  },
  acs_pub: {
    label: 'ACS (JACS / Macromolecules)',
    colors: ['#0C4A6E', '#D9480F', '#2B8A3E', '#5F3DC4', '#C92A2A', '#087F5B', '#E67700', '#364FC7'],
  },
  okabe_ito: {
    label: 'Okabe-Ito (色盲友好出版色)',
    colors: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#000000', '#8C564B'],
  },
  origin_classic: {
    label: 'Origin Classic (经典黑红蓝)',
    colors: ['#111111', '#E6192E', '#1A56DB', '#0E9F6E', '#9333EA', '#D97706', '#0891B2', '#BE185D'],
  },
  viridis: {
    label: 'Viridis (连续渐变谱系)',
    colors: ['#440154', '#46327E', '#365C8D', '#277F8E', '#1FA187', '#4AC16D', '#A0DA39', '#FDE725'],
  },
  spectral_warm: {
    label: 'Thermal / Polymer Gradient',
    colors: ['#1D3557', '#457B9D', '#2A9D8F', '#E9C46A', '#F4A261', '#E76F51', '#B5179E', '#7209B7'],
  },
};

export interface JournalPresetSpec {
  id: JournalPresetId;
  label: string;
  subtitle: string;
  fontFamily: 'sans' | 'serif';
  baseFontSize: number;
  widthPx: number;
  heightPx: number;
  frameLineWidth: number;
  curveLineWidth: number;
  tickDir: 'in' | 'out';
  showOppositeLine: boolean;
  palette: ColorPaletteId;
}

export const JOURNAL_PRESETS: Record<JournalPresetId, JournalPresetSpec> = {
  origin_classic: {
    id: 'origin_classic',
    label: 'Origin Classic',
    subtitle: '四边内向刻度 · Arial 13pt · 标准科研框图',
    fontFamily: 'sans',
    baseFontSize: 13,
    widthPx: 720,
    heightPx: 540,
    frameLineWidth: 1.5,
    curveLineWidth: 2.0,
    tickDir: 'in',
    showOppositeLine: true,
    palette: 'origin_classic',
  },
  nature: {
    id: 'nature',
    label: 'Nature / Nat. Commun.',
    subtitle: '简洁 L 型开放轴或细框 · 无衬线紧凑排版 · NPG 配色',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 680,
    heightPx: 500,
    frameLineWidth: 1.2,
    curveLineWidth: 1.8,
    tickDir: 'out',
    showOppositeLine: false,
    palette: 'nature_npg',
  },
  acs: {
    id: 'acs',
    label: 'ACS (Macromolecules / JACS)',
    subtitle: '高分子/化学顶刊规范 · 四边闭合内刻度框 · ACS 配色',
    fontFamily: 'sans',
    baseFontSize: 13,
    widthPx: 700,
    heightPx: 525,
    frameLineWidth: 1.5,
    curveLineWidth: 2.1,
    tickDir: 'in',
    showOppositeLine: true,
    palette: 'acs_pub',
  },
  science: {
    id: 'science',
    label: 'Science / Sci. Adv.',
    subtitle: '高对比线条 · 四边内向细刻度 · AAAS 配色',
    fontFamily: 'sans',
    baseFontSize: 12.5,
    widthPx: 690,
    heightPx: 515,
    frameLineWidth: 1.35,
    curveLineWidth: 1.9,
    tickDir: 'in',
    showOppositeLine: true,
    palette: 'science_aaas',
  },
  elsevier_serif: {
    id: 'elsevier_serif',
    label: 'Elsevier / Polymer (Times)',
    subtitle: 'Times / STIX 学术衬线体 · 四边内刻度 · 毕业论文与经典期刊',
    fontFamily: 'serif',
    baseFontSize: 14,
    widthPx: 720,
    heightPx: 540,
    frameLineWidth: 1.5,
    curveLineWidth: 2.0,
    tickDir: 'in',
    showOppositeLine: true,
    palette: 'origin_classic',
  },
};

export function applyJournalPresetToGraph(graph: GraphPage, presetId: JournalPresetId): GraphPage {
  const spec = JOURNAL_PRESETS[presetId];
  const paletteColors = COLOR_PALETTES[spec.palette].colors;
  const isNature = presetId === 'nature';

  return {
    ...graph,
    journalPreset: presetId,
    fontFamily: spec.fontFamily,
    baseFontSize: spec.baseFontSize,
    widthPx: spec.widthPx,
    heightPx: spec.heightPx,
    layers: graph.layers.map((layer) => ({
      ...layer,
      xAxis: {
        ...layer.xAxis,
        color: '#111111',
        lineWidth: spec.frameLineWidth,
        tickDir: spec.tickDir,
        showOppositeLine: layer.isInset ? true : spec.showOppositeLine,
        oppositeTickDir: spec.showOppositeLine ? 'in' : 'none',
      },
      yAxis: {
        ...layer.yAxis,
        color: layer.y2Axis && isNature ? paletteColors[0] : '#111111',
        lineWidth: spec.frameLineWidth,
        tickDir: spec.tickDir,
        showOppositeLine: layer.y2Axis ? true : layer.isInset ? true : spec.showOppositeLine,
        oppositeTickDir: !layer.y2Axis && spec.showOppositeLine ? 'in' : 'none',
      },
      y2Axis: layer.y2Axis
        ? {
            ...layer.y2Axis,
            color: isNature ? paletteColors[3] : '#111111',
            lineWidth: spec.frameLineWidth,
            tickDir: spec.tickDir,
            showOppositeLine: false,
            oppositeTickDir: 'none',
          }
        : undefined,
      curves: layer.curves.map((curve, idx) => {
        const isColumn = curve.plotType === 'column';
        const hasSymbol =
          curve.plotType === 'scatter' ||
          curve.plotType === 'line_symbol' ||
          curve.symbolShape !== 'none';
        const targetSymbolSize = hasSymbol
          ? isNature
            ? 3.6
            : Math.min(Math.max(curve.symbolSize || 4.5, 3.8), 5.2)
          : curve.symbolSize;
        const targetLineWidth = isColumn
          ? isNature
            ? 0.85
            : Math.min(spec.frameLineWidth, 1.2)
          : isNature
          ? curve.isFittedCurve
            ? 1.85
            : 1.65
          : spec.curveLineWidth;

        return {
          ...curve,
          lineWidth: targetLineWidth,
          symbolSize: targetSymbolSize,
          errorBarLineWidth: isNature ? 1.05 : 1.25,
          errorBarCapWidth: isNature ? 5 : 6,
          color: curve.isFittedCurve
            ? isNature
              ? paletteColors[0]
              : '#E6192E'
            : layer.y2Axis && isNature
            ? curve.useRightY
              ? paletteColors[3]
              : paletteColors[0]
            : paletteColors[idx % paletteColors.length],
        };
      }),
      legend: {
        ...layer.legend,
        framed: isNature ? false : layer.legend.framed,
        shadow: false,
        backgroundColor: isNature ? 'transparent' : layer.legend.backgroundColor || 'rgba(255,255,255,0.92)',
        fontSize: isNature ? 10.5 : Math.max(10.5, spec.baseFontSize - 1.5),
      },
    })),
  };
}

/**
 * Applies a color palette cleanly across all curves of a GraphPage without modifying layout,
 * plot types, or axis bounds. For Double-Y layers whose left/right axes are color-coded,
 * updates left/right Y axis colors harmoniously as well.
 */
export function applyPaletteToGraph(graph: GraphPage, paletteId: ColorPaletteId): GraphPage {
  const paletteColors = COLOR_PALETTES[paletteId]?.colors ?? COLOR_PALETTES.nature_npg.colors;
  return {
    ...graph,
    layers: graph.layers.map((layer) => {
      const hasRightY = Boolean(layer.y2Axis);
      const leftAccent = paletteColors[0];
      const rightAccent = paletteColors[3] ?? paletteColors[1] ?? '#3C5488';
      const yAxisColorMatched = hasRightY && layer.yAxis.color !== '#111111' && layer.yAxis.color !== '#000000';
      const y2AxisColorMatched =
        Boolean(layer.y2Axis) && layer.y2Axis!.color !== '#111111' && layer.y2Axis!.color !== '#000000';

      return {
        ...layer,
        yAxis: yAxisColorMatched ? { ...layer.yAxis, color: leftAccent } : layer.yAxis,
        y2Axis: layer.y2Axis
          ? y2AxisColorMatched
            ? { ...layer.y2Axis, color: rightAccent }
            : layer.y2Axis
          : undefined,
        curves: layer.curves.map((curve, idx) => ({
          ...curve,
          color:
            hasRightY && (yAxisColorMatched || y2AxisColorMatched)
              ? curve.useRightY
                ? rightAccent
                : leftAccent
              : curve.isFittedCurve
              ? paletteColors[0]
              : paletteColors[idx % paletteColors.length],
        })),
      };
    }),
  };
}

export interface RichTextSpan {
  text: string;
  mode: 'normal' | 'sub' | 'sup' | 'italic' | 'bold';
}

const GREEK_MAP: Record<string, string> = {
  a: 'α',
  b: 'β',
  g: 'γ',
  d: 'δ',
  D: 'Δ',
  e: 'ε',
  q: 'θ',
  l: 'λ',
  m: 'μ',
  p: 'π',
  r: 'ρ',
  s: 'σ',
  t: 'τ',
  w: 'ω',
  W: 'Ω',
  c: 'χ',
};

/**
 * Parses both OriginLab escape codes (\+(sup), \-(sub), \g(greek), \i(italic), \b(bold), \l(1) legend tokens)
 * and intuitive scientific notation (T_2, cm^{-1}, 10^3) into structured SVG spans.
 */
export function parseOriginRichText(raw: string): RichTextSpan[] {
  if (!raw) return [];
  // Strip Origin legend curve placeholders like \l(1) or %(1)
  const cleaned = raw
    .replace(/\\l\(\d+\)\s*/g, '')
    .replace(/%\(\d+\)/g, '')
    .replace(/\\p\(\d+\)/g, '');

  const spans: RichTextSpan[] = [];
  let i = 0;
  let buffer = '';

  const flush = () => {
    if (buffer) {
      spans.push({ text: buffer, mode: 'normal' });
      buffer = '';
    }
  };

  while (i < cleaned.length) {
    // Origin escape sequences: \+(...), \-(...), \g(...), \i(...), \b(...)
    if (cleaned[i] === '\\' && i + 2 < cleaned.length && cleaned[i + 2] === '(') {
      const cmd = cleaned[i + 1];
      const closeIdx = cleaned.indexOf(')', i + 3);
      if (closeIdx !== -1) {
        const inner = cleaned.slice(i + 3, closeIdx);
        flush();
        if (cmd === '+') {
          spans.push({ text: inner, mode: 'sup' });
        } else if (cmd === '-') {
          spans.push({ text: inner, mode: 'sub' });
        } else if (cmd === 'i') {
          spans.push({ text: inner, mode: 'italic' });
        } else if (cmd === 'b') {
          spans.push({ text: inner, mode: 'bold' });
        } else if (cmd === 'g') {
          const mapped = inner
            .split('')
            .map((ch) => GREEK_MAP[ch] ?? ch)
            .join('');
          spans.push({ text: mapped, mode: 'normal' });
        } else {
          spans.push({ text: inner, mode: 'normal' });
        }
        i = closeIdx + 1;
        continue;
      }
    }

    // LaTeX/scientific shorthand: _{...} or _x, ^{...} or ^x
    if ((cleaned[i] === '_' || cleaned[i] === '^') && i + 1 < cleaned.length) {
      const mode: 'sub' | 'sup' = cleaned[i] === '_' ? 'sub' : 'sup';
      if (cleaned[i + 1] === '{') {
        const closeIdx = cleaned.indexOf('}', i + 2);
        if (closeIdx !== -1) {
          flush();
          spans.push({ text: cleaned.slice(i + 2, closeIdx), mode });
          i = closeIdx + 1;
          continue;
        }
      } else if (/[0-9a-zA-Z+-]/.test(cleaned[i + 1])) {
        // Only treat _2 or ^-1 as sub/sup if preceded by alphanumeric
        if (i > 0 && /[0-9a-zA-Z)]/.test(cleaned[i - 1])) {
          let j = i + 1;
          if (cleaned[j] === '+' || cleaned[j] === '-') j++;
          while (j < cleaned.length && /[0-9a-zA-Z.]/.test(cleaned[j])) j++;
          const token = cleaned.slice(i + 1, j);
          // Avoid breaking snake_case words like sample_name if longer than 3 letters
          if (token.length <= 3 || /^[+-]?\d/.test(token)) {
            flush();
            spans.push({ text: token, mode });
            i = j;
            continue;
          }
        }
      }
    }

    buffer += cleaned[i];
    i++;
  }
  flush();
  return spans;
}
