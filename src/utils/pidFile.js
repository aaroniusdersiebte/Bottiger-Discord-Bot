/**
 * pidFile - Einzel-Instanz-Schutz zwischen Zappify (DiscordBotService) und dem
 * eigenständigen Betrieb (scripts/standalone.js).
 *
 * Dateien im Zustands-Ordner (= Ordner von pending-bot-notifications.json):
 *  - zappify-bot.pid.json     { pid, entry, startedAt } – Format von Zappify; Zappify
 *                             übernimmt einen laufenden Bot, wenn dessen Kommandozeile `entry` enthält.
 *  - standalone-bot.lock.json { supervisorPid, childPid, entry, startedAt } – nur vom
 *                             Supervisor geschrieben. Nötig, weil Zappify die PID-Datei direkt
 *                             nach seinem spawn überschreibt: ein von Zappify gestartetes Kind
 *                             fände dort sonst nur die eigene PID und liefe doppelt.
 *
 * Keine Abhängigkeit zu config.js (wird auch vom Supervisor ohne Bot-Config genutzt).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PID_FILE = 'zappify-bot.pid.json';
const LOCK_FILE = 'standalone-bot.lock.json';

function readJson(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

function writeJson(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

/** Kommandozeile eines Prozesses ('' wenn unbekannt). */
function commandLine(pid) {
  try {
    if (process.platform === 'win32') {
      return String(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`],
      { timeout: 8000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }) || '');
    }
    if (process.platform === 'linux') {
      return fs.readFileSync(`/proc/${Number(pid)}/cmdline`).toString().replace(/\0/g, ' ');
    }
    return String(execFileSync('ps', ['-o', 'command=', '-p', String(Number(pid))], { timeout: 5000 }) || '');
  } catch {
    return '';
  }
}

/** Lebt `pid` und ist es (laut Kommandozeile) wirklich `entry`? Schützt vor PID-Wiederverwendung. */
function isRunningEntry(pid, entry) {
  if (!pidAlive(pid)) return false;
  const e = String(entry || '').toLowerCase();
  if (!e) return false;
  return commandLine(pid).toLowerCase().includes(e);
}

/**
 * Läuft schon ein ANDERER Bot-Prozess?
 * @param {string} stateDir
 * @param {number[]} [ignorePids] - zusätzlich zu ignorierende PIDs (eigene)
 * @returns {{pid:number, entry:string, source:'pid'|'lock'}|null}
 */
function findOtherInstance(stateDir, ignorePids = []) {
  const ignore = new Set([process.pid, ...ignorePids]);
  const pidInfo = readJson(path.join(stateDir, PID_FILE));
  if (pidInfo && Number.isInteger(pidInfo.pid) && !ignore.has(pidInfo.pid) && isRunningEntry(pidInfo.pid, pidInfo.entry)) {
    return { pid: pidInfo.pid, entry: pidInfo.entry, source: 'pid' };
  }
  const lock = readJson(path.join(stateDir, LOCK_FILE));
  if (lock && Number.isInteger(lock.childPid) && !ignore.has(lock.childPid) && isRunningEntry(lock.childPid, lock.entry)) {
    return { pid: lock.childPid, entry: lock.entry, source: 'lock' };
  }
  return null;
}

module.exports = {
  PID_FILE,
  LOCK_FILE,
  readJson,
  writeJson,
  pidAlive,
  commandLine,
  isRunningEntry,
  findOtherInstance,
};
