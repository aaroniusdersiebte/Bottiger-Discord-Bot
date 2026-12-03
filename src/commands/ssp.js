/**
 * /ssp — Schere-Stein-Papier Herausforderung starten
 *
 * Flow:
 * 1. User führt /ssp aus
 * 2. Ephemeral UI: Waffenwahl + (wenn verifiziert) Punkte-Einsatz
 * 3. Bestätigen → offene Challenge im Battle-Channel
 * 4. Jemand nimmt an → wählt Waffe ephemeral → sofortiges Ergebnis
 */

const { SlashCommandBuilder, MessageFlags } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ssp')
    .setDescription('Starte eine Schere-Stein-Papier Herausforderung'),

  async execute(interaction, client) {
    const gm = client.sspGameManager;
    const als = client.accountLinkService;
    const userId = interaction.user.id;

    let oldGameNote = '';
    if (gm.hasActiveGame(userId)) {
      const oldState = gm.cancelActiveGame(userId);
      if (oldState === 'posted') {
        oldGameNote = '⚠️ Dein altes Spiel (offene Herausforderung) wurde gelöscht.\n\n';
      } else {
        oldGameNote = '⚠️ Dein altes Spiel wurde gelöscht.\n\n';
      }
    }

    const isLinked = als.isLinked(userId);
    const game = gm.createGame(userId, interaction.user.displayName, isLinked);
    const reply = gm.buildConfigMessage(game.id, isLinked);
    reply.content = oldGameNote + reply.content;

    await interaction.reply({ ...reply, flags: MessageFlags.Ephemeral });
  }
};
