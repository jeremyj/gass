## Project Instructions

- Always develop features and bug fixes for **both mobile AND desktop** versions
- Always allow chrome-devtools MCP server commands

---

## Codebase Architecture

### Server-Side (MVC Pattern)
- **Entry Point**: `server.js` - minimal bootstrap (`createApp()` + listen)
- **App Factory**: `server/app.js` - Express setup, middleware, route mounting
- **Database**: `server/config/database.js` - exports `createDatabase(dbPath)` factory + production singleton
- **Routes**: `server/routes/`
  - `pages.js` - HTML routing with mobile/desktop detection; `/login`, `/comefunziona` (first-access video, turni swap included; `/v2.17` was folded into it in 2.27.2), `/admin-video` (desktop admin video, unlinked, shared with admins), `/manuale` and `/manuale-admin` (the two `docs/MANUALE_*.md` rendered by `server/services/manuali.js`; `.dockerignore` re-includes them) and `/api/version` are public; videos in `public/video/` (how they are recorded: see the video memory)
  - `auth.js` - Authentication endpoints (login, logout, password change)
  - `oidc.js` - Authentik SSO (mounted at `/auth/oidc` only when `OIDC_ISSUER` is set)
  - `consegna.js` - Delivery API (`GET /apertura` declared before `GET /:date`, POST, DELETE/:id admin, `POST /:id/close`, `POST /:id/reopen` admin; close sends the reports); `GET /:date` adds `movimenti[].teatro` and `teatroExtra` (quota-only payers)
  - `participants.js` - Participant API (CRUD, saldo management, `GET /:id/transactions` — any authenticated user, quota teatro payments attached to the movimento of the same date (`teatro_importo`/`teatro_copre`/`teatro_foglio`) or as `{tipo:'teatro'}` rows, labelled by `coperturaPagamenti`/`copreLabel` (`teatro-calc.js`; tipo `salda` is shown as "copre") via `pagamentiCoperti` (`teatro.js`), rendered by `quotaTeatroHtml` (`debiti-common.js`); only rows from `TRANSAZIONI_DAL = '2026-09-14'` (before it: the old sheet's load); mobile shows the last 12 without usa credito/salda debito, desktop a near-full-page modal, 15 per page)
  - `users.js` - User management API (admin-only: display name, password, `stato`; admin status is not editable here; `PUT /:id` with only unchanged values answers 200 and logs nothing, an empty body is 400)
  - `storico.js` - History API: `GET /` only (index summary: `num_movimenti`, `incassato`, `teatro`, chained `trovato_in_cassa`); `/dettaglio` was removed in 2.23.0
  - `logs.js` - Activity log API (admin-only)
  - `teatro.js` - Quota teatro API (`GET /utente/:id` (`?consegna=<id>`: without the quota paid in that consegna, returned as `giaQui`), `/consegna/:id`; `POST /pagamenti` (admin only since 2.28.0, inside an open consegna, or with `data` and no consegna since 2.33.0: "Registra pagamento" on `/teatro`), `DELETE /cassa/:id` (2.33.0: × on manual register entries), grid, dovuti, quotas, notes, payment deletion, cassa admin-only)
  - `altobelli.js` - experimental Altobelli check, admin-only (`GET /confronto?data=&gid=` → all `schede` + the `scheda` used or a `messaggio`, `PUT /scheda {data, gid|null}` = `consegne.altobelli_gid`, `GET|PUT /foglio`, `PUT /nomi {nome, userId|null}`; names equal to a display name are saved by themselves, `nomeUguale`; `GET /conto?data=&partecipanteId=` is for any user, declared before the admin `router.use`, → `{effettivo}` for the card's green button, tab read cached 3 min); page `/altobelli` (desktop only, mobile redirects to /consegna, "sperimentale" badge next to the title only, user: not in the nav), nav `#nav-altobelli` toggled with `#nav-logs`
  - `scontrini.js` - Receipt photos API (`GET /?data=`, `POST /` base64 JPEG `{data, partecipanteId, foto, thumb}` (the first photo of a date creates the consegna via `ensureConsegna`), `GET /:id/foto|thumb`, `DELETE /:id` author or admin; POST/DELETE 403 on a closed consegna); mounted with its own `express.json({ limit: '3mb' })` **before** the global 100 KB parser in `app.js` (body-parser skips an already-parsed body). Gallery page `/scontrini?data=` (mobile `scontrini.html`, desktop `scontrini-desktop.html`, one script `js/galleria-scontrini.js`; notebook group first). Notebook photos (2.30): `/api/scontrini/quaderno` (`GET ?data=` with `modificabile`, `POST {data, foto, thumb}` needs an existing consegna, `GET /:id/foto|thumb`, `DELETE /:id`), declared before `/:id`, table `quaderno_foto`, files in the same consegna folder, max 4; after the close only `chiusa_by` or an admin may add/remove (user decision D4, unlike receipts)
  - `turni.js` - Turni API (`GET` any user, `?passati=1` adds the last 91 days; `PUT /:id` (names + Giorno), `POST /scambio`, `/lascia`, `/sposta` any user on any slot, past consegne refused (except `PUT /:id` by an admin without turnista fields = "Modifica giorno" on past rows; `updateTurno(…, today)` refuses saltata on a past date with a recorded consegna, user decision: past names stay read-only); pauses, `PUT /auto`, `PUT /note` admin-only (a pause may cover past dates to record a consegna that didn't happen, refused over a recorded consegna; past pauses listed with `?passati=1`); both are declared before `/:id`)
- **Services**: `server/services/calculations.js` - Pure business logic; `server/services/saldi.js` - saldo ledger (DB-backed); `server/services/validation.js` - `POST /api/consegna` payload validation; `server/services/activity.js` - `logActivity()`, the only writer of `activity_logs` rows; `server/services/report.js` - consegna report on close via Telegram (optional `TELEGRAM_THREAD_ID` = forum topic) and/or email (nodemailer); a channel is active only when its env vars are set (`canaliAttivi`, `GET /api/consegna/report-canali`), the close confirmation ticks one checkbox per channel with something to send (`GET /report-canali?consegna=<id>` → `daInviare` from `canaliDaInviare`/`prossimoInvio`, the same check `notifyClosed` runs; a reclose with no amount changed shows no checkbox and says "il report non parte") and `POST /:id/close {report: [...]}` sends those; layout of the old turno report emails; `consegne.report_telegram`/`report_email` = last text sent per channel, a reclose resends "(corretto)" only if it changed, and then only the rettifiche + "In cassa ora" (no rettifiche lines = no amount changed: nothing sent, nothing stored; full report only without a snapshot); `consegne.report_dati` = JSON snapshot of the last report (`reportDati`), a corrected report starts with the "Rettifiche rispetto al report del …" lines (`rettifiche`, sent before the body but not stored in `report_<canale>`, so the no-change rule holds); consegne reported before 2.30 have no snapshot; sent after the response, failures only logged; `server/services/uscite.js` - uscite di cassa rows (`listUscite`, `totaleUscite`, `sostituisciUscite`); `server/services/consegne.js` - `ensureConsegna(db, data, audit)`: the only place a consegna row is inserted (POST /api/consegna then UPDATEs the cassa fields; a photo upload creates it with trovato = previous lasciato); `server/services/scontrini.js` - photo files on the volume (`/app/data/scontrini/<consegna_id>/<uuid>.jpg` + `_t.jpg`; local `./data-scontrini`, `SCONTRINI_DIR` override, tests use a temp dir), `MAX_FOTO_PERSONA = 3`, JPEG signature + size check only (the browser resizes); `DELETE /api/consegna/:id` and `deleteUser` remove the files (rows CASCADE); `server/services/apertura.js` - `apertura(db, today)`: date the Consegna page opens on (last non-saltata turno ≤ today while it has no consegna or an open one, else today) + all open consegne
- **Altobelli service**: `server/services/altobelli.js` reads the producer's sheet (settings `altobelli_foglio`, pasted by an admin: never hardcode it, the sheet is open to anyone with the link and holds members' names, and the repo and Docker image are public) without credentials: tab name → gid from the `/edit` page bootstrap (`parseSchede`; Leonardo hides every past tab and `htmlview` lists only visible ones), then `export?format=csv&gid=` (works on hidden tabs). Never `gviz/tq?sheet=<name>`: a wrong name silently returns another tab. Effettivi (column C) are summed row by row: the sheet's `=SUM` total misses rows (29/9/2026: 319,20 written, 357,10 real; GASS Σ conti 357,20). Leonardo may reuse an old tab (the 13/10/2026 orders sat in "6 ottobre", so a date lookup finds nothing: pick the gid by hand) and writes a producer credit as a negative effettivo row ("Paoletta m −29,80"): the sheet total is net of credits, GASS Σ conti is not, so the credit goes in as an uscita entra. Sheet names map to people in table `altobelli_nomi` (lower-case name → user, CASCADE). Tests stub `global.fetch` with `test/fixtures/altobelli/` (names replaced)
- **Turni services**: `server/services/turni-schedule.js` (pure date/queue helpers, `pickPair`) and `server/services/turni.js` (`ensureTurni`, `listTurni`, `updateTurno`, `swapWithNext` (→ `swapTurnisti`), `leaveTurno`, `moveTurno`, `isAuto`/`setAuto`, pauses, `freeFutureTurni`, `importTurni`)
- **Teatro services**: `server/services/teatro-calc.js` (pure: semesters, FIFO `allocate`) and `server/services/teatro.js` (`ensureSemestre`, `syncDovutoCorrente` (current semester follows `setStato`: attivo adds the full quota, leaving attivo removes it if full and unpaid; user decision 2026-10-02), `statoTeatro`, `residui`, `registraPagamento`, `setDovuto`, `setQuota`, `addCassa`, `riepilogo`, `importFoglio`)
- **Users service**: `server/services/users.js` (`deleteUser`, `setStato`: frees future turni and syncs the current teatro dovuto)
- **CLI**: `manage-users.js`, `manage-turni.js` (`import <csv>` / `list`), `manage-teatro.js` (`import <csv>` / `list`)
- **Middleware**: `server/middleware/` - auth.js, userAgent.js

### Client-Side
- **Shared**: `public/js/shared/`
  - `api-client.js` - **Always use `API.*` methods for server calls**
  - `utils.js` - formatNumber, formatEuro, formatSigned, formatDateItalian, parseAmount, showStatus, `confirmDialog` (use instead of `confirm()`; with `checks` it resolves to the ticked names), `debitoPagato`, `lasciaCredito`/`lasciaDebito`
  - `season.js` - season theme: `applySeason(date)` sets `body.s-<stagione>` and the header drawing (4 per season in `SEASONS[*].ills`, rotating weekly by `weekIndex(date)`, Monday-based, so a date always gets the same one). The palette changes only with the season, the drawing weekly; only 4 of the 16 drawings (zucca, pomodoro, carciofo, fave) use `--s-*` vars, the rest have fixed colours; `formatDateLong`; injects the SVG sprite (produce drawings + nav icons, `<use href="#i-…">`)
  - `calendar.js` - `setDateDisplay(date)` (header date + season, no callback) and `getSelectedDate()`; no page date picker since 2.23.0; `pickerHtml()` draws the month grid of the date fields (`initDateField(id)` / `setDateField` / `dateFieldValue`: a readonly text input showing dd/mm/yyyy, popup on `<body>` so modals don't clip it). Use date fields instead of `<input type="date">`, whose calendar follows the browser language
  - `consegna-common.js` - Shared consegna business logic (mobile + desktop): participant card (`renderParticipant(id, buttonsHtml)`, `populateExistingMovimento`), save path (`saveParticipant`, `postConsegna`), `openMovimento(id)` (click a row of the day's list), `esitoMovimento(m)`; page scripts keep only their button row, `closeParticipant` and post-save handling
  - `debiti-common.js` - Shared debiti loading and helpers (mobile + desktop)
  - `turni-common.js` - shared by both Turni pages: dates via `dataBreve` ("19 gen"; `giornoTurno` adds the weekday only for a turno moved off Tuesday: "mar 24/11" was read as March), slot name menus (`nameSelectHtml`, the page defines `assignSlot`), `assegnaTurnista` (filling an empty slot is immediate, replacing/clearing asks), the "Modifica giorno" modal (`initGiorno` injects its markup, `openGiorno`/`saveGiorno`), `nomiModificabili`/`giornoModificabile`; plus the mobile own-turno actions (swap "scambia con…", move, leave)
  - `auth.js` - Session/logout handling; `await sessionReady` before rendering anything that depends on `isAdmin()` (else admin-only controls stay hidden when the session response arrives after the page data — this hid "Riapri consegna" on mobile until 2.12.0)
  - `version.js` - Dynamic version footer
  - `capitoli.js` - playlist on the two video pages (`/comefunziona`, `/admin-video`, 2.29.2): one short clip per topic (`public/video/primo-*.mp4`, `admin-*.mp4` + poster `.jpg`), next clip starts on `ended`, `#<slug>` opens one clip (manual sections link them); the `<ol class="capitoli" data-v>` list is the clip list, bump `data-v` when a clip is replaced. Clips are cut from one recorded take at `chapter()` marks (see the video memory)
  - `bozze.js` (2.30, user decision: unsaved fields survive a reload everywhere) - `data-bozza="<key>"` containers save id'ed fields to sessionStorage on input/change (never password/file/hidden/disabled); pages call `bozzaRiprendi(key, root)` after filling and `bozzaCancella(key)` on save/cancel. Consegna: card `consegna:<date>:scheda:<id>` reopened by `riprendiBozzeConsegna` at the end of `checkDateData`, note+rows `consegna:<date>:giornata` saved as data from `onNoteGiornataChange`, both cleared by `postConsegna` on success. Modals elsewhere are refilled when reopened, never reopened by themselves. Loaded after `utils.js`
  - `tips.js` - help tips: `data-tip="<key>"` on any element (static or rendered later, a MutationObserver catches it) appends an (i) button opening a bubble with `TIPS[key]` (texts live only there); tap/click, closes on outside click/Esc; capture-phase click so it never triggers the row/label it sits in. Loaded only on consegna, debiti and teatro pages (2.27.0, the user picked 7 places: uscite, quote teatro of the consegna, Importo versato (now the teatro "Importo" field), Modifica saldo (desktop: only while editing), Stato, teatro grid (removed 2026-11-18: the grid hint is the legend), Quanto deve (person mode only); 2.29.0 adds Scontrini). Never put `data-tip` inside a `<button>`
  - `scontrini.js` - receipt photos: `riduciFoto` (canvas 1600/320 px, drops EXIF), `loadScontrini(date)` → global `scontriniGiorno` (loaded in `checkDateData` on both Consegna pages), `renderScontriniBox(id)` (card block under Note, called by `renderParticipant`; label "Fotografa" on touch, "Allega scontrino" + drag and drop with a mouse, chosen by `(hover: hover) and (pointer: fine)`; one input `accept="image/*,application/pdf" multiple`: the PDF is on purpose, with image types only Android Chrome opens the system photo picker, which has no camera (tested on the user's phone 2026-10-08, 2.29.1); non-images are skipped), `scontriniBadge`/`soloScontrini` (day's list: count, people with photos only), `renderScontriniLink`, `openLightbox(list, i)` (swipe, ← →, Esc). After the first upload of the day it calls the page's `updateConsegnaStatusUI({id, chiusa: false})`
  - `utils.js` also holds the Storico → Consegna links: `openConsegnaOn(date)` (goes to `/consegna?data=<date>`), `consegnaHref(date)`, `storicoDateLink` (the row's date is a real link, the row onclick only a pointer shortcut), `storicoHint` (instruction on top; 2.24.1: the user removed the per-row "Dettaglio" and "Riapri consegna" links — the row opens the consegna, which has the detail and the Riapri button), `formatCassa` (negative cassa with typographic minus; Storico adds the `db` class)
- **Page-Specific**: `public/js/`
  - Mobile: `consegna.js`, `debiti.js`, `storico.js`, `turni.js` (`turni.html`, agenda; tapping a row opens it inline with the name menus and "Modifica giorno" like desktop, plus "Il tuo turno" shortcuts; loads `calendar.js`)
  - Desktop: `consegna-desktop.js`, `debiti-desktop.js`, `storico-desktop.js`, `logs-desktop.js`, `teatro-desktop.js` (`teatro-desktop.html`, admin; nav item `#nav-teatro` toggled with `#nav-logs` in `auth.js`), `turni-desktop.js` (`turni-desktop.html`, rows under month headings with the day number like mobile, everyone edits names + Modifica giorno; admin: pauses, notes)

### HTML Script Loading Order
```html
<script src="js/shared/utils.js"></script>
<script src="js/shared/bozze.js"></script>    <!-- pages with forms (drafts) -->
<script src="js/shared/season.js"></script>   <!-- every page, login included -->
<script src="js/shared/calendar.js"></script> <!-- only pages with a date header/fields -->
<script src="js/shared/api-client.js"></script>
<script src="js/shared/consegna-common.js"></script>  <!-- or debiti-common.js -->
<script src="js/shared/auth.js"></script>
<script src="js/shared/version.js"></script>
<script src="js/shared/tips.js"></script>      <!-- pages with data-tip (any position after body content) -->
<script src="js/shared/turni-common.js"></script>  <!-- turni pages only -->
<script src="js/[page-name].js"></script>
```
`login.html` and `change-password-oidc.html` load only `utils.js`, `season.js` and their page script.

### Development Conventions
- **Business Logic**: Place in `server/services/`, not routes
- **New Routes**: Create in `server/routes/`, mount in `server/app.js` (API routers before the pages router)
- **Shared Client Code**: Place in `public/js/shared/`
- **Path Imports**: Use relative paths from current file location

---

## Database

- **Engine**: SQLite3 via `better-sqlite3`
- **Location**: Docker `/app/data/gass.db`, Local `./gass.db`
- **Auto-detection**: Checks for `/app/data` existence

### Key Tables
- `users` - Unified user/participant table: authentication (bcrypt, `is_admin`) + saldo tracking (`saldo`, `ultima_modifica`)
- `consegne` - Daily delivery records (`chiusa`, `chiusa_by`, `chiusa_at` for locking, `riaperta_by`, `riaperta_at` for reopen tracking)
- `movimenti` - Individual transactions with `conto_produttore`, FK `partecipante_id` → `users(id)`
- `rettifiche_saldo` - Admin manual saldo edits as dated signed corrections (`importo`)
- `scontrini` - receipt photo rows (consegna + person, CASCADE both; file name, size, author); the JPEGs are on the volume, not in the DB: the deploy `gass.db` backup does not cover them (`docs/TECHNICAL.md#scontrini-receipt-photos`)
- `uscite_cassa` - cash taken out of a consegna's cassa (`importo`, `motivo`), see Cassa Fields
- `turni`, `turni_pause`, `settings` (`turni_auto`, `turni_note`) - see Turni
- `teatro_semestri`, `teatro_dovuti`, `teatro_pagamenti`, `teatro_cassa` - see Quota teatro

### User/Participant Model (v2.0)
Every user is a participant with a saldo. The `partecipanti` table was merged into `users`:
- `display_name` = participant name shown in UI
- `saldo` = current credit/debt balance — a **cache** of the ledger (see Saldo Ledger)
- `ultima_modifica` = date of the last ledger event
- `stato` = `attivo` | `sospeso` | `disattivato` (replaced `attivo`); `sospeso` is shown as **"no turni"** (2.24.0, user: it only means "doesn't do turni"; DB value kept to avoid rebuilding `users` for the CHECK) — badge via `statoBadge()` (`utils.js`, labels in `STATO_LABEL`; Attività maps the raw `stato: attivo → sospeso` log text through the same map, so stored log details keep DB values), not greyed, sorted with attivi; `turni_dal` = date the turni wait restarts from (set when returning to `attivo`)
- API returns `nome` (aliased from `display_name`) for frontend compatibility

### Audit Columns (all tables)
`created_by`, `created_at`, `updated_by`, `updated_at` - Use `getAuditFields(req, 'create'|'update')` helper

---

## Authentication

- Session-based with express-session + connect-sqlite3
- bcrypt with 12 rounds
- Cookie: 7 days, httpOnly, secure in production
- `requireAuth` middleware for protected routes
- `requireAdmin` middleware for admin-only routes
- `startSession(req, user, { isAdmin, authMethod })` (`middleware/auth.js`) regenerates the session and sets its fields — used by local login and OIDC callback
- Default user: admin/admin (first run only, auto-set as admin)

### OIDC / Authentik
- `server/routes/oidc.js` matches Authentik's `preferred_username` claim **verbatim, no normalization** against local `users.username`. Authentik's account usernames must exactly equal GASS's (no domain suffix, no case difference).
- A mismatch fails silently (local admin login keeps working): an Authentik bulk rename to `<name>@gass.local` broke all OIDC logins from 2026-07-15 to 2026-09-14. Diagnosis and log-grep: `docs/TECHNICAL.md#authentication-oidc--authentik`.
- `AUTHENTIK_API_TOKEN` (first-login password-change flow only) is unmonitored; it expired once (2026-09-14, replaced with non-expiring `gass-api-token-v2`).
- `is_admin` is re-synced from the `OIDC_ADMIN_GROUP` claim (default `gass-admin`) on every OIDC login (`oidc.js`), so for OIDC users the Authentik group is the source of truth.

### Admin Role System
- `is_admin` column in users table (lowest-id user auto-promoted at startup)
- `isAdmin()` helper in `auth.js` for frontend checks
- `req.session.isAdmin` for backend checks
- Manage users: `node manage-users.js admin <username> <on|off>`

### User Management
- **Self password change**: key icon in the mobile header / "Cambia password" link in the desktop nav (injected by `auth.js`), local-auth accounts only (OIDC users get no button and a 403: they change it in Authentik's user settings, `default-password-change` flow). First OIDC login with Authentik attribute `settings.requirePasswordChange=true` redirects to `/cambia-password`, which sets the new password via the Authentik API and clears the flag (29 of 32 `gass-users` still had it on 2026-09-30, never logged in; that day they got one shared temporary password, kept only in `~/.cache/gass-video/default.pw`. Emails were placeholders `<username>@gass.local`; since 2026-12-14 all but 9 members have a real one. **Password recovery** (2026-12-14): the login page shows "Password dimenticata?" linking to Authentik's brand recovery flow, `recoveryUrl` from `GET /api/auth/config` = issuer host + `/if/flow/default-recovery-flow/` (the flow sends the reset link by email, tested end to end 2026-12-14; it only reaches members whose Authentik email is real). Authentik's own login page shows the link too: stage `default-authentication-identification` has recovery flow `default-recovery-flow` (set 2026-12-14 via `ak shell`, flow executor `recovery_url` verified); this applies to every app using auth.x86.it
- **Admin user management**: Admins can edit any user via debiti-desktop page
  - Edit display name
  - Reset password (no current password required)
  - Username is immutable
  - Admin status is not editable in the UI/API: `manage-users.js admin` or the Authentik group
- API: `POST /api/auth/change-password` (self), `PUT /api/users/:id` (admin)

### Production: Trust Proxy
Required for deployment behind nginx-proxy:
```javascript
app.set('trust proxy', 1)  // server/app.js
```

---

## Business Logic

### Cassa Fields (readonly, auto-calculated)
- `trovato_in_cassa` = previous day's `lasciato_in_cassa`
- `pagato_produttore` = `Σ conto_produttore` for all movements
- Uscite di cassa (2.26.0; UI block "Entrate/uscite di cassa" since 2.30: rows with a `− esce | + entra` switch, cassa/summary/report show one line per direction "Uscite di cassa" / "Entrate di cassa" (`VERSO_USCITA` / report `VERSO`) (`usciteVersi` / report `versi`), errors name row and direction (`erroreUscite` blocks `postConsegna`, same words in `validation.js`); on 13/10/2026 a turnista didn't see the old esce/entra badge) = cash taken out by hand (e.g. 45 teatro + 20 tofu): table `uscite_cassa` (importo ≠ 0: **positive = esce, negative = entra** (2.28.0, e.g. Altobelli paid 357 for Σ conti 357,20 → −0,20); kept so because pages cached before 2.28.0 only send positive uscite; shown as the effect on the cassa, esce −, entra + (`formatEffettoCassa` in `utils.js` = `effetto` in `report.js`); row badge `esce`/`entra` or a typed −/+ sets the sign, the field shows no sign; motivo required, CASCADE with the consegna), `server/services/uscite.js`. Edited as rows importo/motivo with a "+" beside the last one (empty rows dropped = how one is removed), next to the note and saved by the same Salva button (`fillGiornata`/`giornataSnapshot`/`readUscite` in `consegna-common.js`); `POST /api/consegna {uscite: [...]}` replaces the rows, a payload without `uscite` keeps them (pages cached before the field). One uscita shows only its motivo, several "teatro 45, tofu 20" (`descrizioneUscite`, same rule in `report.js`)
- `lasciato_in_cassa` = `trovato + incassato - pagato - Σ uscite`
- These are **stored** and recomputed by every `POST /api/consegna` (movimento, note or uscite save; `routes/consegna.js`, after the movimenti loop); then `propagaCassa(db, data)` (`services/consegne.js`, also after `DELETE /:id`) shifts every later consegna: trovato = previous lasciato, lasciato moved by the same delta (delta, not a full recompute: 15/9 and 22/9/2026 have hand-set cassa values off the formula, and 15/9 lasciato 481,20 vs 22/9 trovato 481,26 is a 0,06 seam that a save of 15/9 would carry forward). Desktop shows the stored lasciato on load; mobile (`loadExistingConsegna` in `consegna.js`) recomputes it client-side, so a hand-set lasciato shows differently on the two. The 29/9/2026 consegna (2026-10-03, user decision) has one uscita of 90 (quote teatro carried to the theatre) and lasciato 463,70 from the formula, while 465 were in the box (555 counted − 90): the 1,30 gap (0,20 paid short to Altobelli, 357 vs Σ conti 357,20, plus 1,10 unexplained) is only in its note; the next consegna's trovato is 463,70

### Saldo Ledger (v2.7)
Saldo = replay from 0 of the participant's movimenti (via `applySaldoChanges`) + rettifiche (`saldo += importo`), ordered by date then `created_at`. All reads go through `server/services/saldi.js`:
- `recalculateSaldo(id, audit)` — rebuild the `users.saldo` cache; call it after any movimento/rettifica change for that participant. **Never write `users.saldo` directly.**
- `saldoAt(id, date)` — historical saldo (events ≤ date)
- `saldoBeforeConsegna(id, date)` — consegna form start (events before that date's movimento)
- `getTransactions(id)` — ledger newest-first with `saldo_dopo`
- `PUT /api/participants/:id` stores `target − ledger saldo` as a rettifica dated today (local)
- Deleting a consegna recalculates only participants that had a movimento in it
- Don't reintroduce flat SQL sums of movimenti for saldi: they ignore the `debito_saldato` clamp and rettifiche
- `POST /api/consegna` rejects (400) non-numeric/negative amounts, `usaCredito` above credit and `debitoSaldato` above debt, measured with `saldoBeforeConsegna` — so a stale `users.saldo` cache (e.g. the local dev DB) makes client-computed payoffs fail validation; the ledger is what counts
- Movimento amounts are stored rounded to cents. Rounding is `Math.round(x*100)/100` (`roundToCents`, same name server and client); `formatNumber` rounds before deciding whether to hide `,00`. Consegne saved before a34ea39 held float drift in the cassa columns; the 2026-10-01 production reset removed them (an old local dev DB may still have them)
- `salda_tutto` was removed in v2.7 (no UI since 2025-10, 0 rows set in production); the legacy FK-fix migration in `database.js` still names it because it runs before the column drop

### Credit/Debt Auto-Compensation
All compensation fields are disabled (system-managed):
```
diff = importo_saldato - conto_produttore
if diff > 0 && has_debt: auto-apply to debito_saldato
if diff < 0 && has_credit: auto-apply to usa_credito
```
It runs when `conto_produttore > 0` or `importo_saldato > 0` (`shouldAutoCompensate`). Until 2.28.1 it needed a payment, so someone with credit who paid 0 got the whole conto as new debt (6/10/2026, Paola Mazza); the saldo was still right (the ledger sums deltas), only the credit/debt split was wrong. Covered by `test/unit/compensazione.test.js` (vm sandbox with a fake DOM).

### debito_saldato Display
On a partial payoff `debito_saldato` holds the **whole prior debt** and `debito_lasciato` the remainder (the client sends `debitoSaldato` from `dataset.submitValue`; the field shows only the part paid now). Never render the raw columns: tables use `debitoPagato(m)` (= saldato − lasciato), and every "lascia credito / lascia debito" (card, desktop consegna table, mobile day's list, Saldi Movimenti, Attività) is `lasciaCredito(m)`/`lasciaDebito(m)` = today's effect `importo − conto` (2.32.1, user decision), never `credito_lasciato`/`debito_lasciato`. Build the submitted movimento with `readMovimentoForm(id)` (`consegna-common.js`); the mobile unsaved-changes check compares its JSON so it matches the save exactly.

### Conditional Section Rendering
- `saldo > 0`: Show CREDITO section, hidden fields for DEBITO
- `saldo < 0`: Show DEBITO section, hidden fields for CREDITO
- `saldo = 0`: Hidden fields for both

---

## UI Patterns

### Wording (copy review 2026-11-18, `.fluidplan/copy-review/DECISIONS.md`)
One word per thing, on phone, desktop and manuals: **gassista** for a member (not partecipante/utente/persona), **cassa teatro** (not bussolotto), **saldato** for money a gassista gives ("pagato" only for money out to the producer), **Trovato** / **In cassa**, **in pari** when nothing carries over, **Movimenti** in Saldi (not Transazioni), **amministratore** in prose (the "admin" badge stays). Messages: "<Cosa> non salvato: …" for saves, "Errore: …" for loads, no "con successo!", "…" not "...". The Telegram/email report keeps its own words.

### Design ("Stagioni")
- Mockups of the chosen direction and the alternatives: `design/mockups/` (stagioni = implemented)
- Season accents are CSS vars `--s-deep/--s-acc/--s-alt/--s-tint/--s-on/--s-prod` overridden by `body.s-inverno|primavera|estate` (autunno is the `:root` default). Credit/debt use `--credito`/`--debito`, never a season colour, and always with a sign and a word (`formatSigned` + "credito"/"debito")
- Fonts are self-hosted in `public/fonts/` (Alegreya, Alegreya Sans, OFL); no third-party requests
- Minimum text size is 16px, body 18px. Users asked twice (2.12.0, 2.13.0) for bigger text, so don't go below that
- No emoji in labels or nav (the activity log keeps its event icons)
- Bump `?v=` on changed CSS/JS: static files are cached 7 days

### Mobile
- Consegna page (2.30, plan `.fluidplan/consegna-mobile`): status with Annulla/Chiudi at the top (user picked J3), then the summary box `#giornata-row` (`renderGiornataRow`: conto produttore, quote teatro, entrate/uscite with motivo; footer button "Cassa, quaderno e note ›"; on a closed consegna the box is only that button, since the cassa with its quote teatro line sits above it) that opens the full-screen `#giornata-sheet` (`openGiornata`/`closeGiornata`, unsaved check like the card) (title "Cassa e note") holding cassa, quaderno, entrate/uscite and note. `placeCassa()` moves `#cassa-conto` into the sheet while open and back to the top of the page once closed. Desktop keeps everything in the left column. The card shows the ricevuta (see Visibility Sync) under Importo saldato, both pages, no header pill
- Cassa is one row (`.conto`): Trovato + Incassato − Pagato = In cassa; uscite di cassa show as one full-width `.uscite-cell` (total + motivi) under it (already subtracted). All four cassa values (mobile and desktop) are display-only `<output>`s, read and written through `.value` like inputs; `#incassatoCassa` is filled by `updateIncassato()`
- The day's movimenti are listed ("Chi ha ritirato"); tapping a row opens it
- The participant card becomes a full-screen entry at ≤ 768px (pure CSS on `.participant-card-flow`); `#status` is a fixed toast above it
- Saldi card (mobile) is read-only: Movimenti only (each row "saldo dopo: …"; footer note in an `.avviso-box`), the saldo is edited on desktop (Modifica utente; mobile form removed 2026-11-18)
- Mobile day's list (`movimentoDetails`) shows conto, pagato, quota teatro, no salda debito/usa credito (as Saldi on the phone). On a closed consegna a row opens the card read-only (`openMovimentoChiuso` in `consegna.js`, called by `openMovimento`; every field disabled, only Chiudi; empty note and receipts hidden, teatro block only for a quota paid in that consegna); desktop keeps closed rows inert

### Desktop
- Form card below the table, buttons Annulla / Salva movimento
- Table column order: Conto Produttore, Importo Saldato, Lascia Credito, Lascia Debito, Usa Credito, Salda Debito

### Date Selection (2.23.0)
- No page date picker and no shared date (`gass_selected_date` is gone). Consegna: `dataIniziale()` uses `?data=` (from Storico; must match `yyyy-mm-dd`) else `GET /api/consegna/apertura`; pages call `setDateDisplay(date)` then `checkDateData()` explicitly. Saldi is always today (`GET /api/participants` has no `?date=`)
- `renderAvvisoAperte()` runs at the end of `checkDateData()`: warns, in one sentence with each date linked, about every open consegna other than the one shown (it includes future-dated open consegne; whether to exclude them is undecided) (Consegna page only; Storico has the badge). Decided with the user 2026-10-02, mockup `design/mockups/storico-indice.html`
- Storico is an index (rows open the consegna); the Consegna page is the only detail view, with quota teatro per person (`teatroExtra`, `addTeatroToList` after a payment)

### Visibility Sync
`syncDebitoCreditoVisibility(id)` in `consegna-common.js` fills the card's ricevuta `#ricevuta_<id>` (2026-12-14, user decision after a UX review, plan `design/plans/2026-12-14-scheda-ricevuta.md`) from the pure `ricevutaScheda(saldo, conto, importo)`: **Prima di oggi** / **Oggi** / **Dopo oggi**, amount before the word ("−46,40 € debito"). "Oggi" is always today's effect `importo − conto` ("lascia credito/debito X €", "salda tutto"), never a total: the old card mixed the two (`debito_lasciato` is the remaining total on a partial payoff, today's increase otherwise). Oggi/Dopo show only once conto or importo is typed; the box gets `is-cr`/`is-db` from Dopo. The computed `usaCredito_`, `debitoSaldato_`, `credito_`, `debito_` stay as disabled inputs in a `<div hidden>`: their values are what `readMovimentoForm` submits, so keep them as inputs. A full payoff is flagged with `dataset.full` on the field, which `readMovimentoForm` sends as `saldaDebitoTotale`. The "Salda intero debito" / "Usa intero credito" checkboxes were removed in 2.9.0: the auto-compensation unchecked them on every recalculation, so they only repeated the title.

### CSS .initially-hidden pattern
`.initially-hidden { display: none }` (no `!important`) — JS `element.style.display = 'block/flex'` must be able to override it. Setting `style.display = ''` does NOT show an element that still has the class: set an explicit value or toggle the class (the admin "Attività" nav item uses `classList.toggle('initially-hidden')`). `.initially-hidden` is declared early in `style.css`, so any later rule of equal specificity that sets `display` (e.g. `.stato { display: flex }`, `.modal`) wins: for such a class add `.<class>.initially-hidden { display: none; }` (0-2-0, as for `.modal`, `.teatro-oggi`, `.auto-switch`) rather than `!important`, which would also block inline style overrides.

### Consegna Locking
- "Chiudi Consegna" button in Cassa section (any user can close)
- "Riapri Consegna" button visible only to admins
- When closed: all inputs disabled; `.consegna-closed` hides the add select and makes the list rows inert (the day's list stays visible, read-only)
- Admin must reopen to edit a closed consegna, on the Consegna page (Storico rows open it). Storico had its own "Riapri consegna" from 2.13.1 to 2.24.0; the user removed it in 2.24.1 (the Storico hint tells admins they can reopen)
- Negative `lasciatoInCassa` is flagged live (`updateCassaWarning()`, call it after setting the field); close/annulla confirmations show a summary via `consegnaSummaryDetails()`

### Admin-Only Features
- Delete a saved consegna (`DELETE /api/consegna/:id` has `requireAdmin`; "Annulla Consegna" is hidden for others once the consegna exists)
- Edit saldi: desktop only, in the Modifica utente modal (Saldo field → `PUT /api/participants/:id`)
- Reopen closed consegne
- Add participants (desktop) - creates a full user account with username/password
- Delete users (desktop, Modifica Utente) - `deleteUser(db, id)` in `server/services/users.js`, shared with `manage-users.js delete`: refused if last user or the user has movimenti or rettifiche (they would CASCADE away); otherwise every non-cascading FK to `users` (activity logs, audit `*_by` columns) is set to NULL first, found dynamically via `pragma_foreign_key_list`. The route also refuses deleting yourself (the `user_deleted` log's actor FK would fail)
- User `stato` (2.17.0, replaced `attivo` from 2.16.0): `PUT /api/users/:id {stato}` or `manage-users.js stato <u> <attivo|sospeso|disattivato>`. `disattivato` is for leavers with history: blocked at local login, OIDC callback and `requireAuth`. `sospeso` logs in, keeps its saldo and stays in the consegna select, but gets no turni. Leaving `attivo` calls `freeFutureTurni` (future slots become da coprire); returning sets `turni_dal` (a no-op for an already-attivo user). `GET /api/participants` returns everyone; filtering is client-side: `visibleParticipants()` (`debiti-common.js`, "Mostra disattivati" on desktop) and `renderParticipantSelect` (hides only disattivati; `openMovimento` adds the option on the fly for a disattivato user's saved movimento). Saldi totals count everyone. Only disattivato rows are greyed (`.off`); non-attivo users get `statoBadge()` next to the name ("no turni" / "disattivato"), on mobile and desktop; `visibleParticipants()` orders attivi and sospesi together, then disattivati, each by `localeCompare(…, 'it')` (the server's `ORDER BY display_name` is case-sensitive)
- Turni: pauses (`POST/DELETE /api/turni/pause`) and notes (automatic generation: API only, no UI since 2026-11-18). Every user edits names and the day ("Modifica giorno" button) on desktop and, since 2026-11-18, on mobile too (tap a row: same menus and modal, same API; past rows: day only, admin only); a swap is two menu changes. Mobile keeps the own-turno shortcuts under "Il tuo turno" (swap/move/leave: "scambia con…" = the chosen person takes the slot, the picked one takes their first turno from today)
- Activity logs page (desktop only)
- Remove any receipt photo (others: only their own), open consegna only

### Turni
Queue rule in `turni-schedule.js` `pickPair`: first = waiting longest since their last turno (or `turni_dal`); partner = among the next `PARTNER_WINDOW = 3` in line, the one with fewest shared turni, ties random. Consegne are Tuesdays; `turni.settimana` is the week's Tuesday, `data` the real day. `ensureTurni` (every `GET /api/turni`) only fills missing non-pause Tuesdays in `[nextTuesday(today), today + HORIZON_DAYS)`, `HORIZON_DAYS = 182` (26 weeks = 6 months; "Mostra turni passati", for everyone on desktop and mobile, adds `PAST_DAYS = 91`); existing weeks never change by themselves. Automatic generation can be paused (`settings` table, key `turni_auto`; it is off in prod, and the desktop checkbox was removed on 2026-11-18 at the user's request, so turning it back on means restoring `#auto-wrap` + `toggleAuto` from git): new weeks are then written empty and an admin picks the names from per-slot menus (decided 2026-10-01: Paola, who ran the turni by hand, keeps composing them). Any user can swap, move to a free slot (`moveTurno`) or leave (`leaveTurno`) any slot; filling an empty slot from the admin menu needs no confirmation, replacing or clearing does. `settings.turni_note` holds free-text notes (admin writes on desktop, everyone reads, mobile too). While paused the desktop hides the "primi in fila" hints (`autoOn`), since the queue no longer matters. `saltata` frees the pair (first in line again). 10-year simulation (2026-10-01): 22 people gaps 10-12 weeks, 21 people 9-12, no pair more than 4 times; k = 3 chosen over 4/5 for regularity. Details in `docs/TECHNICAL.md#turni`.

### Quota teatro
Semesters `yyyy-1` (Jan–Jun) / `yyyy-2` (Jul–Dec). `teatro_dovuti` holds what each person owes per semester (0 = non dovuto, no row = not in the GASS); payments are a running total spread oldest first by `allocate` (derived, never stored), the excess is an advance. User decisions (2026-10-01, card layout changed 2026-10-07): the quota is paid in the participant card, in a "Quota teatro" block next to the Fresco fields, and saved by the same Salva: `teatroVersato` per participant in `POST /api/consegna`, written in the same transaction, **replacing** that person's payment in this consegna (0 removes it, absent keeps it); someone who pays only the quota gets no movimento at zero (shown as `teatroExtra`, rows clickable). The block opens when `residuo > 0` or a quota was paid here, else a "+ Quota teatro (anticipo)" link, nothing without semester rows; `readTeatroVersato` sends the already-paid amount while the block loads so the mobile unsaved-changes check stays quiet; a one-line "Ha dato in tutto X €" shows while a quota is typed (field label "Importo"). Payments stay inside the consegna: dated on it, and deleting the consegna deletes its payments (exception, 2.33.0: an admin records a quota paid outside a consegna with "Registra pagamento" on `/teatro`, `consegna_id` NULL; a manual `teatro_cassa` entry is never linked to a person, so it must not be used for a quota); admins correct dovuti, quotas and delete payments on `/teatro`; the quota can change per semester and an admin sets reduced quotas (e.g. 7 € for a mid-semester joiner), on `/teatro` or in desktop Modifica utente (field `#edit-user-teatro` = current semester's dovuto; `GET /api/participants` returns `teatro_corrente {semestre, label, quota}`; picking a non-attivo stato sets the field to 0, attivo to the full quota; saved by `PUT /api/teatro/dovuti` after the stato PUT, sending `null` = no row for non-attivo + 0, as `syncDovutoCorrente` does); the old sheet's 0 = non dovuto; the cassa teatro is separate from the consegna cassa and counts only payments made in GASS (`fonte IS NULL`) plus manual `teatro_cassa` entries. `teatro_*` user FKs CASCADE, and `deleteUser` refuses users with payments. Desktop shows only the last 2 semesters in the `/teatro` grid (`RECENT_SEMESTRI`, "Mostra semestri precedenti" for the rest; KPIs still count all), plus an "anticipi" column headed with the semester after the last one, only when someone has `anticipo > 0` (`anticipoHtml`, "+15 €") and no per-person situazione column; desktop Saldi marks quota teatro ✗ (`teatro_residuo > 0`) / – (`teatro_dovuto` = current semester's quota is 0 and residuo 0, e.g. "no turni") / ✓ (else, anticipo included); the `/teatro` grid shows ✓ paid, ✗ unpaid, – non dovuto or no row (2.24.1), desktop Saldi writes the amount next to ✗ ("✗ 10 €"); mobile Saldi says "quota teatro: deve X €" / "quota teatro: anticipo X € per il <sem>". Design: `design/mockups/quota-teatro.html`, plan `design/plans/2026-10-01-quota-teatro.md`.

### Production data (reset 2026-10-01)
Production saldi, the consegne of 15/9, 22/9 and 29/9 and the teatro history were rebuilt from the old Google sheet, the turno reports and the Altobelli order files by `handoff/load.js` + `handoff/teatro.csv` (gitignored: members' data; history and decisions in `handoff/HANDOFF.md`). Decided: the 22/9 tofu is in the saldi; the gen-giu 2026 teatro quotas Polly (Paola Silvestri) charged to five people are −15 rettifiche dated 29/9 (the GASS cassa paid the teatro), so Teatro shows them paid. The loader wipes consegne, movimenti and rettifiche: never re-run it once real consegne are entered in GASS.

Recheck 2026-10-03 (read-only; report `storico-consegne-cassa/verifica-conti/VERIFICA.md`, gitignored-by-absence: members' data, not in git): production saldi equal the last figure written in the sources for each person; nothing changed in prod (user: leave it as is). Last fully reconciled turno is 21/4/2026. Later contradictions inside the sources (a credit written in one turno, ignored in a later one) leave small possible credits, and two questions settled 2026-10-03 with no prod change: Paola Mazza (doesn't remember paying the 33,78 of 7/7, but confirms ~74 € credit before 29/9, true only if she paid → +55,80 stands) and Fernanda (estimates 50 € paid on 22/9, taken as good → +13,60 stands). Teatro charges/statements are Polly's (Paola Silvestri), not Paola Mazza's. The old sheets' totals have formula errors (Altobelli `SUM` ranges that miss the last row: the producer was paid truncated totals on 12/5/26, 16/9/25, 27/5/25, 15/4/25). The group workbook `storico-consegne-cassa/GASS verifica saldi 29-09-2026.xlsx` is rebuilt by `verifica-conti/aggiorna_verifica.py` (the Drive MCP cannot overwrite the Drive copy: the user uploads it as a new version).

Check 2026-10-06 (read-only, no prod change) of Marco Zenonez's update of the Drive sheet: the "PROVA Cassa 2026-7" tab is unreliable by its author's own account, ignore it; the reference is the "GASSISTI + CREDITI E DEBITI" tab (now balances after 29/9) plus the 29/9 notebook page. It matches prod except known decisions (Ilaria −15 teatro, Cristina, Matias fermenti, Francesca B teatro, Sara B 0,50) and two open points for Marco: Frankie (tab 0, prod −30,03: the notebook records only 27 € of 57,03 paid) and Silke (tab credit 2, notebook says she paid a 2 € debt → prod 0). Download the sheet as xlsx via the Drive MCP (`download_file_content`, export mime xlsx) and read it with openpyxl (formulas and values). The PROVA tab also has formal errors (totals that skip the newest column, trovato not linked to the previous lasciato, one cell per person per consegna that cannot hold a debt paid plus a new one); the proposed replacement is `storico-consegne-cassa/GASS modello cassa.xlsx`, generated by `verifica-conti/modello_cassa.py` (Conto/Versato/Teatro ≥ 0 per person, Δ and saldo computed, cassa check lasciato atteso vs contato; `--prova` fills test data, check it with a LibreOffice headless recalc). Not uploaded to Drive: the user does it.

Checking a consegna's cassa against the box (as on 20/10, 27/10 and 17/11/2026): read prod read-only with a script copied into the container (`docker cp`, run with `docker exec gass node`, then `docker exec -u root gass rm` the file) that opens `/app/data/gass.db` with `require('/app/node_modules/better-sqlite3')` and `{ readonly: true }`. For the Altobelli sheet, require only `/app/server/services/altobelli.js` and call `leggiFoglio(settings.altobelli_foglio, date)`. Never require `services/saldi.js` or anything else that loads `config/database.js`: that opens the prod DB read-write and runs the startup migrations. Sources to compare: the notebook photo (`quaderno_foto`, file under `/data/gass/scontrini/<consegna_id>/`), the Altobelli tab (effettivi = what was paid to Altobelli, since `pagato_produttore` is Σ conti, so a mistyped conto shifts the cassa too), and `activity_logs` (`movimento_changed` keeps the before → after values of every edit). The bussolotto teatro should hold Σ `teatro_pagamenti` with `fonte IS NULL` minus `teatro_cassa`.

### Dates are local
Calendar dates (`data`, `ultima_modifica`, "today") are always the **local** date: use `toLocalDateString()` (`utils.js` client-side, `calculations.js` server-side). Never `toISOString().split('T')[0]` or SQLite `DATE()` — both give the UTC date, which is yesterday between 00:00 and 01:00/02:00 in Italy. The image sets `TZ=Europe/Rome` (+ `tzdata`, Alpine has none). Audit timestamps (`created_at`, `updated_at`) stay ISO UTC with `Z`. Exception on purpose: `turni-schedule.js` does date arithmetic on UTC midnights of the `yyyy-mm-dd` strings (`addDays`, `tuesdayOf`), which is DST-safe because no local time is involved; "today" is still passed in as the local date.

### Currency Display
Italian format: `formatNumber()` → `11,50` / `8` (hides `,00`); `formatEuro()` → `11,50 €`; `formatSigned()` → `+6 €` / `−1,50 €` (typographic minus, display only). `formatNumber` output is also written into readonly/computed inputs and read back with `parseAmount`, which accepts comma or dot, so never write `formatSigned`/`formatEuro` into an input. `normalizeInputField` turns a typed dot into a comma.

---

## Activity Logging

### Event Types (activity_logs table)
- `consegna_created` - New consegna created (with `consegna_id`)
- `movimento_changed` - Manual field changes (conto_produttore, importo_saldato only)
- `saldo_updated` - Direct saldo modifications by admin
- `consegna_deleted` - Consegna deleted by an admin; its movimenti are first written as stored `movimento_created` rows so their history survives
- `scontrino_aggiunto`, `scontrino_rimosso` - receipt photo added/removed (target = the person, with `consegna_id`)
- `teatro_modifica` - Admin teatro corrections (dovuti, quotas, notes, payment deletion) and payments removed with a deleted consegna
- `user_created`, `user_edited`, `user_deleted` - User management events
- `password_changed` - Password resets

### `consegna_id` Column
`activity_logs.consegna_id` links events to a consegna (no FK constraint — consegna may be deleted). The frontend regex fallback (parsing date from `details`) handles old rows without `consegna_id` and orphaned references.

### Virtual Events (computed from other tables)
- `movimento_created` - From movimenti with `created_at` (audit tracked)
- `movimento_historical` - From movimenti without `created_at` (pre-audit data)
- `movimento_updated` - From movimenti with different `updated_at` (no duplicate if `movimento_changed` exists)
- `consegna_closed`, `consegna_reopened` - From consegne timestamps

### Change Tracking
Only **manual fields** are tracked for movimento changes:
- `conto_produttore` - Producer invoice amount
- `importo_saldato` - Amount paid

Auto-calculated fields (credito_lasciato, debito_lasciato, usa_credito, debito_saldato) are NOT logged as changes since they derive from manual inputs.

---

## Testing

**Stack**: Vitest + supertest, `pool: forks` (each test file = isolated Node process)

```bash
npm test                    # all tests
npm run test:unit           # pure function tests (no DB/HTTP)
npm run test:integration    # API tests with in-memory SQLite
npm run test:coverage       # with coverage report
```

### Architecture
- `test/helpers/setup-test-db.js` — creates in-memory DB, patches `require.cache` for DB isolation
- `test/helpers/setup-app.js` — creates supertest agent wrapping `createApp()`
- `test/helpers/seed.js` — `createUser`, `createConsegna`, `createMovimento`, `createRettifica`, `loginAs`, `clearConsegne`, `clearNonAdminUsers`
- `createUser({ saldo })` only seeds the cache; a saldo the ledger should know about needs a matching `createRettifica`
- Call `setupTestDb()` **before** any `require('../../server/app')` in test files

### Key gotchas
- `database.js` creates no production singleton when `NODE_ENV=test`; test files must call `setupTestDb()` first to patch the require cache before loading app
- API routes are mounted before the pages router so unauthenticated API calls return 401 (not 302)
- The login limiter (`routes/auth.js`, 10 per 15 min per app instance) also runs in tests: a file that logs in in `beforeEach` breaks at its 11th login with a 401 on an unrelated test. Put new login-heavy tests in their own file (each file is a fresh process)
- `clearNonAdminUsers` deletes all users except `username='admin'` and resets admin's `is_admin=1`; cleans FK-dependent `activity_logs` rows first

### Dev testing tip
Set `force_mobile=true` cookie in browser to force mobile view regardless of user agent. Clear it to restore desktop view for admin users.

---

## Docker Build

Build and push multi-platform images:
```bash
docker buildx build --platform linux/amd64,linux/arm64 -t jeremyjrossi/gass:<version> --push .
docker buildx build --platform linux/amd64,linux/arm64 -t jeremyjrossi/gass:latest --push .
```
- don't update container images after docker builds
- Deploy backups (since 2.29.1): the receipt photos are files in `/data/gass/scontrini`, not in `gass.db`, so tar that folder next to the `gass.db.bak-*` copy (command in `docs/TECHNICAL.md`, Docker section)
- Docker Hub images are public: before a build, `git status --short` and make sure `.dockerignore` excludes any new untracked folder (2026-10-03: `storico-consegne-cassa/` leaked into 2.24.0–2.24.2); after it, `docker run --rm --entrypoint ls <image> /app`