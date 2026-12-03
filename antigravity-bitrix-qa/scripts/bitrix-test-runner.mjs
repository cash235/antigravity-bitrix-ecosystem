#!/usr/bin/env node
/**
 * Zero-dependency 1C-Bitrix Perpetual Regression Test Runner, QA Passport Registry & 3-Way Error Triage (Node.js 18+, MIT).
 *
 * Artifacts managed:
 *   - `docs/qa/registry.json`     : permanent catalog of task QA Passports (files, invariants, autotest cmd, status, triage)
 *   - `docs/qa/specs/<ID>.md`     : readable Markdown QA Passport & manual UAT steps per task
 *   - `.agents/qa-runs.jsonl`     : append-only execution & manual UAT history (gitignored)
 *
 * Usage:
 *   node bitrix-test-runner.mjs [project-root] --list [--json] [--compact]
 *   node bitrix-test-runner.mjs [project-root] --register --id TASK-01 --title "..." [--cmd "..."] [--files a.php,b.js]
 *   node bitrix-test-runner.mjs [project-root] --run (--all | --tasks ID1,ID2) [--env local|stage|prod] [--json]
 *   node bitrix-test-runner.mjs [project-root] --uat TASK-01 --verdict PASS|FAIL [--env stage|prod] [--note "..."] [--json]
 *   node bitrix-test-runner.mjs [project-root] --triage TASK-01 --action fix_prompt|ignore_feature|to_backlog [--note "..."] [--json]
 */

import { execFileSync, execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

export const LIFECYCLE_STATUSES = [
  "backlog",
  "planned",
  "implemented_local",
  "deployed_stage",
  "verified_stage",
  "deployed_prod",
  "verified_prod",
];

function readSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "") : "";
  } catch {
    return "";
  }
}

function toPosix(p) {
  return String(p || "").replace(/\\/g, "/").replace(/^\/+/, "");
}

function currentCommitShort(rootDir) {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim();
  } catch {
    return "";
  }
}

export function loadQaRegistry(rootDir) {
  const regPath = path.join(rootDir, "docs", "qa", "registry.json");
  if (!fs.existsSync(regPath)) {
    return { schemaVersion: "1.0", updatedAt: new Date().toISOString().slice(0, 10), tasks: [] };
  }
  try {
    const parsed = JSON.parse(readSafe(regPath));
    return {
      schemaVersion: parsed.schemaVersion || "1.0",
      updatedAt: parsed.updatedAt || new Date().toISOString().slice(0, 10),
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
    };
  } catch {
    return { schemaVersion: "1.0", updatedAt: new Date().toISOString().slice(0, 10), tasks: [] };
  }
}

export function saveQaRegistry(rootDir, registry) {
  const regPath = path.join(rootDir, "docs", "qa", "registry.json");
  fs.mkdirSync(path.dirname(regPath), { recursive: true });
  const payload = {
    schemaVersion: "1.0",
    updatedAt: new Date().toISOString().slice(0, 10),
    tasks: Array.isArray(registry.tasks) ? registry.tasks : [],
  };
  fs.writeFileSync(regPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return regPath;
}

export function readQaRuns(rootDir, limit = 500) {
  const logPath = path.join(rootDir, ".agents", "qa-runs.jsonl");
  if (!fs.existsSync(logPath)) return [];
  const raw = readSafe(logPath);
  const rows = [];
  for (const line of raw.split(/\r?\n/).filter(Boolean)) {
    try {
      rows.push(JSON.parse(line));
    } catch {
      // skip malformed line
    }
  }
  return rows.slice(-limit);
}

function appendQaRun(rootDir, entry) {
  const logPath = path.join(rootDir, ".agents", "qa-runs.jsonl");
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, JSON.stringify(entry) + "\n", "utf8");
  return logPath;
}

/**
 * Create or update a Task QA Passport in docs/qa/registry.json + docs/qa/specs/<ID>.md.
 * @param {string} rootDir
 * @param {object} input
 */
