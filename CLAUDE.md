# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Projektübersicht

Discord Bot für Stream Visualizer - ermöglicht Wolpertinger-Customization (TTS-Charakter-Anpassung), Stats-Abfragen und Verifizierung direkt aus Discord.

**Wichtiger Kontext:** Diese Codebase läuft in WSL, aber die Projekte werden nach Windows kopiert und dort gebuildet. Debugging findet in Windows statt, nicht in WSL.

## Entwicklungsumgebung

### Commands

```bash
# Dependencies installieren
npm install

# Bot starten
npm start

# Dev-Modus mit Auto-Reload
npm run dev

# Discord Commands registrieren (nach Änderungen an Commands)
npm run deploy
```

### Command-Registrierung

- Mit `DISCORD_GUILD_ID`: Commands sind sofort verfügbar (für Testing)
- Ohne `DISCORD_GUILD_ID`: Commands sind global, aber bis zu 1 Stunde Wartezeit

## Architektur

### Dual-Mode System

Der Bot unterstützt zwei Betriebsmodi:

1. **API-Mode**: Wenn Stream Visualizer läuft → Nutzt API-Endpoints (`/api/assets`, `/api/user/:username`, `/api/verify`)
2. **Standalone-Mode**: Wenn Visualizer aus ist → Direkter File-Access auf `users.json` und `pending-verifications.json`

**Automatische Modus-Erkennung:**
- `ModeDetector` (src/services/ModeDetector.js): Health-Check via API alle 60 Sekunden
- `UserService` (src/services/UserService.js): Wrapper der automatisch zwischen API und File-Access wechselt

### Service-Layer

**UserService** (src/services/UserService.js)
- Zentrale Service-Schicht für alle User- und Asset-Operationen
- Methoden: `getAssets()`, `getUser(username)`, `createVerificationCode(username, customization)`, `canCustomizeCharacter(username)`
- Automatisches Routing zwischen API-Mode und Standalone-Mode

**ApiClient** (src/services/ApiClient.js)
- Axios-Wrapper für Stream Visualizer API
- Endpoints: `/api/assets`, `/api/user/:username`, `/api/verify`, `/health`
- Auth: `X-API-Key` Header

**AssetManager** (src/services/AssetManager.js)
- Lädt Assets direkt aus dem Filesystem (für Standalone-Mode)
- Kategorien: `hintergrund`, `koerper`, `kopf`, `augen`, `hut`, `rahmen`, `mund`
- Caching: 5 Minuten

**ModeDetector** (src/services/ModeDetector.js)
- Erkennt ob Visualizer läuft via API-Health-Check
- Re-Check alle 60 Sekunden

### Command-System

**Command-Struktur:** Alle Commands in `src/commands/`
- Müssen exportieren: `data` (SlashCommandBuilder) und `execute(interaction, client)` Funktion
- Automatisches Laden beim Bot-Start

**Wolpertinger-Command** (src/commands/wolpertinger.js):
- `/wolpertinger customize`: 6-stufiger Auswahl-Prozess mit Select-Menus und Button-Bestätigung
- `/wolpertinger show`: Zeigt aktuellen Charakter und Stats
- Verwendet Message Component Collectors (5 Min Timeout)
- Cooldown: 24 Stunden pro User

### Konfiguration

**config.js** (src/config.js):
- Lädt `.env` via dotenv
- Strukturiert: `discord`, `api`, `paths`, `bot`

**Wichtige Umgebungsvariablen:**
- `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID` (optional)
- `API_URL`, `API_KEY` (muss mit Stream Visualizer übereinstimmen)
- `VISUALIZER_PATH`, `USERS_JSON_PATH`, `ASSETS_PATH`, `PENDING_VERIFICATIONS_PATH` (für Standalone-Mode)

### Client-Erweiterungen

Discord.js Client wird erweitert mit:
- `client.commands` (Collection): Alle geladenen Commands
- `client.apiClient` (ApiClient): Stream Visualizer API-Wrapper
- `client.userService` (UserService): Dual-Mode User-Verwaltung

