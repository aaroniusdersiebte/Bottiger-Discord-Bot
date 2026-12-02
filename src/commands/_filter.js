/**
 * Welche Commands sind in diesem Profil/Modus aktiv? EINE Quelle für index.js (Laden)
 * und deploy-commands.js (Registrierung bei Discord).
 *
 *  - customer: /docs + /sync-assets sind reine Aaronius-Produkt-Infra
 *  - requiresCentralSupport (/tickets, /konto): nur im zentralen Support-Modus
 *    (config.support.enabled – nie im Kunden-Profil), sonst unsichtbar
 */
const config = require('../config');
const botProfile = require('../botProfile');

const CUSTOMER_EXCLUDED = new Set(['docs.js', 'sync-assets.js']);

function isCommandEnabled(file, command) {
  if (botProfile.isCustomer && CUSTOMER_EXCLUDED.has(file)) return false;
  if (command && command.requiresCentralSupport && !config.support.enabled) return false;
  return true;
}

module.exports = { isCommandEnabled, CUSTOMER_EXCLUDED };
