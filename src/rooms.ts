import type { AppRecord } from './catalog.js';
import { roomKey } from './ids.js';
import type { RoomListing } from './validate.js';

export interface DirectoryClient {
  id: string;
  appId: string | null;
  hostRoomId: string | null;
  guestRoomId: string | null;
  guestId: string | null;
  lastSeenAt: number;
  send: (payload: unknown) => void;
  close: () => void;
  bufferedAmount: () => number;
}

export interface HostedRoom {
  appId: string;
  host: DirectoryClient;
  listing: RoomListing;
  guests: Map<string, DirectoryClient>;
  updatedAt: number;
}

export interface RoomView {
  appId: string;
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
  [key: string]: unknown;
}

export class RoomRegistry {
  private readonly rooms = new Map<string, HostedRoom>();

  public constructor(
    private readonly catalog: readonly AppRecord[],
    private readonly processRoomLimit: number,
    private readonly now: () => number,
  ) {}

  public size(): number {
    return this.rooms.size;
  }

  public count(appId: string): number {
    let total = 0;
    for (const room of this.rooms.values()) {
      if (room.appId === appId) total += 1;
    }
    return total;
  }

  public get(appId: string, roomId: string): HostedRoom | undefined {
    return this.rooms.get(roomKey(appId, roomId));
  }

  public views(appId: string, hasPassword?: boolean): RoomView[] {
    const list: RoomView[] = [];
    for (const room of this.rooms.values()) {
      if (room.appId !== appId) continue;
      const view = toView(room);
      if (hasPassword !== undefined && view.hasPassword !== hasPassword) continue;
      list.push(view);
    }
    return list;
  }

  public publish(client: DirectoryClient, app: AppRecord, listing: RoomListing): 'ok' | 'full' | 'taken' | 'limit' {
    if (!client.appId) return 'taken';
    const key = roomKey(client.appId, listing.roomId);
    const existing = this.rooms.get(key);
    if (existing && existing.host !== client) return 'taken';
    if (!existing && this.count(client.appId) >= app.roomLimit) return 'limit';
    if (!existing && this.rooms.size >= this.processRoomLimit) return 'full';
    if (client.hostRoomId && client.hostRoomId !== listing.roomId) this.dropHost(client);
    client.hostRoomId = listing.roomId;
    if (existing) {
      existing.listing = listing;
      existing.updatedAt = this.now();
      return 'ok';
    }
    this.rooms.set(key, {
      appId: client.appId,
      host: client,
      listing,
      guests: new Map(),
      updatedAt: this.now(),
    });
    return 'ok';
  }

  public dropGuest(client: DirectoryClient, notifyHost: boolean): void {
    const roomId = client.guestRoomId;
    const guestId = client.guestId;
    const appId = client.appId;
    client.guestRoomId = null;
    client.guestId = null;
    if (!roomId || !guestId || !appId) return;
    const room = this.rooms.get(roomKey(appId, roomId));
    if (!room) return;
    if (room.guests.get(guestId) === client) room.guests.delete(guestId);
    if (notifyHost) room.host.send({ t: 'guestLeft', appId, guestId });
  }

  public dropHost(client: DirectoryClient): HostedRoom | undefined {
    const roomId = client.hostRoomId;
    const appId = client.appId;
    client.hostRoomId = null;
    if (!roomId || !appId) return undefined;
    const key = roomKey(appId, roomId);
    const room = this.rooms.get(key);
    if (!room || room.host !== client) return undefined;
    this.rooms.delete(key);
    for (const guest of room.guests.values()) {
      guest.guestRoomId = null;
      guest.guestId = null;
      guest.send({ t: 'closed', appId, message: 'hostLeft' });
    }
    room.guests.clear();
    return room;
  }

  public expire(ttlMs: number): string[] {
    const now = this.now();
    const changed = new Set<string>();
    for (const room of [...this.rooms.values()]) {
      if (now - room.updatedAt <= ttlMs) continue;
      this.dropHost(room.host);
      changed.add(room.appId);
    }
    return [...changed];
  }
}

export function toView(room: HostedRoom): RoomView {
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
    hasPassword: listing.hasPassword === true || listing.payload.hasPassword === true,
  };
}
