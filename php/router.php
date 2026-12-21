<?php
declare(strict_types=1);

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = is_string($path) ? $path : '/';

if ($path === '/games' || $path === '/games/') {
    require __DIR__ . '/games.php';
    return true;
}

if (str_starts_with($path, '/games/')) {
    $file = __DIR__ . $path;
    if (is_file($file)) {
        return false;
    }

    if (preg_match('#^/games/([a-z0-9][a-z0-9_-]{0,63})/?$#', $path, $matches) === 1) {
        $slug = $matches[1];
        $index = __DIR__ . '/games/' . $slug . '/index.html';
        if (is_file($index)) {
            if (!str_ends_with($path, '/')) {
                header('Location: /games/' . rawurlencode($slug) . '/', true, 302);
                return true;
            }
            header('Content-Type: text/html; charset=utf-8');
            readfile($index);
            return true;
        }
        $_GET['missing'] = $slug;
        require __DIR__ . '/games.php';
        return true;
    }

    http_response_code(404);
    echo 'Not found';
    return true;
}

$file = __DIR__ . $path;
if ($path !== '/' && is_file($file)) {
    return false;
}

require __DIR__ . '/index.php';
return true;
