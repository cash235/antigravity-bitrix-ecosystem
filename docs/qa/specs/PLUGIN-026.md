# QA-паспорт задачи `PLUGIN-026` — Two-Way PR Center и скан комьюнити-навыков

- **Статус жизненного цикла**: `planned`
- **Рекомендуемая ветка Git**: `sprint/09-release-deploy-qa-ui`
- **Связанные ADR**: `ADR-01`

## 1. Затронутые файлы
- `antigravity-bitrix-core/scripts/bitrix-skill-collector.mjs`
- `antigravity-bitrix-core/scripts/bitrix-impact-analyzer.mjs`
- `.github/workflows/skill-pr-check.yml`

## 2. Обязательные бизнес-инварианты
- Сохранение контракта и отсутствие регрессий смежного функционала.

## 3. Автотест
- Тип: `cli`
- Команда:
```bash
node antigravity-bitrix-core/scripts/bitrix-skill-collector.mjs --check docs/community-learned-skills
```

## 4. Сценарий ручного UAT
1. Открыть целевой маршрут после Stage деплоя
2. Проверить основной сценарий без ошибок консоли/HTTP 5xx
