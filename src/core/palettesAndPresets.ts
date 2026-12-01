import type { ColorPaletteId, GraphPage, JournalPresetId } from '../types/origin';

export const COLOR_PALETTES: Record<ColorPaletteId, { label: string; colors: string[] }> = {
  origin_classic: {
    label: 'Origin Classic (经典黑红蓝)',
    colors: ['#111111', '#E6192E', '#1A56DB', '#0E9F6E', '#9333EA', '#D97706', '#0891B2', '#BE185D'],
  },
  nature_npg: {
    label: 'Nature Publishing Group (NPG)',
    colors: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#DC0000'],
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
    colors: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#000000', '#F0E442'],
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
        lineWidth: spec.frameLineWidth,
        tickDir: spec.tickDir,
        showOppositeLine: layer.isInset ? true : spec.showOppositeLine,
        oppositeTickDir: spec.showOppositeLine ? 'in' : 'none',
      },
      yAxis: {
        ...layer.yAxis,
        lineWidth: spec.frameLineWidth,
        tickDir: spec.tickDir,
        showOppositeLine: layer.y2Axis ? true : layer.isInset ? true : spec.showOppositeLine,
        oppositeTickDir: spec.showOppositeLine ? 'in' : 'none',
      },
      curves: layer.curves.map((curve, idx) => ({
        ...curve,
        lineWidth: curve.isFittedCurve ? spec.curveLineWidth : spec.curveLineWidth,
        color: curve.isFittedCurve ? '#E6192E' : paletteColors[idx % paletteColors.length],
      })),
    })),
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
