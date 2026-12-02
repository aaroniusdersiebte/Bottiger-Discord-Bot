/**
 * SupportCentralService - Client für die Supabase-Edge-Function `discord-support`
 * (zentrales Ticket-System, Admin-Posteingang aaronius.com/admin/tickets).
 *
 * Nur im zentralen Support-Modus (config.support.enabled: Betreiber-Bot mit
 * ZAPPIFY_SUPPORT_URL + DISCORD_SUPPORT_SECRET, nie im Kunden-Profil).
 *
 * Jede Methode liefert { ok: true, data } oder { ok: false, error, status }.
 *  error = Fehlercode der Function (banned, cooldown, not_found, …), 'unauthorized',
 *          'server_error' oder 'unreachable' (Netz/Timeout).
 * Das Secret wird nie geloggt; Logs enthalten nur Aktion + Fehlercode.
 */
const axios = require('axios');

const TIMEOUT_MS = 20000;

class SupportCentralService {
  /**
   * @param {{url:string, secret:string}} supportConfig
   */
  constructor(supportConfig) {
    this.http = axios.create({
      baseURL: supportConfig.url,
      timeout: TIMEOUT_MS,
      headers: { 'Content-Type': 'application/json', 'x-bot-secret': supportConfig.secret },
      maxBodyLength: 16 * 1024 * 1024,
      maxContentLength: 4 * 1024 * 1024,
      // eigene Fehlerauswertung (400 = fachlicher Fehler)
      validateStatus: () => true,
    });
  }

  async _call(action, payload = {}) {
    try {
      const res = await this.http.post('', { action, ...payload });
      if (res.status >= 200 && res.status < 300) return { ok: true, data: res.data || {} };
      const error = (res.data && typeof res.data.error === 'string') ? res.data.error : `http_${res.status}`;
      if (res.status !== 400) console.warn(`[Support] ${action} fehlgeschlagen: HTTP ${res.status} (${error})`);
      return { ok: false, error, status: res.status };
    } catch (err) {
      // Nur Code/Meldung, nie Header/Config (enthalten das Secret)
      console.warn(`[Support] ${action} nicht erreichbar: ${err.code || err.message}`);
      return { ok: false, error: 'unreachable', status: 0 };
    }
  }

  eligibility(discordUserId) { return this._call('eligibility', { discordUserId }); }

  similar(query, type) { return this._call('similar', { query, type }); }

  /**
   * @param {{discordUserId, discordTag, type, title, body, appVersion?, os?, locale?, screenshot?: {base64, mime}}} t
   */
  async create(t) {
    const r = await this._call('create', t);
    if (r.ok) console.log(`[Support] Ticket #${r.data.number} angelegt`);
    return r;
  }

  vote(number, discordUserId) { return this._call('vote', { number, discordUserId }); }

  mine(discordUserId) { return this._call('mine', { discordUserId }); }

  reply(number, discordUserId, body) { return this._call('reply', { number, discordUserId, body }); }

  pending() { return this._call('pending', {}); }

  mark(messageIds) { return this._call('mark', { messageIds }); }

  thread(number, threadUrl) { return this._call('thread', { number, threadUrl }); }

  link(code, discordUserId, discordTag) { return this._call('link', { code, discordUserId, discordTag }); }

  unlink(discordUserId) { return this._call('unlink', { discordUserId }); }

  /** Einmal-Import alter lokaler Tickets (scripts/import-local-tickets.js). */
  import(t) { return this._call('import', t); }
}

module.exports = SupportCentralService;
