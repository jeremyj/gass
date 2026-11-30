// ===== STATE MANAGEMENT =====

let participants = [];

// ===== UI HELPERS =====

function showAddForm() {
  document.getElementById('add-form').style.display = 'block';
  document.getElementById('new-name').value = '';
  bozzaRiprendi('nuovo-utente', document.getElementById('add-form'));
  document.getElementById('new-name').focus();
}

function hideAddForm() {
  document.getElementById('add-form').style.display = 'none';
  document.getElementById('new-name').value = '';
  document.getElementById('new-username').value = '';
  document.getElementById('new-password').value = '';
  bozzaCancella('nuovo-utente');
}

// ===== RENDERING =====

function renderParticipants() {
  const tbody = document.getElementById('participants-body');
  tbody.innerHTML = '';

  const list = visibleParticipants();
  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center">Nessun gassista</td></tr>`;
    return;
  }

  list.forEach(p => {
    const row = createParticipantRow(p);
    tbody.appendChild(row);
  });
}

function createParticipantRow(p) {
  const row = document.createElement('tr');
  const saldo = saldoLabel(p.saldo);
  const adminBadge = p.is_admin ? '<span class="admin-badge">admin</span>' : '';

  if (p.stato === 'disattivato') row.classList.add('off');

  row.innerHTML = `
    <td class="nm">${escapeHtml(p.nome)}${statoBadge(p.stato)}</td>
    ${isAdmin() ? `<td class="left">${escapeHtml(p.username) || '–'}${adminBadge}</td>` : ''}
    <td><span class="${saldo.cls ? `pill ${saldo.cls}` : 'mute'}">${saldo.amount}</span></td>
    ${p.teatro_residuo > 0
      ? `<td><span class="th-mark n" title="deve ${formatEuro(p.teatro_residuo)}">✗ ${formatEuro(p.teatro_residuo)}</span></td>`
      : p.teatro_dovuto === 0 && p.teatro_residuo === 0
        ? '<td><span class="th-mark" title="nessuna quota questo semestre">–</span></td>'
        : `<td><span class="th-mark p" title="${p.teatro_residuo < 0 ? `pagato; ${teatroLabel(p.teatro_residuo, p.teatro_anticipo_per).text}` : 'tutto pagato'}">✓</span></td>`}
    <td>${formatDateItalian(p.ultima_modifica)}</td>
    <td class="lk">
      <button type="button" class="btn btn-line btn-sm" onclick="showTransactionsModal(${p.id})">Movimenti</button>
      ${isAdmin() ? `<button type="button" class="btn btn-line btn-sm" onclick="showEditUserModal(${p.id})">Modifica utente</button>` : ''}
    </td>
  `;

  return row;
}

// ===== ADD GASSISTA =====

async function addParticipant() {
  const nome = document.getElementById('new-name').value.trim();
  const username = document.getElementById('new-username').value.trim();
  const password = document.getElementById('new-password').value;

  if (!nome || !username || !password) {
    showStatus('Tutti i campi sono obbligatori', 'error');
    return;
  }

  if (password.length < 8) {
    showStatus('La password deve essere di almeno 8 caratteri', 'error');
    return;
  }

  try {
    await API.post('/api/participants', { nome, username, password });
    showStatus('Gassista aggiunto', 'success');
    hideAddForm();
    loadParticipants();
  } catch (error) {
    showStatus('Gassista non aggiunto: ' + error.message, 'error');
  }
}

// ===== MOVIMENTI MODAL =====

// Almost full page, TRANSAZIONI_PAGINA rows per page, newest first
const TRANSAZIONI_PAGINA = 15;
let transazioni = [];
let transazioniPagina = 1;

