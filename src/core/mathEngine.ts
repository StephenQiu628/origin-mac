import type { DataColumn, FitTableRow, Worksheet } from '../types/origin';

export type BuiltinFitModelId =
  | 'Linear'
  | 'Poly2'
  | 'Poly3'
  | 'ExpDec1'
  | 'ExpDec2'
  | 'ExpDec3'
  | 'Gauss'
  | 'Lorentz'
  | 'Boltzmann'
  | 'Allometric1'
  | 'Custom';

export interface FitParameterDef {
  name: string;
  label: string;
  initial?: number;
  fixed?: boolean;
}

export interface FitModelSpec {
  id: BuiltinFitModelId;
  name: string;
  category: string;
  equationDisplay: string;
  params: string[];
  evaluate: (x: number, p: number[], customExpr?: string) => number;
  guessInitial: (xs: number[], ys: number[]) => number[];
}

function safeEvalCustom(x: number, p: number[], expr: string): number {
  try {
    // Support p1, p2, p3, a, b, c, y0, A1, t1, xc, w and standard Math functions
    const [a = 1, b = 1, c = 0, d = 1] = p;
    const fn = new Function(
      'x',
      'a',
      'b',
      'c',
      'd',
      'sin',
      'cos',
      'tan',
      'exp',
      'ln',
      'log10',
      'sqrt',
      'abs',
      'pow',
      'PI',
      `"use strict"; return (${expr.replace(/\^/g, '**')});`
    );
    const val = Number(
      fn(
        x,
        a,
        b,
        c,
        d,
        Math.sin,
        Math.cos,
        Math.tan,
        Math.exp,
        Math.log,
        Math.log10,
        Math.sqrt,
        Math.abs,
        Math.pow,
        Math.PI
      )
    );
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export const FIT_MODELS: Record<BuiltinFitModelId, FitModelSpec> = {
  Linear: {
    id: 'Linear',
    name: 'Linear (线性回归 y = a + b·x)',
    category: 'Polynomial',
    equationDisplay: 'y = a + b·x',
    params: ['a', 'b'],
    evaluate: (x, [a, b]) => a + b * x,
    guessInitial: (xs, ys) => {
      const n = xs.length;
      if (n < 2) return [0, 1];
      const mx = xs.reduce((s, v) => s + v, 0) / n;
      const my = ys.reduce((s, v) => s + v, 0) / n;
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i++) {
        num += (xs[i] - mx) * (ys[i] - my);
        den += (xs[i] - mx) ** 2;
      }
      const b = den > 1e-15 ? num / den : 0;
      return [my - b * mx, b];
    },
  },
  Poly2: {
    id: 'Poly2',
    name: 'Polynomial Order 2 (二次多项式)',
    category: 'Polynomial',
    equationDisplay: 'y = B0 + B1·x + B2·x²',
    params: ['B0', 'B1', 'B2'],
    evaluate: (x, [b0, b1, b2]) => b0 + b1 * x + b2 * x * x,
    guessInitial: (xs, ys) => {
      const [a, b] = FIT_MODELS.Linear.guessInitial(xs, ys);
      return [a, b, 0];
    },
  },
  Poly3: {
    id: 'Poly3',
    name: 'Polynomial Order 3 (三次多项式)',
    category: 'Polynomial',
    equationDisplay: 'y = B0 + B1·x + B2·x² + B3·x³',
    params: ['B0', 'B1', 'B2', 'B3'],
    evaluate: (x, [b0, b1, b2, b3]) => b0 + b1 * x + b2 * x * x + b3 * x * x * x,
    guessInitial: (xs, ys) => {
      const [a, b] = FIT_MODELS.Linear.guessInitial(xs, ys);
      return [a, b, 0, 0];
    },
  },
  ExpDec1: {
    id: 'ExpDec1',
    name: 'ExpDec1 (单指数弛豫衰减)',
    category: 'Exponential / LF-NMR',
    equationDisplay: 'y = y0 + A1·exp(-x / t1)',
    params: ['y0', 'A1', 't1'],
    evaluate: (x, [y0, A1, t1]) => y0 + A1 * Math.exp(-x / Math.max(Math.abs(t1), 1e-9)),
    guessInitial: (xs, ys) => {
      const yMin = Math.min(...ys);
      const yMax = Math.max(...ys);
      const spanX = Math.max(xs[xs.length - 1] - xs[0], 1e-3);
      return [yMin, Math.max(yMax - yMin, 1e-3), spanX * 0.25];
    },
  },
  ExpDec2: {
    id: 'ExpDec2',
    name: 'ExpDec2 (双指数弛豫衰减 — 软硬段双相)',
    category: 'Exponential / LF-NMR',
    equationDisplay: 'y = y0 + A1·exp(-x/t1) + A2·exp(-x/t2)',
    params: ['y0', 'A1', 't1', 'A2', 't2'],
    evaluate: (x, [y0, A1, t1, A2, t2]) =>
      y0 +
      A1 * Math.exp(-x / Math.max(Math.abs(t1), 1e-9)) +
      A2 * Math.exp(-x / Math.max(Math.abs(t2), 1e-9)),
    guessInitial: (xs, ys) => {
      const yMin = Math.min(...ys);
      const amp = Math.max(Math.max(...ys) - yMin, 1e-3);
      const spanX = Math.max(xs[xs.length - 1] - xs[0], 1e-3);
      return [yMin, amp * 0.45, spanX * 0.06, amp * 0.55, spanX * 0.38];
    },
  },
  ExpDec3: {
    id: 'ExpDec3',
    name: 'ExpDec3 (三指数弛豫衰减 — 结晶/界面/无定形三相)',
    category: 'Exponential / LF-NMR',
    equationDisplay: 'y = y0 + A1·exp(-x/t1) + A2·exp(-x/t2) + A3·exp(-x/t3)',
    params: ['y0', 'A1', 't1', 'A2', 't2', 'A3', 't3'],
    evaluate: (x, [y0, A1, t1, A2, t2, A3, t3]) =>
      y0 +
      A1 * Math.exp(-x / Math.max(Math.abs(t1), 1e-9)) +
      A2 * Math.exp(-x / Math.max(Math.abs(t2), 1e-9)) +
      A3 * Math.exp(-x / Math.max(Math.abs(t3), 1e-9)),
    guessInitial: (xs, ys) => {
      const yMin = Math.min(...ys);
      const amp = Math.max(Math.max(...ys) - yMin, 1e-3);
      const spanX = Math.max(xs[xs.length - 1] - xs[0], 1e-3);
      return [yMin, amp * 0.25, spanX * 0.02, amp * 0.3, spanX * 0.12, amp * 0.45, spanX * 0.45];
    },
  },
  Gauss: {
    id: 'Gauss',
    name: 'Gauss (Origin 标准面积型高斯峰)',
    category: 'Spectroscopy / Peak',
    equationDisplay: 'y = y0 + (A/(w·√(π/2)))·exp(-2·((x-xc)/w)²)',
    params: ['y0', 'xc', 'w', 'A'],
    evaluate: (x, [y0, xc, w, A]) => {
      const ww = Math.max(Math.abs(w), 1e-9);
      return y0 + (A / (ww * Math.sqrt(Math.PI / 2))) * Math.exp((-2 * (x - xc) ** 2) / (ww * ww));
    },
    guessInitial: (xs, ys) => {
      const y0 = Math.min(...ys);
      let maxIdx = 0;
      for (let i = 1; i < ys.length; i++) if (ys[i] > ys[maxIdx]) maxIdx = i;
      const height = Math.max(ys[maxIdx] - y0, 1e-3);
      const w = Math.max((xs[xs.length - 1] - xs[0]) * 0.15, 1e-4);
      const A = height * w * Math.sqrt(Math.PI / 2);
      return [y0, xs[maxIdx], w, A];
    },
  },
  Lorentz: {
    id: 'Lorentz',
    name: 'Lorentz (洛伦兹谱峰函数)',
    category: 'Spectroscopy / Peak',
    equationDisplay: 'y = y0 + (2·A/π)·(w / (4·(x-xc)² + w²))',
    params: ['y0', 'xc', 'w', 'A'],
    evaluate: (x, [y0, xc, w, A]) => {
      const ww = Math.max(Math.abs(w), 1e-9);
      return y0 + ((2 * A) / Math.PI) * (ww / (4 * (x - xc) ** 2 + ww * ww));
    },
    guessInitial: (xs, ys) => FIT_MODELS.Gauss.guessInitial(xs, ys),
  },
  Boltzmann: {
    id: 'Boltzmann',
    name: 'Boltzmann (S 型台阶跃迁 / DSC Tg 转变)',
    category: 'Thermal / Sigmoidal',
    equationDisplay: 'y = A2 + (A1 - A2) / (1 + exp((x - x0)/dx))',
    params: ['A1', 'A2', 'x0', 'dx'],
    evaluate: (x, [A1, A2, x0, dx]) =>
      A2 + (A1 - A2) / (1 + Math.exp((x - x0) / Math.max(Math.abs(dx), 1e-6))),
    guessInitial: (xs, ys) => {
      const A1 = ys[0] ?? 0;
      const A2 = ys[ys.length - 1] ?? 1;
      const x0 = 0.5 * (xs[0] + xs[xs.length - 1]);
      const dx = Math.max((xs[xs.length - 1] - xs[0]) * 0.08, 1e-3);
      return [A1, A2, x0, dx];
    },
  },
  Allometric1: {
    id: 'Allometric1',
    name: 'Allometric1 (幂律标度 y = a·x^b)',
    category: 'Power / Rheology',
    equationDisplay: 'y = a · x^b',
    params: ['a', 'b'],
    evaluate: (x, [a, b]) => (x > 0 ? a * Math.pow(x, b) : 0),
    guessInitial: () => [1, 0.5],
  },
  Custom: {
    id: 'Custom',
    name: 'Custom Formula (自定义公式 a, b, c, x)',
    category: 'User Defined',
    equationDisplay: 'y = f(x; a, b, c)',
    params: ['a', 'b', 'c'],
    evaluate: (x, p, expr) => safeEvalCustom(x, p, expr || 'a * exp(-b * x) + c'),
    guessInitial: () => [1, 0.1, 0],
  },
};

export interface NonlinearFitResult {
  converged: boolean;
  iterations: number;
  modelName: string;
  equation: string;
  paramNames: string[];
  params: number[];
  stdErrors: number[];
  rSquare: number;
  adjRSquare: number;
  rss: number;
  reducedChiSq: number;
  dof: number;
  fittedX: number[];
  fittedY: number[];
  residuals: number[];
  summaryTableRows: FitTableRow[];
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-15) continue;
    for (let j = col; j <= n; j++) M[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => (Number.isFinite(row[n]) ? row[n] : 0));
}

