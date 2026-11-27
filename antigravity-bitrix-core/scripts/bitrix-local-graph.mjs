#!/usr/bin/env node
/**
 * Zero-dependency 1C-Bitrix /local/ Dependency, Blast-Radius & Dead-Code Graph Analyzer (Node.js 18+, MIT).
 * Clean-room static analyzer tailored specifically to 1C-Bitrix constructs missed by generic AST indexers:
 *   - PHP namespaces, classes/interfaces/traits/enums, `use` imports, inline FQCNs, same-namespace calls, `require/include`
 *   - Bitrix `$APPLICATION->IncludeComponent("ns:name", ...)`
 *   - Bitrix `EventManager::addEventHandler*` / `AddEventHandler(...)`
 *   - `urlrewrite.php` SEF routes (`PATH` and `ID`)
 *   - `/local/ajax/*.php` calls from JS/PHP templates and scripts
 *
 * Usage:
 *   node bitrix-local-graph.mjs [project-root] [--impact <rel-file>] [--dead-code] [--json] [--compact]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const SKIP_DIRS = new Set([
  ".git",
  "bitrix",
  "upload",
  "node_modules",
  "vendor",
  "cache",
  "managed_cache",
  "stack_cache",
  "html_pages",
  "tmp",
  "dist",
  "build",
]);

const BACKUP_RE = /(?:\(copy\)|\(копия\)|\(до\s|backup|\.bak$|\.old$|\.orig$|_old\.|_copy\.)/i;

/**
 * @param {string} p
 */
function toPosix(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

/**
 * @param {string} filePath
 */
function readSafe(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return "";
  }
}

/**
 * Collect relevant Bitrix workspace files: everything in `/local/` + public PHP pages (depth <= 2) + `urlrewrite.php`.
 * @param {string} rootDir
 */
function collectWorkspaceFiles(rootDir) {
  /** @type {string[]} */
  const relFiles = [];
  const seen = new Set();

  const addFile = (full) => {
    const rel = toPosix(path.relative(rootDir, full));
    if (seen.has(rel) || BACKUP_RE.test(rel)) return;
    seen.add(rel);
    relFiles.push(rel);
  };

  const walk = (dir, maxDepth, exts, depth = 0) => {
    if (!fs.existsSync(dir) || depth > maxDepth) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith(".") || BACKUP_RE.test(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, maxDepth, exts, depth + 1);
      } else if (e.isFile() && exts.test(e.name)) {
        addFile(full);
      }
    }
  };

  // 1. Full /local/ tree (PHP, JS, MJS, TS)
  walk(path.join(rootDir, "local"), 9, /\.(?:php|js|mjs|ts)$/i);

  // 2. Public pages outside /local/ (e.g. index.php, catalog/index.php, urlrewrite.php, 404.php)
  const rootEntries = fs.existsSync(rootDir) ? fs.readdirSync(rootDir, { withFileTypes: true }) : [];
  for (const e of rootEntries) {
    if (SKIP_DIRS.has(e.name) || e.name === "local" || e.name.startsWith(".") || BACKUP_RE.test(e.name)) continue;
    const full = path.join(rootDir, e.name);
    if (e.isFile() && /\.php$/i.test(e.name)) {
      addFile(full);
    } else if (e.isDirectory()) {
      walk(full, 2, /\.php$/i);
    }
  }

  return relFiles.sort();
}

/**
 * Strip single-line and block comments from PHP/JS (lightweight, preserves strings enough for static graph).
 * @param {string} code
 */
function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/[^\r\n]*/g, "$1 ");
}

/**
 * Parse PHP `use` statements (handles single, aliased, and group uses `use A\B\{C, D as E};`).
 * @param {string} code
 * @returns {Array<{fqcn: string, alias: string}>}
 */
