/**
 * Safe recursive-descent mathematical expression parser and AST evaluator.
 * Replaces dynamic code execution (`new Function`) for custom curve fitting
 * and Origin-style F(x)= worksheet column formulas.
 */

const MAX_EXPRESSION_LENGTH = 2048;
const MAX_TOKEN_COUNT = 512;
const MAX_AST_DEPTH = 64;

type TokenKind =
  | 'number'
  | 'ident'
  | 'string'
  | 'op'
  | 'lparen'
  | 'rparen'
  | 'comma'
  | 'question'
  | 'colon'
  | 'eof';

interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

export type ExprNode =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'ident'; name: string }
  | { type: 'unary'; op: '+' | '-' | '!'; arg: ExprNode }
  | { type: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | { type: 'ternary'; cond: ExprNode; whenTrue: ExprNode; whenFalse: ExprNode }
  | { type: 'call'; callee: string; args: ExprNode[] };

export interface EvalContext {
  resolveVar: (name: string) => number;
  resolveCall?: (name: string, args: ExprNode[], evalNode: (node: ExprNode) => number) => number | undefined;
}

const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
  nan: Number.NaN,
};

const SAFE_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  atan2: (y, x) => Math.atan2(y, x),
  sinh: (x) => Math.sinh(x),
  cosh: (x) => Math.cosh(x),
  tanh: (x) => Math.tanh(x),
  exp: (x) => Math.exp(x),
  ln: (x) => Math.log(x),
  log: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
  log2: (x) => Math.log2(x),
  sqrt: (x) => Math.sqrt(x),
  cbrt: (x) => Math.cbrt(x),
  abs: (x) => Math.abs(x),
  pow: (a, b) => Math.pow(a, b),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  sign: (x) => Math.sign(x),
  hypot: (...xs) => Math.hypot(...xs),
  min: (...xs) => (xs.length === 0 ? Number.NaN : Math.min(...xs)),
  max: (...xs) => (xs.length === 0 ? Number.NaN : Math.max(...xs)),
};

function tokenize(input: string): Token[] {
  if (input.length > MAX_EXPRESSION_LENGTH) {
    throw new Error('公式长度超出安全上限');
  }

  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    if (tokens.length >= MAX_TOKEN_COUNT) {
      throw new Error('公式复杂度超出安全上限');
    }

    // Number literal (decimal or scientific notation)
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < len && input[i + 1] >= '0' && input[i + 1] <= '9')) {
      const start = i;
      let seenDot = false;
      while (i < len && ((input[i] >= '0' && input[i] <= '9') || (!seenDot && input[i] === '.'))) {
        if (input[i] === '.') seenDot = true;
        i++;
      }
      if (i < len && (input[i] === 'e' || input[i] === 'E')) {
        let expIdx = i + 1;
        if (expIdx < len && (input[expIdx] === '+' || input[expIdx] === '-')) expIdx++;
        if (expIdx < len && input[expIdx] >= '0' && input[expIdx] <= '9') {
          i = expIdx;
          while (i < len && input[i] >= '0' && input[i] <= '9') i++;
        }
      }
      tokens.push({ kind: 'number', value: input.slice(start, i), pos: start });
      continue;
    }

    // Quoted string literal (for col("Long Name") or col('B'))
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i++;
      let out = '';
      while (i < len && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < len) {
          i++;
        }
        out += input[i++];
      }
      if (i >= len || input[i] !== quote) {
        throw new Error(`未闭合的字符串字面量 (位置 ${start})`);
      }
      i++; // consume closing quote
      tokens.push({ kind: 'string', value: out, pos: start });
      continue;
    }

    // Identifier
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const start = i++;
      while (
        i < len &&
        ((input[i] >= 'a' && input[i] <= 'z') ||
          (input[i] >= 'A' && input[i] <= 'Z') ||
          (input[i] >= '0' && input[i] <= '9') ||
          input[i] === '_')
      ) {
        i++;
      }
      tokens.push({ kind: 'ident', value: input.slice(start, i), pos: start });
      continue;
    }

    // Two-character operators
    const two = input.slice(i, i + 2);
    if (
      two === '**' ||
      two === '<=' ||
      two === '>=' ||
      two === '==' ||
      two === '!=' ||
      two === '&&' ||
      two === '||'
    ) {
      tokens.push({ kind: 'op', value: two, pos: i });
      i += 2;
      continue;
    }

    // Single-character punctuation & operators
    if (ch === '(') {
      tokens.push({ kind: 'lparen', value: ch, pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen', value: ch, pos: i++ });
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma', value: ch, pos: i++ });
      continue;
    }
    if (ch === '?') {
      tokens.push({ kind: 'question', value: ch, pos: i++ });
      continue;
    }
    if (ch === ':') {
      tokens.push({ kind: 'colon', value: ch, pos: i++ });
      continue;
    }
    if ('+-*/%^<>!'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch, pos: i++ });
      continue;
    }

    throw new Error(`公式包含不支持的字符 "${ch}" (位置 ${i})`);
  }

  tokens.push({ kind: 'eof', value: '', pos: len });
  return tokens;
}

