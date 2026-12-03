/**
 * centralFeedback - /feedback im zentralen Support-Modus (nur Betreiber-Bot).
 *
 * Ablauf: /feedback [screenshot] → Eligibility (zentral) → Auswahl Bug/Idee → Formular
 * (Bug zusätzlich „Zappify-Version & System“) → `similar` mit dem Titel:
 *   - Treffer → ephemere Liste „Ähnliche Tickets gefunden“ mit „👍 +1 für #n“ je Treffer und
 *     „Trotzdem einreichen“; der Entwurf (inkl. Screenshot-URL) liegt 15 min im Speicher.
 *   - keine Treffer → direkt anlegen.
 * Anlegen: `create` (Screenshot als base64), Ideen zusätzlich als Forum-Beitrag
 * (SupportForumService), Bugs nie öffentlich.
 *
 * Komponenten (Präfix support_, Routing in index.js):
 *   support_type:<bug|idea>, support_modal:<type>, support_submit,
 *   support_vote:<n>, support_reply:<n>, support_reply_modal:<n>
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  MessageFlags,
} = require('discord.js');
const downloadImage = require('../utils/downloadImage');
const { reasonText, STATUS_LABEL, oneLine } = require('../utils/ticketTexts');

const MAX_IMAGE = 8 * 1024 * 1024;
const TTL_MS = 15 * 60 * 1000;
const SHOT_MIME = /^image\/(png|jpeg|jpg|webp)$/;
const NUMBER_RE = /^[1-9]\d{0,9}$/;

/** userId -> { url, mime, at } (Screenshot zwischen Slash-Befehl und Formular) */
const shots = new Map();
/** userId -> { draft, at } (Entwurf, solange die Ähnlich-Liste offen ist) */
const drafts = new Map();

function _prune() {
  const now = Date.now();
  for (const m of [shots, drafts]) {
    for (const [k, v] of m) if (now - v.at > TTL_MS) m.delete(k);
  }
}

/**
 * „2.3.0, Windows 11“ → { appVersion: '2.3.0', os: 'Windows 11' }.
 * Erstes semver-artiges Token = Version, Rest = os; ohne Version: os = Rohtext.
 */
function parseVersionSystem(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return { appVersion: '', os: '' };
  const m = /(^|[\s,;/(])([vV]?(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?))(?=$|[\s,;/)])/.exec(text);
  if (!m) return { appVersion: '', os: text.slice(0, 64) };
  const start = m.index + m[1].length;
  const rest = (text.slice(0, start) + text.slice(start + m[2].length))
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;/\-–|]+|[\s,;/\-–|]+$/g, '')
    .trim();
  return { appVersion: m[3].slice(0, 32), os: rest.slice(0, 64) };
}

function _reason(res) {
  const d = (res && res.data) || {};
  return reasonText({ reason: d.reason || res.error, error: res.error, max: d.maxOpen, retryInSec: d.retryInSec, status: res.status });
}

async function _safeReply(interaction, payload) {
  try {
    if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
    else await interaction.reply({ flags: MessageFlags.Ephemeral, ...payload });
  } catch (err) {
    if (err.code !== 10062) console.warn('[Support] Antwort fehlgeschlagen:', err.message);
  }
}

function _typeButtons() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('support_type:bug').setLabel('Bug melden').setEmoji('🐞').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('support_type:idea').setLabel('Idee einreichen').setEmoji('💡').setStyle(ButtonStyle.Primary),
  );
}

function _ticketModal(type) {
  const isBug = type === 'bug';
  const rows = [
    new TextInputBuilder()
      .setCustomId('title')
      .setLabel(isBug ? 'Was ist kaputt? (kurz)' : 'Deine Idee in einem Satz')
      .setStyle(TextInputStyle.Short)
      .setMinLength(3)
      .setMaxLength(100)
      .setPlaceholder(isBug ? 'z. B. Alert wird doppelt angezeigt' : 'z. B. Sound beim Raid')
      .setRequired(true),
    new TextInputBuilder()
      .setCustomId('text')
      .setLabel(isBug ? 'Beschreibung' : 'Beschreib deine Idee')
      .setStyle(TextInputStyle.Paragraph)
      .setMinLength(5)
      .setMaxLength(1500)
      .setPlaceholder(isBug ? 'Was hast du erwartet, was ist stattdessen passiert?' : 'Was soll passieren und warum wäre das cool?')
      .setRequired(true),
  ];
  if (isBug) {
    rows.push(
      new TextInputBuilder()
        .setCustomId('steps')
        .setLabel('Wann / wie passiert es? (optional)')
        .setStyle(TextInputStyle.Paragraph)
        .setMaxLength(800)
        .setPlaceholder('z. B. immer nach einem Szenenwechsel')
        .setRequired(false),
      new TextInputBuilder()
        .setCustomId('sysinfo')
        .setLabel('Zappify-Version & System (optional)')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(100)
        .setPlaceholder('z. B. 2.3.0, Windows 11')
        .setRequired(false),
    );
  }
  return new ModalBuilder()
    .setCustomId(`support_modal:${type}`)
    .setTitle(isBug ? '🐞 Bug melden' : '💡 Idee einreichen')
    .addComponents(...rows.map((r) => new ActionRowBuilder().addComponents(r)));
}

