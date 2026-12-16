require('dotenv').config();

if (!process.env.JWT_SECRET || String(process.env.JWT_SECRET).trim().length < 32) {
  console.error('FATAL SECURITY ERROR: JWT_SECRET environment variable must be set (minimum 32 characters).');
  process.exit(1);
}

const app = require('./app');
const db = require('./config/db');
const { loadLiveSchema } = require('./services/aiSchemaCatalog');
const PORT = process.env.PORT || 5000;

let httpServer = null;
let isShuttingDown = false;

async function gracefulShutdown(signal, exitCode = 0) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`\n${signal} received. Shutting down server cleanly...`);

  const forceExitTimer = setTimeout(() => {
    console.error('Forced shutdown after timeout.');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {

    if (httpServer) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await db.closePool();
  } catch (err) {
    console.error('Error during graceful shutdown:', err.message);
  } finally {
    clearTimeout(forceExitTimer);
    process.exit(exitCode);
  }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT', 0));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM', 0));
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  gracefulShutdown('UNCAUGHT_EXCEPTION', 1);
});

async function startServer() {
  try {
    await db.healthCheck();
    // Explicitly bind to 0.0.0.0 to accept external public IP connections
    httpServer = app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server running on port ${PORT}`);
      // 2. PRE-LOAD LIVE AI SCHEMA CATALOG
      loadLiveSchema()
        .then((s) => console.log(`[CARE AI Schema] Loaded ${s.stats.tableCount} tables (${s.stats.columnCount} columns).`))
        .catch((err) => console.error('[CARE AI Schema] Pre-load failed:', err.message));
    });
  } catch (err) {
    console.error('Server failed to start:', err.message);
    await db.closePool();
    process.exit(1);
  }
}

startServer();