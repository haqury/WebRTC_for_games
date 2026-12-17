<?php
declare(strict_types=1);

require __DIR__ . '/src/directory.php';

$origin = request_origin();
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$path = is_string($path) ? $path : '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET' && $path === '/health') {
    send_json(200, ['ok' => true], $origin);
    exit;
}

if ($method === 'OPTIONS') {
    if (!origin_allowed_anywhere($origin)) {
        send_json(403, ['error' => 'origin'], $origin);
        exit;
    }
    http_response_code(204);
    header('Vary: Origin');
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
    header('Access-Control-Allow-Headers: content-type');
    exit;
}

if ($method === 'GET' && ($path === '/rooms' || $path === '/relay-status')) {
    $app = app_for_origin($_GET['appId'] ?? null, $origin);
    if ($app === null) {
        send_json(403, ['error' => 'rejectedApp'], $origin);
        exit;
    }
    if ($path === '/relay-status') {
        send_json(200, ['appId' => $app['appId'], 'available' => false, 'reason' => 'relayUnavailable'], $origin);
        exit;
    }
    $filter = read_has_password_filter($_GET['hasPassword'] ?? null);
    if (($filter['ok'] ?? false) !== true) {
        send_json(400, ['error' => 'invalid'], $origin);
        exit;
    }
    send_json(200, [
        'appId' => $app['appId'],
        'rooms' => list_rooms($app['appId'], $filter['value']),
        'relayAvailable' => false,
        'pingAvailable' => false,
    ], $origin);
    exit;
}

if ($method !== 'POST' || !in_array($path, ['/host', '/unhost', '/join'], true)) {
    send_json(404, ['error' => 'notFound'], $origin);
    exit;
}

$body = read_json_body();
if ($body === null) {
    send_json(400, ['error' => 'badRequest'], $origin);
    exit;
}

$app = app_for_origin($body->appId ?? null, $origin);
if ($app === null) {
    send_json(403, ['error' => 'rejectedApp'], $origin);
    exit;
}

if ($path === '/join') {
    send_json(409, [
        'appId' => $app['appId'],
        'available' => false,
        'message' => 'relayUnavailable',
        'relayAvailable' => false,
    ], $origin);
    exit;
}

if ($path === '/host') {
    $listing = read_listing($body);
    if ($listing === null) {
        send_json(400, ['error' => 'invalid'], $origin);
        exit;
    }
    $token = isset($body->hostToken) && is_string($body->hostToken) ? $body->hostToken : null;
    $result = publish_room($app, $listing, $token);
    if (($result['status'] ?? '') !== 'ok') {
        send_json(($result['status'] ?? '') === 'forbidden' ? 403 : 429, ['error' => $result['status']], $origin);
        exit;
    }
    send_json(200, [
        'ok' => true,
        'hostToken' => $result['hostToken'],
        'relayAvailable' => false,
        'pingAvailable' => false,
    ], $origin);
    exit;
}

if (!is_room_id($body->roomId ?? null) || !isset($body->hostToken) || !is_string($body->hostToken)) {
    send_json(400, ['error' => 'invalid'], $origin);
    exit;
}
if (!unhost_room($app['appId'], $body->roomId, $body->hostToken)) {
    send_json(403, ['error' => 'forbidden'], $origin);
    exit;
}
send_json(200, ['ok' => true], $origin);
