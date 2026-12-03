---
id: "bitrixvm-nginx-csp-frame-ancestors-webvisor"
title: "Разблокировка Яндекс.Вебвизора и Карты ссылок на BitrixVM через CSP frame-ancestors"
summary: "Заменяет блокирующий X-Frame-Options: SAMEORIGIN в конфиге Nginx BitrixVM на безопасный Content-Security-Policy: frame-ancestors с учётом фильтрации визитов сотрудников."
category: "seo-technical"
targetPlugin: "antigravity-bitrix-seo-geo"
createdAt: "2026-12-02"
excluded: false
implemented: true
implementedVersion: "v3.2.0"
---

# Разблокировка Яндекс.Вебвизора и Карты ссылок на BitrixVM через CSP frame-ancestors

## 1. Контекст и проблема (Diagnostico)

На серверах BitrixVM 9.x инструменты поведенческой аналитики (Вебвизор, Карта ссылок, Карта кликов) в интерфейсе Метрики нередко показывают ошибку:
*«Невозможно воспроизвести посещение на данной странице. Установлен запрет на отображение страницы во фрейме / Не установлен код счётчика»*.

Причины в типовой конфигурации BitrixVM и мультисайтовых проектов:
1. **Жёсткий заголовок на уровне Nginx**: файл `/etc/nginx/bx/conf/general-add_header.conf` по умолчанию содержит директиву `add_header X-Frame-Options SAMEORIGIN;`. Браузер полностью запрещает встраивание сайта в `<iframe>` на сторонних доменах аналитики.
2. **Риск поломки служебных роутов**: в `/etc/nginx/bx/conf/bitrix_general.conf` присутствует специальный блок для `/pub/` и телефонии со сбросом `add_header X-Frame-Options '' always;`, который нельзя ломать массовой заменой.
3. **Скрытый фактор staff-фильтрации**: если на сайте реализована фильтрация сотрудников через cookie (например, `staff_flag=1`) с отключением инициализации счётчика Метрики в браузере администратора, то после снятия запрета на `iframe` вебмастер со своего рабочего браузера увидит сообщение «Не установлен код счётчика».

---

## 2. Безопасное решение на Nginx и проверка

Устаревший `X-Frame-Options` не поддерживает белый список нескольких доменов, поэтому его заменяют на современный стандарт `Content-Security-Policy: frame-ancestors`, сохраняя защиту от clickjacking на всех остальных сайтах.

### Правка `/etc/nginx/bx/conf/general-add_header.conf`
1. Проверить все места объявления заголовка: `grep -rn "X-Frame-Options" /etc/nginx/`. Файл `bitrix_general.conf` не изменять.
2. В `/etc/nginx/bx/conf/general-add_header.conf` закомментировать `X-Frame-Options SAMEORIGIN;` и добавить директиву `frame-ancestors` со списком доверенных доменов Метрики и Вебвизора:

```nginx
add_header "X-Content-Type-Options" "nosniff";
# add_header X-Frame-Options SAMEORIGIN;
add_header Content-Security-Policy "frame-ancestors 'self' https://yandex.ru https://yandex.com https://<metrika-host> https://<webvisor-host> https://*.<webvisor-host>;" always;
```

*(Примечание: на реальном сервере вместо `<metrika-host>` и `<webvisor-host>` подставляются официальные региональные домены из справки Яндекс.Метрики по Карте ссылок и Вебвизору).*

3. Проверить конфигурацию и применить без простоя:
   - `nginx -t && systemctl reload nginx`
   - `curl -sI https://example.com/ | grep -iE "HTTP/|X-Frame-Options|Content-Security-Policy"` — в ответе не должно остаться `X-Frame-Options: SAMEORIGIN`, должен присутствовать заголовок `content-security-policy: frame-ancestors ...`.
4. При проверке в интерфейсе Метрики, если на проекте включена cookie-блокировка счётчика для сотрудников, тестировать в режиме инкогнито или временно сбросить staff-cookie.

---

## 3. Инструкция внедрения для Antigravity (Maintainer Spec & Implementation Prompt)

### Целевые файлы в монорепозитории `antigravity-bitrix-ecosystem`
1. `antigravity-bitrix-seo-geo/scripts/fetch-seo.mjs` — при live-аудите заголовков HTTP проверять: если в HTML присутствует код Вебвизора (`webvisor: true` или `Tag.js`), а в заголовках ответа присутствует `X-Frame-Options: DENY` или `SAMEORIGIN` (без переопределяющего `CSP frame-ancestors`), выводить предупреждение `WEBVISOR_IFRAME_BLOCKED` с подсказкой правки `general-add_header.conf`.
2. `antigravity-bitrix-seo-geo/skills/bitrix-seo-technical/SKILL.md` — задокументировать безопасную настройку `Content-Security-Policy: frame-ancestors` для BitrixVM 9.x.
3. `antigravity-bitrix-core/scripts/bitrix-skill-collector.mjs` — расширить `SAFE_DOMAINS` официальными доменами веб-аналитики (чтобы легитимные примеры конфигов `frame-ancestors` проходили `Sanitizer: PASS` без ручных плейсхолдеров).

### Критерии приёмки (DoD)
- [ ] `fetch-seo.mjs` детектирует конфликт `X-Frame-Options` при активном Вебвизоре на странице.
- [ ] `bitrix-seo-technical/SKILL.md` содержит готовый сниппет для `general-add_header.conf`.
- [ ] `SAFE_DOMAINS` в `bitrix-skill-collector.mjs` дополнен официальными хостами веб-аналитики и проверен через `--check`.
- [ ] Выполнены `node --check` по изменённым `.mjs` файлам.

### Готовый промпт для внедрения в проекте плагинов

```text
Внедри диагностику и стандарт разблокировки Вебвизора / Карты ссылок на BitrixVM:
1. В `antigravity-bitrix-seo-geo/scripts/fetch-seo.mjs` добавь проверку HTTP-заголовка `x-frame-options` при обнаружении инициализации Вебвизора на странице: при `SAMEORIGIN`/`DENY` и отсутствии разрешающего `frame-ancestors` формируй warning `WEBVISOR_IFRAME_BLOCKED` с указанием `/etc/nginx/bx/conf/general-add_header.conf`.
2. В `antigravity-bitrix-seo-geo/skills/bitrix-seo-technical/SKILL.md` опиши стандарт замены `X-Frame-Options: SAMEORIGIN` на `Content-Security-Policy: frame-ancestors` без изменения `bitrix_general.conf`.
3. В `antigravity-bitrix-core/scripts/bitrix-skill-collector.mjs` добавь официальные домены веб-аналитики (вебвизор и региональные домены метрики) в `SAFE_DOMAINS`.
4. Прогони `node --check` для изменённых скриптов.
```
