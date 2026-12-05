"use strict";

const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");

/**
 * 🔍 PHP Tokenizer, Hierarchy-Aware Laravel Route & Controller Analyzer,
 * and Blade-Aware Form/Controller Extractor (Zero external AST deps).
 *
 * Digunakan bersama oleh Guards (Phase 2/3) dan Scanners (Phase 3) sebagai
 * satu sumber kebenaran agar tidak terjadi duplikasi atau false-positive regex 1-baris.
 */

// ── 1. PHP Lexer / Tokenizer ────────────────────────────────────────────────

/**
 * Tokenize PHP source cleanly while skipping comments and preserving string/var/ident boundaries.
 * @param {string} src
 * @returns {Array<{type: string, value: string, start: number, end: number, line: number}>}
 */
function tokenizePhp(src) {
  const s = String(src || "");
  const tokens = [];
  let i = 0;
  let line = 1;
  const n = s.length;

  const push = (type, value, start, end, startLine) => {
    tokens.push({ type, value, start, end, line: startLine });
  };

  while (i < n) {
    const ch = s[i];
    if (ch === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Line comments // or #
    if (
      (ch === "/" && s[i + 1] === "/") ||
      (ch === "#" && s[i + 1] !== "[")
    ) {
      while (i < n && s[i] !== "\n") i++;
      continue;
    }

    // Block comment /* ... */
    if (ch === "/" && s[i + 1] === "*") {
      i += 2;
      while (i < n && !(s[i] === "*" && s[i + 1] === "/")) {
        if (s[i] === "\n") line++;
        i++;
      }
      i += 2;
      continue;
    }

    // Strings '...' or "..."
    if (ch === "'" || ch === '"') {
      const quote = ch;
      const start = i;
      const startLine = line;
      i++;
      let val = "";
      while (i < n) {
        const c = s[i];
        if (c === "\n") line++;
        if (c === "\\" && i + 1 < n) {
          val += s[i + 1];
          i += 2;
          continue;
        }
        if (c === quote) {
          i++;
          break;
        }
        val += c;
        i++;
      }
      push("string", val, start, i, startLine);
      continue;
    }

    // Multi-char operators ::, ->, =>, ??
    const two = s.slice(i, i + 2);
    if (two === "::" || two === "->" || two === "=>" || two === "??") {
      push("op", two, i, i + 2, line);
      i += 2;
      continue;
    }

    // Variables $foo
    if (ch === "$" && i + 1 < n && /[A-Za-z_]/.test(s[i + 1])) {
      const start = i;
      const startLine = line;
      i++;
      while (i < n && /[A-Za-z0-9_]/.test(s[i])) i++;
      push("var", s.slice(start, i), start, i, startLine);
      continue;
    }

    // Identifiers / keywords / namespaces
    if (/[A-Za-z_\\]/.test(ch)) {
      const start = i;
      const startLine = line;
      i++;
      while (i < n && /[A-Za-z0-9_\\]/.test(s[i])) i++;
      push("ident", s.slice(start, i), start, i, startLine);
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      const start = i;
      const startLine = line;
      while (i < n && /[0-9.]/.test(s[i])) i++;
      push("number", s.slice(start, i), start, i, startLine);
      continue;
    }

    // Single punctuation
    push("punct", ch, i, i + 1, line);
    i++;
  }
  return tokens;
}

/** Find matching closing delimiter index from open token index `openIdx`. */
function findMatchingDelimiter(tokens, openIdx, openChar, closeChar) {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === "punct" && t.value === openChar) depth++;
    else if (t.type === "punct" && t.value === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Extract string literals inside a token slice `[from, to]`. */
function extractStringValues(tokens, from, to) {
  const out = [];
  for (let i = from; i <= to && i < tokens.length; i++) {
    if (tokens[i].type === "string") out.push(tokens[i].value);
  }
  return out;
}

/** Split top-level comma-separated argument ranges inside (...) or [...]. */
function splitTopLevelArgs(tokens, startIdx, endIdx) {
  const args = [];
  let curStart = startIdx;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  for (let i = startIdx; i <= endIdx; i++) {
    const t = tokens[i];
    if (t.type === "punct") {
      if (t.value === "(") paren++;
      else if (t.value === ")") paren--;
      else if (t.value === "[") bracket++;
      else if (t.value === "]") bracket--;
      else if (t.value === "{") brace++;
      else if (t.value === "}") brace--;
      else if (
        t.value === "," &&
        paren === 0 &&
        bracket === 0 &&
        brace === 0
      ) {
        args.push([curStart, i - 1]);
        curStart = i + 1;
      }
    }
  }
  if (curStart <= endIdx) args.push([curStart, endIdx]);
  return args;
}

function joinPaths(base, sub) {
  const clean = (p) => String(p || "").replace(/^\/+|\/+$/g, "");
  const parts = [clean(base), clean(sub)].filter(Boolean);
  return "/" + parts.join("/");
}

function normalizeMiddlewareList(list) {
  return [...new Set((list || []).map((m) => String(m).trim()).filter(Boolean))];
}

// ── 2. Hierarchy-Aware Laravel Route Parser ─────────────────────────────────

const ROUTE_HTTP_VERBS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "any",
  "match",
  "view",
  "redirect",
  "resource",
  "apiResource",
  "singleton",
]);