class ExpressionParser {
  private readonly tokens: Token[];
  private pos = 0;
  private depth = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    return this.tokens[this.pos++];
  }

  private enter(): void {
    this.depth++;
    if (this.depth > MAX_AST_DEPTH) {
      throw new Error('公式嵌套层级超出安全上限');
    }
  }

  private leave(): void {
    this.depth--;
  }

  parse(): ExprNode {
    const node = this.parseTernary();
    if (this.peek().kind !== 'eof') {
      throw new Error(`公式存在多余符号 "${this.peek().value}"`);
    }
    return node;
  }

  private parseTernary(): ExprNode {
    this.enter();
    try {
      const cond = this.parseLogicalOr();
      if (this.peek().kind === 'question') {
        this.consume();
        const whenTrue = this.parseTernary();
        if (this.peek().kind !== 'colon') {
          throw new Error('三元表达式缺少 ":"');
        }
        this.consume();
        const whenFalse = this.parseTernary();
        return { type: 'ternary', cond, whenTrue, whenFalse };
      }
      return cond;
    } finally {
      this.leave();
    }
  }

  private parseLogicalOr(): ExprNode {
    let left = this.parseLogicalAnd();
    while (this.peek().kind === 'op' && this.peek().value === '||') {
      const op = this.consume().value;
      const right = this.parseLogicalAnd();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseLogicalAnd(): ExprNode {
    let left = this.parseEquality();
    while (this.peek().kind === 'op' && this.peek().value === '&&') {
      const op = this.consume().value;
      const right = this.parseEquality();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseEquality(): ExprNode {
    let left = this.parseComparison();
    while (this.peek().kind === 'op' && (this.peek().value === '==' || this.peek().value === '!=')) {
      const op = this.consume().value;
      const right = this.parseComparison();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseComparison(): ExprNode {
    let left = this.parseAdditive();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '<' ||
        this.peek().value === '<=' ||
        this.peek().value === '>' ||
        this.peek().value === '>=')
    ) {
      const op = this.consume().value;
      const right = this.parseAdditive();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(): ExprNode {
    let left = this.parseMultiplicative();
    while (this.peek().kind === 'op' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMultiplicative();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): ExprNode {
    let left = this.parseUnary();
    while (
      this.peek().kind === 'op' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      left = { type: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): ExprNode {
    this.enter();
    try {
      const tok = this.peek();
      if (tok.kind === 'op' && (tok.value === '+' || tok.value === '-' || tok.value === '!')) {
        this.consume();
        return { type: 'unary', op: tok.value, arg: this.parseUnary() };
      }
      return this.parsePower();
    } finally {
      this.leave();
    }
  }

  private parsePower(): ExprNode {
    const left = this.parsePrimary();
    if (this.peek().kind === 'op' && (this.peek().value === '^' || this.peek().value === '**')) {
      this.consume();
      // Right-associative; allow unary minus on exponent such as 2^-3 or exp(-x)^-1
      const right = this.parseUnary();
      return { type: 'binary', op: '^', left, right };
    }
    return left;
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek();
    if (tok.kind === 'number') {
      this.consume();
      const num = Number(tok.value);
      if (!Number.isFinite(num)) {
        throw new Error(`无效数值 "${tok.value}"`);
      }
      return { type: 'number', value: num };
    }

    if (tok.kind === 'string') {
      this.consume();
      return { type: 'string', value: tok.value };
    }

    if (tok.kind === 'ident') {
      this.consume();
      if (this.peek().kind === 'lparen') {
        this.consume();
        const args: ExprNode[] = [];
        if (this.peek().kind !== 'rparen') {
          while (true) {
            args.push(this.parseTernary());
            if (this.peek().kind === 'comma') {
              this.consume();
              continue;
            }
            break;
          }
        }
        if (this.peek().kind !== 'rparen') {
          throw new Error(`函数 ${tok.value}(...) 缺少右括号`);
        }
        this.consume();
        return { type: 'call', callee: tok.value, args };
      }
      return { type: 'ident', name: tok.value };
    }

    if (tok.kind === 'lparen') {
      this.consume();
      const expr = this.parseTernary();
      if (this.peek().kind !== 'rparen') {
        throw new Error('缺少右括号 ")"');
      }
      this.consume();
      return expr;
    }

    throw new Error(`公式语法错误: 意外的 "${tok.value || '结尾'}"`);
  }
}

export function isAllowedMathFunction(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(SAFE_FUNCTIONS, name.toLowerCase());
}

export function validateMathAstCalls(node: ExprNode, extraAllowed?: ReadonlySet<string>): void {
  switch (node.type) {
    case 'unary':
      validateMathAstCalls(node.arg, extraAllowed);
      return;
    case 'binary':
      validateMathAstCalls(node.left, extraAllowed);
      validateMathAstCalls(node.right, extraAllowed);
      return;
    case 'ternary':
      validateMathAstCalls(node.cond, extraAllowed);
      validateMathAstCalls(node.whenTrue, extraAllowed);
      validateMathAstCalls(node.whenFalse, extraAllowed);
      return;
    case 'call': {
      const lower = node.callee.toLowerCase();
      if (!isAllowedMathFunction(lower) && !extraAllowed?.has(lower)) {
        throw new Error(`不允许的函数调用: ${node.callee}`);
      }
      for (const arg of node.args) {
        validateMathAstCalls(arg, extraAllowed);
      }
      return;
    }
    default:
      return;
  }
}

export function parseMathExpression(source: string): ExprNode {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new Error('公式为空');
  }
  const tokens = tokenize(trimmed);
  return new ExpressionParser(tokens).parse();
}

export function evaluateMathAst(node: ExprNode, ctx: EvalContext): number {
  const evalNode = (n: ExprNode): number => evaluateMathAst(n, ctx);

  switch (node.type) {
    case 'number':
      return node.value;

    case 'string':
      return Number.NaN;

    case 'ident': {
      const resolved = ctx.resolveVar(node.name);
      if (!Number.isNaN(resolved)) return resolved;
      const lower = node.name.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(MATH_CONSTANTS, lower)) {
        return MATH_CONSTANTS[lower];
      }
      return Number.NaN;
    }

    case 'unary': {
      const v = evalNode(node.arg);
      if (!Number.isFinite(v)) return Number.NaN;
      if (node.op === '+') return +v;
      if (node.op === '-') return -v;
      return v ? 0 : 1;
    }

    case 'ternary': {
      const c = evalNode(node.cond);
      if (Number.isNaN(c)) return Number.NaN;
      return c !== 0 ? evalNode(node.whenTrue) : evalNode(node.whenFalse);
    }

    case 'binary': {
      if (node.op === '&&') {
        const l = evalNode(node.left);
        if (!Number.isFinite(l)) return Number.NaN;
        if (!l) return 0;
        const r = evalNode(node.right);
        return Number.isFinite(r) ? (r ? 1 : 0) : Number.NaN;
      }
      if (node.op === '||') {
        const l = evalNode(node.left);
        if (!Number.isFinite(l)) return Number.NaN;
        if (l) return 1;
        const r = evalNode(node.right);
        return Number.isFinite(r) ? (r ? 1 : 0) : Number.NaN;
      }
      const l = evalNode(node.left);
      const r = evalNode(node.right);
      if (!Number.isFinite(l) || !Number.isFinite(r)) return Number.NaN;
      switch (node.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          return l / r;
        case '%':
          return l % r;
        case '^':
          return Math.pow(l, r);
        case '<':
          return l < r ? 1 : 0;
        case '<=':
          return l <= r ? 1 : 0;
        case '>':
          return l > r ? 1 : 0;
        case '>=':
          return l >= r ? 1 : 0;
        case '==':
          return l === r ? 1 : 0;
        case '!=':
          return l !== r ? 1 : 0;
        default:
          return Number.NaN;
      }
    }

    case 'call': {
      if (ctx.resolveCall) {
        const custom = ctx.resolveCall(node.callee, node.args, evalNode);
        if (custom !== undefined) return custom;
      }
      const fn = SAFE_FUNCTIONS[node.callee.toLowerCase()];
      if (!fn) {
        throw new Error(`不允许的函数调用: ${node.callee}`);
      }
      const evaluatedArgs = node.args.map(evalNode);
      if (evaluatedArgs.some((v) => !Number.isFinite(v))) {
        return Number.NaN;
      }
      return fn(...evaluatedArgs);
    }
  }
}