export function upsertQaTaskSpec(rootDir, input) {
  const taskId = String(input.taskId || "").trim();
  if (!taskId) throw new Error("Не указан ID задачи (--id)");

  const safeId = taskId.replace(/[^A-Za-z0-9_.-]/g, "_");
  const specRel = `docs/qa/specs/${safeId}.md`;
  const specFull = path.join(rootDir, specRel);
  const registry = loadQaRegistry(rootDir);

  const files = Array.isArray(input.files)
    ? input.files.map((f) => toPosix(f.trim())).filter(Boolean)
    : String(input.files || "")
        .split(",")
        .map((f) => toPosix(f.trim()))
        .filter(Boolean);

  const invariants = Array.isArray(input.invariants)
    ? input.invariants.map((s) => String(s).trim()).filter(Boolean)
    : String(input.invariants || "")
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);

  const adrRefs = Array.isArray(input.adrRefs)
    ? input.adrRefs.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
    : String(input.adrRefs || "")
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);

  const manualUatSteps = Array.isArray(input.manualUatSteps)
    ? input.manualUatSteps.map((s) => String(s).trim()).filter(Boolean)
    : String(input.manualUatSteps || "")
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

  const existingIdx = registry.tasks.findIndex((t) => String(t.id).toUpperCase() === taskId.toUpperCase());
  const prev = existingIdx !== -1 ? registry.tasks[existingIdx] : {};

  const record = {
    id: prev.id || taskId,
    title: String(input.title || prev.title || taskId).trim(),
    status: LIFECYCLE_STATUSES.includes(input.status) ? input.status : (prev.status || "planned"),
    branch: input.branch !== undefined ? String(input.branch || "") : (prev.branch || ""),
    files: files.length > 0 ? files : (prev.files || []),
    invariants: invariants.length > 0 ? invariants : (prev.invariants || []),
    adrRefs: adrRefs.length > 0 ? adrRefs : (prev.adrRefs || []),
    specPath: specRel,
    autotest: {
      kind: String(input.autotestKind || prev.autotest?.kind || "cli").trim(),
      command: input.autotestCommand !== undefined ? String(input.autotestCommand || "").trim() : (prev.autotest?.command || ""),
    },
    manualUat: {
      steps: manualUatSteps.length > 0 ? manualUatSteps : (prev.manualUat?.steps || ["Открыть целевой маршрут после Stage деплоя", "Проверить основной сценарий без ошибок консоли/HTTP 5xx"]),
    },
    triage: prev.triage || null,
    updatedAt: new Date().toISOString().slice(0, 10),
  };

  if (existingIdx !== -1) registry.tasks[existingIdx] = record;
  else registry.tasks.push(record);
  saveQaRegistry(rootDir, registry);

  // Write human-readable QA Passport spec file
  fs.mkdirSync(path.dirname(specFull), { recursive: true });
  const specLines = [
    `# QA-паспорт задачи \`${record.id}\` — ${record.title}`,
    "",
    `- **Статус жизненного цикла**: \`${record.status}\``,
    `- **Рекомендуемая ветка Git**: \`${record.branch || "main"}\``,
    `- **Связанные ADR**: ${record.adrRefs.length ? record.adrRefs.map((a) => `\`${a}\``).join(", ") : "—"}`,
    "",
    "## 1. Затронутые файлы",
    ...(record.files.length ? record.files.map((f) => `- \`${f}\``) : ["- *(пока не указаны)*"]),
    "",
    "## 2. Обязательные бизнес-инварианты",
    ...(record.invariants.length ? record.invariants.map((inv) => `- ${inv}`) : ["- Сохранение контракта и отсутствие регрессий смежного функционала."]),
    "",
    "## 3. Автотест",
    record.autotest.command
      ? `- Тип: \`${record.autotest.kind}\`\n- Команда:\n\`\`\`bash\n${record.autotest.command}\n\`\`\``
      : "- Автокоманда не задана (используется ручной UAT).",
    "",
    "## 4. Сценарий ручного UAT",
    ...record.manualUat.steps.map((st, idx) => `${idx + 1}. ${st.replace(/^\d+\.\s*/, "")}`),
    "",
  ];
  fs.writeFileSync(specFull, specLines.join("\n"), "utf8");

  return { ok: true, task: record, specPath: specRel };
}

