#!/usr/bin/env node
/**
 * Zero-dependency 1C-Bitrix Two-Stage Git Deploy Engine (Local -> Stage -> Prod),
 * Hard Stage Gate, Branch Helper, Multisite Sync & Cache/Rollback Controller (Node.js 18+, MIT).
 *
 * Manages `.agents/deploy.json` WITHOUT storing passwords or private keys.
 * Supports two transports:
 *   - `git_remote_ssh` : Private GitHub/GitLab repo + Deploy Key on Stage/Prod servers
 *   - `direct_ssh_bare`: Direct SSH bare Git repo hosted on client's own server
 *
 * Usage:
 *   node bitrix-deploy-engine.mjs [project-root] --overview [--json]
 *   node bitrix-deploy-engine.mjs [project-root] --gate [--json]
 *   node bitrix-deploy-engine.mjs [project-root] --deploy-stage [--apply-local] [--dry-run] [--json]
 *   node bitrix-deploy-engine.mjs [project-root] --deploy-prod [--apply-local] [--dry-run] [--json]
 *   node bitrix-deploy-engine.mjs [project-root] --rollback <tag> [--apply-local] [--dry-run] [--json]
 *   node bitrix-deploy-engine.mjs [project-root] --branch <TASK_ID> [--size S|M|L] [--title "..."] [--apply] [--json]
 *   node bitrix-deploy-engine.mjs [project-root] --set-status <TASK_ID> --status <state> [--json]
 */

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeImpact } from "./bitrix-impact-analyzer.mjs";

export const DEPLOY_STATUSES = [
  "backlog",
  "planned",
  "implemented_local",
  "deployed_stage",
  "verified_stage",
  "deployed_prod",
  "verified_prod",
];

const FORBIDDEN_SECRET_FIELDS_RE = /"(?:password|passwd|privateKey|private_key|secret|token|sshPass)"\s*:/i;

function readSafe(filePath, maxBytes = 200000) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath).subarray(0, maxBytes).toString("utf8").replace(/^\uFEFF/, "") : "";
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

function runGitStrict(rootDir, gitArgs) {
  return execFileSync("git", gitArgs, {
    cwd: rootDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 15000,
  }).trim();
}

export function defaultDeployConfig() {
  return {
    schemaVersion: "1.0",
    status: "unconfigured",
    transport: "git_remote_ssh",
    remoteName: "origin",
    remoteUrl: "",
    webServerOwner: "bitrix:bitrix",
    stage: {
      host: "",
      port: 22,
      user: "bitrix",
      path: "/home/bitrix/ext_www/stage.example.com",
      url: "https://stage.example.com",
    },
    prod: {
      host: "",
      port: 22,
      user: "bitrix",
      path: "/home/bitrix/www",
      url: "https://example.com",
      multisiteRoots: [],
      syncAllowlist: ["local/", "urlrewrite.php"],
    },
    lastStageCommit: "",
    lastProdCommit: "",
    releaseTags: [],
    updatedAt: "",
  };
}

export function loadDeployConfig(rootDir) {
  const cfgPath = path.join(rootDir, ".agents", "deploy.json");
  const def = defaultDeployConfig();
  if (!fs.existsSync(cfgPath)) return def;
  const raw = readSafe(cfgPath, 40000);
  if (FORBIDDEN_SECRET_FIELDS_RE.test(raw)) {
    return { ...def, status: "secret_violation", error: "Обнаружены запрещённые поля пароля/ключа в .agents/deploy.json" };
  }
  try {
    const parsed = JSON.parse(raw);
    return {
      ...def,
      ...parsed,
      stage: { ...def.stage, ...(parsed.stage || {}) },
      prod: { ...def.prod, ...(parsed.prod || {}) },
      releaseTags: Array.isArray(parsed.releaseTags) ? parsed.releaseTags : [],
    };
  } catch {
    return { ...def, status: "invalid_json" };
  }
}