function invertSymmetricMatrix(A: number[][]): number[][] {
  const n = A.length;
  const inv: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  for (let i = 0; i < n; i++) {
    const e = Array(n).fill(0);
    e[i] = 1;
    const col = solveLinearSystem(
      A.map((r) => [...r]),
      e
    );
    for (let r = 0; r < n; r++) inv[r][i] = col[r];
  }
  return inv;
}

export function formatSciNumber(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return '--';
  const av = Math.abs(v);
  if (av === 0) return '0';
  if (av >= 1e4 || av < 1e-3) return v.toExponential(digits - 1);
  return Number(v.toPrecision(digits)).toString();
}

export function runLevenbergMarquardtFit(
  rawXs: number[],
  rawYs: number[],
  modelId: BuiltinFitModelId,
  options?: {
    initialParams?: number[];
    fixedMask?: boolean[];
    customExpr?: string;
    logSpaceSample?: boolean;
    maxIter?: number;
  }
): NonlinearFitResult {
  const spec = FIT_MODELS[modelId];
  const n = rawXs.length;
  const pCount = spec.params.length;
  const p = options?.initialParams
    ? [...options.initialParams]
    : spec.guessInitial(rawXs, rawYs);
  const fixed = options?.fixedMask ?? Array(pCount).fill(false);
  const maxIter = options?.maxIter ?? 120;
  const customExpr = options?.customExpr;

  const evalAt = (x: number, params: number[]) => spec.evaluate(x, params, customExpr);

  let lambda = 1e-3;
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const diff = rawYs[i] - evalAt(rawXs[i], p);
    rss += diff * diff;
  }

  let iter = 0;
  let converged = false;

  for (iter = 1; iter <= maxIter; iter++) {
    const J: number[][] = Array.from({ length: n }, () => Array(pCount).fill(0));
    const res: number[] = Array(n).fill(0);

    for (let i = 0; i < n; i++) {
      const f0 = evalAt(rawXs[i], p);
      res[i] = rawYs[i] - f0;
      for (let j = 0; j < pCount; j++) {
        if (fixed[j]) {
          J[i][j] = 0;
          continue;
        }
        const h = Math.max(Math.abs(p[j]) * 1e-6, 1e-8);
        const pPlus = [...p];
        pPlus[j] += h;
        const pMinus = [...p];
        pMinus[j] -= h;
        J[i][j] = (evalAt(rawXs[i], pPlus) - evalAt(rawXs[i], pMinus)) / (2 * h);
      }
    }

    const JTJ: number[][] = Array.from({ length: pCount }, () => Array(pCount).fill(0));
    const JTr: number[] = Array(pCount).fill(0);

    for (let j = 0; j < pCount; j++) {
      for (let k = 0; k < pCount; k++) {
        let sum = 0;
        for (let i = 0; i < n; i++) sum += J[i][j] * J[i][k];
        JTJ[j][k] = sum;
      }
      let rSum = 0;
      for (let i = 0; i < n; i++) rSum += J[i][j] * res[i];
      JTr[j] = rSum;
    }

    const damped = JTJ.map((row, j) =>
      row.map((val, k) => (j === k ? val + lambda * Math.max(val, 1e-6) + 1e-12 : val))
    );
    const delta = solveLinearSystem(damped, JTr);

    const pCandidate = p.map((val, j) => (fixed[j] ? val : val + delta[j]));
    let newRss = 0;
    for (let i = 0; i < n; i++) {
      const d = rawYs[i] - evalAt(rawXs[i], pCandidate);
      newRss += d * d;
    }

    if (newRss < rss) {
      const relChange = Math.abs(rss - newRss) / Math.max(rss, 1e-15);
      for (let j = 0; j < pCount; j++) p[j] = pCandidate[j];
      rss = newRss;
      lambda = Math.max(lambda * 0.35, 1e-9);
      if (relChange < 1e-9) {
        converged = true;
        break;
      }
    } else {
      lambda = Math.min(lambda * 5, 1e8);
    }
  }

  // Compute covariance & standard errors
  const activeCount = fixed.filter((f) => !f).length;
  const dof = Math.max(n - activeCount, 1);
  const reducedChiSq = rss / dof;

  const JTJFinal: number[][] = Array.from({ length: pCount }, () => Array(pCount).fill(0));
  for (let i = 0; i < n; i++) {
    const grads: number[] = [];
    for (let j = 0; j < pCount; j++) {
      if (fixed[j]) {
        grads.push(0);
      } else {
        const h = Math.max(Math.abs(p[j]) * 1e-6, 1e-8);
        const pPlus = [...p];
        pPlus[j] += h;
        const pMinus = [...p];
        pMinus[j] -= h;
        grads.push((evalAt(rawXs[i], pPlus) - evalAt(rawXs[i], pMinus)) / (2 * h));
      }
    }
    for (let j = 0; j < pCount; j++) {
      for (let k = 0; k < pCount; k++) {
        JTJFinal[j][k] += grads[j] * grads[k];
      }
    }
  }
  for (let j = 0; j < pCount; j++) JTJFinal[j][j] += 1e-12;
  const cov = invertSymmetricMatrix(JTJFinal);
  const stdErrors = p.map((_, j) =>
    fixed[j] ? 0 : Math.sqrt(Math.max(cov[j][j] * reducedChiSq, 0))
  );

  const meanY = rawYs.reduce((s, v) => s + v, 0) / Math.max(n, 1);
  const tss = rawYs.reduce((s, v) => s + (v - meanY) ** 2, 0);
  const rSquare = tss > 1e-15 ? Math.max(0, 1 - rss / tss) : 1;
  const adjRSquare =
    n > activeCount + 1 ? 1 - ((1 - rSquare) * (n - 1)) / Math.max(dof, 1) : rSquare;

  // Dense smooth fitted curve (240 points)
  const xMin = Math.min(...rawXs);
  const xMax = Math.max(...rawXs);
  const sampleCount = 240;
  const fittedX: number[] = [];
  const fittedY: number[] = [];
  const useLog = options?.logSpaceSample && xMin > 0 && xMax > xMin;
  for (let k = 0; k < sampleCount; k++) {
    const t = k / (sampleCount - 1);
    const xVal = useLog
      ? Math.pow(10, Math.log10(xMin) + t * (Math.log10(xMax) - Math.log10(xMin)))
      : xMin + t * (xMax - xMin);
    fittedX.push(xVal);
    fittedY.push(evalAt(xVal, p));
  }

  const residuals = rawXs.map((x, idx) => rawYs[idx] - evalAt(x, p));
  const equation = modelId === 'Custom' ? `y = ${customExpr}` : spec.equationDisplay;

  const summaryTableRows: FitTableRow[] = [
    { label: 'Equation', value: equation },
    { label: 'Reduced Chi-Sqr', value: formatSciNumber(reducedChiSq, 4) },
    { label: 'R-Square (COD)', value: rSquare.toFixed(5) },
    { label: 'Adj. R-Square', value: adjRSquare.toFixed(5) },
    ...spec.params.map((pName, j) => ({
      label: pName,
      value: fixed[j]
        ? `${formatSciNumber(p[j], 4)} (Fixed)`
        : `${formatSciNumber(p[j], 4)} ± ${formatSciNumber(stdErrors[j], 3)}`,
    })),
  ];

  return {
    converged: converged || rSquare > 0.92,
    iterations: iter,
    modelName: spec.id,
    equation,
    paramNames: spec.params,
    params: p,
    stdErrors,
    rSquare,
    adjRSquare,
    rss,
    reducedChiSq,
    dof,
    fittedX,
    fittedY,
    residuals,
    summaryTableRows,
  };
}

