---
id: "bitrix-cron-agents-dual-mode-and-backup-lock"
title: "Двухрежимный CLI-раннер агентов при BX_CRONTAB_SUPPORT и защита от пустого auto_lock"
summary: "Обеспечивает одновременное выполнение периодических (IS_PERIOD=Y) и интервальных (IS_PERIOD=N) агентов 1С-Битрикс на cron без правок ядра /bitrix/ и диагностирует зависание очереди из-за 0-байтного bitrix/backup/auto_lock."
category: "d7-backend"
targetPlugin: "antigravity-bitrix-core"
createdAt: "2026-12-02"
excluded: false
implemented: true
implementedVersion: "v3.2.0"
---

# Двухрежимный CLI-раннер агентов при BX_CRONTAB_SUPPORT и защита от пустого auto_lock

## 1. Контекст и проблема (Diagnostico)

На проектах 1С-Битрикс / Битрикс24 в конфигурации BitrixVM стандартно включён перенос агентов на системный cron: в базе задана опция `main/check_agents = N`, а в `bitrix/php_interface/dbconn.php` объявлена константа `define("BX_CRONTAB_SUPPORT", true);`. При эксплуатации в такой схеме возникают два скрытых отказа:

1. **Молчаливая остановка всей очереди `b_agent`**:
   - В ряде сборок `/bitrix/modules/main/tools/cron_events.php` при `check_agents = N` и отсутствии `/bitrix/php_interface/cron_events.php` не вызывает `CAgent::CheckAgents()`.
   - Дополнительно, если автоматическое резервное копирование завершилось аварийно и в `/var/www/html/bitrix/backup/` остался пустой 0-байтный файл `auto_lock`, скрипт `backup.php` внутри `cron_events.php` падает с ошибкой `Error [1]: Can't read file: .../bitrix/backup/auto_lock`, а вывод в `/etc/crontab` скрыт через `> /dev/null 2>&1`. В итоге перестают выполняться критичные агенты (генерация `sitemap.xml`, обновление курсов валют, синхронизация CRM).
2. **Разделение очереди на «Точно» (`IS_PERIOD = 'Y'`) и «Интервал» (`IS_PERIOD = 'N'`)**:
   - Когда в `dbconn.php` определена константа `BX_CRONTAB_SUPPORT = true`, ядро `CAgent::CheckAgents()` работает в двух взаимоисключающих режимах в зависимости от константы `BX_CRONTAB`:
     - если `BX_CRONTAB` **не определена** — выполняются только периодические агенты («Точно», `IS_PERIOD = 'Y'`, например, ежедневный парсер курсов валют);
     - если `define('BX_CRONTAB', true)` **определена** — выполняются только непериодические агенты («Интервал», `IS_PERIOD = 'N'`, например, пересборка `sitemap.xml` и системные задания).
   - Если запускать cron только с `BX_CRONTAB = true` или только без него, половина агентов в `b_agent` навсегда остаётся с датой `NEXT_EXEC` в прошлом.

---

## 2. Изолированное решение в `/local/` (D7 / Local Isolation)

Не модифицируя ядро `/bitrix/`, создаём единый CLI-раннер `local/php_interface/cron_agents.php`, принимающий режим работы первым аргументом `$argv[1]` (`periodic` | `nonperiodic`), с раздельными `flock`-блокировками от наложения процессов:

```php
<?php

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('CLI only');
}

$mode = ($argv[1] ?? 'periodic') === 'nonperiodic' ? 'nonperiodic' : 'periodic';

$lockPath = sys_get_temp_dir() . '/project_bitrix_cron_agents_' . ($mode === 'nonperiodic' ? 'np' : 'p') . '.lock';
$lockFp = @fopen($lockPath, 'c');
if ($lockFp === false || !flock($lockFp, LOCK_EX | LOCK_NB)) {
    exit(0);
}

$_SERVER['DOCUMENT_ROOT'] = '/var/www/html';
$DOCUMENT_ROOT = $_SERVER['DOCUMENT_ROOT'];

define('NO_KEEP_STATISTIC', true);
define('NOT_CHECK_PERMISSIONS', true);
if ($mode === 'nonperiodic') {
    define('BX_CRONTAB', true);
}
define('BX_WITH_ON_AFTER_EPILOG', true);
define('BX_NO_ACCELERATOR_RESET', true);

@set_time_limit(0);
@ignore_user_abort(true);

require $_SERVER['DOCUMENT_ROOT'] . '/bitrix/modules/main/include/prolog_before.php';

\CAgent::CheckAgents();
if ($mode === 'periodic') {
    \CEvent::CheckEvents();
}
\CMain::FinalActions();

flock($lockFp, LOCK_UN);
fclose($lockFp);
```

