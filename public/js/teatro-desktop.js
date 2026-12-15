// Teatro, desktop (admins): quota teatro per person and semester, the cassa teatro log

let dati = null;
let editing = null; // { userId, semestre } of the cell whose dovuto is being changed

const cellOf = (p, semestre) => p.righe.find(r => r.semestre === semestre);

// ✓ when the semester is covered, red – when something is missing, grey when not owed; amounts in the tooltip
function cellHtml(p, s) {
  const r = cellOf(p, s.semestre);
  const click = `onclick="openDovuto(${p.id}, '${s.semestre}')"`;
  if (!r) return `<td class="c"><button type="button" class="g x" ${click} title="Non era nel GASS">–</button></td>`;
  if (r.dovuto === 0) return `<td class="c"><button type="button" class="g x" ${click} title="Non dovuto">–</button></td>`;
  const paid = r.pagato >= r.dovuto;
  return `<td class="c"><button type="button" class="g ${paid ? 'p' : 'n'}" ${click} title="${formatNumber(r.pagato)}/${formatEuro(r.dovuto)}">${paid ? '✓' : '✗'}</button></td>`;
}

// The semester after the last one: where what someone paid beyond every owed semester goes
function semestreDopo(sem) {
  const [y, h] = sem.split('-').map(Number);
  return h === 1 ? `${y}-2` : `${y + 1}-1`;
}
const semLabel = sem => `${sem.split('-')[1]}° sem. ${sem.split('-')[0]}`;

function anticipoHtml(p, label) {
  if (!(p.anticipo > 0)) return '<td class="c"></td>';
  return `<td class="c"><span class="g a" title="pagato in anticipo per il ${label}">+${formatEuro(p.anticipo)}</span></td>`;
}

// Same order as Saldi: attivi and "no turni" (sospeso), then disattivati, each alphabetical
const STATO_ORDER = { attivo: 0, sospeso: 0, disattivato: 1 };

// Only the last 2 semesters unless "Mostra semestri precedenti" is ticked
const RECENT_SEMESTRI = 2;

function renderGrid() {
  const showOld = document.getElementById('show-old').checked;
  document.getElementById('show-old-wrap').classList.toggle('initially-hidden', dati.semestri.length <= RECENT_SEMESTRI);
  const semestri = showOld ? dati.semestri : dati.semestri.slice(-RECENT_SEMESTRI);
  const persone = [...dati.persone].sort((a, b) => STATO_ORDER[a.stato] - STATO_ORDER[b.stato] || a.nome.localeCompare(b.nome, 'it'));
  // Advances column only when someone has paid ahead
  const ultimo = dati.semestri[dati.semestri.length - 1];
  const prossimo = ultimo && persone.some(p => p.anticipo > 0) ? semLabel(semestreDopo(ultimo.semestre)) : null;
  document.getElementById('teatro-head').innerHTML = `<tr><th class="left">Gassista</th>${semestri.map(s =>
    `<th class="c"><button type="button" class="link-btn" onclick="editQuota('${s.semestre}')" title="Cambia la quota">${escapeHtml(s.label)}<br><small>${formatEuro(s.quota)}</small></button></th>`).join('')}${prossimo ? `<th class="c">${escapeHtml(prossimo)}<br><small>anticipi</small></th>` : ''}<th class="left">Note</th></tr>`;
  document.getElementById('teatro-body').innerHTML = persone.map(p => `
    <tr class="${p.stato === 'disattivato' ? 'off' : ''}">
      <td class="nm">${escapeHtml(p.nome)}${statoBadge(p.stato)}</td>
      ${semestri.map(s => cellHtml(p, s)).join('')}
      ${prossimo ? anticipoHtml(p, prossimo) : ''}
      <td><input type="text" class="nota-in" value="${escapeHtml(p.nota || '')}" placeholder="nota" onchange="saveNota(${p.id}, this.value)"></td>
    </tr>`).join('');
  const tot = s => persone.reduce((acc, p) => acc + (cellOf(p, s.semestre)?.pagato || 0), 0);

  const current = semestri[semestri.length - 1];
  document.getElementById('kpi-saldo').textContent = formatEuro(dati.saldo);
  document.getElementById('kpi-sem-label').textContent = `Versato per il ${current ? current.label : 'semestre'}`;
  document.getElementById('kpi-sem').textContent = current ? formatEuro(roundToCents(tot(current))) : '–';
  document.getElementById('kpi-mancanti').textContent = formatEuro(roundToCents(persone.reduce((acc, p) => acc + Math.max(p.residuo, 0), 0)));
}

