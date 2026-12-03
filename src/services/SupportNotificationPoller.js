/**
 * SupportNotificationPoller - Rückkanal des zentralen Ticket-Systems (nur zentraler Modus).
 *
 * Holt alle 60 s (erster Lauf 15 s nach ready, nie überlappend) offene Benachrichtigungen
 * (`pending`) und stellt sie per PN zu:
 *  - Staff-Antwort            → PN „💬 Antwort zu deinem Ticket #n“ + Button „Antworten“
 *  - status:<neu>             → PN mit Status-Text (waiting_user direkt nach einer Staff-
 *                               Antwort desselben Tickets im selben Batch: keine eigene PN)
 *  - released:<version>       → PN „🎉 erledigt in Zappify <v>“
 *  - auto_closed_inactive     → kurze Info-PN
 * Hat das Ticket einen Forum-Thread → Tag aktualisieren + kurze öffentliche Zeile bei
 * Statuswechsel/Release (KEINE Staff-Antworttexte öffentlich).
 *
 * Danach `mark` für erfolgreich verarbeitete Nachrichten. PN nicht zustellbar (50007 PNs zu,
 * 10013 Nutzer unbekannt, 50035 ungültig) → trotzdem markieren; Netz-/sonstiger Fehler →
 * nicht markieren (nächster Lauf).
 */
const { buildCentralDmEmbed, replyComponents } = require('../utils/ticketTexts');

const FIRST_DELAY_MS = 15 * 1000;
const POLL_MS = 60 * 1000;
const AUTH_FAIL_LIMIT = 3;
const UNDELIVERABLE = new Set([50007, 10013, 50035]);
const DM_STATUSES = new Set(['accepted', 'in_progress', 'done', 'rejected', 'waiting_user']);

class SupportNotificationPoller {
  /**
   * @param {import('discord.js').Client} client
   * @param {import('./SupportCentralService')} central
   * @param {import('./SupportForumService')|null} forum
   */
  constructor(client, central, forum) {
    this.client = client;
    this.central = central;
    this.forum = forum && forum.enabled ? forum : null;
    this._timer = null;
    this._first = null;
    this._running = false;
    this._authFails = 0;
  }

  start() {
    if (this._timer || this._first) return;
    this._first = setTimeout(() => {
      this._first = null;
      this._tick();
      this._timer = setInterval(() => this._tick(), POLL_MS);
    }, FIRST_DELAY_MS);
    console.log('[SupportPoller] ✅ Rückkanal (zentrales Ticket-System) aktiv');
  }

  stop() {
    if (this._first) clearTimeout(this._first);
    if (this._timer) clearInterval(this._timer);
    this._first = null;
    this._timer = null;
  }

  async _tick() {
    if (this._running) return;
    this._running = true;
    try {
      await this.process();
    } catch (err) {
      console.warn('[SupportPoller] Fehler:', err.message);
    } finally {
      this._running = false;
    }
  }

  /**
   * PN senden.
   * @returns {Promise<boolean>} true = erledigt (zugestellt oder dauerhaft unzustellbar)
   */
  async _dm(discordUserId, number, payload) {
    try {
      const user = await this.client.users.fetch(discordUserId);
      await user.send({ ...payload, allowedMentions: { parse: [] } });
      return true;
    } catch (err) {
      if (UNDELIVERABLE.has(err.code)) {
        console.warn(`[SupportPoller] PN zu #${number} nicht zustellbar (${err.code}) – übersprungen`);
        return true;
      }
      console.warn(`[SupportPoller] PN zu #${number} fehlgeschlagen: ${err.message}`);
      return false;
    }
  }

  async _forumStatus(n, status, line) {
    if (!this.forum || !n.threadUrl) return;
    try {
      await this.forum.applyStatus({ threadUrl: n.threadUrl, number: n.number, status, voteCount: n.voteCount, line });
    } catch (err) {
      console.warn(`[SupportPoller] Forum-Update zu #${n.number} fehlgeschlagen: ${err.message}`);
    }
  }

