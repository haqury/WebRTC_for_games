<?php
declare(strict_types=1);

const ROOM_TTL_MS = 20000;
const PROCESS_ROOM_LIMIT = 640;
const MAX_LISTING_BYTES = 16384;
const MAX_PAYLOAD_DEPTH = 4;
const BODY_LIMIT = 20480;

function extra_origins(string $name): array
{
    $raw = getenv($name);
    if (!is_string($raw) || $raw === '') {
        return [];
    }
    return array_values(array_filter(array_map('trim', explode(',', $raw)), static fn(string $item): bool => $item !== ''));
}

function ru_origin_host_suffixes(): array
{
    return [
        'yandex.ru',
        'yandex.com',
        'yandex.by',
        'yandex.kz',
        'yandex.uz',
        'ya.ru',
        'games.s3.yandex.net',
        'cdn.games.yandex.net',
        'vk.com',
        'vk.ru',
        'vk-apps.com',
    ];
}

function catalog(): array
{
    return [
        'alchemist-boom-boom' => [
            'appId' => 'alchemist-boom-boom',
            'origins' => array_merge(['https://alchemist-boom-boom.onrender.com'], extra_origins('WEBRTC_ORIGINS_ALCHEMIST')),
            'originHostSuffixes' => [],
            'roomLimit' => 64,
            'relayEnabled' => true,
        ],
        'alchemist-boom-boom-ru' => [
            'appId' => 'alchemist-boom-boom-ru',
            'origins' => array_merge(
                ['https://webrtc.wp-experiment.ru'],
                extra_origins('WEBRTC_ORIGINS_ALCHEMIST_RU')
            ),
            'originHostSuffixes' => ru_origin_host_suffixes(),
            'roomLimit' => 64,
            'relayEnabled' => true,
        ],
        'magic-something-other' => [
            'appId' => 'magic-something-other',
            'origins' => extra_origins('WEBRTC_ORIGINS_MAGIC'),
            'originHostSuffixes' => [],
            'roomLimit' => 200,
            'relayEnabled' => true,
        ],
        'magic-something-other-ru' => [
            'appId' => 'magic-something-other-ru',
            'origins' => array_merge(
                ['https://webrtc.wp-experiment.ru'],
                extra_origins('WEBRTC_ORIGINS_MAGIC_RU')
            ),
            'originHostSuffixes' => ru_origin_host_suffixes(),
            'roomLimit' => 200,
            'relayEnabled' => true,
        ],
    ];
}

function host_matches_suffix(string $host, string $suffix): bool
{
    $clean = strtolower(ltrim($suffix, '.'));
    if ($clean === '') {
        return false;
    }
    return $host === $clean || str_ends_with($host, '.' . $clean);
}

function origin_allowed(array $app, string $origin): bool
{
    if ($origin === '') {
        return false;
    }
    if (in_array($origin, $app['origins'], true)) {
        return true;
    }
    $parts = parse_url($origin);
    if (!is_array($parts) || !isset($parts['scheme'], $parts['host'])) {
        return false;
    }
    $host = strtolower((string) $parts['host']);
    $scheme = strtolower((string) $parts['scheme']);
    if (($host === 'localhost' || $host === '127.0.0.1') && ($scheme === 'http' || $scheme === 'https')) {
        return true;
    }
    if ($scheme !== 'https') {
        return false;
    }
    $suffixes = $app['originHostSuffixes'] ?? [];
    if (!is_array($suffixes)) {
        return false;
    }
    foreach ($suffixes as $suffix) {
        if (is_string($suffix) && host_matches_suffix($host, $suffix)) {
            return true;
        }
    }
    return false;
}

function find_app(string $appId): ?array
{
    $apps = catalog();
    return $apps[$appId] ?? null;
}

function origin_allowed_anywhere(string $origin): bool
{
    foreach (catalog() as $app) {
        if (origin_allowed($app, $origin)) {
            return true;
        }
    }
    return false;
}

function request_origin(): string
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    return is_string($origin) ? $origin : '';
}

function send_json(int $status, mixed $body, string $origin): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('Vary: Origin');
    if ($origin !== '') {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
        header('Access-Control-Allow-Headers: content-type');
    }
    echo json_encode($body, JSON_UNESCAPED_UNICODE);
}

