import type { IncomingMessage, ServerResponse } from 'node:http';
import { findApp, originAllowed, type AppRecord } from './catalog.js';
import { FileRoomStore } from './fileStore.js';
import { isAppId, isRoomId } from './ids.js';
import { MAX_LISTING_BYTES } from './config.js';
import { readHasPasswordFilter, readListing } from './validate.js';

const BODY_LIMIT = MAX_LISTING_BYTES + 4096;

function originOf(req: IncomingMessage): string {
  return typeof req.headers.origin === 'string' ? req.headers.origin : '';
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'Origin',
  };
}

function send(res: ServerResponse, status: number, body: unknown, origin: string): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...corsHeaders(origin),
  });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) resolve(null);
        else resolve(parsed as Record<string, unknown>);
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function appForOrigin(catalog: readonly AppRecord[], appId: unknown, origin: string): AppRecord | undefined {
  if (!isAppId(appId)) return undefined;
  const app = findApp(catalog, appId);
  if (!app || !originAllowed(app, origin)) return undefined;
  return app;
}

export async function handleDirectoryHttp(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  catalog: readonly AppRecord[],
  store: FileRoomStore,
  relayAvailable: boolean,
): Promise<boolean> {
  const path = url.pathname;
  if (path !== '/rooms' && path !== '/host' && path !== '/unhost' && path !== '/join' && path !== '/relay-status') {
    return false;
  }
  const origin = originOf(req);
  if (req.method === 'OPTIONS') {
    const allowed = catalog.some((app) => originAllowed(app, origin));
    if (!allowed) {
      send(res, 403, { error: 'origin' }, origin);
      return true;
    }
    res.writeHead(204, corsHeaders(origin));
    res.end();
    return true;
  }

  if (req.method === 'GET' && (path === '/rooms' || path === '/relay-status')) {
    const app = appForOrigin(catalog, url.searchParams.get('appId'), origin);
    if (!app) {
      send(res, 403, { error: 'rejectedApp' }, origin);
      return true;
    }
    const available = relayAvailable && app.relayEnabled;
    if (path === '/relay-status') {
      send(res, 200, { appId: app.appId, available, reason: available ? null : 'relayUnavailable' }, origin);
      return true;
    }
    const hasPassword = readHasPasswordFilter(url.searchParams.get('hasPassword'));
    if (hasPassword === null) {
      send(res, 400, { error: 'invalid' }, origin);
      return true;
    }
    send(res, 200, {
      appId: app.appId,
      rooms: store.list(app.appId, hasPassword),
      relayAvailable: available,
      pingAvailable: false,
    }, origin);
    return true;
  }

  if (req.method !== 'POST') {
    send(res, 405, { error: 'method' }, origin);
    return true;
  }

  const body = await readBody(req);
  if (!body) {
    send(res, 400, { error: 'badRequest' }, origin);
    return true;
  }
  const app = appForOrigin(catalog, body.appId, origin);
  if (!app) {
    send(res, 403, { error: 'rejectedApp' }, origin);
    return true;
  }
  const available = relayAvailable && app.relayEnabled;

  if (path === '/join') {
    send(res, 409, {
      appId: app.appId,
      available: false,
      message: 'relayUnavailable',
      relayAvailable: available,
    }, origin);
    return true;
  }

  if (path === '/host') {
    const listing = readListing(body);
    if (!listing) {
      send(res, 400, { error: 'invalid' }, origin);
      return true;
    }
    const token = typeof body.hostToken === 'string' ? body.hostToken : undefined;
    const result = store.publish(app, listing, token);
    if (result.status !== 'ok') {
      send(res, result.status === 'forbidden' ? 403 : 429, { error: result.status }, origin);
      return true;
    }
    send(res, 200, {
      ok: true,
      hostToken: result.hostToken,
      relayAvailable: available,
      pingAvailable: false,
    }, origin);
    return true;
  }

  if (path === '/unhost') {
    if (!isRoomId(body.roomId) || typeof body.hostToken !== 'string') {
      send(res, 400, { error: 'invalid' }, origin);
      return true;
    }
    const removed = store.unhost(app.appId, body.roomId, body.hostToken);
    if (!removed) {
      send(res, 403, { error: 'forbidden' }, origin);
      return true;
    }
    send(res, 200, { ok: true }, origin);
    return true;
  }

  return false;
}
