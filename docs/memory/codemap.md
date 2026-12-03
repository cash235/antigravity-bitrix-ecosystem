# Архитектурная карта экосистемы (`codemap.md`)

## 1. Модули репозитория

| Директория | Тип | Версия | Состав |
|---|---|---|---|
| `antigravity-bitrix-core/` | Antigravity Plugin (Hub) | `3.2.0` | 8 скиллов, 2 субагента, 12 CLI-скриптов (`.mjs`), `hooks/hooks.json`, 7 шаблонов памяти, `rules/AGENTS.md` |
| `antigravity-bitrix-seo-geo/` | Antigravity Plugin | `3.2.0` | 12 скиллов, 2 субагента, 6 CLI-скриптов (`.mjs`, вкл. `ssrf-guard.mjs`, `fetch-seo.mjs` с Webvisor CSP check и `--compact`), `rules/AGENTS.md` |
| `antigravity-bitrix-qa/` | Antigravity Plugin | `1.2.0` | 4 скилла, 1 субагент, 2 CLI-скрипта (`bitrix-qa-preflight.mjs --compact`, `bitrix-test-runner.mjs`), `rules/AGENTS.md` |
| `antigravity-bitrix-marketing/` | Antigravity Plugin | `2.0.0` | 6 скиллов, 1 субагент, `rules/AGENTS.md` |
| `antigravity-bitrix-design/` | Antigravity Plugin | `1.1.0` | 3 скилла (`taste`, `motion`, `visual-gate`), 1 субагент (`bitrix-design-director`), 1 CLI-скрипт (`bitrix-design-gate.mjs --compact`), `rules/AGENTS.md` |
| `antigravity-bitrix-ide-panel/` | VS Code / Antigravity IDE Extension | `1.2.0` | Иконка в левом Activity Bar, читаемый UI (`13.5–14px`), 7-вкладочный Webview-дашборд (вкл. «Релиз, Деплой и Тесты»), сохранение `.agents/permissions.json`, `velocity.json`, `cms-checklist.json`, `docs/qa/registry.json`, конфига деплоя и PR-центр |

## 2. Ключевые CLI-инструменты (Zero npm, Node.js 18+)
- `antigravity-bitrix-core/scripts/bitrix-project-scan.mjs` — структурный скан `/local/`, классов, шаблонов, AJAX и `urlrewrite.php`.
- `antigravity-bitrix-core/scripts/bitrix-dashboard-data.mjs` — сборщик снапшота (`schemaVersion: 2.4`): структура, память, бэклог, `bitrix-qa-preflight.mjs`, `releaseCenter`, `impactRadar`, `communitySkills`, ритм/дедлайны, `.agents/permissions.json`, `setupPipeline`.
- `antigravity-bitrix-core/scripts/bitrix-dashboard-render.mjs` — детерминированный HTML/JS-рендерер Command Center (`--mode artifact` для Side Pane и `--mode webview` для IDE, комфортная типографика `13.5–14px`, 7 вкладок вкл. «Релиз, Деплой и Тесты»).
- `antigravity-bitrix-core/scripts/bitrix-deploy-engine.mjs` — движок двухконтурного Git-деплоя `Stage -> Prod` (без секретов, профиль контуров в `.agents/`), 7 статусов задач, жёсткий `evaluateStageGate()`, автотеги `release-backup-*`, откат и маркеры сброса кэша/OPcache.
- `antigravity-bitrix-core/scripts/bitrix-impact-analyzer.mjs` — радар смежного функционала поверх графа `/local/`, 90-дн. Co-Changes, ADR и QA-паспортов.
- `antigravity-bitrix-core/scripts/bitrix-skill-collector.mjs` — сборщик накопленных навыков (`.agents/learned-skills/`), Fail-Closed PII & Secret Sanitizer (10 классов + prompt-injection), `Maintainer Spec` и приём `docs/community-learned-skills/`.
- `antigravity-bitrix-core/scripts/bitrix-cms-checklist.mjs` — генератор и локальный автосканер 10-блочного Мастер-Чеклиста готовности модулей 1С-Битрикс под 5 архетипов (`docs/memory/cms-checklist.json`).
- `antigravity-bitrix-core/scripts/bitrix-bootstrap.mjs` — 1-командная инициализация проектов (`.agents/plugins.json`, `.agents/permissions.json`, `.gitignore`, `AGENTS.md`, `docs/memory/*`, `docs/backlog.md`, детектор локальных оверрайдов).
- `antigravity-bitrix-core/scripts/bitrix-memory-search.mjs` — полнотекстовый поиск по `docs/memory/`, `docs/daily/`, ADR и «утренний бриф старта сессии» (`--brief`).
- `antigravity-bitrix-core/scripts/bitrix-doc-drift.mjs` — Fail-Closed тройная проверка актуальности (`Код <-> Память/ADR <-> Паспорт теста` в `docs/qa/registry.json`) (`--json`, `--compact`, `--strict`).
- `antigravity-bitrix-core/scripts/bitrix-local-graph.mjs` — clean-room граф зависимостей `/local/` и `urlrewrite.php` (`use`, `IncludeComponent`, `addEventHandler`, `/local/ajax/*`): `--impact <file>` (Blast Radius) и `--dead-code`.
- `antigravity-bitrix-core/scripts/bitrix-hook-runner.mjs` + `hooks/hooks.json` — lifecycle-хуки Antigravity (`core-isolation` защита `/bitrix/`, `post-edit-lint`, `pre-compact` снапшот).
- `antigravity-bitrix-qa/scripts/bitrix-test-runner.mjs` — вечный каталог автотестов (`docs/qa/registry.json`, `docs/qa/specs/`), журнал `.agents/qa-runs.jsonl`, пакетный/одиночный запуск, ручной UAT и 3-кнопочный триаж ошибок (`fix_prompt`, `ignore_feature`, `to_backlog`).
- `scripts/skill-security-scan.mjs` — CI-сканер Prompt-Injection, Supply-Chain и Trojan Source для всех `SKILL.md`, `agents/*.md` и `rules/*.md`.
- `scripts/prepare-release.mjs` — подготовка release notes из `CHANGELOG.md`, `BACKLOG_ECOSYSTEM.md`, манифестов `plugin.json` и `git log` + проверка версий (`--dry-run` / `--json`).
- Корневые оркестрационные скрипты: `install-ecosystem.ps1`/`.sh`, `init-bitrix-project.ps1`/`.sh`.

## 3. Автоматизация и публикация
- GitHub репозиторий: `https://github.com/cash235/antigravity-bitrix-ecosystem` (Public, Branch Protection на `main` + `.github/CODEOWNERS`).
- CI: `.github/workflows/ci.yml` (`@v5`, Node `20 / 22 / 24`: `node --check`, валидация `plugin.json`, `docs/community-learned-skills/`, коллизий скиллов/агентов, PEM/HANDOFF-guard, smoke-тесты bootstrap + renderer) и `.github/workflows/skill-pr-check.yml`.
