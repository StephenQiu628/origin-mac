import type { DataColumn, FitTableRow, Worksheet } from '../types/origin';
import {
  evaluateMathAst,
  parseMathExpression,
  validateMathAstCalls,
  type ExprNode,
} from './safeExpression';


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

const customExprAstCache = new Map<string, ExprNode | null>();

function getCompiledCustomExpr(expr: string): ExprNode | null {
  const key = expr.trim();
  if (!key) return null;
  if (customExprAstCache.has(key)) {
    return customExprAstCache.get(key) ?? null;
  }
  try {
    const ast = parseMathExpression(key);
    validateMathAstCalls(ast);
    if (customExprAstCache.size > 64) {
      customExprAstCache.clear();
    }
    customExprAstCache.set(key, ast);
    return ast;
  } catch {
    customExprAstCache.set(key, null);
    return null;
  }
}

export function safeEvalCustom(x: number, p: number[], expr: string): number {
  const ast = getCompiledCustomExpr(expr);
  if (!ast) return Number.NaN;
  try {
    const [a = 1, b = 1, c = 0, d = 1] = p;
    const vars: Record<string, number> = {
      x,
      a,
      b,
      c,
      d,
      p1: a,
      p2: b,
      p3: c,
      p4: d,
      y0: a,
      A1: b,
      t1: c,
      xc: b,
      w: c,
    };
    const val = evaluateMathAst(ast, {
      resolveVar: (name) =>
        Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : Number.NaN,
    });
    return Number.isFinite(val) ? val : Number.NaN;
  } catch {
    return Number.NaN;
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
    evaluate: (x, [y0, A1, t1]) => t1 > 0 ? y0 + A1 * Math.exp(-x / t1) : NaN,
    guessInitial: (xs, ys) => {
      const yMin = Math.min(...ys);
      const yMax = Math.max(...ys);
      const spanX = Math.max(xs[xs.length - 1] - xs[0], 1e-3);
      return [yMin, Math.max(yMax - yMin, 1e-3), spanX * 0.25];
    },
  },
  ExpDec2: {
    id: 'ExpDec2',
    name: 'ExpDec2 (双指数衰减)',
    category: 'Exponential / LF-NMR',
    equationDisplay: 'y = y0 + A1·exp(-x/t1) + A2·exp(-x/t2)',
    params: ['y0', 'A1', 't1', 'A2', 't2'],
    evaluate: (x, [y0, A1, t1, A2, t2]) =>
      t1 > 0 && t2 > 0 ? y0 + A1 * Math.exp(-x / t1) + A2 * Math.exp(-x / t2) : NaN,
    guessInitial: (xs, ys) => {
      const yMin = Math.min(...ys);
      const amp = Math.max(Math.max(...ys) - yMin, 1e-3);
      const spanX = Math.max(xs[xs.length - 1] - xs[0], 1e-3);
      return [yMin, amp * 0.45, spanX * 0.06, amp * 0.55, spanX * 0.38];
    },
  },
  ExpDec3: {
    id: 'ExpDec3',
    name: 'ExpDec3 (三指数衰减，组分归属需独立证据)',
    category: 'Exponential / LF-NMR',
    equationDisplay: 'y = y0 + A1·exp(-x/t1) + A2·exp(-x/t2) + A3·exp(-x/t3)',
    params: ['y0', 'A1', 't1', 'A2', 't2', 'A3', 't3'],
    evaluate: (x, [y0, A1, t1, A2, t2, A3, t3]) =>
      t1 > 0 && t2 > 0 && t3 > 0
        ? y0 + A1 * Math.exp(-x / t1) + A2 * Math.exp(-x / t2) + A3 * Math.exp(-x / t3)
        : NaN,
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
      if (!(w > 0)) return NaN;
      const ww = w;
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
      if (!(w > 0)) return NaN;
      const ww = w;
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
      dx > 0 ? A2 + (A1 - A2) / (1 + Math.exp((x - x0) / dx)) : NaN,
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
    evaluate: (x, [a, b]) => (x > 0 ? a * Math.pow(x, b) : NaN),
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

export type FitStatus = 'converged' | 'fixed_parameters' | 'max_iterations' | 'stalled' | 'singular';

export interface NonlinearFitResult {
  converged: boolean;
  status: FitStatus;
  message: string;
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

function validateXY(xs: number[], ys: number[], minPoints = 1): void {
  if (xs.length !== ys.length || xs.length < minPoints) {
    throw new Error(`X/Y 必须等长，且至少含 ${minPoints} 个有效点。`);
  }
  if (!xs.every(Number.isFinite) || !ys.every(Number.isFinite)) {
    throw new Error('X/Y 含缺失值或非有限数，请先排除对应整行。');
  }
}

function validateMonotonic(xs: number[]): void {
  if (xs.length < 2) return;
  const sign = Math.sign(xs[1] - xs[0]);
  if (sign === 0 || xs.some((x, i) => i > 0 && Math.sign(x - xs[i - 1]) !== sign)) {
    throw new Error('X 必须严格单调且不能重复；请先按 X 排序。');
  }
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  const scale = Math.max(...A.map((row) => Math.max(...row.map(Math.abs))), Number.MIN_VALUE);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col];
    if (!Number.isFinite(diag) || Math.abs(diag) <= scale * 1e-12) {
      throw new Error('参数矩阵奇异或严重病态，不能可靠估计参数。');
    }
    for (let j = col; j <= n; j++) M[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  const result = M.map((row) => row[n]);
  if (!result.every(Number.isFinite)) throw new Error('线性求解产生非有限结果。');
  return result;
}

function invertSymmetricMatrix(A: number[][]): number[][] {
  return A.map((_, i) => solveLinearSystem(A, A.map((__, j) => Number(i === j))));
}

export function formatSciNumber(v: number, digits = 4): string {
  if (!Number.isFinite(v)) return '--';
  const av = Math.abs(v);
  if (av === 0) return '0';
  if (av >= 1e4 || av < 1e-3) return v.toExponential(digits - 1);
  return Number(v.toPrecision(digits)).toString();
}

function coefficientOfDetermination(ys: number[], rss: number): number {
  const offset = ys[0];
  const meanDelta = ys.reduce((a, y) => a + (y - offset), 0) / ys.length;
  const tss = ys.reduce((a, y) => a + ((y - offset) - meanDelta) ** 2, 0);
  // R² is undefined for a constant response, and can be negative for a poor fit.
  return tss > 0 ? 1 - rss / tss : NaN;
}

interface LeastSquaresResult {
  params: number[];
  covariance: number[][] | null;
  rss: number;
  iterations: number;
  status: FitStatus;
}

/** Unweighted least squares; positive parameters use logarithmic coordinates.
 * The Jacobian columns are normalized before solving. Covariance is the local,
 * linearized estimate and is omitted for a rank-deficient Jacobian.
 */
function leastSquares(
  xs: number[], ys: number[], initial: number[], evaluate: (x: number, p: number[]) => number,
  fixed: boolean[], positive: Set<number>, maxIter: number
): LeastSquaresResult {
  if (!Number.isInteger(maxIter) || maxIter < 0) throw new Error('maxIter 必须是非负整数。');
  if (!initial.every(Number.isFinite) || fixed.length !== initial.length) throw new Error('初值或固定参数设置无效。');
  for (const j of positive) if (!(initial[j] > 0)) throw new Error('时间常数、峰宽等正值参数的初值必须大于零。');
  const active = initial.map((_, j) => j).filter((j) => !fixed[j]);
  if (xs.length <= active.length) throw new Error(`有效点数必须大于自由参数数 ${active.length}。`);
  // A large DC offset must not erase a small, representable signal variation.
  // Center both model and observations before scaling, and use the variation as
  // the scale. The residual floor accounts only for floating-point resolution.
  const yOffset = ys[0];
  const yMagnitude = ys.reduce((m, y) => Math.max(m, Math.abs(y)), 0);
  const yScale = Math.max(ys.reduce((m, y) => Math.max(m, Math.abs(y - yOffset)), 0), yMagnitude * Number.EPSILON, 1e-100);
  // Never let an arithmetic-resolution allowance become comparable to the
  // signal variation itself. Quantized data may legitimately stop as stalled.
  const residualTolerance = Math.min(1e-8, Math.max(1e-12, 2 * Number.EPSILON * yMagnitude / yScale));
  const q = initial.map((p, j) => positive.has(j) ? Math.log(p) : p);
  const decode = (v: number[]) => v.map((p, j) => positive.has(j) ? Math.exp(p) : p);
  const prediction = (v: number[]) => {
    const p = decode(v);
    if (!p.every(Number.isFinite) || [...positive].some((j) => !(p[j] > 0))) return xs.map(() => NaN);
    return xs.map((x) => (evaluate(x, p) - yOffset) / yScale);
  };
  const target = ys.map((y) => (y - yOffset) / yScale);
  const cost = (v: number[]) => prediction(v).reduce((s, f, i) => s + (target[i] - f) ** 2, 0);
  let rss = cost(q);
  if (!Number.isFinite(rss)) throw new Error('模型公式或初值在数据范围内产生非有限值。');
  if (active.length === 0) return { params: [...initial], covariance: initial.map(() => initial.map(() => 0)), rss: rss * yScale ** 2, iterations: 0, status: 'fixed_parameters' };

  const jacobian = (v: number[]) => active.map((j) => {
    const h = 1e-5 * Math.max(Math.abs(v[j]), positive.has(j) ? 1 : Math.abs(initial[j]), 1e-3);
    const plus = [...v], minus = [...v];
    plus[j] += h; minus[j] -= h;
    const a = prediction(plus), b = prediction(minus);
    return a.map((f, i) => (f - b[i]) / (2 * h));
  });
  const normal = (J: number[][]) => {
    const norms = J.map((column) => Math.sqrt(column.reduce((s, v) => s + v * v, 0)));
    if (norms.some((v) => !Number.isFinite(v) || v === 0)) return null;
    const normalized = J.map((column, j) => column.map((v) => v / norms[j]));
    const matrix = normalized.map((a) => normalized.map((b) => a.reduce((s, v, i) => s + v * b[i], 0)));
    return { norms, normalized, matrix };
  };
  let lambda = 1e-3;
  let iterations = 0;
  let status: FitStatus = 'max_iterations';
  for (let iter = 0; iter < maxIter; iter++) {
    iterations = iter + 1;
    if (rss <= xs.length * residualTolerance ** 2) { status = 'converged'; break; }
    const terms = normal(jacobian(q));
    if (!terms) { status = 'singular'; break; }
    const residual = prediction(q).map((f, i) => target[i] - f);
    const gradient = terms.normalized.map((column) => column.reduce((s, v, i) => s + v * residual[i], 0));
    if (Math.max(...gradient.map(Math.abs)) <= 1e-8 * Math.sqrt(rss)) { status = 'converged'; break; }
    const damped = terms.matrix.map((row, j) => row.map((v, k) => v + (j === k ? lambda : 0)));
    const step = solveLinearSystem(damped, gradient).map((v, j) => v / terms.norms[j]);
    const next = [...q];
    active.forEach((j, k) => { next[j] += step[k]; });
    const nextRss = cost(next);
    if (Number.isFinite(nextRss) && nextRss < rss) {
      const relative = (rss - nextRss) / rss;
      const relativeStep = Math.max(...step.map((v, k) => Math.abs(v) / Math.max(1, Math.abs(q[active[k]]))));
      active.forEach((j) => { q[j] = next[j]; });
      rss = nextRss;
      lambda = Math.max(lambda / 3, 1e-12);
      if (rss <= xs.length * residualTolerance ** 2 || (relative < 1e-10 && relativeStep < 1e-6
          && Math.max(...gradient.map(Math.abs)) <= 1e-6 * Math.sqrt(rss))) {
        status = 'converged'; break;
      }
    } else {
      lambda *= 10;
      if (lambda > 1e12) { status = 'stalled'; break; }
    }
  }
  const params = decode(q);
  if (!params.every(Number.isFinite)) throw new Error('参数超出有限数值范围，不能报告拟合结果。');
  let covariance: number[][] | null = null;
  const terms = normal(jacobian(q));
  if (terms) {
    try {
      const inverse = invertSymmetricMatrix(terms.matrix);
      covariance = initial.map(() => initial.map(() => 0));
      active.forEach((j, a) => active.forEach((k, b) => {
        covariance![j][k] = inverse[a][b] / terms.norms[a] / terms.norms[b]
          * (positive.has(j) ? params[j] : 1) * (positive.has(k) ? params[k] : 1)
          * rss / (xs.length - active.length);
      }));
    } catch { status = 'singular'; }
  } else { status = 'singular'; }
  return { params, covariance, rss: rss * yScale ** 2, iterations, status };
}

/** Modified Gram-Schmidt with reorthogonalization, on centered/scaled X.
 * Avoids forming the unscaled Vandermonde normal equations for OLS.
 */
function polynomialOLS(xs: number[], ys: number[], degree: number): LeastSquaresResult {
  const pCount = degree + 1;
  if (xs.length <= pCount) throw new Error(`有效点数必须大于自由参数数 ${pCount}。`);
  const center = xs.reduce((s, x) => s + x, 0) / xs.length;
  const scale = xs.reduce((m, x) => Math.max(m, Math.abs(x - center)), 0);
  if (scale === 0) throw new Error('X 没有变化，无法拟合斜率。');
  const z = xs.map((x) => (x - center) / scale);
  const Q: number[][] = [];
  const R = Array.from({ length: pCount }, () => Array(pCount).fill(0));
  for (let j = 0; j < pCount; j++) {
    const column = z.map((v) => v ** j);
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < j; k++) {
      const projection = column.reduce((s, v, i) => s + v * Q[k][i], 0);
      R[k][j] += projection;
      column.forEach((_, i) => { column[i] -= projection * Q[k][i]; });
    }
    R[j][j] = Math.sqrt(column.reduce((s, v) => s + v * v, 0));
    if (R[j][j] < Math.sqrt(xs.length) * 1e-12) throw new Error('多项式设计矩阵秩不足。');
    Q.push(column.map((v) => v / R[j][j]));
  }
  const backsolve = (b: number[]) => {
    const out = [...b];
    for (let i = pCount - 1; i >= 0; i--) {
      for (let j = i + 1; j < pCount; j++) out[i] -= R[i][j] * out[j];
      out[i] /= R[i][i];
    }
    return out;
  };
  // Center the response too: otherwise a large DC level contaminates the slope
  // through cancellation even when the X design is well conditioned.
  const yOffset = ys[0];
  const coeff = backsolve(Q.map((column) => column.reduce((s, v, i) => s + v * (ys[i] - yOffset), 0)));
  const choose = (n: number, k: number): number => k === 0 || k === n ? 1 : choose(n - 1, k - 1) + choose(n - 1, k);
  const transform = Array.from({ length: pCount }, (_, i) => Array.from({ length: pCount }, (_, j) =>
    j < i ? 0 : choose(j, i) * (-center) ** (j - i) / scale ** j));
  const params = transform.map((row) => row.reduce((s, v, j) => s + v * coeff[j], 0));
  params[0] += yOffset;
  const rss = z.reduce((s, v, i) => s + ((ys[i] - yOffset) - coeff.reduce((sum, c, j) => sum + c * v ** j, 0)) ** 2, 0);
  const invRColumns = R.map((_, i) => backsolve(R.map((__, j) => Number(i === j))));
  const transformed = transform.map((row) => invRColumns.map((col) => row.reduce((s, v, j) => s + v * col[j], 0)));
  const covariance = transformed.map((a) => transformed.map((b) => a.reduce((s, v, i) => s + v * b[i], 0) * rss / (xs.length - pCount)));
  return { params, covariance, rss, iterations: 1, status: 'converged' };
}

export function runLevenbergMarquardtFit(
  rawXs: number[], rawYs: number[], modelId: BuiltinFitModelId,
  options?: { initialParams?: number[]; fixedMask?: boolean[]; customExpr?: string; logSpaceSample?: boolean; maxIter?: number }
): NonlinearFitResult {
  validateXY(rawXs, rawYs, 2);
  const spec = FIT_MODELS[modelId];
  if (!spec) throw new Error('未知拟合模型。');
  const sorted = rawXs.map((x, i) => ({ x, y: rawYs[i] })).sort((a, b) => a.x - b.x);
  const initial = options?.initialParams ? [...options.initialParams] : spec.guessInitial(sorted.map((v) => v.x), sorted.map((v) => v.y));
  if (initial.length !== spec.params.length) throw new Error('初值数量与模型参数数量不一致。');
  const fixed = options?.fixedMask ?? initial.map(() => false);
  const positive = new Set(spec.params.map((name, i) => /^t\d+$/.test(name) || name === 'w' || name === 'dx' ? i : -1).filter((i) => i >= 0));
  const customExpr = options?.customExpr || 'a * exp(-b * x) + c';
  const evalAt = (x: number, p: number[]) => spec.evaluate(x, p, customExpr);
  const degree = ['Linear', 'Poly2', 'Poly3'].indexOf(modelId) + 1;
  const fit = degree > 0 && !options?.initialParams && !options?.fixedMask && options?.maxIter === undefined
    ? polynomialOLS(rawXs, rawYs, degree)
    : leastSquares(rawXs, rawYs, initial, evalAt, fixed, positive, options?.maxIter ?? 300);
  // Canonical ordering removes the arbitrary permutation of exponential components.
  if (/^ExpDec/.test(modelId) && !fixed.some(Boolean)) {
    const components = [];
    for (let j = 1; j < fit.params.length; j += 2) components.push(j);
    components.sort((a, b) => fit.params[a + 1] - fit.params[b + 1]);
    const order = [0, ...components.flatMap((j) => [j, j + 1])];
    fit.params = order.map((j) => fit.params[j]);
    if (fit.covariance) { const covariance = fit.covariance; fit.covariance = order.map((j) => order.map((k) => covariance[j][k])); }
  }
  const n = rawXs.length, activeCount = fixed.filter((v) => !v).length;
  const dof = n - activeCount;
  const residuals = rawXs.map((x, i) => rawYs[i] - evalAt(x, fit.params));
  // Diagnostics always correspond to the reported parameters (including OLS conversion).
  const rss = residuals.reduce((s, v) => s + v * v, 0);
  if (!Number.isFinite(rss)) throw new Error('拟合结果非有限，不能生成报告。');
  const rSquare = coefficientOfDetermination(rawYs, rss);
  const adjRSquare = 1 - (1 - rSquare) * (n - 1) / dof;
  const reducedChiSq = rss / dof;
  const stdErrors = fit.params.map((_, j) => fixed[j] ? 0 : fit.status === 'converged' && fit.covariance
    ? Math.sqrt(Math.max(0, fit.covariance[j][j])) : NaN);
  const xMin = sorted[0].x, xMax = sorted[n - 1].x;
  const useLog = options?.logSpaceSample && xMin > 0;
  const fittedX = Array.from({ length: 240 }, (_, k) => useLog
    ? Math.exp(Math.log(xMin) + k / 239 * (Math.log(xMax) - Math.log(xMin)))
    : xMin + k / 239 * (xMax - xMin));
  const fittedY = fittedX.map((x) => evalAt(x, fit.params));
  if (!fittedY.every(Number.isFinite)) throw new Error('拟合曲线在采样区间内出现非有限值。');
  const equation = modelId === 'Custom' ? `y = ${customExpr}` : spec.equationDisplay;
  const messages: Record<FitStatus, string> = {
    converged: '数值收敛；不代表模型选择或组分物理归属成立。',
    fixed_parameters: '全部参数固定，仅计算残差，未估计参数。',
    max_iterations: '达到迭代上限，尚未满足收敛判据。',
    stalled: '迭代无法继续降低残差，尚未确认收敛。',
    singular: '参数不可辨识或矩阵严重病态，标准误不可用。',
  };
  const converged = fit.status === 'converged' || fit.status === 'fixed_parameters';
  const summaryTableRows: FitTableRow[] = [
    { label: 'Equation', value: equation }, { label: 'Status', value: fit.status },
    { label: 'Residual variance (unweighted)', value: formatSciNumber(reducedChiSq, 4) },
    { label: 'R-Square (COD)', value: formatSciNumber(rSquare, 6) },
    { label: 'Adj. R-Square', value: formatSciNumber(adjRSquare, 6) },
    ...spec.params.map((name, j) => ({ label: name, value: fixed[j]
      ? `${formatSciNumber(fit.params[j], 6)} (Fixed)`
      : `${formatSciNumber(fit.params[j], 6)} ± ${formatSciNumber(stdErrors[j], 3)}` })),
  ];
  return { converged, status: fit.status, message: messages[fit.status], iterations: fit.iterations,
    modelName: spec.id, equation, paramNames: [...spec.params], params: fit.params, stdErrors, rSquare,
    adjRSquare, rss, reducedChiSq, dof, fittedX, fittedY, residuals, summaryTableRows };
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
  converged: boolean;
  status: FitStatus | 'no_peaks';
  iterations: number;
  message: string;
  /** Integration is over the sampled interval in this coordinate, excluding baseline. */
  areaCoordinate: 'x' | 'log10_x';
}

export function computeBaseline(xs: number[], ys: number[], mode: BaselineMode): number[] {
  if (ys.length === 0 && xs.length === 0) return [];
  validateXY(xs, ys);
  const n = ys.length;
  if (mode === 'none') return Array(n).fill(0);
  if (mode === 'min_constant') return Array(n).fill(ys.reduce((m, y) => Math.min(m, y), Infinity));
  if (mode === 'linear_endpoints') {
    if (n === 1) return [...ys];
    validateMonotonic(xs);
    return xs.map((x) => ys[0] + (ys[n - 1] - ys[0]) * (x - xs[0]) / (xs[n - 1] - xs[0]));
  }
  if (mode !== 'als_smooth') throw new Error('未知基线模式。');
  if (n < 3) return [...ys];
  // Asymmetric least squares: min Σ wi(yi-zi)² + λ ||D²z||².
  // D² acts on sample index, not physical X; defaults are explicit and not Origin defaults.
  const lambda = 1e5, asymmetry = 0.001;
  let weights = Array(n).fill(1);
  let baseline = [...ys];
  for (let iteration = 0; iteration < 30; iteration++) {
    const diag = [...weights], off1 = Array(n - 1).fill(0), off2 = Array(n - 2).fill(0);
    for (let i = 0; i < n - 2; i++) {
      diag[i] += lambda; diag[i + 1] += 4 * lambda; diag[i + 2] += lambda;
      off1[i] -= 2 * lambda; off1[i + 1] -= 2 * lambda; off2[i] += lambda;
    }
    const l0 = Array(n).fill(0), l1 = Array(n).fill(0), l2 = Array(n).fill(0), forward = Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      if (i >= 2) l2[i] = off2[i - 2] / l0[i - 2];
      if (i >= 1) l1[i] = (off1[i - 1] - l2[i] * l1[i - 1]) / l0[i - 1];
      l0[i] = Math.sqrt(diag[i] - l1[i] ** 2 - l2[i] ** 2);
      if (!(l0[i] > 0)) throw new Error('ALS 基线矩阵不能稳定求解。');
      forward[i] = (weights[i] * ys[i] - (i >= 1 ? l1[i] * forward[i - 1] : 0) - (i >= 2 ? l2[i] * forward[i - 2] : 0)) / l0[i];
    }
    for (let i = n - 1; i >= 0; i--) baseline[i] = (forward[i] - (i + 1 < n ? l1[i + 1] * baseline[i + 1] : 0) - (i + 2 < n ? l2[i + 2] * baseline[i + 2] : 0)) / l0[i];
    const nextWeights = ys.map((y, i) => y > baseline[i] ? asymmetry : 1 - asymmetry);
    if (nextWeights.every((w, i) => w === weights[i])) break;
    weights = nextWeights;
  }
  return baseline;
}

export function detectLocalPeaks(
  xs: number[], ysNet: number[], maxPeaks = 4, prominenceRatio = 0.08
): { index: number; x: number; height: number; widthEst: number }[] {
  validateXY(xs, ysNet);
  if (!Number.isInteger(maxPeaks) || maxPeaks < 1 || maxPeaks > 12) throw new Error('峰数量必须是 1 到 12 的整数。');
  if (!Number.isFinite(prominenceRatio) || prominenceRatio < 0 || prominenceRatio >= 1) throw new Error('相对峰高阈值必须在 [0, 1) 内。');
  const n = ysNet.length;
  if (n < 5) return [];
  const maxVal = ysNet.reduce((m, y) => Math.max(m, y), -Infinity);
  const candidates: { index: number; x: number; height: number; widthEst: number }[] = [];
  // This is a relative-height detector, not a topographic-prominence estimator.
  for (let i = 1; i < n - 1; i++) {
    if (ysNet[i] > 0 && ysNet[i] > maxVal * prominenceRatio && ysNet[i] > ysNet[i - 1] && ysNet[i] >= ysNet[i + 1]) {
      const half = ysNet[i] * 0.5;
      let left = i, right = i;
      while (left > 0 && ysNet[left] > half) left--;
      while (right < n - 1 && ysNet[right] > half) right++;
      const widthEst = Math.max(Math.abs(xs[right] - xs[left]), Math.abs(xs[n - 1] - xs[0]) / n);
      candidates.push({ index: i, x: xs[i], height: ysNet[i], widthEst });
    }
  }
  candidates.sort((a, b) => b.height - a.height);
  const selected: typeof candidates = [];
  for (const candidate of candidates) {
    if (selected.every((s) => Math.abs(s.index - candidate.index) >= 3)) {
      selected.push(candidate);
      if (selected.length >= maxPeaks) break;
    }
  }
  return selected.sort((a, b) => a.x - b.x);
}

function gaussianIntegral(lower: number, upper: number): number {
  // Integrate in units of sigma, resolving narrow peaks independently of the
  // acquisition grid. Outside ±12 sigma the omitted unit-normal area is < 1e-32.
  const a = Math.max(-12, lower), b = Math.min(12, upper);
  if (a >= b) return 0;
  const f = (x: number) => Math.exp(-0.5 * x * x);
  const simpson = (lo: number, hi: number) => (hi - lo) / 6 * (f(lo) + 4 * f((lo + hi) / 2) + f(hi));
  const refine = (lo: number, hi: number, whole: number, tolerance: number, depth: number): number => {
    const mid = (lo + hi) / 2, left = simpson(lo, mid), right = simpson(mid, hi), delta = left + right - whole;
    if (depth === 0 || Math.abs(delta) < 15 * tolerance) return left + right + delta / 15;
    return refine(lo, mid, left, tolerance / 2, depth - 1) + refine(mid, hi, right, tolerance / 2, depth - 1);
  };
  const count = Math.ceil(b - a);
  let area = 0;
  for (let i = 0; i < count; i++) {
    const lo = a + (b - a) * i / count, hi = a + (b - a) * (i + 1) / count;
    area += refine(lo, hi, simpson(lo, hi), 1e-12 / count, 15);
  }
  return area;
}

export function runMultiPeakDeconvolution(
  xs: number[], ys: number[],
  options: { baselineMode: BaselineMode; shape: PeakShapeMode; maxPeaks: number; prominenceRatio?: number; maxIter?: number }
): PeakAnalysisResult {
  validateXY(xs, ys, 5);
  validateMonotonic(xs);
  const useLogX = options.shape === 'log_gaussian';
  if (useLogX && !xs.every((x) => x > 0)) throw new Error('对数高斯分峰要求所有 X > 0，不能自动改用线性坐标。');
  if (!['gaussian', 'lorentzian', 'log_gaussian'].includes(options.shape)) throw new Error('未知峰型。');
  const u = useLogX ? xs.map(Math.log10) : [...xs];
  const baselineY = computeBaseline(u, ys, options.baselineMode);
  // Keep negative residuals: clipping biases areas and inflates the reported R².
  const ysNet = ys.map((y, i) => y - baselineY[i]);
  const areaCoordinate = useLogX ? 'log10_x' : 'x';
  const found = detectLocalPeaks(u, ysNet, options.maxPeaks, options.prominenceRatio ?? 0.06);
  if (found.length === 0) return {
    baselineY, envelopeY: [...baselineY], rSquare: coefficientOfDetermination(ys, ysNet.reduce((s, y) => s + y * y, 0)), peaks: [],
    converged: false, status: 'no_peaks', iterations: 0, message: '未检测到内部正峰，未执行拟合。', areaCoordinate,
  };
  const initial = found.flatMap((peak) => [peak.height, peak.x, peak.widthEst / (options.shape === 'lorentzian' ? 2 : 2 * Math.sqrt(2 * Math.log(2)))]);
  const positive = new Set(initial.map((_, j) => j % 3 !== 1 ? j : -1).filter((j) => j >= 0));
  const evalSingle = (x: number, h: number, c: number, s: number) => options.shape === 'lorentzian'
    ? h / (1 + ((x - c) / s) ** 2) : h * Math.exp(-0.5 * ((x - c) / s) ** 2);
  const evalSum = (x: number, p: number[]) => found.reduce((sum, _, k) => sum + evalSingle(x, p[3 * k], p[3 * k + 1], p[3 * k + 2]), 0);
  const fit = leastSquares(u, ysNet, initial, evalSum, initial.map(() => false), positive, options.maxIter ?? 300);
  const peaks: DeconvolvedPeak[] = found.map((_, k) => {
    const [h, c, s] = fit.params.slice(3 * k, 3 * k + 3);
    const netCurve = u.map((x) => evalSingle(x, h, c, s));
    const lower = (Math.min(u[0], u[u.length - 1]) - c) / s;
    const upper = (Math.max(u[0], u[u.length - 1]) - c) / s;
    const area = h * s * (options.shape === 'lorentzian'
      ? Math.atan(upper) - Math.atan(lower) : gaussianIntegral(lower, upper));
    const halfWidth = Math.sqrt(2 * Math.log(2)) * s;
    return { index: k + 1, center: useLogX ? 10 ** c : c, amplitude: h,
      fwhm: useLogX ? 10 ** (c + halfWidth) - 10 ** (c - halfWidth) : options.shape === 'lorentzian' ? 2 * s : 2 * halfWidth,
      area, areaPercent: 0, curveY: netCurve.map((y, i) => y + baselineY[i]) };
  }).sort((a, b) => a.center - b.center);
  const totalArea = peaks.reduce((s, peak) => s + peak.area, 0);
  peaks.forEach((peak, i) => { peak.index = i + 1; peak.areaPercent = totalArea > 0 ? 100 * peak.area / totalArea : NaN; });
  const envelopeY = u.map((x, i) => baselineY[i] + evalSum(x, fit.params));
  const rss = ys.reduce((s, y, i) => s + (y - envelopeY[i]) ** 2, 0);
  if (!envelopeY.every(Number.isFinite) || !peaks.every((peak) => [peak.center, peak.fwhm, peak.area, peak.areaPercent].every(Number.isFinite))) throw new Error('分峰结果非有限，无法报告面积。');
  return { baselineY, envelopeY, rSquare: coefficientOfDetermination(ys, rss), peaks,
    converged: fit.status === 'converged', status: fit.status, iterations: fit.iterations, areaCoordinate,
    message: `面积是拟合模型在最小至最大 X 区间（含数据间隔）内相对基线的 ∫y d${useLogX ? '(log10 X)' : 'X'}；未确认谱密度定义时不能解释为组分质量或自旋占比。` };
}

/* ==================== Signal Processing & F(x) Column Formulas ==================== */

/** Quadratic Savitzky-Golay smoothing on uniformly spaced sample positions.
 * Edge windows shift inward and evaluate at the original sample, preserving
 * quadratic polynomials at the endpoints without fabricating repeated samples.
 */
export function savitzkyGolaySmooth(ys: number[], windowSize = 9): number[] {
  if (!ys.every(Number.isFinite)) throw new Error('SG 输入必须全部为有限数。');
  if (!Number.isInteger(windowSize) || windowSize < 3 || windowSize % 2 !== 1) throw new Error('SG 窗口必须为不小于 3 的奇数。');
  const n = ys.length;
  if (n < 3) return [...ys];
  const width = Math.min(windowSize, n % 2 ? n : n - 1);
  const half = Math.floor(width / 2);
  return ys.map((_, i) => {
    const start = Math.min(Math.max(i - half, 0), n - width);
    const normal = Array.from({ length: 3 }, () => Array(3).fill(0));
    const rhs = Array(3).fill(0);
    for (let j = start; j < start + width; j++) {
      const x = (j - i) / width, basis = [1, x, x * x];
      for (let a = 0; a < 3; a++) {
        rhs[a] += basis[a] * ys[j];
        for (let b = 0; b < 3; b++) normal[a][b] += basis[a] * basis[b];
      }
    }
    return solveLinearSystem(normal, rhs)[0];
  });
}

export type NormalizeMethod = 'range_0_1' | 'range_0_100' | 'max_1' | 'area_1' | 'z_score';

export function normalizeSeries(xs: number[], ys: number[], method: NormalizeMethod): number[] {
  if (ys.length === 0 && xs.length === 0) return [];
  validateXY(xs, ys);
  const min = ys.reduce((m, y) => Math.min(m, y), Infinity), max = ys.reduce((m, y) => Math.max(m, y), -Infinity);
  switch (method) {
    case 'range_0_1':
    case 'range_0_100':
      if (max === min) throw new Error('常数列不能进行极差归一化。');
      return ys.map((v) => (v - min) / (max - min) * (method === 'range_0_100' ? 100 : 1));
    case 'max_1':
      if (max === 0) throw new Error('最大值为零，不能进行最大值归一化。');
      return ys.map((v) => v / max);
    case 'area_1': {
      validateMonotonic(xs);
      let area = 0;
      for (let i = 1; i < ys.length; i++) area += (ys[i - 1] + ys[i]) / 2 * Math.abs(xs[i] - xs[i - 1]);
      if (!Number.isFinite(area) || area === 0) throw new Error('积分面积为零或无效，不能进行面积归一化。');
      return ys.map((v) => v / area);
    }
    case 'z_score': {
      const mean = ys.reduce((s, v) => s + v, 0) / ys.length;
      const sd = Math.sqrt(ys.reduce((s, v) => s + (v - mean) ** 2, 0) / (ys.length - 1));
      if (!(sd > 0)) throw new Error('标准差为零或样本不足，不能进行 Z-score 归一化。');
      return ys.map((v) => (v - mean) / sd);
    }
    default: throw new Error('未知归一化方式。');
  }
}

export function differentiateSeries(xs: number[], ys: number[]): number[] {
  validateXY(xs, ys, 2);
  validateMonotonic(xs);
  if (ys.length === 2) return Array(2).fill((ys[1] - ys[0]) / (xs[1] - xs[0]));
  // Derivative of the local three-point Lagrange polynomial, including one-sided ends.
  return ys.map((_, i) => {
    const start = Math.min(Math.max(i - 1, 0), ys.length - 3);
    let derivative = 0;
    for (let j = start; j < start + 3; j++) {
      const others = [start, start + 1, start + 2].filter((k) => k !== j);
      const [a, b] = others;
      derivative += (ys[j] - ys[i]) * ((xs[i] - xs[a]) + (xs[i] - xs[b])) / ((xs[j] - xs[a]) * (xs[j] - xs[b]));
    }
    return derivative;
  });
}

export function integrateSeries(xs: number[], ys: number[]): { cumulative: number[]; totalArea: number } {
  if (xs.length === 0 && ys.length === 0) return { cumulative: [], totalArea: 0 };
  validateXY(xs, ys);
  validateMonotonic(xs);
  const cumulative = [0];
  let totalArea = 0;
  for (let i = 1; i < ys.length; i++) {
    totalArea += (ys[i - 1] + ys[i]) / 2 * (xs[i] - xs[i - 1]);
    cumulative.push(totalArea);
  }
  return { cumulative, totalArea };
}

export function processWorksheetSignal(
  sheet: Worksheet, columnId: string, op: 'smooth' | 'normalize' | 'diff' | 'integrate',
  options: { sgWindow?: number; normMethod?: NormalizeMethod } = {}
): { values: (number | null)[]; maskedRows: number[] } {
  const yIndex = sheet.columns.findIndex((column) => column.id === columnId);
  const y = sheet.columns[yIndex];
  if (!y) throw new Error('找不到目标数据列。');
  // Origin associates Y with the preceding X in its group; ambiguous/no X is an error.
  const grouped = sheet.columns.filter((column) => column.designation === 'X' && y.groupIndex !== undefined && column.groupIndex === y.groupIndex);
  const preceding = sheet.columns.slice(0, yIndex).filter((column) => column.designation === 'X');
  const x = grouped.length === 1 ? grouped[0] : preceding[preceding.length - 1];
  if (!x || (y.groupIndex !== undefined && grouped.length !== 1)) throw new Error('需要一个明确关联的 X 列，不能用行号代替缺失 X。');
  const masked = new Set([...(y.maskedRows ?? []), ...(x.maskedRows ?? [])]);
  const values: (number | null)[] = y.values.map(() => null);
  const segments: number[][] = [];
  let segment: number[] = [];
  for (let i = 0; i < y.values.length; i++) {
    const valid = !masked.has(i) && typeof x.values[i] === 'number' && Number.isFinite(x.values[i])
      && typeof y.values[i] === 'number' && Number.isFinite(y.values[i]);
    if (valid) segment.push(i);
    else if (segment.length) { segments.push(segment); segment = []; }
  }
  if (segment.length) segments.push(segment);
  if (!segments.length) throw new Error('没有未屏蔽且 X/Y 都有效的数据。');
  if (op === 'normalize' && options.normMethod !== 'area_1') {
    // Non-area normalization uses all usable rows, while preserving original positions.
    const rows = segments.flat();
    const result = normalizeSeries(rows.map((i) => x.values[i] as number), rows.map((i) => y.values[i] as number), options.normMethod ?? 'max_1');
    rows.forEach((row, i) => { values[row] = result[i]; });
  } else {
    if ((op === 'integrate' || op === 'normalize') && segments.length !== 1) {
      throw new Error('积分和面积归一化不能跨越缺失或屏蔽行；请先选择一个连续有效区间。');
    }
    for (const rows of segments) {
      const xs = rows.map((i) => x.values[i] as number), ys = rows.map((i) => y.values[i] as number);
      let result: number[];
      if (op === 'smooth') {
        validateMonotonic(xs);
        if (xs.length > 2) {
          const step = (xs[xs.length - 1] - xs[0]) / (xs.length - 1);
          if (xs.some((value, i) => i > 0 && Math.abs((value - xs[i - 1]) - step) > 1e-6 * Math.abs(step))) {
            throw new Error('SG 按 X 等间距采样定义；当前 X 非等间距，请先明确重采样。');
          }
        }
        result = savitzkyGolaySmooth(ys, options.sgWindow ?? 9);
      } else if (op === 'diff') {
        if (rows.length < 2) continue;
        result = differentiateSeries(xs, ys);
      } else if (op === 'integrate') result = integrateSeries(xs, ys).cumulative;
      else result = normalizeSeries(xs, ys, options.normMethod ?? 'max_1');
      rows.forEach((row, i) => { values[row] = result[i]; });
    }
  }
  if (values.some((value) => value !== null && !Number.isFinite(value))) throw new Error('信号处理产生非有限值。');
  return { values, maskedRows: [...masked].filter((i) => i >= 0 && i < y.values.length).sort((a, b) => a - b) };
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

function cellValueToFiniteOrNaN(v: number | string | null | undefined): number {
  if (v === null || v === undefined) return Number.NaN;
  if (typeof v === 'number') return Number.isFinite(v) ? v : Number.NaN;
  return Number.NaN;
}

interface ColumnAggregateStats {
  max: number;
  min: number;
  mean: number;
  sum: number;
  std: number;
  count: number;
}

function resolveColArgKey(arg: ExprNode | undefined): string | null {
  if (!arg) return null;
  if (arg.type === 'ident') return arg.name.toUpperCase();
  if (arg.type === 'string') return arg.value.trim().toUpperCase();
  if (arg.type === 'number' && Number.isInteger(arg.value) && arg.value >= 1) {
    return `#${arg.value}`;
  }
  return null;
}

/**
 * Safe Origin-style F(x)= column formula evaluator (no `new Function` / `eval`).
 * - Preserves missing values (`null` / `""` -> `NaN` -> `null`, never coerced to `0`).
 * - Supports `col(A)`, `col("B")`, `col(1)`, `max(col(B))`, `min(col(B))`, `mean(col(B))`,
 *   `sum(col(B))`, `std(col(B))`, `count(col(B))`, `i` (1-based row index), and standard math functions.
 */
export function evaluateWorksheetColumnFormula(
  sheet: Worksheet,
  formula: string
): (number | null)[] {
  const trimmed = formula.trim();
  if (!trimmed) return [];

  const WORKSHEET_FORMULA_FUNCS = new Set(['col', 'max', 'min', 'mean', 'sum', 'std', 'count']);
  let ast: ExprNode;
  try {
    ast = parseMathExpression(trimmed);
    validateMathAstCalls(ast, WORKSHEET_FORMULA_FUNCS);
  } catch {
    return [];
  }

  const rowCount = Math.max(0, ...sheet.columns.map((c) => c.values.length));
  const colMap = new Map<string, number[]>();
  const colStats = new Map<string, ColumnAggregateStats>();

  sheet.columns.forEach((c, colIdx) => {
    const arr = Array.from({ length: rowCount }, (_, idx) => cellValueToFiniteOrNaN(c.values[idx]));
    const finite = arr.filter((v) => Number.isFinite(v));
    const count = finite.length;
    const sum = count > 0 ? finite.reduce((s, v) => s + v, 0) : Number.NaN;
    const mean = count > 0 ? sum / count : Number.NaN;
    const std =
      count > 1
        ? Math.sqrt(finite.reduce((s, v) => s + (v - mean) ** 2, 0) / (count - 1))
        : count === 1
        ? 0
        : Number.NaN;

    const stats: ColumnAggregateStats = {
      max: count > 0 ? finite.reduce((a, v) => Math.max(a, v), -Infinity) : Number.NaN,
      min: count > 0 ? finite.reduce((a, v) => Math.min(a, v), Infinity) : Number.NaN,
      mean,
      sum,
      std,
      count,
    };

    const shortKey = c.shortName.toUpperCase();
    const indexKey = `#${colIdx + 1}`;
    colMap.set(shortKey, arr);
    colMap.set(indexKey, arr);
    colStats.set(shortKey, stats);
    colStats.set(indexKey, stats);
  });

  const validateColumns = (node: ExprNode): void => {
    if (node.type === 'call') {
      if (node.callee.toLowerCase() === 'col') {
        const key = resolveColArgKey(node.args[0]);
        if (node.args.length !== 1 || !key || !colMap.has(key)) throw new Error(`公式引用的列不存在：${key ?? '?'}`);
      } else node.args.forEach(validateColumns);
    } else if (node.type === 'binary') { validateColumns(node.left); validateColumns(node.right); }
    else if (node.type === 'unary') validateColumns(node.arg);
    else if (node.type === 'ternary') { validateColumns(node.cond); validateColumns(node.whenTrue); validateColumns(node.whenFalse); }
  };
  validateColumns(ast);

  const AGG_NAMES = new Set(['max', 'min', 'mean', 'sum', 'std', 'count']);

  return Array.from({ length: rowCount }, (_, rowIdx) => {
    try {
      const val = evaluateMathAst(ast, {
        resolveVar: (name) => {
          if (name === 'i' || name === 'I') return rowIdx + 1;
          return Number.NaN;
        },
        resolveCall: (callee, args) => {
          const lower = callee.toLowerCase();
          if (lower === 'col' && args.length === 1) {
            const key = resolveColArgKey(args[0]);
            if (!key) return Number.NaN;
            const arr = colMap.get(key);
            return arr ? arr[rowIdx] : Number.NaN;
          }
          if (
            AGG_NAMES.has(lower) &&
            args.length === 1 &&
            args[0].type === 'call' &&
            args[0].callee.toLowerCase() === 'col' &&
            args[0].args.length === 1
          ) {
            const key = resolveColArgKey(args[0].args[0]);
            if (!key) return Number.NaN;
            const st = colStats.get(key);
            if (!st) return lower === 'count' ? 0 : Number.NaN;
            return st[lower as keyof ColumnAggregateStats];
          }
          return undefined;
        },
      });
      return Number.isFinite(val) ? val : null;
    } catch {
      return null;
    }
  });
}

/** Compatibility entry point using the validated, gap-aware worksheet operation. */
export function computeAlignedSignalSeries(
  x: DataColumn | undefined, y: DataColumn,
  op: 'smooth' | 'normalize' | 'diff' | 'integrate',
  options: { sgWindow?: number; normMethod?: NormalizeMethod } = {}
): { values: (number | null)[]; suffix: string } | null {
  if (!x || x.id === y.id) throw new Error('需要明确的 X 列，不能用行号代替缺失 X。');
  const result = processWorksheetSignal({ id: 'signal', name: 'signal', columns: [
    { ...x, designation: 'X', groupIndex: undefined }, { ...y, groupIndex: undefined },
  ] }, y.id, op, options);
  const suffix = op === 'smooth' ? `SG(${options.sgWindow ?? 9})` : op === 'normalize' ? 'Norm' : op === 'diff' ? 'dY/dX' : 'Integ';
  return { values: result.values, suffix };
}