/* ==================== Peak Analyzer & Multi-Peak Deconvolution ==================== */

export type BaselineMode = 'none' | 'min_constant' | 'linear_endpoints' | 'als_smooth';
export type PeakShapeMode = 'gaussian' | 'lorentzian' | 'log_gaussian';

export interface DeconvolvedPeak {
  index: number;
  center: number;
  amplitude: number;
  fwhm: number;
  area: number;
  areaPercent: number;
  curveY: number[]; // Evaluated on original xs (including baseline)
}

export interface PeakAnalysisResult {
  baselineY: number[];
  envelopeY: number[];
  rSquare: number;
  peaks: DeconvolvedPeak[];
}

export function computeBaseline(xs: number[], ys: number[], mode: BaselineMode): number[] {
  const n = ys.length;
  if (n === 0 || mode === 'none') return Array(n).fill(0);
  if (mode === 'min_constant') {
    const m = Math.min(...ys);
    return Array(n).fill(m);
  }
  if (mode === 'linear_endpoints') {
    const x0 = xs[0];
    const x1 = xs[n - 1];
    const y0 = ys[0];
    const y1 = ys[n - 1];
    const span = x1 - x0 || 1;
    return xs.map((x) => y0 + ((y1 - y0) * (x - x0)) / span);
  }
  // Smooth Asymmetric Rolling Lower-Envelope Baseline (ALS approximation)
  const win = Math.max(5, Math.floor(n * 0.14));
  const minima = ys.map((_, i) => {
    let minVal = Infinity;
    for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) {
      if (ys[j] < minVal) minVal = ys[j];
    }
    return minVal;
  });
  return savitzkyGolaySmooth(minima, 15);
}

