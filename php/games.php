<?php
declare(strict_types=1);

require __DIR__ . '/src/games_catalog.php';

$missing = isset($_GET['missing']) && is_string($_GET['missing']) ? trim($_GET['missing']) : '';
if ($missing !== '' && is_game_slug($missing)) {
    $entry = read_game_entry($missing);
    if ($entry !== null) {
        header('Location: ' . $entry['href'], true, 302);
        exit;
    }
    http_response_code(404);
}

$games = list_published_games();
$count = count($games);
$missingNote = ($missing !== '' && is_game_slug($missing)) ? $missing : '';
?><!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>WP Experiment Games</title>
  <meta name="description" content="Каталог сборок игр для публикации. Список собирается из папок на хосте.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Sora:wght@500;600;700&display=swap" rel="stylesheet">
  <style>
    :root {
      --ink: #07131a;
      --ink-2: #0d2230;
      --foam: #e8f4ef;
      --mist: #9bb7ae;
      --flare: #ffb454;
      --flare-2: #ff7a3d;
      --line: rgba(232, 244, 239, 0.14);
      --glow: rgba(255, 180, 84, 0.22);
    }

    * { box-sizing: border-box; }
    html, body { margin: 0; min-height: 100%; }
    body {
      color: var(--foam);
      font-family: "Sora", sans-serif;
      background:
        radial-gradient(1200px 700px at 12% -10%, rgba(255, 180, 84, 0.18), transparent 55%),
        radial-gradient(900px 600px at 92% 8%, rgba(56, 163, 165, 0.22), transparent 50%),
        linear-gradient(165deg, #041018 0%, var(--ink) 42%, #0a1c28 100%);
      overflow-x: hidden;
    }

    body::before {
      content: "";
      position: fixed;
      inset: 0;
      pointer-events: none;
      background-image:
        linear-gradient(rgba(232, 244, 239, 0.035) 1px, transparent 1px),
        linear-gradient(90deg, rgba(232, 244, 239, 0.035) 1px, transparent 1px);
      background-size: 72px 72px;
      mask-image: radial-gradient(ellipse at center, black 25%, transparent 75%);
      opacity: 0.55;
    }

    .shell {
      position: relative;
      width: min(1080px, calc(100% - 2.5rem));
      margin: 0 auto;
      padding: clamp(2.4rem, 7vw, 5.5rem) 0 4rem;
    }

    .hero {
      min-height: min(72vh, 640px);
      display: grid;
      align-content: end;
      gap: 1.1rem;
      padding-bottom: clamp(2rem, 5vw, 3.5rem);
      animation: rise 0.9s ease both;
    }

    .brand {
      margin: 0;
      font-family: "Instrument Serif", serif;
      font-weight: 400;
      font-size: clamp(3.4rem, 12vw, 7.4rem);
      line-height: 0.9;
      letter-spacing: -0.03em;
      max-width: 11ch;
    }

    .brand em {
      font-style: italic;
      color: var(--flare);
    }

    .lede {
      margin: 0;
      max-width: 34rem;
      color: var(--mist);
      font-size: clamp(1rem, 2.2vw, 1.2rem);
      line-height: 1.55;
      animation: rise 1s ease 0.08s both;
    }

    .cta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.8rem 1rem;
      align-items: center;
      margin-top: 0.4rem;
      animation: rise 1.05s ease 0.14s both;
    }

    .pill {
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      padding: 0.55rem 0.9rem;
      border: 1px solid var(--line);
      border-radius: 999px;
      color: var(--foam);
      background: rgba(7, 19, 26, 0.45);
      backdrop-filter: blur(8px);
      font-size: 0.85rem;
      font-weight: 600;
    }

    .pill strong {
      color: var(--flare);
      font-weight: 700;
    }

    .section {
      margin-top: clamp(1.5rem, 4vw, 2.8rem);
      animation: rise 1.1s ease 0.2s both;
    }

    .section-head {
      display: flex;
      justify-content: space-between;
      align-items: end;
      gap: 1rem;
      margin-bottom: 1rem;
      border-bottom: 1px solid var(--line);
      padding-bottom: 0.85rem;
    }

    .section-head h2 {
      margin: 0;
      font-size: 0.78rem;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--mist);
      font-weight: 600;
    }

    .section-head span {
      color: var(--mist);
      font-size: 0.85rem;
    }

    .list {
      display: grid;
      gap: 0.7rem;
    }

    .game {
      position: relative;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 1rem;
      align-items: center;
      padding: 1.15rem 1.2rem;
      text-decoration: none;
      color: inherit;
      border: 1px solid transparent;
      border-radius: 1.15rem;
      background:
        linear-gradient(135deg, rgba(13, 34, 48, 0.88), rgba(7, 19, 26, 0.55));
      transition: transform 0.28s ease, border-color 0.28s ease, box-shadow 0.28s ease;
      overflow: hidden;
    }

    .game::before {
      content: "";
      position: absolute;
      inset: auto -20% -40% auto;
      width: 220px;
      height: 220px;
      background: radial-gradient(circle, var(--glow), transparent 68%);
      opacity: 0;
      transition: opacity 0.3s ease;
    }

    .game:hover,
    .game:focus-visible {
      transform: translateY(-3px);
      border-color: rgba(255, 180, 84, 0.35);
      box-shadow: 0 18px 40px rgba(0, 0, 0, 0.28);
      outline: none;
    }

    .game:hover::before,
    .game:focus-visible::before {
      opacity: 1;
    }

    .game-main {
      position: relative;
      display: grid;
      gap: 0.35rem;
      min-width: 0;
    }

    .game-title {
      margin: 0;
      font-family: "Instrument Serif", serif;
      font-size: clamp(1.55rem, 3.5vw, 2.15rem);
      line-height: 1.05;
      letter-spacing: -0.02em;
    }

    .game-blurb {
      margin: 0;
      color: var(--mist);
      font-size: 0.95rem;
      line-height: 1.45;
      max-width: 42rem;
    }

    .game-slug {
      margin-top: 0.35rem;
      color: rgba(232, 244, 239, 0.55);
      font-size: 0.78rem;
      font-weight: 600;
      letter-spacing: 0.04em;
    }

    .game-side {
      position: relative;
      display: grid;
      justify-items: end;
      gap: 0.55rem;
    }

    .cover {
      width: 72px;
      height: 72px;
      border-radius: 0.9rem;
      object-fit: cover;
      border: 1px solid var(--line);
      background: var(--ink-2);
    }

    .open {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      color: var(--flare);
      font-size: 0.85rem;
      font-weight: 700;
    }

    .empty {
      padding: 2rem 1.2rem;
      border: 1px dashed rgba(232, 244, 239, 0.2);
      border-radius: 1.15rem;
      color: var(--mist);
      line-height: 1.55;
    }

    .empty code {
      color: var(--flare);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.9em;
    }

    .foot {
      margin-top: 2.4rem;
      color: rgba(155, 183, 174, 0.8);
      font-size: 0.82rem;
    }

    @keyframes rise {
      from {
        opacity: 0;
        transform: translateY(18px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    @media (max-width: 640px) {
      .game {
        grid-template-columns: 1fr;
      }
      .game-side {
        justify-items: start;
        grid-auto-flow: column;
        align-items: center;
      }
    }
  </style>
</head>
<body>
  <main class="shell">
    <header class="hero">
      <h1 class="brand">WP Experiment <em>Games</em></h1>
      <p class="lede">Сборки для публикации на площадках. Каталог берётся из папок на хосте: появилась папка с <code style="color:var(--flare)">index.html</code> — игра сразу в списке.</p>
      <div class="cta-row">
        <div class="pill"><strong><?= h((string) $count) ?></strong> <?= $count === 1 ? 'игра' : ($count >= 2 && $count <= 4 ? 'игры' : 'игр') ?></div>
        <div class="pill">HTTPS · VK ready</div>
      </div>
    </header>

    <section class="section" aria-label="Список игр">
      <div class="section-head">
        <h2>Каталог</h2>
        <span>/games</span>
      </div>

      <?php if ($missingNote !== ''): ?>
        <div class="empty" style="margin-bottom:1rem">
          Сборка <code><?= h($missingNote) ?></code> не найдена. Ниже — всё, что сейчас лежит в
          <code>games/</code>.
        </div>
      <?php endif; ?>

      <?php if ($games === []): ?>
        <div class="empty">
          Пока нет опубликованных сборок. Положите игру в
          <code>games/имя-игры/index.html</code>
          на этом сайте — и она появится здесь как
          <code>/games/имя-игры/</code>.
        </div>
      <?php else: ?>
        <div class="list">
          <?php foreach ($games as $game): ?>
            <a class="game" href="<?= h($game['href']) ?>">
              <div class="game-main">
                <h3 class="game-title"><?= h($game['title']) ?></h3>
                <p class="game-blurb"><?= h($game['blurb']) ?></p>
                <div class="game-slug"><?= h($game['slug']) ?></div>
              </div>
              <div class="game-side">
                <?php if ($game['cover'] !== null): ?>
                  <img class="cover" src="<?= h($game['cover']) ?>" alt="" width="72" height="72" loading="lazy">
                <?php endif; ?>
                <span class="open">Открыть →</span>
              </div>
            </a>
          <?php endforeach; ?>
        </div>
      <?php endif; ?>
    </section>

    <p class="foot">Сервис комнат WebRTC живёт рядом и не смешивается с маршрутами игр.</p>
  </main>
</body>
</html>
