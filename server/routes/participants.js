const express = require('express');
const bcrypt = require('bcrypt');
const db = require('../config/database');
const { requireAuth, requireAdmin, getAuditFields } = require('../middleware/auth');
const { roundToCents, toLocalDateString } = require('../services/calculations');
const { currentSaldo, recalculateSaldo, getTransactions } = require('../services/saldi');
const { logActivity } = require('../services/activity');
const { deleteUser } = require('../services/users');
const teatro = require('../services/teatro');
const { semestreOf, semestreLabel, semestreDopo } = require('../services/teatro-calc');

const router = express.Router();

// Require authentication for all participant routes
router.use(requireAuth);

// Get all participants with their balances
router.get('/', (req, res) => {
  const timestamp = new Date().toISOString();
  console.log(`[PARTICIPANTS] ${timestamp} - GET request`);

  try {
    let participants = db.prepare(
      'SELECT id, username, display_name AS nome, saldo, ultima_modifica, is_admin, stato FROM users ORDER BY display_name'
    ).all();

    // Quota teatro still owed (negative = paid in advance) and the current semester's quota (0 = none)
    const oggi = toLocalDateString();
    teatro.ensureSemestre(db, oggi);
    const residui = teatro.residui(db);
    const dovuti = Object.fromEntries(db.prepare('SELECT user_id, dovuto FROM teatro_dovuti WHERE semestre = ?')
      .all(semestreOf(oggi)).map(r => [r.user_id, r.dovuto]));
    // An advance covers the semester after the person's last owed one (never before the next one)
    const ultimi = Object.fromEntries(db.prepare('SELECT user_id, MAX(semestre) s FROM teatro_dovuti GROUP BY user_id')
      .all().map(r => [r.user_id, r.s]));
    const anticipoPer = id => {
      const s = [ultimi[id], semestreOf(oggi)].filter(Boolean).sort().pop();
      return semestreLabel(semestreDopo(s));
    };
    participants = participants.map(u => ({
      ...u, teatro_residuo: residui[u.id], teatro_dovuto: dovuti[u.id] || 0,
      ...(residui[u.id] < 0 && { teatro_anticipo_per: anticipoPer(u.id) })
    }));

    console.log(`[PARTICIPANTS] ${timestamp} - Retrieved ${participants.length} participants`);
    // Current semester and its full quota, for the quota field of Modifica utente
    const sem = semestreOf(oggi);
    const quota = db.prepare('SELECT quota FROM teatro_semestri WHERE semestre = ?').get(sem).quota;
    res.json({ success: true, participants, teatro_corrente: { semestre: sem, label: semestreLabel(sem), quota } });
  } catch (error) {
    console.error(`[PARTICIPANTS] ${timestamp} - Error fetching participants:`, error);
    res.status(500).json({ success: false, error: 'Errore durante il recupero dei partecipanti' });
  }
});

// Quota teatro payments go on the movimento of their day (teatro_importo, teatro_copre); a day without
// a movimento gets its own 'teatro' row. They don't change the saldo: such a row shows the saldo of that day.
// transactions newest first (getTransactions), pagamenti oldest first (teatro.pagamentiCoperti)
function conQuoteTeatro(transactions, pagamenti) {
  const perGiorno = new Map();
  for (const p of pagamenti) {
    const g = perGiorno.get(p.data) || { tipo: 'teatro', data: p.data, teatro_importo: 0, copre: [], teatro_foglio: false };
    g.teatro_importo = roundToCents(g.teatro_importo + p.importo);
    g.copre.push(p.copre);
    g.teatro_foglio = g.teatro_foglio || p.fonte === 'foglio';
    perGiorno.set(p.data, g);
  }
  const out = transactions.map(t => {
    const g = t.tipo === 'movimento' && perGiorno.get(t.data);
    if (!g) return t;
    perGiorno.delete(t.data);
    return { ...t, teatro_importo: g.teatro_importo, teatro_copre: g.copre.join(', '), teatro_foglio: g.teatro_foglio };
  });
  for (const { copre, ...g } of perGiorno.values()) {
    // Saldo after the last event up to that day (out is newest first; same day: the teatro row on top)
    const i = out.findIndex(t => t.data <= g.data);
    const saldo = i === -1 ? 0 : out[i].saldo_dopo;
    out.splice(i === -1 ? out.length : i, 0, { ...g, teatro_copre: copre.join(', '), saldo_dopo: saldo });
  }
  return out;
}

// Get transactions for a specific participant
// The ledger before the first GASS consegna is the old sheet's load: not shown (user decision 2026-11-18)
const TRANSAZIONI_DAL = '2026-09-14';

router.get('/:id/transactions', (req, res) => {
  const timestamp = new Date().toISOString();
  const { id } = req.params;

  console.log(`[PARTICIPANTS] ${timestamp} - GET transactions for participant ID: ${id}`);

  try {
    const transactions = conQuoteTeatro(getTransactions(id), teatro.pagamentiCoperti(db, id, toLocalDateString()))
      .filter(t => t.data >= TRANSAZIONI_DAL);

    console.log(`[PARTICIPANTS] ${timestamp} - Retrieved ${transactions.length} transactions for participant ID: ${id}`);
    res.json({ success: true, transactions });
  } catch (error) {
    console.error(`[PARTICIPANTS] ${timestamp} - Error fetching transactions for participant ID ${id}:`, error);
    res.status(500).json({ success: false, error: 'Errore durante il recupero delle transazioni' });
  }
});

