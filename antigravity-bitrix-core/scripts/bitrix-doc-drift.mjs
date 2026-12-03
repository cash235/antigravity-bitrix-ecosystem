#!/usr/bin/env node
/**
 * Zero-dependency 1C-Bitrix Documentation Drift Checker (Node.js 18+, MIT).
 * Verifies that file paths, markdown links, and custom PHP FQCNs referenced in
 * AGENTS.md and docs/memory/{README,codemap,decisions,status}.md actually exist on disk.
 *
 * Usage:
 *   node bitrix-doc-drift.mjs [project-root] [--json] [--compact] [--strict]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const MEMORY_DOCS = [
  "AGENTS.md",
  "docs/memory/README.md",
  "docs/memory/codemap.md",
  "docs/memory/decisions.md",
  "docs/memory/status.md",
];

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
]);

const IGNORE_PROSE_RE =
  /(удалён|удален|removed|deleted|отсутствует|не найден|не создан|пример|например|example|placeholder|шаблон|TODO|FIXME|будет создан|планируется|переименован)/i;

const PLACEHOLDER_RE = /[*{}<>$~]|DD\.MM|YYYY|MM\.YY|\.\.\.|example\.|your[-_]|<[^>]+>|\[[^\]]+\]/i;

const KNOWN_EXTERNAL_NS = /^(?:Bitrix|Symfony|Psr|Composer|Monolog|GuzzleHttp|Doctrine|Vendor|MyVendor|Example|Demo|App\\Example)\\/i;

// Optional on-demand runtime files created only when a feature is used
const OPTIONAL_ON_DEMAND_RE =
  /^(?:\.agents\/(?:learned-skills|plugins-lock\.json)|docs\/memory\/(?:cms-checklist\.json|velocity\.json|pipeline-runs\.json))\/?$/i;

/**
 * @param {string} filePath
 * @returns {string}
 */
function readSafe(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return "";
  }
}

/**
 * Index all custom PHP namespaces/classes under `/local/` for FQCN drift validation.
 * @param {string} rootDir
 */
function indexLocalPhpClasses(rootDir) {
  const localDir = path.join(rootDir, "local");
  const fqcnSet = new Set();
  const shortSet = new Set();
  const nsSet = new Set();
  if (!fs.existsSync(localDir)) return { hasLocal: false, fqcnSet, shortSet, nsSet };

  const walk = (dir, depth = 0) => {
    if (depth > 8) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith(".")) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, depth + 1);
      } else if (e.isFile() && e.name.endsWith(".php")) {
        const txt = readSafe(full);
        const nsMatch = txt.match(/^\s*namespace\s+([A-Za-z0-9_\\]+)\s*;/m);
        const ns = nsMatch ? nsMatch[1].replace(/^\\+|\\+$/g, "") : "";
        if (ns) {
          const parts = ns.split("\\");
          for (let k = 1; k <= parts.length; k++) {
            nsSet.add(parts.slice(0, k).join("\\").toLowerCase());
          }
        }
        for (const m of txt.matchAll(/^\s*(?:final\s+|abstract\s+|readonly\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
          const cls = m[1];
          shortSet.add(cls.toLowerCase());
          if (ns) fqcnSet.add(`${ns}\\${cls}`.toLowerCase());
        }
      }
    }
  };
  walk(localDir);
  return { hasLocal: true, fqcnSet, shortSet, nsSet };
}

/**
 * Normalize and validate whether a token looks like a real workspace-local path we should check.
 * @param {string} raw
 * @returns {string | null}
 */