function _replyModal(number) {
  return new ModalBuilder()
    .setCustomId(`support_reply_modal:${number}`)
    .setTitle(`Antwort zu Ticket #${number}`)
    .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId('text')
      .setLabel('Deine Antwort')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(2000)
      .setRequired(true)));
}

function _field(interaction, id) {
  try { return interaction.fields.getTextInputValue(id) || ''; } catch { return ''; }
}

/** Screenshot laden und als base64 verpacken (Fehler = ohne Screenshot weiter). */
async function _loadScreenshot(shot) {
  if (!shot || !shot.url) return undefined;
  try {
    const buf = await downloadImage(shot.url);
    if (!buf.length || buf.length > MAX_IMAGE) return undefined;
    const mime = shot.mime === 'image/jpg' ? 'image/jpeg' : shot.mime;
    return { base64: buf.toString('base64'), mime };
  } catch (err) {
    console.warn(`[Support] Screenshot nicht ladbar: ${err.message}`);
    return undefined;
  }
}

/** Ticket anlegen + Antwort (und bei Ideen den Forum-Beitrag). */
async function _create(interaction, client, draft) {
  const central = client.supportCentral;
  const screenshot = await _loadScreenshot(draft.shot);
  const res = await central.create({
    discordUserId: interaction.user.id,
    discordTag: interaction.user.username,
    type: draft.type,
    title: draft.title,
    body: draft.body,
    appVersion: draft.appVersion || undefined,
    os: draft.os || undefined,
    locale: 'de',
    screenshot,
  });
  if (!res.ok) {
    await _safeReply(interaction, { content: _reason(res), components: [] });
    return;
  }
  drafts.delete(interaction.user.id);
  shots.delete(interaction.user.id);
  const { number, linked } = res.data;

  let content = `✅ Ticket #${number} angelegt. Antworten bekommst du per PN.`;
  if (draft.shot && !screenshot) content += '\n-# Der Screenshot konnte leider nicht mitgeschickt werden.';
  if (!linked) {
    content += '\n\n💡 Verknüpfe dein aaronius.com-Konto mit `/konto verknuepfen`, dann siehst du deine Tickets auch unter aaronius.com/dashboard/tickets.';
  }
  await _safeReply(interaction, { content, components: [] });

  // Ideen öffentlich ins Forum (Bugs nie)
  if (draft.type === 'idea' && client.supportForum?.enabled) {
    const threadUrl = await client.supportForum.createIdeaPost({ number, title: draft.title, body: draft.text });
    if (threadUrl) {
      const r = await central.thread(number, threadUrl);
      if (!r.ok) console.warn(`[Support] Thread-URL zu #${number} nicht gespeichert (${r.error})`);
    }
  }
}

/** /feedback im zentralen Modus. */
async function execute(interaction, client) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const attachment = interaction.options.getAttachment('screenshot');
  if (attachment) {
    if (!SHOT_MIME.test(attachment.contentType || '')) {
      await interaction.editReply({ content: '❌ Der Screenshot muss ein Bild sein (PNG, JPG oder WebP).' });
      return;
    }
    if (attachment.size > MAX_IMAGE) {
      await interaction.editReply({ content: '❌ Der Screenshot ist zu groß (max 8 MB).' });
      return;
    }
  }

  const elig = await client.supportCentral.eligibility(interaction.user.id);
  if (!elig.ok || !elig.data.ok) {
    await interaction.editReply({ content: _reason(elig) });
    return;
  }

  _prune();
  drafts.delete(interaction.user.id);
  if (attachment) shots.set(interaction.user.id, { url: attachment.url, mime: attachment.contentType, at: Date.now() });
  else shots.delete(interaction.user.id);

  await interaction.editReply({
    content: `**Was möchtest du einreichen?**${attachment ? '\n📎 Dein Screenshot wird mitgeschickt.' : ''}`,
    components: [_typeButtons()],
  });
}

async function _handleVote(interaction, client, number) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const res = await client.supportCentral.vote(number, interaction.user.id);
  if (!res.ok) {
    const text = res.error === 'not_found'
      ? `❌ Für #${number} kann gerade nicht abgestimmt werden.`
      : reasonText(res);
    await _safeReply(interaction, { content: text });
    return;
  }
  const { voteCount, added, threadUrl } = res.data;
  await _safeReply(interaction, {
    content: added
      ? `👍 Danke! #${number} hat jetzt ${voteCount} ${voteCount === 1 ? 'Stimme' : 'Stimmen'}.`
      : `ℹ️ Du hast schon für #${number} abgestimmt (${voteCount} ${voteCount === 1 ? 'Stimme' : 'Stimmen'}).`,
  });
  // Stimmen-Button im Forum-Beitrag nachziehen (Klick kam aus dem Forum oder aus der Ähnlich-Liste)
  if (threadUrl && client.supportForum?.enabled) {
    await client.supportForum.updateVoteButton(threadUrl, number, voteCount);
  }
}

