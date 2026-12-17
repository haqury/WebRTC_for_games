import { MAX_LISTING_BYTES, MAX_PAYLOAD_DEPTH } from './config.js';
import { isHostUserId, isRoomId } from './ids.js';

export interface RoomListing {
  roomId: string;
  hostUserId: string;
  name: string;
  mapName: string;
  playerCount: number;
  botCount: number;
  maxPlayers: number;
  worldSeed: number;
  presetMapId: string;
  isCustomMap: boolean;
  rules: unknown;
  payload: Record<string, unknown>;
  connect: unknown;
  hasPassword: boolean;
}

const SHARED = new Set([
  'roomId',
  'name',
  'mapName',
  'playerCount',
  'botCount',
  'maxPlayers',
  'worldSeed',
  'presetMapId',
  'isCustomMap',
  'rules',
  'hostUserId',
  'peerId',
  'appId',
  'pingMs',
  'usesVps',
  'connect',
  'payload',
  'listing',
  'hasPassword',
  'password',
  'passwordHash',
  'passwordSalt',
  'hostToken',
]);

const SECRET_KEYS = new Set(['password', 'passwordHash', 'passwordSalt', 'hostToken']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function safeText(value: unknown, fallback: string, max: number): string {
  if (typeof value !== 'string') return fallback;
  return value.replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function depthOf(value: unknown, depth: number): number {
  if (depth > MAX_PAYLOAD_DEPTH) return depth;
  if (Array.isArray(value)) {
    let max = depth;
    for (const item of value) max = Math.max(max, depthOf(item, depth + 1));
    return max;
  }
  if (!isRecord(value)) return depth;
  let max = depth;
  for (const item of Object.values(value)) max = Math.max(max, depthOf(item, depth + 1));
  return max;
}

function cloneJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

function readPayload(source: Record<string, unknown>): Record<string, unknown> | null {
  const payload: Record<string, unknown> = {};
  if (isRecord(source.payload)) {
    for (const [key, value] of Object.entries(source.payload)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype' || SECRET_KEYS.has(key)) continue;
      payload[key] = value;
    }
  }
  for (const [key, value] of Object.entries(source)) {
    if (SHARED.has(key)) continue;
    if (key === '__proto__' || key === 'constructor' || key === 'prototype' || SECRET_KEYS.has(key)) continue;
    payload[key] = value;
  }
  if (depthOf(payload, 1) > MAX_PAYLOAD_DEPTH) return null;
  try {
    const encoded = JSON.stringify(payload);
    if (byteLength(encoded) > MAX_LISTING_BYTES) return null;
    const cloned = cloneJson(payload);
    return isRecord(cloned) ? cloned : null;
  } catch {
    return null;
  }
}

function readConnect(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'string') return value.slice(0, 256);
  if (!isRecord(value) && !Array.isArray(value)) return null;
  if (depthOf(value, 1) > MAX_PAYLOAD_DEPTH) return null;
  try {
    const encoded = JSON.stringify(value);
    if (byteLength(encoded) > 2048) return null;
    return cloneJson(value);
  } catch {
    return null;
  }
}

function readRules(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return null;
  if (depthOf(value, 1) > MAX_PAYLOAD_DEPTH) return null;
  try {
    const encoded = JSON.stringify(value);
    if (byteLength(encoded) > 4096) return null;
    return cloneJson(value);
  } catch {
    return null;
  }
}

export function readListing(msg: Record<string, unknown>): RoomListing | null {
  const listing = isRecord(msg.listing) ? msg.listing : msg;
  try {
    if (byteLength(JSON.stringify(listing)) > MAX_LISTING_BYTES) return null;
  } catch {
    return null;
  }
  const roomId = listing.roomId ?? msg.roomId;
  const hostUserId = msg.hostUserId ?? msg.peerId ?? listing.hostUserId ?? listing.peerId;
  if (!isRoomId(roomId) || !isHostUserId(hostUserId)) return null;
  const payload = readPayload(listing);
  if (!payload) return null;
  const maxPlayers = clampInt(listing.maxPlayers, 1, 32, 8);
  const connectSource = msg.connect ?? listing.connect;
  const connect = readConnect(connectSource);
  if (connectSource !== undefined && connect === null && connectSource !== null) return null;
  return {
    roomId,
    hostUserId,
    name: safeText(listing.name, '', 64),
    mapName: safeText(listing.mapName, '', 64),
    playerCount: clampInt(listing.playerCount, 0, maxPlayers, 0),
    botCount: clampInt(listing.botCount, 0, 32, 0),
    maxPlayers,
    worldSeed: clampInt(listing.worldSeed, 0, 99999999, 0),
    presetMapId: safeText(listing.presetMapId, '', 64),
    isCustomMap: listing.isCustomMap === true,
    rules: readRules(listing.rules),
    payload,
    connect,
    hasPassword: readHasPassword(msg, listing, payload),
  };
}

function nonemptySecret(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0;
}

function readHasPassword(
  msg: Record<string, unknown>,
  listing: Record<string, unknown>,
  payload: Record<string, unknown>,
): boolean {
  if (listing.hasPassword === true || msg.hasPassword === true || payload.hasPassword === true) return true;
  return nonemptySecret(listing.password) || nonemptySecret(msg.password);
}

export function readHasPasswordFilter(value: unknown): boolean | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return null;
}

export function roomHasPassword(room: { hasPassword?: unknown; payload?: unknown }): boolean {
  if (room.hasPassword === true) return true;
  return isRecord(room.payload) && room.payload.hasPassword === true;
}

export interface WirePacket {
  kind: 'text' | 'bin';
  data: string;
}

export function readWire(value: unknown, maxPacketBytes: number): WirePacket | null {
  if (!isRecord(value)) return null;
  if (value.kind !== 'text' && value.kind !== 'bin') return null;
  if (typeof value.data !== 'string') return null;
  if (value.kind === 'text') {
    if (byteLength(value.data) > maxPacketBytes) return null;
    return { kind: 'text', data: value.data };
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value.data) || value.data.length % 4 !== 0) return null;
  const decoded = Buffer.from(value.data, 'base64');
  if (decoded.length > maxPacketBytes) return null;
  if (decoded.toString('base64') !== value.data) return null;
  return { kind: 'bin', data: value.data };
}

export function wireTooLarge(value: unknown, maxPacketBytes: number): boolean {
  if (!isRecord(value) || typeof value.data !== 'string') return false;
  if (value.kind === 'text') return byteLength(value.data) > maxPacketBytes;
  if (value.kind !== 'bin') return false;
  return Buffer.from(value.data, 'base64').length > maxPacketBytes;
}