export function saveDeployConfig(rootDir, configInput) {
  const rawCheck = JSON.stringify(configInput || {});
  if (FORBIDDEN_SECRET_FIELDS_RE.test(rawCheck) || /-----BEGIN\s+.*PRIVATE KEY-----/i.test(rawCheck)) {
    throw new Error("Безопасность: хранение паролей и приватных SSH-ключей в .agents/deploy.json запрещено. Используйте SSH config / ssh-agent / Deploy Key на сервере.");
  }
  const prev = loadDeployConfig(rootDir);
  const next = {
    ...prev,
    ...configInput,
    schemaVersion: "1.0",
    stage: { ...prev.stage, ...(configInput.stage || {}) },
    prod: { ...prev.prod, ...(configInput.prod || {}) },
    updatedAt: new Date().toISOString().slice(0, 10),
  };
  next.stage.port = Number(next.stage.port || 22);
  next.prod.port = Number(next.prod.port || 22);

  // Determine readiness cleanly: requires stage host+path and prod host+path (plus remoteUrl for git_remote_ssh)
  const hasStage = Boolean(next.stage.host && next.stage.path);
  const hasProd = Boolean(next.prod.host && next.prod.path);
  const hasTransportTarget = next.transport === "direct_ssh_bare" || Boolean(next.remoteUrl);
  next.status = hasStage && hasProd && hasTransportTarget ? "ready" : "unconfigured";

  const cfgPath = path.join(rootDir, ".agents", "deploy.json");
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

export function verifyDeploySetup(rootDir) {
  const cfg = loadDeployConfig(rootDir);
  const issues = [];
  if (cfg.status === "secret_violation") issues.push(cfg.error || "Нарушение секретов в .agents/deploy.json");
  if (!cfg.stage.host || !cfg.stage.path) issues.push("Не заполнены Stage host или путь на сервере");
  if (!cfg.prod.host || !cfg.prod.path) issues.push("Не заполнены Prod host или путь на сервере");
  if (cfg.transport === "git_remote_ssh" && !cfg.remoteUrl) {
    issues.push("Для режима Приватный GitHub/GitLab Remote укажите remoteUrl (SSH URL репозитория)");
  }
  const gitRemote = runGit(rootDir, ["remote", "get-url", cfg.remoteName || "origin"]);
  return {
    ok: issues.length === 0,
    status: issues.length === 0 ? "ready" : "unconfigured",
    transport: cfg.transport,
    gitOriginDetected: gitRemote || null,
    issues,
  };
}

function loadQaCatalogLight(rootDir) {
  const regPath = path.join(rootDir, "docs", "qa", "registry.json");
  const runsPath = path.join(rootDir, ".agents", "qa-runs.jsonl");
  let reg = { tasks: [] };
  if (fs.existsSync(regPath)) {
    try {
      const p = JSON.parse(readSafe(regPath));
      reg = { tasks: Array.isArray(p.tasks) ? p.tasks : [] };
    } catch {
      reg = { tasks: [] };
    }
  }
  const runs = [];
  if (fs.existsSync(runsPath)) {
    for (const ln of readSafe(runsPath, 250000).split(/\r?\n/).filter(Boolean)) {
      try {
        runs.push(JSON.parse(ln));
      } catch {
        // skip
      }
    }
  }
  const runsByTask = new Map();
  for (const r of runs.slice(-500)) {
    if (!r || !r.taskId) continue;
    const k = String(r.taskId).toUpperCase();
    if (!runsByTask.has(k)) runsByTask.set(k, []);
    runsByTask.get(k).push(r);
  }
  return reg.tasks.map((t) => {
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
      history: hist.slice(0, 10),
      lastAutotest,
      lastManualUat,
      lastRun,
      verifiedOnStage,
    };
  });
}

export function recommendBranchForTask({ taskId, size = "M", quadrant = "Q2", title = "", isSprint = false }) {
  const cleanId = String(taskId || "task").replace(/[^A-Za-z0-9_-]/g, "").toLowerCase();
  const slug = String(title || "change")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "work";

  if (isSprint) {
    return { strategy: "sprint", branch: `sprint/${cleanId}-${slug}`, reason: "Комплекс задач спринта изолируется в отдельной sprint-ветке перед слиянием в main." };
  }
  const sz = String(size || "M").toUpperCase();
  const q = String(quadrant || "Q2").toUpperCase();
  if (q === "Q1" && sz === "S" && /hotfix|prod|urgent|срочн/i.test(title)) {
    return { strategy: "hotfix", branch: `hotfix/${cleanId}-${slug}`, reason: "Срочный хотфикс Боя от чистой main при занятом Stage." };
  }
  if (sz === "S") {
    return { strategy: "main", branch: "main", reason: "Мелкая правка (S <= 1ч): допускается прямо в main (всё равно проходит Stage Gate)." };
  }
  const prefix = /fix|bug|ошибк|исправ/i.test(title) ? "fix" : "feat";
  return { strategy: prefix, branch: `${prefix}/${cleanId}-${slug}`, reason: `Задача ${sz} изолируется в отдельной ветке до прохождения Stage-тестов.` };
}

