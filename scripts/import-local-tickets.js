#!/usr/bin/env node
/**
 * import-local-tickets.js - Einmal-Import der alten lokalen Discord-Tickets
 * (Zappify DiscordTicketsModule, config/discord-tickets.json) ins zentrale Ticket-System.
 *
 * Aufruf: node scripts/import-local-tickets.js [pfad/zu/discord-tickets.json] [--dry-run]
 *   Default-Pfad: C:\Streaming\Code\visual\config\discord-tickets.json (bzw. /mnt/c/… in WSL)
 *
 * - übernimmt jedes Ticket ohne `linkedTo` (Duplikate bleiben draußen)
 * - idempotent: externalRef = lokale ID (die Function setzt Präfix „dc:“ und erkennt Wiederholungen)
 * - braucht ZAPPIFY_SUPPORT_URL + DISCORD_SUPPORT_SECRET (.env)
 * - Ausgabe nur Ticket-Nummern (keine Inhalte, keine Discord-IDs)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env') });
const SupportCentralService = require('../src/services/SupportCentralService');

const DEFAULT_PATH = process.platform === 'win32'
  ? 'C:\\Streaming\\Code\\visual\\config\\discord-tickets.json'
  : '/mnt/c/Streaming/Code/visual/config/discord-tickets.json';
const STATUSES = new Set(['new', 'accepted', 'in_progress', 'waiting_user', 'done', 'rejected']);

function toPayload(t) {
  const steps = String(t.steps || '').trim();
  const text = String(t.text || '').trim();
  return {
    externalRef: String(t.id),
    discordUserId: String(t.discordUserId || ''),
    discordTag: String(t.discordTag || ''),
    type: ['bug', 'idea', 'question'].includes(t.type) ? t.type : 'bug',
    title: String(t.title || ''),
    body: steps ? `${text}\n\nSchritte:\n${steps}` : text,
    status: STATUSES.has(t.status) ? t.status : 'new',
    createdAt: Number.isFinite(t.createdAt) ? new Date(t.createdAt).toISOString() : undefined,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const file = path.resolve(args.find((a) => !a.startsWith('--')) || DEFAULT_PATH);

  let store;
  try {
    store = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`❌ ${file} nicht lesbar: ${err.message}`);
    process.exit(1);
  }
  const all = Array.isArray(store?.tickets) ? store.tickets : [];
  const todo = all.filter((t) => t && t.id && !t.linkedTo);
  console.log(`${todo.length} von ${all.length} lokalen Tickets werden übernommen${dryRun ? ' (Dry-Run)' : ''}`);

  if (dryRun) {
    for (const t of todo) {
      const p = toPayload(t);
      console.log(`  lokal #${t.number} → ${p.type}/${p.status}`);
    }
    return;
  }

  const url = String(process.env.ZAPPIFY_SUPPORT_URL || '').trim();
  const secret = String(process.env.DISCORD_SUPPORT_SECRET || '').trim();
  if (!/^https:\/\//.test(url) || !secret) {
    console.error('❌ ZAPPIFY_SUPPORT_URL / DISCORD_SUPPORT_SECRET fehlen (.env)');
    process.exit(1);
  }
  const central = new SupportCentralService({ url, secret });

  let created = 0;
  let existing = 0;
  let failed = 0;
  for (const t of todo) {
    const r = await central.import(toPayload(t));
    if (!r.ok) {
      failed += 1;
      console.log(`  lokal #${t.number} → Fehler (${r.error})`);
      continue;
    }
    if (r.data.created) created += 1; else existing += 1;
    console.log(`  lokal #${t.number} → zentral #${r.data.number}${r.data.created ? '' : ' (schon vorhanden)'}`);
  }
  console.log(`Fertig: ${created} neu, ${existing} schon vorhanden, ${failed} Fehler`);
  if (failed) process.exit(2);
}

main().catch((err) => {
  console.error('❌', err.message);
  process.exit(1);
});