/**
 * Parse a `Route::...` chain inside `[stmtStart, stmtEnd]` and emit routes with
 * full inherited group prefix/middleware/controller context.
 */
function parseLaravelRoutes(routeCode) {
  const tokens = tokenizePhp(routeCode);
  const routes = [];

  function parseBlock(fromIdx, toIdx, inherited) {
    let i = fromIdx;
    while (i <= toIdx && i < tokens.length) {
      // Look for Route::
      if (
        tokens[i].type === "ident" &&
        tokens[i].value.replace(/^\\+/, "") === "Route" &&
        tokens[i + 1]?.type === "op" &&
        tokens[i + 1].value === "::"
      ) {
        const stmtStart = i;
        // Walk until top-level ';' (respecting nested closures/braces/parens)
        let j = i;
        let paren = 0;
        let bracket = 0;
        let brace = 0;
        while (j <= toIdx && j < tokens.length) {
          const t = tokens[j];
          if (t.type === "punct") {
            if (t.value === "(") paren++;
            else if (t.value === ")") paren--;
            else if (t.value === "[") bracket++;
            else if (t.value === "]") bracket--;
            else if (t.value === "{") brace++;
            else if (t.value === "}") brace--;
            else if (
              t.value === ";" &&
              paren === 0 &&
              bracket === 0 &&
              brace === 0
            ) {
              break;
            }
          }
          j++;
        }
        const stmtEnd = Math.min(j, toIdx);
        parseRouteStatement(stmtStart, stmtEnd, inherited);
        i = stmtEnd + 1;
        continue;
      }
      i++;
    }
  }

  function extractTargetFromArg(tokensSliceStart, tokensSliceEnd) {
    let controller = null;
    let action = null;
    for (let k = tokensSliceStart; k <= tokensSliceEnd; k++) {
      const t = tokens[k];
      if (
        t.type === "ident" &&
        tokens[k + 1]?.type === "op" &&
        tokens[k + 1].value === "::" &&
        tokens[k + 2]?.type === "ident" &&
        tokens[k + 2].value === "class"
      ) {
        controller = t.value.split("\\").pop();
      } else if (t.type === "string" && !controller && t.value.includes("@")) {
        const [c, a] = t.value.split("@");
        controller = c.split("\\").pop();
        action = a || null;
      } else if (t.type === "string" && controller && !action) {
        action = t.value;
      }
    }
    return { controller, action };
  }

  function parseRouteStatement(stmtStart, stmtEnd, inherited) {
    // Collect chained calls: methodName + (argStart..argEnd)
    const calls = [];
    let k = stmtStart + 2; // after Route::
    while (k <= stmtEnd) {
      if (tokens[k]?.type === "ident" && tokens[k + 1]?.value === "(") {
        const name = tokens[k].value;
        const openP = k + 1;
        const closeP = findMatchingDelimiter(tokens, openP, "(", ")");
        if (closeP === -1 || closeP > stmtEnd) break;
        calls.push({ name, openP, closeP });
        k = closeP + 1;
        if (tokens[k]?.type === "op" && tokens[k].value === "->") {
          k++;
        } else {
          break;
        }
      } else {
        k++;
      }
    }

    if (calls.length === 0) return;

    let prefix = inherited.prefix;
    const middleware = [...inherited.middleware];
    const withoutMiddleware = [...inherited.withoutMiddleware];
    let controller = inherited.controller;
    let leafCall = null;
    let groupBodyRange = null;

    for (const c of calls) {
      const lname = c.name;
      if (lname === "prefix") {
        const strs = extractStringValues(tokens, c.openP + 1, c.closeP - 1);
        if (strs[0]) prefix = joinPaths(prefix, strs[0]);
      } else if (lname === "middleware") {
        const strs = extractStringValues(tokens, c.openP + 1, c.closeP - 1);
        middleware.push(...strs);
      } else if (lname === "withoutMiddleware") {
        const strs = extractStringValues(tokens, c.openP + 1, c.closeP - 1);
        withoutMiddleware.push(...strs);
      } else if (lname === "controller") {
        const target = extractTargetFromArg(c.openP + 1, c.closeP - 1);
        if (target.controller) controller = target.controller;
      } else if (lname === "group") {
        const args = splitTopLevelArgs(tokens, c.openP + 1, c.closeP - 1);
        if (args.length === 2) {
          // Route::group(['prefix' => 'admin', 'middleware' => ['auth']], fn)
          const [arrStart, arrEnd] = args[0];
          for (let t = arrStart; t <= arrEnd - 2; t++) {
            if (
              tokens[t]?.type === "string" &&
              tokens[t + 1]?.value === "=>"
            ) {
              const key = tokens[t].value;
              // find end of value entry (comma or end of bracket)
              let valEnd = t + 2;
              let br = 0;
              while (valEnd <= arrEnd) {
                if (tokens[valEnd].value === "[") br++;
                else if (tokens[valEnd].value === "]") br--;
                else if (tokens[valEnd].value === "," && br === 0) break;
                valEnd++;
              }
              const vals = extractStringValues(tokens, t + 2, valEnd - 1);
              if (key === "prefix" && vals[0]) {
                prefix = joinPaths(prefix, vals[0]);
              } else if (key === "middleware") {
                middleware.push(...vals);
              }
            }
          }
        }
        const cbArg = args[args.length - 1];
        if (cbArg) {
          for (let t = cbArg[0]; t <= cbArg[1]; t++) {
            if (tokens[t]?.type === "punct" && tokens[t].value === "{") {
              const closeB = findMatchingDelimiter(tokens, t, "{", "}");
              if (closeB !== -1 && closeB <= cbArg[1]) {
                groupBodyRange = [t + 1, closeB - 1];
              }
              break;
            }
          }
        }
      } else if (ROUTE_HTTP_VERBS.has(lname)) {
        leafCall = c;
      }
    }

    const effectiveMw = normalizeMiddlewareList(
      middleware.filter((m) => !withoutMiddleware.includes(m)),
    );

    if (groupBodyRange) {
      parseBlock(groupBodyRange[0], groupBodyRange[1], {
        prefix,
        middleware: effectiveMw,
        withoutMiddleware,
        controller,
      });
      return;
    }

    if (leafCall) {
      const args = splitTopLevelArgs(
        tokens,
        leafCall.openP + 1,
        leafCall.closeP - 1,
      );
      let rawUri = "/";
      let targetArg = null;
      if (leafCall.name === "match" && args.length >= 2) {
        const uriStrs = extractStringValues(tokens, args[1][0], args[1][1]);
        rawUri = uriStrs[0] || "/";
        targetArg = args[2] || null;
      } else if (args.length >= 1) {
        const uriStrs = extractStringValues(tokens, args[0][0], args[0][1]);
        rawUri = uriStrs[0] || "/";
        targetArg = args[1] || null;
      }
      const target = targetArg
        ? extractTargetFromArg(targetArg[0], targetArg[1])
        : { controller: null, action: null };
      const finalCtrl = target.controller || controller;
      const finalAction =
        target.action ||
        (leafCall.name === "resource" || leafCall.name === "apiResource"
          ? "*"
          : null);
      const fullPath = joinPaths(prefix, rawUri);
      routes.push({
        method: leafCall.name.toUpperCase(),
        rawUri,
        fullPath,
        line: tokens[stmtStart].line,
        statementStart: tokens[stmtStart].start,
        statementEnd: tokens[stmtEnd].end,
        middleware: effectiveMw,
        inheritedMiddleware: [...inherited.middleware],
        controller: finalCtrl,
        action: finalAction,
      });
    }
  }

  parseBlock(0, tokens.length - 1, {
    prefix: "",
    middleware: [],
    withoutMiddleware: [],
    controller: null,
  });

  return routes;
}

