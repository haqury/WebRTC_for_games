# Published game builds

Каждая подпапка с `index.html` появляется в каталоге `https://webrtc.wp-experiment.ru/games`.

Пример:

```text
games/
  alchemist-boom-boom/
    index.html
    game.json          # необязательно: title, blurb, cover
    cover.webp         # необязательно
    assets/...
```

`game.json`:

```json
{
  "title": "Alchemist Boom Boom",
  "blurb": "Сборка для VK",
  "cover": "cover.webp"
}

```

Имя папки — slug в URL: `/games/alchemist-boom-boom/`.

Исходники игр сюда не копируются. Сюда кладётся только готовая сборка для публикации.

После коммита сборки в git выкладка на Beget — кнопкой **Deploy Beget Games** в GitHub Actions.