## Wichtige Datenstrukturen

### User-Objekt (users.json)

```json
{
  "username": {
    "character": {
      "hintergrund": "asset.png",
      "koerper": "asset.png",
      "kopf": "asset.png",
      "augen": "asset.png",
      "hut": "asset.png",
      "rahmen": "asset.png",
      "mundFrames": ["frame1.png", "frame2.png"]
    },
    "stats": {
      "ttsCount": 0,
      "donationCount": 0,
      "totalDonated": 0,
      "subCount": 0,
      "points": 0,
      "lastCharacterCustomization": 0
    }
  }
}
```

### Pending Verification (pending-verifications.json)

```json
{
  "CODE123": {
    "code": "CODE123",
    "username": "username",
    "customizationData": { "hintergrund": "asset.png", ... },
    "createdAt": 1234567890,
    "expiresAt": 1234567890,
    "createdBy": "discord-bot"
  }
}
```

## Neue Commands hinzufügen

1. Erstelle `src/commands/deincommand.js`
2. Exportiere `data` (SlashCommandBuilder) und `execute(interaction, client)`
3. Nutze `client.userService` für User-Operationen
4. Nutze `client.apiClient` nur wenn du direkt API-Zugriff brauchst
5. Commands neu registrieren: `npm run deploy`
6. Bot neu starten: `npm start`

## Wolpertinger Customization Flow

1. User führt `/wolpertinger customize username:foo` aus
2. Cooldown-Check via `UserService.canCustomizeCharacter()`
3. Assets laden via `UserService.getAssets()` (API oder File)
4. 6 Schritte: Select-Menus für jede Kategorie (hintergrund, koerper, kopf, augen, hut, rahmen)
   - Option "Zufällig" für jede Kategorie
   - Message Component Collectors mit 5 Min Timeout
5. Bestätigungs-Buttons (✅ Bestätigen / ❌ Abbrechen)
6. Code-Generierung via `UserService.createVerificationCode()`
   - API-Mode: POST `/api/verify`
   - Standalone-Mode: Schreibt in `pending-verifications.json`
7. User erhält 6-stelligen Code mit 5 Min Ablaufzeit
8. User schreibt `!verify CODE` im Twitch/YouTube Chat
9. Stream Visualizer liest Code aus `pending-verifications.json` und wendet Customization an

## Bild-Freigabe (Custom-Avatare + Fanart)

`config.imageReview.mode` (env `ZAPPIFY_IMAGE_REVIEW_MODE`, von Zappify beim Spawn gesetzt):

- **`app`** (Default): Der Bot reicht eingereichte Bilder an `POST /api/discord/pending-image`
  (`ApiClient.submitPendingImage`) — die Freigabe passiert im Zappify-Tab "Discord-Bot".
  - `/wolpertinger upload` → API-Einreichung, Zappify erzeugt den Verify-Code und gibt ihn zurück.
  - Fanart: `src/events/fanartForward.js` leitet Bilder aus `config.userImage.channels`
    automatisch weiter (kein 📺-Mod-Reaktion mehr).
  - `reactionHandler` registriert die ✅/❌/📺-Handler in diesem Modus **nicht**.
- **`emoji`**: alter Flow unverändert (Mod reagiert im Discord mit ✅/❌ bzw. 📺).
- **`both`**: Fanart läuft über beide Wege; Custom-Avatare laufen wie in `app` über die App.

**Rückkanal**: `src/services/AppEventQueueService.js` pollt `config.paths.pendingBotNotifications`
(`pending-bot-notifications.json`, von Zappify geschrieben) und stellt Freigabe-/Ablehn-DMs zu.

**Command-Übersicht**: Bei Command-Änderungen die Liste in Zappify
`src/shared/discordBotCommands.js` mitpflegen (wird im Discord-Bot-Tab angezeigt).

## Eigenständiger Betrieb (ohne Zappify)

