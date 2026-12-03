---
name: bitrix-deploy-and-uat
description: >
  End-to-end engineering lifecycle for 1C-Bitrix releases: Plan -> Approval -> Implement -> Verify
  -> Deploy Hygiene (BitrixVM, OPcache, Redis, Composite, bitrix:bitrix ownership) -> Manual UAT ->
  Memory Sync -> Clean Git Commit.
---

# 1C-Bitrix Planning, Deploy Hygiene & UAT Workflow

## 1. Standard Engineering Loop
1. **Context Grounding**: Read `docs/memory/{README,codemap,decisions,status}.md` and `docs/backlog.md`.
2. **Analyze & Verify**: Inspect actual workspace files/classes and verify official Bitrix docs / `b24-dev-mcp`.
3. **Plan (Wait for Approval on Non-Trivial Changes)**:
   - Present a clear step-by-step plan (with a Mermaid diagram for multi-layer flows), exact list of files to create/modify, risks, and rollback strategy.
   - Wait for operator approval before editing code.
4. **Implement & Self-Verify**:
   - Follow D7 Golden Standards (`bitrix-d7-architecture`, `bitrix-code-review`).
   - Run `php -l` on all changed PHP files and `node --check` on all changed JS files.
   - Run targeted tests / live browser verification (`browser` subagent or `chrome-devtools-mcp`) where applicable.
5. **Documentation & Memory Sync**: Update `docs/daily/DD.MM.YY.md`, local `README.md`, `docs/memory/*`, and `docs/backlog.md`.
6. **Deliver Deploy List + Manual UAT Scenario**: Give the operator the exact list of modified files to deploy (if manual SFTP/copy) and a numbered UAT checklist.

---

## 2. Git Safety Checkpoints & 1C-Bitrix Production Deploy Hygiene (BitrixVM / Linux)
- **Pre-Risk Checkpoints**: Before any multi-file refactor, DB/iblock migration, or CRM/1C logic change, verify a clean working tree (`git status -s`) or create a lightweight safety checkpoint (`git commit` or `git tag checkpoint/<name>-YYYYMMDD`) so rollback takes 1 command (`git diff <checkpoint>..HEAD`).
- **File Ownership**: All files under `/home/bitrix/www` and `/home/bitrix/ext_www/*` must belong to `bitrix:bitrix` (never leave `root:root` files that break cache/upload writes).
- **Multisite Symlinks**: If multiple domains share `/local/`, verify changes on **every** active site (`s3`, `s4`, etc.) and check `SITE_ID` isolation.
- **Cache Reset Checklist**:
  - Clear managed/component cache (`?clear_cache=Y` or admin cache panel) when modifying `result_modifier.php`, `template.php`, or `SetResultCacheKeys()`.
  - Reset **Auto-Composite** HTML cache when changing `header.php`, `footer.php`, menus, or global scripts.
  - Bump versioned cache keys (e.g., `v2_` → `v3_`) when changing serialized structures stored in Redis / `Cache::createInstance()`.
  - Verify `OPcache` reload if `opcache.validate_timestamps=0` on production.
- **Zero-Secret Git Commits**: Before `git commit`, scan staged diffs for private keys (`BEGIN PRIVATE KEY`), OAuth tokens, DB passwords, or `.env` files.

### 2.1. Cron Agents Dual-Mode Runner (`BX_CRONTAB_SUPPORT`) & Backup Lock Hygiene
When `BX_CRONTAB_SUPPORT = true` is defined in `bitrix/php_interface/dbconn.php` and hit agents are disabled (`main/check_agents = N`), `CAgent::CheckAgents()` splits the `b_agent` queue into two mutually exclusive modes depending on `BX_CRONTAB`:
- **`periodic` (`BX_CRONTAB` NOT defined)**: executes `IS_PERIOD = 'Y'` scheduled agents + `\CEvent::CheckEvents()`.
- **`nonperiodic` (`define('BX_CRONTAB', true)`)**: executes `IS_PERIOD = 'N'` interval agents.