function extractPhpUses(code) {
  const results = [];
  // Group uses: use Foo\Bar\{Baz, Qux as Q};
  for (const m of code.matchAll(/^\s*use\s+(?:function\s+|const\s+)?\\?([A-Za-z0-9_\\]+)\\\{([^}]+)\}\s*;/gm)) {
    const prefix = m[1].replace(/\\+$/, "");
    for (const part of m[2].split(",")) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      const asMatch = cleaned.match(/^([A-Za-z0-9_\\]+)(?:\s+as\s+([A-Za-z0-9_]+))?$/i);
      if (!asMatch) continue;
      const fqcn = `${prefix}\\${asMatch[1].replace(/^\\+/, "")}`;
      const alias = asMatch[2] || fqcn.split("\\").pop();
      results.push({ fqcn, alias });
    }
  }
  // Standard uses: use Foo\Bar\Baz [as Alias];
  for (const m of code.matchAll(/^\s*use\s+(?:function\s+|const\s+)?\\?([A-Za-z0-9_]+(?:\\[A-Za-z0-9_]+)+)(?:\s+as\s+([A-Za-z0-9_]+))?\s*;/gm)) {
    const fqcn = m[1];
    const alias = m[2] || fqcn.split("\\").pop();
    results.push({ fqcn, alias });
  }
  return results;
}

/**
 * Build complete Bitrix /local/ dependency graph.
 * @param {string} rootDir
 */