function is_app_id(mixed $value): bool
{
    return is_string($value) && preg_match('/^[a-z0-9-]{1,64}$/', $value) === 1;
}

function is_room_id(mixed $value): bool
{
    return is_string($value) && preg_match('/^[a-zA-Z0-9_-]{1,48}$/', $value) === 1;
}

function is_host_user_id(mixed $value): bool
{
    return is_string($value) && preg_match('/^[a-zA-Z0-9._:-]{1,128}$/', $value) === 1;
}

function safe_text(mixed $value, string $fallback, int $max): string
{
    if (!is_string($value)) {
        return $fallback;
    }
    $clean = preg_replace('/[\x00-\x1F]/', '', $value) ?? '';
    return mb_substr(trim($clean), 0, $max);
}

function clamp_int(mixed $value, int $min, int $max, int $fallback): int
{
    if (!is_int($value) && !is_float($value)) {
        return $fallback;
    }
    if (!is_finite((float) $value)) {
        return $fallback;
    }
    return max($min, min($max, (int) round((float) $value)));
}

function depth_of(mixed $value, int $depth): int
{
    if ($depth > MAX_PAYLOAD_DEPTH) {
        return $depth;
    }
    if (is_array($value)) {
        $max = $depth;
        foreach ($value as $item) {
            $max = max($max, depth_of($item, $depth + 1));
        }
        return $max;
    }
    if (is_object($value)) {
        $max = $depth;
        foreach (get_object_vars($value) as $item) {
            $max = max($max, depth_of($item, $depth + 1));
        }
        return $max;
    }
    return $depth;
}

function json_size(mixed $value): int
{
    $encoded = json_encode($value);
    return is_string($encoded) ? strlen($encoded) : PHP_INT_MAX;
}

function as_object_map(mixed $value): ?array
{
    if (is_object($value)) {
        return get_object_vars($value);
    }
    if (is_array($value) && !array_is_list($value)) {
        return $value;
    }
    return null;
}

function read_payload(object $listing): ?array
{
    $shared = [
        'roomId' => true,
        'name' => true,
        'mapName' => true,
        'playerCount' => true,
        'botCount' => true,
        'maxPlayers' => true,
        'worldSeed' => true,
        'presetMapId' => true,
        'isCustomMap' => true,
        'rules' => true,
        'hostUserId' => true,
        'peerId' => true,
        'appId' => true,
        'pingMs' => true,
        'usesVps' => true,
        'connect' => true,
        'payload' => true,
        'listing' => true,
        'hasPassword' => true,
        'password' => true,
        'passwordHash' => true,
        'passwordSalt' => true,
        'hostToken' => true,
    ];
    $secrets = [
        'password' => true,
        'passwordHash' => true,
        'passwordSalt' => true,
        'hostToken' => true,
    ];
    $payload = [];
    if (isset($listing->payload)) {
        $nested = as_object_map($listing->payload);
        if ($nested === null) {
            return null;
        }
        foreach ($nested as $key => $value) {
            if ($key === '__proto__' || $key === 'constructor' || $key === 'prototype' || isset($secrets[$key])) {
                continue;
            }
            $payload[$key] = $value;
        }
    }
    foreach (get_object_vars($listing) as $key => $value) {
        if (isset($shared[$key]) || $key === '__proto__' || $key === 'constructor' || $key === 'prototype' || isset($secrets[$key])) {
            continue;
        }
        $payload[$key] = $value;
    }
    if (depth_of($payload, 1) > MAX_PAYLOAD_DEPTH || json_size($payload) > MAX_LISTING_BYTES) {
        return null;
    }
    return $payload;
}

function read_connect(mixed $value, bool $present): mixed
{
    if (!$present) {
        return null;
    }
    if (is_string($value)) {
        return mb_substr($value, 0, 256);
    }
    if ($value === null) {
        return null;
    }
    if (!is_object($value) && !is_array($value)) {
        return false;
    }
    if (depth_of($value, 1) > MAX_PAYLOAD_DEPTH || json_size($value) > 2048) {
        return false;
    }
    return $value;
}

function read_rules(mixed $value): mixed
{
    if ($value === null) {
        return null;
    }
    $map = as_object_map($value);
    if ($map === null) {
        return null;
    }
    if (depth_of($value, 1) > MAX_PAYLOAD_DEPTH || json_size($value) > 4096) {
        return null;
    }
    return $value;
}

