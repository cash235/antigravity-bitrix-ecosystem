# 1C-Bitrix Antigravity Ecosystem (5 Plugins + IDE Command Center)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: 1C-Bitrix D7](https://img.shields.io/badge/1C--Bitrix-D7-0F766E.svg)](https://dev.1c-bitrix.ru/)
[![Node.js: 18+](https://img.shields.io/badge/Node.js-18%2B-339933.svg)](https://nodejs.org/)
[![Dependencies: Zero npm](https://img.shields.io/badge/Dependencies-Zero%20npm-2563EB.svg)](#)

Универсальная модульная экосистема из **5 независимых плагинов для Google Antigravity** и **расширения левой панели (Activity Bar) для Antigravity IDE**, созданная для профессиональной разработки, дизайна/анимаций, SEO/GEO-оптимизации, маркетинга (CRO) и QA любых проектов на **1С-Битрикс D7** — от корпоративного сайта до высоконагруженного мультисайтового интернет-магазина с CRM и 1С.

> **Ключевые принципы**: **Zero npm dependencies** (только встроенные модули Node.js 18+), **Zero PII** (никаких клиентских данных), **Zero skill collisions**, строгая изоляция кастомного кода в `/local/` и **Fail-Closed** верификация.

---

## Состав экосистемы

| Модуль | Версия | Скиллы | Субагенты | CLI-скрипты | Назначение |
|---|---:|---:|---:|---:|---|
| [`antigravity-bitrix-core`](antigravity-bitrix-core/) | `3.2.0` | **8** | **2** | **12** | **Ядро и Центральный Оркестратор**: **Cock-up Prevention Gate**, 2-шкальная матрица (`Q1–Q4 × S/M/L`), **Pragmatic GitHub Flow + Git Deploy Engine (`Stage -> Prod`, Hard Stage Gate)**, **Радар смежного функционала (`bitrix-impact-analyzer.mjs`)**, Граф `/local/` (`bitrix-local-graph.mjs`), Память v2.0 (тройной `bitrix-doc-drift.mjs`), 10-блочный Мастер-Чеклист CMS с **Evidence Gate**, **Двусторонний PR-центр (`docs/community-learned-skills/`)** и 7-вкладочный **Command Center Dashboard** (`13.5–14px`). |
| [`antigravity-bitrix-seo-geo`](antigravity-bitrix-seo-geo/) | `3.2.0` | **12** | **2** | **6** | **SEO, GEO, Agentic WebMCP, Local Maps & Content Gaps**: техаудит D7 (`--compact`), проверка **BitrixVM CSP `frame-ancestors` / Вебвизор** (`fetch-seo.mjs`), GEO (`/llms.txt` + `/llms-full.txt`), Agentic Browsing / WebMCP (`bitrix-seo-agentic`), Local SEO филиалов/карт (`bitrix-seo-local`), SXO & Content Gaps (`bitrix-seo-content-gaps`), Schema.org, E-commerce, мультисайт, аналитика и **SSRF-защищённые** live-скрипты (`ssrf-guard.mjs`). |
| [`antigravity-bitrix-qa`](antigravity-bitrix-qa/) | `1.2.0` | **4** | **1** | **2** | **QA и Production Readiness**: **Вечный каталог автотестов и 3-кнопочный триаж ошибок (`bitrix-test-runner.mjs`)**, Browser Visual QA (`375/768/1440px`), Click-Path аудит, Pre-Launch аудит (`cron_agents.php` dual-mode + `0-byte auto_lock`) и preflight-сканер безопасности `bitrix-qa-preflight.mjs` (`--compact`). |
| [`antigravity-bitrix-marketing`](antigravity-bitrix-marketing/) | `2.0.0` | **6** | **1** | **0** | **Маркетинг, CRO, A/B & AI Visibility**: 39-точечный аудит посадочных (`bitrix-landing-audit`), диагностика CPA/ROAS и A/B-тестов (`bitrix-paid-ab-analytics`), Product Lens (ICE), копирайтинг, retention-кампании с CRM, AI Brand Visibility и UX-рубрика. |
| [`antigravity-bitrix-design`](antigravity-bitrix-design/) | `1.1.0` | **3** | **1** | **1** | **Дизайн-инжиниринг, Anti-AI-Slop и Motion Craft**: детерминированный подбор арт-дирекшна (`--deal`), GPU-безопасные анимации (`bitrix-motion-craft`) и Fail-Closed **Visual Finish Gate** (`1440px`/`390px`, `bitrix-design-gate.mjs --compact`) для `/local/templates/*/` и `/manager/`. |
| [`antigravity-bitrix-ide-panel`](antigravity-bitrix-ide-panel/) | `1.2.0` | — | — | IDE Ext | **Кнопка в левой панели (Activity Bar) Antigravity IDE / VS Code**: читаемый UI `13.5–14px` без визуального шума, 7-вкладочный Webview Command Center, вкладка **«Релиз, Деплой и Тесты»** (`Stage -> Prod`, откат, каталог QA и триаж), редактор границ/ритма/CMS-чеклиста и двусторонний PR-центр. |

**Итого**: **33 уникальных скилла**, **7 профильных субагентов** (все 7 с Cock-up Prevention Gate и Structured Verdict Contracts), **23 zero-dependency CLI-скрипта** *(21 в плагинах + `prepare-release.mjs` + `skill-security-scan.mjs`)*, **Antigravity Hooks**, **7 шаблонов проектной памяти** и **нативное расширение левой панели IDE**.

---

## Быстрая установка (1 команда)

> Плагины устанавливаются **глобально один раз** в `~/.gemini/config/plugins/` — **копировать их внутрь каждого проекта не нужно**.

### Windows (PowerShell)
```powershell
git clone https://github.com/cash235/antigravity-bitrix-ecosystem.git
cd antigravity-bitrix-ecosystem
powershell -ExecutionPolicy Bypass -File .\install-ecosystem.ps1
```

### Linux / macOS
```bash
git clone https://github.com/cash235/antigravity-bitrix-ecosystem.git
cd antigravity-bitrix-ecosystem
bash ./install-ecosystem.sh
```

Можно ставить выборочно (для экономии Context Budget), например только ядро и SEO:
```powershell
powershell -ExecutionPolicy Bypass -File .\install-ecosystem.ps1 -Plugins core,seo-geo
```

После установки перезагрузите окно Antigravity IDE (`Ctrl+Shift+P` → **`Developer: Reload Window`**) — в левом Activity Bar появится иконка **B (`1C-Bitrix Command Center`)**.

---

## Подключение к новому или существующему проекту 1С-Битрикс

### Способ 1 — Из левой панели Antigravity IDE (2 клика)
1. Откройте папку вашего Bitrix-проекта в Antigravity IDE.
2. Нажмите иконку **B (`1C-Bitrix Command Center`)** в левой панели → **«🛠️ Инициализировать проект»**.
3. Выберите профиль: `store` / `full` (все 4 плагина), `corporate` (`core + seo-geo + qa`) или `minimal` (только `core`).
4. Скрипт создаст `.agents/plugins.json`, безопасный `.gitignore` под 1С-Битрикс, `AGENTS.md`, `docs/memory/*`, `docs/backlog.md` *(существующие файлы памяти не перезаписываются)* и скопирует готовый промпт для интерактивного интервью `bitrix-project-init`.

### Способ 2 — Через CLI
```powershell
# Windows PowerShell
powershell -ExecutionPolicy Bypass -File .\init-bitrix-project.ps1 -TargetDir "D:\Projects\my-bitrix-site" -Profile store -Name "My Bitrix Site" -UpdateConfig
```
```bash
# Linux / macOS
bash ./init-bitrix-project.sh /path/to/my-bitrix-site --profile store --name "My Bitrix Site" --update-config
```

Подробный пошаговый сценарий локального запуска и проверки см. в [QUICKSTART_LIVE_TEST.md](QUICKSTART_LIVE_TEST.md).

---

## История версий и реализованные возможности

Полный список изменений хранится в [CHANGELOG.md](CHANGELOG.md), все релизы с тегами публикуются на странице [GitHub Releases](https://github.com/cash235/antigravity-bitrix-ecosystem/releases).

| Версия | Дата | Ключевые реализованные возможности |
|---|---|---|
| **`v3.2.0`** | 2026-12-03 | **Спринт 9 + PR #1**: **Мастер Git-деплоя `Stage -> Prod`** (`bitrix-deploy-engine.mjs`, жёсткий Stage Gate, `release-backup-*`, 7 статусов задач), **Вечный каталог автотестов и 3-кнопочный триаж** (`bitrix-test-runner.mjs`), **Радар смежного функционала** (`bitrix-impact-analyzer.mjs`), **Двусторонний PR-центр** (`docs/community-learned-skills/` + `skill-pr-check.yml`), **Двухрежимный `cron_agents.php` + 0-байтный `auto_lock`**, **Webvisor `CSP frame-ancestors`** на BitrixVM, **комфортная типографика UI `13.5–14px`** без декоративных эмодзи и **CI на Node 20/22/24**. |
| **`v3.1.0`** | 2026-11-27 | **Fail-Closed Evidence Gate** для 10-блочного чеклиста CMS (`auto_verified` vs `operator_verified` с обязательным доказательством) + фикс `b_catalog_currency` и SQL-сниппет, **Bitrix Doc Drift Checker** (`bitrix-doc-drift.mjs`), **Граф `/local/` + Blast-Radius + Dead Code** (`bitrix-local-graph.mjs`), **90-дневные Git Hotspots & Hidden Co-Changes** в Дашборде и сжатый режим `--compact` в CLI-сканерах (`qa`, `design`, `seo`). |
| **`v3.0.0`** | 2026-11-24 | **`antigravity-bitrix-marketing` v2.0.0** (`bitrix-landing-audit` 39-pt, `bitrix-paid-ab-analytics`, AI Brand Visibility), **автодетект стека 1С-Битрикс** (`--profile auto` + `--dry-run`), **SHA-256 `.agents/plugins-lock.json`** с проверкой в Дашборде и **CI Prompt-Injection Scanner** (`scripts/skill-security-scan.mjs`). |
| **`v2.7.0`** | 2026-11-24 | Конвейер **Beads + Ralph-Loop + Git Worktree Isolation + Typed Contracts** во всех 5 ревью-субагентах, **Память v2.0** (`docs/memory/manifest.json`, поисковик и утренний бриф `bitrix-memory-search.mjs`, нативные `hooks/hooks.json` + `bitrix-hook-runner.mjs`). |
| **`v2.6.0`** | 2026-11-24 | **`antigravity-bitrix-seo-geo` v3.0.0** (`bitrix-seo-agentic`/WebMCP, `bitrix-seo-local`, `bitrix-seo-content-gaps`, **SSRF & Egress Guard** в live-скриптах) + **новый 5-й плагин `antigravity-bitrix-design` v1.0.0** (`bitrix-design-taste`, `bitrix-motion-craft`, `bitrix-visual-gate`, `bitrix-design-director`, CLI `bitrix-design-gate.mjs`). |
| **`v2.5.0`** | 2026-11-24 | **Live Anonymized Skill Collector & 1-Click GitHub PR Center** (`bitrix-skill-collector.mjs`): сбор паттернов в `.agents/learned-skills/`, Fail-Closed **PII & Secret Sanitizer** (10 классов утечек + prompt-injection), 6-я вкладка Дашборда **«Навыки и PR»** с автообезличиванием и подтверждаемой отправкой PR. |
| **`v2.4.0`** | 2026-11-24 | **10-блочный Профильный Мастер-Чеклист готовности модулей 1С-Битрикс** (`bitrix-cms-checklist.mjs` + интерактивный UI с сохранением в `docs/memory/cms-checklist.json`), полная дорожная карта спринтов со сроками и задачами, визуальный редактор `.agents/permissions.json` и `velocity.json`, скрипт подготовки релизов (`scripts/prepare-release.mjs`) и просмотр `CHANGELOG.md` в Дашборде. |
| **`v2.3.0`** | 2026-11-24 | Политика границ `.agents/permissions.json` (6 осей, 3 пресета), трекер ритма (`ч/день × дн/нед`) и расчёт дедлайнов спринтов, автодеактивация выполненных кнопок, 6-шаговый Setup Pipeline. |
| **`v2.2.0`** | 2026-11-24 | Многоуровневый **Cock-up Prevention Gate** («Не херню ли я делаю?») во всех правилах, оркестраторе и 6 субагентах, стандарт задачи (`North Star` + Ценность + Чеклист приёмки = DoD + Scope Triage + `Est/Actual`), 2-шкальная матрица приоритетов (`Q1–Q4 × S/M/L`). |
| **`v2.1.0`** | 2026-11-20 | Детерминированный 5-вкладочный Command Center Dashboard (`artifact` + `webview`), нативное расширение левой панели Antigravity IDE (`antigravity-bitrix-ide-panel`), автоматический `QA Preflight`, 1-командный установщик `install-ecosystem` и бутстраппер `bitrix-bootstrap.mjs`. |

Подготовить release notes перед публикацией новой версии:
```powershell
node scripts/prepare-release.mjs --dry-run
```

---

## Обновление экосистемы

```powershell
git pull
powershell -ExecutionPolicy Bypass -File .\install-ecosystem.ps1
```
Все проекты, подключённые через `.agents/plugins.json`, автоматически получат обновлённые версии плагинов.

---

## Как предложить улучшения или сообщить об ошибке (Contributing)

Мы рады обратной связи, тестированию на реальных проектах 1С-Битрикс и Pull Request'ам!
- **Нашли баг или хотите новую фичу?** Откройте [Issue](https://github.com/cash235/antigravity-bitrix-ecosystem/issues).
- **Хотите предложить правку кода/скилла?** Сделайте Fork, внесите изменения в отдельной ветке и откройте Pull Request — подробные правила в [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Атрибуция и Лицензия

- Распространяется по лицензии **MIT** — см. [LICENSE](LICENSE).
- Архитектура SEO/GEO-модуля (`antigravity-bitrix-seo-geo`) вдохновлена и существенно переработана под 1С-Битрикс D7 на базе [AgriciDaniel/claude-seo](https://github.com/AgriciDaniel/claude-seo) (MIT).
