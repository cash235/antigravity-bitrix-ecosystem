# QA-паспорт задачи `PLUGIN-022` — Git-ветвление, 7 статусов и тройной чек Doc Drift

- **Статус жизненного цикла**: `planned`
- **Рекомендуемая ветка Git**: `sprint/09-release-deploy-qa-ui`
- **Связанные ADR**: `ADR-04`

## 1. Затронутые файлы
- `antigravity-bitrix-core/scripts/bitrix-doc-drift.mjs`
- `docs/memory/decisions.md`

## 2. Обязательные бизнес-инварианты
- Сохранение контракта и отсутствие регрессий смежного функционала.

## 3. Автотест
- Тип: `cli`
- Команда:
```bash
node antigravity-bitrix-core/scripts/bitrix-doc-drift.mjs . --compact --strict
```

## 4. Сценарий ручного UAT
1. Открыть целевой маршрут после Stage деплоя
2. Проверить основной сценарий без ошибок консоли/HTTP 5xx