/**
 * Komponenten mit Präfix support_.
 * @returns {Promise<boolean>} true = behandelt
 */
async function handleInteraction(interaction, client) {
  const id = interaction.customId || '';

  if (!client.supportCentral) {
    if (interaction.isRepliable() && !interaction.replied) {
      await _safeReply(interaction, { content: '🔒 Das zentrale Ticket-System ist hier nicht verfügbar.' });
    }
    return true;
  }

  // 1) Bug/Idee gewählt -> Formular (sofort, kein API-Call davor)
  if (interaction.isButton() && id.startsWith('support_type:')) {
    const type = id.split(':')[1] === 'bug' ? 'bug' : 'idea';
    await interaction.showModal(_ticketModal(type));
    return true;
  }

  // 2) Formular abgeschickt -> Ähnlich-Suche, dann anlegen oder Liste zeigen
  if (interaction.isModalSubmit() && id.startsWith('support_modal:')) {
    const type = id.split(':')[1] === 'bug' ? 'bug' : 'idea';
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    _prune();
    const title = _field(interaction, 'title').trim();
    const text = _field(interaction, 'text').trim();
    const steps = type === 'bug' ? _field(interaction, 'steps').trim() : '';
    const { appVersion, os } = type === 'bug' ? parseVersionSystem(_field(interaction, 'sysinfo')) : { appVersion: '', os: '' };
    const draft = {
      type,
      title,
      text,
      body: steps ? `${text}\n\nSchritte:\n${steps}` : text,
      appVersion,
      os,
      shot: shots.get(interaction.user.id) || null,
    };

    const sim = await client.supportCentral.similar(title, type);
    const hits = sim.ok && Array.isArray(sim.data.tickets) ? sim.data.tickets.slice(0, 5) : [];
    if (!hits.length) {
      await _create(interaction, client, draft);
      return true;
    }

    drafts.set(interaction.user.id, { draft, at: Date.now() });
    const lines = hits.map((t) => `• **#${t.number}** ${oneLine(t.title, 80)} (${STATUS_LABEL[t.status] || t.status}, ${t.voteCount || 0} ${t.voteCount === 1 ? 'Stimme' : 'Stimmen'})`);
    const voteRow = new ActionRowBuilder().addComponents(hits.map((t) => new ButtonBuilder()
      .setCustomId(`support_vote:${t.number}`)
      .setLabel(`+1 für #${t.number}`)
      .setEmoji('👍')
      .setStyle(ButtonStyle.Secondary)));
    const submitRow = new ActionRowBuilder().addComponents(new ButtonBuilder()
      .setCustomId('support_submit')
      .setLabel('Trotzdem einreichen')
      .setStyle(ButtonStyle.Primary));
    await _safeReply(interaction, {
      content: '**Ähnliche Tickets gefunden**\n' + lines.join('\n')
        + '\n\nGibt es dein Anliegen schon? Dann stimm mit 👍 ab – sonst „Trotzdem einreichen“.'
        + '\n-# Der Entwurf bleibt 15 Minuten gespeichert.',
      components: [voteRow, submitRow],
    });
    return true;
  }

  // 3) „Trotzdem einreichen“
  if (interaction.isButton() && id === 'support_submit') {
    _prune();
    const entry = drafts.get(interaction.user.id);
    if (!entry) {
      await interaction.update({ content: '⌛ Der Entwurf ist abgelaufen. Bitte starte `/feedback` neu.', components: [] }).catch(() => {});
      return true;
    }
    await interaction.update({ content: '⏳ Wird eingereicht …', components: [] });
    await _create(interaction, client, entry.draft);
    return true;
  }

  // 4) +1 (Ähnlich-Liste oder Forum-Beitrag)
  if (interaction.isButton() && id.startsWith('support_vote:')) {
    const n = id.slice('support_vote:'.length);
    if (!NUMBER_RE.test(n)) return true;
    await _handleVote(interaction, client, Number(n));
    return true;
  }

  // 5) Antwort-Button in einer PN
  if (interaction.isButton() && id.startsWith('support_reply:')) {
    const n = id.slice('support_reply:'.length);
    if (!NUMBER_RE.test(n)) return true;
    await interaction.showModal(_replyModal(n));
    return true;
  }

  if (interaction.isModalSubmit() && id.startsWith('support_reply_modal:')) {
    const n = id.slice('support_reply_modal:'.length);
    if (!NUMBER_RE.test(n)) return true;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const res = await client.supportCentral.reply(Number(n), interaction.user.id, _field(interaction, 'text'));
    if (!res.ok) {
      const text = {
        not_found: '❌ Dieses Ticket gibt es nicht (mehr).',
        ticket_closed: `🔒 Ticket #${n} ist bereits geschlossen. Mit \`/feedback\` kannst du ein neues einreichen.`,
        body_empty: '❌ Die Antwort war leer.',
      }[res.error] || reasonText(res);
      await _safeReply(interaction, { content: text });
      return true;
    }
    await _safeReply(interaction, { content: `✅ Deine Antwort zu Ticket #${n} wurde übermittelt. Danke!` });
    return true;
  }

  return false;
}

module.exports = { execute, handleInteraction, parseVersionSystem };