/**
 * Enrich QA registry with execution history from `.agents/qa-runs.jsonl`.
 * @param {string} rootDir
 */
export function buildQaCatalog(rootDir) {
  const registry = loadQaRegistry(rootDir);
  const runs = readQaRuns(rootDir, 500);
  const runsByTask = new Map();
  for (const r of runs) {
    if (!r || !r.taskId) continue;
    const key = String(r.taskId).toUpperCase();
    if (!runsByTask.has(key)) runsByTask.set(key, []);
    runsByTask.get(key).push(r);
  }

  const tasks = registry.tasks.map((t) => {
    const hist = (runsByTask.get(String(t.id).toUpperCase()) || []).slice().reverse();
    const lastAutotest = hist.find((h) => h.kind === "autotest") || null;
    const lastManualUat = hist.find((h) => h.kind === "manual_uat") || null;
    const lastRun = hist[0] || null;
    const verifiedOnStage = Boolean(
      (lastAutotest && lastAutotest.verdict === "PASS" && (lastAutotest.env === "stage" || lastAutotest.env === "local")) ||
      (lastManualUat && lastManualUat.verdict === "PASS") ||
      t.triage?.decision === "ignored_feature" ||
      t.status === "verified_stage" ||
      t.status === "deployed_prod" ||
      t.status === "verified_prod"
    );
    return {
      ...t,
      historyCount: hist.length,
      history: hist.slice(0, 12),
      lastAutotest,
      lastManualUat,
      lastRun,
      verifiedOnStage,
    };
  });

  const passedCount = tasks.filter((t) => t.lastRun?.verdict === "PASS" || t.lastRun?.verdict === "IGNORED_FEATURE").length;
  const failedCount = tasks.filter((t) => t.lastRun?.verdict === "FAIL").length;
  return {
    schemaVersion: "1.0",
    count: tasks.length,
    passedCount,
    failedCount,
    runsTotal: runs.length,
    tasks,
  };
}

/**
 * Execute autotests for specified task IDs or all tasks with autotest commands.
 * @param {string} rootDir
 * @param {{ taskIds?: string[], all?: boolean, env?: string, commit?: string }} [options]
 */
export function runQaTests(rootDir, options = {}) {
  const absRoot = path.resolve(rootDir);
  const registry = loadQaRegistry(absRoot);
  const env = options.env || "stage";
  const commit = options.commit || currentCommitShort(absRoot);
  const filterSet = Array.isArray(options.taskIds) && options.taskIds.length > 0
    ? new Set(options.taskIds.map((x) => String(x).trim().toUpperCase()))
    : null;

  const targets = registry.tasks.filter((t) => {
    if (filterSet) return filterSet.has(String(t.id).toUpperCase());
    if (options.all) return Boolean(t.autotest?.command);
    return false;
  });

  if (targets.length === 0) {
    return { ok: false, error: "Не найдено ни одной задачи с настроенным автотестом для запуска.", results: [] };
  }

  const results = [];
  for (const task of targets) {
    const cmd = String(task.autotest?.command || "").trim();
    const ts = new Date().toISOString();
    if (!cmd) {
      const entry = {
        ts,
        taskId: task.id,
        kind: "autotest",
        env,
        commit,
        verdict: "SKIPPED",
        durationMs: 0,
        error: "Команда автотеста не задана в паспорте задачи.",
      };
      appendQaRun(absRoot, entry);
      results.push(entry);
      continue;
    }

    const started = Date.now();
    try {
      const out = execSync(cmd, {
        cwd: absRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 25000,
      });
      const durationMs = Date.now() - started;
      const entry = {
        ts,
        taskId: task.id,
        kind: "autotest",
        env,
        commit,
        command: cmd,
        verdict: "PASS",
        durationMs,
        outputSnippet: String(out || "").trim().slice(-400),
        error: "",
      };
      appendQaRun(absRoot, entry);
      if (env === "stage" && ["backlog", "planned", "implemented_local", "deployed_stage"].includes(task.status)) {
        task.status = "verified_stage";
      } else if (env === "prod") {
        task.status = "verified_prod";
      }
      // Clear stale failure triage when passing
      if (task.triage?.decision === "failed") task.triage = null;
      results.push(entry);
    } catch (err) {
      const durationMs = Date.now() - started;
      const errMsg = `${err.stderr || ""}\n${err.stdout || ""}\n${err.message || ""}`.trim().slice(-800);
      const entry = {
        ts,
        taskId: task.id,
        kind: "autotest",
        env,
        commit,
        command: cmd,
        verdict: "FAIL",
        durationMs,
        error: errMsg || "Command exited with non-zero code",
      };
      appendQaRun(absRoot, entry);
      task.triage = { decision: "failed", error: entry.error, failedAt: ts, commit };
      results.push(entry);
    }
  }

  saveQaRegistry(absRoot, registry);
  const failed = results.filter((r) => r.verdict === "FAIL").length;
  return {
    ok: failed === 0,
    totalRun: results.length,
    passed: results.filter((r) => r.verdict === "PASS").length,
    failed,
    results,
  };
}

