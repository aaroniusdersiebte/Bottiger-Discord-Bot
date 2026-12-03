/**
 * /konto verknuepfen | trennen - aaronius.com-Konto mit der Discord-ID verbinden
 * (nur zentraler Support-Modus). Den Einmal-Code erzeugt der Nutzer im Dashboard
 * auf aaronius.com; beim Verknüpfen werden seine Discord-Tickets dem Konto zugeordnet.
 */
const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { reasonText } = require('../utils/ticketTexts');

module.exports = {
  requiresCentralSupport: true,

  data: new SlashCommandBuilder()
    .setName('konto')
    .setDescription('aaronius.com-Konto mit Discord verknüpfen')
    .addSubcommand((sub) => sub
      .setName('verknuepfen')
      .setDescription('Verknüpft dein aaronius.com-Konto (Code aus dem Dashboard)')
      .addStringOption((o) => o
        .setName('code')
        .setDescription('Einmal-Code von aaronius.com/dashboard')
        .setMinLength(4)
        .setMaxLength(16)
        .setRequired(true)))
    .addSubcommand((sub) => sub
      .setName('trennen')
      .setDescription('Hebt die Verknüpfung mit deinem aaronius.com-Konto auf')),

  async execute(interaction, client) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const central = client.supportCentral;
    if (!central) {
      await interaction.editReply({ content: '🔒 Kontoverknüpfung ist hier nicht verfügbar.' });
      return;
    }

    if (interaction.options.getSubcommand() === 'trennen') {
      const res = await central.unlink(interaction.user.id);
      if (!res.ok) {
        await interaction.editReply({ content: reasonText(res) });
        return;
      }
      await interaction.editReply({
        content: res.data.unlinked
          ? '✅ Verknüpfung getrennt. Neue Tickets landen nicht mehr in deinem aaronius.com-Konto.'
          : 'ℹ️ Dein Discord-Konto war mit keinem aaronius.com-Konto verknüpft.',
      });
      return;
    }

    const code = interaction.options.getString('code', true).trim();
    const res = await central.link(code, interaction.user.id, interaction.user.username);
    if (!res.ok) {
      const text = {
        invalid_code: '❌ Der Code ist ungültig oder abgelaufen. Erzeuge unter aaronius.com/dashboard einen neuen (gültig 15 Minuten).',
        already_linked_other: '❌ Dein Discord-Konto ist schon mit einem anderen aaronius.com-Konto verknüpft. Trenne es zuerst mit `/konto trennen`.',
      }[res.error] || reasonText(res);
      await interaction.editReply({ content: text });
      return;
    }
    const n = Number(res.data.claimed) || 0;
    await interaction.editReply({
      content: `✅ Verknüpft – ${n} ${n === 1 ? 'Ticket' : 'Tickets'} übernommen. Du findest sie jetzt auch unter https://aaronius.com/dashboard/tickets.`,
    });
  },
};
