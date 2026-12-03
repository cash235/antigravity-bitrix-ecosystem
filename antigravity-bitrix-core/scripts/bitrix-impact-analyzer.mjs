#!/usr/bin/env node
/**
 * Zero-dependency 1C-Bitrix Adjacent Impact & Domain Invariant Analyzer (Node.js 18+, MIT).
 * Combines:
 *   1. Bitrix /local/ AST-free dependency & Blast-Radius graph (bitrix-local-graph.mjs)
 *   2. 90-day Git Hidden Co-Change coupling (>= 3 co-commits, >= 60% coupling)
 *   3. Project ADR & Red Line invariants (docs/memory/decisions.md + status.md)
 *   4. Related perpetual QA regression tests (docs/qa/registry.json)
 *   5. Deploy cache/multisite hygiene markers
 *
 * Usage:
 *   node bitrix-impact-analyzer.mjs [project-root] [--files a.php,b.js] [--task TASK_ID] [--range revA..revB] [--json] [--compact]
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBitrixLocalGraph, computeImpact } from "./bitrix-local-graph.mjs";

function toPosix(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function readSafe(filePath, maxBytes = 160000) {
  try {
    if (!fs.existsSync(filePath)) return "";
    return fs.readFileSync(filePath).subarray(0, maxBytes).toString("utf8").replace(/^\uFEFF/, "");
  } catch {
    return "";
  }
}

function runGit(rootDir, gitArgs) {
  try {
    return execFileSync("git", gitArgs, {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 6000,
    }).trim();
  } catch {
    return "";
  }
}

function loadQaRegistrySafe(rootDir) {
  const regPath = path.join(rootDir, "docs", "qa", "registry.json");
  if (!fs.existsSync(regPath)) return { tasks: [] };
  try {
    const parsed = JSON.parse(readSafe(regPath, 300000));
    return { tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [] };
  } catch {
    return { tasks: [] };
  }
}

function extractInvariants(rootDir) {
  const decisionsTxt = readSafe(path.join(rootDir, "docs", "memory", "decisions.md"), 120000);
  const statusTxt = readSafe(path.join(rootDir, "docs", "memory", "status.md"), 60000);
  const invariants = [];

  // Parse ADR blocks (### ADR-XX ...)
  const adrMatches = [...decisionsTxt.matchAll(/^#{2,3}\s+(ADR-\d+[^\r\n]*)/gm)];
  for (let i = 0; i < adrMatches.length; i++) {
    const start = adrMatches[i].index;
    const end = i + 1 < adrMatches.length ? adrMatches[i + 1].index : decisionsTxt.length;
    const block = decisionsTxt.slice(start, end);
    const idM = adrMatches[i][1].match(/(ADR-\d+)/i);
    const id = idM ? idM[1].toUpperCase() : `ADR-${i + 1}`;
    const summaryLine = block
      .split(/\r?\n/)
      .slice(1, 10)
      .find((l) => /^\s*-\s+\*\*(?:Контекст|Решение|Решение \(Decision\)|Итог)\*\*/i.test(l) || (l.trim() && !l.trim().startsWith("#")));
    invariants.push({
      id,
      source: "docs/memory/decisions.md",
      title: adrMatches[i][1].trim(),
      snippet: (summaryLine || "").replace(/\*\*/g, "").trim().slice(0, 180),
      corpus: block.toLowerCase(),
    });
  }

  // Parse Red Lines from status.md
  const redSection = statusTxt.match(/##\s+[^#\n]*Красн[ыа]е линии[^\r\n]*([\s\S]*?)(?:\r?\n##\s|$)/i);
  if (redSection) {
    const bullets = redSection[1].split(/\r?\n/).filter((l) => /^\s*(?:\d+\.|[-*])\s+/.test(l));
    bullets.forEach((b, idx) => {
      const clean = b.replace(/^\s*(?:\d+\.|[-*])\s+/, "").replace(/\*\*/g, "").trim();
      if (!clean) return;
      invariants.push({
        id: `RED-${idx + 1}`,
        source: "docs/memory/status.md",
        title: `Красная линия #${idx + 1}`,
        snippet: clean.slice(0, 180),
        corpus: clean.toLowerCase(),
      });
    });
  }

  return invariants;
}