/**
 * Record manual UAT result for a task.
 */
export function recordManualUat(rootDir, { taskId, env = "stage", verdict = "PASS", note = "", commit }) {
  const absRoot = path.resolve(rootDir);
  const registry = loadQaRegistry(absRoot);
  const task = registry.tasks.find((t) => String(t.id).toUpperCase() === String(taskId || "").toUpperCase());
  if (!task) throw new Error(`Задача ${taskId} не найдена в docs/qa/registry.json`);

  const normVerdict = String(verdict).toUpperCase() === "FAIL" ? "FAIL" : "PASS";
  const cmt = commit || currentCommitShort(absRoot);
  const entry = {
    ts: new Date().toISOString(),
    taskId: task.id,
    kind: "manual_uat",
    env,
    commit: cmt,
    verdict: normVerdict,
    note: String(note || "").trim(),
    error: normVerdict === "FAIL" ? String(note || "Ручной UAT не пройден").trim() : "",
  };
  appendQaRun(absRoot, entry);

  if (normVerdict === "PASS") {
    if (env === "prod") task.status = "verified_prod";
    else if (["backlog", "planned", "implemented_local", "deployed_stage", "verified_stage"].includes(task.status)) {
      task.status = "verified_stage";
    }
  }
  saveQaRegistry(absRoot, registry);
  return { ok: true, entry, status: task.status };
}

/**
 * 3-Way Error Triage when a test fails: fix_prompt | ignore_feature | to_backlog.
 */
