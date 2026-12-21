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
  originHostSuffixes: string[];
  allowLocalOrigins: boolean;
  roomLimit: number;
  guestLimit: number;
  maxPacketBytes: number;
  relayEnabled: boolean;
}

const RU_ORIGIN_HOST_SUFFIXES = [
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

function extraOrigins(name: string): string[] {
  const raw = process.env[name];
  if (!raw) return [];
  return raw.split(',').map((item) => item.trim()).filter((item) => item.length > 0);
}

function pool(record: Omit<AppRecord, 'allowLocalOrigins' | 'relayEnabled'>): AppRecord {
  return {
    ...record,
    allowLocalOrigins: true,
    relayEnabled: true,
  };
}

export function defaultCatalog(): AppRecord[] {
  return [
    pool({
      appId: 'alchemist-boom-boom',
      origins: ['https://alchemist-boom-boom.onrender.com', ...extraOrigins('WEBRTC_ORIGINS_ALCHEMIST')],
      originHostSuffixes: [],
      roomLimit: ALCHEMIST_ROOM_LIMIT,
      guestLimit: ALCHEMIST_GUEST_LIMIT,
      maxPacketBytes: ALCHEMIST_PACKET_LIMIT,
    }),
    pool({
      appId: 'alchemist-boom-boom-ru',
      origins: ['https://webrtc.wp-experiment.ru', ...extraOrigins('WEBRTC_ORIGINS_ALCHEMIST_RU')],
      originHostSuffixes: RU_ORIGIN_HOST_SUFFIXES,
      roomLimit: ALCHEMIST_ROOM_LIMIT,
      guestLimit: ALCHEMIST_GUEST_LIMIT,
      maxPacketBytes: ALCHEMIST_PACKET_LIMIT,
    }),
    pool({
      appId: 'magic-something-other',
      origins: extraOrigins('WEBRTC_ORIGINS_MAGIC'),
      originHostSuffixes: [],
      roomLimit: MAGIC_ROOM_LIMIT,
      guestLimit: MAGIC_GUEST_LIMIT,
      maxPacketBytes: MAGIC_PACKET_LIMIT,
    }),
    pool({
      appId: 'magic-something-other-ru',
      origins: ['https://webrtc.wp-experiment.ru', ...extraOrigins('WEBRTC_ORIGINS_MAGIC_RU')],
      originHostSuffixes: RU_ORIGIN_HOST_SUFFIXES,
      roomLimit: MAGIC_ROOM_LIMIT,
      guestLimit: MAGIC_GUEST_LIMIT,
      maxPacketBytes: MAGIC_PACKET_LIMIT,
    }),
  ];
}

export function findApp(catalog: readonly AppRecord[], appId: string): AppRecord | undefined {
  return catalog.find((app) => app.appId === appId);
}

function hostMatchesSuffix(host: string, suffix: string): boolean {
  const clean = suffix.replace(/^\./, '').toLowerCase();
  if (!clean) return false;
  return host === clean || host.endsWith(`.${clean}`);
}

export function originAllowed(app: AppRecord, origin: string | undefined): boolean {
  if (!origin) return false;
  if (app.origins.includes(origin)) return true;
  try {
    const url = new URL(origin);
    const host = url.hostname.toLowerCase();
    const scheme = url.protocol;
    if (app.allowLocalOrigins) {
      const localHost = host === 'localhost' || host === '127.0.0.1';
      if (localHost && (scheme === 'http:' || scheme === 'https:')) return true;
    }
    if (scheme !== 'https:') return false;
    return (app.originHostSuffixes ?? []).some((suffix) => hostMatchesSuffix(host, suffix));
  } catch {
    return false;
  }
}
