# Текущий статус и «Красные линии» — 1C-Bitrix Antigravity Ecosystem

## 1. Активный фокус (Active Focus)
- **Конечная цель (North Star)**: создать эталонную, самоконтролирующуюся экосистему 1С-Битрикс D7 для Antigravity IDE, где каждый проект ведётся по измеримым спринтам с понятными дедлайнами, жёсткой проверкой смысла действий на всех уровнях агентов (`Cock-up Prevention`), сквозным контролем чеклистов приёмки и автоматическим накоплением обезличенного боевого опыта.
- **Текущий этап**: **ВСЕ 9 СПРИНТОВ ЗАВЕРШЕНЫ (`27/27` задач бэклога, `100%` DoD, 5 плагинов + IDE-панель, локально собран и установлен релиз `v3.2.0`)**.
- **Следующий шаг**: Подтверждение оператора на `git push origin main` и публикацию GitHub Release `v3.2.0`.
- **Бэклог**: [`BACKLOG_ECOSYSTEM.md`](../../BACKLOG_ECOSYSTEM.md)

---

## 2. Недавние изменения (Recent Changes)

| Дата | Релиз / Задача | Выполненная работа | Est / Actual | Статус |
|---|---|---|---|---|
| **03.12.2026** | `v3.2.0` (`Спринт 9 + PR #1`) | `PLUGIN-027` (`cron_agents.php` dual-mode + `0-byte auto_lock`), `PLUGIN-028` (Nginx `CSP frame-ancestors` / Вебвизор), `PLUGIN-022` (Pragmatic GitHub Flow + 7 статусов), `PLUGIN-026` (`bitrix-impact-analyzer.mjs`, тройной `bitrix-doc-drift.mjs`, двусторонний PR-центр + `skill-pr-check.yml`), `PLUGIN-025` (`bitrix-test-runner.mjs`, `docs/qa/registry.json`, 3-кнопочный триаж), `PLUGIN-024` (`bitrix-deploy-engine.mjs`, `Stage -> Prod`, Hard Stage Gate, `release-backup-*`), `PLUGIN-023` (комфортный UI `13.5–14px`, вкладка «Релиз, Деплой и Тесты»), CI `@v5` + Node `[20, 22, 24]` | `16.0 ч / 2.6 ч` | ✅ Локально завершено |
| **27.11.2026** | `v3.1.0` (`Спринт 8`) | `PLUGIN-018` (Fail-Closed Evidence Gate в `bitrix-cms-checklist.mjs`/Dashboard/IDE + фикс `b_catalog_currency` + Read-Only SQL), `PLUGIN-019` (`bitrix-doc-drift.mjs` + Радар + правило Repowise MCP), `PLUGIN-020` (граф `/local/` `bitrix-local-graph.mjs`: `--impact` + `--dead-code`), `PLUGIN-021` (90-дн. Git Hotspots & Co-Changes в Дашборде + `--compact` в `qa`/`design`/`seo` CLI) | `9.5 ч / 1.3 ч` | ✅ Опубликовано |
| **24.11.2026** | `v3.0.0` (`Спринт 7`) | `PLUGIN-015` (`marketing v2.0.0`: 39-pt LP audit, Paid/A-B analytics, AI Visibility) + `PLUGIN-016` (автодетект стека `--profile auto`, SHA-256 `plugins-lock.json`, `scripts/skill-security-scan.mjs` в CI) — опубликовано на GitHub! | `6.0 ч / 0.7 ч` | ✅ Опубликовано |
| **24.11.2026** | `v2.7.0` (`Спринт 6`) | `PLUGIN-013` (Beads + Ralph-Loop + Git Worktree UI + Structured Contracts во всех 5 ревью-агентах) + `PLUGIN-014` (`manifest.json`, `bitrix-memory-search.mjs`, `hooks/hooks.json` + `bitrix-hook-runner.mjs`) | `8.0 ч / 0.7 ч` | ✅ Завершено |
| **24.11.2026** | `v2.6.0` (`Спринт 5`) | `PLUGIN-011` (`seo-geo v3.0.0`: `agentic`/WebMCP, `local`, `content-gaps`, `ssrf-guard.mjs`) + `PLUGIN-012` (**новый 5-й плагин `antigravity-bitrix-design` v1.0.0** + `bitrix-design-gate.mjs` + сквозная интеграция в установщик, Дашборд, IDE-панель и CI) | `10.5 ч / 0.9 ч` | ✅ Завершено |
| **24.11.2026** | `v2.5.0` (`PLUGIN-001`) | Live Anonymized Skill Collector (`bitrix-skill-collector.mjs`), Fail-Closed PII & Secret Sanitizer (10 классов + негативные тесты), 6-я вкладка Дашборда «Навыки и PR» + модальный PR-гейт в `extension.js` | `5.0 ч / 0.4 ч` | ✅ Завершено |
| **24.11.2026** | `v2.4.0` (`PLUGIN-005`) | 10-блочный Профильный Мастер-Чеклист модулей 1С-Битрикс (`bitrix-cms-checklist.mjs`), интеграция в bootstrap/`project-init`, интерактивный UI на вкладке «Знания и CMS» + сохранение в `docs/memory/cms-checklist.json` | `5.0 ч / 0.4 ч` | ✅ Завершено |
| **24.11.2026** | `PLUGIN-017` (Спринт 3) | Создан `scripts/prepare-release.mjs` (`--dry-run` / `--json`), добавлен блок «История версий (Changelog)» в Дашборд и таблица фич по версиям в `README.md` | `1.5 ч / 0.2 ч` | ✅ Завершено |
| **24.11.2026** | `UX Sprints` | Полная дорожная карта спринтов (`allSprints`): счётчик спринтов (`Всего/Завершено/Осталось`), сроки `старт → дедлайн`, списки задач внутри каждого спринта в Дашборде и левой панели IDE (`Все спринты и сроки`) | `1.0 ч / 0.2 ч` | ✅ Завершено |
| **24.11.2026** | `UX + Memory` | Визуальный редактор `.agents/permissions.json` и `velocity.json` в Дашборде, прогресс-шкалы и блок спринта в левой панели IDE, русификация UI, каноническая память для самой экосистемы | `2.5 ч / 0.4 ч` | ✅ Завершено |
| **24.11.2026** | `v2.3.0` (`Спринт 2`) | `PLUGIN-010` (`.agents/permissions.json`), `PLUGIN-006` (ритм оператора + дедлайны спринтов), `PLUGIN-003` (автодеактивация), `PLUGIN-004` (6-шаговый Setup Pipeline) | `9.5 ч / 0.7 ч` | ✅ Опубликовано |
| **24.11.2026** | `v2.2.0` (`Спринт 1`) | `PLUGIN-007` (многоуровневый Cock-up Prevention Gate), `PLUGIN-008` (North Star, чеклисты, `Est/Actual`), `PLUGIN-009` (2-шкальная матрица `Q1–Q4 × S/M/L`) | `6.5 ч / 0.7 ч` | ✅ Опубликовано |
| **20.11.2026** | `v2.1.0` | Первая публичная публикация на GitHub (`cash235/antigravity-bitrix-ecosystem`), детерминированный рендерер дашборда, расширение левой панели IDE, `install-ecosystem` + `bitrix-bootstrap`, CI | `—` | ✅ Опубликовано |

---

## 3. «Красные линии» (Red Lines — категорически запрещено)
1. Никогда не допускать утечек PII, клиентских доменов, ID счётчиков, локальных абсолютных путей или секретов в отслеживаемые Git-файлы.
2. Никогда не добавлять внешние npm-зависимости в CLI-скрипты или `antigravity-bitrix-ide-panel`.
3. Никогда не нарушать схему `plugin.json` Antigravity (только разрешённые поля, не более 3 `suggestedPrompts`, 0 коллизий скиллов).
4. Никогда не коммитить внутренние служебные файлы `HANDOFF_*.md`.