function normalizeCandidatePath(raw, isBitrixSite = true) {
  let p = String(raw || "").trim();
  if (!p) return null;
  p = p.replace(/[.,;:!?)]+$/, "").replace(/^[(]+/, "");
  // Strip line-number suffix like file.php:42 or #L10-L20
  p = p.replace(/#.*$/, "").replace(/\?.*$/, "").replace(/:\d+(?:-\d+)?$/, "");
  if (!p || p.length > 220) return null;
  if (/^(?:https?:|mailto:|file:|tel:|data:|#|\/bitrix\/|bitrix\/|\/upload\/|upload\/|\/var\/|\/etc\/|\/usr\/|\/tmp\/|\/home\/|C:\\|D:\\)/i.test(p)) {
    return null;
  }
  if (PLACEHOLDER_RE.test(p)) return null;
  if (/\s/.test(p)) return null;

  // Accept paths explicitly rooted in workspace directories or known top-level files
  const cleaned = p.replace(/\\/g, "/").replace(/^\.\//, "");
  const noLeadingSlash = cleaned.replace(/^\/+/, "");
  const isTrackedPrefix =
    /^(?:local|docs|scripts|tests|\.agents|\.github|antigravity-bitrix-[a-z-]+)\//i.test(noLeadingSlash);
  const isGenericRootFile =
    /^(?:AGENTS\.md|README\.md|CHANGELOG\.md|BACKLOG_ECOSYSTEM\.md|install-ecosystem\.(?:ps1|sh)|init-bitrix-project\.(?:ps1|sh))$/i.test(
      noLeadingSlash
    );
  const isBitrixRootFile =
    isBitrixSite && /^(?:urlrewrite\.php|llms\.txt|llms\.php)$/i.test(noLeadingSlash);

  if (!isTrackedPrefix && !isGenericRootFile && !isBitrixRootFile) return null;
  // Ignore bare top-level folder mentions without file/subdir (e.g. "/local/")
  if (/^(?:local|docs|scripts|tests|\.agents)\/?$/i.test(noLeadingSlash)) return null;
  // Ignore runtime-only Bitrix cache directories inside /local/ and optional on-demand state files
  if (/^local\/(?:cache|managed_cache|stack_cache|html_pages)(?:\/|$)/i.test(noLeadingSlash)) return null;
  if (OPTIONAL_ON_DEMAND_RE.test(noLeadingSlash)) return null;

  return noLeadingSlash;
}

/**
 * Scan canonical memory markdown files in `rootDir` for drifted paths and missing PHP classes.
 * @param {string} rootDir
 */
export function checkDocDrift(rootDir) {
  const absRoot = path.resolve(rootDir);
  const docsScanned = [];
  /** @type {Array<{severity: string, code: string, docFile: string, line: number, reference: string, message: string}>} */
  const issues = [];
  const seenIssues = new Set();
  let referencesChecked = 0;

  const phpIndex = indexLocalPhpClasses(absRoot);
  const isBitrixSite =
    phpIndex.hasLocal ||
    fs.existsSync(path.join(absRoot, "bitrix")) ||
    fs.existsSync(path.join(absRoot, "urlrewrite.php"));

  for (const relDoc of MEMORY_DOCS) {
    const fullDoc = path.join(absRoot, relDoc);
    if (!fs.existsSync(fullDoc)) continue;
    docsScanned.push(relDoc);

    const content = readSafe(fullDoc);
    const lines = content.split(/\r?\n/);
    let inFence = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (/^```/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      // Check disclaimer words ONLY on surrounding prose (never inside link labels/targets or code spans)
      const proseOnly = line.replace(/`[^`\n]+`/g, " ").replace(/\[[^\]]+\]\([^)\s]+\)/g, " ");
      if (IGNORE_PROSE_RE.test(proseOnly)) continue;

      const docDir = path.dirname(fullDoc);

      // 1. Markdown links: [label](target)
      for (const m of line.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)) {
        const rawTarget = m[1].trim();
        if (/^(?:https?:|mailto:|tel:|#)/i.test(rawTarget)) continue;
        if (PLACEHOLDER_RE.test(rawTarget)) continue;
        const cleanTarget = rawTarget.replace(/#.*$/, "").replace(/\?.*$/, "");
        if (!cleanTarget) continue;

        let resolved;
        if (cleanTarget.startsWith("/")) {
          const norm = normalizeCandidatePath(cleanTarget, isBitrixSite);
          if (!norm) continue;
          resolved = path.join(absRoot, norm);
        } else {
          resolved = path.resolve(docDir, cleanTarget);
        }
        // Stay strictly inside workspace root
        if (!resolved.startsWith(absRoot)) continue;

        referencesChecked++;
        if (!fs.existsSync(resolved)) {
          const key = `PATH:${relDoc}:${i + 1}:${cleanTarget}`;
          if (!seenIssues.has(key)) {
            seenIssues.add(key);
            issues.push({
              severity: "HIGH",
              code: "MISSING_LINK_TARGET",
              docFile: relDoc,
              line: i + 1,
              reference: cleanTarget,
              message: `Битая markdown-ссылка в ${relDoc}:${i + 1} — путь «${cleanTarget}» не найден на диске.`,
            });
          }
        }
      }

      // 2. Backtick-quoted workspace paths & PHP FQCNs
      for (const m of line.matchAll(/`([^`\n]+)`/g)) {
        const token = m[1].trim();
        if (!token || token.length < 4) continue;

        // 2a. Workspace path check
        const candidatePath = normalizeCandidatePath(token, isBitrixSite);
        if (candidatePath) {
          // Ecosystem repos use BACKLOG_ECOSYSTEM.md and describe target-project docs/backlog.md in script summaries
          if (
            candidatePath === "docs/backlog.md" &&
            !fs.existsSync(path.join(absRoot, "docs", "backlog.md")) &&
            fs.existsSync(path.join(absRoot, "BACKLOG_ECOSYSTEM.md"))
          ) {
            continue;
          }
          referencesChecked++;
          const fullTarget = path.join(absRoot, candidatePath);
          if (!fs.existsSync(fullTarget)) {
            const key = `PATH:${relDoc}:${i + 1}:${candidatePath}`;
            if (!seenIssues.has(key)) {
              seenIssues.add(key);
              issues.push({
                severity: "HIGH",
                code: "MISSING_PATH",
                docFile: relDoc,
                line: i + 1,
                reference: token,
                message: `Устаревший путь в ${relDoc}:${i + 1} — «${candidatePath}» не существует на диске.`,
              });
            }
          }
          continue;
        }

        // 2b. Custom PHP FQCN check (only in codemap.md when /local/ exists and has PHP classes)
        if (relDoc === "docs/memory/codemap.md" && phpIndex.hasLocal && phpIndex.fqcnSet.size > 0) {
          const fqcnMatch = token.match(/^\\?([A-Z][A-Za-z0-9_]+(?:\\[A-Z][A-Za-z0-9_]+)+)$/);
          if (fqcnMatch) {
            const fqcn = fqcnMatch[1];
            if (!KNOWN_EXTERNAL_NS.test(fqcn)) {
              referencesChecked++;
              const lc = fqcn.toLowerCase();
              const shortName = fqcn.split("\\").pop().toLowerCase();
              if (!phpIndex.fqcnSet.has(lc) && !phpIndex.shortSet.has(shortName) && !phpIndex.nsSet.has(lc)) {
                const key = `CLS:${relDoc}:${i + 1}:${fqcn}`;
                if (!seenIssues.has(key)) {
                  seenIssues.add(key);
                  issues.push({
                    severity: "MEDIUM",
                    code: "MISSING_PHP_CLASS",
                    docFile: relDoc,
                    line: i + 1,
                    reference: fqcn,
                    message: `Упомянутый PHP-класс «${fqcn}» (${relDoc}:${i + 1}) не найден в /local/.`,
                  });
                }
              }
            }
          }
        }
      }
    }
  }

  const missingPaths = issues.filter((x) => x.code === "MISSING_PATH" || x.code === "MISSING_LINK_TARGET").length;
  const missingClasses = issues.filter((x) => x.code === "MISSING_PHP_CLASS").length;
  let qaRegistryChecked = 0;

  // 3. Triple Integrity Check: Code <-> Memory/ADR <-> QA Passport Registry (docs/qa/registry.json)
  const qaRegistryPath = path.join(absRoot, "docs", "qa", "registry.json");
  if (fs.existsSync(qaRegistryPath)) {
    try {
      const reg = JSON.parse(readSafe(qaRegistryPath));
      const decisionsTxt = readSafe(path.join(absRoot, "docs", "memory", "decisions.md"));
      const knownAdrs = new Set([...decisionsTxt.matchAll(/^#{2,3}\s+(ADR-\d+)\b/gim)].map((m) => m[1].toUpperCase()));
      const tasks = Array.isArray(reg.tasks) ? reg.tasks : [];
      for (const t of tasks) {
        if (!t || !t.id) continue;
        qaRegistryChecked++;
        for (const f of Array.isArray(t.files) ? t.files : []) {
          const clean = normalizeCandidatePath(f, isBitrixSite) || String(f || "").replace(/\\/g, "/").replace(/^\/+/, "");
          if (!clean) continue;
          referencesChecked++;
          const full = path.join(absRoot, clean);
          if (!fs.existsSync(full)) {
            issues.push({
              severity: "HIGH",
              code: "MISSING_QA_REGISTRY_FILE",
              docFile: "docs/qa/registry.json",
              line: 1,
              reference: `${t.id}:${clean}`,
              message: `Паспорт теста ${t.id} в docs/qa/registry.json ссылается на несуществующий файл «${clean}».`,
            });
          }
        }
        if (t.specPath) {
          referencesChecked++;
          if (!fs.existsSync(path.join(absRoot, String(t.specPath).replace(/^\/+/, "")))) {
            issues.push({
              severity: "MEDIUM",
              code: "MISSING_QA_SPEC",
              docFile: "docs/qa/registry.json",
              line: 1,
              reference: `${t.id}:${t.specPath}`,
              message: `Отсутствует markdown-паспорт «${t.specPath}» для задачи ${t.id}.`,
            });
          }
        }
        if (knownAdrs.size > 0 && Array.isArray(t.adrRefs)) {
          for (const adr of t.adrRefs) {
            const normAdr = String(adr || "").toUpperCase().trim();
            if (!normAdr) continue;
            referencesChecked++;
            if (!knownAdrs.has(normAdr)) {
              issues.push({
                severity: "MEDIUM",
                code: "MISSING_QA_ADR_REF",
                docFile: "docs/qa/registry.json",
                line: 1,
                reference: `${t.id}:${normAdr}`,
                message: `Паспорт ${t.id} ссылается на несуществующий инвариант «${normAdr}» в docs/memory/decisions.md.`,
              });
            }
          }
        }
      }
    } catch {
      issues.push({
        severity: "HIGH",
        code: "INVALID_QA_REGISTRY_JSON",
        docFile: "docs/qa/registry.json",
        line: 1,
        reference: "docs/qa/registry.json",
        message: "Файл docs/qa/registry.json повреждён (невалидный JSON).",
      });
    }
  }

  const missingQaLinks = issues.filter((x) => x.docFile === "docs/qa/registry.json").length;
  const verdict = docsScanned.length === 0 && qaRegistryChecked === 0 ? "NO_MEMORY_DOCS" : issues.length === 0 ? "CLEAN" : "DRIFT";

  return {
    schemaVersion: "1.1",
    rootDir: absRoot,
    docsScanned,
    qaRegistryChecked,
    referencesChecked,
    verdict,
    summary: {
      missingPaths,
      missingClasses,
      missingQaLinks,
      totalIssues: issues.length,
    },
    issues,
  };
}

// CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
    console.log("Usage: node bitrix-doc-drift.mjs [project-root] [--json] [--compact] [--strict]");
    process.exit(0);
  }
  const jsonMode = cliArgs.includes("--json");
  const compactMode = cliArgs.includes("--compact");
  const strictMode = cliArgs.includes("--strict");
  const dirArg = cliArgs.find((a) => !a.startsWith("--"));
  const rootDir = path.resolve(dirArg || process.cwd());

  const report = checkDocDrift(rootDir);

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else if (compactMode) {
    console.log(
      `DOC_DRIFT=${report.verdict} docs=${report.docsScanned.length} refs=${report.referencesChecked} issues=${report.summary.totalIssues} (paths=${report.summary.missingPaths}, classes=${report.summary.missingClasses})`
    );
    for (const it of report.issues.slice(0, 15)) {
      console.log(`  [${it.severity}] ${it.code} ${it.docFile}:${it.line} -> ${it.reference}`);
    }
    if (report.issues.length > 15) {
      console.log(`  ... +${report.issues.length - 15} more issues`);
    }
  } else {
    console.log(`=== 1C-Bitrix Documentation Drift Check (${report.verdict}) ===`);
    console.log(
      `Docs scanned: ${report.docsScanned.length} (${report.docsScanned.join(", ") || "none"}) | References checked: ${report.referencesChecked}`
    );
    if (report.issues.length === 0) {
      console.log("Result: CLEAN — all verified references in AGENTS.md and docs/memory/* exist on disk.");
    } else {
      console.log(
        `Result: DRIFT — ${report.summary.totalIssues} broken reference(s) (${report.summary.missingPaths} paths, ${report.summary.missingClasses} PHP classes):`
      );
      for (const it of report.issues) {
        console.log(`  [${it.severity}] ${it.code} ${it.docFile}:${it.line} — ${it.reference}`);
      }
    }
  }

  if (strictMode && report.summary.totalIssues > 0) {
    process.exit(2);
  }
}
