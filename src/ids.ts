const APP_ID = /^[a-z0-9-]{1,64}$/;
const ROOM_ID = /^[a-zA-Z0-9_-]{1,48}$/;
const HOST_USER_ID = /^[a-zA-Z0-9._:-]{1,128}$/;
const GUEST_ID = /^[a-zA-Z0-9_-]{1,48}$/;
const NONCE = /^[a-zA-Z0-9._:-]{1,48}$/;

export function isAppId(value: unknown): value is string {
  return typeof value === 'string' && APP_ID.test(value);
}

export function isRoomId(value: unknown): value is string {
  return typeof value === 'string' && ROOM_ID.test(value);
}

export function isHostUserId(value: unknown): value is string {
  return typeof value === 'string' && HOST_USER_ID.test(value);
}

export function isGuestId(value: unknown): value is string {
  return typeof value === 'string' && GUEST_ID.test(value);
}

export function isNonce(value: unknown): value is string {
  return typeof value === 'string' && NONCE.test(value);
}

export function roomKey(appId: string, roomId: string): string {
  return `${appId}\u0000${roomId}`;
}