// The cassa log: manual entries plus the quotas paid in GASS, grouped by day
function renderCassa() {
  const byDay = {};
  dati.pagamenti.filter(p => !p.fonte).forEach(p => { (byDay[p.data] = byDay[p.data] || []).push(p); });
  const quote = Object.entries(byDay).map(([data, list]) => ({
    data, importo: roundToCents(list.reduce((acc, p) => acc + p.importo, 0)), quote: list
  }));
  const voci = [...dati.cassa.map(c => ({ ...c, manual: true })), ...quote].sort((a, b) => b.data.localeCompare(a.data));
  document.getElementById('cassa-list').innerHTML = voci.length === 0
    ? '<li class="hint">Nessuna voce nella cassa teatro</li>'
    : voci.map(v => `<li><span>${formatDateItalian(v.data)} · ${v.manual ? `${escapeHtml(v.descrizione)} <button type="button" class="link-btn danger" onclick="deleteCassa(${v.id})" title="Elimina questa voce">×</button>`
        : 'quote: ' + v.quote.map(p => `${escapeHtml(p.nome)} ${formatEuro(p.importo)} <button type="button" class="link-btn danger" onclick="deletePagamento(${p.id})" title="Elimina questo pagamento">×</button>`).join(', ')}</span>
        <b class="${v.importo < 0 ? 'db' : 'cr'}">${formatSigned(v.importo)}</b></li>`).join('');
}

function openDovuto(userId, semestre) {
  const p = dati.persone.find(x => x.id === userId);
  const s = dati.semestri.find(x => x.semestre === semestre);
  const r = cellOf(p, semestre);
  editing = { userId, semestre };
  document.getElementById('dovuto-title').textContent = `${p.nome}, ${s.label}`;
  setDovutoLabel(false);
  document.getElementById('dovuto-importo').value = formatNumber(r ? r.dovuto : s.quota);
  document.getElementById('dovuto-hint').textContent = `Quota del semestre: ${formatEuro(s.quota)}. Per chi entra a metà semestre metti la quota ridotta.`;
  const modal = document.getElementById('dovuto-modal');
  modal.dataset.bozza = `teatro-dovuto:${userId}:${semestre}`;
  bozzaRiprendi(modal.dataset.bozza, modal);
  modal.classList.remove('initially-hidden');
}

function closeDovuto() {
  const modal = document.getElementById('dovuto-modal');
  if (modal.dataset.bozza) bozzaCancella(modal.dataset.bozza);
  delete modal.dataset.bozza;
  modal.classList.add('initially-hidden');
  modal.classList.remove('quota-mode');
  editing = null;
  quotaSem = null;
}

// The field is the person's "Quanto deve" or a semester's "Quota"; the (i) tip only fits the first
function setDovutoLabel(quota) {
  document.getElementById('dovuto-label-persona').style.display = quota ? 'none' : '';
  document.getElementById('dovuto-label-quota').style.display = quota ? '' : 'none';
}

// dovuto: undefined = read the field, 0 = non dovuto, null = not in the GASS that semester
async function saveDovuto(dovuto) {
  const value = dovuto === undefined ? parseAmount(document.getElementById('dovuto-importo').value) : dovuto;
  if (value !== null && !(value >= 0)) return showStatus('Importo non valido', 'error');
  try {
    await API.put('/api/teatro/dovuti', { ...editing, dovuto: value });
    closeDovuto();
    showStatus('Importo dovuto aggiornato', 'success');
    await loadTeatro();
  } catch (error) {
    showStatus('Quota non salvata: ' + error.message, 'error');
  }
}

// The same modal edits a semester's quota (quotaSem set) or one person's dovuto (editing set)
let quotaSem = null;

function editQuota(semestre) {
  const s = dati.semestri.find(x => x.semestre === semestre);
  editing = null;
  quotaSem = semestre;
  document.getElementById('dovuto-title').textContent = `Quota ${s.label}`;
  setDovutoLabel(true);
  document.getElementById('dovuto-importo').value = formatNumber(s.quota);
  document.getElementById('dovuto-hint').textContent = 'Vale per tutti quelli che hanno la quota piena; le quote ridotte e i non dovuti restano.';
  const modal = document.getElementById('dovuto-modal');
  modal.dataset.bozza = `teatro-quota:${semestre}`;
  bozzaRiprendi(modal.dataset.bozza, modal);
  modal.classList.add('quota-mode');
  modal.classList.remove('initially-hidden');
}

async function submitModal() {
  if (!quotaSem) return saveDovuto();
  const quota = parseAmount(document.getElementById('dovuto-importo').value);
  if (!(quota >= 0)) return showStatus('Quota non valida', 'error');
  try {
    await API.put(`/api/teatro/semestri/${quotaSem}`, { quota });
    closeDovuto();
    showStatus('Quota del semestre aggiornata', 'success');
    await loadTeatro();
  } catch (error) {
    showStatus('Quota non salvata: ' + error.message, 'error');
  }
}

async function saveNota(userId, nota) {
  try {
    await API.put('/api/teatro/nota', { userId, nota });
    showStatus('Nota salvata', 'success');
  } catch (error) {
    showStatus('Nota non salvata: ' + error.message, 'error');
  }
}