function injectTransactionsModal() {
  if (document.getElementById('transactions-modal')) return;

  const modalHtml = `
    <div id="transactions-modal" class="modal" style="display:none;">
      <div class="modal-content modal-content-full">
        <div class="modal-header-row">
          <h3 id="transactions-modal-title">Movimenti</h3>
          <button type="button" class="modal-close-btn" onclick="closeTransactionsModal()" aria-label="Chiudi">&times;</button>
        </div>
        <div id="transactions-modal-body">
          <p>Caricamento…</p>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML('beforeend', modalHtml);
}

async function showTransactionsModal(id) {
  injectTransactionsModal();

  const participant = participants.find(p => p.id === id);
  const name = participant ? participant.nome : '';
  document.getElementById('transactions-modal-title').textContent = `Movimenti di ${name}`;
  document.getElementById('transactions-modal-body').innerHTML = '<p>Caricamento…</p>';
  document.getElementById('transactions-modal').style.display = 'flex';

  try {
    const result = await API.get(`/api/participants/${id}/transactions`);
    transazioni = result.transactions;
    transazioniPagina = 1;
    renderTransactionsTable();
  } catch (error) {
    document.getElementById('transactions-modal-body').innerHTML = `<p>Errore: ${escapeHtml(error.message)}</p>`;
  }
}

function transazioniVaiA(pagina) {
  transazioniPagina = pagina;
  renderTransactionsTable();
  document.querySelector('#transactions-modal .modal-content').scrollTop = 0;
}

function renderTransactionsTable() {
  const body = document.getElementById('transactions-modal-body');

  if (transazioni.length === 0) {
    body.innerHTML = '<p>Nessun movimento</p>';
    return;
  }

  const pagine = Math.ceil(transazioni.length / TRANSAZIONI_PAGINA);
  const pagina = transazioni.slice((transazioniPagina - 1) * TRANSAZIONI_PAGINA, transazioniPagina * TRANSAZIONI_PAGINA);

  const num = (value, cls = '') => value ? `<td class="${cls}">${formatNumber(value)}</td>` : '<td class="mute">–</td>';
  const teatroCell = t => t.teatro_importo ? `<td class="left">${quotaTeatroHtml(t, false)}</td>` : '<td class="mute">–</td>';
  const rows = pagina.map(t => {
    const saldo = saldoLabel(t.saldo_dopo);
    const saldoCell = `<td><span class="pill ${saldo.cls}">${saldo.amount}</span></td>`;

    if (t.tipo === 'rettifica') {
      return `
      <tr>
        <td class="left">${formatDateItalian(t.data)}</td>
        <td colspan="6" class="left">Rettifica manuale ${formatSigned(t.importo)}</td>
        ${teatroCell(t)}
        ${saldoCell}
        <td class="nt">${escapeHtml(t.note)}</td>
      </tr>
    `;
    }

    return `
      <tr>
        <td class="left">${formatDateItalian(t.data)}</td>
        ${num(t.conto_produttore)}
        ${num(t.importo_saldato)}
        ${num(t.credito_lasciato, 'cr')}
        ${num(debitoNuovo(t), 'db')}
        ${num(t.usa_credito)}
        ${num(debitoPagato(t))}
        ${teatroCell(t)}
        ${saldoCell}
        <td class="nt">${escapeHtml(t.note)}</td>
      </tr>
    `;
  }).join('');

  const pager = pagine <= 1 ? '' : `
    <div class="pagination">
      <button type="button" class="btn btn-line" onclick="transazioniVaiA(${transazioniPagina - 1})" ${transazioniPagina <= 1 ? 'disabled' : ''}>← Più recenti</button>
      <span class="page-info">pagina ${transazioniPagina} di ${pagine}</span>
      <button type="button" class="btn btn-line" onclick="transazioniVaiA(${transazioniPagina + 1})" ${transazioniPagina >= pagine ? 'disabled' : ''}>Meno recenti →</button>
    </div>`;

  body.innerHTML = `
    <table class="t">
      <thead>
        <tr>
          <th class="left">Data</th>
          <th>Conto</th>
          <th>Saldato</th>
          <th>Lascia credito</th>
          <th>Lascia debito</th>
          <th>Usa credito</th>
          <th>Salda debito</th>
          <th class="left">Quota teatro</th>
          <th>Saldo dopo</th>
          <th class="nt">Note</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    ${pager}
  `;
}

function closeTransactionsModal() {
  document.getElementById('transactions-modal').style.display = 'none';
}

// ===== INITIALIZATION =====

document.addEventListener('DOMContentLoaded', async () => {
  // Ensure user data is loaded before rendering participant rows
  await sessionReady;
  setDateDisplay(toLocalDateString());

  if (!isAdmin()) {
    const addBtn = document.getElementById('btn-add-participant');
    if (addBtn) addBtn.style.display = 'none';
    const thUsername = document.getElementById('th-username');
    if (thUsername) thUsername.style.display = 'none';
  } else {
    document.getElementById('show-inactive-wrap').classList.remove('initially-hidden');
  }

  document.querySelectorAll('input[name="edit-user-stato"]').forEach(r => r.addEventListener('change', onEditUserStatoChange));
  loadParticipants();
});

// ===== EDIT USER MODAL =====

let editingUserId = null;
let editingUserStato = null;
let editingUserTeatro = 0;

// Leaving attivo means no quota teatro; coming back means the full one (the field stays editable)
function onEditUserStatoChange(e) {
  const field = document.getElementById('edit-user-teatro');
  if (e.target.value !== 'attivo') field.value = '0';
  else if (parseAmount(field.value) === 0) field.value = formatNumber(teatroCorrente.quota);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

async function showEditUserModal(id) {
  editingUserId = id;

  try {
    const result = await API.get('/api/users');
    const user = result.users.find(u => u.id === id);
    if (!user) {
      showStatus('Utente non trovato', 'error');
      return;
    }

    document.getElementById('edit-user-username').textContent = user.username;
    document.getElementById('edit-user-displayname').value = user.displayName;
    document.getElementById('edit-user-password').value = '';
    document.getElementById('edit-user-saldo').value = formatNumber(participants.find(p => p.id === id)?.saldo || 0);
    document.getElementById('edit-user-error').style.display = 'none';
    editingUserStato = user.stato;
    document.querySelector(`input[name="edit-user-stato"][value="${user.stato}"]`).checked = true;
    editingUserTeatro = participants.find(p => p.id === id)?.teatro_dovuto || 0;
    document.getElementById('edit-user-teatro-label').textContent = `Quota teatro ${teatroCorrente.label}`;
    document.getElementById('edit-user-teatro-hint').textContent = `quota piena ${formatEuro(teatroCorrente.quota)}; 0 = non la paga`;
    document.getElementById('edit-user-teatro').value = formatNumber(editingUserTeatro);

    // Draft of name and saldo (the password is never stored)
    document.getElementById('edit-user-modal').dataset.bozza = `utente:${id}`;
    bozzaRiprendi(`utente:${id}`, document.getElementById('edit-user-modal'));

    document.getElementById('edit-user-modal').style.display = 'flex';
  } catch (error) {
    showStatus('Errore: ' + error.message, 'error');
  }
}

function closeEditUserModal() {
  const modal = document.getElementById('edit-user-modal');
  bozzaCancella(`utente:${editingUserId}`);
  delete modal.dataset.bozza;
  modal.style.display = 'none';
  editingUserId = null;
}

async function deleteUserFromModal() {
  const username = document.getElementById('edit-user-username').textContent;
  const ok = await confirmDialog({
    title: "Eliminare l'utente?",
    message: 'Questa azione non può essere annullata.',
    details: [['Utente', username]],
    confirmText: 'Elimina utente',
    danger: true
  });
  if (!ok) return;

  try {
    await API.delete(`/api/participants/${editingUserId}`);
    closeEditUserModal();
    showStatus('Utente eliminato', 'success');
    loadParticipants();
  } catch (error) {
    const errorDiv = document.getElementById('edit-user-error');
    errorDiv.textContent = error.message;
    errorDiv.style.display = 'block';
  }
}

async function submitEditUser() {
  const displayName = document.getElementById('edit-user-displayname').value.trim();
  const newPassword = document.getElementById('edit-user-password').value;
  const errorDiv = document.getElementById('edit-user-error');

  if (!displayName) {
    errorDiv.textContent = 'Il nome è obbligatorio';
    errorDiv.style.display = 'block';
    return;
  }

  if (newPassword && newPassword.length < 8) {
    errorDiv.textContent = 'La password deve essere di almeno 8 caratteri';
    errorDiv.style.display = 'block';
    return;
  }

  // Saldo: a change is stored as a rettifica dated today (PUT /api/participants/:id)
  const saldoField = document.getElementById('edit-user-saldo').value.trim();
  if (!/^[-−]?\d+([.,]\d{1,2})?$/.test(saldoField)) {
    errorDiv.textContent = 'Saldo non valido: scrivi un importo, negativo per un debito (0 se in pari)';
    errorDiv.style.display = 'block';
    return;
  }
  const nuovoSaldo = parseAmount(saldoField.replace('−', '-'));
  const saldoCambiato = roundToCents(nuovoSaldo) !== roundToCents(participants.find(p => p.id === editingUserId)?.saldo || 0);

  const teatroField = document.getElementById('edit-user-teatro').value.trim();
  if (!/^\d+([.,]\d{1,2})?$/.test(teatroField)) {
    errorDiv.textContent = 'Quota teatro non valida: scrivi un importo (0 se non la paga)';
    errorDiv.style.display = 'block';
    return;
  }
  const quotaTeatro = roundToCents(parseAmount(teatroField));

  const stato = document.querySelector('input[name="edit-user-stato"]:checked').value;
  // Sent after the stato change, which may already have moved the current semester's quota
  const teatroCambiato = quotaTeatro !== roundToCents(editingUserTeatro) || stato !== editingUserStato;
  if (stato !== editingUserStato && stato !== 'attivo') {
    const username = document.getElementById('edit-user-username').textContent;
    const saldo = saldoLabel(participants.find(p => p.id === editingUserId)?.saldo || 0);
    const ok = await confirmDialog({
      title: stato === 'sospeso' ? 'Togliere dai turni?' : "Disattivare l'utente?",
      message: (stato === 'sospeso'
        ? 'Non farà più turni; i suoi turni futuri restano da coprire.'
        : 'Non comparirà più negli elenchi e non potrà accedere; i suoi turni futuri restano da coprire.')
        + (saldo.cls && stato === 'disattivato' ? ` Attenzione: ha ancora ${saldo.amount} di ${saldo.word}.` : ''),
      details: [['Utente', username], ['Saldo', `${saldo.amount} ${saldo.word}`.trim()]],
      confirmText: stato === 'sospeso' ? 'Togli dai turni' : 'Disattiva utente',
      danger: stato === 'disattivato'
    });
    if (!ok) return;
  }

  const data = { displayName, stato };
  if (newPassword) {
    data.newPassword = newPassword;
  }

  try {
    await API.put(`/api/users/${editingUserId}`, data);
    if (saldoCambiato) await API.put(`/api/participants/${editingUserId}`, { saldo: nuovoSaldo });
    if (teatroCambiato) {
      // Not attivo and 0: no row, as the stato change does on its own (no row = not in the GASS that semester)
      const dovuto = stato !== 'attivo' && quotaTeatro === 0 ? null : quotaTeatro;
      await API.put('/api/teatro/dovuti', { userId: editingUserId, semestre: teatroCorrente.semestre, dovuto });
    }
    closeEditUserModal();
    showStatus('Utente aggiornato', 'success');
    loadParticipants();
  } catch (error) {
    errorDiv.textContent = error.message;
    errorDiv.style.display = 'block';
  }
}