export function buildBitrixLocalGraph(rootDir) {
  const absRoot = path.resolve(rootDir);
  const files = collectWorkspaceFiles(absRoot);

  /** @type {Map<string, string>} */
  const fileContents = new Map();
  /** @type {Map<string, {file: string, fqcn: string, namespace: string, shortName: string, kind: string}>} */
  const classesByFqcn = new Map();
  /** @type {Map<string, Array<{file: string, fqcn: string, namespace: string}>>} */
  const classesByShort = new Map();
  /** @type {Map<string, string>} */
  const fileNamespace = new Map();
  /** @type {Map<string, {name: string, dir: string, entryFile: string, files: string[]}>} */
  const customComponents = new Map();
  /** @type {Map<string, string>} */
  const ajaxEndpoints = new Map(); // "/local/ajax/foo.php" -> "local/ajax/foo.php"
  /** @type {Array<{file: string, module: string, event: string, handler: string, targetFile: string | null}>} */
  const events = [];
  /** @type {Array<{condition: string, id: string, path: string, targetFile: string | null}>} */
  const urlrewriteRoutes = [];

  // Pass 1: Index all symbols (classes, custom components, AJAX endpoints)
  for (const rel of files) {
    const full = path.join(absRoot, rel);
    const content = readSafe(full);
    fileContents.set(rel, content);

    // Custom component registry: local/components/<ns>/<name>/...
    const compMatch = rel.match(/^local\/components\/([^/]+)\/([^/]+)\/(.+)$/i);
    if (compMatch) {
      const compKey = `${compMatch[1]}:${compMatch[2]}`;
      if (!customComponents.has(compKey)) {
        customComponents.set(compKey, {
          name: compKey,
          dir: `local/components/${compMatch[1]}/${compMatch[2]}`,
          entryFile: rel,
          files: [],
        });
      }
      const entry = customComponents.get(compKey);
      entry.files.push(rel);
      const inner = compMatch[3].toLowerCase();
      if (inner === "class.php" || (inner === "component.php" && !entry.entryFile.endsWith("/class.php"))) {
        entry.entryFile = rel;
      }
    }

    // AJAX endpoint registry: local/ajax/**/*.php
    if (/^local\/ajax\/.+\.php$/i.test(rel)) {
      ajaxEndpoints.set(`/${rel.toLowerCase()}`, rel);
    }

    // PHP class/interface/trait/enum declarations
    if (/\.php$/i.test(rel)) {
      const cleaned = stripComments(content);
      const nsMatch = cleaned.match(/^\s*namespace\s+([A-Za-z0-9_\\]+)\s*;/m);
      const ns = nsMatch ? nsMatch[1].replace(/^\\+|\\+$/g, "") : "";
      if (ns) fileNamespace.set(rel, ns);

      for (const m of cleaned.matchAll(/^\s*(?:final\s+|abstract\s+|readonly\s+)*(class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
        const kind = m[1];
        const shortName = m[2];
        const fqcn = ns ? `${ns}\\${shortName}` : shortName;
        const key = fqcn.toLowerCase();
        classesByFqcn.set(key, { file: rel, fqcn, namespace: ns, shortName, kind });
        const sKey = shortName.toLowerCase();
        if (!classesByShort.has(sKey)) classesByShort.set(sKey, []);
        classesByShort.get(sKey).push({ file: rel, fqcn, namespace: ns });
      }
    }
  }

  /** @type {Array<{from: string, to: string, kind: string, symbol: string}>} */
  const edges = [];
  const edgeKeys = new Set();
  const referencedComponents = new Set();
  const referencedAjax = new Set();

  const addEdge = (from, to, kind, symbol) => {
    if (!from || !to || from === to) return;
    const k = `${from}->${to}:${kind}:${symbol}`;
    if (edgeKeys.has(k)) return;
    edgeKeys.add(k);
    edges.push({ from, to, kind, symbol });
  };

  /**
   * Resolve a PHP class reference (FQCN, alias, or relative name) to an indexed file.
   */
  const resolvePhpClass = (rawRef, currentNs, aliasMap) => {
    const clean = String(rawRef || "").trim().replace(/['"]/g, "").replace(/::class$/i, "");
    if (!clean) return null;
    const isRooted = clean.startsWith("\\");
    const stripped = clean.replace(/^\\+/, "");
    // Direct FQCN match
    const direct = classesByFqcn.get(stripped.toLowerCase());
    if (direct) return direct;
    // Alias match (e.g. PriceService -> Acme\Catalog\PriceService)
    if (!isRooted) {
      const firstSeg = stripped.split("\\")[0];
      if (aliasMap.has(firstSeg)) {
        const aliasedFqcn =
          stripped.includes("\\")
            ? `${aliasMap.get(firstSeg)}\\${stripped.slice(firstSeg.length + 1)}`
            : aliasMap.get(firstSeg);
        const found = classesByFqcn.get(aliasedFqcn.toLowerCase());
        if (found) return found;
      }
      if (currentNs) {
        const sameNs = classesByFqcn.get(`${currentNs}\\${stripped}`.toLowerCase());
        if (sameNs) return sameNs;
      }
    }
    // Fallback unambiguous short name
    const shortList = classesByShort.get(stripped.toLowerCase());
    if (shortList && shortList.length === 1) return shortList[0];
    return null;
  };

  // Pass 2: Extract edges
  for (const rel of files) {
    const raw = fileContents.get(rel) || "";
    const cleaned = stripComments(raw);
    const currentNs = fileNamespace.get(rel) || "";
    const isPhp = /\.php$/i.test(rel);
    const aliasMap = new Map();

    if (isPhp) {
      // 2a. PHP `use` statements
      for (const u of extractPhpUses(cleaned)) {
        aliasMap.set(u.alias, u.fqcn);
        const target = classesByFqcn.get(u.fqcn.toLowerCase());
        if (target) {
          addEdge(rel, target.file, "php_use", u.fqcn);
        }
      }

      // 2b. Inline PHP FQCN references (\Vendor\Domain\Class)
      for (const m of cleaned.matchAll(/\\([A-Z][A-Za-z0-9_]+(?:\\[A-Z][A-Za-z0-9_]+)+)/g)) {
        const fqcn = m[1];
        const target = classesByFqcn.get(fqcn.toLowerCase());
        if (target) addEdge(rel, target.file, "php_fqcn", fqcn);
      }

      // 2c. Same-namespace class references (`new Foo`, `Foo::bar`, `extends Foo`, `implements Foo`)
      if (currentNs) {
        for (const m of cleaned.matchAll(/(?:new\s+|extends\s+|implements\s+|(?<![A-Za-z0-9_\\]))([A-Z][A-Za-z0-9_]+)(?=\s*(?:::|\(|,|\{|\r?\n))/g)) {
          const sym = m[1];
          const target = resolvePhpClass(sym, currentNs, aliasMap);
          if (target) addEdge(rel, target.file, "php_ref", target.fqcn);
        }
      }

      // 2d. PHP require/include pointing to /local/... or relative __DIR__
      for (const m of cleaned.matchAll(/\b(?:require|require_once|include|include_once)\s*(?:\(\s*)?([^;\r\n]+?)(?:\s*\))?\s*;/gi)) {
        const expr = m[1];
        const localStr = expr.match(/['"](\/?local\/[^'"]+\.php)['"]/i);
        if (localStr) {
          const targetRel = toPosix(localStr[1]);
          if (fileContents.has(targetRel)) addEdge(rel, targetRel, "php_include", targetRel);
          continue;
        }
        const relDir = expr.match(/__DIR__\s*\.\s*['"]\/([^'"]+\.php)['"]/i);
        if (relDir) {
          const resolved = toPosix(path.normalize(path.join(path.dirname(rel), relDir[1])));
          if (fileContents.has(resolved)) addEdge(rel, resolved, "php_include", resolved);
        }
      }

      // 2e. Bitrix IncludeComponent("ns:name", ...)
      for (const m of cleaned.matchAll(/IncludeComponent\s*\(\s*['"]([A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+)['"]/gi)) {
        const compKey = m[1];
        referencedComponents.add(compKey);
        const comp = customComponents.get(compKey);
        if (comp) {
          addEdge(rel, comp.entryFile, "bitrix_component", compKey);
        }
      }

      // 2f. Bitrix EventManager::addEventHandler* / AddEventHandler
      for (const m of cleaned.matchAll(/(?:addEventHandler(?:Compatible)?|AddEventHandler)\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]+)['"]\s*,\s*([^)\r\n;]+)/gi)) {
        const mod = m[1];
        const evName = m[2];
        const cbRaw = m[3].trim();
        let targetFile = null;

        const clsConst = cbRaw.match(/([A-Za-z0-9_\\]+)::class/i);
        const arrStr = cbRaw.match(/\[\s*['"]([^'"]+)['"]\s*,/);
        const staticStr = cbRaw.match(/['"]([A-Za-z0-9_\\]+)::[A-Za-z0-9_]+['"]/);
        const candidateCls = clsConst ? clsConst[1] : arrStr ? arrStr[1] : staticStr ? staticStr[1] : null;
        if (candidateCls) {
          const resolved = resolvePhpClass(candidateCls, currentNs, aliasMap);
          if (resolved) {
            targetFile = resolved.file;
            addEdge(rel, resolved.file, "bitrix_event", `${mod}::${evName}`);
          }
        }
        events.push({
          file: rel,
          module: mod,
          event: evName,
          handler: candidateCls || cbRaw.slice(0, 60),
          targetFile,
        });
      }

      // 2g. urlrewrite.php SEF rules (string-aware parser: handles regex parens in CONDITION & array()/[...] syntax)
      if (rel.toLowerCase() === "urlrewrite.php") {
        // Extract inner array blocks at depth 2 of $arUrlRewrite using string-aware bracket/paren scanner
        const ruleBlocks = [];
        let inStr = null;
        let escaped = false;
        let depth = 0;
        let blockStart = -1;
        for (let idx = 0; idx < cleaned.length; idx++) {
          const ch = cleaned[idx];
          if (inStr) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === inStr) inStr = null;
            continue;
          }
          if (ch === "'" || ch === '"') {
            inStr = ch;
            continue;
          }
          if (ch === "[" || ch === "(") {
            depth++;
            if (depth === 2) blockStart = idx + 1;
          } else if (ch === "]" || ch === ")") {
            if (depth === 2 && blockStart !== -1) {
              ruleBlocks.push(cleaned.slice(blockStart, idx));
              blockStart = -1;
            }
            depth = Math.max(0, depth - 1);
          }
        }
        for (const body of ruleBlocks) {
          const pathM = body.match(/['"]PATH['"]\s*=>\s*['"]([^'"]+)['"]/i);
          if (!pathM) continue;
          const condM = body.match(/['"]CONDITION['"]\s*=>\s*['"]([^'"]+)['"]/i);
          const idM = body.match(/['"]ID['"]\s*=>\s*['"]([^'"]*)['"]/i);
          const routePath = pathM[1];
          const compId = idM ? idM[1] : "";
          const normPath = toPosix(routePath);
          const targetFile = fileContents.has(normPath) ? normPath : null;
          if (targetFile) addEdge(rel, targetFile, "urlrewrite_route", routePath);
          if (compId) {
            referencedComponents.add(compId);
            const comp = customComponents.get(compId);
            if (comp) addEdge(rel, comp.entryFile, "urlrewrite_component", compId);
          }
          urlrewriteRoutes.push({
            condition: condM ? condM[1] : "",
            id: compId,
            path: routePath,
            targetFile,
          });
        }
      }

      // 2h. Component template override -> custom component link
      const tplCompMatch = rel.match(/^local\/templates\/[^/]+\/components\/([^/]+)\/([^/]+)\//i);
      if (tplCompMatch) {
        const compKey = `${tplCompMatch[1]}:${tplCompMatch[2]}`;
        const comp = customComponents.get(compKey);
        if (comp) addEdge(rel, comp.entryFile, "template_override", compKey);
      }
    }

    // 2i. AJAX endpoint references in BOTH PHP and JS/TS files
    for (const m of cleaned.matchAll(/['"`](\/local\/ajax\/[A-Za-z0-9_./-]+\.php)(?:\?[^'"`]*)?['"`]/gi)) {
      const url = m[1].toLowerCase();
      const targetRel = ajaxEndpoints.get(url);
      if (targetRel) {
        referencedAjax.add(targetRel);
        addEdge(rel, targetRel, "ajax_call", m[1]);
      }
    }
  }

  // Build adjacency maps
  /** @type {Map<string, Array<{to: string, kind: string, symbol: string}>>} */
  const outgoing = new Map();
  /** @type {Map<string, Array<{from: string, kind: string, symbol: string}>>} */
  const incoming = new Map();
  for (const f of files) {
    outgoing.set(f, []);
    incoming.set(f, []);
  }
  for (const e of edges) {
    if (!outgoing.has(e.from)) outgoing.set(e.from, []);
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    outgoing.get(e.from).push({ to: e.to, kind: e.kind, symbol: e.symbol });
    incoming.get(e.to).push({ from: e.from, kind: e.kind, symbol: e.symbol });
  }

  return {
    schemaVersion: "1.0",
    rootDir: absRoot,
    files,
    classes: [...classesByFqcn.values()],
    customComponents: [...customComponents.values()],
    ajaxEndpoints: [...ajaxEndpoints.values()],
    events,
    urlrewriteRoutes,
    edges,
    outgoing,
    incoming,
    referencedComponents,
    referencedAjax,
  };
}

/**
 * Compute direct and transitive blast radius for changing `targetFile`.
 * @param {ReturnType<typeof buildBitrixLocalGraph>} graph
 * @param {string} targetInput
 */
export function computeImpact(graph, targetInput) {
  const norm = toPosix(targetInput);
  // Allow matching exact path or unique suffix
  let targetFile = graph.files.includes(norm) ? norm : null;
  if (!targetFile) {
    const suffixMatches = graph.files.filter((f) => f.toLowerCase().endsWith(norm.toLowerCase()));
    if (suffixMatches.length === 1) targetFile = suffixMatches[0];
  }
  if (!targetFile) {
    return {
      found: false,
      target: norm,
      error: `Файл «${norm}» не найден в индексе /local/ или публичных PHP-страниц (${graph.files.length} файлов).`,
    };
  }

  const directIn = graph.incoming.get(targetFile) || [];
  const directOut = graph.outgoing.get(targetFile) || [];

  // BFS over incoming edges for transitive blast radius
  const visited = new Map(); // file -> { depth, viaKind, viaSymbol, parent }
  const queue = [];
  for (const e of directIn) {
    if (!visited.has(e.from)) {
      visited.set(e.from, { file: e.from, depth: 1, kind: e.kind, symbol: e.symbol, via: targetFile });
      queue.push({ file: e.from, depth: 1 });
    }
  }
  while (queue.length > 0) {
    const cur = queue.shift();
    if (cur.depth >= 6) continue;
    for (const inc of graph.incoming.get(cur.file) || []) {
      if (inc.from === targetFile || visited.has(inc.from)) continue;
      visited.set(inc.from, { file: inc.from, depth: cur.depth + 1, kind: inc.kind, symbol: inc.symbol, via: cur.file });
      queue.push({ file: inc.from, depth: cur.depth + 1 });
    }
  }

  const transitive = [...visited.values()].sort((a, b) => a.depth - b.depth || a.file.localeCompare(b.file));
  const isCoreHub = /^(?:local\/php_interface\/init\.php|urlrewrite\.php)$/i.test(targetFile);
  const touchesEvents = directIn.some((e) => e.kind === "bitrix_event");
  const riskLevel =
    isCoreHub || transitive.length >= 6 || (touchesEvents && transitive.length >= 2)
      ? "HIGH"
      : transitive.length >= 2 || touchesEvents
      ? "MEDIUM"
      : "LOW";

  const directDependentFiles = [...new Set(directIn.map((e) => e.from))];
  const outgoingDependencyFiles = [...new Set(directOut.map((e) => e.to))];

  return {
    found: true,
    target: targetFile,
    riskLevel,
    directDependentsCount: directDependentFiles.length,
    transitiveDependentsCount: transitive.length,
    outgoingDependenciesCount: outgoingDependencyFiles.length,
    directDependents: directIn,
    transitiveDependents: transitive,
    outgoingDependencies: directOut,
  };
}

/**
 * Identify candidate dead/unreferenced custom components, AJAX endpoints, and classes in /local/.
 * @param {ReturnType<typeof buildBitrixLocalGraph>} graph
 */
export function findDeadCode(graph) {
  const unusedComponents = graph.customComponents
    .filter((c) => !graph.referencedComponents.has(c.name))
    .map((c) => ({ kind: "component", name: c.name, file: c.entryFile, reason: "0 вызовов IncludeComponent() и нет в urlrewrite.php" }));

  const unusedAjax = graph.ajaxEndpoints
    .filter((f) => !graph.referencedAjax.has(f))
    .map((f) => ({ kind: "ajax", name: `/${f}`, file: f, reason: "0 упоминаний URL в JS/PHP файлах проекта" }));

  const unusedClasses = graph.classes
    .filter((c) => {
      if (!/^local\/(?:php_interface\/classes|modules\/[^/]+\/lib)\//i.test(c.file)) return false;
      if (/Test\.php$/i.test(c.file)) return false;
      const inc = graph.incoming.get(c.file) || [];
      return inc.length === 0;
    })
    .map((c) => ({ kind: "php_class", name: c.fqcn, file: c.file, reason: "0 входящих use / FQCN / event ссылок в /local/" }));

  return {
    totalCandidates: unusedComponents.length + unusedAjax.length + unusedClasses.length,
    unusedComponents,
    unusedAjax,
    unusedClasses,
  };
}

// CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
    console.log(
      "Usage: node bitrix-local-graph.mjs [project-root] [--impact <rel-file>] [--dead-code] [--json] [--compact]"
    );
    process.exit(0);
  }
  const getVal = (flag) => {
    const idx = cliArgs.indexOf(flag);
    return idx !== -1 && idx + 1 < cliArgs.length && !cliArgs[idx + 1].startsWith("--") ? cliArgs[idx + 1] : null;
  };
  const impactArg = getVal("--impact");
  const deadCodeMode = cliArgs.includes("--dead-code");
  const jsonMode = cliArgs.includes("--json");
  const compactMode = cliArgs.includes("--compact");

  let dirArg = null;
  for (let i = 0; i < cliArgs.length; i++) {
    if (cliArgs[i] === "--impact") {
      i++;
      continue;
    }
    if (!cliArgs[i].startsWith("--") && !dirArg) dirArg = cliArgs[i];
  }

  const rootDir = path.resolve(dirArg || process.cwd());
  const graph = buildBitrixLocalGraph(rootDir);

  if (impactArg) {
    const impact = computeImpact(graph, impactArg);
    if (jsonMode) {
      console.log(JSON.stringify(impact, null, 2));
    } else if (!impact.found) {
      console.error(impact.error);
      process.exit(1);
    } else if (compactMode) {
      console.log(
        `IMPACT target=${impact.target} risk=${impact.riskLevel} direct=${impact.directDependentsCount} transitive=${impact.transitiveDependentsCount} deps=${impact.outgoingDependenciesCount}`
      );
      for (const d of impact.transitiveDependents.slice(0, 15)) {
        console.log(`  [d${d.depth}] ${d.file} <-(${d.kind}: ${d.symbol})- ${d.via}`);
      }
      if (impact.transitiveDependents.length > 15) {
        console.log(`  ... +${impact.transitiveDependents.length - 15} more dependents`);
      }
    } else {
      console.log(`=== 1C-Bitrix Blast Radius Analysis: ${impact.target} ===`);
      console.log(
        `Risk: ${impact.riskLevel} | Direct dependents: ${impact.directDependentsCount} | Transitive: ${impact.transitiveDependentsCount} | Outgoing deps: ${impact.outgoingDependenciesCount}`
      );
      if (impact.transitiveDependents.length === 0) {
        console.log("Dependents: none detected in /local/ or public pages.");
      } else {
        console.log("Affected files (by hop depth):");
        for (const d of impact.transitiveDependents) {
          console.log(`  [hop ${d.depth}] ${d.file}  (${d.kind}: ${d.symbol} via ${d.via})`);
        }
      }
    }
    process.exit(impact.found ? 0 : 1);
  }

  if (deadCodeMode) {
    const dead = findDeadCode(graph);
    if (jsonMode) {
      console.log(JSON.stringify(dead, null, 2));
    } else if (compactMode) {
      console.log(
        `DEAD_CODE total=${dead.totalCandidates} components=${dead.unusedComponents.length} ajax=${dead.unusedAjax.length} classes=${dead.unusedClasses.length}`
      );
      for (const it of [...dead.unusedComponents, ...dead.unusedAjax, ...dead.unusedClasses].slice(0, 20)) {
        console.log(`  [${it.kind}] ${it.file} (${it.name}) — ${it.reason}`);
      }
    } else {
      console.log(`=== 1C-Bitrix /local/ Dead-Code Candidates (${dead.totalCandidates}) ===`);
      if (dead.totalCandidates === 0) {
        console.log("No unreferenced custom components, AJAX endpoints, or classes detected.");
      } else {
        for (const it of [...dead.unusedComponents, ...dead.unusedAjax, ...dead.unusedClasses]) {
          console.log(`  [${it.kind.toUpperCase()}] ${it.file} (${it.name}) — ${it.reason}`);
        }
      }
    }
    process.exit(0);
  }

  // Default overview
  const topHubs = [...graph.incoming.entries()]
    .map(([file, list]) => ({ file, fanIn: new Set(list.map((e) => e.from)).size }))
    .filter((x) => x.fanIn > 0)
    .sort((a, b) => b.fanIn - a.fanIn || a.file.localeCompare(b.file))
    .slice(0, 10);
  const dead = findDeadCode(graph);

  const summary = {
    schemaVersion: graph.schemaVersion,
    rootDir: graph.rootDir,
    stats: {
      filesIndexed: graph.files.length,
      phpClasses: graph.classes.length,
      customComponents: graph.customComponents.length,
      ajaxEndpoints: graph.ajaxEndpoints.length,
      eventsRegistered: graph.events.length,
      urlrewriteRoutes: graph.urlrewriteRoutes.length,
      edgesTotal: graph.edges.length,
      deadCodeCandidates: dead.totalCandidates,
    },
    topHubs,
    deadCode: dead,
  };

  if (jsonMode) {
    console.log(JSON.stringify(summary, null, 2));
  } else if (compactMode) {
    const s = summary.stats;
    console.log(
      `LOCAL_GRAPH files=${s.filesIndexed} classes=${s.phpClasses} components=${s.customComponents} ajax=${s.ajaxEndpoints} events=${s.eventsRegistered} routes=${s.urlrewriteRoutes} edges=${s.edgesTotal} dead=${s.deadCodeCandidates}`
    );
    for (const h of topHubs.slice(0, 5)) {
      console.log(`  [HUB fan-in=${h.fanIn}] ${h.file}`);
    }
  } else {
    const s = summary.stats;
    console.log(`=== 1C-Bitrix /local/ Dependency Graph ===`);
    console.log(
      `Files: ${s.filesIndexed} | Classes: ${s.phpClasses} | Custom Components: ${s.customComponents} | AJAX: ${s.ajaxEndpoints} | Events: ${s.eventsRegistered} | urlrewrite: ${s.urlrewriteRoutes} | Edges: ${s.edgesTotal}`
    );
    if (topHubs.length > 0) {
      console.log("Top Hub Files (highest Blast Radius fan-in):");
      for (const h of topHubs) console.log(`  - ${h.file} (${h.fanIn} incoming)`);
    }
    console.log(`Dead-code candidates: ${s.deadCodeCandidates} (run with --dead-code to inspect)`);
  }
}