// ── 3. Controller __construct / HasMiddleware / Policy Inspector ────────────

/**
 * Inspect a PHP Controller source file for constructor middleware, Laravel 11
 * `HasMiddleware::middleware()`, and per-method `authorize` / `Gate::authorize` / `abort_unless`.
 */
function analyzeControllerAuth(controllerCode) {
  const src = String(controllerCode || "");
  const tokens = tokenizePhp(src);
  let className = null;
  const constructorMiddleware = []; // [{ middleware, only, except }]
  const methodAuth = {}; // methodName -> { hasAuthorize, hasPolicy, hasRoleCheck, hasMassAssignRisk, validatesFields: string[] }

  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === "ident" && tokens[i].value === "class" && tokens[i + 1]?.type === "ident") {
      className = tokens[i + 1].value;
      break;
    }
  }

  function extractMethodTokens(name) {
    for (let i = 0; i < tokens.length - 2; i++) {
      if (
        tokens[i].type === "ident" &&
        tokens[i].value === "function" &&
        tokens[i + 1]?.type === "ident" &&
        tokens[i + 1].value === name
      ) {
        const openP = i + 2;
        if (tokens[openP]?.value !== "(") continue;
        const closeP = findMatchingDelimiter(tokens, openP, "(", ")");
        if (closeP === -1) continue;
        let braceIdx = closeP + 1;
        while (braceIdx < tokens.length && tokens[braceIdx].value !== "{") {
          if (tokens[braceIdx].value === ";") {
            braceIdx = -1;
            break;
          }
          braceIdx++;
        }
        if (braceIdx === -1 || braceIdx >= tokens.length) continue;
        const closeB = findMatchingDelimiter(tokens, braceIdx, "{", "}");
        if (closeB === -1) continue;
        return {
          bodyStart: braceIdx + 1,
          bodyEnd: closeB - 1,
          rawBody: src.slice(tokens[braceIdx].start, tokens[closeB].end),
        };
      }
    }
    return null;
  }

  // Inspect __construct() $this->middleware(...)
  const ctor = extractMethodTokens("__construct");
  if (ctor) {
    const body = ctor.rawBody;
    const mwCalls = body.matchAll(
      /\$this->middleware\(\s*([^)]+)\)(?:\s*->\s*(only|except)\(\s*([^)]+)\))?/g,
    );
    for (const m of mwCalls) {
      const mws = [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
      const modKind = m[2] || null;
      const targets = m[3]
        ? [...m[3].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1])
        : null;
      for (const mw of mws) {
        constructorMiddleware.push({
          middleware: mw,
          only: modKind === "only" ? targets : null,
          except: modKind === "except" ? targets : null,
        });
      }
    }
  }

  // Inspect Laravel 11 static middleware()
  const staticMw = extractMethodTokens("middleware");
  if (staticMw) {
    const body = staticMw.rawBody;
    for (const m of body.matchAll(/new\s+Middleware\(\s*['"]([^'"]+)['"](?:[^)]*only:\s*\[([^\]]+)\])?(?:[^)]*except:\s*\[([^\]]+)\])?\s*\)/g)) {
      const only = m[2] ? [...m[2].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]) : null;
      const except = m[3] ? [...m[3].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]) : null;
      constructorMiddleware.push({ middleware: m[1], only, except });
    }
    if (constructorMiddleware.length === 0) {
      for (const m of body.matchAll(/['"]((?:auth|role|can)[^'"]*)['"]/g)) {
        constructorMiddleware.push({ middleware: m[1], only: null, except: null });
      }
    }
  }

  // Inspect public methods
  for (let i = 0; i < tokens.length - 3; i++) {
    if (
      tokens[i].type === "ident" &&
      tokens[i].value === "function" &&
      tokens[i + 1]?.type === "ident"
    ) {
      const mName = tokens[i + 1].value;
      if (mName === "__construct" || mName === "middleware") continue;
      const mInfo = extractMethodTokens(mName);
      if (!mInfo) continue;
      const body = mInfo.rawBody;
      const hasAuthorize =
        /\$this->authorize(?:ForUser)?\s*\(/.test(body) ||
        /\bGate::(?:authorize|allows|denies|forUser)\s*\(/.test(body) ||
        /\babort_(?:if|unless)\s*\(/.test(body);
      const hasRoleCheck =
        /\bhasRole\s*\(|\bcanAccessAdminPanel\s*\(|\brole\s*===|\bin_array\s*\([^)]*role/.test(
          body,
        );
      const hasMassAssignRisk =
        /(?:::create|::update|->update|->fill)\s*\(\s*\$request->all\(\s*\)\s*\)/.test(
          body,
        );

      const validatesFields = new Set();
      for (const vm of body.matchAll(/\$request->validate\(\s*\[([\s\S]*?)\]\s*\)/g)) {
        for (const fm of vm[1].matchAll(/['"]([a-zA-Z0-9_]+)['"]\s*=>/g)) {
          validatesFields.add(fm[1]);
        }
      }
      // Also detect FormRequest parameter typehint
      const paramStart = tokens[i + 2]?.start ?? 0;
      const braceStart = mInfo ? tokens[mInfo.bodyStart - 1]?.start ?? paramStart : paramStart;
      const sigSlice = src.slice(paramStart, braceStart);
      const formRequestMatch = sigSlice.match(/\b([A-Z]\w*Request)\s+\$\w+/);

      methodAuth[mName] = {
        hasAuthorize,
        hasRoleCheck,
        hasMassAssignRisk,
        validatesFields: [...validatesFields],
        formRequest: formRequestMatch ? formRequestMatch[1] : null,
      };
    }
  }

  function middlewaresForMethod(methodName) {
    const res = [];
    for (const cm of constructorMiddleware) {
      if (cm.only && methodName && methodName !== "*" && !cm.only.includes(methodName)) {
        continue;
      }
      if (cm.except && methodName && methodName !== "*" && cm.except.includes(methodName)) {
        continue;
      }
      res.push(cm.middleware);
    }
    return normalizeMiddlewareList(res);
  }

  return {
    className,
    constructorMiddleware,
    methodAuth,
    middlewaresForMethod,
  };
}

/** Extract validation rule field names from a FormRequest PHP class source. */
function extractFormRequestFields(formRequestCode) {
  const fields = new Set();
  const src = String(formRequestCode || "");
  for (const m of src.matchAll(/function\s+rules\s*\([^)]*\)[\s\S]*?return\s*\[([\s\S]*?)\]\s*;/g)) {
    for (const fm of m[1].matchAll(/['"]([a-zA-Z0-9_.*]+)['"]\s*=>/g)) {
      fields.add(fm[1].split(".")[0]);
    }
  }
  return [...fields];
}

// ── 4. Optional Live Laravel Route Collection Inspection ────────────────────

/**
 * Bila artisan & vendor tersedia dan `runArtisan: true`, jalankan `php artisan route:list --json`.
 * Fail-soft: selalu mengembalikan null jika tidak tersedia atau gagal.
 */
function inspectLaravelRouteCollection(projectPath, options = {}) {
  if (!projectPath || options.runArtisan !== true) return null;
  const artisan = path.join(projectPath, "artisan");
  const vendor = path.join(projectPath, "vendor", "autoload.php");
  if (!fs.existsSync(artisan) || !fs.existsSync(vendor)) return null;
  try {
    const out = execFileSync("php", [artisan, "route:list", "--json"], {
      cwd: projectPath,
      timeout: options.timeoutMs || 8000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

module.exports = {
  tokenizePhp,
  parseLaravelRoutes,
  analyzeControllerAuth,
  extractFormRequestFields,
  inspectLaravelRouteCollection,
  joinPaths,
  normalizeMiddlewareList,
};
