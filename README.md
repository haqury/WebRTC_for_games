# WebRTC directory

Сервис списка комнат, пинга и ретрансляции для нескольких игр.

## Запуск

```bash
npm install
npm run dev
```

Процесс слушает `PORT` или `8787`. Проверка: `GET /health`.

На обычном хостинге Beget список комнат доступен по HTTPS:

- `GET /rooms?appId=alchemist-boom-boom` — список комнат своей игры, `hostUserId` и `connect`
- `POST /host` — опубликовать комнату или повторить heartbeat; в ответе приходит `hostToken`
- `POST /unhost` — снять комнату, нужны `appId`, `roomId` и `hostToken`
- `GET /relay-status?appId=...` — доступна ли ретрансляция
- `POST /join` — сообщает, что режим VPS недоступен

Записи хранятся в каталоге `data` или в `WEBRTC_DATA_DIR`.

WebSocket `/ws-webrtc` нужен для локальной проверки и будущего VPS.

Дополнительные разрешённые источники задаются списками через запятую:

- `WEBRTC_ORIGINS_ALCHEMIST`
- `WEBRTC_ORIGINS_MAGIC`

Локальные источники `http://localhost` и `http://127.0.0.1` разрешены для разработки.

Для теста Alchemist Boom Boom разрешён источник `https://alchemist-boom-boom.onrender.com`.

Ретрансляция через VPS сейчас выключена. Включить её можно так: `WEBRTC_RELAY_ENABLED=true`.

Пока режим недоступен, сервис сообщает клиенту:

- `relayStatus` с `available: false` после привязки к игре
- `relayAvailable: false` в сообщении `rooms`
- `closed` с `message: relayUnavailable`, если клиент всё же отправляет `join`

## Выкладка на Beget через git

После push в ветку `main` GitHub Actions загружает PHP-версию на хостинг по SFTP.

В настройках репозитория GitHub нужны секреты:

- `BEGET_SFTP_HOST`
- `BEGET_SFTP_USER`
- `BEGET_SFTP_PASSWORD`
- `BEGET_SFTP_PATH` — каталог `public_html` сайта, для этого поддомена обычно `webrtc.wp-experiment.ru/public_html`
- `BEGET_SFTP_PORT` — `22`

SSH-доступ на хостинге должен быть включён. Пароль хранится только в секретах GitHub и в локальном `.env`, который в git не попадает.

Локально ту же выкладку можно запустить так:

```bash
powershell -File scripts/deploy-beget.ps1
```

## PHP на обычном хостинге Beget

Для `webrtc.wp-experiment.ru` используется PHP-версия из каталога `php`.

В настройках домена выберите PHP 8.2 или новее. Содержимое `php` загружается в `public_html` этого сайта: `index.php`, `.htaccess`, `src`, `data` и `router.php`. Каталог `data` должен быть доступен для записи.

После загрузки проверка: `GET /health` возвращает `{"ok":true}`.

## Проверка

```bash
npm test
npm run lint
```