// Set participant saldo (admin only): recorded as a dated rettifica for the difference
router.put('/:id', requireAdmin, (req, res) => {
  const timestamp = new Date().toISOString();
  const { id } = req.params;
  const { saldo } = req.body;

  console.log(`[PARTICIPANTS] ${timestamp} - PUT request to update participant ID: ${id}, new saldo: ${saldo}€`);

  if (typeof saldo !== 'number' || !Number.isFinite(saldo)) {
    return res.status(400).json({ success: false, error: 'Saldo non valido' });
  }

  try {
    const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(id);
    const before = exists ? currentSaldo(id) : null;
    const importo = exists ? roundToCents(saldo - before) : 0;

    if (importo !== 0) {
      const audit = getAuditFields(req, 'create');
      db.transaction(() => {
        db.prepare(`
          INSERT INTO rettifiche_saldo (partecipante_id, data, importo, created_by, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(id, toLocalDateString(), importo, audit.created_by, audit.created_at);
        recalculateSaldo(id, audit);

        logActivity({
          eventType: 'saldo_updated',
          targetUserId: parseInt(id),
          actorUserId: req.session.userId,
          details: `saldo: ${before} → ${saldo}`,
          createdAt: timestamp
        });
      })();

      console.log(`[PARTICIPANTS] ${timestamp} - Successfully updated participant ID ${id} saldo from ${before}€ to ${saldo}€`);
    } else {
      console.log(`[PARTICIPANTS] ${timestamp} - No change needed for participant ID ${id}`);
    }

    res.json({ success: true });
  } catch (error) {
    console.error(`[PARTICIPANTS] ${timestamp} - Error updating participant ID ${id}:`, error);
    res.status(500).json({ success: false, error: 'Errore durante l\'aggiornamento del saldo' });
  }
});

// Add new participant (creates a user account, admin only)
router.post('/', requireAdmin, async (req, res) => {
  const timestamp = new Date().toISOString();
  const { nome, username, password } = req.body;

  console.log(`[PARTICIPANTS] ${timestamp} - POST request to create new participant: ${nome}`);

  // Validate required fields
  if (!nome || !username || !password) {
    return res.status(400).json({
      success: false,
      error: 'Nome, username e password sono obbligatori'
    });
  }

  if (password.length < 8) {
    return res.status(400).json({
      success: false,
      error: 'La password deve essere di almeno 8 caratteri'
    });
  }

  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const audit = getAuditFields(req, 'create');

    const result = db.prepare(`
      INSERT INTO users (username, password_hash, display_name, saldo, is_admin, created_by, created_at, updated_by, updated_at)
      VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?)
    `).run(username, passwordHash, nome, audit.created_by, audit.created_at, audit.updated_by, audit.updated_at);

    logActivity({
      eventType: 'user_created',
      targetUserId: result.lastInsertRowid,
      actorUserId: req.session.userId,
      details: `username: ${username}, display_name: ${nome}`,
      createdAt: timestamp
    });

    console.log(`[PARTICIPANTS] ${timestamp} - Successfully created participant: ${nome} (ID: ${result.lastInsertRowid})`);
    res.json({ success: true, id: result.lastInsertRowid });
  } catch (error) {
    console.error(`[PARTICIPANTS] ${timestamp} - Error creating participant ${nome}:`, error);
    if (error.message.includes('UNIQUE constraint failed')) {
      return res.status(400).json({ success: false, error: 'Username già esistente' });
    }
    res.status(500).json({ success: false, error: 'Errore durante la creazione del partecipante' });
  }
});

// Delete participant (deletes user account, admin only)
router.delete('/:id', requireAdmin, (req, res) => {
  const timestamp = new Date().toISOString();
  const { id } = req.params;

  console.log(`[PARTICIPANTS] ${timestamp} - DELETE request for participant ID: ${id}`);

  try {
    // Deleting yourself would leave the user_deleted log pointing at no actor
    if (Number(id) === req.session.userId) {
      return res.status(400).json({ success: false, error: 'Non puoi eliminare il tuo account' });
    }

    const participant = db.prepare('SELECT display_name, username FROM users WHERE id = ?').get(id);

    const refused = deleteUser(db, id);
    if (refused) {
      return res.status(400).json({ success: false, error: refused });
    }

    logActivity({
      eventType: 'user_deleted',
      actorUserId: req.session.userId,
      details: `username: ${participant?.username}, display_name: ${participant?.display_name}`,
      createdAt: timestamp
    });

    console.log(`[PARTICIPANTS] ${timestamp} - Successfully deleted participant: ${participant?.display_name || id} (ID: ${id})`);
    res.json({ success: true });
  } catch (error) {
    console.error(`[PARTICIPANTS] ${timestamp} - Error deleting participant ID ${id}:`, error);
    res.status(500).json({ success: false, error: 'Errore durante l\'eliminazione del partecipante' });
  }
});

module.exports = router;
