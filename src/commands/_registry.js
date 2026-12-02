/**
 * Statisches Command-Verzeichnis.
 *
 * esbuild kann `fs.readdirSync(commandsPath)` + dynamisches `require()` nicht
 * buendeln - deshalb werden alle Commands hier explizit aufgezaehlt. Neue
 * Commands hier eintragen (und in der Befehls-Uebersicht in visual).
 *
 * `file` bleibt fuer den Kunden-Filter (docs / sync-assets = Aaronius-Infra).
 * Aktiv-Filter (Profil/Modus): ./_filter.js (tickets/konto nur im zentralen Support-Modus).
 */

module.exports = [
  { file: 'bingo.js', command: require('./bingo') },
  { file: 'docs.js', command: require('./docs') },
  { file: 'feedback.js', command: require('./feedback') },
  { file: 'leaderboard.js', command: require('./leaderboard') },
  { file: 'konto.js', command: require('./konto') },
  { file: 'link.js', command: require('./link') },
  { file: 'meme-submit.js', command: require('./meme-submit') },
  { file: 'ssp.js', command: require('./ssp') },
  { file: 'sticker-submit.js', command: require('./sticker-submit') },
  { file: 'sync-assets.js', command: require('./sync-assets') },
  { file: 'tickets.js', command: require('./tickets') },
  { file: 'user.js', command: require('./user') },
  { file: 'wolpertinger.js', command: require('./wolpertinger') },
  { file: 'wolpertinger-submit.js', command: require('./wolpertinger-submit') },
];
