/**
 * /tickets - eigene Tickets im zentralen Ticket-System (nur zentraler Support-Modus;
 * ohne ihn wird der Befehl weder geladen noch registriert, siehe commands/_filter.js).
 */
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { STATUS_EMOJI, STATUS_LABEL, TYPE_EMOJI, oneLine, reasonText, mdEscape } = require('../utils/ticketTexts');

const MAX_LIST = 15;

module.exports = {
  requiresCentralSupport: true,

  data: new SlashCommandBuilder()
    .setName('tickets')
    .setDescription('Zeigt deine Bug-Meldungen und Ideen mit Status'),

  async execute(interaction, client) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    if (!client.supportCentral) {
      await interaction.editReply({ content: '🔒 Das Ticket-System ist hier nicht verfügbar.' });
      return;
    }
    const res = await client.supportCentral.mine(interaction.user.id);
    if (!res.ok) {
      await interaction.editReply({ content: reasonText(res) });
      return;
    }
    const tickets = Array.isArray(res.data.tickets) ? res.data.tickets : [];
    const linked = !!res.data.linked;
    const footer = linked
      ? '\n🔗 Alle Details und Verläufe: https://aaronius.com/dashboard/tickets'
      : '\n💡 Verknüpfe dein aaronius.com-Konto mit `/konto verknuepfen`, dann siehst du deine Tickets auch unter aaronius.com/dashboard/tickets.';

    if (!tickets.length) {
      await interaction.editReply({ content: `Du hast noch keine Tickets. Mit \`/feedback\` meldest du einen Bug oder reichst eine Idee ein.${footer}` });
      return;
    }

    const lines = tickets.slice(0, MAX_LIST).map((t) => {
      const parts = [`${STATUS_EMOJI[t.status] || '🎫'} **#${t.number}** ${TYPE_EMOJI[t.type] || ''} ${mdEscape(oneLine(t.title, 70))}`];
      const meta = [STATUS_LABEL[t.status] || t.status];
      if (t.voteCount) meta.push(`👍 ${t.voteCount}`);
      if (t.resolvedInVersion) meta.push(`erledigt in v${String(t.resolvedInVersion).replace(/^v/i, '')}`);
      parts.push(`— ${meta.join(' · ')}`);
      return parts.join(' ');
    });
    const more = tickets.length > MAX_LIST ? `\n-# … und ${tickets.length - MAX_LIST} weitere` : '';
    await interaction.editReply({
      content: `**Deine Tickets**\n${lines.join('\n')}${more}\n${footer}`.slice(0, 2000),
    });
  },
};
