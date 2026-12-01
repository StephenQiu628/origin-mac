import type {
  AxisConfig,
  GraphPage,
  MatrixBook,
  OriginProject,
  Workbook,
} from '../types/origin';

function makeDefaultAxis(overrides: Partial<AxisConfig>): AxisConfig {
  return {
    title: 'Axis Title',
    scale: 'linear',
    autoRange: false,
    min: 0,
    max: 100,
    minorTicks: 4,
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
    ...overrides,
  };
}

export interface ScientificTemplateMeta {
  id: string;
  name: string;
  badge: string;
  description: string;
  build: () => OriginProject;
}

/**
 * Clean blank startup project (matching Origin's fresh workspace: 1 root folder + 1 empty Book1).
 */
export function buildEmptyOriginProject(): OriginProject {
  const emptyRows = Array(20).fill(null);
  return {
    id: `proj_blank_${Date.now()}`,
    name: '未命名工程',
    folders: [{ id: 'fld_root', name: 'Project1', parentId: null, expanded: true }],
    activeFolderId: 'fld_root',
    workbooks: [
      {
        id: 'wb_book1',
        name: 'Book1',
        longName: 'Book1',
        folderId: 'fld_root',
        activeSheetId: 'sh_sheet1',
        sheets: [
          {
            id: 'sh_sheet1',
            name: 'Sheet1',
            columns: [
              {
                id: 'col_a',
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
                id: 'col_b',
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
      },
    ],
    graphs: [],
    matrices: [],
    notes: [],
    openTabs: [{ id: 'wb_book1', kind: 'workbook' }],
    activeWindowId: 'wb_book1',
    splitSecondaryWindowId: null,
  };
}

/* All scientific templates below contain synthetic illustration data, not measurements.
 * Material/phase labels and error bars are illustrative and do not establish physical assignments.
 * ==================== 1. LF-NMR Synthetic Demonstration ==================== */
export function buildPebaLfNmrProject(): OriginProject {
  // 110 logarithmically spaced T2 relaxation times from 0.02 ms to 1500 ms
  const nT2 = 110;
  const t2Values: number[] = [];
  for (let i = 0; i < nT2; i++) {
    const logT = -1.7 + (i / (nT2 - 1)) * (3.18 - -1.7);
    t2Values.push(Number(Math.pow(10, logT).toPrecision(5)));
  }

  const logGauss = (t: number, centerMs: number, sigmaDec: number, amp: number) => {
    const u = Math.log10(t) - Math.log10(centerMs);
    return amp * Math.exp(-0.5 * (u / sigmaDec) ** 2);
  };

  // PEBA-2533 (Soft PTMO rich): small hard-segment peak + interphase + large mobile soft-segment peak
  const peak1Rigid = t2Values.map((t) => Number(logGauss(t, 0.16, 0.22, 14.5).toFixed(4)));
  const peak2Inter = t2Values.map((t) => Number(logGauss(t, 3.2, 0.28, 22.0).toFixed(4)));
  const peak3Soft = t2Values.map((t) => Number(logGauss(t, 64.0, 0.31, 86.0).toFixed(4)));
  const peba2533 = t2Values.map((_, i) =>
    Number((peak1Rigid[i] + peak2Inter[i] + peak3Soft[i]).toFixed(4))
  );

  // PEBA-4033 (Balanced PA12 / PTMO)
  const peba4033 = t2Values.map((t) =>
    Number(
      (
        logGauss(t, 0.19, 0.21, 29.0) +
        logGauss(t, 2.8, 0.27, 31.5) +
        logGauss(t, 38.0, 0.29, 62.0)
      ).toFixed(4)
    )
  );

  // PEBA-7033 (Rigid PA12 rich)
  const peba7033 = t2Values.map((t) =>
    Number(
      (
        logGauss(t, 0.21, 0.2, 54.0) +
        logGauss(t, 2.1, 0.25, 34.0) +
        logGauss(t, 16.5, 0.27, 28.0)
      ).toFixed(4)
    )
  );

  // Book 2: Raw CPMG Magnetization Decay M(t) + ExpDec3 Fit
  const cpmgT: number[] = [];
  for (let i = 0; i < 65; i++) {
    // Denser at early echo times (0.05..5 ms), sparser up to 180 ms
    const t = i < 25 ? 0.06 * (i + 1) : 1.5 + ((i - 24) / 40) ** 1.65 * 178.5;
    cpmgT.push(Number(t.toFixed(3)));
  }
  const pseudoNoise = (idx: number) =>
    0.45 * Math.sin(idx * 12.9898) * Math.cos(idx * 4.1414);
  const cpmgRaw = cpmgT.map((t, idx) =>
    Number(
      Math.max(
        0.3,
        16.2 * Math.exp(-t / 0.22) +
          24.8 * Math.exp(-t / 3.4) +
          58.5 * Math.exp(-t / 58.0) +
          0.6 +
          pseudoNoise(idx)
      ).toFixed(3)
    )
  );
  const cpmgFit = cpmgT.map((t) =>
    Number(
      (
        16.2 * Math.exp(-t / 0.22) +
        24.8 * Math.exp(-t / 3.4) +
        58.5 * Math.exp(-t / 58.0) +
        0.6
      ).toFixed(3)
    )
  );

  // Book 3: Phase Domain Population & Crosslink Density Summary with Error Bars
  const grades = ['PEBA-2533', 'PEBA-3533', 'PEBA-4033', 'PEBA-7033'];
  const fRigid = [11.8, 21.4, 28.6, 49.2];
  const fRigidErr = [0.9, 1.2, 1.4, 1.8];
  const fInter = [18.5, 23.1, 25.4, 28.1];
  const fInterErr = [1.1, 1.3, 1.2, 1.5];
  const fMobile = [69.7, 55.5, 46.0, 22.7];
  const fMobileErr = [1.5, 1.6, 1.4, 1.3];

  const wb1: Workbook = {
    id: 'wb_t2_inv',
    name: 'Book1',
    longName: 'PEBA T2 弛豫反演谱与分峰数据',
    folderId: 'fld_t2',
    activeSheetId: 'sh_t2_main',
    sheets: [
      {
        id: 'sh_t2_main',
        name: 'T2_Spectrum',
        columns: [
          {
            id: 'col_t2_x',
            shortName: 'A',
            longName: 'Relaxation Time T_2',
            units: 'ms',
            comments: 'SIRT Inversion Grid',
            parameters: ['25 °C / 20 MHz'],
            formula: '',
            designation: 'X',
            values: t2Values,
            maskedRows: [],
          },
          {
            id: 'col_peba2533',
            shortName: 'B',
            longName: 'Signal Intensity',
            units: 'a.u.',
            comments: 'PEBA-2533 (Envelope)',
            parameters: ['PTMO 80 wt%'],
            formula: '',
            designation: 'Y',
            values: peba2533,
            maskedRows: [],
          },
          {
            id: 'col_pk1',
            shortName: 'C',
            longName: 'Peak 1 (Rigid PA12)',
            units: 'a.u.',
            comments: 'Peak 1: T_{21} = 0.16 ms (11.8%)',
            parameters: ['Crystalline'],
            formula: '',
            designation: 'Y',
            values: peak1Rigid,
            maskedRows: [],
          },
          {
            id: 'col_pk2',
            shortName: 'D',
            longName: 'Peak 2 (Interphase)',
            units: 'a.u.',
            comments: 'Peak 2: T_{22} = 3.20 ms (18.5%)',
            parameters: ['Restricted'],
            formula: '',
            designation: 'Y',
            values: peak2Inter,
            maskedRows: [],
          },
          {
            id: 'col_pk3',
            shortName: 'E',
            longName: 'Peak 3 (Mobile Soft)',
            units: 'a.u.',
            comments: 'Peak 3: T_{23} = 64.0 ms (69.7%)',
            parameters: ['Amorphous'],
            formula: '',
            designation: 'Y',
            values: peak3Soft,
            maskedRows: [],
          },
          {
            id: 'col_peba4033',
            shortName: 'F',
            longName: 'Signal Intensity',
            units: 'a.u.',
            comments: 'PEBA-4033 (PTMO 53%)',
            parameters: ['PTMO 53 wt%'],
            formula: '',
            designation: 'Y',
            values: peba4033,
            maskedRows: [],
          },
          {
            id: 'col_peba7033',
            shortName: 'G',
            longName: 'Signal Intensity',
            units: 'a.u.',
            comments: 'PEBA-7033 (PA12 75%)',
            parameters: ['PA12 75 wt%'],
            formula: '',
            designation: 'Y',
            values: peba7033,
            maskedRows: [],
          },
        ],
      },
    ],
  };

  const wb2: Workbook = {
    id: 'wb_cpmg',
    name: 'Book2',
    longName: 'CPMG 原始横向弛豫衰减与三指数拟合',
    folderId: 'fld_cpmg',
    activeSheetId: 'sh_cpmg',
    sheets: [
      {
        id: 'sh_cpmg',
        name: 'CPMG_Decay',
        columns: [
          {
            id: 'col_echo_t',
            shortName: 'A',
            longName: 'Echo Time t',
            units: 'ms',
            comments: 'CPMG τ = 0.06 ms',
            parameters: [],
            formula: '',
            designation: 'X',
            values: cpmgT,
            maskedRows: [],
          },
          {
            id: 'col_echo_raw',
            shortName: 'B',
            longName: 'Normalized Magnetization M(t)/M_0',
            units: '%',
            comments: 'Experimental CPMG Data',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: cpmgRaw,
            maskedRows: [],
          },
          {
            id: 'col_echo_fit',
            shortName: 'C',
            longName: 'ExpDec3 Fit Curve',
            units: '%',
            comments: 'Tri-Exponential Fit (R^2 = 0.9998)',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: cpmgFit,
            maskedRows: [],
          },
        ],
      },
      {
        id: 'sh_phase_stats',
        name: 'Phase_Stats',
        columns: [
          {
            id: 'col_grade_lbl',
            shortName: 'A',
            longName: 'PEBA Grade',
            units: '',
            comments: 'Sample Series',
            parameters: [],
            formula: '',
            designation: 'X',
            values: grades,
            maskedRows: [],
          },
          {
            id: 'col_f_rigid',
            shortName: 'B',
            longName: 'Rigid Hard Domain f_1',
            units: '%',
            comments: 'Rigid PA12 Fraction (f_1)',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: fRigid,
            maskedRows: [],
          },
          {
            id: 'col_f_rigid_err',
            shortName: 'C',
            longName: 'SD (f_1)',
            units: '%',
            comments: 'n = 5',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: fRigidErr,
            maskedRows: [],
          },
          {
            id: 'col_f_inter',
            shortName: 'D',
            longName: 'Interphase f_2',
            units: '%',
            comments: 'Constrained Interphase (f_2)',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: fInter,
            maskedRows: [],
          },
          {
            id: 'col_f_inter_err',
            shortName: 'E',
            longName: 'SD (f_2)',
            units: '%',
            comments: 'n = 5',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: fInterErr,
            maskedRows: [],
          },
          {
            id: 'col_f_mobile',
            shortName: 'F',
            longName: 'Mobile Soft Domain f_3',
            units: '%',
            comments: 'Mobile PTMO Soft Segment (f_3)',
            parameters: [],
            formula: '',
            designation: 'Y',
            values: fMobile,
            maskedRows: [],
          },
          {
            id: 'col_f_mobile_err',
            shortName: 'G',
            longName: 'SD (f_3)',
            units: '%',
            comments: 'n = 5',
            parameters: [],
            formula: '',
            designation: 'yEr',
            values: fMobileErr,
            maskedRows: [],
          },
        ],
      },
    ],
  };

  // Graph 1: Publication Log10 T2 Relaxation Spectrum with Multi-Peak Deconvolution
  const graph1: GraphPage = {
    id: 'gr_t2_deconv',
    name: 'Graph1',
    longName: 'PEBA-2533 低场核磁 T2 弛豫谱与多峰分峰拟合',
    folderId: 'fld_t2',
    journalPreset: 'acs',
    fontFamily: 'sans',
    baseFontSize: 13,
    widthPx: 740,
    heightPx: 530,
    dpi: 600,
    backgroundColor: '#ffffff',
    activeLayerId: 'ly_t2_1',
    layers: [
      {
        id: 'ly_t2_1',
        name: 'Layer 1 (Log10 T2 Deconvolution)',
        bounds: { left: 12, top: 8, width: 83, height: 79 },
        xAxis: makeDefaultAxis({
          title: 'Transverse Relaxation Time, T_2 (ms)',
          scale: 'log10',
          min: 0.02,
          max: 1500,
          minorTicks: 8,
          tickFormat: 'auto',
        }),
        yAxis: makeDefaultAxis({
          title: 'Relaxation Signal Amplitude (a.u.)',
          scale: 'linear',
          min: 0,
          max: 100,
          majorStep: 20,
          minorTicks: 1,
        }),
        curves: [
          {
            id: 'cv_pk1',
            name: 'Peak 1: Rigid PA12 (11.8%)',
            workbookId: 'wb_t2_inv',
            sheetId: 'sh_t2_main',
            xColId: 'col_t2_x',
            yColId: 'col_pk1',
            plotType: 'peak_fill',
            visible: true,
            color: '#2B8A3E',
            lineStyle: 'dash',
            lineWidth: 1.5,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.24,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
          {
            id: 'cv_pk2',
            name: 'Peak 2: Interphase (18.5%)',
            workbookId: 'wb_t2_inv',
            sheetId: 'sh_t2_main',
            xColId: 'col_t2_x',
            yColId: 'col_pk2',
            plotType: 'peak_fill',
            visible: true,
            color: '#E67700',
            lineStyle: 'dash',
            lineWidth: 1.5,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.24,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
          {
            id: 'cv_pk3',
            name: 'Peak 3: Soft PTMO (69.7%)',
            workbookId: 'wb_t2_inv',
            sheetId: 'sh_t2_main',
            xColId: 'col_t2_x',
            yColId: 'col_pk3',
            plotType: 'peak_fill',
            visible: true,
            color: '#1A56DB',
            lineStyle: 'dash',
            lineWidth: 1.5,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.22,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
          {
            id: 'cv_env',
            name: 'PEBA-2533 Cumulative Spectrum',
            workbookId: 'wb_t2_inv',
            sheetId: 'sh_t2_main',
            xColId: 'col_t2_x',
            yColId: 'col_peba2533',
            plotType: 'line_symbol',
            visible: true,
            color: '#111111',
            lineStyle: 'solid',
            lineWidth: 2.2,
            connectMode: 'smooth',
            symbolShape: 'circle',
            symbolHollow: true,
            symbolSize: 4.5,
            symbolSkip: 3,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
        ],
        legend: {
          visible: true,
          xPct: 4,
          yPct: 5,
          framed: true,
          shadow: false,
          backgroundColor: 'rgba(255,255,255,0.92)',
          fontSize: 11.5,
          columns: 1,
        },
        annotations: [
          {
            id: 'ann_ref_t21',
            type: 'refline',
            refAxis: 'vertical',
            dataX: 0.16,
            xPct: 20,
            yPct: 60,
            text: 'T_21 = 0.16 ms',
            color: '#2B8A3E',
            lineStyle: 'dot',
          },
          {
            id: 'ann_ref_t22',
            type: 'refline',
            refAxis: 'vertical',
            dataX: 3.2,
            xPct: 50,
            yPct: 50,
            text: 'T_22 = 3.2 ms',
            color: '#E67700',
            lineStyle: 'dot',
          },
          {
            id: 'ann_ref_t23',
            type: 'refline',
            refAxis: 'vertical',
            dataX: 64.0,
            xPct: 75,
            yPct: 12,
            text: 'T_23 = 64.0 ms',
            color: '#1A56DB',
            lineStyle: 'dot',
          },
        ],
      },
    ],
  };

  // Graph 2: Stacked Waterfall Spectra across PEBA Grades
  const graph2: GraphPage = {
    id: 'gr_t2_stacked',
    name: 'Graph2',
    longName: '不同嵌段比 PEBA 弹性体 T2 弛豫偏移堆叠对比谱',
    folderId: 'fld_t2',
    journalPreset: 'origin_classic',
    fontFamily: 'sans',
    baseFontSize: 13,
    widthPx: 720,
    heightPx: 540,
    dpi: 600,
    backgroundColor: '#ffffff',
    activeLayerId: 'ly_stack',
    layers: [
      {
        id: 'ly_stack',
        name: 'Layer 1 (Y-Offset Stacked)',
        bounds: { left: 12, top: 8, width: 83, height: 79 },
        xAxis: makeDefaultAxis({
          title: 'Relaxation Time, T_2 (ms)',
          scale: 'log10',
          min: 0.02,
          max: 1500,
          minorTicks: 8,
        }),
        yAxis: makeDefaultAxis({
          title: 'Stacked Signal Intensity (a.u., Offset)',
          scale: 'linear',
          min: -5,
          max: 215,
          majorStep: 50,
          minorTicks: 1,
        }),
        curves: [
          {
            id: 'st_2533',
            name: 'PEBA-2533 (Soft PTMO 80 wt%)',
            workbookId: 'wb_t2_inv',
            sheetId: 'sh_t2_main',
            xColId: 'col_t2_x',
            yColId: 'col_peba2533',
            plotType: 'stacked_offset',
            visible: true,
            color: '#1A56DB',
            lineStyle: 'solid',
            lineWidth: 2.2,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.1,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
          {
            id: 'st_4033',
            name: 'PEBA-4033 (Soft PTMO 53 wt%)',
            workbookId: 'wb_t2_inv',
            sheetId: 'sh_t2_main',
            xColId: 'col_t2_x',
            yColId: 'col_peba4033',
            plotType: 'stacked_offset',
            visible: true,
            color: '#0E9F6E',
            lineStyle: 'solid',
            lineWidth: 2.2,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.1,
            yOffset: 65,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
          {
            id: 'st_7033',
            name: 'PEBA-7033 (Rigid PA12 75 wt%)',
            workbookId: 'wb_t2_inv',
            sheetId: 'sh_t2_main',
            xColId: 'col_t2_x',
            yColId: 'col_peba7033',
            plotType: 'stacked_offset',
            visible: true,
            color: '#E6192E',
            lineStyle: 'solid',
            lineWidth: 2.2,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.1,
            yOffset: 130,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
        ],
        legend: {
          visible: true,
          xPct: 50,
          yPct: 5,
          framed: true,
          shadow: false,
          backgroundColor: 'rgba(255,255,255,0.92)',
          fontSize: 11.5,
          columns: 1,
        },
        annotations: [
          {
            id: 'ann_shift',
            type: 'text',
            xPct: 58,
            yPct: 26,
            text: '合成示意：峰位变化，物理归属待独立验证',
            color: '#374151',
            fontSize: 12,
            bold: true,
          },
        ],
      },
    ],
  };

  // Graph 3: CPMG Tri-Exponential Fit + Embedded Origin Stats Box + Inset Layer
  const graph3: GraphPage = {
    id: 'gr_cpmg_fit',
    name: 'Graph3',
    longName: 'CPMG 弛豫衰减三指数拟合与早期快衰减局部放大图',
    folderId: 'fld_cpmg',
    journalPreset: 'elsevier_serif',
    fontFamily: 'serif',
    baseFontSize: 13.5,
    widthPx: 740,
    heightPx: 540,
    dpi: 600,
    backgroundColor: '#ffffff',
    activeLayerId: 'ly_cpmg_main',
    layers: [
      {
        id: 'ly_cpmg_main',
        name: 'Layer 1 (Full CPMG Decay)',
        bounds: { left: 12, top: 8, width: 83, height: 79 },
        xAxis: makeDefaultAxis({
          title: 'CPMG Echo Time, t (ms)',
          scale: 'linear',
          min: 0,
          max: 180,
          majorStep: 30,
          minorTicks: 2,
        }),
        yAxis: makeDefaultAxis({
          title: 'Normalized Magnetization, M(t)/M_0 (%)',
          scale: 'linear',
          min: 0,
          max: 105,
          majorStep: 20,
          minorTicks: 1,
        }),
        curves: [
          {
            id: 'cv_cpmg_exp',
            name: 'Experimental CPMG Echoes',
            workbookId: 'wb_cpmg',
            sheetId: 'sh_cpmg',
            xColId: 'col_echo_t',
            yColId: 'col_echo_raw',
            plotType: 'scatter',
            visible: true,
            color: '#1F2937',
            lineStyle: 'solid',
            lineWidth: 1.5,
            connectMode: 'straight',
            symbolShape: 'square',
            symbolHollow: true,
            symbolSize: 5.5,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
          },
          {
            id: 'cv_cpmg_fit',
            name: 'ExpDec3 Nonlinear Fit',
            workbookId: 'wb_cpmg',
            sheetId: 'sh_cpmg',
            xColId: 'col_echo_t',
            yColId: 'col_echo_fit',
            plotType: 'line',
            visible: true,
            color: '#E6192E',
            lineStyle: 'solid',
            lineWidth: 2.2,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.2,
            isFittedCurve: true,
          },
        ],
        legend: {
          visible: true,
          xPct: 52,
          yPct: 4,
          framed: true,
          shadow: false,
          backgroundColor: 'rgba(255,255,255,0.95)',
          fontSize: 11.5,
          columns: 1,
        },
        annotations: [
          {
            id: 'ann_cpmg_table',
            type: 'fit_table',
            xPct: 52,
            yPct: 19,
            fitTableTitle: 'ExpDec3 合成参数（非拟合结果）',
            fitTableRows: [
              { label: 'Equation', value: 'y = y0 + Σ A_i·exp(-x/t_i)' },
              { label: 'Data', value: '合成数据，非实验测量' },
              { label: 'Status', value: '尚未执行拟合或误差估计' },
              { label: 'A1 / t1 (示意组分 1)', value: '16.2 / 0.22 ms' },
              { label: 'A2 / t2 (示意组分 2)', value: '24.8 / 3.40 ms' },
              { label: 'A3 / t3 (示意组分 3)', value: '58.5 / 58.0 ms' },
            ],
          },
        ],
      },
      {
        id: 'ly_cpmg_inset',
        name: 'Layer 2 (Inset: 0–6 ms Fast Decay)',
        isInset: true,
        bounds: { left: 21, top: 47, width: 32, height: 31 },
        zoomSourceRect: {
          enabled: true,
          xMin: 0,
          xMax: 6,
          yMin: 55,
          yMax: 102,
        },
        backgroundColor: '#ffffff',
        xAxis: makeDefaultAxis({
          title: 't (ms)',
          scale: 'linear',
          min: 0,
          max: 6,
          majorStep: 2,
          minorTicks: 1,
          lineWidth: 1.2,
        }),
        yAxis: makeDefaultAxis({
          title: 'M/M_0 (%)',
          scale: 'linear',
          min: 55,
          max: 102,
          majorStep: 15,
          minorTicks: 1,
          lineWidth: 1.2,
        }),
        curves: [
          {
            id: 'cv_in_exp',
            name: 'Raw',
            workbookId: 'wb_cpmg',
            sheetId: 'sh_cpmg',
            xColId: 'col_echo_t',
            yColId: 'col_echo_raw',
            plotType: 'scatter',
            visible: true,
            color: '#1F2937',
            lineStyle: 'solid',
            lineWidth: 1.2,
            connectMode: 'straight',
            symbolShape: 'square',
            symbolHollow: true,
            symbolSize: 4.2,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 4,
            errorBarLineWidth: 1,
          },
          {
            id: 'cv_in_fit',
            name: 'Fit',
            workbookId: 'wb_cpmg',
            sheetId: 'sh_cpmg',
            xColId: 'col_echo_t',
            yColId: 'col_echo_fit',
            plotType: 'line',
            visible: true,
            color: '#E6192E',
            lineStyle: 'solid',
            lineWidth: 1.8,
            connectMode: 'smooth',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 4,
            symbolSkip: 1,
            fillArea: false,
            fillOpacity: 0,
            yOffset: 0,
            errorBarCapWidth: 4,
            errorBarLineWidth: 1,
            isFittedCurve: true,
          },
        ],
        legend: {
          visible: false,
          xPct: 5,
          yPct: 5,
          framed: false,
          shadow: false,
          backgroundColor: 'transparent',
          fontSize: 10,
          columns: 1,
        },
        annotations: [],
      },
    ],
  };

  // Graph 4: Phase Fraction Grouped Column Chart with Error Bars
  const graph4: GraphPage = {
    id: 'gr_phase_bar',
    name: 'Graph4',
    longName: '合成组分比例与示意误差棒（非实验统计）',
    folderId: 'fld_cpmg',
    journalPreset: 'nature',
    fontFamily: 'sans',
    baseFontSize: 12.5,
    widthPx: 700,
    heightPx: 500,
    dpi: 600,
    backgroundColor: '#ffffff',
    activeLayerId: 'ly_bar',
    layers: [
      {
        id: 'ly_bar',
        name: 'Layer 1 (Grouped Columns + Error Bars)',
        bounds: { left: 12, top: 8, width: 82, height: 78 },
        xAxis: makeDefaultAxis({
          title: 'PEBA Block Copolymer Grade',
          scale: 'linear',
          min: -0.6,
          max: 3.6,
          majorStep: 1,
          minorTicks: 0,
          showOppositeLine: false,
          tickDir: 'out',
        }),
        yAxis: makeDefaultAxis({
          title: 'Proton Domain Fraction (%)',
          scale: 'linear',
          min: 0,
          max: 82,
          majorStep: 20,
          minorTicks: 1,
          showOppositeLine: false,
          tickDir: 'out',
        }),
        curves: [
          {
            id: 'bar_rigid',
            name: 'Rigid PA12 Hard Segment (f_1)',
            workbookId: 'wb_cpmg',
            sheetId: 'sh_phase_stats',
            xColId: 'col_grade_lbl',
            yColId: 'col_f_rigid',
            yErrColId: 'col_f_rigid_err',
            plotType: 'column',
            visible: true,
            color: '#3C5488',
            lineStyle: 'solid',
            lineWidth: 1.2,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.88,
            barWidthPct: 68,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.3,
          },
          {
            id: 'bar_inter',
            name: 'Constrained Interphase (f_2)',
            workbookId: 'wb_cpmg',
            sheetId: 'sh_phase_stats',
            xColId: 'col_grade_lbl',
            yColId: 'col_f_inter',
            yErrColId: 'col_f_inter_err',
            plotType: 'column',
            visible: true,
            color: '#00A087',
            lineStyle: 'solid',
            lineWidth: 1.2,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.88,
            barWidthPct: 68,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.3,
          },
          {
            id: 'bar_mobile',
            name: 'Mobile PTMO Soft Segment (f_3)',
            workbookId: 'wb_cpmg',
            sheetId: 'sh_phase_stats',
            xColId: 'col_grade_lbl',
            yColId: 'col_f_mobile',
            yErrColId: 'col_f_mobile_err',
            plotType: 'column',
            visible: true,
            color: '#E64B35',
            lineStyle: 'solid',
            lineWidth: 1.2,
            connectMode: 'straight',
            symbolShape: 'none',
            symbolHollow: false,
            symbolSize: 5,
            symbolSkip: 1,
            fillArea: true,
            fillOpacity: 0.88,
            barWidthPct: 68,
            yOffset: 0,
            errorBarCapWidth: 6,
            errorBarLineWidth: 1.3,
          },
        ],
        legend: {
          visible: true,
          xPct: 50,
          yPct: 4,
          framed: true,
          shadow: false,
          backgroundColor: 'rgba(255,255,255,0.92)',
          fontSize: 11,
          columns: 1,
        },
        annotations: [
          {
            id: 'sig_1',
            type: 'significance',
            xPct: 18,
            yPct: 12,
            dataX: 0,
            dataX2: 3,
            dataY: 75,
            text: '*** (p < 0.001)',
            color: '#111827',
          },
        ],
      },
    ],
  };

  // Matrix 1 + Graph 5: 2D T1-T2 Correlation Contour Heatmap
  const mRows = 42;
  const mCols = 42;
  const matValues: number[][] = [];
  for (let r = 0; r < mRows; r++) {
    // T1 log10 from 0.5 ms to 2000 ms
    const logT1 = -0.3 + (r / (mRows - 1)) * 3.6;
    const rowArr: number[] = [];
    for (let c = 0; c < mCols; c++) {
      // T2 log10 from 0.02 ms to 1000 ms
      const logT2 = -1.7 + (c / (mCols - 1)) * 4.7;
      // 3 spin populations in (T2, T1) space above parity T1 >= T2
      const spotSoft = 95 * Math.exp(-(((logT2 - 1.8) / 0.34) ** 2 + ((logT1 - 2.45) / 0.28) ** 2));
      const spotInter = 42 * Math.exp(-(((logT2 - 0.5) / 0.28) ** 2 + ((logT1 - 1.95) / 0.26) ** 2));
      const spotHard = 36 * Math.exp(-(((logT2 - -0.78) / 0.24) ** 2 + ((logT1 - 1.55) / 0.3) ** 2));
      rowArr.push(Number((spotSoft + spotInter + spotHard).toFixed(3)));
    }
    matValues.push(rowArr);
  }

  const matrix1: MatrixBook = {
    id: 'mat_t1t2',
    name: 'MBook1',
    longName: '2D IR-CPMG T1-T2 Correlation Matrix',
    folderId: 'fld_2d',
    xMin: 0.02,
    xMax: 1000,
    yMin: 0.5,
    yMax: 2000,
    xTitle: 'T_2 Relaxation Time (ms)',
    yTitle: 'T_1 Spin-Lattice Time (ms)',
    zTitle: 'Correlation Intensity (a.u.)',
    xScale: 'log10',
    yScale: 'log10',
    rows: mRows,
    cols: mCols,
    values: matValues,
    palette: 'viridis',
  };

  const graph5: GraphPage = {
    id: 'gr_2d_t1t2',
    name: 'Graph5',
    longName: 'PEBA-2533 二维核磁 T1-T2 相关等高线热力谱',
    folderId: 'fld_2d',
    journalPreset: 'acs',
    fontFamily: 'sans',
    baseFontSize: 13,
    widthPx: 700,
    heightPx: 540,
    dpi: 600,
    backgroundColor: '#ffffff',
    activeLayerId: 'ly_2d',
    layers: [
      {
        id: 'ly_2d',
        name: 'Layer 1 (2D T1-T2 Contour Map)',
        bounds: { left: 13, top: 8, width: 72, height: 79 },
        matrixSourceId: 'mat_t1t2',
        showContourLines: true,
        contourLevels: 10,
        xAxis: makeDefaultAxis({
          title: 'Transverse Relaxation Time, T_2 (ms)',
          scale: 'log10',
          min: 0.02,
          max: 1000,
          minorTicks: 8,
        }),
        yAxis: makeDefaultAxis({
          title: 'Longitudinal Relaxation Time, T_1 (ms)',
          scale: 'log10',
          min: 0.5,
          max: 2000,
          minorTicks: 8,
        }),
        curves: [],
        legend: {
          visible: false,
          xPct: 5,
          yPct: 5,
          framed: false,
          shadow: false,
          backgroundColor: 'transparent',
          fontSize: 11,
          columns: 1,
        },
        annotations: [
          {
            id: 'ann_2d_soft',
            type: 'text',
            xPct: 63,
            yPct: 20,
            text: '示意软段区（非实验归属）',
            color: '#ffffff',
            fontSize: 11.5,
            bold: true,
          },
          {
            id: 'ann_2d_hard',
            type: 'text',
            xPct: 12,
            yPct: 42,
            text: '示意刚性区（非实验归属）',
            color: '#ffffff',
            fontSize: 11,
            bold: true,
          },
        ],
      },
    ],
  };

  return {
    id: 'proj_peba_lfnmr',
    name: 'LF-NMR 合成演示（非实验数据）',
    folders: [
      { id: 'fld_t2', name: '01_T2弛豫反演与分峰', parentId: null, expanded: true },
      { id: 'fld_cpmg', name: '02_CPMG衰减拟合与微相统计', parentId: null, expanded: true },
      { id: 'fld_2d', name: '03_2D_T1_T2二维相关核磁', parentId: null, expanded: true },
    ],
    activeFolderId: 'fld_t2',
    workbooks: [wb1, wb2],
    graphs: [graph1, graph2, graph3, graph4, graph5],
    matrices: [matrix1],
    notes: [
      {
        id: 'note_lfnmr',
        name: 'Notes1',
        longName: 'LF-NMR 合成演示说明（归属仅示意）',
        folderId: 'fld_t2',
        createdAt: '2026-11-30',
        content: `### LF-NMR 合成演示（非实验数据）

本工程中的曲线、峰位、比例、误差棒和二维谱均由示例公式或预设数值构造，用于演示数据表、绘图与分析操作。它们不是用户原始文件的恢复结果，也不是任何材料的实验测量或拟合报告。

1. **组分归属仅示意**：刚性区、界面区和软段等名称用于展示标注方式，不能据此判定晶相、化学组成或自旋比例；真实归属需要独立实验依据。
2. **拟合需实际运行**：图中的 ExpDec3 表列出生成曲线所用的合成参数，不包含已计算的拟合优度或参数不确定度。可使用拟合工具重新计算。
3. **导入真实工程**：OPJU 目前只支持有证据的部分恢复，未确认值保留空位，图形默认样式会明确标注；完整兼容及保存回 OPJU 尚未实现。`,
      },
    ],
    openTabs: [
      { id: 'gr_t2_deconv', kind: 'graph' },
      { id: 'wb_t2_inv', kind: 'workbook' },
      { id: 'gr_cpmg_fit', kind: 'graph' },
      { id: 'gr_t2_stacked', kind: 'graph' },
      { id: 'gr_phase_bar', kind: 'graph' },
      { id: 'gr_2d_t1t2', kind: 'graph' },
    ],
    activeWindowId: 'gr_t2_deconv',
    splitSecondaryWindowId: 'wb_t2_inv',
  };
}

/* ==================== 2. TGA / DTG Double-Y Thermal Analysis Template ==================== */
export function buildTgaDscProject(): OriginProject {
  const temps: number[] = [];
  const weightPct: number[] = [];
  const dtgRate: number[] = [];

  for (let T = 40; T <= 650; T += 5) {
    temps.push(T);
    // Two-stage thermal degradation (soft segment ~392 °C, PA12 hard segment ~456 °C)
    const step1 = 58 / (1 + Math.exp((T - 392) / 14));
    const step2 = 39.5 / (1 + Math.exp((T - 456) / 12));
    const w = 2.5 + step1 + step2;
    weightPct.push(Number(w.toFixed(3)));
  }
  for (let i = 0; i < temps.length; i++) {
    const prev = Math.max(0, i - 1);
    const next = Math.min(temps.length - 1, i + 1);
    const deriv = -((weightPct[next] - weightPct[prev]) / (temps[next] - temps[prev]));
    dtgRate.push(Number(deriv.toFixed(4)));
  }

  return {
    id: 'proj_tga_dtg',
    name: 'TGA-DTG 合成演示（非实验数据）',
    folders: [{ id: 'fld_th', name: 'TGA_DTG_Thermal', parentId: null, expanded: true }],
    activeFolderId: 'fld_th',
    workbooks: [
      {
        id: 'wb_tga',
        name: 'TGA_Data',
        longName: 'N2 气氛热失重与微商热重 (TGA-DTG)',
        folderId: 'fld_th',
        activeSheetId: 'sh_tga',
        sheets: [
          {
            id: 'sh_tga',
            name: 'Sheet1',
            columns: [
              {
                id: 'c_temp',
                shortName: 'A',
                longName: 'Temperature',
                units: '°C',
                comments: '10 °C/min, N_2',
                parameters: [],
                formula: '',
                designation: 'X',
                values: temps,
                maskedRows: [],
              },
              {
                id: 'c_wt',
                shortName: 'B',
                longName: 'Weight',
                units: '%',
                comments: 'TGA Mass Remaining',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: weightPct,
                maskedRows: [],
              },
              {
                id: 'c_dtg',
                shortName: 'C',
                longName: 'Deriv. Weight',
                units: '%/°C',
                comments: 'DTG Rate (-dW/dT)',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: dtgRate,
                maskedRows: [],
              },
            ],
          },
        ],
      },
    ],
    graphs: [
      {
        id: 'gr_tga_doubley',
        name: 'Graph1',
        longName: 'TGA / DTG 双 Y 轴热分解动力学特征图',
        folderId: 'fld_th',
        journalPreset: 'origin_classic',
        fontFamily: 'sans',
        baseFontSize: 13,
        widthPx: 740,
        heightPx: 530,
        dpi: 600,
        backgroundColor: '#ffffff',
        activeLayerId: 'ly_tga',
        layers: [
          {
            id: 'ly_tga',
            name: 'Layer 1 (Double-Y TGA/DTG)',
            bounds: { left: 12, top: 8, width: 76, height: 79 },
            xAxis: makeDefaultAxis({
              title: 'Temperature (°C)',
              scale: 'linear',
              min: 50,
              max: 650,
              majorStep: 100,
              minorTicks: 1,
            }),
            yAxis: makeDefaultAxis({
              title: 'Weight (%)',
              scale: 'linear',
              min: 0,
              max: 105,
              majorStep: 20,
              minorTicks: 1,
              color: '#111111',
              showOppositeLine: false,
            }),
            y2Axis: makeDefaultAxis({
              title: 'Deriv. Weight (-dW/dT, %/°C)',
              scale: 'linear',
              min: 0,
              max: 1.5,
              majorStep: 0.3,
              minorTicks: 1,
              color: '#1A56DB',
              showOppositeLine: false,
            }),
            curves: [
              {
                id: 'cv_tga',
                name: 'TGA Weight (%)',
                workbookId: 'wb_tga',
                sheetId: 'sh_tga',
                xColId: 'c_temp',
                yColId: 'c_wt',
                useRightY: false,
                plotType: 'line',
                visible: true,
                color: '#111111',
                lineStyle: 'solid',
                lineWidth: 2.3,
                connectMode: 'smooth',
                symbolShape: 'none',
                symbolHollow: false,
                symbolSize: 5,
                symbolSkip: 1,
                fillArea: false,
                fillOpacity: 0,
                yOffset: 0,
                errorBarCapWidth: 6,
                errorBarLineWidth: 1.2,
              },
              {
                id: 'cv_dtg',
                name: 'DTG (-dW/dT, Right Axis)',
                workbookId: 'wb_tga',
                sheetId: 'sh_tga',
                xColId: 'c_temp',
                yColId: 'c_dtg',
                useRightY: true,
                plotType: 'line',
                visible: true,
                color: '#1A56DB',
                lineStyle: 'dash',
                lineWidth: 2.1,
                connectMode: 'smooth',
                symbolShape: 'none',
                symbolHollow: false,
                symbolSize: 5,
                symbolSkip: 1,
                fillArea: true,
                fillOpacity: 0.12,
                yOffset: 0,
                errorBarCapWidth: 6,
                errorBarLineWidth: 1.2,
              },
            ],
            legend: {
              visible: true,
              xPct: 5,
              yPct: 68,
              framed: true,
              shadow: false,
              backgroundColor: 'rgba(255,255,255,0.92)',
              fontSize: 11.5,
              columns: 1,
            },
            annotations: [
              {
                id: 'ann_tmax1',
                type: 'refline',
                refAxis: 'vertical',
                dataX: 392,
                xPct: 55,
                yPct: 20,
                text: 'T_max1 = 392 °C',
                color: '#1A56DB',
                lineStyle: 'dot',
              },
              {
                id: 'ann_tmax2',
                type: 'refline',
                refAxis: 'vertical',
                dataX: 456,
                xPct: 68,
                yPct: 32,
                text: 'T_max2 = 456 °C',
                color: '#E6192E',
                lineStyle: 'dot',
              },
            ],
          },
        ],
      },
    ],
    matrices: [],
    notes: [],
    openTabs: [
      { id: 'gr_tga_doubley', kind: 'graph' },
      { id: 'wb_tga', kind: 'workbook' },
    ],
    activeWindowId: 'gr_tga_doubley',
    splitSecondaryWindowId: 'wb_tga',
  };
}

/* ==================== 3. FTIR Spectroscopy Reversed Wavenumber Template ==================== */
export function buildFtirSpectraProject(): OriginProject {
  const wn: number[] = [];
  for (let w = 650; w <= 3650; w += 15) wn.push(w);

  const lorentz = (x: number, xc: number, g: number, a: number) =>
    a / (1 + ((x - xc) / g) ** 2);

  const neatSpec = wn.map((w) =>
    Number(
      (
        lorentz(w, 3308, 42, 0.42) + // N-H stretch
        lorentz(w, 2922, 35, 0.58) + // C-H asym
        lorentz(w, 2854, 30, 0.46) + // C-H sym
        lorentz(w, 1734, 18, 0.52) + // Ester C=O
        lorentz(w, 1638, 20, 0.68) + // Amide I C=O
        lorentz(w, 1542, 22, 0.45) + // Amide II N-H
        lorentz(w, 1106, 36, 0.85) // C-O-C ether stretch
      ).toFixed(4)
    )
  );

  const agedSpec = wn.map((w) =>
    Number(
      (
        lorentz(w, 3304, 48, 0.46) +
        lorentz(w, 2922, 35, 0.54) +
        lorentz(w, 2854, 30, 0.42) +
        lorentz(w, 1732, 22, 0.78) + // Carbonyl index increases after thermo-oxidation!
        lorentz(w, 1638, 21, 0.66) +
        lorentz(w, 1542, 22, 0.43) +
        lorentz(w, 1106, 38, 0.64)
      ).toFixed(4)
    )
  );

  return {
    id: 'proj_ftir',
    name: 'ATR-FTIR 合成演示（非实验数据）',
    folders: [{ id: 'fld_ftir', name: 'ATR_FTIR_Spectra', parentId: null, expanded: true }],
    activeFolderId: 'fld_ftir',
    workbooks: [
      {
        id: 'wb_ftir',
        name: 'FTIR_Book',
        longName: 'ATR-FTIR 老化前后特征吸收峰对比',
        folderId: 'fld_ftir',
        activeSheetId: 'sh_ftir',
        sheets: [
          {
            id: 'sh_ftir',
            name: 'Absorbance',
            columns: [
              {
                id: 'c_wn',
                shortName: 'A',
                longName: 'Wavenumber',
                units: 'cm^-1',
                comments: 'ATR-FTIR 4 cm^-1 res',
                parameters: [],
                formula: '',
                designation: 'X',
                values: wn,
                maskedRows: [],
              },
              {
                id: 'c_ftir_0',
                shortName: 'B',
                longName: 'Absorbance',
                units: 'a.u.',
                comments: 'Unaged Pristine PEBA',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: neatSpec,
                maskedRows: [],
              },
              {
                id: 'c_ftir_1',
                shortName: 'C',
                longName: 'Absorbance',
                units: 'a.u.',
                comments: 'Thermo-Oxidized 120 °C / 72 h',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: agedSpec,
                maskedRows: [],
              },
            ],
          },
        ],
      },
    ],
    graphs: [
      {
        id: 'gr_ftir',
        name: 'Graph1',
        longName: 'ATR-FTIR 反向波数堆叠谱（含 C=O 羰基区局部放大插图）',
        folderId: 'fld_ftir',
        journalPreset: 'acs',
        fontFamily: 'sans',
        baseFontSize: 13,
        widthPx: 740,
        heightPx: 530,
        dpi: 600,
        backgroundColor: '#ffffff',
        activeLayerId: 'ly_ftir_main',
        layers: [
          {
            id: 'ly_ftir_main',
            name: 'Layer 1 (Reversed Wavenumber 3650→650 cm⁻¹)',
            bounds: { left: 11, top: 8, width: 84, height: 79 },
            xAxis: makeDefaultAxis({
              title: 'Wavenumber (cm^-1)',
              scale: 'linear',
              min: 650,
              max: 3650,
              majorStep: 500,
              minorTicks: 4,
              reversed: true, // Standard FTIR reversed high-to-low wavenumber axis!
            }),
            yAxis: makeDefaultAxis({
              title: 'Normalized Absorbance (a.u.)',
              scale: 'linear',
              min: -0.05,
              max: 1.9,
              majorStep: 0.5,
              minorTicks: 1,
            }),
            curves: [
              {
                id: 'cv_ftir_0',
                name: 'Pristine PEBA',
                workbookId: 'wb_ftir',
                sheetId: 'sh_ftir',
                xColId: 'c_wn',
                yColId: 'c_ftir_0',
                plotType: 'stacked_offset',
                visible: true,
                color: '#0C4A6E',
                lineStyle: 'solid',
                lineWidth: 2.0,
                connectMode: 'smooth',
                symbolShape: 'none',
                symbolHollow: false,
                symbolSize: 5,
                symbolSkip: 1,
                fillArea: false,
                fillOpacity: 0,
                yOffset: 0,
                errorBarCapWidth: 6,
                errorBarLineWidth: 1.2,
              },
              {
                id: 'cv_ftir_1',
                name: 'Aged 120 °C / 72 h',
                workbookId: 'wb_ftir',
                sheetId: 'sh_ftir',
                xColId: 'c_wn',
                yColId: 'c_ftir_1',
                plotType: 'stacked_offset',
                visible: true,
                color: '#C92A2A',
                lineStyle: 'solid',
                lineWidth: 2.0,
                connectMode: 'smooth',
                symbolShape: 'none',
                symbolHollow: false,
                symbolSize: 5,
                symbolSkip: 1,
                fillArea: false,
                fillOpacity: 0,
                yOffset: 0.85,
                errorBarCapWidth: 6,
                errorBarLineWidth: 1.2,
              },
            ],
            legend: {
              visible: true,
              xPct: 4,
              yPct: 5,
              framed: true,
              shadow: false,
              backgroundColor: 'rgba(255,255,255,0.92)',
              fontSize: 11.5,
              columns: 1,
            },
            annotations: [
              {
                id: 'ft_nh',
                type: 'refline',
                refAxis: 'vertical',
                dataX: 3308,
                xPct: 12,
                yPct: 24,
                text: 'ν(N-H) 3308',
                color: '#4B5563',
                lineStyle: 'dot',
              },
              {
                id: 'ft_co',
                type: 'refline',
                refAxis: 'vertical',
                dataX: 1734,
                xPct: 60,
                yPct: 14,
                text: 'ν(C=O) 1734',
                color: '#C92A2A',
                lineStyle: 'dot',
              },
              {
                id: 'ft_coc',
                type: 'refline',
                refAxis: 'vertical',
                dataX: 1106,
                xPct: 84,
                yPct: 14,
                text: 'ν(C-O-C) 1106',
                color: '#0C4A6E',
                lineStyle: 'dot',
              },
            ],
          },
        ],
      },
    ],
    matrices: [],
    notes: [],
    openTabs: [
      { id: 'gr_ftir', kind: 'graph' },
      { id: 'wb_ftir', kind: 'workbook' },
    ],
    activeWindowId: 'gr_ftir',
    splitSecondaryWindowId: 'wb_ftir',
  };
}

/* ==================== 4. Polymer Stress-Strain Tensile Template ==================== */
export function buildStressStrainProject(): OriginProject {
  const strain: number[] = [];
  for (let e = 0; e <= 500; e += 10) strain.push(e);

  const curveModel = (e: number, E0: number, sigmaY: number, strainHard: number) =>
    sigmaY * (1 - Math.exp((-E0 * e) / Math.max(sigmaY, 1))) + strainHard * (e / 100) ** 1.35;

  const s2533 = strain.map((e) => Number(curveModel(e, 0.28, 5.2, 2.4).toFixed(3)));
  const s4033 = strain.map((e) => Number(curveModel(e, 0.85, 11.5, 3.3).toFixed(3)));
  const s7033 = strain.map((e) => Number(curveModel(e, 2.6, 26.0, 4.1).toFixed(3)));

  return {
    id: 'proj_tensile',
    name: '应力-应变合成演示（非实验数据）',
    folders: [{ id: 'fld_mech', name: 'Tensile_Mechanics', parentId: null, expanded: true }],
    activeFolderId: 'fld_mech',
    workbooks: [
      {
        id: 'wb_mech',
        name: 'Tensile_Book',
        longName: 'ISO 527 单轴拉伸应力-应变曲线',
        folderId: 'fld_mech',
        activeSheetId: 'sh_mech',
        sheets: [
          {
            id: 'sh_mech',
            name: 'Stress_Strain',
            columns: [
              {
                id: 'c_strain',
                shortName: 'A',
                longName: 'Engineering Strain ε',
                units: '%',
                comments: 'Crosshead 50 mm/min',
                parameters: [],
                formula: '',
                designation: 'X',
                values: strain,
                maskedRows: [],
              },
              {
                id: 'c_s2533',
                shortName: 'B',
                longName: 'Engineering Stress σ',
                units: 'MPa',
                comments: 'PEBA-2533 (Shore 25D)',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: s2533,
                maskedRows: [],
              },
              {
                id: 'c_s4033',
                shortName: 'C',
                longName: 'Engineering Stress σ',
                units: 'MPa',
                comments: 'PEBA-4033 (Shore 40D)',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: s4033,
                maskedRows: [],
              },
              {
                id: 'c_s7033',
                shortName: 'D',
                longName: 'Engineering Stress σ',
                units: 'MPa',
                comments: 'PEBA-7033 (Shore 69D)',
                parameters: [],
                formula: '',
                designation: 'Y',
                values: s7033,
                maskedRows: [],
              },
            ],
          },
        ],
      },
    ],
    graphs: [
      {
        id: 'gr_mech',
        name: 'Graph1',
        longName: '不同硬度等级 PEBA 单轴拉伸应力-应变典型曲线',
        folderId: 'fld_mech',
        journalPreset: 'science',
        fontFamily: 'sans',
        baseFontSize: 13,
        widthPx: 720,
        heightPx: 525,
        dpi: 600,
        backgroundColor: '#ffffff',
        activeLayerId: 'ly_mech',
        layers: [
          {
            id: 'ly_mech',
            name: 'Layer 1 (Stress-Strain)',
            bounds: { left: 12, top: 8, width: 83, height: 79 },
            xAxis: makeDefaultAxis({
              title: 'Engineering Strain, ε (%)',
              scale: 'linear',
              min: 0,
              max: 520,
              majorStep: 100,
              minorTicks: 1,
            }),
            yAxis: makeDefaultAxis({
              title: 'Engineering Stress, σ (MPa)',
              scale: 'linear',
              min: 0,
              max: 65,
              majorStep: 15,
              minorTicks: 2,
            }),
            curves: [
              {
                id: 'cv_m7033',
                name: 'PEBA-7033 (Shore 69D)',
                workbookId: 'wb_mech',
                sheetId: 'sh_mech',
                xColId: 'c_strain',
                yColId: 'c_s7033',
                plotType: 'line_symbol',
                visible: true,
                color: '#EE0000',
                lineStyle: 'solid',
                lineWidth: 2.1,
                connectMode: 'smooth',
                symbolShape: 'square',
                symbolHollow: false,
                symbolSize: 5,
                symbolSkip: 5,
                fillArea: false,
                fillOpacity: 0,
                yOffset: 0,
                errorBarCapWidth: 6,
                errorBarLineWidth: 1.2,
              },
              {
                id: 'cv_m4033',
                name: 'PEBA-4033 (Shore 40D)',
                workbookId: 'wb_mech',
                sheetId: 'sh_mech',
                xColId: 'c_strain',
                yColId: 'c_s4033',
                plotType: 'line_symbol',
                visible: true,
                color: '#3B4992',
                lineStyle: 'solid',
                lineWidth: 2.1,
                connectMode: 'smooth',
                symbolShape: 'circle',
                symbolHollow: false,
                symbolSize: 5,
                symbolSkip: 5,
                fillArea: false,
                fillOpacity: 0,
                yOffset: 0,
                errorBarCapWidth: 6,
                errorBarLineWidth: 1.2,
              },
              {
                id: 'cv_m2533',
                name: 'PEBA-2533 (Shore 25D)',
                workbookId: 'wb_mech',
                sheetId: 'sh_mech',
                xColId: 'c_strain',
                yColId: 'c_s2533',
                plotType: 'line_symbol',
                visible: true,
                color: '#008B45',
                lineStyle: 'solid',
                lineWidth: 2.1,
                connectMode: 'smooth',
                symbolShape: 'triangle_up',
                symbolHollow: false,
                symbolSize: 5.5,
                symbolSkip: 5,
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
      { id: 'gr_mech', kind: 'graph' },
      { id: 'wb_mech', kind: 'workbook' },
    ],
    activeWindowId: 'gr_mech',
    splitSecondaryWindowId: 'wb_mech',
  };
}

export const SCIENTIFIC_TEMPLATES: ScientificTemplateMeta[] = [
  {
    id: 'peba_lfnmr',
    name: 'PEBA 低场核磁 (LF-NMR)',
    badge: '合成演示',
    description: '非实验数据；示意 Log10 T₂ 分峰、CPMG 三指数衰减、堆叠谱与二维图，组分归属仅供演示',
    build: buildPebaLfNmrProject,
  },
  {
    id: 'tga_dtg',
    name: 'TGA / DTG 双 Y 轴热重',
    badge: '双 Y 轴',
    description: '合成演示，非实验数据；左右独立 Y 轴展示热失重与 DTG',
    build: buildTgaDscProject,
  },
  {
    id: 'ftir_spectra',
    name: 'ATR-FTIR 红外反向波数谱',
    badge: '反向轴+堆叠',
    description: '合成演示，非实验数据；反向波数轴、偏移谱与示意峰归属',
    build: buildFtirSpectraProject,
  },
  {
    id: 'stress_strain',
    name: '高分子拉伸应力-应变曲线',
    badge: '点线+力学',
    description: '合成演示，非实验数据；应力-应变点线图，不代表材料实测性能或期刊认证',
    build: buildStressStrainProject,
  },
];