function read_listing(object $msg): ?array
{
    $listing = isset($msg->listing) && is_object($msg->listing) ? $msg->listing : $msg;
    if (json_size($listing) > MAX_LISTING_BYTES) {
        return null;
    }
    $roomId = $listing->roomId ?? $msg->roomId ?? null;
    $hostUserId = $msg->hostUserId ?? $msg->peerId ?? $listing->hostUserId ?? $listing->peerId ?? null;
    if (!is_room_id($roomId) || !is_host_user_id($hostUserId)) {
        return null;
    }
    $payload = read_payload($listing);
    if ($payload === null) {
        return null;
    }
    $maxPlayers = clamp_int($listing->maxPlayers ?? null, 1, 32, 8);
    $connectPresent = property_exists($msg, 'connect') || property_exists($listing, 'connect');
    $connectSource = property_exists($msg, 'connect') ? $msg->connect : ($listing->connect ?? null);
    $connect = read_connect($connectSource, $connectPresent);
    if ($connect === false) {
        return null;
    }
    return [
        'roomId' => $roomId,
        'hostUserId' => $hostUserId,
        'name' => safe_text($listing->name ?? null, '', 64),
        'mapName' => safe_text($listing->mapName ?? null, '', 64),
        'playerCount' => clamp_int($listing->playerCount ?? null, 0, $maxPlayers, 0),
        'botCount' => clamp_int($listing->botCount ?? null, 0, 32, 0),
        'maxPlayers' => $maxPlayers,
        'worldSeed' => clamp_int($listing->worldSeed ?? null, 0, 99999999, 0),
        'presetMapId' => safe_text($listing->presetMapId ?? null, '', 64),
        'isCustomMap' => ($listing->isCustomMap ?? false) === true,
        'rules' => read_rules($listing->rules ?? null),
        'payload' => $payload,
        'connect' => $connect,
        'hasPassword' => read_has_password($msg, $listing, $payload),
    ];
}

function nonempty_secret(mixed $value): bool
{
    return is_string($value) && $value !== '';
}

function read_has_password(object $msg, object $listing, array $payload): bool
{
    if (($listing->hasPassword ?? null) === true || ($msg->hasPassword ?? null) === true || ($payload['hasPassword'] ?? null) === true) {
        return true;
    }
    return nonempty_secret($listing->password ?? null) || nonempty_secret($msg->password ?? null);
}

function read_has_password_filter(mixed $value): array
{
    if ($value === null || $value === '') {
        return ['ok' => true, 'value' => null];
    }
    if ($value === true || $value === 'true' || $value === '1' || $value === 1) {
        return ['ok' => true, 'value' => true];
    }
    if ($value === false || $value === 'false' || $value === '0' || $value === 0) {
        return ['ok' => true, 'value' => false];
    }
    return ['ok' => false, 'value' => null];
}

function room_has_password(array $room): bool
{
    $listing = $room['listing'] ?? [];
    if (is_array($listing) && (($listing['hasPassword'] ?? false) === true)) {
        return true;
    }
    $payload = is_array($listing) ? ($listing['payload'] ?? []) : [];
    return is_array($payload) && (($payload['hasPassword'] ?? false) === true);
}

function room_view(array $room): array
{
    $listing = $room['listing'];
    $payload = $listing['payload'];
    $view = $payload;
    $view['appId'] = $room['appId'];
    $view['roomId'] = $listing['roomId'];
    $view['hostUserId'] = $listing['hostUserId'];
    $view['name'] = $listing['name'];
    $view['mapName'] = $listing['mapName'];
    $view['playerCount'] = $listing['playerCount'];
    $view['botCount'] = $listing['botCount'];
    $view['maxPlayers'] = $listing['maxPlayers'];
    $view['worldSeed'] = $listing['worldSeed'];
    $view['presetMapId'] = $listing['presetMapId'];
    $view['isCustomMap'] = $listing['isCustomMap'];
    $view['rules'] = $listing['rules'];
    $view['payload'] = $payload === [] ? new stdClass() : $payload;
    $view['connect'] = $listing['connect'];
    $view['hasPassword'] = room_has_password($room);
    return $view;
}