/**
 * Evaluate Fail-Closed Stage Gate before allowing Prod deployment.
 * @param {string} rootDir
 */
export function evaluateStageGate(rootDir) {
  const absRoot = path.resolve(rootDir);
  const cfg = loadDeployConfig(absRoot);
  const branch = runGit(absRoot, ["rev-parse", "--abbrev-ref", "HEAD"]) || "";
  const headShort = runGit(absRoot, ["rev-parse", "--short", "HEAD"]) || "";
  const headFull = runGit(absRoot, ["rev-parse", "HEAD"]) || "";
  const statusLines = runGit(absRoot, ["status", "--porcelain", "-uall"])
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((ln) => {
      const f = ln.replace(/^\s*[MADRCU?!]{1,2}\s+/, "").replace(/^"(.*)"$/, "$1").replace(/\\/g, "/");
      // Runtime deploy/QA metadata updated during Stage verification should not block Prod Stage Gate
      return !/^(?:\.agents\/deploy\.json|\.agents\/qa-runs\.jsonl|docs\/qa\/registry\.json)$/.test(f);
    });
  const dirty = statusLines.length > 0;

  const qaTasks = loadQaCatalogLight(absRoot);
  const baseCommit = cfg.lastProdCommit || "";
  let releaseCommits = [];
  let changedFiles = [];

  if (headShort) {
    const range = baseCommit ? `${baseCommit}..HEAD` : "-n 12";
    const logCmd = baseCommit
      ? ["log", range, "--pretty=format:%h|%ad|%an|%s", "--date=short"]
      : ["log", "-n", "12", "--pretty=format:%h|%ad|%an|%s", "--date=short"];
    const logOut = runGit(absRoot, logCmd);
    releaseCommits = logOut
      ? logOut.split(/\r?\n/).filter(Boolean).map((ln) => {
          const [hash, date, author, ...msgParts] = ln.split("|");
          return { hash, date, author, message: msgParts.join("|") };
        })
      : [];
    const diffRange = baseCommit ? [`diff`, `--numstat`, `${baseCommit}..HEAD`] : [`diff-tree`, `--no-commit-id`, `--numstat`, `-r`, `HEAD`];
    const diffStat = runGit(absRoot, diffRange);
    changedFiles = diffStat
      ? diffStat.split(/\r?\n/).filter(Boolean).map((ln) => {
          const [add, del, file] = ln.split("\t");
          return { file, additions: Number(add) || 0, deletions: Number(del) || 0 };
        })
      : [];
  }

  const changedFileSet = new Set(changedFiles.map((c) => c.file));
  // Release tasks: tasks whose files overlap release diff OR active pre-prod stage states
  const releaseTasks = qaTasks.filter((t) => {
    const overlapsDiff = Array.isArray(t.files) && t.files.some((f) => changedFileSet.has(f.replace(/^\/+/, "")));
    const activeState = ["implemented_local", "deployed_stage", "verified_stage"].includes(t.status);
    return overlapsDiff || activeState;
  });

  const reasons = [];
  if (cfg.status !== "ready") {
    reasons.push("Мастер деплоя не настроен (.agents/deploy.json status !== 'ready'). Запустите мастер настройки.");
  }
  if (dirty) {
    reasons.push("В рабочем дереве Git есть незакоммиченные изменения.");
  }
  if (branch && branch !== "main") {
    reasons.push(`Текущая ветка «${branch}» ещё не слита в «main». Перед выкаткой на Прод переключитесь на проверенный main.`);
  }
  const stageMatchesHead = Boolean(
    cfg.lastStageCommit &&
      (cfg.lastStageCommit === headShort || cfg.lastStageCommit === headFull || headFull.startsWith(cfg.lastStageCommit))
  );
  if (!stageMatchesHead) {
    reasons.push(`Текущий коммит HEAD (${headShort || "—"}) ещё не выкачен на Тестовый контур (Stage: ${cfg.lastStageCommit || "ни разу"}).`);
  }

  const unverifiedTasks = releaseTasks.filter((t) => !t.verifiedOnStage);
  if (unverifiedTasks.length > 0) {
    reasons.push(
      `Не пройдена проверка на Stage для задач: ${unverifiedTasks.map((t) => t.id).join(", ")} (нужен Автотест PASS, Ручной UAT PASS или решение «Игнорировать — фича»).`
    );
  }

  const verifiedTasksCount = releaseTasks.filter((t) => t.verifiedOnStage).length;
  return {
    allowed: reasons.length === 0,
    reasons,
    branch,
    dirty,
    headCommit: headShort,
    lastStageCommit: cfg.lastStageCommit || "",
    lastProdCommit: cfg.lastProdCommit || "",
    stageMatchesHead,
    releaseTasksCount: releaseTasks.length,
    verifiedTasksCount,
    releaseTasks,
    releaseCommits,
    changedFiles,
  };
}