export function detectLocalPeaks(
  xs: number[],
  ysNet: number[],
  maxPeaks = 4,
  prominenceRatio = 0.08
): { index: number; x: number; height: number; widthEst: number }[] {
  const n = ysNet.length;
  if (n < 5) return [];
  const maxVal = Math.max(...ysNet);
  const threshold = maxVal * prominenceRatio;
  const candidates: { index: number; x: number; height: number; widthEst: number }[] = [];

  for (let i = 2; i < n - 2; i++) {
    if (
      ysNet[i] > threshold &&
      ysNet[i] >= ysNet[i - 1] &&
      ysNet[i] >= ysNet[i + 1] &&
      (ysNet[i] > ysNet[i - 2] || ysNet[i] > ysNet[i + 2])
    ) {
      // Estimate half-maximum width
      const half = ysNet[i] * 0.5;
      let left = i;
      while (left > 0 && ysNet[left] > half) left--;
      let right = i;
      while (right < n - 1 && ysNet[right] > half) right++;
      const widthEst = Math.max(Math.abs(xs[right] - xs[left]), (xs[n - 1] - xs[0]) * 0.03);
      candidates.push({ index: i, x: xs[i], height: ysNet[i], widthEst });
    }
  }

  candidates.sort((a, b) => b.height - a.height);
  const selected: typeof candidates = [];
  const minIdxGap = Math.max(3, Math.floor(n * 0.05));
  for (const c of candidates) {
    if (selected.every((s) => Math.abs(s.index - c.index) >= minIdxGap)) {
      selected.push(c);
      if (selected.length >= maxPeaks) break;
    }
  }
  return selected.sort((a, b) => a.x - b.x);
}

