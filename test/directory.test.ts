import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { WebSocket } from 'ws';
import { defaultCatalog, type AppRecord } from '../src/catalog.js';
import { silentLogger } from '../src/log.js';
import { startDirectory, type DirectoryHandle } from '../src/server.js';

const ALCHEMIST = 'alchemist-boom-boom';
const ALCHEMIST_RU = 'alchemist-boom-boom-ru';
const MAGIC = 'magic-something-other';
const MAGIC_RU = 'magic-something-other-ru';
const ORIGIN = 'http://localhost:5173';
const YANDEX_ORIGIN = 'https://app-1.games.s3.yandex.net';

const running: DirectoryHandle[] = [];
const sockets: WebSocket[] = [];
const inbox = new WeakMap<WebSocket, Record<string, unknown>[]>();
const waiters = new WeakMap<WebSocket, Array<(msg: Record<string, unknown>) => void>>();

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  for (const handle of running.splice(0)) await handle.close();
});

function catalog(overrides: Partial<AppRecord> = {}, magic: Partial<AppRecord> = {}): AppRecord[] {
  return [
    {
      appId: ALCHEMIST,
      origins: [],
      originHostSuffixes: [],
      allowLocalOrigins: true,
      roomLimit: 64,
      guestLimit: 8,
      maxPacketBytes: 2 * 1024 * 1024,
      relayEnabled: true,
      ...overrides,
    },
    {
      appId: MAGIC,
      origins: [],
      originHostSuffixes: [],
      allowLocalOrigins: true,
      roomLimit: 200,
      guestLimit: 3,
      maxPacketBytes: 2 * 1024 * 1024,
      relayEnabled: true,
      ...magic,
    },
  ];
}

async function boot(options: Parameters<typeof startDirectory>[0] = {}): Promise<DirectoryHandle> {
  const handle = await startDirectory({
    port: 0,
    host: '127.0.0.1',
    catalog: catalog(),
    logger: silentLogger,
    sweepMs: 30,
    relayAvailable: true,
    dataDir: mkdtempSync(join(tmpdir(), 'webrtc-test-')),
    ...options,
  });
  running.push(handle);
  return handle;
}

