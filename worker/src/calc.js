// Safe calculator engine (no eval / new Function: Workers and the page CSP forbid both).
// makeCalc() is self-contained so the same source runs in the Worker, in the tests, and in the
// browser (served as `(${makeCalc})()` from /static/desk.js).
export function makeCalc() {
  function tokenize(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === " " || c === "\t" || c === "\n") { i++; continue; }
      if (/[0-9.]/.test(c)) { let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++; out.push({ t: "num", v: Number(src.slice(i, j)) }); i = j; continue; }
      if (/[A-Za-z_]/.test(c)) { let j = i; while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++; out.push({ t: "id", v: src.slice(i, j) }); i = j; continue; }
      if (c === '"') { const j = src.indexOf('"', i + 1); if (j < 0) throw new Error("unclosed string"); out.push({ t: "str", v: src.slice(i + 1, j) }); i = j + 1; continue; }
      const two = src.slice(i, i + 2);
      if (["<=", ">=", "==", "!="].includes(two)) { out.push({ t: "op", v: two }); i += 2; continue; }
      if ("+-*/(),<>".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
      throw new Error("bad character " + c);
    }
    return out;
  }
  function parse(src) {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const take = (v) => { const t = toks[p]; if (!t || (v && t.v !== v)) throw new Error("expected " + (v || "token")); p++; return t; };
    function cmp() {
      let l = add();
      while (peek() && ["<", ">", "<=", ">=", "==", "!="].includes(peek().v)) { const op = take().v; l = { k: "bin", op, l, r: add() }; }
      return l;
    }
    function add() {
      let l = mul();
      while (peek() && (peek().v === "+" || peek().v === "-") && peek().t === "op") { const op = take().v; l = { k: "bin", op, l, r: mul() }; }
      return l;
    }
    function mul() {
      let l = unary();
      while (peek() && (peek().v === "*" || peek().v === "/") && peek().t === "op") { const op = take().v; l = { k: "bin", op, l, r: unary() }; }
      return l;
    }
    function unary() {
      if (peek() && peek().t === "op" && peek().v === "-") { take(); return { k: "neg", e: unary() }; }
      return atom();
    }
    function atom() {
      const t = take();
      if (t.t === "num") return { k: "num", v: t.v };
      if (t.t === "str") return { k: "str", v: t.v };
      if (t.t === "op" && t.v === "(") { const e = cmp(); take(")"); return e; }
      if (t.t === "id") {
        if (peek() && peek().v === "(") {
          take("(");
          const args = [];
          if (peek() && peek().v !== ")") { args.push(cmp()); while (peek() && peek().v === ",") { take(","); args.push(cmp()); } }
          take(")");
          return { k: "call", f: t.v.toLowerCase(), args };
        }
        return { k: "var", v: t.v };
      }
      throw new Error("unexpected " + t.v);
    }
    const ast = cmp();
    if (p !== toks.length) throw new Error("trailing input");
    return ast;
  }
  const todayDays = () => Math.floor(Date.now() / 864e5);
  function ev(n, vars) {
    switch (n.k) {
      case "num": case "str": return n.v;
      case "var": if (!(n.v in vars)) throw new Error("unknown input " + n.v); return vars[n.v];
      case "neg": return -ev(n.e, vars);
      case "bin": {
        const a = ev(n.l, vars), b = ev(n.r, vars);
        switch (n.op) {
          case "+": return a + b; case "-": return a - b; case "*": return a * b;
          case "/": if (b === 0) throw new Error("division by zero"); return a / b;
          case "<": return a < b; case ">": return a > b; case "<=": return a <= b; case ">=": return a >= b;
          case "==": return a === b; case "!=": return a !== b;
        }
        break;
      }
      case "call": {
        if (n.f === "if") { if (n.args.length !== 3) throw new Error("if needs 3 arguments"); return ev(n.args[0], vars) ? ev(n.args[1], vars) : ev(n.args[2], vars); }
        const a = n.args.map((x) => ev(x, vars));
        switch (n.f) {
          case "round": { const d = a.length > 1 ? a[1] : 0; const m = Math.pow(10, d); return Math.round((a[0] + Number.EPSILON) * m) / m; }
          case "max": return Math.max(...a); case "min": return Math.min(...a); case "abs": return Math.abs(a[0]);
          case "and": return a.every(Boolean); case "or": return a.some(Boolean);
          case "today": return todayDays();
        }
        throw new Error("unknown function " + n.f);
      }
    }
    throw new Error("bad node");
  }
  // values: raw form values keyed by input id (strings or numbers). pct -> fraction; date -> days since epoch.
  function normalise(instr, values) {
    const vars = {};
    for (const [id, , type, dflt] of instr.inputs) {
      let raw = values && values[id] !== undefined && values[id] !== "" ? values[id] : dflt;
      if (type === "date") {
        const ms = raw ? Date.parse(String(raw)) : Date.now() - 30 * 864e5;
        if (!Number.isFinite(ms)) throw new Error("bad date for " + id);
        vars[id] = Math.floor(ms / 864e5);
        continue;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) throw new Error("enter a number for " + id);
      vars[id] = type === "pct" ? num / 100 : num;
    }
    return vars;
  }
  function run(instr, values) {
    const vars = normalise(instr, values);
    return instr.outs.map(([label, expr, fmt]) => {
      try { return { label, fmt, value: ev(parse(expr), vars) }; }
      catch (er) { return { label, fmt, error: er.message }; }
    });
  }
  function format(r) {
    if (r.error) return "Check inputs (" + r.error + ")";
    if (r.fmt === "text") return String(r.value);
    const v = Number(r.value);
    if (!Number.isFinite(v)) return "n/a";
    if (r.fmt === "pctnum") return v.toLocaleString("en-US", { maximumFractionDigits: 2 }) + "%";
    if (r.fmt === "days") return Math.round(v).toLocaleString("en-US") + " days";
    if (r.fmt === "money") return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }
  return { tokenize, parse, evaluate: ev, normalise, run, format };
}