/**
 * Build complete snapshot for the Command Center "Релиз, Деплой и Тесты" tab.
 */
export function buildReleaseOverview(rootDir) {
  const absRoot = path.resolve(rootDir);
  const cfg = loadDeployConfig(absRoot);
  const qaCatalog = loadQaCatalogLight(absRoot);
  const gate = evaluateStageGate(absRoot);
  const impact = analyzeImpact(absRoot, {
    files: gate.changedFiles.map((c) => c.file).slice(0, 40),
  });

  // Annotate each releaseTask with recommended branch
  const annotatedReleaseTasks = gate.releaseTasks.map((t) => ({
    ...t,
    recommendedBranch: recommendBranchForTask({ taskId: t.id, title: t.title, size: t.size || "M" }),
  }));

  return {
    schemaVersion: "1.0",
    deploy: cfg,
    stageGate: {
      allowed: gate.allowed,
      reasons: gate.reasons,
      branch: gate.branch,
      dirty: gate.dirty,
      headCommit: gate.headCommit,
      lastStageCommit: gate.lastStageCommit,
      lastProdCommit: gate.lastProdCommit,
      stageMatchesHead: gate.stageMatchesHead,
      releaseTasksCount: gate.releaseTasksCount,
      verifiedTasksCount: gate.verifiedTasksCount,
    },
    releaseTasks: annotatedReleaseTasks,
    releaseCommits: gate.releaseCommits,
    changedFiles: gate.changedFiles,
    deployMarkers: impact.deployMarkers,
    recommendedTests: impact.recommendedTests,
    qaCatalog,
  };
}

function buildSshDeployCommands(cfg, envCfg, refOrBranch = "main") {
  const owner = cfg.webServerOwner || "bitrix:bitrix";
  const cmds = [
    `cd ${envCfg.path}`,
    `git fetch --all --tags && git pull --ff-only origin ${refOrBranch}`,
    `php -r "if(function_exists('opcache_reset')) opcache_reset();"`,
    `if [ -d local ]; then chown -R ${owner} local; fi`,
  ];
  if (Array.isArray(envCfg.multisiteRoots) && envCfg.multisiteRoots.length > 0) {
    for (const root of envCfg.multisiteRoots) {
      cmds.push(`test -L ${root}/local || echo "Check symlink ${root}/local"`);
    }
  }
  return cmds;
}