  /**
   * Eine Benachrichtigung verarbeiten.
   * @param {object} n - Eintrag aus `pending`
   * @param {Map<number, boolean>} staffInBatch - Ticket-Nummer -> Ergebnis der Staff-Antwort-PN
   * @returns {Promise<boolean>} true = markieren
   */
  async _handle(n, staffInBatch) {
    const ticket = { number: n.number, title: n.title, type: n.type };
    const body = String(n.body || '').trim();

    if (n.author === 'staff') {
      const ok = await this._dm(n.discordUserId, n.number, {
        embeds: [buildCentralDmEmbed(ticket, 'supportReply', { message: body })],
        components: replyComponents(n.number),
      });
      staffInBatch.set(n.number, ok);
      return ok;
    }

    if (n.author !== 'system') return true;

    if (body.startsWith('status:')) {
      const status = body.slice('status:'.length).trim();
      if (status === 'waiting_user' && staffInBatch.has(n.number)) {
        // Die Staff-Antwort-PN trägt schon den Antwort-Button – nur mitmarkieren, wenn sie raus ist
        return staffInBatch.get(n.number);
      }
      let ok = true;
      if (DM_STATUSES.has(status)) {
        const payload = { embeds: [buildCentralDmEmbed(ticket, status)] };
        if (status === 'waiting_user') payload.components = replyComponents(n.number);
        ok = await this._dm(n.discordUserId, n.number, payload);
      }
      if (ok && status !== 'waiting_user') await this._forumStatus(n, status);
      return ok;
    }

    if (body.startsWith('released:')) {
      const version = body.slice('released:'.length).trim().slice(0, 32);
      const ok = await this._dm(n.discordUserId, n.number, {
        embeds: [buildCentralDmEmbed(ticket, 'released', { version })],
      });
      if (ok) await this._forumStatus(n, 'done', version ? `🎉 Erledigt in Zappify **${version}**.` : null);
      return ok;
    }

    if (body === 'auto_closed_inactive') {
      const ok = await this._dm(n.discordUserId, n.number, { embeds: [buildCentralDmEmbed(ticket, 'autoClosed')] });
      if (ok) await this._forumStatus(n, n.status, null);
      return ok;
    }

    return true; // unbekannte System-Nachricht -> nicht ewig liegen lassen
  }

  async process() {
    const res = await this.central.pending();
    if (!res.ok) {
      // Dauerhaftes 401 (Secret abgelaufen/falsch): nach 3x in Folge Poll stoppen + Marker für Zappify
      if (res.status === 401) {
        this._authFails++;
        if (this._authFails >= AUTH_FAIL_LIMIT) {
          this.stop();
          console.warn(`[SupportPoller] AUTH_FAILED: ${AUTH_FAIL_LIMIT}x HTTP 401 in Folge – Rückkanal gestoppt, Support-Anbindung neu verbinden`);
        }
      }
      return;
    }
    this._authFails = 0;
    const list = Array.isArray(res.data.notifications) ? res.data.notifications : [];
    if (!list.length) return;

    list.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const staffInBatch = new Map();
    const done = [];
    for (const n of list) {
      if (!n || !n.messageId || !n.number) continue;
      let ok = false;
      try {
        ok = await this._handle(n, staffInBatch);
      } catch (err) {
        console.warn(`[SupportPoller] #${n.number} nicht verarbeitet: ${err.message}`);
      }
      if (ok) done.push(n.messageId);
    }

    for (let i = 0; i < done.length; i += 200) {
      const r = await this.central.mark(done.slice(i, i + 200));
      if (!r.ok) console.warn(`[SupportPoller] Markieren fehlgeschlagen (${r.error}) – nächster Lauf stellt erneut zu`);
    }
    if (done.length) console.log(`[SupportPoller] ${done.length}/${list.length} Benachrichtigung(en) verarbeitet`);
  }
}

module.exports = SupportNotificationPoller;
