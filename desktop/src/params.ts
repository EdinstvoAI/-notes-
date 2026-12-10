// Параметрические документы (#51): объявление переменных в блоке ```params и вычисление
// формул {{переменная}} / {{= выражение}} в тексте и Markdown-таблицах.
// Без eval/Function: чистый рекурсивный парсер с проверкой циклических зависимостей.

export interface ParamEntry {
  name: string;
  expr: string;
  value?: number | string;
  error?: string;
}

export interface ParamContext {
  entries: ParamEntry[];
  values: Map<string, number | string>;
  errors: Map<string, string>;
}

/** Извлекает все блоки ```params ... ``` из Markdown-документа и вычисляет переменные с проверкой циклов. */
export function evaluateDocumentParams(markdown: string): ParamContext {
  const rawDefs = new Map<string, string>();
  const order: string[] = [];
  const re = /```params\s*\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    for (const line of m[1].split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) continue;
      const eq = /^([A-Za-zА-Яа-яЁё_][A-Za-zА-Яа-яЁё0-9_]*)\s*=\s*(.+)$/.exec(trimmed);
      if (!eq) continue;
      const name = eq[1].trim();
      const expr = eq[2].trim();
      if (!rawDefs.has(name)) order.push(name);
      rawDefs.set(name, expr);
    }
  }

  const values = new Map<string, number | string>();
  const errors = new Map<string, string>();
  const visiting = new Set<string>();

  const resolve = (name: string): number | string => {
    if (values.has(name)) return values.get(name)!;
    if (errors.has(name)) throw new Error(errors.get(name)!);
    if (visiting.has(name)) throw new Error(`цикл: ${[...visiting, name].join(" → ")}`);
    const expr = rawDefs.get(name);
    if (expr === undefined) throw new Error(`неизвестный параметр «${name}»`);
    visiting.add(name);
    try {
      const val = evalExpression(expr, resolve);
      values.set(name, val);
      return val;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "ошибка формулы";
      errors.set(name, msg);
      throw new Error(msg);
    } finally {
      visiting.delete(name);
    }
  };

  const entries: ParamEntry[] = order.map((name) => {
    const expr = rawDefs.get(name)!;
    try {
      const value = resolve(name);
      return { name, expr, value };
    } catch (e) {
      return { name, expr, error: e instanceof Error ? e.message : "ошибка" };
    }
  });

  return { entries, values, errors };
}

/** Вычисляет произвольное выражение `{{= ...}}` или имя параметра `{{name}}` в контексте документа. */
export function evaluateFormula(rawExpr: string, ctx: ParamContext): { ok: true; text: string } | { ok: false; error: string } {
  const expr = rawExpr.replace(/^=/, "").trim();
  if (!expr) return { ok: false, error: "пустая формула" };
  try {
    const val = evalExpression(expr, (name) => {
      if (ctx.values.has(name)) return ctx.values.get(name)!;
      if (ctx.errors.has(name)) throw new Error(ctx.errors.get(name)!);
      throw new Error(`неизвестный параметр «${name}»`);
    });
    return { ok: true, text: formatValue(val) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "ошибка формулы" };
  }
}

export function formatValue(v: number | string): string {
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "∞";
  const rounded = Math.abs(v - Math.round(v)) < 1e-9 ? Math.round(v) : Number(v.toFixed(4));
  return String(rounded);
}

// ——— Безопасный рекурсивный парсер формул (числа, строки, арифметика, сравнения, Excel-функции) ———

type Token =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "id"; v: string }
  | { t: "op"; v: string };

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '"' || ch === "'") {
      const q = ch; i++;
      let s = "";
      while (i < src.length && src[i] !== q) s += src[i++];
      if (i >= src.length) throw new Error("незакрытая строка");
      i++;
      out.push({ t: "str", v: s });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      let n = "";
      while (i < src.length && /[0-9.]/.test(src[i])) n += src[i++];
      const v = Number(n);
      if (Number.isNaN(v)) throw new Error(`неверное число ${n}`);
      out.push({ t: "num", v });
      continue;
    }
    if (/[A-Za-zА-Яа-яЁё_]/.test(ch)) {
      let id = "";
      while (i < src.length && /[A-Za-zА-Яа-яЁё0-9_]/.test(src[i])) id += src[i++];
      out.push({ t: "id", v: id });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "==", "!="].includes(two)) {
      out.push({ t: "op", v: two }); i += 2; continue;
    }
    if ("+-*/^(),<>=".includes(ch)) {
      out.push({ t: "op", v: ch }); i++; continue;
    }
    throw new Error(`неизвестный символ «${ch}»`);
  }
  return out;
}

function asNum(v: number | string): number {
  const n = typeof v === "number" ? v : Number(v);
  if (Number.isNaN(n)) throw new Error(`ожидалось число вместо «${v}»`);
  return n;
}

function evalExpression(src: string, lookup: (name: string) => number | string): number | string {
  const tokens = tokenize(src);
  let i = 0;
  const peek = () => tokens[i];
  const eat = (op?: string) => {
    const tk = tokens[i];
    if (op && (!tk || tk.t !== "op" || tk.v !== op)) throw new Error(`ожидалось «${op}»`);
    i++;
    return tk;
  };

  function parseCompare(): number | string {
    let left = parseAdd();
    while (peek()?.t === "op" && ["<", ">", "<=", ">=", "==", "!=", "="].includes((peek() as { v: string }).v)) {
      const op = (eat() as { v: string }).v;
      const right = parseAdd();
      const l = typeof left === "number" || typeof right === "number" ? asNum(left) : left;
      const r = typeof left === "number" || typeof right === "number" ? asNum(right) : right;
      const res = op === "<" ? l < r : op === ">" ? l > r : op === "<=" ? l <= r
        : op === ">=" ? l >= r : op === "!=" ? l !== r : l === r;
      left = res ? 1 : 0;
    }
    return left;
  }

  function parseAdd(): number | string {
    let left = parseMul();
    while (peek()?.t === "op" && ((peek() as { v: string }).v === "+" || (peek() as { v: string }).v === "-")) {
      const op = (eat() as { v: string }).v;
      const right = parseMul();
      if (op === "+" && (typeof left === "string" || typeof right === "string")) {
        left = String(left) + String(right);
      } else {
        left = op === "+" ? asNum(left) + asNum(right) : asNum(left) - asNum(right);
      }
    }
    return left;
  }

  function parseMul(): number | string {
    let left = parsePow();
    while (peek()?.t === "op" && ((peek() as { v: string }).v === "*" || (peek() as { v: string }).v === "/")) {
      const op = (eat() as { v: string }).v;
      const right = parsePow();
      if (op === "/") {
        const d = asNum(right);
        if (d === 0) throw new Error("деление на ноль");
        left = asNum(left) / d;
      } else {
        left = asNum(left) * asNum(right);
      }
    }
    return left;
  }

  function parsePow(): number | string {
    const base = parseUnary();
    if (peek()?.t === "op" && (peek() as { v: string }).v === "^") {
      eat("^");
      const exp = parsePow();
      return Math.pow(asNum(base), asNum(exp));
    }
    return base;
  }

  function parseUnary(): number | string {
    if (peek()?.t === "op" && (peek() as { v: string }).v === "-") { eat("-"); return -asNum(parseUnary()); }
    if (peek()?.t === "op" && (peek() as { v: string }).v === "+") { eat("+"); return asNum(parseUnary()); }
    return parsePrimary();
  }

  function parsePrimary(): number | string {
    const tk = peek();
    if (!tk) throw new Error("неожиданный конец выражения");
    if (tk.t === "num") { eat(); return tk.v; }
    if (tk.t === "str") { eat(); return tk.v; }
    if (tk.t === "op" && tk.v === "(") {
      eat("(");
      const val = parseCompare();
      eat(")");
      return val;
    }
    if (tk.t === "id") {
      eat();
      if (peek()?.t === "op" && (peek() as { v: string }).v === "(") {
        eat("(");
        const args: (number | string)[] = [];
        if (!(peek()?.t === "op" && (peek() as { v: string }).v === ")")) {
          args.push(parseCompare());
          while (peek()?.t === "op" && (peek() as { v: string }).v === ",") {
            eat(",");
            args.push(parseCompare());
          }
        }
        eat(")");
        return callFn(tk.v.toUpperCase(), args);
      }
      return lookup(tk.v);
    }
    throw new Error(`неожиданный токен`);
  }

  const result = parseCompare();
  if (i < tokens.length) throw new Error("лишние символы в формуле");
  return result;
}

function callFn(name: string, args: (number | string)[]): number | string {
  const nums = () => args.map(asNum);
  switch (name) {
    case "SUM": return nums().reduce((a, b) => a + b, 0);
    case "AVG": { const n = nums(); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : 0; }
    case "MIN": { const n = nums(); return n.length ? Math.min(...n) : 0; }
    case "MAX": { const n = nums(); return n.length ? Math.max(...n) : 0; }
    case "ABS": return Math.abs(asNum(args[0] ?? 0));
    case "SQRT": return Math.sqrt(asNum(args[0] ?? 0));
    case "ROUND": {
      const v = asNum(args[0] ?? 0);
      const d = Math.max(0, Math.min(8, Math.round(asNum(args[1] ?? 0))));
      const k = Math.pow(10, d);
      return Math.round(v * k) / k;
    }
    case "IF": return asNum(args[0] ?? 0) !== 0 ? (args[1] ?? 0) : (args[2] ?? 0);
    default: throw new Error(`неизвестная функция ${name}()`);
  }
}