export function runMultiPeakDeconvolution(
  xs: number[],
  ys: number[],
  options: {
    baselineMode: BaselineMode;
    shape: PeakShapeMode;
    maxPeaks: number;
    prominenceRatio?: number;
  }
): PeakAnalysisResult {
  const n = xs.length;
  const baselineY = computeBaseline(xs, ys, options.baselineMode);
  const ysNet = ys.map((y, i) => Math.max(0, y - baselineY[i]));

  // Work in log10(x) coordinate if log_gaussian (standard for LF-NMR T2 distributions!)
  const useLogX = options.shape === 'log_gaussian' && xs.every((x) => x > 0);
  const u = useLogX ? xs.map((x) => Math.log10(x)) : [...xs];

  const found = detectLocalPeaks(u, ysNet, options.maxPeaks, options.prominenceRatio ?? 0.06);
  if (found.length === 0) {
    return {
      baselineY,
      envelopeY: [...baselineY],
      rSquare: 0,
      peaks: [],
    };
  }

  // Parameter vector: for each peak k => [height_k, center_u_k, sigma_u_k]
  const kCount = found.length;
  const p: number[] = [];
  for (const pk of found) {
    p.push(pk.height, pk.x, Math.max(pk.widthEst * 0.45, 0.05));
  }

  const evalSingle = (uVal: number, h: number, c: number, s: number) => {
    const hh = Math.max(h, 0);
    const ss = Math.max(Math.abs(s), 1e-5);
    if (options.shape === 'lorentzian') {
      return hh / (1 + ((uVal - c) / ss) ** 2);
    }
    return hh * Math.exp(-0.5 * ((uVal - c) / ss) ** 2);
  };

  const evalSum = (uVal: number, params: number[]) => {
    let sum = 0;
    for (let k = 0; k < kCount; k++) {
      sum += evalSingle(uVal, params[3 * k], params[3 * k + 1], params[3 * k + 2]);
    }
    return sum;
  };

  // Levenberg-Marquardt refinement for multi-peak parameters
  let lambda = 1e-2;
  let rss = u.reduce((acc, uVal, i) => acc + (ysNet[i] - evalSum(uVal, p)) ** 2, 0);

  for (let iter = 0; iter < 85; iter++) {
    const pLen = p.length;
    const JTJ: number[][] = Array.from({ length: pLen }, () => Array(pLen).fill(0));
    const JTr: number[] = Array(pLen).fill(0);

    for (let i = 0; i < n; i++) {
      const f0 = evalSum(u[i], p);
      const err = ysNet[i] - f0;
      const grads = Array(pLen).fill(0);
      for (let j = 0; j < pLen; j++) {
        const h = Math.max(Math.abs(p[j]) * 1e-5, 1e-6);
        const pPlus = [...p];
        pPlus[j] += h;
        grads[j] = (evalSum(u[i], pPlus) - f0) / h;
      }
      for (let j = 0; j < pLen; j++) {
        JTr[j] += grads[j] * err;
        for (let m = 0; m < pLen; m++) JTJ[j][m] += grads[j] * grads[m];
      }
    }

    const damped = JTJ.map((row, j) =>
      row.map((val, m) => (j === m ? val + lambda * Math.max(val, 1e-5) + 1e-10 : val))
    );
    const delta = solveLinearSystem(damped, JTr);
    const nextP = p.map((v, j) => {
      const nv = v + delta[j];
      // Constrain heights >= 0 and widths > 0
      if (j % 3 === 0) return Math.max(nv, 0);
      if (j % 3 === 2) return Math.max(Math.abs(nv), 1e-4);
      return nv;
    });

    const nextRss = u.reduce((acc, uVal, i) => acc + (ysNet[i] - evalSum(uVal, nextP)) ** 2, 0);
    if (nextRss < rss) {
      const rel = Math.abs(rss - nextRss) / Math.max(rss, 1e-12);
      for (let j = 0; j < pLen; j++) p[j] = nextP[j];
      rss = nextRss;
      lambda = Math.max(lambda * 0.4, 1e-7);
      if (rel < 1e-7) break;
    } else {
      lambda = Math.min(lambda * 4, 1e6);
    }
  }

  // Compute component curves & trapezoidal integration areas
  const rawPeaks: Omit<DeconvolvedPeak, 'areaPercent'>[] = [];
  for (let k = 0; k < kCount; k++) {
    const h = p[3 * k];
    const cU = p[3 * k + 1];
    const sU = Math.abs(p[3 * k + 2]);
    const netCurve = u.map((uVal) => evalSingle(uVal, h, cU, sU));
    // Integrate in u-space (so LF-NMR d(log10 T2) area reflects true spin population!)
    let area = 0;
    for (let i = 1; i < n; i++) {
      area += 0.5 * (netCurve[i - 1] + netCurve[i]) * Math.abs(u[i] - u[i - 1]);
    }
    const center = useLogX ? Math.pow(10, cU) : cU;
    const fwhm = useLogX
      ? Math.pow(10, cU + 1.1774 * sU) - Math.pow(10, cU - 1.1774 * sU)
      : options.shape === 'lorentzian'
      ? 2 * sU
      : 2.3548 * sU;

    rawPeaks.push({
      index: k + 1,
      center,
      amplitude: h,
      fwhm,
      area,
      curveY: netCurve.map((val, i) => val + baselineY[i]),
    });
  }

  rawPeaks.sort((a, b) => a.center - b.center);
  const totalArea = rawPeaks.reduce((s, pk) => s + pk.area, 0) || 1;
  const peaks: DeconvolvedPeak[] = rawPeaks.map((pk, idx) => ({
    ...pk,
    index: idx + 1,
    areaPercent: (pk.area / totalArea) * 100,
  }));

  const envelopeY = u.map((uVal, i) => baselineY[i] + evalSum(uVal, p));
  const meanY = ysNet.reduce((s, v) => s + v, 0) / Math.max(n, 1);
  const tss = ysNet.reduce((s, v) => s + (v - meanY) ** 2, 0);
  const rSquare = tss > 1e-12 ? Math.max(0, 1 - rss / tss) : 1;

  return {
    baselineY,
    envelopeY,
    rSquare,
    peaks,
  };
}