Настройка `/etc/cron.d/bx_agents` (последовательный вызов обоих режимов раз в минуту от пользователя веб-сервера):

```cron
SHELL=/bin/bash
PATH=/sbin:/bin:/usr/sbin:/usr/bin
* * * * * www-data /usr/bin/php -f /var/www/html/local/php_interface/cron_agents.php periodic >/dev/null 2>&1; /usr/bin/php -f /var/www/html/local/php_interface/cron_agents.php nonperiodic >/dev/null 2>&1
```

### Быстрая диагностика на сервере
1. Проверить наличие 0-байтного `bitrix/backup/auto_lock` и прав на `bitrix/backup/` (при наличии пустого `auto_lock` удалить его).
2. Прогнать вручную `php -d display_errors=1 -f .../cron_events.php`.
3. Проверить в таблице `b_agent` количество просроченных агентов (`ACTIVE='Y' AND NEXT_EXEC <= NOW()`), отдельно для `IS_PERIOD='Y'` и `IS_PERIOD='N'`.
4. В мультисайтовых инсталляциях с выделенным ядром (где cron запускается от корневого сайта `s1`, а витринный код лежит в `s3`) убедиться, что `/local/` корневого сайта является единым симлинком на общий `/local/` витрин.

---

## 3. Инструкция внедрения для Antigravity (Maintainer Spec & Implementation Prompt)

### Целевые файлы в монорепозитории `antigravity-bitrix-ecosystem`
1. `antigravity-bitrix-core/skills/bitrix-deploy-and-uat/SKILL.md` — добавить чеклист проверки `cron_agents.php` (два режима при `BX_CRONTAB_SUPPORT=true`) и диагностики `bitrix/backup/auto_lock`.
2. `antigravity-bitrix-qa/skills/bitrix-production-audit/SKILL.md` — добавить аудит зависших агентов `b_agent` (`IS_PERIOD='Y'` vs `IS_PERIOD='N'`) и проверку 0-байтного `auto_lock` в блок «BitrixVM & Cron Hygiene».
3. `antigravity-bitrix-qa/scripts/bitrix-qa-preflight.mjs` — добавить детерминированную проверку: если в проекте присутствует `local/php_interface/cron_agents.php`, проверять наличие `PHP_SAPI !== 'cli'`, `flock` и обработки режимов `periodic` / `nonperiodic` (без `BX_CRONTAB` для `periodic`).

### Критерии приёмки (DoD)
- [ ] Документировано правило разделения `IS_PERIOD='Y'` / `IS_PERIOD='N'` при `BX_CRONTAB_SUPPORT=true` в `bitrix-deploy-and-uat` и `bitrix-production-audit`.
- [ ] В `bitrix-qa-preflight.mjs` добавлена безопасная проверка `cron_agents.php` (при наличии файла в проекте).
- [ ] Выполнены `node --check` и переустановка плагинов (`install-ecosystem.ps1`).

### Готовый промпт для внедрения в проекте плагинов

```text
Внедри в antigravity-bitrix-ecosystem паттерн двухрежимного запуска агентов 1С-Битрикс (BX_CRONTAB_SUPPORT + защита от 0-байтного bitrix/backup/auto_lock):
1. В `antigravity-bitrix-core/skills/bitrix-deploy-and-uat/SKILL.md` добавь подраздел «Cron Agents & Multi-Mode Runner»: опиши правило разделения `IS_PERIOD='Y'` (без BX_CRONTAB) и `IS_PERIOD='N'` (с BX_CRONTAB=true) при `BX_CRONTAB_SUPPORT=true`, шаблон `local/php_interface/cron_agents.php` и проверку `bitrix/backup/auto_lock`.
2. В `antigravity-bitrix-qa/skills/bitrix-production-audit/SKILL.md` добавь пункт аудита зависших агентов `b_agent` и пустого `auto_lock`.
3. В `antigravity-bitrix-qa/scripts/bitrix-qa-preflight.mjs` добавь проверку `local/php_interface/cron_agents.php` (если файл существует: проверка CLI-гарда, `flock` и двух режимов, чтобы не потерять один из типов агентов).
4. Проверь изменения через `node --check` и обнови CHANGELOG.md.
```