export function deployToStage(rootDir, { dryRun = true, applyLocalState = false } = {}) {
  const absRoot = path.resolve(rootDir);
  const cfg = loadDeployConfig(absRoot);
  if (cfg.status !== "ready") {
    throw new Error("Мастер деплоя не настроен. Сначала заполните и сохраните .agents/deploy.json.");
  }
  const branch = runGit(absRoot, ["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
  const headShort = runGit(absRoot, ["rev-parse", "--short", "HEAD"]) || "0000000";
  const sshCmds = buildSshDeployCommands(cfg, cfg.stage, branch);

  if (applyLocalState || !dryRun) {
    cfg.lastStageCommit = headShort;
    saveDeployConfig(absRoot, cfg);
    // Advance implemented_local tasks in registry to deployed_stage
    const regPath = path.join(absRoot, "docs", "qa", "registry.json");
    if (fs.existsSync(regPath)) {
      try {
        const reg = JSON.parse(readSafe(regPath));
        let changed = false;
        for (const t of reg.tasks || []) {
          if (["backlog", "planned", "implemented_local"].includes(t.status)) {
            t.status = "deployed_stage";
            changed = true;
          }
        }
        if (changed) fs.writeFileSync(regPath, JSON.stringify(reg, null, 2) + "\n", "utf8");
      } catch {
        // ignore
      }
    }
  }

  return {
    ok: true,
    dryRun: dryRun && !applyLocalState,
    env: "stage",
    branch,
    commit: headShort,
    stageUrl: cfg.stage.url,
    sshTarget: `${cfg.stage.user}@${cfg.stage.host}:${cfg.stage.port || 22}`,
    commands: sshCmds,
  };
}

export function deployToProd(rootDir, { dryRun = true, applyLocalState = false, skipGitTag = false } = {}) {
  const absRoot = path.resolve(rootDir);
  const cfg = loadDeployConfig(absRoot);
  const gate = evaluateStageGate(absRoot);

  if (!gate.allowed) {
    const err = new Error(`STAGE GATE BLOCKED: ${gate.reasons.join(" | ")}`);
    err.code = "STAGE_GATE_BLOCKED";
    err.reasons = gate.reasons;
    throw err;
  }

  const headShort = gate.headCommit;
  const nowTag = `release-backup-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12)}`;
  const sshCmds = buildSshDeployCommands(cfg, cfg.prod, "main");

  if (applyLocalState || !dryRun) {
    if (!skipGitTag && runGit(absRoot, ["rev-parse", "--is-inside-work-tree"]) === "true") {
      try {
        runGitStrict(absRoot, ["tag", "-a", nowTag, "-m", `Backup tag before Prod deploy of ${headShort}`]);
      } catch {
        // tag might already exist in fast repeated test
      }
    }
    cfg.lastProdCommit = headShort;
    if (!cfg.releaseTags.includes(nowTag)) cfg.releaseTags.push(nowTag);
    cfg.releaseTags = cfg.releaseTags.slice(-15);
    saveDeployConfig(absRoot, cfg);

    const regPath = path.join(absRoot, "docs", "qa", "registry.json");
    if (fs.existsSync(regPath)) {
      try {
        const reg = JSON.parse(readSafe(regPath));
        for (const t of reg.tasks || []) {
          if (t.status === "verified_stage" || t.status === "deployed_stage") {
            t.status = "deployed_prod";
          }
        }
        fs.writeFileSync(regPath, JSON.stringify(reg, null, 2) + "\n", "utf8");
      } catch {
        // ignore
      }
    }
  }

  return {
    ok: true,
    dryRun: dryRun && !applyLocalState,
    env: "prod",
    commit: headShort,
    backupTag: nowTag,
    prodUrl: cfg.prod.url,
    sshTarget: `${cfg.prod.user}@${cfg.prod.host}:${cfg.prod.port || 22}`,
    commands: sshCmds,
  };
}

export function rollbackProd(rootDir, tag, { dryRun = true, applyLocalState = false } = {}) {
  const absRoot = path.resolve(rootDir);
  const cfg = loadDeployConfig(absRoot);
  if (!tag) throw new Error("Укажите Git-тег для отката Продуктового контура.");
  const targetCommit = runGit(absRoot, ["rev-list", "-n", "1", "--abbrev-commit", tag]) || tag;
  const commands = [
    `cd ${cfg.prod.path || "/home/bitrix/www"}`,
    `git fetch --all --tags && git checkout ${tag}`,
    `php -r "if(function_exists('opcache_reset')) opcache_reset();"`,
  ];
  if (applyLocalState || !dryRun) {
    cfg.lastProdCommit = targetCommit;
    saveDeployConfig(absRoot, cfg);
  }
  return { ok: true, dryRun: dryRun && !applyLocalState, tag, targetCommit, commands };
}

export function setTaskLifecycleStatus(rootDir, taskId, nextStatus) {
  if (!DEPLOY_STATUSES.includes(nextStatus)) {
    throw new Error(`Недопустимый статус «${nextStatus}». Допустимы: ${DEPLOY_STATUSES.join(", ")}`);
  }
  const regPath = path.join(rootDir, "docs", "qa", "registry.json");
  if (!fs.existsSync(regPath)) throw new Error("Файл docs/qa/registry.json ещё не создан.");
  const reg = JSON.parse(readSafe(regPath));
  const task = (reg.tasks || []).find((t) => String(t.id).toUpperCase() === String(taskId).toUpperCase());
  if (!task) throw new Error(`Задача ${taskId} не найдена в docs/qa/registry.json.`);
  task.status = nextStatus;
  task.updatedAt = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2) + "\n", "utf8");
  return { ok: true, taskId: task.id, status: nextStatus };
}

