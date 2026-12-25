import { createApp } from './app.js';
import { connectDb, closeDb } from './config/database.js';
import { env } from './config/env.js';
import { ensureIndexes } from './config/indexes.js';

async function main() {
  await connectDb();
  await ensureIndexes();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`[server] Bechedaw API listening on port ${env.PORT} (${env.NODE_ENV})`);
    console.log(`[server] Allowed client origin: ${env.CLIENT_URL}`);
  });

  const shutdown = async (signal: string) => {
    console.log(`\n[server] ${signal} received, shutting down gracefully...`);
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('[server] Failed to start:', error);
  process.exit(1);
});
