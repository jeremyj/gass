'use strict';

const vm = require('vm');
const fs = require('fs');
const path = require('path');

// Credit/debt auto-compensation of the participant card (handleContoProduttoreInput),
// run in a sandbox with a minimal fake DOM holding only the card's fields
function element() {
  return {
    value: '', textContent: '', innerHTML: '', dataset: {}, style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    closest: () => null, querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, setAttribute() {}, removeAttribute() {},
  };
}

function loadCard() {
  const els = {};
  const sandbox = {
    document: {
      getElementById: id => (els[id] ||= element()),
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, createElement: element, body: element(),
    },
    window: {}, setTimeout: () => {}, console,
  };
  vm.createContext(sandbox);
  for (const f of ['utils.js', 'consegna-common.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../public/js/shared', f), 'utf8'), sandbox);
  }
  // Fill the card's fields and recompute, as typing does
  return (saldo, conto, importo) => {
    const id = 1;
    for (const f of ['contoProduttore', 'importo', 'usaCredito', 'debitoSaldato', 'credito', 'debito']) sandbox.document.getElementById(`${f}_${id}`).value = '';
    els[`contoProduttore_${id}`].value = conto;
    els[`importo_${id}`].value = importo;
    sandbox.handleContoProduttoreInput(id, saldo);
    const v = f => els[`${f}_${id}`].value;
    return { usaCredito: v('usaCredito'), debito: v('debito'), credito: v('credito'), debitoSaldato: v('debitoSaldato') };
  };
}

function loadRicevuta() {
  const sandbox = { document: { getElementById: () => null, addEventListener() {}, querySelectorAll: () => [] }, window: {}, console };
  vm.createContext(sandbox);
  for (const f of ['utils.js', 'consegna-common.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../../public/js/shared', f), 'utf8'), sandbox);
  }
  return sandbox.ricevutaScheda;
}

const card = loadCard();

describe('auto-compensation in the participant card', () => {
  it('uses the credit when the person pays nothing (Paola Mazza, 6/10/2026)', () => {
    expect(card(55.8, '17,40', '')).toMatchObject({ usaCredito: '17,40', debito: '' });
  });

  it('uses only the credit available and leaves the rest as debt', () => {
    expect(card(5, '30', '')).toMatchObject({ usaCredito: '5', debito: '25' });
  });

  it('uses the credit for what a partial payment does not cover', () => {
    expect(card(5, '30', '8')).toMatchObject({ usaCredito: '5', debito: '17' });
  });

  it('pays off a debt with no conto (19dfdf7)', () => {
    expect(card(-10, '', '10')).toMatchObject({ debitoSaldato: '10', credito: '' });
  });

  it('leaves the whole conto as debt for someone without credit', () => {
    expect(card(-10, '32,50', '')).toMatchObject({ usaCredito: '', debito: '32,50' });
  });
});

describe('lascia credito / lascia debito of a saved movimento', () => {
  const sb = { document: { getElementById: () => null, addEventListener() {}, querySelectorAll: () => [] }, window: {}, console };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../public/js/shared/utils.js'), 'utf8'), sb);

  it('is today\'s effect even when an old debt is partly paid (stored debito_lasciato = remaining total)', () => {
    const m = { conto_produttore: 30, importo_saldato: 50, debito_saldato: 46.4, debito_lasciato: 26.4, credito_lasciato: 0 };
    expect([sb.lasciaCredito(m), sb.lasciaDebito(m)]).toEqual([20, 0]);
  });

  it('counts the whole shortfall even when credit covers part of it', () => {
    const m = { conto_produttore: 20, importo_saldato: 10, usa_credito: 2.95, debito_lasciato: 7.05 };
    expect([sb.lasciaCredito(m), sb.lasciaDebito(m)]).toEqual([0, 10]);
  });

  it('is zero both ways on an exact payment', () => {
    expect([sb.lasciaCredito({ conto_produttore: 20.1, importo_saldato: 20.1 }), sb.lasciaDebito({ conto_produttore: 20.1, importo_saldato: 20.1 })]).toEqual([0, 0]);
  });
});

describe('ricevuta of the participant card', () => {
  const ricevuta = loadRicevuta();

  it('shows only the saldo before today while nothing is typed', () => {
    expect(ricevuta(-46.4, 0, 0)).toMatchObject({ prima: { testo: '−46,40 € debito', cls: 'db' }, oggi: null, dopo: null });
  });

  it('debt grows: lascia debito is what today adds', () => {
    expect(ricevuta(-46.4, 30, 10)).toMatchObject({
      oggi: { testo: 'lascia debito 20 €', cls: 'db' },
      dopo: { testo: '−66,40 € debito', cls: 'db' },
    });
  });

  it('debt shrinks: lascia credito is what today gives back', () => {
    expect(ricevuta(-46.4, 30, 50)).toMatchObject({
      oggi: { testo: 'lascia credito 20 €', cls: 'cr' },
      dopo: { testo: '−26,40 € debito', cls: 'db' },
    });
  });

  it('credit turns into debt', () => {
    expect(ricevuta(2.95, 20, 10)).toMatchObject({
      prima: { testo: '+2,95 € credito', cls: 'cr' },
      oggi: { testo: 'lascia debito 10 €' },
      dopo: { testo: '−7,05 € debito', cls: 'db' },
    });
  });

  it('exact payment keeps the credit', () => {
    expect(ricevuta(1.6, 20, 20)).toMatchObject({
      oggi: { testo: 'salda tutto', cls: '' },
      dopo: { testo: '+1,60 € credito', cls: 'cr' },
    });
  });

  it('ends in pari without float drift', () => {
    expect(ricevuta(-18.04, 20.1, 38.14)).toMatchObject({ dopo: { testo: 'in pari', cls: '' } });
  });
});
