import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { AppRecord } from './catalog.js';
import { roomKey } from './ids.js';
import type { RoomView } from './rooms.js';
import { roomHasPassword, type RoomListing } from './validate.js';

interface StoredRoom {
  appId: string;
  listing: RoomListing;
  hostToken: string;
  updatedAt: number;
}

interface StoreFile {
  rooms: StoredRoom[];
}

export class FileRoomStore {
  public constructor(
    private readonly dir: string,
    private readonly processRoomLimit: number,
    private readonly now: () => number,
    private readonly ttlMs: number,
  ) {
    mkdirSync(this.dir, { recursive: true });
  }

  public list(appId: string, hasPassword?: boolean): RoomView[] {
    return this.withLock((rooms) => rooms
      .filter((room) => room.appId === appId)
      .map(toStoredView)
      .filter((room) => hasPassword === undefined || room.hasPassword === hasPassword));
  }

  public publish(
    app: AppRecord,
    listing: RoomListing,
    hostToken: string | undefined,
  ): { status: 'ok'; hostToken: string } | { status: 'taken' | 'limit' | 'full' | 'forbidden' } {
    return this.withLock((rooms) => {
      const key = roomKey(app.appId, listing.roomId);
      const index = rooms.findIndex((room) => roomKey(room.appId, room.listing.roomId) === key);
      const existing = index >= 0 ? rooms[index] : undefined;
      if (existing) {
        if (!hostToken || existing.hostToken !== hostToken) return { status: 'forbidden' as const };
        existing.listing = listing;
        existing.updatedAt = this.now();
        return { status: 'ok' as const, hostToken: existing.hostToken };
      }
      const appCount = rooms.filter((room) => room.appId === app.appId).length;
      if (appCount >= app.roomLimit) return { status: 'limit' as const };
      if (rooms.length >= this.processRoomLimit) return { status: 'full' as const };
      const token = randomBytes(16).toString('hex');
      rooms.push({ appId: app.appId, listing, hostToken: token, updatedAt: this.now() });
      return { status: 'ok' as const, hostToken: token };
    });
  }

  public unhost(appId: string, roomId: string, hostToken: string): boolean {
    return this.withLock((rooms) => {
      const index = rooms.findIndex((room) => room.appId === appId && room.listing.roomId === roomId);
      const existing = index >= 0 ? rooms[index] : undefined;
      if (!existing || existing.hostToken !== hostToken) return false;
      rooms.splice(index, 1);
      return true;
    });
  }

  private withLock<T>(fn: (rooms: StoredRoom[]) => T): T {
    const lock = join(this.dir, 'rooms.lock');
    const started = Date.now();
    while (true) {
      try {
        mkdirSync(lock);
        break;
      } catch {
        if (Date.now() - started > 2000) throw new Error('lock');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
    try {
      const rooms = this.read().filter((room) => this.now() - room.updatedAt <= this.ttlMs);
      const result = fn(rooms);
      this.write(rooms);
      return result;
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }

  private read(): StoredRoom[] {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(this.dir, 'rooms.json'), 'utf8'));
      if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as StoreFile).rooms)) return [];
      return (parsed as StoreFile).rooms;
    } catch {
      return [];
    }
  }

  private write(rooms: StoredRoom[]): void {
    const target = join(this.dir, 'rooms.json');
    const temp = join(this.dir, `rooms.${process.pid}.tmp`);
    writeFileSync(temp, JSON.stringify({ rooms }));
    renameSync(temp, target);
  }
}

function toStoredView(room: StoredRoom): RoomView {
  const listing = room.listing;
  return {
    ...listing.payload,
    appId: room.appId,
    roomId: listing.roomId,
    hostUserId: listing.hostUserId,
    name: listing.name,
    mapName: listing.mapName,
    playerCount: listing.playerCount,
    botCount: listing.botCount,
    maxPlayers: listing.maxPlayers,
    worldSeed: listing.worldSeed,
    presetMapId: listing.presetMapId,
    isCustomMap: listing.isCustomMap,
    rules: listing.rules,
    payload: listing.payload,
    connect: listing.connect,
    hasPassword: listing.hasPassword === true || roomHasPassword({ payload: listing.payload }),
  };
}
