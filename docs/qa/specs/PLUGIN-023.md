# QA-паспорт задачи `PLUGIN-023` — Security-скан экосистемы и UI-рендер Command Center

- **Статус жизненного цикла**: `planned`
- **Рекомендуемая ветка Git**: `sprint/09-release-deploy-qa-ui`
- **Связанные ADR**: `ADR-03`

## 1. Затронутые файлы
- `antigravity-bitrix-core/scripts/bitrix-dashboard-data.mjs`
- `antigravity-bitrix-core/scripts/bitrix-dashboard-render.mjs`
- `antigravity-bitrix-ide-panel/extension.js`
- `scripts/skill-security-scan.mjs`

## 2. Обязательные бизнес-инварианты
- Сохранение контракта и отсутствие регрессий смежного функционала.

## 3. Автотест
- Тип: `cli`
- Команда:
```bash
node scripts/skill-security-scan.mjs .
```

## 4. Сценарий ручного UAT
1. Открыть целевой маршрут после Stage деплоя
2. Проверить основной сценарий без ошибок консоли/HTTP 5xx
