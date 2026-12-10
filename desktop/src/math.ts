// Безопасный локальный рендерер LaTeX → MathML (#56): без eval, без внешних зависимостей,
// работает офлайн в заметках, досках, презентациях и при векторном экспорте в PDF.

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

const GREEK: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε",
  zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
  lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ",
  sigma: "σ", tau: "τ", upsilon: "υ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
  Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
};

const SYMBOLS: Record<string, string> = {
  pm: "±", mp: "∓", times: "×", div: "÷", cdot: "·", ast: "∗", star: "⋆",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼",
  propto: "∝", infty: "∞", partial: "∂", nabla: "∇", forall: "∀", exists: "∃",
  in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇",
  cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅",
  to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔",
  Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", iff: "⇔", mapsto: "↦",
  sum: "∑", prod: "∏", int: "∫", iint: "∬", oint: "∮",
  ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱",
  langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
  quad: "\u2001", qquad: "\u2001\u2001", ",": "\u2009", ";": "\u2005", "!": "",
};

const FUNCTIONS = new Set([
  "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
  "sinh", "cosh", "tanh", "log", "ln", "exp", "lim", "min", "max", "sup", "inf", "det", "gcd", "mod",
]);

const BB: Record<string, string> = {
  R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ", E: "𝔼",
};

interface Parser {
  src: string;
  pos: number;
}

function skipWs(p: Parser) {
  while (p.pos < p.src.length && /\s/.test(p.src[p.pos])) p.pos++;
}

function readGroup(p: Parser): string {
  skipWs(p);
  if (p.pos >= p.src.length) throw new Error("неожиданный конец формулы");
  if (p.src[p.pos] === "{") {
    p.pos++;
    let depth = 1;
    const start = p.pos;
    while (p.pos < p.src.length && depth > 0) {
      const ch = p.src[p.pos];
      if (ch === "\\" && p.pos + 1 < p.src.length) { p.pos += 2; continue; }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      p.pos++;
    }
    if (depth !== 0) throw new Error("незакрытая фигурная скобка {");
    return p.src.slice(start, p.pos - 1);
  }
  if (p.src[p.pos] === "\\") {
    const start = p.pos;
    p.pos++;
    if (p.pos < p.src.length && /[A-Za-z]/.test(p.src[p.pos])) {
      while (p.pos < p.src.length && /[A-Za-z]/.test(p.src[p.pos])) p.pos++;
    } else if (p.pos < p.src.length) {
      p.pos++;
    }
    return p.src.slice(start, p.pos);
  }
  return p.src[p.pos++];
}

function readBracketOpt(p: Parser): string | null {
  skipWs(p);
  if (p.src[p.pos] !== "[") return null;
  p.pos++;
  const start = p.pos;
  while (p.pos < p.src.length && p.src[p.pos] !== "]") p.pos++;
  if (p.pos >= p.src.length) throw new Error("незакрытая квадратная скобка [");
  const out = p.src.slice(start, p.pos);
  p.pos++;
  return out;
}

