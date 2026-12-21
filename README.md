# WebRTC directory

Сервис списка комнат, пинга и ретрансляции для нескольких игр.

## Запуск

```bash
npm install
npm run dev
```

Процесс слушает `PORT` или `8787`. Проверка: `GET /health`.

На обычном хостинге Beget список комнат доступен по HTTPS:

- `GET /rooms?appId=alchemist-boom-boom` — список комнат своего пула, `hostUserId`, `connect` и `hasPassword`. Российские сборки используют `alchemist-boom-boom-ru` и `magic-something-other-ru`
- `GET /rooms?appId=alchemist-boom-boom&hasPassword=false` — только комнаты без пароля
- `POST /host` — опубликовать комнату или повторить heartbeat; в ответе приходит `hostToken`. Для закрытой комнаты передайте `hasPassword: true`. Пароль в этот запрос не кладите
- `POST /unhost` — снять комнату, нужны `appId`, `roomId` и `hostToken`
- `GET /relay-status?appId=...` — доступна ли ретрансляция
- `POST /join` — сообщает, что режим VPS недоступен

Записи хранятся в каталоге `data` или в `WEBRTC_DATA_DIR`.

WebSocket `/ws-webrtc` нужен для локальной проверки и будущего VPS.

Дополнительные разрешённые источники задаются списками через запятую:

- `WEBRTC_ORIGINS_ALCHEMIST`
- `WEBRTC_ORIGINS_ALCHEMIST_RU`
- `WEBRTC_ORIGINS_MAGIC`
- `WEBRTC_ORIGINS_MAGIC_RU`

Локальные источники `http://localhost` и `http://127.0.0.1` разрешены для разработки.

Для теста Alchemist Boom Boom разрешён источник `https://alchemist-boom-boom.onrender.com`. Российские пулы принимают HTTPS-страницы Яндекса и VK.

Игроки РФ и зарубежья видят разные списки. Зарубежная сборка передаёт `alchemist-boom-boom` или `magic-something-other`. Сборка VK или Яндекс Игр передаёт тот же идентификатор с суффиксом `-ru`.

Ретрансляция через VPS сейчас выключена. Включить её можно так: `WEBRTC_RELAY_ENABLED=true`.

Пока режим недоступен, сервис сообщает клиенту:

- `relayStatus` с `available: false` после привязки к игре
- `relayAvailable: false` в сообщении `rooms`
- `closed` с `message: relayUnavailable`, если клиент всё же отправляет `join`

## Выкладка на Beget через git

Выкладка больше не идёт автоматически на каждый push. В GitHub Actions есть две кнопки:

1. **Deploy Beget Service** — сервис списка комнат, `games.php`, маршруты
2. **Deploy Beget Games** — папки из `php/games/`

Как нажать: GitHub → Actions → выбрать workflow → Run workflow.

В настройках репозитория GitHub нужны секреты:

- `BEGET_SFTP_HOST`
- `BEGET_SFTP_USER`
- `BEGET_SFTP_PASSWORD`
- `BEGET_SFTP_PATH` — каталог `public_html` сайта, для этого поддомена обычно `webrtc.wp-experiment.ru/public_html`
- `BEGET_SFTP_PORT` — `22`

SSH-доступ на хостинге должен быть включён. Пароль хранится только в секретах GitHub и в локальном `.env`, который в git не попадает.

Локально:

```bash
powershell -File scripts/deploy-beget.ps1
powershell -File scripts/deploy-beget-games.ps1
```

Сборки игр коммитятся в `php/games/<slug>/`, затем выкладываются кнопкой **Deploy Beget Games**.

## PHP на обычном хостинге Beget

Для `webrtc.wp-experiment.ru` используется PHP-версия из каталога `php`.

В настройках домена выберите PHP 8.2 или новее. Содержимое `php` загружается в `public_html` этого сайта: `index.php`, `.htaccess`, `src`, `data` и `router.php`. Каталог `data` должен быть доступен для записи.

После загрузки проверка: `GET /health` возвращает `{"ok":true}`.

## Каталог игр для публикации

На том же сайте доступен каталог сборок:

- `GET /games` — страница списка
- `GET /games/<slug>/` — статика конкретной игры

Список собирается из папок `php/games/<slug>/`, у которых есть `index.html`. В git кладётся готовая сборка, не исходники игры.

Пример:

```text
php/games/alchemist-boom-boom/
  index.html
  game.json
  cover.webp
  assets/...
```

Кнопка **Deploy Beget Service** не затирает сборки игр. Их выкладывает только **Deploy Beget Games**.

Для сборок на `https://webrtc.wp-experiment.ru` российские пулы списка комнат уже принимают этот origin.

## Проверка

```bash
npm test
npm run lint
```

Локально каталог игр:

```bash
php -S 127.0.0.1:8788 -t php php/router.php
```

Откройте `http://127.0.0.1:8788/games`.

