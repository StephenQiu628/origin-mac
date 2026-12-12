import type {
  ColorPaletteId,
  CurvePlot,
  GraphLayer,
  GraphPage,
  SymbolShape,
  Workbook,
} from '../types/origin';
import { COLOR_PALETTES } from './palettesAndPresets';

export type NatureChartPresetId =
  | 'nature_line_symbol'
  | 'nature_grouped_column'
  | 'nature_histogram'
  | 'nature_spectra_line'
  | 'nature_scatter_fit'
  | 'nature_double_y';

export type NaturePaletteVariant = ColorPaletteId;

export interface NatureStyleOptions {
  frameStyle: 'l_open' | 'closed_box';
  barOutline: 'thin' | 'none';
  symbolFill: 'solid' | 'hollow';
  legendFramed: boolean;
  palette: ColorPaletteId;
}

export const DEFAULT_NATURE_STYLE_OPTIONS: NatureStyleOptions = {
  frameStyle: 'l_open',
  barOutline: 'thin',
  symbolFill: 'solid',
  legendFramed: false,
  palette: 'nature_npg',
};

export const CURATED_PUBLICATION_PALETTES: ColorPaletteId[] = [
  'nature_npg',
  'nature_materials',
  'nature_energy',
  'nature_morandi',
  'nature_nordic',
  'lancet_pub',
  'nejm_pub',
  'cell_press',
  'science_aaas',
  'acs_pub',
  'okabe_ito',
  'origin_classic',
];

export const NATURE_PALETTE_VARIANTS = COLOR_PALETTES;

const NATURE_SYMBOL_SEQUENCE: SymbolShape[] = [
  'circle',
  'square',
  'triangle_up',
  'diamond',
  'triangle_down',
];

export interface NaturePresetMeta {
  id: NatureChartPresetId;
  indexLabel: string;
  title: string;
  englishTitle: string;
  useCase: string;
  specSummary: string;
}

export const NATURE_CHART_PRESETS: NaturePresetMeta[] = [
  {
    id: 'nature_line_symbol',
    indexLabel: '01',
    title: '点线图（含误差棒）',
    englishTitle: 'Line + Symbol',
    useCase: '催化转化率、电池循环、温度/浓度梯度对比',
    specSummary: '线宽 1.6px · 符号半径 3.6px · 轴线 1.2px · 字号 12px',
  },
  {
    id: 'nature_grouped_column',
    indexLabel: '02',
    title: '分组柱状图',
    englishTitle: 'Grouped Column',
    useCase: '不同材料组机械强度、产率、活性柱状对比',
    specSummary: '柱宽 64% · 填充不透明度 0.88 · 细误差棒 1.1px',
  },
  {
    id: 'nature_histogram',
    indexLabel: '03',
    title: '频率分布直方图 + 拟合',
    englishTitle: 'Histogram + Envelope',
    useCase: '纳米粒径分布、孔径统计、分子寿命分布',
    specSummary: '紧邻柱宽 90% · 叠加平滑高斯包络线 1.8px',
  },
  {
    id: 'nature_spectra_line',
    indexLabel: '04',
    title: '光谱 / 堆叠折线图',
    englishTitle: 'Line / Spectra',
    useCase: 'FTIR、XRD、Raman、NMR 连续特征谱对比',
    specSummary: '纯净平滑曲线 1.55px · 无符号 · 垂向错开',
  },
  {
    id: 'nature_scatter_fit',
    indexLabel: '05',
    title: '散点 + 回归拟合图',
    englishTitle: 'Scatter + Fit',
    useCase: '线性标曲、动力学拟合、相关性分析',
    specSummary: '散点半径 3.8px · 高对比拟合实线 1.85px · 简洁公式注记',
  },
  {
    id: 'nature_double_y',
    indexLabel: '06',
    title: '双 Y 轴对照图',
    englishTitle: 'Double-Y Axis',
    useCase: '电流密度 vs 效率、热重 TG vs DTG、双指标演化',
    specSummary: '左右 Y 轴与曲线同色呼应 · 刻度朝外 · 右侧留白加宽',
  },
];

function getNatureColors(palette: ColorPaletteId): string[] {
  return COLOR_PALETTES[palette]?.colors ?? COLOR_PALETTES.nature_npg.colors;
}

/**
 * Smart one-click Nature beautifier that preserves each curve's existing plotType
 * (ideal for .opju migrated graphs with mixed line/scatter/column/area curves)
 * while harmonizing typography, axis weights, ticks, symbol radius, column outline,
 * error bar thickness, and frameless Nature legend.
 */
