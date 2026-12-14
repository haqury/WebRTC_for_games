import { startDirectory } from './server.js';

const directory = await startDirectory();
console.log(`webrtc directory listening on ${directory.port}`);

const shutdown = (): void => {
  void directory.close().then(() => process.exit(0));
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
