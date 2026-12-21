<?php
declare(strict_types=1);

const GAMES_SLUG_RE = '/^[a-z0-9][a-z0-9_-]{0,63}$/';

function games_root(): string
{
    return __DIR__ . '/../games';
}

function is_game_slug(string $slug): bool
{
    return preg_match(GAMES_SLUG_RE, $slug) === 1;
}

function humanize_game_slug(string $slug): string
{
    $parts = preg_split('/[-_]+/', $slug) ?: [];
    $words = [];
    foreach ($parts as $part) {
        if ($part === '') {
            continue;
        }
        $words[] = mb_strtoupper(mb_substr($part, 0, 1)) . mb_substr($part, 1);
    }
    return $words === [] ? $slug : implode(' ', $words);
}

/**
 * @return array{slug:string,title:string,blurb:string,href:string,cover:?string}|null
 */
function read_game_entry(string $slug): ?array
{
    if (!is_game_slug($slug)) {
        return null;
    }
    $dir = games_root() . '/' . $slug;
    if (!is_dir($dir)) {
        return null;
    }
    $index = $dir . '/index.html';
    if (!is_file($index)) {
        return null;
    }

    $title = humanize_game_slug($slug);
    $blurb = 'Сборка для публикации';
    $cover = null;

    $metaPath = $dir . '/game.json';
    if (is_file($metaPath)) {
        $raw = file_get_contents($metaPath);
        $parsed = is_string($raw) ? json_decode($raw, true) : null;
        if (is_array($parsed)) {
            if (isset($parsed['title']) && is_string($parsed['title']) && trim($parsed['title']) !== '') {
                $title = mb_substr(trim($parsed['title']), 0, 80);
            }
            if (isset($parsed['blurb']) && is_string($parsed['blurb']) && trim($parsed['blurb']) !== '') {
                $blurb = mb_substr(trim($parsed['blurb']), 0, 180);
            }
            if (isset($parsed['cover']) && is_string($parsed['cover'])) {
                $candidate = basename($parsed['cover']);
                if ($candidate !== '' && is_file($dir . '/' . $candidate)) {
                    $cover = '/games/' . rawurlencode($slug) . '/' . rawurlencode($candidate);
                }
            }
        }
    }

    if ($cover === null) {
        foreach (['cover.webp', 'cover.jpg', 'cover.jpeg', 'cover.png'] as $name) {
            if (is_file($dir . '/' . $name)) {
                $cover = '/games/' . rawurlencode($slug) . '/' . $name;
                break;
            }
        }
    }

    return [
        'slug' => $slug,
        'title' => $title,
        'blurb' => $blurb,
        'href' => '/games/' . rawurlencode($slug) . '/',
        'cover' => $cover,
    ];
}

/**
 * @return list<array{slug:string,title:string,blurb:string,href:string,cover:?string}>
 */
function list_published_games(): array
{
    $root = games_root();
    if (!is_dir($root)) {
        return [];
    }

    $entries = [];
    $items = scandir($root);
    if (!is_array($items)) {
        return [];
    }

    foreach ($items as $name) {
        if ($name === '.' || $name === '..') {
            continue;
        }
        $entry = read_game_entry($name);
        if ($entry !== null) {
            $entries[] = $entry;
        }
    }

    usort($entries, static fn(array $a, array $b): int => strcmp($a['title'], $b['title']));
    return $entries;
}

function h(string $value): string
{
    return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}