export function createTaskBranch(rootDir, { taskId, size = "M", quadrant = "Q2", title = "", apply = false }) {
  const rec = recommendBranchForTask({ taskId, size, quadrant, title });
  if (rec.branch === "main") {
    return { ok: true, created: false, branch: "main", recommendation: rec };
  }
  if (apply) {
    const existing = runGit(rootDir, ["branch", "--list", rec.branch]);
    if (existing) runGitStrict(rootDir, ["checkout", rec.branch]);
    else runGitStrict(rootDir, ["checkout", "-b", rec.branch]);
  }
  return { ok: true, created: Boolean(apply), branch: rec.branch, recommendation: rec };
}

// CLI execution
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--help") || cliArgs.includes("-h")) {
    console.log(
      "Usage:\n" +
      "  node bitrix-deploy-engine.mjs [project-root] [--overview | --gate] [--json]\n" +
      "  node bitrix-deploy-engine.mjs [project-root] --deploy-stage [--apply-local] [--dry-run] [--json]\n" +
      "  node bitrix-deploy-engine.mjs [project-root] --deploy-prod [--apply-local] [--dry-run] [--json]\n" +
      "  node bitrix-deploy-engine.mjs [project-root] --rollback <tag> [--apply-local] [--json]\n" +
      "  node bitrix-deploy-engine.mjs [project-root] --branch <TASK_ID> [--size S|M|L] [--title \"...\"] [--apply] [--json]\n" +
      "  node bitrix-deploy-engine.mjs [project-root] --set-status <TASK_ID> --status <state> [--json]"
    );
    process.exit(0);
  }
  const flagVal = (name) => {
    const idx = cliArgs.indexOf(name);
    return idx !== -1 && idx + 1 < cliArgs.length && !cliArgs[idx + 1].startsWith("--") ? cliArgs[idx + 1] : null;
  };
  const valueFlags = new Set(["--rollback", "--branch", "--size", "--quadrant", "--title", "--set-status", "--status"]);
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
  const dryRun = cliArgs.includes("--dry-run") || !cliArgs.includes("--apply-local");
  const applyLocal = cliArgs.includes("--apply-local");

  try {
    if (cliArgs.includes("--gate")) {
      const gate = evaluateStageGate(rootDir);
      console.log(jsonMode ? JSON.stringify(gate, null, 2) : `STAGE_GATE=${gate.allowed ? "PASS" : "BLOCK"} (${gate.reasons.length} blocker(s))`);
      process.exit(gate.allowed ? 0 : 2);
    } else if (cliArgs.includes("--deploy-stage")) {
      const res = deployToStage(rootDir, { dryRun, applyLocalState: applyLocal });
      console.log(JSON.stringify(res, null, 2));
    } else if (cliArgs.includes("--deploy-prod")) {
      const res = deployToProd(rootDir, { dryRun, applyLocalState: applyLocal });
      console.log(JSON.stringify(res, null, 2));
    } else if (cliArgs.includes("--rollback")) {
      const res = rollbackProd(rootDir, flagVal("--rollback"), { dryRun, applyLocalState: applyLocal });
      console.log(JSON.stringify(res, null, 2));
    } else if (cliArgs.includes("--branch")) {
      const res = createTaskBranch(rootDir, {
        taskId: flagVal("--branch"),
        size: flagVal("--size") || "M",
        quadrant: flagVal("--quadrant") || "Q2",
        title: flagVal("--title") || "",
        apply: cliArgs.includes("--apply"),
      });
      console.log(JSON.stringify(res, null, 2));
    } else if (cliArgs.includes("--set-status")) {
      const res = setTaskLifecycleStatus(rootDir, flagVal("--set-status"), flagVal("--status"));
      console.log(JSON.stringify(res, null, 2));
    } else {
      const ov = buildReleaseOverview(rootDir);
      console.log(jsonMode ? JSON.stringify(ov, null, 2) : `DEPLOY=${ov.deploy.status} | STAGE_GATE=${ov.stageGate.allowed ? "PASS" : "BLOCK"} | TASKS=${ov.qaCatalog.length}`);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(err.code === "STAGE_GATE_BLOCKED" ? 2 : 1);
  }
}
