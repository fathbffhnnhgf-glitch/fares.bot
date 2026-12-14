import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

/**
 * Ultra-quiet logger.
 * - Nothing is printed unless LOG_LEVEL allows it (default: silent).
 * - Keeps a small in-memory ring buffer so /logs can show recent events
 *   without touching the disk on every message (zero syscall churn).
 */
const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };
const current = LEVELS[config.logLevel] ?? 0;
const RING = [];
const RING_MAX = 300;

function push(level, scope, msg) {
  RING.push({ t: Date.now(), level, scope, msg: String(msg).slice(0, 400) });
  if (RING.length > RING_MAX) RING.shift();
}

function emit(level, scope, msg) {
  push(level, scope, msg);
  if ((LEVELS[level] ?? 0) <= current && current > 0) {
    const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${scope}: ${msg}`;
    if (level === 'error') process.stderr.write(line + '\n');
    else process.stdout.write(line + '\n');
  }
  // Errors stay in a bounded in-memory buffer; no sensitive disk logs.
}

let errStream = null;
function appendErrorFile(scope, msg) {
  try {
    if (!errStream) {
      fs.mkdirSync(config.logsDir, { recursive: true });
      errStream = fs.createWriteStream(path.join(config.logsDir, 'errors.log'), { flags: 'a' });
  }
    errStream.write(`${new Date().toISOString()} ${scope}: ${msg}\n`);
  } catch {
    /* never crash the bot because of logging */
  }
}

export const logger = {
  info: (scope, msg) => emit('info', scope, msg),
  warn: (scope, msg) => emit('warn', scope, msg),
  error: (scope, msg) => emit('error', scope, msg),
  debug: (scope, msg) => emit('debug', scope, msg),
  ring: () => RING.slice(),
  clearRing: () => { RING.length = 0; },
  /** pino-compatible zero output logger for Baileys */
  baileys: {
    level: 'silent',
    fatal: () => {},
    error: () => {},
    warn: () => {},
    info: () => {},
    debug: () => {},
    trace: () => {},
    child: () => logger.baileys,
  },
};

export default logger;
