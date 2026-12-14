export interface LogEntry {
  appId?: string | undefined;
  type?: string | undefined;
  reason: string;
}

export type Logger = (entry: LogEntry) => void;

export const consoleLogger: Logger = (entry) => {
  const appId = entry.appId ?? '-';
  const type = entry.type ?? '-';
  console.warn(`webrtc ${appId} ${type} ${entry.reason}`);
};

export const silentLogger: Logger = () => {};