function compute90dCoChanges(rootDir) {
  const churnRaw = runGit(rootDir, ["log", "--since=90 days ago", "--no-merges", "-n", "250", "--name-only", "--pretty=format:---COMMIT---"]);
  if (!churnRaw) return { fileCounts: new Map(), pairs: [] };
  const fileCounts = new Map();
  const pairCounts = new Map();
  const commitsFiles = churnRaw
    .split("---COMMIT---")
    .map((chunk) => [...new Set(chunk.split(/\r?\n/).map((s) => toPosix(s.trim())).filter(Boolean))])
    .filter((list) => list.length > 0);

  for (const cFiles of commitsFiles) {
    for (const f of cFiles) fileCounts.set(f, (fileCounts.get(f) || 0) + 1);
    if (cFiles.length >= 2 && cFiles.length <= 25) {
      const sorted = [...cFiles].sort();
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const key = `${sorted[i]}|||${sorted[j]}`;
          pairCounts.set(key, (pairCounts.get(key) || 0) + 1);
        }
      }
    }
  }

  const pairs = [];
  for (const [key, coCommits] of pairCounts.entries()) {
    if (coCommits < 3) continue;
    const [fileA, fileB] = key.split("|||");
    const minTotal = Math.min(fileCounts.get(fileA) || coCommits, fileCounts.get(fileB) || coCommits);
    const couplingPct = Math.min(100, Math.round((coCommits / Math.max(1, minTotal)) * 100));
    if (couplingPct >= 60) {
      pairs.push({ fileA, fileB, coCommits, couplingPct });
    }
  }
  return { fileCounts, pairs };
}

const DOMAIN_KEYWORD_MAP = [
  { fileRe: /currency|price|catalog|sale/i, kwRe: /валют|currency|b_catalog_currency|цен|price|округл/i },
  { fileRe: /store|stock|realization|reserve|1c|cml/i, kwRe: /склад|резерв|storecontrol|1с|1c|остат|realization/i },
  { fileRe: /crm|deal|lead|contact|customer|sync|b_user/i, kwRe: /crm|сделк|лид|контакт|b_user|usersync|customersync/i },
  { fileRe: /seo|robots|sitemap|llms|urlrewrite|schema|canonical/i, kwRe: /seo|geo|urlrewrite|canonical|schema|sitemap|llms/i },
  { fileRe: /cron|agent|backup/i, kwRe: /cron|агент|b_agent|auto_lock/i },
  { fileRe: /header|footer|template|style|css|js/i, kwRe: /шаблон|композит|composite|cwv|asset|csp|витрин/i },
];

/**
 * Analyze adjacent impact for modified files / task ID / Git range.
 * @param {string} rootDir
 * @param {{ files?: string[], taskId?: string, range?: string }} [options]
 */
