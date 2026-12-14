import {
  ALCHEMIST_GUEST_LIMIT,
  ALCHEMIST_PACKET_LIMIT,
  ALCHEMIST_ROOM_LIMIT,
  MAGIC_GUEST_LIMIT,
  MAGIC_PACKET_LIMIT,
  MAGIC_ROOM_LIMIT,
} from './config.js';

export interface AppRecord {
  appId: string;
  origins: string[];
  allowLocalOrigins: boolean;
  roomLimit: number;
  guestLimit: number;
  maxPacketBytes: number;
  relayEnabled: boolean;
}

function extraOrigins(name: string): string[] {
  const raw = process.env[name];
  if (!raw) return [];
  return raw.split(',').map((item) => item.trim()).filter((item) => item.length > 0);
}

export function defaultCatalog(): AppRecord[] {
  return [
    {
      appId: 'alchemist-boom-boom',
      origins: ['https://alchemist-boom-boom.onrender.com', ...extraOrigins('WEBRTC_ORIGINS_ALCHEMIST')],
      allowLocalOrigins: true,
      roomLimit: ALCHEMIST_ROOM_LIMIT,
      guestLimit: ALCHEMIST_GUEST_LIMIT,
      maxPacketBytes: ALCHEMIST_PACKET_LIMIT,
      relayEnabled: true,
    },
    {
      appId: 'magic-something-other',
      origins: extraOrigins('WEBRTC_ORIGINS_MAGIC'),
      allowLocalOrigins: true,
      roomLimit: MAGIC_ROOM_LIMIT,
      guestLimit: MAGIC_GUEST_LIMIT,
      maxPacketBytes: MAGIC_PACKET_LIMIT,
      relayEnabled: true,
    },
  ];
}

export function findApp(catalog: readonly AppRecord[], appId: string): AppRecord | undefined {
  return catalog.find((app) => app.appId === appId);
}

export function originAllowed(app: AppRecord, origin: string | undefined): boolean {
  if (!origin) return false;
  if (app.origins.includes(origin)) return true;
  if (!app.allowLocalOrigins) return false;
  try {
    const url = new URL(origin);
    const localHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return localHost && (url.protocol === 'http:' || url.protocol === 'https:');
  } catch {
    return false;
  }
}
