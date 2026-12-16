export const WS_PATH = '/ws-webrtc';
export const HEALTH_PATH = '/health';

export const HOST_HEARTBEAT_MS = 2000;
export const ROOM_TTL_MS = 20000;
export const IDLE_MS = 20000;
export const SWEEP_MS = 1000;
export const PING_TTL_MS = 1500;

export const PROCESS_ROOM_LIMIT = 640;
export const PROCESS_CONNECTION_LIMIT = 1024;
export const MAX_FRAME_BYTES = 3 * 1024 * 1024;
export const MAX_LISTING_BYTES = 16 * 1024;
export const MAX_PAYLOAD_DEPTH = 4;
export const MAX_BUFFERED_BYTES = 1024 * 1024;

export const CONTROL_LIMIT_PER_SEC = 20;
export const RELAY_LIMIT_PER_SEC = 120;

export const DEFAULT_PORT = 8787;
export const DEFAULT_HOST = '0.0.0.0';

export const ALCHEMIST_ROOM_LIMIT = 64;
export const ALCHEMIST_GUEST_LIMIT = 8;
export const ALCHEMIST_PACKET_LIMIT = 2 * 1024 * 1024;

export const MAGIC_ROOM_LIMIT = 200;
export const MAGIC_GUEST_LIMIT = 3;
export const MAGIC_PACKET_LIMIT = 2 * 1024 * 1024;