function data_dir(): string
{
    $dir = __DIR__ . '/../data';
    if (!is_dir($dir)) {
        mkdir($dir, 0755, true);
    }
    return $dir;
}

function now_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

function with_store(callable $fn): mixed
{
    $dir = data_dir();
    $lockPath = $dir . '/rooms.lock';
    $lock = fopen($lockPath, 'c');
    if ($lock === false) {
        throw new RuntimeException('lock');
    }
    flock($lock, LOCK_EX);
    try {
        $path = $dir . '/rooms.json';
        $rooms = [];
        if (is_file($path)) {
            $parsed = json_decode((string) file_get_contents($path), true);
            if (is_array($parsed) && isset($parsed['rooms']) && is_array($parsed['rooms'])) {
                $rooms = $parsed['rooms'];
            }
        }
        $now = now_ms();
        $rooms = array_values(array_filter($rooms, static fn(array $room): bool => ($now - (int) $room['updatedAt']) <= ROOM_TTL_MS));
        $result = $fn($rooms);
        $tmp = $dir . '/rooms.tmp';
        file_put_contents($tmp, json_encode(['rooms' => $rooms], JSON_UNESCAPED_UNICODE));
        rename($tmp, $path);
        return $result;
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

function list_rooms(string $appId, ?bool $hasPassword = null): array
{
    return with_store(static function (array &$rooms) use ($appId, $hasPassword): array {
        $list = [];
        foreach ($rooms as $room) {
            if (($room['appId'] ?? '') !== $appId) {
                continue;
            }
            $view = room_view($room);
            if ($hasPassword !== null && (($view['hasPassword'] ?? false) === true) !== $hasPassword) {
                continue;
            }
            $list[] = $view;
        }
        return $list;
    });
}

function publish_room(array $app, array $listing, ?string $hostToken): array
{
    return with_store(static function (array &$rooms) use ($app, $listing, $hostToken): array {
        foreach ($rooms as &$room) {
            if (($room['appId'] ?? '') !== $app['appId'] || ($room['listing']['roomId'] ?? '') !== $listing['roomId']) {
                continue;
            }
            if ($hostToken === null || !hash_equals((string) $room['hostToken'], $hostToken)) {
                return ['status' => 'forbidden'];
            }
            $room['listing'] = $listing;
            $room['updatedAt'] = now_ms();
            return ['status' => 'ok', 'hostToken' => $room['hostToken']];
        }
        unset($room);
        $appCount = 0;
        foreach ($rooms as $room) {
            if (($room['appId'] ?? '') === $app['appId']) {
                $appCount++;
            }
        }
        if ($appCount >= $app['roomLimit']) {
            return ['status' => 'limit'];
        }
        if (count($rooms) >= PROCESS_ROOM_LIMIT) {
            return ['status' => 'full'];
        }
        $token = bin2hex(random_bytes(16));
        $rooms[] = [
            'appId' => $app['appId'],
            'listing' => $listing,
            'hostToken' => $token,
            'updatedAt' => now_ms(),
        ];
        return ['status' => 'ok', 'hostToken' => $token];
    });
}

function unhost_room(string $appId, string $roomId, string $hostToken): bool
{
    return with_store(static function (array &$rooms) use ($appId, $roomId, $hostToken): bool {
        foreach ($rooms as $index => $room) {
            if (($room['appId'] ?? '') !== $appId || ($room['listing']['roomId'] ?? '') !== $roomId) {
                continue;
            }
            if (!hash_equals((string) $room['hostToken'], $hostToken)) {
                return false;
            }
            array_splice($rooms, $index, 1);
            return true;
        }
        return false;
    });
}

function read_json_body(): ?object
{
    $raw = file_get_contents('php://input', false, null, 0, BODY_LIMIT + 1);
    if (!is_string($raw) || strlen($raw) > BODY_LIMIT) {
        return null;
    }
    $parsed = json_decode($raw === '' ? '{}' : $raw);
    return is_object($parsed) ? $parsed : null;
}

function app_for_origin(mixed $appId, string $origin): ?array
{
    if (!is_app_id($appId)) {
        return null;
    }
    $app = find_app($appId);
    if ($app === null || !origin_allowed($app, $origin)) {
        return null;
    }
    return $app;
}