/* ==================== Signal Processing & F(x) Column Formulas ==================== */

export function savitzkyGolaySmooth(ys: number[], windowSize = 9): number[] {
  const n = ys.length;
  if (n < 5) return [...ys];
  const half = Math.max(2, Math.floor(windowSize / 2));
  const out: number[] = Array(n).fill(0);

  for (let i = 0; i < n; i++) {
    // Local quadratic polynomial least-squares fit around i
    let s0 = 0,
      s1 = 0,
      s2 = 0,
      s3 = 0,
      s4 = 0;
    let sy0 = 0,
      sy1 = 0,
      sy2 = 0;
    for (let k = -half; k <= half; k++) {
      const idx = Math.min(n - 1, Math.max(0, i + k));
      const x = k;
      const x2 = x * x;
      const y = ys[idx];
      s0 += 1;
      s1 += x;
      s2 += x2;
      s3 += x2 * x;
      s4 += x2 * x2;
      sy0 += y;
      sy1 += x * y;
      sy2 += x2 * y;
    }
    const coeffs = solveLinearSystem(
      [
        [s0, s1, s2],
        [s1, s2, s3],
        [s2, s3, s4],
      ],
      [sy0, sy1, sy2]
    );
    out[i] = coeffs[0];
  }
  return out;
}

