import { join } from 'node:path';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import { defaultCatalog, findApp, originAllowed, type AppRecord } from './catalog.js';
import {
  CONTROL_LIMIT_PER_SEC,
  DEFAULT_HOST,
  DEFAULT_PORT,
  HEALTH_PATH,
  IDLE_MS,
  MAX_BUFFERED_BYTES,
  MAX_FRAME_BYTES,
  PING_TTL_MS,
  PROCESS_CONNECTION_LIMIT,
  PROCESS_ROOM_LIMIT,
  RELAY_LIMIT_PER_SEC,
  ROOM_TTL_MS,
  SWEEP_MS,
  WS_PATH,
} from './config.js';
import { isAppId, isGuestId, isNonce, isRoomId } from './ids.js';
import { consoleLogger, type Logger } from './log.js';
import { RoomRegistry, type DirectoryClient } from './rooms.js';
import { readHasPasswordFilter, readListing, readWire, wireTooLarge } from './validate.js';
import { FileRoomStore } from './fileStore.js';
import { handleDirectoryHttp } from './httpDirectory.js';

export interface DirectoryOptions {
  catalog?: AppRecord[];
  port?: number;
  host?: string;
  roomTtlMs?: number;
  idleMs?: number;
  sweepMs?: number;
  pingTtlMs?: number;
  processRoomLimit?: number;
  processConnectionLimit?: number;
  logger?: Logger;
  now?: () => number;
  relayAvailable?: boolean;
  dataDir?: string;
}

interface LiveClient extends DirectoryClient {
  ws: WebSocket;
  origin: string;
  controlWindow: number;
  controlCount: number;
  relayWindow: number;
  relayCount: number;
  relayNotified: boolean;
}

interface PendingPing {
  appId: string;
  roomId: string;
  nonce: string;
  waiter: LiveClient;
  expiresAt: number;
}

export interface DirectoryHandle {
  server: Server;
  port: number;
  close: () => Promise<void>;
}

function rawText(raw: RawData): string {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf8');
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString('utf8');
  return Buffer.from(raw).toString('utf8');
}

