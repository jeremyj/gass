// ===== SHARED UTILITY FUNCTIONS =====
// Used across consegna.js, storico.js, and debiti.js

// Escape HTML special characters to prevent XSS
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// User stato as shown in the UI: the stored value "sospeso" is shown as "no turni"
const STATO_LABEL = { attivo: 'attivo', sospeso: 'no turni', disattivato: 'disattivato' };

// Badge next to a name for users who are not attivo
function statoBadge(stato) {
  return stato && stato !== 'attivo' ? `<span class="admin-badge">${STATO_LABEL[stato]}</span>` : '';
}

// Display status message to user
function showStatus(message, type) {
  const status = document.getElementById('status');
  status.textContent = message;
  status.className = 'status ' + type;
  setTimeout(() => {
    status.className = 'status';
  }, 5000);
}

// Local calendar date as yyyy-mm-dd (toISOString() would give the UTC date)
function toLocalDateString(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

// Format date from yyyy-mm-dd to dd/mm/yyyy
function formatDateItalian(dateStr) {
  if (!dateStr) return '-';
  const [year, month, day] = dateStr.split('-');
  return `${day}/${month}/${year}`;
}

// Replace dot with the Italian decimal comma and validate decimal input in real-time
function normalizeInputField(input) {
  if (input.value.includes('.')) {
    const cursorPos = input.selectionStart;
    input.value = input.value.replace('.', ',');
    input.setSelectionRange(cursorPos, cursorPos);
  }

  const valid = /^-?\d*,?\d*$/.test(input.value);
  if (!valid && input.value !== '') {
    input.value = input.value.slice(0, -1);
  }
}

// Clear zero values on input focus for easier editing
function handleInputFocus(input) {
  if (parseAmount(input.value) === 0) {
    input.value = '';
  }
}

// Normalize decimal string (comma to dot)
function normalizeDecimal(value) {
  if (typeof value === 'string') {
    return value.replace(',', '.');
  }
  return value;
}

// Parse amount string to number with decimal normalization
function parseAmount(value) {
  const normalized = normalizeDecimal(value);
  return parseFloat(normalized) || 0;
}

// Round to 0.01€ (1 cent) - matches server-side rounding
function roundToCents(amount) {
  return Math.round(amount * 100) / 100;
}

// Format a number for display with the Italian decimal comma, hiding ,00 decimals.
// Also written into readonly inputs: parseAmount reads it back.
function formatNumber(value) {
  if (value === null || value === undefined) return '';
  const num = roundToCents(parseFloat(value));
  if (isNaN(num)) return '';
  return num % 1 === 0 ? num.toString() : num.toFixed(2).replace('.', ',');
}

// "11,50 €" — display only
function formatEuro(value) {
  return `${formatNumber(value)} €`;
}

// Cassa amounts: a negative one gets the typographic minus, a positive one no sign
function formatCassa(value) {
  return value < 0 ? `−${formatNumber(-value)}` : formatNumber(value);
}

// "+6 €" / "−1 €" (typographic minus) — display only, never written into inputs
function formatSigned(value) {
  const num = roundToCents(parseFloat(value) || 0);
  if (num === 0) return '0 €';
  return `${num > 0 ? '+' : '−'}${formatEuro(Math.abs(num))}`;
}

// Uscite di cassa shown as their effect on the cassa: an uscita (stored positive) is "−0,80",
// an entrata (stored negative) "+0,20". Same rule as `effetto` in server/services/report.js
function formatEffettoCassa(importo) {
  const num = roundToCents(importo || 0);
  if (num === 0) return '0';
  return `${num > 0 ? '−' : '+'}${formatNumber(Math.abs(num))}`;
}

// A leading − or + typed in an uscita amount: − = esce, + = entra (effect on the cassa)
function segnoDigitato(text) {
  const m = /^\s*([-−+])/.exec(text);
  if (!m) return { segno: null, resto: text };
  return { segno: m[1] === '+' ? 'entra' : 'esce', resto: text.slice(m[0].length) };
}

// On a partial debt payoff a movimento stores the whole prior debt in debito_saldato and the
// part still owed in debito_lasciato (so the ledger replay stays right). For display, split it
// into what was actually paid and what is genuinely new debt.
function debitoPagato(m) {
  return m.debito_saldato > 0 ? roundToCents(m.debito_saldato - (m.debito_lasciato || 0)) : 0;
}

// "Lascia credito / lascia debito" is always today's effect, importo − conto (as on the
// participant card), never the stored credito_lasciato/debito_lasciato
function lasciaCredito(m) {
  return Math.max(0, roundToCents((m.importo_saldato || 0) - (m.conto_produttore || 0)));
}

function lasciaDebito(m) {
  return Math.max(0, roundToCents((m.conto_produttore || 0) - (m.importo_saldato || 0)));
}

// In-page replacement for confirm(): resolves true/false.
// details: [[label, value], ...] shown as a list; danger: red confirm button.
// checks: [[name, label], ...] ticked checkboxes; then it resolves false or the names left ticked.
// azione: { nota, testo } a highlighted note with a third button; pressing it resolves 'azione'.
function confirmDialog({ title, message = '', details = [], checks = [], azione = null, confirmText = 'Conferma', danger = false }) {
  return new Promise(resolve => {
    const modal = document.createElement('div');
    modal.className = 'modal confirm-modal';
    const rows = details.map(([label, value]) =>
      `<div class="confirm-detail"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`
    ).join('');
    const boxes = checks.map(([name, label]) =>
      `<label class="confirm-check"><input type="checkbox" name="${escapeHtml(name)}" checked> ${escapeHtml(label)}</label>`
    ).join('');
    modal.innerHTML = `
      <div class="modal-content" role="alertdialog" aria-modal="true">
        <h3>${escapeHtml(title)}</h3>
        ${message ? `<p class="confirm-message">${escapeHtml(message)}</p>` : ''}
        ${rows}
        ${azione ? `<div class="confirm-azione"><p>${escapeHtml(azione.nota)}</p><button type="button" class="btn btn-line" data-answer="azione">${escapeHtml(azione.testo)}</button></div>` : ''}
        ${boxes}
        <div class="modal-buttons">
          <button type="button" data-answer="no">Annulla</button>
          <button type="button" data-answer="yes" class="${danger ? 'btn-danger' : 'btn-save'}">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;

    const close = answer => {
      const ticked = [...modal.querySelectorAll('.confirm-check input:checked')].map(i => i.name);
      document.removeEventListener('keydown', onKey);
      modal.remove();
      resolve(answer === 'azione' ? answer : answer && checks.length ? ticked : answer);
    };
    const onKey = e => { if (e.key === 'Escape') close(false); };

    modal.addEventListener('click', e => {
      if (e.target === modal) return close(false);
      const answer = e.target.closest('[data-answer]')?.dataset.answer;
      if (answer) close(answer === 'azione' ? answer : answer === 'yes');
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(modal);
    modal.querySelector('[data-answer="no"]').focus();
  });
}

// ===== STORICO → CONSEGNA =====

// The consegna page on a given date
function consegnaHref(dateStr) {
  return `/consegna?data=${dateStr}`;
}

function openConsegnaOn(dateStr) {
  window.location.href = consegnaHref(dateStr);
}

// Storico: the date is a real link (keyboard, new tab); the row onclick is only a pointer shortcut
function storicoDateLink(dateStr, label) {
  return `<a class="row-link" href="${consegnaHref(dateStr)}" onclick="event.stopPropagation()">${label}</a>`;
}

// Storico: link to the consegna's photo gallery (receipts and notebook; a real link, not the row shortcut)
function galleriaLink(c) {
  const n = c.num_scontrini;
  const testo = c.num_quaderno ? `${n + c.num_quaderno} foto` : `${n} scontrin${n === 1 ? 'o' : 'i'}`;
  return `<a class="link" href="/scontrini?data=${c.data}" onclick="event.stopPropagation()"><svg class="ico" aria-hidden="true"><use href="#i-foto"/></svg> ${testo}</a>`;
}

// Storico instruction: the Consegna page has the detail and, for admins, "Riapri consegna"
function storicoHint(verbo) {
  return `<p class="hint hint-top">${verbo} una consegna per vederne il dettaglio${isAdmin() ? ' o riaprirla' : ''}.</p>`;
}

// 'mar', 'mer', … for a yyyy-mm-dd date (local)
function weekdayShort(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('it-IT', { weekday: 'short' }).replace('.', '');
}

// 'ottobre', … for a yyyy-mm-dd date (local)
function monthName(dateStr) {
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('it-IT', { month: 'long' });
}