export type NormalizeMethod = 'range_0_1' | 'range_0_100' | 'max_1' | 'area_1' | 'z_score';

export function normalizeSeries(xs: number[], ys: number[], method: NormalizeMethod): number[] {
  if (ys.length === 0) return [];
  const min = Math.min(...ys);
  const max = Math.max(...ys);
  const span = max - min || 1;

  switch (method) {
    case 'range_0_1':
      return ys.map((v) => (v - min) / span);
    case 'range_0_100':
      return ys.map((v) => ((v - min) / span) * 100);
    case 'max_1': {
      const denom = Math.abs(max) > 1e-15 ? max : 1;
      return ys.map((v) => v / denom);
    }
    case 'area_1': {
      let area = 0;
      for (let i = 1; i < ys.length; i++) {
        area += 0.5 * (ys[i - 1] + ys[i]) * Math.abs((xs[i] ?? i) - (xs[i - 1] ?? i - 1));
      }
      const denom = Math.abs(area) > 1e-15 ? area : 1;
      return ys.map((v) => v / denom);
    }
    case 'z_score': {
      const mean = ys.reduce((s, v) => s + v, 0) / ys.length;
      const sd =
        Math.sqrt(ys.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(ys.length - 1, 1)) || 1;
      return ys.map((v) => (v - mean) / sd);
    }
  }
}

export function differentiateSeries(xs: number[], ys: number[]): number[] {
  const n = ys.length;
  if (n < 2) return [...ys];
  return ys.map((_, i) => {
    if (i === 0) return (ys[1] - ys[0]) / ((xs[1] - xs[0]) || 1);
    if (i === n - 1) return (ys[n - 1] - ys[n - 2]) / ((xs[n - 1] - xs[n - 2]) || 1);
    return (ys[i + 1] - ys[i - 1]) / ((xs[i + 1] - xs[i - 1]) || 1);
  });
}

export function integrateSeries(xs: number[], ys: number[]): { cumulative: number[]; totalArea: number } {
  const n = ys.length;
  if (n === 0) return { cumulative: [], totalArea: 0 };
  const cumulative = [0];
  let acc = 0;
  for (let i = 1; i < n; i++) {
    acc += 0.5 * (ys[i - 1] + ys[i]) * ((xs[i] ?? i) - (xs[i - 1] ?? i - 1));
    cumulative.push(acc);
  }
  return { cumulative, totalArea: acc };
}