Running only one mode silently stalls half of `b_agent` forever. Create an isolated CLI runner `/local/php_interface/cron_agents.php` (never edit `/bitrix/`) taking `$argv[1]` (`periodic` | `nonperiodic`) with separate per-mode `flock()` locks:
```php
<?php
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(403); exit('CLI only'); }
$mode = ($argv[1] ?? 'periodic') === 'nonperiodic' ? 'nonperiodic' : 'periodic';
$lockFp = @fopen(sys_get_temp_dir() . '/project_bitrix_cron_agents_' . ($mode === 'nonperiodic' ? 'np' : 'p') . '.lock', 'c');
if ($lockFp === false || !flock($lockFp, LOCK_EX | LOCK_NB)) { exit(0); }
$_SERVER['DOCUMENT_ROOT'] = dirname(__DIR__, 2);
$DOCUMENT_ROOT = $_SERVER['DOCUMENT_ROOT'];
define('NO_KEEP_STATISTIC', true);
define('NOT_CHECK_PERMISSIONS', true);
if ($mode === 'nonperiodic') { define('BX_CRONTAB', true); }
define('BX_WITH_ON_AFTER_EPILOG', true);
define('BX_NO_ACCELERATOR_RESET', true);
@set_time_limit(0);
@ignore_user_abort(true);
require $_SERVER['DOCUMENT_ROOT'] . '/bitrix/modules/main/include/prolog_before.php';
\CAgent::CheckAgents();
if ($mode === 'periodic') { \CEvent::CheckEvents(); }
\CMain::FinalActions();
flock($lockFp, LOCK_UN);
fclose($lockFp);
```
Schedule both modes sequentially in `/etc/cron.d/bx_agents`:
`* * * * * bitrix /usr/bin/php -f /path/to/local/php_interface/cron_agents.php periodic >/dev/null 2>&1; /usr/bin/php -f /path/to/local/php_interface/cron_agents.php nonperiodic >/dev/null 2>&1`

**`bitrix/backup/auto_lock` Trap**: If an automatic backup crashes and leaves a `0-byte` `bitrix/backup/auto_lock` file, `cron_events.php` fails inside `backup.php` (`Error [1]: Can't read file`) and stalls the entire agent queue silently. Always check for 0-byte `auto_lock` and remove it if empty.

### 2.2. Branching Strategy & Two-Stage Git Deploy (`Stage -> Prod`)
Replace manual SFTP file copying with controlled Git delivery managed by `bitrix-deploy-engine.mjs` (`.agents/deploy.json`):
- **Branching (`Pragmatic GitHub Flow`)**: `S (<= 1h)` -> `main`; `M`/`L` -> `feat/<ID>-<slug>` or `fix/<ID>-<slug>`; Sprint bundle -> `sprint/<id>-<slug>`; Urgent Prod `Q1` hotfix -> `hotfix/<slug>` from clean `main`. Merge verified branches into `main` before Production rollout.
- **Hard Stage Gate**: Never deploy `Prod` while `deploy.status !== "ready"`, working tree is dirty, `main` has unmerged feature work, or Stage has not verified the exact `HEAD` commit (`Autotest == PASS` or `Manual UAT == PASS` or operator-recorded `ignored_feature` decision).
- **Production Rollout Sequence**: Auto-create rollback tag `release-backup-YYYYMMDD-HHMM` -> `php -l` / `node --check` -> `git fetch --all && git pull --ff-only` -> enforce `bitrix:bitrix` ownership & multisite `/local/` symlinks -> reset OPcache + managed/template/Auto-Composite cache.

---

## 3. Manual UAT Scenario Format
Every completed task response MUST include a concise, testable UAT block:
1. **Preconditions** (which URL/site/user role to use, whether `Ctrl+F5` or cache clear is needed).
2. **Happy Path Steps** (3–6 concrete click/input checks with exact expected visual/DB/HTTP results).
3. **Edge / Regression Check** (mobile view, guest vs authorized user, secondary multisite domain if applicable, zero JS console errors).