export function triageQaFailure(rootDir, { taskId, action, note = "", errorOutput = "", commit }) {
  const absRoot = path.resolve(rootDir);
  const registry = loadQaRegistry(absRoot);
  const task = registry.tasks.find((t) => String(t.id).toUpperCase() === String(taskId || "").toUpperCase());
  if (!task) throw new Error(`Задача ${taskId} не найдена в docs/qa/registry.json`);

  const runs = readQaRuns(absRoot, 200).filter((r) => String(r.taskId).toUpperCase() === task.id.toUpperCase());
  const latestErr = errorOutput || [...runs].reverse().find((r) => r.error)?.error || task.triage?.error || "См. журнал .agents/qa-runs.jsonl";
  const cmt = commit || currentCommitShort(absRoot);
  const ts = new Date().toISOString();

  if (action === "fix_prompt") {
    const prompt = [
      `[Триаж падения автотеста · Задача ${task.id}]`,
      `Название: ${task.title}`,
      `Файлы: ${(task.files || []).join(", ") || "уточнить в docs/qa/registry.json"}`,
      `Инварианты: ${(task.invariants || []).join("; ") || "не нарушать смежный функционал"}`,
      `Команда теста: ${task.autotest?.command || "см. паспорт"}`,
      `Ошибка:\n${latestErr}`,
      "Задача: воспроизведи проблему (Prove-the-Bug-First), внеси минимальный фикс по стандартам D7 и повторно прогони bitrix-test-runner.mjs --run --tasks " + task.id + " до статуса PASS.",
    ].join("\n");
    return { ok: true, action: "fix_prompt", taskId: task.id, prompt };
  }

  if (action === "ignore_feature") {
    const cleanNote = String(note || "").trim();
    if (cleanNote.length < 3) {
      throw new Error("Для решения «Игнорировать / Это фича» обязателен комментарий оператора (минимум 3 символа).");
    }
    task.triage = { decision: "ignored_feature", note: cleanNote, decidedAt: ts, commit: cmt };
    if (["backlog", "planned", "implemented_local", "deployed_stage"].includes(task.status)) {
      task.status = "verified_stage";
    }
    saveQaRegistry(absRoot, registry);
    appendQaRun(absRoot, {
      ts,
      taskId: task.id,
      kind: "triage",
      env: "stage",
      commit: cmt,
      verdict: "IGNORED_FEATURE",
      note: cleanNote,
      error: "",
    });
    return { ok: true, action: "ignore_feature", taskId: task.id, note: cleanNote, status: task.status };
  }

  if (action === "to_backlog") {
    const blPath = path.join(absRoot, "docs", "backlog.md");
    const targetBacklog = fs.existsSync(blPath)
      ? blPath
      : fs.existsSync(path.join(absRoot, "BACKLOG_ECOSYSTEM.md"))
      ? path.join(absRoot, "BACKLOG_ECOSYSTEM.md")
      : blPath;
    fs.mkdirSync(path.dirname(targetBacklog), { recursive: true });
    const fixId = `FIX-${task.id}-${ts.slice(5, 10).replace("-", "")}`;
    const snippet = [
      "",
      `### \`${fixId}\` — Исправить падение теста задачи \`${task.id}\``,
      "- **Шкалы**: `[Q1: Важно + Срочно]` · `[S: Простая]` · **Оценка (`Est`)**: `1.0 ч` · **Факт (`Actual`)**: `—`",
      `- **Бизнес-ценность**: восстановление работоспособности «${task.title}» до выкатки на Прод (Stage Gate).`,
      "- **Детали падения**: `" + String(latestErr).replace(/\r?\n/g, " ").slice(0, 240) + "`",
      "- **Чеклист приёмки (DoD)**:",
      `  - [ ] Воспроизведено и исправлено падение в файлах: ${(task.files || []).join(", ") || "см. паспорт"}`,
      `  - [ ] Автотест задачи \`${task.id}\` повторно пройден со статусом \`PASS\`.`,
      "",
    ].join("\n");
    fs.appendFileSync(targetBacklog, snippet, "utf8");
    task.triage = { decision: "to_backlog", backlogId: fixId, decidedAt: ts, commit: cmt };
    saveQaRegistry(absRoot, registry);
    appendQaRun(absRoot, {
      ts,
      taskId: task.id,
      kind: "triage",
      env: "stage",
      commit: cmt,
      verdict: "SENT_TO_BACKLOG",
      note: `Создана задача ${fixId} в ${path.relative(absRoot, targetBacklog).replace(/\\/g, "/")}`,
      error: "",
    });
    return {
      ok: true,
      action: "to_backlog",
      taskId: task.id,
      backlogId: fixId,
      backlogPath: path.relative(absRoot, targetBacklog).replace(/\\/g, "/"),
    };
  }

  throw new Error(`Неизвестное действие триажа: ${action}. Допустимы: fix_prompt, ignore_feature, to_backlog.`);
}

// CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
    console.log(
      "Usage:\n" +
      "  node bitrix-test-runner.mjs [project-root] --list [--json] [--compact]\n" +
      "  node bitrix-test-runner.mjs [project-root] --register --id ID --title \"...\" [--cmd \"...\"] [--files a,b]\n" +
      "  node bitrix-test-runner.mjs [project-root] --run (--all | --tasks ID1,ID2) [--env local|stage|prod] [--json]\n" +
      "  node bitrix-test-runner.mjs [project-root] --uat ID --verdict PASS|FAIL [--env stage|prod] [--note \"...\"] [--json]\n" +
      "  node bitrix-test-runner.mjs [project-root] --triage ID --action fix_prompt|ignore_feature|to_backlog [--note \"...\"] [--json]"
    );
    process.exit(0);
  }
  const flagVal = (name) => {
    const idx = cliArgs.indexOf(name);
    return idx !== -1 && idx + 1 < cliArgs.length && !cliArgs[idx + 1].startsWith("--") ? cliArgs[idx + 1] : null;
  };
  const valueFlags = new Set(["--id", "--title", "--cmd", "--files", "--invariants", "--adr", "--tasks", "--env", "--uat", "--verdict", "--note", "--triage", "--action", "--status", "--branch"]);
  let dirArg = null;
  for (let i = 0; i < cliArgs.length; i++) {
    if (valueFlags.has(cliArgs[i])) {
      i++;
      continue;
    }
    if (!cliArgs[i].startsWith("--") && !dirArg) dirArg = cliArgs[i];
  }
  const rootDir = path.resolve(dirArg || process.cwd());
  const jsonMode = cliArgs.includes("--json");
  const compactMode = cliArgs.includes("--compact");

  try {
    if (cliArgs.includes("--register")) {
      const res = upsertQaTaskSpec(rootDir, {
        taskId: flagVal("--id"),
        title: flagVal("--title"),
        autotestCommand: flagVal("--cmd") || "",
        files: flagVal("--files") || "",
        invariants: flagVal("--invariants") || "",
        adrRefs: flagVal("--adr") || "",
        status: flagVal("--status") || "planned",
        branch: flagVal("--branch") || "",
      });
      console.log(JSON.stringify(res, null, 2));
    } else if (cliArgs.includes("--run")) {
      const tasksRaw = flagVal("--tasks");
      const res = runQaTests(rootDir, {
        all: cliArgs.includes("--all"),
        taskIds: tasksRaw ? tasksRaw.split(",") : undefined,
        env: flagVal("--env") || "stage",
      });
      console.log(jsonMode ? JSON.stringify(res, null, 2) : `QA_RUN total=${res.totalRun} passed=${res.passed} failed=${res.failed}`);
      process.exit(res.ok ? 0 : 2);
    } else if (cliArgs.includes("--uat")) {
      const res = recordManualUat(rootDir, {
        taskId: flagVal("--uat"),
        verdict: flagVal("--verdict") || "PASS",
        env: flagVal("--env") || "stage",
        note: flagVal("--note") || "",
      });
      console.log(JSON.stringify(res, null, 2));
    } else if (cliArgs.includes("--triage")) {
      const res = triageQaFailure(rootDir, {
        taskId: flagVal("--triage"),
        action: flagVal("--action") || "fix_prompt",
        note: flagVal("--note") || "",
      });
      console.log(JSON.stringify(res, null, 2));
    } else {
      const cat = buildQaCatalog(rootDir);
      if (jsonMode) {
        console.log(JSON.stringify(cat, null, 2));
      } else if (compactMode) {
        console.log(`QA_CATALOG tasks=${cat.count} passed=${cat.passedCount} failed=${cat.failedCount} runs=${cat.runsTotal}`);
        for (const t of cat.tasks.slice(0, 15)) {
          console.log(`  [${t.id}] status=${t.status} last=${t.lastRun?.verdict || "NONE"} verifiedStage=${t.verifiedOnStage}`);
        }
      } else {
        console.log(`=== 1C-Bitrix Perpetual QA Catalog (${cat.count} tasks, ${cat.runsTotal} historical runs) ===`);
        for (const t of cat.tasks) {
          console.log(`  - ${t.id}: ${t.title} [${t.status}] | Last: ${t.lastRun?.verdict || "NOT RUN"}`);
        }
      }
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