export function beautifyGraphAsNature(
  graph: GraphPage,
  options: NatureStyleOptions = DEFAULT_NATURE_STYLE_OPTIONS,
  preserveColors = false
): GraphPage {
  const colors = getNatureColors(options.palette);
  const closedBox = options.frameStyle === 'closed_box';
  const barStroke = options.barOutline === 'thin' ? 0.85 : 0;
  const isHollow = options.symbolFill === 'hollow';

  return {
    ...graph,
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: Math.max(graph.dpi || 600, 600),
    layers: graph.layers.map((layer): GraphLayer => {
      const hasRightY = Boolean(layer.y2Axis);
      const leftColor = preserveColors
        ? layer.curves.find((c) => !c.useRightY)?.color ?? colors[0]
        : colors[0];
      const rightColor = preserveColors
        ? layer.curves.find((c) => c.useRightY)?.color ?? colors[3]
        : colors[3];

      return {
        ...layer,
        bounds: hasRightY
          ? { left: 15, top: 8, width: 69, height: 74 }
          : layer.isInset
          ? layer.bounds
          : { left: 15, top: 8, width: 78, height: 74 },
        xAxis: {
          ...layer.xAxis,
          color: '#111111',
          lineWidth: 1.2,
          tickDir: 'out',
          showOppositeLine: layer.isInset ? true : closedBox,
          oppositeTickDir: closedBox ? 'in' : 'none',
          showMajorGrid: false,
          showMinorGrid: false,
        },
        yAxis: {
          ...layer.yAxis,
          color: hasRightY ? leftColor : '#111111',
          lineWidth: 1.2,
          tickDir: 'out',
          showOppositeLine: hasRightY ? true : layer.isInset ? true : closedBox,
          oppositeTickDir: !hasRightY && closedBox ? 'in' : 'none',
          showMajorGrid: false,
          showMinorGrid: false,
        },
        y2Axis: layer.y2Axis
          ? {
              ...layer.y2Axis,
              color: rightColor,
              lineWidth: 1.2,
              tickDir: 'out',
              showOppositeLine: false,
              oppositeTickDir: 'none',
              showMajorGrid: false,
              showMinorGrid: false,
            }
          : undefined,
        curves: layer.curves.map((curve, idx): CurvePlot => {
          const assignedColor = preserveColors
            ? curve.color
            : hasRightY
            ? curve.useRightY
              ? rightColor
              : leftColor
            : curve.isFittedCurve
            ? colors[0]
            : colors[idx % colors.length];

          if (curve.plotType === 'column') {
            return {
              ...curve,
              color: assignedColor,
              lineWidth: barStroke,
              fillOpacity: 0.88,
              barWidthPct: curve.barWidthPct ?? 66,
              errorBarLineWidth: 1.1,
              errorBarCapWidth: 5,
            };
          }

          const hasSymbol =
            curve.plotType === 'scatter' ||
            curve.plotType === 'line_symbol' ||
            curve.symbolShape !== 'none';

          return {
            ...curve,
            color: assignedColor,
            lineWidth: curve.isFittedCurve ? 1.85 : 1.65,
            symbolShape: hasSymbol
              ? curve.symbolShape === 'none'
                ? NATURE_SYMBOL_SEQUENCE[idx % NATURE_SYMBOL_SEQUENCE.length]
                : curve.symbolShape
              : 'none',
            symbolSize: hasSymbol ? (curve.plotType === 'scatter' ? 3.8 : 3.6) : 0,
            symbolHollow: hasSymbol ? (curve.useRightY ? true : isHollow) : false,
            errorBarLineWidth: 1.05,
            errorBarCapWidth: 5,
          };
        }),
        legend: {
          ...layer.legend,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: options.legendFramed ? 'rgba(255,255,255,0.95)' : 'transparent',
          fontSize: 10.5,
        },
      };
    }),
  };
}

/**
 * Applies a Nature chart style preset cleanly to any existing GraphPage (including OPJU-migrated graphs).
 * Harmonizes typography, axis line weights, right Y axis, symbol radius, column outline, error bars, and legend.
 */