async function deletePagamento(id) {
  const p = dati.pagamenti.find(x => x.id === id);
  const ok = await confirmDialog({
    title: 'Eliminare il pagamento?',
    details: [[p.nome, `${formatEuro(p.importo)} del ${formatDateItalian(p.data)}`]],
    confirmText: 'Elimina', danger: true
  });
  if (!ok) return;
  try {
    await API.delete(`/api/teatro/pagamenti/${id}`);
    showStatus('Pagamento eliminato', 'success');
    await loadTeatro();
  } catch (error) {
    showStatus('Pagamento non eliminato: ' + error.message, 'error');
  }
}

async function deleteCassa(id) {
  const c = dati.cassa.find(x => x.id === id);
  const ok = await confirmDialog({
    title: 'Eliminare la voce?',
    details: [[formatDateItalian(c.data), c.descrizione], ['Importo', formatSigned(c.importo)]],
    confirmText: 'Elimina', danger: true
  });
  if (!ok) return;
  try {
    await API.delete(`/api/teatro/cassa/${id}`);
    showStatus('Voce eliminata', 'success');
    await loadTeatro();
  } catch (error) {
    showStatus('Voce non eliminata: ' + error.message, 'error');
  }
}

// Gassisti in the payment menu: same order as the grid, disattivati left out
function renderPersone() {
  const sel = document.getElementById('pagamento-persona');
  const scelto = sel.value;
  sel.innerHTML = '<option value="">Scegli…</option>' + [...dati.persone]
    .filter(p => p.stato !== 'disattivato')
    .sort((a, b) => a.nome.localeCompare(b.nome, 'it'))
    .map(p => `<option value="${p.id}">${escapeHtml(p.nome)}</option>`).join('');
  sel.value = scelto;
}

async function addPagamento() {
  const data = dateFieldValue('pagamento-data');
  const sel = document.getElementById('pagamento-persona');
  const userId = Number(sel.value);
  const importo = parseAmount(document.getElementById('pagamento-importo').value);
  if (!data || !userId || !(importo > 0)) return showStatus('Servono data, gassista e importo', 'error');
  const ok = await confirmDialog({
    title: 'Registrare il pagamento?',
    details: [[sel.selectedOptions[0].textContent, formatEuro(importo)], ['Data', formatDateItalian(data)]],
    confirmText: 'Registra'
  });
  if (!ok) return;
  try {
    await API.post('/api/teatro/pagamenti', { userId, importo, data });
    sel.value = '';
    document.getElementById('pagamento-importo').value = '';
    bozzaCancella('teatro-pagamento');
    showStatus('Pagamento registrato', 'success');
    await loadTeatro();
  } catch (error) {
    showStatus('Pagamento non registrato: ' + error.message, 'error');
  }
}

async function addCassa() {
  const data = dateFieldValue('cassa-data');
  const importo = parseAmount(document.getElementById('cassa-importo').value) * Number(document.getElementById('cassa-tipo').value);
  const descrizione = document.getElementById('cassa-descr').value.trim();
  if (!data || !importo || !descrizione) return showStatus('Servono data, importo e descrizione', 'error');
  const ok = await confirmDialog({
    title: 'Aggiungere la voce?',
    details: [[formatDateItalian(data), descrizione], ['Importo', formatSigned(importo)]],
    confirmText: 'Aggiungi'
  });
  if (!ok) return;
  try {
    await API.post('/api/teatro/cassa', { data, importo, descrizione });
    document.getElementById('cassa-importo').value = '';
    document.getElementById('cassa-descr').value = '';
    bozzaCancella('teatro-cassa');
    showStatus('Voce aggiunta', 'success');
    await loadTeatro();
  } catch (error) {
    showStatus('Voce non aggiunta: ' + error.message, 'error');
  }
}

async function loadTeatro() {
  try {
    dati = await API.get('/api/teatro');
    renderGrid();
    renderCassa();
    renderPersone();
  } catch (error) {
    showStatus('Errore: ' + error.message, 'error');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initDateField('cassa-data');
  setDateField('cassa-data', toLocalDateString());
  // The restored date is the displayed dd/mm/yyyy text: put its value back too
  bozzaRiprendi('teatro-cassa', document.getElementById('cassa-form'));
  const [g, m, a] = document.getElementById('cassa-data').value.split('/');
  if (a) setDateField('cassa-data', `${a}-${m}-${g}`);
  initDateField('pagamento-data');
  setDateField('pagamento-data', toLocalDateString());
  loadTeatro().then(() => {
    bozzaRiprendi('teatro-pagamento', document.getElementById('pagamento-form'));
    const [g2, m2, a2] = document.getElementById('pagamento-data').value.split('/');
    if (a2) setDateField('pagamento-data', `${a2}-${m2}-${g2}`);
  });
});