export function analyzeImpact(rootDir, options = {}) {
  const absRoot = path.resolve(rootDir);
  const registry = loadQaRegistrySafe(absRoot);

  // 1. Resolve target files
  const targetSet = new Set();
  for (const f of options.files || []) {
    const clean = toPosix(f.trim());
    if (clean) targetSet.add(clean);
  }
  if (options.taskId) {
    const t = registry.tasks.find((x) => String(x.id).toUpperCase() === String(options.taskId).toUpperCase());
    if (t && Array.isArray(t.files)) {
      for (const f of t.files) targetSet.add(toPosix(f));
    }
  }
  if (options.range) {
    const rangeOut = runGit(absRoot, ["diff", "--name-only", options.range]);
    for (const f of rangeOut.split(/\r?\n/).filter(Boolean)) targetSet.add(toPosix(f));
  }
  if (targetSet.size === 0) {
    const statusOut = runGit(absRoot, ["status", "--porcelain", "-uall"]);
    for (const ln of statusOut.split(/\r?\n/).filter(Boolean)) {
      const f = toPosix(ln.replace(/^\s*[MADRCU?!]{1,2}\s+/, "").replace(/^"(.*)"$/, "$1").trim());
      if (f) targetSet.add(f);
    }
    if (targetSet.size === 0) {
      const lastCommitOut = runGit(absRoot, ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]);
      for (const f of lastCommitOut.split(/\r?\n/).filter(Boolean)) targetSet.add(toPosix(f));
    }
  }

  const touchedFiles = [...targetSet].sort();

  // 2. Graph blast radius via bitrix-local-graph.mjs
  const graph = buildBitrixLocalGraph(absRoot);
  const directSet = new Set();
  const transitiveMap = new Map();
  let highestRisk = "LOW";

  for (const tf of touchedFiles) {
    const imp = computeImpact(graph, tf);
    if (!imp.found) continue;
    if (imp.riskLevel === "HIGH") highestRisk = "HIGH";
    else if (imp.riskLevel === "MEDIUM" && highestRisk === "LOW") highestRisk = "MEDIUM";
    for (const d of imp.directDependents || []) directSet.add(d.from);
    for (const tr of imp.transitiveDependents || []) {
      if (!targetSet.has(tr.file) && !transitiveMap.has(tr.file)) {
        transitiveMap.set(tr.file, { file: tr.file, depth: tr.depth, kind: tr.kind, symbol: tr.symbol, via: tr.via });
      }
    }
  }

  // 3. 90-day Co-Change hints
  const { pairs } = compute90dCoChanges(absRoot);
  const untouchedCoChanges = [];
  const seenCo = new Set();
  for (const tf of touchedFiles) {
    for (const p of pairs) {
      const other = p.fileA === tf ? p.fileB : p.fileB === tf ? p.fileA : null;
      if (!other || targetSet.has(other) || seenCo.has(other)) continue;
      seenCo.add(other);
      untouchedCoChanges.push({
        file: other,
        coupledWith: tf,
        coCommits: p.coCommits,
        couplingPct: p.couplingPct,
      });
    }
  }

  const impactedFilesSet = new Set([
    ...touchedFiles,
    ...[...transitiveMap.keys()],
    ...untouchedCoChanges.map((c) => c.file),
  ]);

  // 4. Match domain invariants from decisions.md & status.md
  const allInvariants = extractInvariants(absRoot);
  const matchedInvariants = [];
  const allCorpusTokens = [...impactedFilesSet].join(" ");
  for (const inv of allInvariants) {
    let matched = false;
    for (const tf of impactedFilesSet) {
      const base = path.basename(tf, path.extname(tf)).toLowerCase();
      if (tf.length > 4 && inv.corpus.includes(tf.toLowerCase())) {
        matched = true;
        break;
      }
      if (base.length >= 5 && inv.corpus.includes(base)) {
        matched = true;
        break;
      }
    }
    if (!matched) {
      for (const rule of DOMAIN_KEYWORD_MAP) {
        if (rule.fileRe.test(allCorpusTokens) && rule.kwRe.test(inv.corpus)) {
          matched = true;
          break;
        }
      }
    }
    if (matched) {
      matchedInvariants.push({
        id: inv.id,
        source: inv.source,
        title: inv.title,
        snippet: inv.snippet,
      });
    }
  }

  // 5. Recommend related tests from docs/qa/registry.json
  const recommendedTests = [];
  for (const task of registry.tasks) {
    const taskFiles = Array.isArray(task.files) ? task.files.map(toPosix) : [];
    const directHit = taskFiles.find((f) => targetSet.has(f));
    const blastHit = !directHit && taskFiles.find((f) => transitiveMap.has(f));
    const coHit = !directHit && !blastHit && taskFiles.find((f) => seenCo.has(f));
    const adrHit =
      !directHit &&
      !blastHit &&
      !coHit &&
      Array.isArray(task.adrRefs) &&
      task.adrRefs.some((r) => matchedInvariants.some((inv) => inv.id === String(r).toUpperCase()));

    if (directHit || blastHit || coHit || adrHit) {
      recommendedTests.push({
        taskId: task.id,
        title: task.title || task.id,
        status: task.status || "planned",
        reason: directHit ? "direct" : blastHit ? "blast_radius" : coHit ? "co_change" : "invariant",
        matchedFile: directHit || blastHit || coHit || null,
        command: task.autotest?.command || null,
      });
    }
  }

  // 6. Deploy hygiene markers
  const deployMarkers = {
    resetOpcache: touchedFiles.some((f) => /\.php$/i.test(f)),
    clearTemplateCache: [...impactedFilesSet].some((f) => /(?:local\/templates\/|local\/components\/|result_modifier\.php|template\.php)/i.test(f)),
    clearCompositeCache: [...impactedFilesSet].some((f) => /(?:header\.php|footer\.php|\.css$|\.js$)/i.test(f)),
    multisiteSharedLocal: [...impactedFilesSet].some((f) => /^local\//i.test(f)),
  };

  if (untouchedCoChanges.length > 0 && highestRisk === "LOW") {
    highestRisk = "MEDIUM";
  }

  return {
    schemaVersion: "1.0",
    rootDir: absRoot,
    riskLevel: highestRisk,
    touchedFiles,
    directDependentsCount: directSet.size,
    transitiveDependents: [...transitiveMap.values()].sort((a, b) => a.depth - b.depth || a.file.localeCompare(b.file)),
    untouchedCoChanges: untouchedCoChanges.slice(0, 10),
    matchedInvariants: matchedInvariants.slice(0, 12),
    recommendedTests,
    deployMarkers,
  };
}

// CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
    console.log(
      "Usage: node bitrix-impact-analyzer.mjs [project-root] [--files a.php,b.js] [--task TASK_ID] [--range revA..revB] [--json] [--compact]"
    );
    process.exit(0);
  }
  const getVal = (flag) => {
    const idx = cliArgs.indexOf(flag);
    return idx !== -1 && idx + 1 < cliArgs.length && !cliArgs[idx + 1].startsWith("--") ? cliArgs[idx + 1] : null;
  };
  const filesRaw = getVal("--files");
  const taskArg = getVal("--task");
  const rangeArg = getVal("--range");
  const jsonMode = cliArgs.includes("--json");
  const compactMode = cliArgs.includes("--compact");
  const valueFlags = new Set(["--files", "--task", "--range"]);
  let dirArg = null;
  for (let i = 0; i < cliArgs.length; i++) {
    if (valueFlags.has(cliArgs[i])) {
      i++;
      continue;
    }
    if (!cliArgs[i].startsWith("--") && !dirArg) dirArg = cliArgs[i];
  }
  const rootDir = path.resolve(dirArg || process.cwd());
  const report = analyzeImpact(rootDir, {
    files: filesRaw ? filesRaw.split(",") : undefined,
    taskId: taskArg || undefined,
    range: rangeArg || undefined,
  });

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else if (compactMode) {
    console.log(
      `IMPACT_RADAR risk=${report.riskLevel} touched=${report.touchedFiles.length} blast=${report.transitiveDependents.length} co_changes=${report.untouchedCoChanges.length} invariants=${report.matchedInvariants.length} tests=${report.recommendedTests.length}`
    );
    for (const d of report.transitiveDependents.slice(0, 8)) {
      console.log(`  [BLAST d${d.depth}] ${d.file} (${d.kind}: ${d.symbol})`);
    }
    for (const c of report.untouchedCoChanges.slice(0, 5)) {
      console.log(`  [CO_CHANGE ${c.couplingPct}%] ${c.file} <-> ${c.coupledWith}`);
    }
    for (const inv of report.matchedInvariants.slice(0, 5)) {
      console.log(`  [INVARIANT] ${inv.id}: ${inv.title}`);
    }
    for (const rt of report.recommendedTests.slice(0, 8)) {
      console.log(`  [TEST:${rt.reason}] ${rt.taskId} — ${rt.title}`);
    }
  } else {
    console.log(`=== 1C-Bitrix Adjacent Impact Radar (Risk: ${report.riskLevel}) ===`);
    console.log(
      `Touched: ${report.touchedFiles.length} | Transitive blast: ${report.transitiveDependents.length} | Untouched co-changes: ${report.untouchedCoChanges.length} | Invariants: ${report.matchedInvariants.length} | Recommended tests: ${report.recommendedTests.length}`
    );
    if (report.matchedInvariants.length > 0) {
      console.log("Matched ADR / Red Line Invariants:");
      for (const inv of report.matchedInvariants) console.log(`  - [${inv.id}] ${inv.title}`);
    }
    if (report.untouchedCoChanges.length > 0) {
      console.log("Untouched Coupled Files (90d Co-Changes >= 60%):");
      for (const c of report.untouchedCoChanges) console.log(`  - ${c.file} (${c.couplingPct}%, ${c.coCommits} co-commits with ${c.coupledWith})`);
    }
    if (report.recommendedTests.length > 0) {
      console.log("Recommended Related Regression Tests:");
      for (const t of report.recommendedTests) console.log(`  - [${t.taskId}] (${t.reason}) ${t.title}`);
    }
  }
}