export function applyNaturePresetToGraph(
  graph: GraphPage,
  presetId: NatureChartPresetId,
  options: NatureStyleOptions = DEFAULT_NATURE_STYLE_OPTIONS,
  preserveColors = false
): GraphPage {
  const colors = getNatureColors(options.palette);
  const closedBox = options.frameStyle === 'closed_box';
  const barStroke = options.barOutline === 'thin' ? 0.85 : 0;
  const isHollow = options.symbolFill === 'hollow';

  return {
    ...graph,
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: Math.max(graph.dpi || 600, 600),
    layers: graph.layers.map((layer): GraphLayer => {
      const hasRightY = Boolean(layer.y2Axis);
      const nextXAxis = {
        ...layer.xAxis,
        color: '#111111',
        lineWidth: 1.2,
        tickDir: 'out' as const,
        showOppositeLine: layer.isInset ? true : closedBox,
        oppositeTickDir: closedBox ? ('in' as const) : ('none' as const),
        showMajorGrid: false,
        showMinorGrid: false,
      };

      const leftCurveColor =
        presetId === 'nature_double_y' && hasRightY
          ? preserveColors
            ? layer.curves.find((c) => !c.useRightY)?.color ?? colors[0]
            : colors[0]
          : '#111111';

      const rightCurveColor =
        presetId === 'nature_double_y' && hasRightY
          ? preserveColors
            ? layer.curves.find((c) => c.useRightY)?.color ?? colors[3]
            : colors[3]
          : '#111111';

      const nextYAxis = {
        ...layer.yAxis,
        color: leftCurveColor,
        lineWidth: 1.2,
        tickDir: 'out' as const,
        showOppositeLine: hasRightY ? true : layer.isInset ? true : closedBox,
        oppositeTickDir: !hasRightY && closedBox ? ('in' as const) : ('none' as const),
        showMajorGrid: false,
        showMinorGrid: false,
      };

      const nextY2Axis = layer.y2Axis
        ? {
            ...layer.y2Axis,
            color: rightCurveColor,
            lineWidth: 1.2,
            tickDir: 'out' as const,
            showOppositeLine: false,
            oppositeTickDir: 'none' as const,
            showMajorGrid: false,
            showMinorGrid: false,
          }
        : undefined;

      const nextCurves = layer.curves.map((curve, idx): CurvePlot => {
        const assignedColor = preserveColors
          ? curve.color
          : presetId === 'nature_double_y' && hasRightY
          ? curve.useRightY
            ? rightCurveColor
            : leftCurveColor
          : curve.isFittedCurve
          ? colors[0]
          : colors[idx % colors.length];

        const baseCurve: CurvePlot = {
          ...curve,
          color: assignedColor,
          errorBarLineWidth: 1.05,
          errorBarCapWidth: 5,
        };

        if (presetId === 'nature_grouped_column' || curve.plotType === 'column') {
          const isHist = presetId === 'nature_histogram';
          if (curve.isFittedCurve && isHist) {
            return {
              ...baseCurve,
              plotType: 'line',
              lineWidth: 1.85,
              connectMode: 'smooth',
              symbolShape: 'none',
              color: preserveColors ? curve.color : colors[3],
            };
          }
          return {
            ...baseCurve,
            plotType: 'column',
            lineWidth: barStroke,
            fillOpacity: isHist ? 0.78 : 0.88,
            barWidthPct: isHist ? 90 : 66,
            symbolShape: 'none',
            errorBarLineWidth: 1.1,
            errorBarCapWidth: 5,
          };
        }

        if (presetId === 'nature_histogram') {
          if (curve.isFittedCurve) {
            return {
              ...baseCurve,
              plotType: 'line',
              lineWidth: 1.85,
              connectMode: 'smooth',
              symbolShape: 'none',
            };
          }
          return {
            ...baseCurve,
            plotType: 'column',
            lineWidth: barStroke,
            fillOpacity: 0.78,
            barWidthPct: 90,
            symbolShape: 'none',
          };
        }

        if (presetId === 'nature_spectra_line') {
          return {
            ...baseCurve,
            plotType: curve.plotType === 'area' || curve.plotType === 'peak_fill' ? curve.plotType : 'line',
            lineWidth: 1.55,
            symbolShape: 'none',
            symbolSize: 0,
            connectMode: 'smooth',
          };
        }

        if (presetId === 'nature_scatter_fit') {
          if (curve.isFittedCurve) {
            return {
              ...baseCurve,
              plotType: 'line',
              lineWidth: 1.85,
              symbolShape: 'none',
              symbolSize: 0,
            };
          }
          return {
            ...baseCurve,
            plotType: 'scatter',
            lineWidth: 1.35,
            symbolShape: curve.symbolShape === 'none' ? NATURE_SYMBOL_SEQUENCE[idx % NATURE_SYMBOL_SEQUENCE.length] : curve.symbolShape,
            symbolSize: 3.8,
            symbolHollow: isHollow,
          };
        }

        if (presetId === 'nature_double_y') {
          return {
            ...baseCurve,
            plotType: 'line_symbol',
            lineWidth: 1.65,
            symbolShape: curve.useRightY ? 'square' : 'circle',
            symbolSize: 3.6,
            symbolHollow: curve.useRightY ? true : isHollow,
          };
        }

        // Default: nature_line_symbol
        return {
          ...baseCurve,
          plotType: curve.isFittedCurve ? 'line' : 'line_symbol',
          lineWidth: curve.isFittedCurve ? 1.8 : 1.6,
          symbolShape: curve.isFittedCurve
            ? 'none'
            : curve.symbolShape === 'none'
            ? NATURE_SYMBOL_SEQUENCE[idx % NATURE_SYMBOL_SEQUENCE.length]
            : curve.symbolShape,
          symbolSize: curve.isFittedCurve ? 0 : 3.6,
          symbolHollow: isHollow,
        };
      });

      return {
        ...layer,
        bounds: hasRightY
          ? { left: 15, top: 8, width: 69, height: 74 }
          : layer.isInset
          ? layer.bounds
          : { left: 15, top: 8, width: 78, height: 74 },
        xAxis: nextXAxis,
        yAxis: nextYAxis,
        y2Axis: nextY2Axis,
        curves: nextCurves,
        legend: {
          ...layer.legend,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: options.legendFramed ? 'rgba(255,255,255,0.95)' : 'transparent',
          fontSize: 10.5,
        },
      };
    }),
  };
}

export interface NatureSampleBundle {
  preset: NaturePresetMeta;
  workbook: Workbook;
  graph: GraphPage;
}

/**
 * Builds all 6 live publication-grade Nature chart examples rendered by ScientificGraphCanvas.
 */
