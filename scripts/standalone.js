#!/usr/bin/env node
/**
 * standalone.js - eigenständiger Betrieb des Bots ohne Zappify (Supervisor).
 *
 * Aufruf (Windows-Node): node scripts/standalone.js   (start-bot.vbs startet das versteckt)
 *
 * - startet `node src/index.js` (cwd = Repo-Root, .env greift)
 * - Neustart bei Absturz mit Backoff 5 s → … → max 5 min; Zähler zurück nach 10 min stabilem Lauf
 * - Exit-Code 3 des Kindes = „Bot läuft schon“ (z. B. von Zappify gestartet) → 60 s warten, erneut
 * - schreibt die Kind-PID im Zappify-Format in zappify-bot.pid.json ({pid, entry, startedAt},
 *   entry = absoluter Pfad zu src/index.js) → Zappify übernimmt den Bot statt ihn doppelt zu starten
 * - zusätzlich standalone-bot.lock.json (siehe src/utils/pidFile.js)
 * - Log: logs/standalone.log (Rotation ab 5 MB, 1 Backup)
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ENTRY = path.join(ROOT, 'src', 'index.js');

// .env laden, damit ein abweichender Zustands-Ordner (PENDING_BOT_NOTIFICATIONS_PATH) greift
try { require('dotenv').config({ path: path.join(ROOT, '.env') }); } catch { /* optional */ }
const pidFile = require('../src/utils/pidFile');

const STATE_DIR = process.env.PENDING_BOT_NOTIFICATIONS_PATH
  ? path.dirname(path.resolve(process.env.PENDING_BOT_NOTIFICATIONS_PATH))
  : path.join(ROOT, 'config');
const PID_PATH = path.join(STATE_DIR, pidFile.PID_FILE);
const LOCK_PATH = path.join(STATE_DIR, pidFile.LOCK_FILE);

const LOG_DIR = path.join(ROOT, 'logs');
const LOG_PATH = path.join(LOG_DIR, 'standalone.log');
const LOG_MAX = 5 * 1024 * 1024;

const BACKOFF_MIN_MS = 5000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;
const STABLE_RUN_MS = 10 * 60 * 1000;
const ALREADY_RUNNING_WAIT_MS = 60 * 1000;
const EXIT_ALREADY_RUNNING = 3;

let logSize = -1;
function log(line) {
  const text = `[${new Date().toISOString()}] ${line}\n`;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    if (logSize < 0) logSize = fs.existsSync(LOG_PATH) ? fs.statSync(LOG_PATH).size : 0;
    if (logSize + text.length > LOG_MAX) {
      try { fs.renameSync(LOG_PATH, `${LOG_PATH}.1`); } catch { /* egal */ }
      logSize = 0;
    }
    fs.appendFileSync(LOG_PATH, text, 'utf8');
    logSize += Buffer.byteLength(text);
  } catch { /* Log darf den Betrieb nie stoppen */ }
  if (process.stdout.isTTY) process.stdout.write(text);
}

let child = null;
let restartCount = 0;
let timer = null;
let stopping = false;

function scheduleStart(ms, reason) {
  if (stopping) return;
  if (timer) clearTimeout(timer);
  log(`Start in ${Math.round(ms / 1000)} s (${reason})`);
  timer = setTimeout(() => { timer = null; start(); }, ms);
}

function writeState(pid) {
  const startedAt = Date.now();
  pidFile.writeJson(PID_PATH, { pid, entry: ENTRY, startedAt });
  pidFile.writeJson(LOCK_PATH, { supervisorPid: process.pid, childPid: pid, entry: ENTRY, startedAt });
}

function clearState(pid) {
  const cur = pidFile.readJson(PID_PATH);
  if (cur && cur.pid === pid) { try { fs.unlinkSync(PID_PATH); } catch { /* fehlt schon */ } }
  const lock = pidFile.readJson(LOCK_PATH);
  if (lock && lock.supervisorPid === process.pid) {
    pidFile.writeJson(LOCK_PATH, { supervisorPid: process.pid, childPid: null, entry: ENTRY, startedAt: lock.startedAt });
  }
}

function pipeLines(stream, prefix) {
  let buf = '';
  stream.setEncoding('utf8');
  stream.on('data', (d) => {
    buf += d;
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    for (const l of lines) if (l.trim()) log(`${prefix}${l}`);
  });
  stream.on('end', () => { if (buf.trim()) log(`${prefix}${buf}`); });
}

function start() {
  if (stopping || child) return;

  // Läuft schon ein Bot (z. B. von Zappify gestartet)? Dann nicht doppelt starten.
  const other = pidFile.findOtherInstance(STATE_DIR);
  if (other) {
    scheduleStart(ALREADY_RUNNING_WAIT_MS, `Bot läuft bereits (PID ${other.pid})`);
    return;
  }

  const startedAt = Date.now();
  let proc;
  try {
    proc = spawn(process.execPath, [ENTRY], {
      cwd: ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (err) {
    log(`Start fehlgeschlagen: ${err.message}`);
    onExit(null, startedAt, 1);
    return;
  }
  child = proc;
  writeState(proc.pid);
  log(`Bot gestartet (PID ${proc.pid})`);
  pipeLines(proc.stdout, '');
  pipeLines(proc.stderr, '[stderr] ');
  proc.on('error', (err) => log(`Bot-Prozess-Fehler: ${err.message}`));
  proc.on('exit', (code, signal) => onExit(proc, startedAt, code, signal));
}

function onExit(proc, startedAt, code, signal) {
  if (proc) {
    if (child !== proc) return;
    child = null;
    clearState(proc.pid);
    log(`Bot beendet (Code ${code}${signal ? `, Signal ${signal}` : ''})`);
  }
  if (stopping) return;

  if (code === EXIT_ALREADY_RUNNING) {
    scheduleStart(ALREADY_RUNNING_WAIT_MS, 'Bot läuft bereits');
    return;
  }
  if (Date.now() - startedAt >= STABLE_RUN_MS) restartCount = 0;
  const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * (2 ** restartCount));
  restartCount += 1;
  scheduleStart(delay, `Neustart nach Absturz, Versuch ${restartCount}`);
}

function shutdown(sig) {
  if (stopping) return;
  stopping = true;
  log(`Supervisor beendet (${sig})`);
  if (timer) clearTimeout(timer);
  const lock = pidFile.readJson(LOCK_PATH);
  if (child) {
    const pid = child.pid;
    try { child.kill(); } catch { /* schon weg */ }
    clearState(pid);
  }
  if (lock && lock.supervisorPid === process.pid) { try { fs.unlinkSync(LOCK_PATH); } catch { /* egal */ } }
  setTimeout(() => process.exit(0), 500);
}

// ---- Supervisor selbst nur einmal ----
const prevLock = pidFile.readJson(LOCK_PATH);
if (prevLock && Number.isInteger(prevLock.supervisorPid) && prevLock.supervisorPid !== process.pid
    && pidFile.isRunningEntry(prevLock.supervisorPid, 'standalone.js')) {
  log(`Supervisor läuft bereits (PID ${prevLock.supervisorPid}) – beende`);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGBREAK', () => shutdown('SIGBREAK'));
process.on('uncaughtException', (err) => log(`Supervisor-Fehler: ${err.stack || err.message}`));

log(`Supervisor gestartet (PID ${process.pid}, Zustands-Ordner ${STATE_DIR})`);
start();
