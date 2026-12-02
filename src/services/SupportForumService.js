/**
 * SupportForumService - öffentliche Ideen-Beiträge im Forum-Kanal SUPPORT_FORUM_CHANNEL_ID
 * (nur zentraler Support-Modus).
 *
 * - Nur Ideen, nie Bugs (Bugs bleiben privat).
 * - Beitrag „💡 #1234 Titel“ mit Beschreibung (nur Ticket-Text, keine Discord-Namen) und
 *   Button „👍 +1 (n)“ (customId support_vote:<number>).
 * - Status-Tags per Name („Neu“, „Angenommen“, „In Arbeit“, „Erledigt“, „Abgelehnt“);
 *   fehlende Tags legt ensureTags() beim Start an, wenn der Bot „Kanäle verwalten“ darf –
 *   sonst laufen Beiträge ohne Tags.
 * - Statuswechsel/Release: Tag aktualisieren + kurze öffentliche Zeile im Thread
 *   (NIE Staff-Antworttexte).
 */
const { ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { COLORS, oneLine, mdEscape } = require('../utils/ticketTexts');

const STATUS_TAGS = Object.freeze({
  new: 'Neu',
  accepted: 'Angenommen',
  in_progress: 'In Arbeit',
  done: 'Erledigt',
  rejected: 'Abgelehnt',
});
const TAG_NAMES = Object.values(STATUS_TAGS);
const THREAD_URL_RE = /^https:\/\/discord\.com\/channels\/(\d+)\/(\d+)(?:\/\d+)?$/;

/** Öffentliche Zeile im Thread je Status (null = keine Zeile). */
const STATUS_LINE = Object.freeze({
  accepted: '📋 Status: **Angenommen** – die Idee steht auf der Liste.',
  in_progress: '🛠️ Status: **In Arbeit**.',
  done: '✅ Status: **Erledigt**.',
  rejected: '❌ Status: **Abgelehnt**.',
});

function voteButtonRow(number, voteCount) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`support_vote:${number}`)
      .setLabel(`+1 (${Math.max(0, Number(voteCount) || 0)})`)
      .setEmoji('👍')
      .setStyle(ButtonStyle.Secondary),
  );
}

class SupportForumService {
  constructor(client, config) {
    this.client = client;
    this.channelId = config.support.forumChannelId;
    this._tagIds = new Map(); // Tag-Name -> ID
  }

  get enabled() {
    return !!this.channelId;
  }

  async _forum() {
    if (!this.channelId) return null;
    try {
      const ch = await this.client.channels.fetch(this.channelId);
      if (ch && ch.type === ChannelType.GuildForum) return ch;
      console.warn('[SupportForum] SUPPORT_FORUM_CHANNEL_ID ist kein Forum-Kanal – Ideen-Beiträge aus');
    } catch (err) {
      console.warn(`[SupportForum] Forum-Kanal nicht erreichbar: ${err.message}`);
    }
    return null;
  }

  _rememberTags(forum) {
    this._tagIds.clear();
    for (const tag of forum.availableTags || []) {
      if (TAG_NAMES.includes(tag.name)) this._tagIds.set(tag.name, tag.id);
    }
  }

  /** Beim Start: Status-Tags suchen, fehlende anlegen (wenn Rechte da sind). */
  async ensureTags() {
    const forum = await this._forum();
    if (!forum) return;
    this._rememberTags(forum);
    const missing = TAG_NAMES.filter((n) => !this._tagIds.has(n));
    if (!missing.length) return;
    const existing = (forum.availableTags || []).map((t) => ({
      id: t.id, name: t.name, moderated: t.moderated, emoji: t.emoji,
    }));
    if (existing.length + missing.length > 20) {
      console.warn('[SupportForum] Zu viele Forum-Tags – Status-Tags nicht angelegt');
      return;
    }
    try {
      const updated = await forum.setAvailableTags([...existing, ...missing.map((name) => ({ name }))]);
      this._rememberTags(updated);
      console.log(`[SupportForum] Status-Tags angelegt: ${missing.join(', ')}`);
    } catch (err) {
      console.warn(`[SupportForum] Status-Tags nicht anlegbar (Recht „Kanäle verwalten“ fehlt?) – Beiträge ohne Tags: ${err.message}`);
    }
  }

