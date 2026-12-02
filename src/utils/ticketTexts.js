/**
 * ticketTexts - gemeinsame Nutzer-Texte des Ticket-Systems (lokal über Zappify und
 * zentraler Support-Modus). Stil/Farben wie Zappify `src/shared/discordTickets.js`
 * (buildDmEmbed) und die Status-Texte aus `locales/de/discordTickets.json`.
 */

const COLORS = Object.freeze({
  bug: 0xFF453A, idea: 0xFFD60A, progress: 0xFF9500, accepted: 0x0A84FF, done: 0x30D158, ask: 0x847CF7, closed: 0x8E8E93,
});
const TYPE_EMOJI = Object.freeze({ bug: '🐞', idea: '💡', question: '❓' });
const TYPE_LABEL = Object.freeze({ bug: 'Bug', idea: 'Idee', question: 'Frage' });

const STATUS_LABEL = Object.freeze({
  new: 'Neu',
  accepted: 'Angenommen',
  in_progress: 'In Arbeit',
  waiting_user: 'Wartet auf dich',
  done: 'Erledigt',
  rejected: 'Abgelehnt',
});
const STATUS_EMOJI = Object.freeze({
  new: '🆕', accepted: '📋', in_progress: '🛠️', waiting_user: '⏳', done: '✅', rejected: '❌',
});

function formatWait(sec) {
  const s = Math.max(1, Number(sec) || 1);
  return s >= 90 ? `${Math.ceil(s / 60)} Minuten` : `${s} Sekunden`;
}

/** Ablehnungsgrund (Zappify-API oder zentrales System) in einen freundlichen Satz übersetzen. */
function reasonText(res) {
  switch (res && (res.reason || res.error)) {
    case 'banned': return '🚫 Du kannst gerade keine Tickets einreichen.';
    case 'too_many_open': return `⏳ Du hast schon ${res.max || 'mehrere'} offene Tickets. Sobald eins bearbeitet ist, kannst du wieder etwas einreichen.`;
    case 'cooldown': return `⏳ Kurz durchatmen: Du kannst in ${formatWait(res.retryInSec)} wieder ein Ticket einreichen.`;
    case 'image_rejected': return '❌ Der Screenshot konnte nicht verarbeitet werden. Bitte als PNG/JPG erneut versuchen.';
    case 'title_too_short': return '❌ Der Titel ist zu kurz.';
    case 'text_too_short': return '❌ Bitte beschreib es etwas genauer.';
    case 'offline': return '😴 Der Streamer ist gerade nicht erreichbar (Zappify läuft nicht). Bitte später erneut versuchen.';
    case 'unreachable': return '😴 Das Ticket-System ist gerade nicht erreichbar. Bitte später erneut versuchen.';
    default:
      if (res && res.status === 403) return '🔒 Das Ticket-System ist gerade ausgeschaltet.';
      return '❌ Das hat leider nicht geklappt. Bitte später erneut versuchen.';
  }
}

function oneLine(s, max) {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim();
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
}

function mdEscape(s) {
  return String(s ?? '').replace(/([\\`*_~|>#[\]()])/g, '\\$1');
}

function quote(s, max = 3500) {
  const v = String(s ?? '').replace(/\r\n/g, '\n').trim();
  const clipped = v.length > max ? `${v.slice(0, max - 1)}…` : v;
  return `> ${mdEscape(clipped).replace(/\n/g, '\n> ')}`;
}

/**
 * PN-Embed zum zentralen Ticket.
 * @param {{number:number, title:string, type:string}} ticket
 * @param {'accepted'|'in_progress'|'done'|'rejected'|'waiting_user'|'supportReply'|'released'|'autoClosed'} kind
 * @param {{message?:string, version?:string}} [opts]
 */
function buildCentralDmEmbed(ticket, kind, opts = {}) {
  const n = ticket.number;
  const type = TYPE_LABEL[ticket.type] || 'Ticket';
  const texts = {
    accepted: { color: COLORS.accepted, text: `Danke! Dein Ticket **#${n}** (${type}) wurde angenommen und steht jetzt auf der Liste.` },
    in_progress: { color: COLORS.progress, text: `An deinem Ticket **#${n}** (${type}) wird gerade gearbeitet.` },
    done: { color: COLORS.done, text: `Dein Ticket **#${n}** (${type}) ist erledigt. Danke fürs Melden!` },
    rejected: { color: COLORS.bug, text: `Dein Ticket **#${n}** (${type}) wurde leider abgelehnt.` },
    waiting_user: { color: COLORS.ask, text: `⏳ Zu deinem Ticket **#${n}** (${type}) brauchen wir noch eine Rückmeldung von dir.` },
    supportReply: { color: COLORS.ask, text: `💬 Antwort zu deinem Ticket **#${n}** (${type}):` },
    released: { color: COLORS.done, text: `🎉 Dein Ticket **#${n}** (${type}) ist erledigt in Zappify **${mdEscape(opts.version || '')}**. Danke fürs Melden!` },
    autoClosed: { color: COLORS.closed, text: `Dein Ticket **#${n}** (${type}) wurde automatisch geschlossen, weil länger keine Rückmeldung kam. Mit \`/feedback\` kannst du jederzeit ein neues einreichen.` },
  };
  const def = texts[kind] || texts.accepted;
  const lines = [def.text];
  if (opts.message) lines.push('', quote(opts.message));
  if (kind === 'supportReply' || kind === 'waiting_user') lines.push('', 'Antworte über den Button unten.');
  return {
    title: oneLine(`${TYPE_EMOJI[ticket.type] || '🎫'} #${n} · ${ticket.title || ''}`, 250),
    color: def.color,
    description: lines.join('\n').slice(0, 3900),
  };
}

/** Antwort-Button (Roh-JSON) unter einer PN zum zentralen Ticket. */
function replyComponents(number) {
  return [{
    type: 1,
    components: [{ type: 2, style: 1, custom_id: `support_reply:${number}`, label: 'Antworten', emoji: { name: '✉️' } }],
  }];
}

module.exports = {
  COLORS,
  TYPE_EMOJI,
  TYPE_LABEL,
  STATUS_LABEL,
  STATUS_EMOJI,
  formatWait,
  reasonText,
  oneLine,
  mdEscape,
  buildCentralDmEmbed,
  replyComponents,
};