function parseAtom(p: Parser): string {
  skipWs(p);
  if (p.pos >= p.src.length) return "";
  const ch = p.src[p.pos];

  if (ch === "{") {
    const inner = readGroup(p);
    return `<mrow>${parseSeq(inner)}</mrow>`;
  }

  if (ch === "\\") {
    p.pos++;
    if (p.pos >= p.src.length) return "";
    let cmd = "";
    if (/[A-Za-z]/.test(p.src[p.pos])) {
      while (p.pos < p.src.length && /[A-Za-z]/.test(p.src[p.pos])) cmd += p.src[p.pos++];
    } else {
      cmd = p.src[p.pos++];
    }

    if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac") {
      const num = readGroup(p);
      const den = readGroup(p);
      return `<mfrac><mrow>${parseSeq(num)}</mrow><mrow>${parseSeq(den)}</mrow></mfrac>`;
    }
    if (cmd === "sqrt") {
      const opt = readBracketOpt(p);
      const body = readGroup(p);
      return opt
        ? `<mroot><mrow>${parseSeq(body)}</mrow><mrow>${parseSeq(opt)}</mrow></mroot>`
        : `<msqrt><mrow>${parseSeq(body)}</mrow></msqrt>`;
    }
    if (cmd === "text" || cmd === "textrm" || cmd === "mathrm") {
      const t = readGroup(p);
      return `<mtext>${esc(t)}</mtext>`;
    }
    if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm") {
      const t = readGroup(p);
      return `<mrow mathvariant="bold">${parseSeq(t)}</mrow>`;
    }
    if (cmd === "mathbb") {
      const t = readGroup(p).trim();
      return `<mi mathvariant="double-struck">${esc(BB[t] ?? t)}</mi>`;
    }
    if (cmd === "hat" || cmd === "bar" || cmd === "vec" || cmd === "tilde" || cmd === "overline") {
      const body = readGroup(p);
      const accent: Record<string, string> = { hat: "^", bar: "¯", vec: "→", tilde: "~", overline: "¯" };
      return `<mover accent="true"><mrow>${parseSeq(body)}</mrow><mo>${accent[cmd]}</mo></mover>`;
    }
    if (cmd === "left" || cmd === "right") {
      skipWs(p);
      if (p.pos < p.src.length) {
        let d = p.src[p.pos++];
        if (d === "\\" && p.pos < p.src.length) d = p.src[p.pos++];
        if (d === ".") return "";
        return `<mo stretchy="true">${esc(d)}</mo>`;
      }
      return "";
    }
    if (cmd === "begin") {
      const env = readGroup(p).trim();
      const endTag = `\\end{${env}}`;
      const endIdx = p.src.indexOf(endTag, p.pos);
      if (endIdx < 0) throw new Error(`нет ${endTag}`);
      const content = p.src.slice(p.pos, endIdx);
      p.pos = endIdx + endTag.length;
      const rows = content.split(/\\\\/).map((r) => r.trim()).filter(Boolean);
      const mrows = rows.map((r) => {
        const cols = r.split("&").map((c) => `<mtd>${parseSeq(c.trim())}</mtd>`).join("");
        return `<mtr>${cols}</mtr>`;
      }).join("");
      const fences: Record<string, [string, string]> = {
        pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"],
        vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"], cases: ["{", ""],
      };
      const [l, r] = fences[env] ?? ["", ""];
      return `<mrow>${l ? `<mo stretchy="true">${l}</mo>` : ""}<mtable>${mrows}</mtable>${r ? `<mo stretchy="true">${r}</mo>` : ""}</mrow>`;
    }
    if (cmd in GREEK) return `<mi>${GREEK[cmd]}</mi>`;
    if (cmd in SYMBOLS) {
      const sym = SYMBOLS[cmd];
      return sym ? `<mo>${esc(sym)}</mo>` : "";
    }
    if (FUNCTIONS.has(cmd)) return `<mi mathvariant="normal">${cmd}</mi>`;
    if (cmd === "{" || cmd === "}" || cmd === "%" || cmd === "$" || cmd === "_" || cmd === "#") {
      return `<mo>${esc(cmd)}</mo>`;
    }
    return `<mi>${esc(cmd)}</mi>`;
  }

  if (/[0-9]/.test(ch)) {
    let num = "";
    while (p.pos < p.src.length && /[0-9.]/.test(p.src[p.pos])) num += p.src[p.pos++];
    return `<mn>${esc(num)}</mn>`;
  }
  if (/[A-Za-zА-Яа-яЁё]/.test(ch)) {
    p.pos++;
    return `<mi>${esc(ch)}</mi>`;
  }
  p.pos++;
  return `<mo>${esc(ch)}</mo>`;
}

function parseSeq(src: string): string {
  const p: Parser = { src, pos: 0 };
  const out: string[] = [];
  while (p.pos < p.src.length) {
    skipWs(p);
    if (p.pos >= p.src.length) break;
    let base = parseAtom(p);
    let sub: string | null = null;
    let sup: string | null = null;
    while (p.pos < p.src.length) {
      skipWs(p);
      const next = p.src[p.pos];
      if (next === "_" && sub === null) {
        p.pos++;
        sub = `<mrow>${parseSeq(readGroup(p))}</mrow>`;
      } else if (next === "^" && sup === null) {
        p.pos++;
        sup = `<mrow>${parseSeq(readGroup(p))}</mrow>`;
      } else {
        break;
      }
    }
    const isBigOp = base === "<mo>∑</mo>" || base === "<mo>∏mo>" || base === "<mo>∏</mo>" || base === "<mo>∫</mo>" || base === '<mi mathvariant="normal">lim</mi>';
    if (sub && sup) {
      base = isBigOp ? `<munderover>${base}${sub}${sup}</munderover>` : `<msubsup>${base}${sub}${sup}</msubsup>`;
    } else if (sub) {
      base = isBigOp ? `<munder>${base}${sub}</munder>` : `<msub>${base}${sub}</msub>`;
    } else if (sup) {
      base = isBigOp ? `<mover>${base}${sup}</mover>` : `<msup>${base}${sup}</msup>`;
    }
    out.push(base);
  }
  return out.join("");
}

/** Превращает исходный LaTeX в безопасный MathML (trust: false, без raw HTML и скриптов). */
export function renderLatexMath(tex: string, display = false): { ok: true; html: string } | { ok: false; error: string } {
  const trimmed = tex.trim();
  if (!trimmed) return { ok: false, error: "пустая формула" };
  try {
    const body = parseSeq(trimmed);
    const mode = display ? ' display="block"' : "";
    return {
      ok: true,
      html: `<math xmlns="http://www.w3.org/1998/Math/MathML"${mode}><mrow>${body}</mrow></math>`,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "ошибка синтаксиса LaTeX" };
  }
}
