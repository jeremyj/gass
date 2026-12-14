# Scheda gassista: riquadro "ricevuta" per credito/debito

Design approvato il 2026-12-14 (mockup approvato: tre righe, cifra prima della parola).

## Perché
La scheda mostrava "Lascia debito/credito" a volte come effetto di oggi e a volte come totale residuo, "Esito: In pari" anche con un credito residuo, il saldo dopo oggi in un posto diverso per ogni caso, e note in corsivo senza cifre. Il turnista deve vedere subito che cosa ha lasciato il conto di oggi e che cosa resta.

## Approcci
- **Ricevuta a tre righe (scelto):** numeri incolonnati, stessa forma in ogni caso.
- Frase unica ("Oggi mancano 20 €. Il debito passa da…"): scartata, va a capo sul telefono e le cifre non sono incolonnate.

## Design
Un riquadro sotto Conto produttore / Importo saldato:

| Riga | Testo |
|---|---|
| Prima di oggi | `−46,40 € debito` / `+2,95 € credito` / `in pari` |
| Oggi | `lascia debito 20 €` (importo < conto), `lascia credito 20 €` (importo > conto), `salda tutto` (uguali) |
| Dopo oggi (grande, sfondo credito/debito) | `saldo + importo − conto`, stesso formato di Prima di oggi |

- Oggi e Dopo oggi compaiono solo quando conto o importo sono scritti.
- "Lascia credito/debito" ha un solo significato: l'effetto del conto di oggi.
- Spariscono le note in corsivo, "Credito usato", "Debito saldato", "Esito / In pari" e la riga "Lascia credito/debito".
- Non cambiano DB, calcolo e API: i campi calcolati `usaCredito_`, `debitoSaldato_`, `credito_`, `debito_` restano come input nascosti letti da `readMovimentoForm`.
- Una sola scheda per mobile, desktop e consegna chiusa in sola lettura.

## Piano
1. Test unitario di `ricevutaScheda(saldo, conto, importo)` in `test/unit/compensazione.test.js` (casi del mockup).
2. `consegna-common.js`: `ricevutaScheda` pura + `renderRicevuta(id)`; `syncDebitoCreditoVisibility` chiama solo `renderRicevuta`; via `syncPartialFieldVisibility`, `syncResultVisibility`, i testi `remainingCredit_/remainingDebt_`, `.passi`, `.risult`, `pari_`; campi calcolati in un `<div hidden>`.
3. `style.css`: classi `.ricevuta`, via `.passi`, `.passo-note`, `.risult`, `.prima-oggi`; bump `?v=`.
4. Verifica: `npm test`, screenshot mobile/desktop degli 8 casi, consegna chiusa.
5. Manuali e CLAUDE.md dove descrivono la scheda.