function open(port: number, appId?: string, origin = ORIGIN): Promise<WebSocket> {
  const query = appId ? `?appId=${encodeURIComponent(appId)}` : '';
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws-webrtc${query}`, { headers: { origin } });
  sockets.push(socket);
  inbox.set(socket, []);
  waiters.set(socket, []);
  socket.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    const pending = waiters.get(socket);
    const next = pending?.shift();
    if (next) next(msg);
    else inbox.get(socket)?.push(msg);
  });
  return new Promise((resolve, reject) => {
    socket.once('open', () => resolve(socket));
    socket.once('error', reject);
    socket.once('unexpected-response', (_req, res) => {
      reject(new Error(`status ${res.statusCode}`));
    });
  });
}

function send(socket: WebSocket, payload: unknown): void {
  socket.send(JSON.stringify(payload));
}

function nextMessage(socket: WebSocket, timeoutMs = 1000): Promise<Record<string, unknown>> {
  const queued = inbox.get(socket)?.shift();
  if (queued) return Promise.resolve(queued);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    waiters.get(socket)?.push((msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
  });
}

async function waitFor(
  socket: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 1000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const msg = await nextMessage(socket, Math.max(20, deadline - Date.now()));
    if (predicate(msg)) return msg;
  }
  throw new Error('timeout');
}

function hostMsg(appId: string, roomId: string, name = 'Arena'): Record<string, unknown> {
  return {
    t: 'host',
    appId,
    hostUserId: `host-${roomId}`.slice(0, 64),
    listing: {
      roomId,
      name,
      mapName: 'Map',
      playerCount: 1,
      botCount: 0,
      maxPlayers: 4,
      worldSeed: 7,
      presetMapId: '',
      isCustomMap: false,
      rules: { scoreLimit: 0 },
      mode: appId,
    },
  };
}

function roomsOf(msg: Record<string, unknown>): Array<Record<string, unknown>> {
  return Array.isArray(msg.rooms) ? msg.rooms as Array<Record<string, unknown>> : [];
}

test('unknown appId is rejected', async () => {
  const handle = await boot();
  await assert.rejects(() => open(handle.port, 'unknown-game'));
  const socket = await open(handle.port);
  send(socket, { t: 'list', appId: 'unknown-game' });
  const msg = await nextMessage(socket);
  assert.equal(msg.t, 'error');
  assert.equal(msg.code, 'rejectedApp');
});

test('same roomId stays isolated between games', async () => {
  const handle = await boot();
  const hostA = await open(handle.port, ALCHEMIST);
  const hostB = await open(handle.port, MAGIC);
  const listA = await open(handle.port, ALCHEMIST);
  const listB = await open(handle.port, MAGIC);
  await nextMessage(listA);
  await nextMessage(listB);

  send(hostA, hostMsg(ALCHEMIST, 'same-room', 'Alpha'));
  const roomsA = await waitFor(listA, (msg) => msg.t === 'rooms' && roomsOf(msg).some((room) => room.roomId === 'same-room'));
  assert.equal(roomsOf(roomsA).length, 1);
  assert.equal(roomsOf(roomsA)[0]?.name, 'Alpha');
  assert.equal(roomsOf(roomsA)[0]?.appId, ALCHEMIST);

  send(hostB, hostMsg(MAGIC, 'same-room', 'Beta'));
  const roomsB = await waitFor(listB, (msg) => msg.t === 'rooms' && roomsOf(msg).some((room) => room.name === 'Beta'));
  assert.equal(roomsOf(roomsB).length, 1);
  assert.equal(roomsOf(roomsB)[0]?.appId, MAGIC);

  send(listA, { t: 'list', appId: ALCHEMIST });
  const onlyA = await waitFor(listA, (msg) => msg.t === 'rooms');
  assert.deepEqual(roomsOf(onlyA).map((room) => room.name), ['Alpha']);

  send(listB, { t: 'list', appId: MAGIC });
  const onlyB = await waitFor(listB, (msg) => msg.t === 'rooms');
  assert.deepEqual(roomsOf(onlyB).map((room) => room.name), ['Beta']);
});

test('foreign host cannot overwrite a room', async () => {
  const handle = await boot();
  const owner = await open(handle.port, ALCHEMIST);
  const other = await open(handle.port, ALCHEMIST);
  const reader = await open(handle.port, ALCHEMIST);
  await nextMessage(reader);
  send(owner, hostMsg(ALCHEMIST, 'owned', 'Owner'));
  await waitFor(reader, (msg) => roomsOf(msg).some((room) => room.name === 'Owner'));
  send(other, hostMsg(ALCHEMIST, 'owned', 'Intruder'));
  send(reader, { t: 'list', appId: ALCHEMIST });
  const listed = await waitFor(reader, (msg) => msg.t === 'rooms');
  assert.equal(roomsOf(listed)[0]?.name, 'Owner');
});

test('room disappears after heartbeat timeout', async () => {
  const handle = await boot({ roomTtlMs: 120 });
  const host = await open(handle.port, ALCHEMIST);
  const reader = await open(handle.port, ALCHEMIST);
  await nextMessage(reader);
  send(host, hostMsg(ALCHEMIST, 'stale'));
  await waitFor(reader, (msg) => roomsOf(msg).some((room) => room.roomId === 'stale'));
  const gone = await waitFor(reader, (msg) => msg.t === 'rooms' && roomsOf(msg).length === 0, 1500);
  assert.equal(roomsOf(gone).length, 0);
});

test('host exit closes only its own game room', async () => {
  const handle = await boot();
  const hostA = await open(handle.port, ALCHEMIST);
  const hostB = await open(handle.port, MAGIC);
  const guestA = await open(handle.port, ALCHEMIST);
  const readerB = await open(handle.port, MAGIC);
  await nextMessage(readerB);
  send(hostA, hostMsg(ALCHEMIST, 'shared'));
  send(hostB, hostMsg(MAGIC, 'shared', 'Magic'));
  await waitFor(readerB, (msg) => roomsOf(msg).some((room) => room.roomId === 'shared'));
  send(guestA, { t: 'join', appId: ALCHEMIST, roomId: 'shared', guestId: 'guest-a' });
  await waitFor(guestA, (msg) => msg.t === 'relayJoined');
  send(hostA, { t: 'unhost', appId: ALCHEMIST });
  const closed = await waitFor(guestA, (msg) => msg.t === 'closed');
  assert.equal(closed.appId, ALCHEMIST);
  send(readerB, { t: 'list', appId: MAGIC });
  const still = await waitFor(readerB, (msg) => msg.t === 'rooms');
  assert.equal(roomsOf(still).some((room) => room.roomId === 'shared'), true);
});

test('pong returns only to the waiting connection of the same game', async () => {
  const handle = await boot();
  const hostA = await open(handle.port, ALCHEMIST);
  const hostB = await open(handle.port, MAGIC);
  const waiter = await open(handle.port, ALCHEMIST);
  const other = await open(handle.port, MAGIC);
  send(hostA, hostMsg(ALCHEMIST, 'ping-room'));
  send(hostB, hostMsg(MAGIC, 'ping-room'));
  await waitFor(hostA, (msg) => msg.t === 'rooms');

  let leaked = false;
  other.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    if (msg.t === 'pongRoom') leaked = true;
  });

  send(waiter, { t: 'pingRoom', appId: ALCHEMIST, roomId: 'ping-room', nonce: 'same-nonce' });
  const ping = await waitFor(hostA, (msg) => msg.t === 'pingRoom');
  assert.equal(ping.nonce, 'same-nonce');
  send(hostB, { t: 'pongRoom', appId: MAGIC, nonce: 'same-nonce' });
  send(hostA, { t: 'pongRoom', appId: ALCHEMIST, nonce: 'same-nonce' });
  const pong = await waitFor(waiter, (msg) => msg.t === 'pongRoom');
  assert.equal(pong.roomId, 'ping-room');
  assert.equal(pong.appId, ALCHEMIST);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(leaked, false);
});

test('relay packets stay inside the room and app', async () => {
  const handle = await boot();
  const hostA = await open(handle.port, ALCHEMIST);
  const hostB = await open(handle.port, MAGIC);
  const guestA = await open(handle.port, ALCHEMIST);
  const guestB = await open(handle.port, MAGIC);
  send(hostA, hostMsg(ALCHEMIST, 'relay-room'));
  send(hostB, hostMsg(MAGIC, 'relay-room'));
  await waitFor(hostA, (msg) => msg.t === 'rooms');
  send(guestA, { t: 'join', appId: ALCHEMIST, roomId: 'relay-room', guestId: 'g1' });
  send(guestB, { t: 'join', appId: MAGIC, roomId: 'relay-room', guestId: 'g1' });
  await waitFor(guestA, (msg) => msg.t === 'relayJoined');
  await waitFor(guestB, (msg) => msg.t === 'relayJoined');

  let foreign = false;
  hostB.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    const wire = msg.wire as { data?: string } | undefined;
    if (msg.t === 'fromGuest' && wire?.data === 'hello-host') foreign = true;
  });
  guestB.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    const wire = msg.wire as { data?: string } | undefined;
    if (msg.t === 'fromHost' && wire?.data === 'hello-guest') foreign = true;
  });

  send(guestA, { t: 'toHost', appId: ALCHEMIST, wire: { kind: 'text', data: 'hello-host' } });
  const fromGuest = await waitFor(hostA, (msg) => msg.t === 'fromGuest');
  assert.deepEqual(fromGuest.wire, { kind: 'text', data: 'hello-host' });

  send(hostA, { t: 'toGuest', appId: ALCHEMIST, guestId: 'g1', wire: { kind: 'text', data: 'hello-guest' } });
  const fromHost = await waitFor(guestA, (msg) => msg.t === 'fromHost');
  assert.deepEqual(fromHost.wire, { kind: 'text', data: 'hello-guest' });

  send(guestB, { t: 'toHost', appId: MAGIC, roomId: 'relay-room', wire: { kind: 'text', data: 'other' } });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(foreign, false);
});

test('room limit of one game does not block another', async () => {
  const handle = await boot({ catalog: catalog({ roomLimit: 1 }) });
  const first = await open(handle.port, ALCHEMIST);
  const second = await open(handle.port, ALCHEMIST);
  const magic = await open(handle.port, MAGIC);
  const reader = await open(handle.port, ALCHEMIST);
  const magicReader = await open(handle.port, MAGIC);
  await nextMessage(reader);
  await nextMessage(magicReader);
  send(first, hostMsg(ALCHEMIST, 'one', 'One'));
  await waitFor(reader, (msg) => roomsOf(msg).some((room) => room.roomId === 'one'));
  send(second, hostMsg(ALCHEMIST, 'two', 'Two'));
  send(magic, hostMsg(MAGIC, 'two', 'Magic'));
  await waitFor(magicReader, (msg) => roomsOf(msg).some((room) => room.roomId === 'two'));
  send(reader, { t: 'list', appId: ALCHEMIST });
  const listed = await waitFor(reader, (msg) => msg.t === 'rooms');
  assert.deepEqual(roomsOf(listed).map((room) => room.roomId), ['one']);
});

test('process room ceiling stops new rooms', async () => {
  const handle = await boot({ processRoomLimit: 1 });
  const first = await open(handle.port, ALCHEMIST);
  const second = await open(handle.port, MAGIC);
  const reader = await open(handle.port, MAGIC);
  await nextMessage(reader);
  send(first, hostMsg(ALCHEMIST, 'ceil'));
  await new Promise((resolve) => setTimeout(resolve, 50));
  send(second, hostMsg(MAGIC, 'ceil'));
  send(reader, { t: 'list', appId: MAGIC });
  const listed = await waitFor(reader, (msg) => msg.t === 'rooms');
  assert.equal(roomsOf(listed).length, 0);
});

test('process connection ceiling rejects extra sockets', async () => {
  const handle = await boot({ processConnectionLimit: 1 });
  await open(handle.port, ALCHEMIST);
  await assert.rejects(() => open(handle.port, MAGIC));
});

test('oversized packet is rejected', async () => {
  const handle = await boot({ catalog: catalog({ maxPacketBytes: 8 }) });
  const host = await open(handle.port, ALCHEMIST);
  const guest = await open(handle.port, ALCHEMIST);
  send(host, hostMsg(ALCHEMIST, 'small'));
  await waitFor(host, (msg) => msg.t === 'rooms');
  send(guest, { t: 'join', appId: ALCHEMIST, roomId: 'small', guestId: 'g1' });
  await waitFor(guest, (msg) => msg.t === 'relayJoined');
  let received = false;
  host.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as Record<string, unknown>;
    if (msg.t === 'fromGuest') received = true;
  });
  send(guest, { t: 'toHost', appId: ALCHEMIST, wire: { kind: 'text', data: 'too-large-packet' } });
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(received, false);
});

test('relay is rejected when the game disallows it', async () => {
  const handle = await boot({ catalog: catalog({}, { relayEnabled: false }) });
  const host = await open(handle.port, MAGIC);
  const guest = await open(handle.port, MAGIC);
  send(host, hostMsg(MAGIC, 'norelay'));
  await waitFor(host, (msg) => msg.t === 'rooms');
  send(guest, { t: 'join', appId: MAGIC, roomId: 'norelay', guestId: 'g1' });
  const closed = await waitFor(guest, (msg) => msg.t === 'closed');
  assert.equal(closed.message, 'relayDisabled');
});

test('room list carries host id and connect data', async () => {
  const handle = await boot();
  const host = await open(handle.port, ALCHEMIST);
  const reader = await open(handle.port, ALCHEMIST);
  await nextMessage(reader);
  const message = hostMsg(ALCHEMIST, 'peer-room');
  message.peerId = 'peer-1';
  message.hostUserId = 'peer-1';
  message.connect = { peerId: 'peer-1' };
  send(host, message);
  const listed = await waitFor(reader, (msg) => roomsOf(msg).some((room) => room.roomId === 'peer-room'));
  const room = roomsOf(listed)[0];
  assert.equal(room?.hostUserId, 'peer-1');
  assert.deepEqual(room?.connect, { peerId: 'peer-1' });
  assert.equal(room?.mode, ALCHEMIST);
});

test('foreign origin is rejected', async () => {
  const handle = await boot();
  await assert.rejects(() => open(handle.port, ALCHEMIST, 'https://example.com'));
});

test('render origin of alchemist is accepted', async () => {
  const handle = await boot({ catalog: defaultCatalog() });
  const socket = await open(handle.port, ALCHEMIST, 'https://alchemist-boom-boom.onrender.com');
  const status = await waitFor(socket, (msg) => msg.t === 'relayStatus');
  assert.equal(status.appId, ALCHEMIST);
  await assert.rejects(() => open(handle.port, MAGIC, 'https://alchemist-boom-boom.onrender.com'));
  await assert.rejects(() => open(handle.port, ALCHEMIST_RU, 'https://alchemist-boom-boom.onrender.com'));
});

test('region pools keep the same roomId apart', async () => {
  const handle = await boot({ catalog: defaultCatalog() });
  const overseas = await request(handle.port, '/host', {
    method: 'POST',
    body: hostMsg(ALCHEMIST, 'same-room', 'World'),
  });
  const russian = await request(handle.port, '/host', {
    method: 'POST',
    origin: YANDEX_ORIGIN,
    body: hostMsg(ALCHEMIST_RU, 'same-room', 'Ru'),
  });
  assert.equal(overseas.status, 200);
  assert.equal(russian.status, 200);

  const worldList = await request(handle.port, `/rooms?appId=${ALCHEMIST}`);
  const ruList = await request(handle.port, `/rooms?appId=${ALCHEMIST_RU}`, { origin: YANDEX_ORIGIN });
  const worldRooms = worldList.body.rooms as Array<Record<string, unknown>>;
  const ruRooms = ruList.body.rooms as Array<Record<string, unknown>>;
  assert.deepEqual(worldRooms.map((room) => room.name), ['World']);
  assert.deepEqual(ruRooms.map((room) => room.name), ['Ru']);

  const crossed = await request(handle.port, `/rooms?appId=${ALCHEMIST}`, { origin: YANDEX_ORIGIN });
  assert.equal(crossed.status, 403);

  const magicRu = await request(handle.port, `/rooms?appId=${MAGIC_RU}`, { origin: YANDEX_ORIGIN });
  assert.equal(magicRu.status, 200);
  assert.deepEqual(magicRu.body.rooms, []);
});

test('password rooms stay marked and can be hidden from the open list', async () => {
  const handle = await boot({ relayAvailable: false });
  const openRoom = hostMsg(ALCHEMIST, 'open-room', 'Open');
  const lockedRoom = hostMsg(ALCHEMIST, 'locked-room', 'Locked');
  (lockedRoom.listing as Record<string, unknown>).hasPassword = true;
  (lockedRoom.listing as Record<string, unknown>).password = 'secret-room';

  const openCreated = await request(handle.port, '/host', { method: 'POST', body: openRoom });
  const lockedCreated = await request(handle.port, '/host', { method: 'POST', body: lockedRoom });
  assert.equal(openCreated.status, 200);
  assert.equal(lockedCreated.status, 200);

  const listed = await request(handle.port, `/rooms?appId=${ALCHEMIST}`);
  const rooms = listed.body.rooms as Array<Record<string, unknown>>;
  const openListed = rooms.find((room) => room.roomId === 'open-room');
  const locked = rooms.find((room) => room.roomId === 'locked-room');
  assert.equal(openListed?.hasPassword, false);
  assert.equal(locked?.hasPassword, true);
  assert.equal(locked?.password, undefined);
  assert.equal((locked?.payload as Record<string, unknown> | undefined)?.password, undefined);

  const openOnly = await request(handle.port, `/rooms?appId=${ALCHEMIST}&hasPassword=false`);
  const openRooms = openOnly.body.rooms as Array<Record<string, unknown>>;
  assert.deepEqual(openRooms.map((room) => room.roomId), ['open-room']);

  const lockedOnly = await request(handle.port, `/rooms?appId=${ALCHEMIST}&hasPassword=true`);
  const lockedRooms = lockedOnly.body.rooms as Array<Record<string, unknown>>;
  assert.deepEqual(lockedRooms.map((room) => room.roomId), ['locked-room']);

  const invalid = await request(handle.port, `/rooms?appId=${ALCHEMIST}&hasPassword=maybe`);
  assert.equal(invalid.status, 400);

  const wsHandle = await boot();
  const wsHostOpen = await open(wsHandle.port, ALCHEMIST);
  const wsHostLocked = await open(wsHandle.port, ALCHEMIST);
  const reader = await open(wsHandle.port, ALCHEMIST);
  await nextMessage(reader);
  send(wsHostOpen, hostMsg(ALCHEMIST, 'open-room', 'Open'));
  const lockedHost = hostMsg(ALCHEMIST, 'locked-room', 'Locked');
  (lockedHost.listing as Record<string, unknown>).hasPassword = true;
  send(wsHostLocked, lockedHost);
  await waitFor(reader, (msg) => msg.t === 'rooms' && roomsOf(msg).length === 2);
  send(reader, { t: 'list', appId: ALCHEMIST, hasPassword: false });
  const wsOpen = await waitFor(reader, (msg) => msg.t === 'rooms' && roomsOf(msg).length === 1 && roomsOf(msg)[0]?.hasPassword === false);
  assert.deepEqual(roomsOf(wsOpen).map((room) => room.roomId), ['open-room']);
});

async function request(
  port: number,
  path: string,
  init: { method?: string; origin?: string; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      origin: init.origin ?? ORIGIN,
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  const body = await response.json() as Record<string, unknown>;
  return { status: response.status, body };
}

test('http listing helps browsers find a host without vps', async () => {
  const handle = await boot({ relayAvailable: false });
  const created = await request(handle.port, '/host', {
    method: 'POST',
    body: hostMsg(ALCHEMIST, 'http-room', 'Http'),
  });
  assert.equal(created.status, 200);
  assert.equal(typeof created.body.hostToken, 'string');
  assert.equal(created.body.relayAvailable, false);

  const listed = await request(handle.port, `/rooms?appId=${ALCHEMIST}`);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.relayAvailable, false);
  assert.equal(listed.body.pingAvailable, false);
  const rooms = listed.body.rooms as Array<Record<string, unknown>>;
  assert.equal(rooms[0]?.roomId, 'http-room');
  assert.equal(rooms[0]?.hostUserId, 'host-http-room');
  assert.equal(rooms[0]?.hostToken, undefined);

  const other = await request(handle.port, `/rooms?appId=${MAGIC}`);
  const otherRooms = other.body.rooms as Array<Record<string, unknown>>;
  assert.equal(otherRooms.length, 0);

  const join = await request(handle.port, '/join', {
    method: 'POST',
    body: { appId: ALCHEMIST, roomId: 'http-room' },
  });
  assert.equal(join.status, 409);
  assert.equal(join.body.message, 'relayUnavailable');

  const foreign = await request(handle.port, '/host', {
    method: 'POST',
    body: { ...hostMsg(ALCHEMIST, 'http-room', 'Stolen'), hostToken: 'nope' },
  });
  assert.equal(foreign.status, 403);

  const removed = await request(handle.port, '/unhost', {
    method: 'POST',
    body: { appId: ALCHEMIST, roomId: 'http-room', hostToken: created.body.hostToken },
  });
  assert.equal(removed.status, 200);
});

test('clients are told when relay mode is unavailable', async () => {
  const handle = await boot({ relayAvailable: false });
  const host = await open(handle.port, ALCHEMIST);
  const guest = await open(handle.port, ALCHEMIST);
  const status = await waitFor(host, (msg) => msg.t === 'relayStatus');
  assert.equal(status.available, false);
  const listed = await waitFor(host, (msg) => msg.t === 'rooms');
  assert.equal(listed.relayAvailable, false);
  send(host, hostMsg(ALCHEMIST, 'direct-only'));
  await waitFor(guest, (msg) => msg.t === 'rooms' && roomsOf(msg).some((room) => room.roomId === 'direct-only'));
  send(guest, { t: 'join', appId: ALCHEMIST, roomId: 'direct-only', guestId: 'g1' });
  const closed = await waitFor(guest, (msg) => msg.t === 'closed');
  assert.equal(closed.message, 'relayUnavailable');
});