- `start-bot.vbs` (versteckt) bzw. `start-bot.bat` (sichtbar) starten `node scripts/standalone.js`:
  Supervisor für `node src/index.js` (cwd Repo-Root, `.env`), Neustart mit Backoff 5 s → max 5 min
  (Zähler zurück nach 10 min stabilem Lauf), Log `logs/standalone.log` (Rotation 5 MB, 1 Backup).
- Der Supervisor schreibt die Kind-PID im Zappify-Format nach `config/zappify-bot.pid.json`
  (`{pid, entry, startedAt}`, entry = absoluter Pfad zu `src/index.js`) → Zappify übernimmt den
  laufenden Bot statt ihn doppelt zu starten. Zusätzlich `config/standalone-bot.lock.json`.
- **Einzel-Instanz** (`src/utils/pidFile.js`, früh in `src/index.js`): läuft laut PID-Datei oder
  Lock ein ANDERER Bot-Prozess (lebt + Kommandozeile enthält `entry`) → Exit-Code 3. Die eigene PID
  in der PID-Datei zählt nicht (Zappify schreibt sie direkt nach dem spawn) – deshalb das separate
  Lock des Supervisors. Exit 3 → Supervisor wartet 60 s und versucht es erneut.
- `--deploy` ist vom Instanz-Check ausgenommen (läuft parallel zum Bot).

## Zentraler Support-Modus (nur Betreiber-Bot)

Aktiv, wenn `ZAPPIFY_SUPPORT_URL` + `DISCORD_SUPPORT_SECRET` gesetzt sind und das Profil nicht
`customer` ist (`config.support.enabled`). Sonst exakt altes Verhalten über die Zappify-API.

- API: `src/services/SupportCentralService.js` → Supabase-Edge-Function `discord-support`
  (Aktionen siehe Kopfkommentar `visual/public/supabase/functions/discord-support/index.ts`).
  Secret nie loggen, Logs nur Ticket-Nummern.
- `/feedback` → `src/support/centralFeedback.js` (Präfix `support_` für alle Komponenten):
  Eligibility → Bug/Idee → Formular → Ähnlich-Suche (+1 oder „Trotzdem einreichen“) → `create`.
- Ideen zusätzlich als Forum-Beitrag (`SUPPORT_FORUM_CHANNEL_ID`, `SupportForumService`, Status-Tags
  „Neu/Angenommen/In Arbeit/Erledigt/Abgelehnt“). **Bugs nie ins Forum**, nie Staff-Antworten öffentlich.
- Rückkanal: `SupportNotificationPoller` (alle 60 s `pending` → PNs → `mark`).
- `/tickets`, `/konto verknuepfen|trennen` nur in diesem Modus (Filter `src/commands/_filter.js`,
  gilt für Laden UND `deploy-commands.js`).
- Einmal-Import alter lokaler Tickets: `node scripts/import-local-tickets.js [--dry-run]`.

**Env-Variablen:** `ZAPPIFY_SUPPORT_URL`, `DISCORD_SUPPORT_SECRET`, `SUPPORT_FORUM_CHANNEL_ID` (optional).

## Discord.js Patterns

**Interaction Types:**
- `interaction.isChatInputCommand()`: Slash-Commands
- `interaction.isStringSelectMenu()`: Select-Menus
- `interaction.isButton()`: Buttons

**Deferring:**
- `interaction.deferReply({ ephemeral: true })`: Bei länger dauernden Operationen
- `interaction.editReply()`: Nach defer

**Message Component Collectors:**
```javascript
const collector = interaction.channel.createMessageComponentCollector({
  filter: i => i.user.id === userId && i.customId === 'my_id',
  time: 300000, // 5 Min
  max: 1
});
```

**Custom IDs:** Immer mit User-ID suffixen um Cross-User-Konflikte zu vermeiden
- Beispiel: `select_hintergrund_${userId}`, `confirm_${userId}`


<!-- ÜBERTRAG-IGNORE-PATTERNS -->
## Übertrag Sync - Ignorierte Dateien

Diese Dateien/Ordner werden vom Übertrag-Sync ignoriert:

**Immer ignoriert:**
- `[too-windows]`
- `docs`

<!-- /ÜBERTRAG-IGNORE-PATTERNS -->