function readMessage(raw: RawData): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(rawText(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function requestUrl(req: IncomingMessage): URL {
  return new URL(req.url ?? '/', 'http://directory.local');
}

function relayEnabledByEnv(): boolean {
  const raw = process.env.WEBRTC_RELAY_ENABLED;
  return raw === '1' || raw === 'true';
}

export function startDirectory(options: DirectoryOptions = {}): Promise<DirectoryHandle> {
  const catalog = options.catalog ?? defaultCatalog();
  const roomTtlMs = options.roomTtlMs ?? ROOM_TTL_MS;
  const idleMs = options.idleMs ?? IDLE_MS;
  const sweepMs = options.sweepMs ?? SWEEP_MS;
  const pingTtlMs = options.pingTtlMs ?? PING_TTL_MS;
  const processRoomLimit = options.processRoomLimit ?? PROCESS_ROOM_LIMIT;
  const processConnectionLimit = options.processConnectionLimit ?? PROCESS_CONNECTION_LIMIT;
  const logger = options.logger ?? consoleLogger;
  const now = options.now ?? (() => Date.now());
  const relayAvailable = options.relayAvailable ?? relayEnabledByEnv();
  const dataDir = options.dataDir ?? process.env.WEBRTC_DATA_DIR ?? join(process.cwd(), 'data');
  const fileStore = new FileRoomStore(dataDir, processRoomLimit, now, roomTtlMs);

  const registry = new RoomRegistry(catalog, processRoomLimit, now);
  const clients = new Set<LiveClient>();
  const pending = new Map<string, PendingPing[]>();
  let nextId = 1;

  const server = createServer((req, res) => {
    const url = requestUrl(req);
    if (req.method === 'GET' && url.pathname === HEALTH_PATH) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    void handleDirectoryHttp(req, res, url, catalog, fileStore, relayAvailable).then((handled) => {
      if (handled || res.headersSent) return;
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'notFound' }));
    }).catch(() => {
      if (res.headersSent) return;
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'server' }));
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });

  const send = (client: LiveClient, payload: unknown): void => {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      logger({ appId: client.appId ?? undefined, reason: 'slowConsumer' });
      client.ws.close();
      return;
    }
    client.ws.send(JSON.stringify(payload));
  };

  const relayOpen = (app: AppRecord): boolean => relayAvailable && app.relayEnabled;

  const roomsMessage = (app: AppRecord, hasPassword?: boolean): Record<string, unknown> => ({
    t: 'rooms',
    appId: app.appId,
    rooms: registry.views(app.appId, hasPassword),
    relayAvailable: relayOpen(app),
  });

  const notifyRelay = (client: LiveClient, app: AppRecord): void => {
    client.relayNotified = true;
    send(client, { t: 'relayStatus', appId: app.appId, available: relayOpen(app) });
  };

  const broadcast = (appId: string): void => {
    const app = findApp(catalog, appId);
    if (!app) return;
    const message = roomsMessage(app);
    for (const client of clients) {
      if (client.appId === appId) send(client, message);
    }
  };

  const dropPendingFor = (client: LiveClient): void => {
    for (const [key, list] of pending) {
      const next = list.filter((item) => item.waiter !== client);
      if (next.length === 0) pending.delete(key);
      else pending.set(key, next);
    }
  };

  const bindApp = (client: LiveClient, appId: string): AppRecord | undefined => {
    if (!isAppId(appId)) return undefined;
    const app = findApp(catalog, appId);
    if (!app) return undefined;
    if (!originAllowed(app, client.origin)) return undefined;
    if (client.appId && client.appId !== appId) return undefined;
    client.appId = appId;
    return app;
  };

  const rateOk = (client: LiveClient, kind: 'control' | 'relay'): boolean => {
    const stamp = now();
    if (kind === 'control') {
      if (stamp - client.controlWindow >= 1000) {
        client.controlWindow = stamp;
        client.controlCount = 0;
      }
      client.controlCount += 1;
      return client.controlCount <= CONTROL_LIMIT_PER_SEC;
    }
    if (stamp - client.relayWindow >= 1000) {
      client.relayWindow = stamp;
      client.relayCount = 0;
    }
    client.relayCount += 1;
    return client.relayCount <= RELAY_LIMIT_PER_SEC;
  };

  const handleHost = (client: LiveClient, app: AppRecord, msg: Record<string, unknown>): void => {
    const listing = readListing(msg);
    if (!listing || !client.appId) {
      logger({ appId: app.appId, type: 'host', reason: 'invalid' });
      return;
    }
    if (client.guestRoomId) registry.dropGuest(client, true);
    const result = registry.publish(client, app, listing);
    if (result !== 'ok') {
      logger({ appId: app.appId, type: 'host', reason: result });
      return;
    }
    broadcast(app.appId);
  };

  const handleJoin = (client: LiveClient, app: AppRecord, msg: Record<string, unknown>): void => {
    if (!relayAvailable) {
      send(client, { t: 'relayStatus', appId: app.appId, available: false });
      send(client, { t: 'closed', appId: app.appId, message: 'relayUnavailable' });
      return;
    }
    if (!app.relayEnabled) {
      send(client, { t: 'relayStatus', appId: app.appId, available: false });
      send(client, { t: 'closed', appId: app.appId, message: 'relayDisabled' });
      return;
    }
    if (!isRoomId(msg.roomId) || !isGuestId(msg.guestId) || !client.appId) return;
    if (client.hostRoomId) return;
    const room = registry.get(client.appId, msg.roomId);
    if (!room) {
      send(client, { t: 'closed', appId: app.appId, message: 'roomNotFound' });
      return;
    }
    if (room.host === client) return;
    const maxGuests = Math.min(app.guestLimit, room.listing.maxPlayers);
    if (room.guests.size >= maxGuests && !room.guests.has(msg.guestId)) {
      send(client, { t: 'closed', appId: app.appId, message: 'roomFull' });
      return;
    }
    if (client.guestRoomId) registry.dropGuest(client, true);
    const previous = room.guests.get(msg.guestId);
    if (previous && previous !== client) registry.dropGuest(previous, true);
    client.guestRoomId = msg.roomId;
    client.guestId = msg.guestId;
    room.guests.set(msg.guestId, client);
    send(client, { t: 'relayJoined', appId: app.appId, roomId: msg.roomId });
  };

  const handlePing = (client: LiveClient, app: AppRecord, msg: Record<string, unknown>): void => {
    if (!isRoomId(msg.roomId) || !isNonce(msg.nonce) || !client.appId) return;
    const room = registry.get(client.appId, msg.roomId);
    if (!room || room.host === client) return;
    const key = `${client.id}:${msg.nonce}`;
    const list = pending.get(key) ?? [];
    list.push({
      appId: client.appId,
      roomId: msg.roomId,
      nonce: msg.nonce,
      waiter: client,
      expiresAt: now() + pingTtlMs,
    });
    pending.set(key, list);
    room.host.send({ t: 'pingRoom', appId: app.appId, nonce: msg.nonce, roomId: msg.roomId });
  };

  const handlePong = (client: LiveClient, app: AppRecord, msg: Record<string, unknown>): void => {
    if (!isNonce(msg.nonce) || !client.hostRoomId || !client.appId) return;
    const room = registry.get(client.appId, client.hostRoomId);
    if (!room || room.host !== client) return;
    const stamp = now();
    for (const [key, list] of pending) {
      const index = list.findIndex((item) => (
        item.nonce === msg.nonce
        && item.appId === client.appId
        && item.roomId === client.hostRoomId
        && item.expiresAt >= stamp
      ));
      if (index < 0) continue;
      const match = list[index];
      if (!match) continue;
      list.splice(index, 1);
      if (list.length === 0) pending.delete(key);
      match.waiter.send({ t: 'pongRoom', appId: app.appId, nonce: msg.nonce, roomId: client.hostRoomId });
      return;
    }
  };

  const handlePacket = (client: LiveClient, app: AppRecord, msg: Record<string, unknown>): void => {
    if (!relayAvailable || !app.relayEnabled || !client.appId) return;
    if (msg.t === 'toHost') {
      if (wireTooLarge(msg.wire, app.maxPacketBytes)) {
        logger({ appId: app.appId, type: 'toHost', reason: 'packetLimit' });
        return;
      }
      const wire = readWire(msg.wire, app.maxPacketBytes);
      if (!wire || !client.guestRoomId || !client.guestId) return;
      const room = registry.get(client.appId, client.guestRoomId);
      if (!room || room.guests.get(client.guestId) !== client) return;
      room.host.send({ t: 'fromGuest', appId: app.appId, guestId: client.guestId, wire });
      return;
    }
    if (msg.t !== 'toGuest' || !client.hostRoomId || !isGuestId(msg.guestId)) return;
    if (wireTooLarge(msg.wire, app.maxPacketBytes)) {
      logger({ appId: app.appId, type: 'toGuest', reason: 'packetLimit' });
      return;
    }
    const wire = readWire(msg.wire, app.maxPacketBytes);
    if (!wire) return;
    const room = registry.get(client.appId, client.hostRoomId);
    if (!room || room.host !== client) return;
    const guest = room.guests.get(msg.guestId);
    if (guest) guest.send({ t: 'fromHost', appId: app.appId, wire });
  };

  const onMessage = (client: LiveClient, raw: RawData): void => {
    client.lastSeenAt = now();
    const msg = readMessage(raw);
    if (!msg || typeof msg.t !== 'string') {
      logger({ appId: client.appId ?? undefined, reason: 'badMessage' });
      return;
    }
    if (typeof msg.appId !== 'string') {
      logger({ type: msg.t, reason: 'missingAppId' });
      return;
    }
    const app = bindApp(client, msg.appId);
    if (app && !client.relayNotified) notifyRelay(client, app);
    if (!app || !client.appId) {
      logger({ appId: msg.appId, type: msg.t, reason: 'rejectedApp' });
      send(client, { t: 'error', code: 'rejectedApp' });
      return;
    }
    const control = msg.t === 'list' || msg.t === 'host' || msg.t === 'pingRoom' || msg.t === 'join';
    const relay = msg.t === 'toHost' || msg.t === 'toGuest';
    if ((control && !rateOk(client, 'control')) || (relay && !rateOk(client, 'relay'))) {
      logger({ appId: app.appId, type: msg.t, reason: 'rateLimited' });
      send(client, { t: 'error', appId: app.appId, code: 'rateLimited' });
      return;
    }
    if (msg.t === 'list') {
      const hasPassword = readHasPasswordFilter(msg.hasPassword);
      if (hasPassword === null) {
        logger({ appId: app.appId, type: msg.t, reason: 'invalid' });
        send(client, { t: 'error', appId: app.appId, code: 'invalid' });
        return;
      }
      notifyRelay(client, app);
      send(client, roomsMessage(app, hasPassword));
    }
    else if (msg.t === 'host') handleHost(client, app, msg);
    else if (msg.t === 'unhost') {
      registry.dropHost(client);
      broadcast(app.appId);
    } else if (msg.t === 'join') handleJoin(client, app, msg);
    else if (msg.t === 'leave') registry.dropGuest(client, true);
    else if (msg.t === 'toHost' || msg.t === 'toGuest') handlePacket(client, app, msg);
    else if (msg.t === 'pingRoom') handlePing(client, app, msg);
    else if (msg.t === 'pongRoom') handlePong(client, app, msg);
    else logger({ appId: app.appId, type: msg.t, reason: 'unknownType' });
  };

  server.on('upgrade', (req, socket, head) => {
    const url = requestUrl(req);
    if (url.pathname !== WS_PATH) {
      socket.destroy();
      return;
    }
    if (clients.size >= processConnectionLimit) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const originHeader = req.headers.origin;
    const origin = typeof originHeader === 'string' ? originHeader : '';
    const queryApp = url.searchParams.get('appId');
    if (queryApp) {
      const app = isAppId(queryApp) ? findApp(catalog, queryApp) : undefined;
      if (!app || !originAllowed(app, origin)) {
        logger({ appId: queryApp, reason: 'rejectedUpgrade' });
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    } else {
      const allowedSomewhere = catalog.some((app) => originAllowed(app, origin));
      if (!allowedSomewhere) {
        logger({ reason: 'rejectedOrigin' });
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const client: LiveClient = {
        id: String(nextId++),
        appId: null,
        hostRoomId: null,
        guestRoomId: null,
        guestId: null,
        lastSeenAt: now(),
        ws,
        origin,
        controlWindow: now(),
        controlCount: 0,
        relayWindow: now(),
        relayCount: 0,
        relayNotified: false,
        send: (payload) => send(client, payload),
        close: () => ws.close(),
        bufferedAmount: () => ws.bufferedAmount,
      };
      clients.add(client);
      if (queryApp) {
        const app = bindApp(client, queryApp);
        if (app) {
          notifyRelay(client, app);
          send(client, roomsMessage(app));
        }
      }
      ws.on('message', (raw) => {
        try {
          onMessage(client, raw);
        } catch {
          logger({ appId: client.appId ?? undefined, reason: 'handlerError' });
        }
      });
      ws.on('close', () => {
        clients.delete(client);
        dropPendingFor(client);
        const appId = client.appId;
        registry.dropGuest(client, true);
        const dropped = registry.dropHost(client);
        if (dropped && appId) broadcast(appId);
      });
    });
  });

  const sweep = setInterval(() => {
    const stamp = now();
    for (const client of clients) {
      if (stamp - client.lastSeenAt > idleMs) client.ws.close();
    }
    for (const [key, list] of pending) {
      const next = list.filter((item) => item.expiresAt >= stamp);
      if (next.length === 0) pending.delete(key);
      else pending.set(key, next);
    }
    const changed = registry.expire(roomTtlMs);
    for (const appId of changed) broadcast(appId);
  }, sweepMs);

  const port = options.port ?? Number(process.env.PORT ?? DEFAULT_PORT);
  const host = options.host ?? process.env.HOST ?? DEFAULT_HOST;

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const bound = typeof address === 'object' && address ? address.port : port;
      resolve({
        server,
        port: bound,
        close: () => new Promise((done, fail) => {
          clearInterval(sweep);
          for (const client of clients) client.ws.close();
          wss.close();
          server.close((error) => {
            if (error) fail(error);
            else done();
          });
        }),
      });
    });
  });
}