export interface ColumnStatsSummary {
  colName: string;
  n: number;
  mean: number;
  sd: number;
  se: number;
  min: number;
  median: number;
  max: number;
  sum: number;
}

export function computeColumnDescriptiveStats(col: DataColumn): ColumnStatsSummary {
  const masked = new Set(col.maskedRows);
  const nums = col.values
    .map((v, i) => (masked.has(i) ? null : typeof v === 'number' && Number.isFinite(v) ? v : null))
    .filter((v): v is number => v !== null);
  const n = nums.length;
  if (n === 0) {
    return {
      colName: col.longName || col.shortName,
      n: 0,
      mean: 0,
      sd: 0,
      se: 0,
      min: 0,
      median: 0,
      max: 0,
      sum: 0,
    };
  }
  const sorted = [...nums].sort((a, b) => a - b);
  const sum = nums.reduce((s, v) => s + v, 0);
  const mean = sum / n;
  const variance = n > 1 ? nums.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1) : 0;
  const sd = Math.sqrt(variance);
  const se = sd / Math.sqrt(n);
  const median =
    n % 2 === 1 ? sorted[(n - 1) / 2] : 0.5 * (sorted[n / 2 - 1] + sorted[n / 2]);
  return {
    colName: col.longName || col.shortName,
    n,
    mean,
    sd,
    se,
    min: sorted[0],
    median,
    max: sorted[n - 1],
    sum,
  };
}

/**
 * Origin-style F(x) column formula evaluator:
 * Supports col(A), col(B), max(col(B)), min(col(B)), mean(col(B)), i (1-based row index),
 * and math functions sin, cos, exp, ln, log10, sqrt, abs.
 */
export function evaluateWorksheetColumnFormula(
  sheet: Worksheet,
  formula: string
): (number | null)[] {
  const trimmed = formula.trim();
  if (!trimmed) return [];

  const rowCount = Math.max(0, ...sheet.columns.map((c) => c.values.length));
  const colMap = new Map<string, number[]>();
  const colStats = new Map<string, { max: number; min: number; mean: number; sum: number }>();

  for (const c of sheet.columns) {
    const arr = Array.from({ length: rowCount }, (_, idx) => {
      const v = c.values[idx];
      return typeof v === 'number' && Number.isFinite(v) ? v : Number(v);
    });
    const finite = arr.filter((v) => Number.isFinite(v));
    const sum = finite.reduce((s, v) => s + v, 0);
    const key = c.shortName.toUpperCase();
    colMap.set(key, arr);
    colStats.set(key, {
      max: finite.length ? Math.max(...finite) : 1,
      min: finite.length ? Math.min(...finite) : 0,
      mean: finite.length ? sum / finite.length : 0,
      sum,
    });
  }

  // Pre-substitute aggregate expressions max(col(B)), min(col(B)), mean(col(B)), sum(col(B))
  const preExpr = trimmed
    .replace(/\b(max|min|mean|sum)\s*\(\s*col\(\s*([A-Za-z0-9_]+)\s*\)\s*\)/gi, (_, agg, colName) => {
      const st = colStats.get(String(colName).toUpperCase());
      if (!st) return '0';
      return String(st[String(agg).toLowerCase() as 'max' | 'min' | 'mean' | 'sum']);
    })
    .replace(/\^/g, '**');

  return Array.from({ length: rowCount }, (_, rowIdx) => {
    try {
      const rowExpr = preExpr.replace(/col\(\s*([A-Za-z0-9_]+)\s*\)/gi, (_, colName) => {
        const arr = colMap.get(String(colName).toUpperCase());
        const v = arr ? arr[rowIdx] : NaN;
        return Number.isFinite(v) ? String(v) : 'NaN';
      });
      const fn = new Function(
        'i',
        'sin',
        'cos',
        'tan',
        'exp',
        'ln',
        'log10',
        'sqrt',
        'abs',
        'PI',
        `"use strict"; return (${rowExpr});`
      );
      const val = Number(
        fn(
          rowIdx + 1,
          Math.sin,
          Math.cos,
          Math.tan,
          Math.exp,
          Math.log,
          Math.log10,
          Math.sqrt,
          Math.abs,
          Math.PI
        )
      );
      return Number.isFinite(val) ? Number(val.toPrecision(10)) : null;
    } catch {
      return null;
    }
  });
}