export function buildNatureExampleBundles(options: NatureStyleOptions): NatureSampleBundle[] {
  const colors = getNatureColors(options.palette);
  const closedBox = options.frameStyle === 'closed_box';
  const barStroke = options.barOutline === 'thin' ? 0.85 : 0;
  const isHollow = options.symbolFill === 'hollow';
  const legendBg = options.legendFramed ? 'rgba(255,255,255,0.95)' : 'transparent';

  // 1. Line + Symbol with Error Bars (Catalytic Conversion vs Temperature)
  const wbLineSym: Workbook = {
    id: 'wb_nat_linesym',
    name: 'Nature_LineSym',
    longName: 'Catalytic Conversion vs Temperature',
    folderId: 'folder_root',
    activeSheetId: 'sh_nat_1',
    sheets: [
      {
        id: 'sh_nat_1',
        name: 'Conversion',
        columns: [
          {
            id: 'c_ls_x',
            shortName: 'A',
            longName: 'Temperature',
            units: '°C',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            values: [150, 175, 200, 225, 250, 275, 300, 325],
            maskedRows: [],
          },
          {
            id: 'c_ls_y1',
            shortName: 'B',
            longName: 'Pt-CeO_2 (SAC)',
            units: '%',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: [18, 34, 56, 77, 91, 96, 98, 99],
            maskedRows: [],
          },
          {
            id: 'c_ls_e1',
            shortName: 'C',
            longName: 'SD1',
            units: '%',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: [2.4, 3.1, 3.5, 2.8, 2.2, 1.6, 1.2, 1.0],
            maskedRows: [],
          },
          {
            id: 'c_ls_y2',
            shortName: 'D',
            longName: 'Pt/Al_2O_3 (NP)',
            units: '%',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: [9, 17, 29, 46, 65, 79, 88, 92],
            maskedRows: [],
          },
          {
            id: 'c_ls_e2',
            shortName: 'E',
            longName: 'SD2',
            units: '%',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: [1.8, 2.5, 3.0, 3.6, 3.2, 2.7, 2.1, 1.7],
            maskedRows: [],
          },
          {
            id: 'c_ls_y3',
            shortName: 'F',
            longName: 'Pristine CeO_2',
            units: '%',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: [3, 6, 11, 18, 27, 39, 51, 60],
            maskedRows: [],
          },
          {
            id: 'c_ls_e3',
            shortName: 'G',
            longName: 'SD3',
            units: '%',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: [1.2, 1.5, 2.0, 2.3, 2.6, 2.9, 2.8, 2.5],
            maskedRows: [],
          },
        ],
      },
    ],
  };

  const gLineSym: GraphPage = {
    id: 'gr_nat_linesym',
    name: 'Nature_LineSymbol',
    longName: 'Nature 点线图样例',
    folderId: 'folder_root',
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: 600,
    backgroundColor: '#FFFFFF',
    activeLayerId: 'ly_ls_1',
    layers: [
      {
        id: 'ly_ls_1',
        name: 'Layer 1',
        bounds: { left: 15, top: 8, width: 79, height: 74 },
        xAxis: {
          title: 'Temperature (°C)',
          scale: 'linear',
          autoRange: false,
          min: 140,
          max: 340,
          majorStep: 40,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        yAxis: {
          title: 'CO Conversion (%)',
          scale: 'linear',
          autoRange: false,
          min: 0,
          max: 110,
          majorStep: 20,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        curves: [
          {
            id: 'cv_ls_1',
            name: 'Pt-CeO_2 (SAC)',
            workbookId: wbLineSym.id,
            sheetId: 'sh_nat_1',
            xColId: 'c_ls_x',
            yColId: 'c_ls_y1',
            yErrColId: 'c_ls_e1',
            plotType: 'line_symbol',
            visible: true,
            color: colors[0],
            lineStyle: 'solid',
            lineWidth: 1.65,
            connectMode: 'smooth',
            symbolShape: 'circle',
            symbolHollow: isHollow,
            symbolSize: 3.6,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.05,
          },
          {
            id: 'cv_ls_2',
            name: 'Pt/Al_2O_3 (NP)',
            workbookId: wbLineSym.id,
            sheetId: 'sh_nat_1',
            xColId: 'c_ls_x',
            yColId: 'c_ls_y2',
            yErrColId: 'c_ls_e2',
            plotType: 'line_symbol',
            visible: true,
            color: colors[3],
            lineStyle: 'solid',
            lineWidth: 1.65,
            connectMode: 'smooth',
            symbolShape: 'square',
            symbolHollow: isHollow,
            symbolSize: 3.5,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.05,
          },
          {
            id: 'cv_ls_3',
            name: 'Pristine CeO_2',
            workbookId: wbLineSym.id,
            sheetId: 'sh_nat_1',
            xColId: 'c_ls_x',
            yColId: 'c_ls_y3',
            yErrColId: 'c_ls_e3',
            plotType: 'line_symbol',
            visible: true,
            color: colors[2],
            lineStyle: 'solid',
            lineWidth: 1.65,
            connectMode: 'smooth',
            symbolShape: 'triangle_up',
            symbolHollow: isHollow,
            symbolSize: 3.6,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.05,
          },
        ],
        legend: {
          visible: true,
          xPct: 5,
          yPct: 5,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: legendBg,
          fontSize: 10.5,
          columns: 1,
        },
        annotations: [],
      },
    ],
  };

  // 2. Grouped Column Chart with Error Bars
  const wbCol: Workbook = {
    id: 'wb_nat_col',
    name: 'Nature_Column',
    longName: 'Tensile Modulus Comparison',
    folderId: 'folder_root',
    activeSheetId: 'sh_nat_2',
    sheets: [
      {
        id: 'sh_nat_2',
        name: 'Modulus',
        columns: [
          {
            id: 'c_col_x',
            shortName: 'A',
            longName: 'Formulation Group',
            units: '',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            values: [1, 2, 3, 4],
            maskedRows: [],
          },
          {
            id: 'c_col_y1',
            shortName: 'B',
            longName: 'Control (25 °C)',
            units: 'MPa',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: [42, 58, 74, 83],
            maskedRows: [],
          },
          {
            id: 'c_col_e1',
            shortName: 'C',
            longName: 'SD1',
            units: 'MPa',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: [3.2, 4.1, 4.8, 3.9],
            maskedRows: [],
          },
          {
            id: 'c_col_y2',
            shortName: 'D',
            longName: 'Annealed (80 °C)',
            units: 'MPa',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: [56, 79, 96, 112],
            maskedRows: [],
          },
          {
            id: 'c_col_e2',
            shortName: 'E',
            longName: 'SD2',
            units: 'MPa',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: [4.0, 4.6, 5.2, 4.9],
            maskedRows: [],
          },
          {
            id: 'c_col_y3',
            shortName: 'F',
            longName: 'Cross-linked',
            units: 'MPa',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: [68, 94, 118, 134],
            maskedRows: [],
          },
          {
            id: 'c_col_e3',
            shortName: 'G',
            longName: 'SD3',
            units: 'MPa',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: [4.5, 5.1, 6.0, 5.4],
            maskedRows: [],
          },
        ],
      },
    ],
  };

  const gCol: GraphPage = {
    id: 'gr_nat_col',
    name: 'Nature_GroupedColumn',
    longName: 'Nature 分组柱状图样例',
    folderId: 'folder_root',
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: 600,
    backgroundColor: '#FFFFFF',
    activeLayerId: 'ly_col_1',
    layers: [
      {
        id: 'ly_col_1',
        name: 'Layer 1',
        bounds: { left: 15, top: 8, width: 79, height: 74 },
        xAxis: {
          title: 'Composite Series (#)',
          scale: 'linear',
          autoRange: false,
          min: 0.4,
          max: 4.6,
          majorStep: 1,
          minorTicks: 0,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        yAxis: {
          title: 'Tensile Strength (MPa)',
          scale: 'linear',
          autoRange: false,
          min: 0,
          max: 160,
          majorStep: 40,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        curves: [
          {
            id: 'cv_col_1',
            name: 'Control (25 °C)',
            workbookId: wbCol.id,
            sheetId: 'sh_nat_2',
            xColId: 'c_col_x',
            yColId: 'c_col_y1',
            yErrColId: 'c_col_e1',
            plotType: 'column',
            visible: true,
            color: colors[1],
            lineStyle: 'solid',
            lineWidth: barStroke,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0.88,
            barWidthPct: 68,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.1,
          },
          {
            id: 'cv_col_2',
            name: 'Annealed (80 °C)',
            workbookId: wbCol.id,
            sheetId: 'sh_nat_2',
            xColId: 'c_col_x',
            yColId: 'c_col_y2',
            yErrColId: 'c_col_e2',
            plotType: 'column',
            visible: true,
            color: colors[2],
            lineStyle: 'solid',
            lineWidth: barStroke,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0.88,
            barWidthPct: 68,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.1,
          },
          {
            id: 'cv_col_3',
            name: 'Cross-linked',
            workbookId: wbCol.id,
            sheetId: 'sh_nat_2',
            xColId: 'c_col_x',
            yColId: 'c_col_y3',
            yErrColId: 'c_col_e3',
            plotType: 'column',
            visible: true,
            color: colors[0],
            lineStyle: 'solid',
            lineWidth: barStroke,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0.88,
            barWidthPct: 68,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.1,
          },
        ],
        legend: {
          visible: true,
          xPct: 5,
          yPct: 4,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: legendBg,
          fontSize: 10.5,
          columns: 1,
        },
        annotations: [],
      },
    ],
  };

  // 3. Frequency Distribution Histogram + Gaussian Envelope
  const histBins = [8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30];
  const histCounts = [2, 6, 14, 27, 42, 48, 39, 25, 13, 6, 3, 1];
  const histFitX: number[] = [];
  const histFitY: number[] = [];
  for (let x = 7; x <= 31; x += 0.5) {
    histFitX.push(Number(x.toFixed(1)));
    histFitY.push(Number((49 * Math.exp(-0.5 * Math.pow((x - 17.8) / 3.85, 2))).toFixed(2)));
  }

  const wbHist: Workbook = {
    id: 'wb_nat_hist',
    name: 'Nature_Histogram',
    longName: 'Nanoparticle Size Distribution',
    folderId: 'folder_root',
    activeSheetId: 'sh_nat_3',
    sheets: [
      {
        id: 'sh_nat_3',
        name: 'SizeDist',
        columns: [
          {
            id: 'c_h_x',
            shortName: 'A',
            longName: 'Diameter',
            units: 'nm',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            values: histBins,
            maskedRows: [],
          },
          {
            id: 'c_h_y',
            shortName: 'B',
            longName: 'Counts',
            units: '',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: histCounts,
            maskedRows: [],
          },
          {
            id: 'c_h_fx',
            shortName: 'C',
            longName: 'Fit X',
            units: 'nm',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            groupIndex: 2,
            values: histFitX,
            maskedRows: [],
          },
          {
            id: 'c_h_fy',
            shortName: 'D',
            longName: 'Gaussian Fit',
            units: '',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            groupIndex: 2,
            values: histFitY,
            maskedRows: [],
          },
        ],
      },
    ],
  };

  const gHist: GraphPage = {
    id: 'gr_nat_hist',
    name: 'Nature_Histogram',
    longName: 'Nature 分布直方图样例',
    folderId: 'folder_root',
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: 600,
    backgroundColor: '#FFFFFF',
    activeLayerId: 'ly_h_1',
    layers: [
      {
        id: 'ly_h_1',
        name: 'Layer 1',
        bounds: { left: 15, top: 8, width: 79, height: 74 },
        xAxis: {
          title: 'Particle Diameter (nm)',
          scale: 'linear',
          autoRange: false,
          min: 6,
          max: 32,
          majorStep: 4,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        yAxis: {
          title: 'Frequency Counts',
          scale: 'linear',
          autoRange: false,
          min: 0,
          max: 60,
          majorStep: 15,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        curves: [
          {
            id: 'cv_h_1',
            name: 'TEM Histogram (n = 226)',
            workbookId: wbHist.id,
            sheetId: 'sh_nat_3',
            xColId: 'c_h_x',
            yColId: 'c_h_y',
            plotType: 'column',
            visible: true,
            color: colors[1],
            lineStyle: 'solid',
            lineWidth: barStroke,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0.78,
            barWidthPct: 90,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
          },
          {
            id: 'cv_h_2',
            name: 'Gaussian Fit (17.8 ± 3.9 nm)',
            workbookId: wbHist.id,
            sheetId: 'sh_nat_3',
            xColId: 'c_h_fx',
            yColId: 'c_h_fy',
            plotType: 'line',
            visible: true,
            color: colors[0],
            lineStyle: 'solid',
            lineWidth: 1.85,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
            isFittedCurve: true,
          },
        ],
        legend: {
          visible: true,
          xPct: 52,
          yPct: 5,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: legendBg,
          fontSize: 10.5,
          columns: 1,
        },
        annotations: [],
      },
    ],
  };

  // 4. Stacked Spectra / Line Plot (XRD / Raman)
  const specX: number[] = [];
  const specY1: number[] = [];
  const specY2: number[] = [];
  const specY3: number[] = [];
  const gauss = (x: number, x0: number, amp: number, sig: number) =>
    amp * Math.exp(-0.5 * Math.pow((x - x0) / sig, 2));

  for (let x = 15; x <= 65; x += 0.5) {
    specX.push(Number(x.toFixed(1)));
    specY1.push(
      Number(
        (
          4 +
          gauss(x, 26.2, 68, 0.9) +
          gauss(x, 38.4, 34, 1.1) +
          gauss(x, 51.8, 22, 1.3)
        ).toFixed(2)
      )
    );
    specY2.push(
      Number(
        (
          4 +
          gauss(x, 26.5, 58, 1.0) +
          gauss(x, 33.1, 44, 1.05) +
          gauss(x, 47.6, 28, 1.2)
        ).toFixed(2)
      )
    );
    specY3.push(
      Number(
        (
          4 +
          gauss(x, 25.8, 52, 1.4) +
          gauss(x, 38.0, 26, 1.6) +
          gauss(x, 52.2, 16, 1.7)
        ).toFixed(2)
      )
    );
  }

  const wbSpec: Workbook = {
    id: 'wb_nat_spec',
    name: 'Nature_Spectra',
    longName: 'XRD Stacked Patterns',
    folderId: 'folder_root',
    activeSheetId: 'sh_nat_4',
    sheets: [
      {
        id: 'sh_nat_4',
        name: 'XRD',
        columns: [
          {
            id: 'c_sp_x',
            shortName: 'A',
            longName: '2\\g(q)',
            units: 'deg.',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            values: specX,
            maskedRows: [],
          },
          {
            id: 'c_sp_y1',
            shortName: 'B',
            longName: 'Calcined 600 °C',
            units: 'a.u.',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: specY1,
            maskedRows: [],
          },
          {
            id: 'c_sp_y2',
            shortName: 'C',
            longName: 'Calcined 400 °C',
            units: 'a.u.',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: specY2,
            maskedRows: [],
          },
          {
            id: 'c_sp_y3',
            shortName: 'D',
            longName: 'As-synthesized',
            units: 'a.u.',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: specY3,
            maskedRows: [],
          },
        ],
      },
    ],
  };

  const gSpec: GraphPage = {
    id: 'gr_nat_spec',
    name: 'Nature_Spectra',
    longName: 'Nature 光谱/堆叠折线图样例',
    folderId: 'folder_root',
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: 600,
    backgroundColor: '#FFFFFF',
    activeLayerId: 'ly_sp_1',
    layers: [
      {
        id: 'ly_sp_1',
        name: 'Layer 1',
        bounds: { left: 15, top: 8, width: 79, height: 74 },
        xAxis: {
          title: '2\\g(q) (degree)',
          scale: 'linear',
          autoRange: false,
          min: 15,
          max: 65,
          majorStep: 10,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        yAxis: {
          title: 'Intensity (a.u.)',
          scale: 'linear',
          autoRange: false,
          min: 0,
          max: 245,
          majorStep: 60,
          minorTicks: 0,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: false,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        curves: [
          {
            id: 'cv_sp_1',
            name: 'Calcined 600 °C',
            workbookId: wbSpec.id,
            sheetId: 'sh_nat_4',
            xColId: 'c_sp_x',
            yColId: 'c_sp_y1',
            plotType: 'line',
            visible: true,
            color: colors[0],
            lineStyle: 'solid',
            lineWidth: 1.55,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 150,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
          },
          {
            id: 'cv_sp_2',
            name: 'Calcined 400 °C',
            workbookId: wbSpec.id,
            sheetId: 'sh_nat_4',
            xColId: 'c_sp_x',
            yColId: 'c_sp_y2',
            plotType: 'line',
            visible: true,
            color: colors[3],
            lineStyle: 'solid',
            lineWidth: 1.55,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 76,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
          },
          {
            id: 'cv_sp_3',
            name: 'As-synthesized',
            workbookId: wbSpec.id,
            sheetId: 'sh_nat_4',
            xColId: 'c_sp_x',
            yColId: 'c_sp_y3',
            plotType: 'line',
            visible: true,
            color: colors[2],
            lineStyle: 'solid',
            lineWidth: 1.55,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 4,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
          },
        ],
        legend: {
          visible: true,
          xPct: 60,
          yPct: 4,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: legendBg,
          fontSize: 10.5,
          columns: 1,
        },
        annotations: [],
      },
    ],
  };

  // 5. Scatter + Linear Regression Fit
  const scX = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0];
  const scY = [0.16, 0.29, 0.44, 0.56, 0.72, 0.85, 0.99, 1.15, 1.27, 1.43];
  const scFitX = [0.2, 5.2];
  const scFitY = [0.02 + 0.281 * 0.2, 0.02 + 0.281 * 5.2];

  const wbScat: Workbook = {
    id: 'wb_nat_scat',
    name: 'Nature_ScatterFit',
    longName: 'Linear Calibration Curve',
    folderId: 'folder_root',
    activeSheetId: 'sh_nat_5',
    sheets: [
      {
        id: 'sh_nat_5',
        name: 'Calibration',
        columns: [
          {
            id: 'c_sc_x',
            shortName: 'A',
            longName: 'Concentration',
            units: 'μM',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            values: scX,
            maskedRows: [],
          },
          {
            id: 'c_sc_y',
            shortName: 'B',
            longName: 'Experimental',
            units: 'a.u.',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: scY,
            maskedRows: [],
          },
          {
            id: 'c_sc_fx',
            shortName: 'C',
            longName: 'Fit X',
            units: 'μM',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            groupIndex: 2,
            values: scFitX,
            maskedRows: [],
          },
          {
            id: 'c_sc_fy',
            shortName: 'D',
            longName: 'Linear Fit',
            units: 'a.u.',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            groupIndex: 2,
            values: scFitY,
            maskedRows: [],
          },
        ],
      },
    ],
  };

  const gScat: GraphPage = {
    id: 'gr_nat_scat',
    name: 'Nature_ScatterFit',
    longName: 'Nature 散点 + 拟合图样例',
    folderId: 'folder_root',
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: 600,
    backgroundColor: '#FFFFFF',
    activeLayerId: 'ly_sc_1',
    layers: [
      {
        id: 'ly_sc_1',
        name: 'Layer 1',
        bounds: { left: 15, top: 8, width: 79, height: 74 },
        xAxis: {
          title: 'Analyte Concentration (\\g(m)M)',
          scale: 'linear',
          autoRange: false,
          min: 0,
          max: 5.5,
          majorStep: 1,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'auto',
        },
        yAxis: {
          title: 'Absorbance (a.u.)',
          scale: 'linear',
          autoRange: false,
          min: 0,
          max: 1.6,
          majorStep: 0.4,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'fixed_1',
        },
        curves: [
          {
            id: 'cv_sc_2',
            name: 'Linear Fit (R^2 = 0.9986)',
            workbookId: wbScat.id,
            sheetId: 'sh_nat_5',
            xColId: 'c_sc_fx',
            yColId: 'c_sc_fy',
            plotType: 'line',
            visible: true,
            color: colors[0],
            lineStyle: 'solid',
            lineWidth: 1.85,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 0,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
            isFittedCurve: true,
          },
          {
            id: 'cv_sc_1',
            name: 'Measured Data',
            workbookId: wbScat.id,
            sheetId: 'sh_nat_5',
            xColId: 'c_sc_x',
            yColId: 'c_sc_y',
            plotType: 'scatter',
            visible: true,
            color: colors[3],
            lineStyle: 'solid',
            lineWidth: 1.4,
            connectMode: 'straight',
            symbolShape: 'circle',
            symbolHollow: isHollow,
            symbolSize: 3.9,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
          },
        ],
        legend: {
          visible: true,
          xPct: 5,
          yPct: 5,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: legendBg,
          fontSize: 10.5,
          columns: 1,
        },
        annotations: [
          {
            id: 'ann_sc_eq',
            type: 'text',
            xPct: 56,
            yPct: 78,
            text: '\\i(y) = 0.281\\i(x) + 0.020',
            color: '#111111',
            fontSize: 11,
            bold: false,
          },
        ],
      },
    ],
  };

  // 6. Double-Y Axis Plot (Current Density vs Faradaic Efficiency)
  const dyX = [-0.6, -0.7, -0.8, -0.9, -1.0, -1.1, -1.2];
  const dyY1 = [18, 42, 86, 148, 215, 290, 355];
  const dyY2 = [76, 84, 91, 95, 93, 86, 74];

  const wbDy: Workbook = {
    id: 'wb_nat_dy',
    name: 'Nature_DoubleY',
    longName: 'Electrochemical Performance',
    folderId: 'folder_root',
    activeSheetId: 'sh_nat_6',
    sheets: [
      {
        id: 'sh_nat_6',
        name: 'CO2RR',
        columns: [
          {
            id: 'c_dy_x',
            shortName: 'A',
            longName: 'Potential',
            units: 'V vs RHE',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'X',
            values: dyX,
            maskedRows: [],
          },
          {
            id: 'c_dy_y1',
            shortName: 'B',
            longName: 'Current Density',
            units: 'mA cm^-2',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: dyY1,
            maskedRows: [],
          },
          {
            id: 'c_dy_y2',
            shortName: 'C',
            longName: 'FE_{CO}',
            units: '%',
            comments: '',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: dyY2,
            maskedRows: [],
          },
        ],
      },
    ],
  };

  const gDy: GraphPage = {
    id: 'gr_nat_dy',
    name: 'Nature_DoubleY',
    longName: 'Nature 双 Y 轴图样例',
    folderId: 'folder_root',
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12,
    widthPx: 640,
    heightPx: 460,
    dpi: 600,
    backgroundColor: '#FFFFFF',
    activeLayerId: 'ly_dy_1',
    layers: [
      {
        id: 'ly_dy_1',
        name: 'Layer 1',
        bounds: { left: 15, top: 8, width: 69, height: 74 },
        xAxis: {
          title: 'Potential (V vs. RHE)',
          scale: 'linear',
          autoRange: false,
          min: -1.25,
          max: -0.55,
          majorStep: 0.2,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: closedBox,
          tickDir: 'out',
          oppositeTickDir: closedBox ? 'in' : 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: '#111111',
          tickFormat: 'fixed_1',
        },
        yAxis: {
          title: 'Current Density (mA cm^{-2})',
          scale: 'linear',
          autoRange: false,
          min: 0,
          max: 400,
          majorStep: 100,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: true,
          tickDir: 'out',
          oppositeTickDir: 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: colors[0],
          tickFormat: 'auto',
        },
        y2Axis: {
          title: 'FE_{CO} (%)',
          scale: 'linear',
          autoRange: false,
          min: 50,
          max: 105,
          majorStep: 10,
          minorTicks: 1,
          showLine: true,
          showOppositeLine: false,
          tickDir: 'out',
          oppositeTickDir: 'none',
          showLabels: true,
          showMajorGrid: false,
          showMinorGrid: false,
          lineWidth: 1.2,
          color: colors[3],
          tickFormat: 'auto',
        },
        curves: [
          {
            id: 'cv_dy_1',
            name: 'Current Density (Left)',
            workbookId: wbDy.id,
            sheetId: 'sh_nat_6',
            xColId: 'c_dy_x',
            yColId: 'c_dy_y1',
            useRightY: false,
            plotType: 'line_symbol',
            visible: true,
            color: colors[0],
            lineStyle: 'solid',
            lineWidth: 1.65,
            connectMode: 'smooth',
            symbolShape: 'circle',
            symbolHollow: isHollow,
            symbolSize: 3.6,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
          },
          {
            id: 'cv_dy_2',
            name: 'FE_{CO} (Right)',
            workbookId: wbDy.id,
            sheetId: 'sh_nat_6',
            xColId: 'c_dy_x',
            yColId: 'c_dy_y2',
            useRightY: true,
            plotType: 'line_symbol',
            visible: true,
            color: colors[3],
            lineStyle: 'solid',
            lineWidth: 1.65,
            connectMode: 'smooth',
            symbolShape: 'square',
            symbolHollow: true,
            symbolSize: 3.6,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 5,
            errorBarLineWidth: 1.0,
          },
        ],
        legend: {
          visible: true,
          xPct: 48,
          yPct: 5,
          framed: options.legendFramed,
          shadow: false,
          backgroundColor: legendBg,
          fontSize: 10.5,
          columns: 1,
        },
        annotations: [],
      },
    ],
  };

  return [
    { preset: NATURE_CHART_PRESETS[0], workbook: wbLineSym, graph: gLineSym },
    { preset: NATURE_CHART_PRESETS[1], workbook: wbCol, graph: gCol },
    { preset: NATURE_CHART_PRESETS[2], workbook: wbHist, graph: gHist },
    { preset: NATURE_CHART_PRESETS[3], workbook: wbSpec, graph: gSpec },
    { preset: NATURE_CHART_PRESETS[4], workbook: wbScat, graph: gScat },
    { preset: NATURE_CHART_PRESETS[5], workbook: wbDy, graph: gDy },
  ];
}