  _statusTagIds(status) {
    const name = STATUS_TAGS[status];
    const id = name && this._tagIds.get(name);
    return id ? [id] : [];
  }

  /**
   * Neuen Ideen-Beitrag anlegen.
   * @returns {Promise<string|null>} Thread-URL
   */
  async createIdeaPost({ number, title, body, status = 'new', voteCount = 0 }) {
    const forum = await this._forum();
    if (!forum) return null;
    try {
      const thread = await forum.threads.create({
        name: oneLine(`💡 #${number} ${title}`, 100),
        appliedTags: this._statusTagIds(status),
        message: {
          embeds: [{
            title: oneLine(`💡 #${number} · ${title}`, 250),
            description: mdEscape(String(body || '').trim()).slice(0, 3900) || '–',
            color: COLORS.idea,
            footer: { text: 'Gefällt dir die Idee? Stimm mit 👍 ab. Eigene Ideen: /feedback' },
          }],
          components: [voteButtonRow(number, voteCount)],
          allowedMentions: { parse: [] },
        },
      });
      console.log(`[SupportForum] Beitrag zu #${number} angelegt`);
      return `https://discord.com/channels/${thread.guildId}/${thread.id}`;
    } catch (err) {
      console.warn(`[SupportForum] Beitrag zu #${number} nicht angelegt: ${err.message}`);
      return null;
    }
  }

  async _threadFromUrl(threadUrl) {
    const m = THREAD_URL_RE.exec(String(threadUrl || ''));
    if (!m) return null;
    try {
      const ch = await this.client.channels.fetch(m[2]);
      return ch && ch.isThread() ? ch : null;
    } catch {
      return null;
    }
  }

  /** Button-Label „👍 +1 (n)“ im Startbeitrag aktualisieren (best effort). */
  async updateVoteButton(threadUrl, number, voteCount) {
    const thread = await this._threadFromUrl(threadUrl);
    if (!thread) return;
    try {
      const starter = await thread.fetchStarterMessage();
      if (starter && starter.author?.id === this.client.user.id) {
        await starter.edit({ components: [voteButtonRow(number, voteCount)] });
      }
    } catch (err) {
      console.warn(`[SupportForum] Stimmen-Button zu #${number} nicht aktualisiert: ${err.message}`);
    }
  }

  /**
   * Statuswechsel/Release im Thread spiegeln: Tag setzen (andere Tags bleiben) und optional
   * eine öffentliche Zeile posten.
   * @param {{threadUrl, number, status, voteCount?, line?: string|null}} p
   */
  async applyStatus({ threadUrl, number, status, voteCount, line }) {
    const thread = await this._threadFromUrl(threadUrl);
    if (!thread) return;
    const tagIds = this._statusTagIds(status);
    if (tagIds.length) {
      try {
        const statusIds = new Set(this._tagIds.values());
        const keep = (thread.appliedTags || []).filter((id) => !statusIds.has(id));
        await thread.setAppliedTags([...keep, ...tagIds].slice(0, 5));
      } catch (err) {
        console.warn(`[SupportForum] Tag zu #${number} nicht gesetzt: ${err.message}`);
      }
    }
    const text = line === undefined ? STATUS_LINE[status] : line;
    if (text) {
      try {
        if (thread.archived) await thread.setArchived(false).catch(() => {});
        await thread.send({ content: text, allowedMentions: { parse: [] } });
      } catch (err) {
        console.warn(`[SupportForum] Status-Zeile zu #${number} nicht gepostet: ${err.message}`);
      }
    }
    if (voteCount !== undefined && voteCount !== null) await this.updateVoteButton(threadUrl, number, voteCount);
  }
}

SupportForumService.STATUS_LINE = STATUS_LINE;
module.exports = SupportForumService;
