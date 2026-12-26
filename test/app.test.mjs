// Giro di prova su GiardinoApp con un browser vero.
//
// Non è una suite esaustiva: copre le cose che, rompendosi, fanno danno senza
// farsi notare — il calcolo di azoto e potassio, la persistenza dei dati, il
// backup e le eliminazioni a cascata. Da lanciare prima di ogni commit:
//
//   npm test
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { readFileSync as leggiFileQui } from 'node:fs';
import { avviaServer } from './server.mjs';

const RADICE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const esiti = [];
const ok = (nome, condizione, extra = '') =>
  esiti.push({ passato: !!condizione, nome, extra });

const { url: BASE, chiudi } = await avviaServer(RADICE);
const browser = await chromium.launch();
// La domenica sulla lavagna non ha colonna, e molte prove piazzano i cartellini
// su «oggi»: lanciato di domenica il giro si fermava a metà, come se l'app fosse
// rotta. Di domenica i browser del giro credono che sia lunedì — l'orologio
// continua a camminare, parte solo un giorno più avanti.
const DOMENICA = new Date().getDay() === 0;
const contestoDelGiro = async () => {
  const c = await browser.newContext();
  if (DOMENICA) await c.clock.install({ time: new Date(Date.now() + 86400000) });
  return c;
};
const ctx = await contestoDelGiro();
const page = await ctx.newPage();

const erroriJS = [];
const risorseKO = [];
page.on('pageerror', e => erroriJS.push(String(e)));
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) erroriJS.push('console: ' + m.text()); });
page.on('requestfailed', r => risorseKO.push(`${r.url()} (${r.failure()?.errorText || '?'})`));
page.on('response', r => { if (r.status() >= 400) risorseKO.push(`${r.url()} (HTTP ${r.status()})`); });
page.on('dialog', d => d.accept());

// I font stanno su un dominio esterno: il test non deve dipendere dalla rete.
await ctx.route('**://fonts.googleapis.com/**', r => r.abort());
await ctx.route('**://fonts.gstatic.com/**', r => r.abort());

try {
  // ── avvio a freddo ──
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  ok('avvio a freddo senza errori JavaScript', erroriJS.length === 0, erroriJS.join(' | '));
  ok('fasce di esempio create alla prima apertura', await page.evaluate(() => DB.fasce.length) === 3);
  // Due funzioni con lo stesso nome: vince l'ultima e nessuno se ne accorge. È
  // successo coi giorni dell'agenda, che uscivano senza la data.
  const doppie = await page.evaluate(async () => {
    const testi = await Promise.all(['index.html', 'rapportino.js'].map(async f => (await fetch(f)).text()));
    const nomi = [...testi.join('\n').matchAll(/^(?:async )?(?:function|const|let) ([\w$]+)/gm)].map(m => m[1]);
    return nomi.filter((n, i) => nomi.indexOf(n) !== i);
  });
  ok('nessuna funzione è scritta due volte con lo stesso nome', doppie.length === 0, doppie.join());

  // ── nuovo cliente con prato ──
  await page.click('.quick-card:has-text("Nuovo cliente")');
  await page.fill('#f-cliente-nome', 'Mario Rossi');
  await page.fill('#f-cliente-citta', 'Lavis');
  await page.click('#toggle-prato');
  await page.fill('#f-cliente-mq', '200');
  await page.selectOption('#f-cliente-fascia', '1');
  await page.click('#btn-salva-cliente');
  await page.waitForTimeout(300);
  ok('cliente salvato', await page.evaluate(() => DB.clienti.length) === 1);
  ok('target azoto preso dalla fascia', await page.evaluate(() => DB.clienti[0].Target_N_g_m2_anno) == 25);
  ok('lista clienti aggiornata', (await page.textContent('#clienti-list')).includes('Mario Rossi'));

  // ── archivio concimi ──
  // Niente barra in alto: ripeteva il nome della pagina e il ＋ faceva quello che
  // fanno le schede della home. Le impostazioni stanno in fondo, con le altre.
  ok('in alto non c\'è più la barra col titolo', !(await page.$('#topbar')));
  await page.click('#nav-dati');
  await page.waitForTimeout(200);
  ok('pagina Dati raggiungibile', await page.isVisible('#page-dati'));
  ok('con il suo titoletto piccolo in cima', (await page.textContent('#titoletto')) === 'Impostazioni');
  // Il bottone dell'agenda era largo il 100% più i margini, e usciva dallo schermo.
  ok('nella pagina Prossimi niente esce dal bordo destro',
    await page.evaluate(() => { navTo('prossimi'); const w = document.documentElement.clientWidth;
      const fuori = [...document.querySelectorAll('#page-prossimi *')].some(e => e.getBoundingClientRect().right > w + 1);
      navTo('dati'); return !fuori; }));
  ok('dalla sua voce nella barra in basso, che resta accesa',
    await page.evaluate(() => document.getElementById('nav-dati').classList.contains('active')));
  ok('le schede di Impostazioni sono chiuse, con «Cerca aggiornamenti» in cima e chiavi e backup in fondo',
    await page.evaluate(() => { const b = document.getElementById('btn-cerca-aggiornamenti'), schede = [...document.querySelectorAll('#page-dati .imp')];
      return !b.closest('.imp') && b === document.querySelector('#page-dati button') && schede.every(d => !d.open) &&
        schede.map(d => d.id.slice(4)).join() === 'operazioni,prodotti,fasce,file,ufficio,backup'; }));
  await page.click('#imp-ufficio summary');
  await page.click('#imp-prodotti summary');
  ok('e se ne apre una alla volta', await page.evaluate(async () => { await new Promise(r => setTimeout(r, 50));
    return [...document.querySelectorAll('.imp[open]')].map(d => d.id).join(); }) === 'imp-prodotti');
  await page.click('[data-aggiungi=concimi]');
  await page.fill('#f-arch-Concime', 'Nitrophoska');
  await page.fill('#f-arch-N_percento', '12');
  await page.fill('#f-arch-K_percento', '12');
  await page.click('#overlay-archivio .btn-primary');
  await page.waitForTimeout(200);
  ok('concime aggiunto in archivio, e si legge nella tabella', await page.evaluate(() => DB.concimi.length === 1 &&
    /Nitrophoska/.test(document.getElementById('tabella-prodotti').textContent)));

  // ── visita: fasce orarie e checklist ──
  await page.click('#nav-home');
  await page.click('#page-home .bottone-grande');
  await page.fill('#f-visita-cliente-search', 'Mario');
  await page.waitForTimeout(200);
  await page.click('#visita-cliente-suggestions .suggestion-item');
  await page.waitForTimeout(150);

  // il salvataggio si rifiuta finché la fascia proposta non è stata guardata
  await page.click('#btn-salva-visita');
  await page.waitForTimeout(200);
  ok('la fascia proposta blocca il salvataggio',
    (await page.textContent('#toast')).includes('Conferma'));
  ok('nessuna visita salvata di nascosto', await page.evaluate(() => DB.visite.length) === 0);

  // 08:00–12:00 in due persone = 8 ore
  const fascia = page.locator('#fasce-list .fascia').first();
  await fascia.locator('input[type=time]').first().fill('08:00');
  await fascia.locator('input[type=time]').nth(1).fill('12:00');
  await fascia.locator('input[type=number]').fill('2');
  await page.waitForTimeout(150);
  ok('il totale ore lo calcola l\'app',
    (await page.textContent('#ore-totale-val')).includes('8,00'));

  // Le lavorazioni si aggiungono dai settori, come si dicono a voce, e quello che si è
  // fatto sta in un elenco solo, in cima, coi campi da riempire lì.
  const tessere = await page.$$eval('#settori-griglia button', els => els.map(e => e.getAttribute('aria-label') || e.textContent.trim()));
  ok('i settori sono tessere, chiuse, e in fondo c\'è «Cerca»',
    tessere.join() === 'Prato,Aiuole,Potature,Siepe,Irrigazione,Piantumazione,Trattamenti,Cerca' &&
    await page.locator('#operazioni-check .lav-scelta').count() === 0, tessere.join(' | '));
  ok('e finché non si è segnato niente lo dice', (await page.textContent('#lavori-fatti')).includes('Ancora niente') &&
    (await page.textContent('#visita-conta')).trim() === 'Nessun lavoro');
  await page.click('#settori-griglia [data-settore=prato]');
  await page.waitForTimeout(500);
  const nelPrato = await page.textContent('#operazioni-check .settore-corpo');
  ok('aprendo il prato si vedono le sue lavorazioni, anche quelle nuove',
    ['Concimazione', 'Asporto terriccio', 'Apporto terra vegetale', 'Livellamento terra', 'Posa tappeto erboso', 'Diserbo totale']
      .every(n => nelPrato.includes(n)) && !nelPrato.includes('Potatura'), nelPrato.slice(0, 200));
  // Il tocco vero, col mouse: aggiungendo un lavoro l'elenco in cima si allunga, e le
  // tessere non devono scendere da sotto il dito.
  const altezza = () => page.evaluate(() => Math.round(document.getElementById('settori-griglia').getBoundingClientRect().top));
  const primaDelTocco = await altezza();
  await page.click('#operazioni-check .lav-tocca:has-text("Concimazione")');
  await page.waitForTimeout(150);
  ok('aggiungendo un lavoro le tessere restano sotto il dito', Math.abs(await altezza() - primaDelTocco) <= 1,
    primaDelTocco + ' → ' + await altezza());
  ok('spuntare segna il prato senza chiederlo',
    await page.evaluate(() => isSi(pendingOperazioni[0].Flag_prato)));
  const riga = page.locator('#lavori-fatti .lavoro');
  ok('il lavoro sta fra i lavori fatti, in ocra, con le caselle vuote tratteggiate e il nome sopra',
    await riga.count() === 1 && await riga.evaluate(e => e.classList.contains('manca')) &&
    await riga.locator('.vuoto').count() === 2 && !/Manca/.test(await riga.textContent()) &&
    (await riga.locator('.lavoro-campo > span:first-child').allTextContents()).join() === 'Che concime,Quantità' &&
    /1 lavoro\s*1 da completare/.test(await page.textContent('#visita-conta')), await page.textContent('#visita-conta'));
  await riga.locator('select').selectOption(await page.evaluate(() => DB.concimi[0].ConcimeID));
  ok('scelto il prodotto resta la quantità', await riga.locator('.vuoto').count() === 1 &&
    await riga.locator('.quanti.vuoto').count() === 1);
  // Una cifra alla volta, con la virgola: il campo non deve sparire da sotto le dita.
  await riga.locator('.quanti').click();
  await page.keyboard.type('12,5');
  ok('la quantità accetta la virgola senza perdere il campo',
    await page.evaluate(() => pendingOperazioni[0].Quantita === '12.5' && document.activeElement.value === '12,5'),
    await page.evaluate(() => pendingOperazioni[0].Quantita + ' / ' + document.activeElement.value));
  ok('e completo, il lavoro non è più in ocra',
    !await riga.evaluate(e => e.classList.contains('manca')) && !await riga.locator('.vuoto').count() &&
    (await page.textContent('#visita-conta')).trim() === '1 lavoro');
  await riga.locator('.quanti').fill('10');

  // Una casella sola per quello che non nasce da ore e operazioni: erano tre —
  // «altra operazione», «voce non in elenco» e un menù di voci — per dire la
  // stessa cosa.
  ok('c\'è una casella sola per l\'altro, senza il menù delle voci',
    await page.locator('#f-op-libera').count() === 0 && await page.locator('#f-conto-voce').count() === 0 &&
    await page.locator('#f-conto-libera').count() === 1);

  // ── le voci da conteggiare si compilano mentre registri ──
  // Senza prezzi: il listino sta in ufficio. Il cantiere dice cosa è stato fatto
  // e quanto, che è la cosa che solo lui sa.
  // Le righe che nascono da ore e operazioni non si ripetono una per una: stanno
  // nel riepilogo, e partono lo stesso col rapportino.
  const voceRiepilogo = i => page.locator('#conto-riepilogo .riepilogo-voce').nth(i);
  ok('tre righe automatiche nel riepilogo: manodopera, trasferimento, concime',
    await page.locator('#conto-riepilogo .riepilogo-voce').count() === 3);
  ok('che non si ripetono come righe da compilare',
    await page.locator('#conto-righe .conto-riga').count() === 0);
  ok('e il riepilogo si legge aperto, senza toccarlo',
    await page.locator('#conto-riepilogo details').count() === 0 && await voceRiepilogo(0).isVisible());
  // Salva e invia è quello di tutti i giorni: scuro, e in vista anche a metà schermata.
  ok('«Salva e invia» è il bottone scuro, sempre in vista in fondo',
    await page.evaluate(() => {
      const invia = document.getElementById('btn-salva-invia'), salva = document.getElementById('btn-salva-visita');
      return invia.classList.contains('btn-primary') && salva.classList.contains('btn-secondary') &&
        [0, 300, 99999].every(y => {
          document.querySelector('#overlay-visita .drawer').scrollTop = y;
          const b = invia.getBoundingClientRect();
          return b.top > 0 && b.bottom <= innerHeight && document.elementFromPoint(b.left + 20, b.top + 20) === invia;
        });
    }));
  ok('manodopera con le ore calcolate', (await voceRiepilogo(0).textContent()).includes('8 h'),
    await voceRiepilogo(0).textContent());
  ok('il trasferimento c\'è sempre, senza aggiungerlo',
    (await page.textContent('#conto-riepilogo')).includes('Trasferimento'));
  ok('e in fondo non c\'è nessun totale da leggere',
    await page.locator('#conto-totale').count() === 0);


  await page.fill('#f-conto-libera', 'Noleggio rullo');
  await page.press('#f-conto-libera', 'Enter');
  await page.waitForTimeout(150);
  ok('riga aggiunta a mano', await page.locator('#conto-righe .conto-riga').count() === 1);
  // Scritta a mano, la riga chiede quanto e di cosa: un «3» senza unità non dice
  // niente all'ufficio. E nessun prezzo, come sempre sul telefono.
  ok('la riga scritta a mano chiede quantità e unità, e nessun prezzo',
    await page.locator('#conto-righe .conto-riga').first().locator('input').count() === 1 &&
    await page.locator('#conto-righe .conto-riga').first().locator('select').count() === 1);
  // Se quello che scrivi è il nome di una voce, la riga è quella voce: la sua unità,
  // e in ufficio il suo prezzo di listino.
  const dallaVoce = await page.evaluate(() => {
    document.getElementById('f-conto-libera').value = 'smaltimento VERDE';
    aggiungiRigaLibera();
    const r = contoCorrente[contoCorrente.length - 1];
    const fatto = { voce: r.VoceID, unita: r.Unita, suggerita: [...document.querySelectorAll('#voci-conto option')]
      .some(o => o.value === 'Smaltimento verde'), senzaManodopera: ![...document.querySelectorAll('#voci-conto option')]
      .some(o => o.value === 'Manodopera') };
    contoCorrente.pop();
    renderContoRighe();
    return fatto;
  });
  ok('scrivendo il nome di una voce, la riga è quella voce, e le voci compaiono mentre si scrive',
    dallaVoce.voce === 'smaltimento-verde' && dallaVoce.unita === 'kg' && dallaVoce.suggerita && dallaVoce.senzaManodopera,
    JSON.stringify(dallaVoce));
  ok('e nel riepilogo compare anche lei', await page.locator('#conto-riepilogo .riepilogo-voce').count() === 4);

  // il conto segue le ore mentre le correggi, senza uscire dalla schermata
  await page.locator('#fasce-list .fascia').first().locator('input[type=number]').fill('3');
  await page.waitForTimeout(200);
  ok('cambiando le persone la manodopera si aggiorna da sola',
    (await voceRiepilogo(0).textContent()).includes('12 h'), await voceRiepilogo(0).textContent());
  ok('e la riga aggiunta a mano resta dov\'è',
    (await page.textContent('#conto-righe')).includes('Noleggio rullo'));
  await page.locator('#fasce-list .fascia').first().locator('input[type=number]').fill('2');
  await page.waitForTimeout(200);
  // Cosa si è fatto in quelle ore: una riga sotto la fascia, che resta in ufficio.
  await page.locator('#fasce-list .fascia-cosa').first().fill('Potatura siepe lato strada');

  await page.click('#btn-salva-visita');
  await page.waitForTimeout(300);
  ok('visita salvata', await page.evaluate(() => DB.visite.length) === 1);
  ok('ore e fasce registrate',
    await page.evaluate(() => DB.visite[0].Ore_Visita === 8 && DB.visite[0].Fasce.length === 1));
  ok('con scritto cosa si è fatto in quelle ore',
    await page.evaluate(() => DB.visite[0].Fasce[0].Cosa) === 'Potatura siepe lato strada');
  // Ogni fascia ha il suo giorno: un lavoro di più giorni sta in un rapportino solo.
  ok('e il giorno della fascia, che nasce da quello della visita',
    await page.evaluate(() => DB.visite[0].Fasce[0].Data === DB.visite[0].Data && !!DB.visite[0].Data));
  const giorni = await page.evaluate(() => {
    openModificaVisita(DB.visite[0].VisitaID);
    const r = {};
    r.campo = document.querySelectorAll('#fasce-list .fascia-giorno input[type=date]').length === 1;
    // Una fascia nuova prende il giorno dell'ultima: si continua la stessa giornata.
    scriviGiornoFascia(0, '2026-09-21');
    aggiungiFascia();
    r.nuova = pendingFasce[1].Data;
    r.proposta = pendingFasce[1].proposta === true;
    // Scrivere il giorno non conferma l'orario di una fascia proposta.
    scriviGiornoFascia(1, '2026-09-22');
    r.ancoraProposta = pendingFasce[1].proposta === true;
    r.nome = document.getElementById('fascia-giorno-1').textContent;
    // Cambiando la data della visita le fasce sul suo giorno la seguono, le altre no.
    dataVisitaPrima = '2026-09-21';
    cambiaDataVisita('2026-09-23');
    r.seguono = pendingFasce[0].Data === '2026-09-23' && pendingFasce[1].Data === '2026-09-22';
    // Nel rapportino ogni fascia porta il suo giorno.
    const doc = costruisciRapportino({ visita: { VisitaID: 'g', Data: '2026-09-23', ClienteID: DB.clienti[0].ClienteID,
      Fasce: [{ Data: '2026-09-22', Inizio: '08:00', Fine: '12:00', Persone: 2 }, { Inizio: '13:00', Fine: '17:00', Persone: 1 }] },
      cliente: DB.clienti[0], operazioni: [], tipi: DB.tipiOperazione, voci: DB.voci,
      concimi: DB.concimi, sementi: DB.sementi, fitofarmaci: DB.fitofarmaci });
    r.doc = doc.ore.fasce.map(f => f.data).join(',');
    closeDrawer('overlay-visita');
    return r;
  });
  ok('sulla visita ogni fascia ha il suo giorno, col nome accanto',
    giorni.campo && /martedì/.test(giorni.nome), giorni.nome);
  ok('una fascia nuova prende il giorno dell\'ultima, e resta proposta anche cambiandolo',
    giorni.nuova === '2026-09-21' && giorni.proposta && giorni.ancoraProposta, JSON.stringify(giorni));
  ok('cambiando la data della visita la seguono le fasce di quel giorno, le altre restano',
    giorni.seguono);
  ok('nel rapportino ogni fascia porta il suo giorno, o quello della visita',
    giorni.doc === '2026-09-22,2026-09-23', giorni.doc);
  ok('operazione agganciata al suo tipo',
    await page.evaluate(() => DB.operazioni.find(o => o.TipoID === 'concimazione') != null));
  // 10 kg al 12% su 200 mq = 1200 g di azoto = 6 g/m²
  ok('azoto per metro quadro calcolato',
    await page.evaluate(() => DB.operazioni.find(o => o.TipoID === 'concimazione').N_g_m2) == 6);
  ok('conto salvato con la visita',
    await page.evaluate(() => DB.visite[0].Conto?.length) === 4);

  // ── persistenza ──
  await page.reload({ waitUntil: 'load' });
  await page.waitForTimeout(600);
  ok('dati ritrovati dopo la ricarica',
    await page.evaluate(() => DB.clienti.length === 1 && DB.visite.length === 1 && DB.operazioni.length === 1));
  ok('archivio ritrovato dopo la ricarica', await page.evaluate(() => DB.concimi.length) === 1);
  ok('conto ritrovato dopo la ricarica',
    await page.evaluate(() => DB.visite[0].Conto?.length) === 4);
  // ── i prezzi sono passati in ufficio ──
  ok('nessun prezzo sulle righe registrate dal telefono',
    await page.evaluate(() => DB.visite[0].Conto.every(r => r.Prezzo === undefined)));
  ok('le quantità restano: sono quello che solo il cantiere sa',
    await page.evaluate(() => DB.visite[0].Conto.find(r => r.Chiave === 'manodopera').Quantita) == 8);
  ok('le voci in archivio non hanno più un prezzo',
    await page.evaluate(() => DB.voci.every(v => v.Prezzo === undefined)));
  ok('e l\'interruttore degli importi non esiste più',
    await page.evaluate(() => DB.impostazioni.MostraImporti === undefined));
  ok('le quantità hanno la virgola, non il punto',
    await page.evaluate(() => formattaQuantita(11.5) === '11,5'));

  // ── la coda di uscita: il lavoro resta al sicuro, la consegna riprova ──
  const CONSEGNA = 'https://consegna.esempio.invalid/exec';
  let rispostaFinta = { status: 'ok' };
  let consegneRicevute = 0;
  let rifiuta = null;   // quando è impostato, il servizio respinge solo quel tipo
  await ctx.route(CONSEGNA, r => {
    consegneRicevute++;
    if (rifiuta) {
      const doc = JSON.parse(r.request().postData() || '{}');
      if (doc.tipo === rifiuta) {
        return r.fulfill({ status: 200, contentType: 'application/json',
          body: JSON.stringify({ status: 'error', msg: 'non è un rapportino' }) });
      }
      return r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ status: 'ok' }) });
    }
    if (rispostaFinta === 'html') {
      // Apps Script risponde 200 con una pagina HTML quando qualcosa va storto:
      // è la trappola che aveva già fregato la vecchia app col foglio.
      return r.fulfill({ status: 200, contentType: 'text/html', body: '<html>Errore</html>' });
    }
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rispostaFinta) });
  });

  // L'agenda viaggia sullo stesso indirizzo, in lettura. La rotta si registra qui
  // e non dove si verifica, perché il telefono la chiede a ogni avvio: le prove
  // dell'agenda stanno in fondo, ma gli avvii cominciano adesso.
  let agendaDalServizio = null;
  let tipoAgenda = 'application/json';
  let agendaChieste = 0;
  await ctx.route(CONSEGNA + '?documento=agenda', r => {
    agendaChieste++;
    return r.fulfill({
      status: 200, contentType: tipoAgenda,
      body: agendaDalServizio === null
        ? JSON.stringify({ status: 'error', msg: 'l\'ufficio non ha ancora scritto agenda.json' })
        : agendaDalServizio,
    });
  });

  // L'anagrafica condivisa, in lettura con la chiave. Finché una prova non la
  // imposta, il servizio dice che l'ufficio non l'ha ancora scritta.
  let anagraficaDalServizio = null;
  await ctx.route(CONSEGNA + '?documento=anagrafica*', r => r.fulfill({
    status: 200, contentType: 'application/json',
    body: anagraficaDalServizio === null
      ? JSON.stringify({ status: 'error', msg: 'l\'ufficio non ha ancora scritto clienti.json' })
      : anagraficaDalServizio,
  }));

  // I pezzi dell'irrigazione, chiesti anche aprendo il settore: uno script di prima
  // non li conosce, ed è quello che risponde finché una prova non dice altro.
  let rispostaPezzi = JSON.stringify({ status: 'error', msg: 'documento non leggibile: pezzi' });
  await ctx.route(CONSEGNA + '?documento=pezzi*', r => r.fulfill({ status: 200, contentType: 'application/json', body: rispostaPezzi }));

  ok('senza indirizzo di consegna non parte niente e lo dice', await page.evaluate(async () => {
    DB.impostazioni.UrlRapportini = '';
    try { await consegnaRapportino({ tipo: 'rapportino', id: 'x' }); return false; }
    catch (e) { return e.message.includes('indirizzo'); }
  }));

  // La copia di sicurezza del giorno e i settori per l'ufficio partono anche loro
  // da questa coda: qui si contano i rapportini, quindi li si segna già mandati.
  // Hanno le loro prove più avanti.
  await page.evaluate(u => { DB.impostazioni.UrlRapportini = u; META.ultimaCopiaAutomatica = new Date().toISOString();
    META.settoriMandati = improntaSettori(settoriPerUfficio()); }, CONSEGNA);
  await page.evaluate(async () => { accodaRapportino(DB.visite[0]); await salvaDB({ conta: false }); renderAll(); });
  ok('il rapportino entra in coda', await page.evaluate(() => DB.coda.length) === 1);
  ok('la visita si vede che è da consegnare',
    (await page.textContent('#visite-list')).includes('da consegnare'));

  // rimandare lo stesso rapportino corretto non ne fa partire due
  await page.evaluate(() => accodaRapportino(DB.visite[0]));
  ok('riaccodare la stessa visita sostituisce invece di duplicare',
    await page.evaluate(() => DB.coda.length) === 1);

  // senza rete la coda aspetta, non perde niente
  await ctx.setOffline(true);
  await page.evaluate(() => svuotaCoda());
  await page.waitForTimeout(200);
  ok('senza rete il rapportino resta in coda', await page.evaluate(() => DB.coda.length) === 1);
  // Il servizio risponde con una pagina HTML: non è una conferma. Si prepara prima di
  // tornare in rete: la coda allora riparte da sola, e trovava ancora la risposta buona.
  rispostaFinta = 'html';
  await ctx.setOffline(false);

  await page.evaluate(() => svuotaCoda());
  await page.waitForTimeout(300);
  ok('una risposta che non è una conferma non svuota la coda',
    await page.evaluate(() => DB.coda.length) === 1);
  ok('l\'errore resta scritto sulla voce in coda',
    await page.evaluate(() => !!DB.coda[0].errore));

  // risposta che è JSON valido ma non conferma niente: capita con un portale
  // captive o un servizio che cambia formato. Silenzio non vuol dire consegnato.
  rispostaFinta = { qualcosa: 'altro' };
  await page.evaluate(() => svuotaCoda());
  await page.waitForTimeout(300);
  ok('una risposta senza conferma non vale come consegna',
    await page.evaluate(() => DB.coda.length) === 1);

  // il servizio risponde male ma in JSON
  rispostaFinta = { status: 'error', msg: 'cartella non trovata' };
  await page.evaluate(() => svuotaCoda());
  await page.waitForTimeout(300);
  ok('un errore dichiarato dal servizio non fa sparire il rapportino',
    await page.evaluate(() => DB.coda.length === 1 && DB.coda[0].errore.includes('cartella')));

  // ── un documento rifiutato non tiene in ostaggio quelli dietro ──
  // È successo davvero: una prenotazione mandata a una distribuzione vecchia
  // dello script veniva respinta, e i rapportini dietro non partivano più.
  // Il servizio che non risponde ferma la fila; un documento che il servizio
  // rifiuta no, o un lavoro fatto resta sul telefono per colpa di un altro.
  rifiuta = 'appuntamento';
  await page.evaluate(() => {
    DB.coda = [
      { docID: 'p-rifiutata', tipo: 'appuntamento', tentativi: 0, errore: '',
        doc: { tipo: 'appuntamento', id: 'p-rifiutata', revisione: 1 } },
      { docID: 'r-buono', tipo: 'rapportino', tentativi: 0, errore: '',
        doc: { tipo: 'rapportino', id: 'r-buono', revisione: 1 } },
    ];
  });
  await page.evaluate(() => svuotaCoda());
  await page.waitForTimeout(400);
  ok('il documento rifiutato resta in coda col suo errore',
    await page.evaluate(() => DB.coda.length === 1 && DB.coda[0].docID === 'p-rifiutata' &&
      DB.coda[0].errore.includes('rapportino')));
  ok('ma quello dietro parte lo stesso',
    await page.evaluate(() => !DB.coda.some(v => v.docID === 'r-buono')));
  ok('e il banner dice di che documento si tratta, non "rapportino" e basta',
    await page.evaluate(() => { aggiornaAvvisoCoda(); return document.getElementById('avviso-coda').innerHTML; })
      .then(h => h.includes('prenotazione')));
  rifiuta = null;
  await page.evaluate(async () => { DB.coda = []; accodaRapportino(DB.visite[0]); await salvaDB({ conta: false }); });

  // e finalmente va a buon fine
  rispostaFinta = { status: 'ok' };
  await page.evaluate(() => svuotaCoda());
  await page.waitForTimeout(400);
  ok('consegnato, la coda si svuota', await page.evaluate(() => DB.coda.length) === 0);
  ok('la visita si segna consegnata', await page.evaluate(() => !!DB.visite[0].Consegnato));
  ok('la visita porta il numero di revisione consegnata',
    await page.evaluate(() => DB.visite[0].Revisione) >= 1);
  ok('il servizio è stato chiamato davvero', consegneRicevute >= 3, 'chiamate: ' + consegneRicevute);
  // ── prenotare un appuntamento dal cantiere ──
  // È l'altra direzione del ponte: il cantiere è col cliente davanti quando si
  // decide quando si torna, e quella decisione deve arrivare sulla lavagna.
  await page.click('#nav-prossimi');
  await page.click('#page-prossimi .btn-primary');
  await page.waitForTimeout(200);
  ok('il pannello della prenotazione si apre',
    await page.isVisible('#overlay-prenotazione .drawer'));
  // Il margine laterale lo dà .drawer-body: .drawer non ne ha, e un pannello che
  // se lo dimentica manda campi e bottoni a filo dello schermo. È già successo.
  ok('e i campi non arrivano al bordo dello schermo',
    await page.evaluate(() => {
      const pannello = document.querySelector('#overlay-prenotazione .drawer');
      const bordo = pannello.getBoundingClientRect();
      return [...pannello.querySelectorAll('.form-control, .btn')].every(el => {
        const r = el.getBoundingClientRect();
        return r.left - bordo.left >= 12 && bordo.right - r.right >= 12;
      });
    }));
  // La stessa regola per tutti i pannelli, detta una volta: quello che si vede
  // sta dentro .drawer-body, o il margine non ce l'ha.
  ok('e vale per ogni pannello: niente campi fuori da drawer-body',
    await page.evaluate(() => [...document.querySelectorAll('.drawer')]
      .every(d => ![...d.children].some(figlio =>
        figlio.matches('.form-control, .btn, .form-group, .form-row')))),
    await page.evaluate(() => [...document.querySelectorAll('.drawer')]
      .filter(d => [...d.children].some(f => f.matches('.form-control, .btn, .form-group, .form-row')))
      .map(d => d.parentElement.id).join(', ')));
  await page.fill('#f-pren-cliente-search', 'Mario');
  await page.waitForTimeout(200);
  await page.click('#pren-cliente-suggestions .suggestion-item');
  await page.fill('#f-pren-ore', '4');
  // Si sceglie un giorno e conta la sua settimana: il 15 marzo 2027 è un lunedì,
  // e la settimana resta quella anche scegliendo il mercoledì dopo.
  await page.fill('#f-pren-settimana', '2027-03-17');
  await page.fill('#f-pren-requisiti', 'serve la scala lunga');
  // Un campo solo per cosa c'è da fare e cosa ricordare: erano due caselle per
  // dire la stessa cosa, e una restava sempre indietro.
  await page.fill('#f-pren-note', 'Potatura siepe di lauro\nchiedere della chiave del cancello');
  // Il nome di «Come ti chiami» viaggia con la prenotazione: in lavagna il
  // cartellino dice «prenotato da Matteo».
  await page.evaluate(() => { DB.impostazioni.NomeMittente = 'Matteo'; });
  // Che lavoro è: un'etichetta, perché in lavagna si veda senza leggere le note.
  await page.check('#f-pren-tipi input[value="prato"]');
  await page.click('#overlay-prenotazione .btn-primary');
  await page.waitForTimeout(500);

  ok('la prenotazione resta sul telefono',
    await page.evaluate(() => DB.prenotazioni.length) === 1);
  const docAppuntamento = await page.evaluate(() => {
    const p = DB.prenotazioni[0];
    const c = DB.clienti.find(x => x.ClienteID == p.ClienteID);
    return costruisciAppuntamento({ prenotazione: p, cliente: c });
  });
  ok('il documento è un appuntamento, non un rapportino',
    docAppuntamento.tipo === 'appuntamento' && docAppuntamento.versione === 3,
    docAppuntamento.tipo + ' v' + docAppuntamento.versione);
  ok('e dice chi ha prenotato, col nome delle impostazioni',
    docAppuntamento.prenotatoDa === 'Matteo', JSON.stringify(docAppuntamento.prenotatoDa));
  ok('e che lavoro è, con le etichette spuntate',
    JSON.stringify(docAppuntamento.tipi) === '["prato"]', JSON.stringify(docAppuntamento.tipi));
  // Da quando il prossimo intervento non si scrive più in fondo alla visita, le
  // note della prenotazione sono il posto dove va cosa c'è da fare e cosa
  // ricordare. Sono anche l'unica cosa che fa il giro completo.
  ok('e porta le note, che sono quello che c\'è da fare e da ricordare',
    docAppuntamento.note === 'Potatura siepe di lauro\nchiedere della chiave del cancello' &&
    !('cosa' in docAppuntamento),
    JSON.stringify(docAppuntamento.note));
  ok('nel pannello non c\'è un secondo campo per la stessa cosa',
    await page.evaluate(() => !document.getElementById('f-pren-cosa')));
  // Un cartellino col solo nome del cliente non dice niente a chi pianifica, e in
  // giardino non si può più chiedere. Sta in uno scenario suo perché se passasse
  // il pannello si chiuderebbe, e le prove dopo si schianterebbero invece di
  // dire cosa non va.
  ok('senza scrivere cosa c\'è da fare non si prenota',
    await page.evaluate(async () => {
      const quante = DB.prenotazioni.length;
      apriPrenotazione();
      document.getElementById('f-pren-cliente').value = DB.clienti[0].ClienteID;
      await salvaPrenotazione();
      const fermato = DB.prenotazioni.length === quante &&
        document.getElementById('overlay-prenotazione').classList.contains('open');
      closeDrawer('overlay-prenotazione');
      return fermato;
    }));
  // Il telefono sotto il cliente: si riempie con quello dell'anagrafica, viaggia
  // con la prenotazione, e uno nuovo finisce nella scheda del cliente.
  const telPren = await page.evaluate(async () => {
    const r = {};
    const c = DB.clienti[0];
    const telPrima = c.Telefono, prenPrima = DB.prenotazioni.length, codaPrima = DB.coda.slice(), conferma = window.confirm;
    const mandaPrima = window.svuotaCoda;
    c.Telefono = '';
    apriPrenotazione();
    const campo = document.getElementById('f-pren-telefono');
    r.campo = !!campo && campo.value === '';
    scegliClientePrenotazione(c.ClienteID, c.Cliente);
    r.vuotoSenzaNumero = campo.value === '';
    campo.value = '333 444 5555';
    document.getElementById('f-pren-note').value = 'telefono di prova';
    await salvaPrenotazione();
    const p = DB.prenotazioni[DB.prenotazioni.length - 1];
    const doc = (DB.coda.find(v => v.docID === p.PrenotazioneID) || {}).doc || {};
    r.nellaScheda = c.Telefono === '333 444 5555';
    r.nelDocumento = doc.cliente && doc.cliente.telefono === '333 444 5555';
    apriPrenotazione();
    scegliClientePrenotazione(c.ClienteID, c.Cliente);
    r.riempito = campo.value === '333 444 5555';
    // Uno diverso si chiede; con «no» la scheda resta, la prenotazione porta il nuovo.
    let domande = 0;
    window.confirm = () => { domande++; return false; };
    campo.value = '0461 000';
    document.getElementById('f-pren-note').value = 'telefono diverso';
    await salvaPrenotazione();
    const p2 = DB.prenotazioni[DB.prenotazioni.length - 1];
    const doc2 = (DB.coda.find(v => v.docID === p2.PrenotazioneID) || {}).doc || {};
    r.chiesto = domande === 1 && c.Telefono === '333 444 5555' && doc2.cliente && doc2.cliente.telefono === '0461 000';
    window.confirm = conferma;
    DB.prenotazioni = DB.prenotazioni.slice(0, prenPrima);
    DB.coda = codaPrima;
    DB.modificheClienti = (DB.modificheClienti || []).filter(m => m.ClienteID !== c.ClienteID || m.creato);
    c.Telefono = telPrima;
    await salvaDB({ conta: false });
    renderAll();
    return r;
  });
  ok('sotto il cliente della prenotazione c\'è il telefono, e uno nuovo va nella scheda e nel documento',
    telPren.campo && telPren.vuotoSenzaNumero && telPren.nellaScheda && telPren.nelDocumento, JSON.stringify(telPren));
  ok('scegliendo il cliente il numero dell\'anagrafica è già scritto', telPren.riempito, JSON.stringify(telPren));
  ok('uno diverso da quello in scheda si chiede, e la prenotazione porta quello scritto', telPren.chiesto, JSON.stringify(telPren));
  // Non un giorno preciso: quando si prenota in giardino il giorno non si sa
  // ancora, e fingere di saperlo vorrebbe dire spostarlo tre volte.
  ok('porta la settimana, scritta come il lunedì che la apre',
    docAppuntamento.settimana === '2027-03-15', docAppuntamento.settimana);
  ok('e si legge sempre nello stesso modo',
    await page.evaluate(() => etichettaSettimana('2027-03-15')) ===
      (new Date().getFullYear() === 2027 ? 'dal 15/03 · settimana 12' : 'dal 15/03/2027 · settimana 12'),
    await page.evaluate(() => etichettaSettimana('2027-03-15')));
  // Un 2029 battuto al posto di 2026 si leggeva identico a quello giusto, e il
  // lavoro spariva fra quelli «per più avanti» senza che niente lo dicesse.
  ok('l\'anno compare quando non è quello in corso, e solo allora',
    await page.evaluate(() => {
      const quest = lunediDellaSettimana(new Date(new Date().getFullYear(), 5, 15));
      const altro = lunediDellaSettimana(new Date(new Date().getFullYear() + 3, 5, 15));
      return !/\/\d{4}/.test(etichettaSettimana(quest)) &&
        etichettaSettimana(altro).includes('/' + (new Date().getFullYear() + 3));
    }));
  // Si guarda mentre è ancora sul telefono: quelle consegnate non si mostrano più.
  ok('la schermata mostra la settimana scelta, non la data battuta',
    await page.evaluate(() => {
      const p = DB.prenotazioni[0];
      DB.coda.push({ docID: p.PrenotazioneID, tipo: 'appuntamento', doc: {}, creato: '', tentativi: 0, errore: '' });
      renderPrenotazioni();
      const testo = document.getElementById('prenotazioni-list').textContent;
      DB.coda = DB.coda.filter(v => v.docID !== p.PrenotazioneID);
      renderPrenotazioni();
      return testo.includes('settimana 12');
    }));

  // ── come si contano le settimane ──
  // La settimana 1 è quella che contiene il 1° gennaio, come sul calendario
  // appeso in ufficio: se il capo dice «settimana 40» dev'essere questa. Non è
  // la regola ISO, che parte dal primo giovedì e a fine dicembre tira fuori una
  // settimana 53. Le due divergono solo a cavallo di capodanno, ed è lì che
  // vanno guardate.
  const settimane = await page.evaluate(() => [
    '2025-12-29', '2026-01-01', '2026-09-21', '2026-12-21', '2026-12-27',
    '2026-12-28', '2027-01-01',
  ].map(g => g + '=' + numeroSettimana(new Date(g + 'T12:00:00'))).join(' '));
  ok('il 1° gennaio sta nella settimana 1', settimane.includes('2026-01-01=1'), settimane);
  ok('e ci sta anche il lunedì che apre quella settimana, pur essendo di dicembre',
    settimane.includes('2025-12-29=1'), settimane);
  ok('il 2026 finisce alla 52, non alla 53',
    settimane.includes('2026-12-21=52') && settimane.includes('2026-12-27=52'), settimane);
  ok('e il lunedì dopo è già la 1 dell\'anno nuovo',
    settimane.includes('2026-12-28=1') && settimane.includes('2027-01-01=1'), settimane);
  ok('in mezzo all\'anno non cambia niente', settimane.includes('2026-09-21=39'), settimane);
  // 52 settimane da 7 giorni fanno 364: il calendario slitta, e ogni tanto un
  // anno ne ha 53. Non è un difetto della regola, è l'aritmetica.
  ok('un anno può averne 53, e non è un errore', await page.evaluate(() => {
    const quante = a => Math.round((new Date(lunediDellaPrimaSettimana(a + 1) + 'T12:00:00') -
      new Date(lunediDellaPrimaSettimana(a) + 'T12:00:00')) / (7 * 86400000));
    return quante(2026) === 52 && quante(2028) === 53;
  }));
  ok('porta il cliente per esteso, come il rapportino',
    docAppuntamento.cliente.nome === 'Mario Rossi' && !!docAppuntamento.cliente.id);
  ok('e i requisiti separati dalle virgole',
    JSON.stringify(docAppuntamento.requisiti) === '["serve la scala lunga"]');
  ok('la prenotazione è partita dalla stessa coda del rapportino',
    await page.evaluate(() => DB.prenotazioni[0].Consegnata !== ''));

  // Una prenotazione che non parte deve dire perché **lì dove la guardi**. Il
  // banner della coda sta in home, e chi cerca una prenotazione ferma è qui: «da
  // consegnare» senza un perché non dice cosa fare.
  const fermaEvisibile = await page.evaluate(async () => {
    const p = DB.prenotazioni[0];
    DB.coda.push({ docID: p.PrenotazioneID, tipo: 'appuntamento',
      doc: { tipo: 'appuntamento', id: p.PrenotazioneID, revisione: 1 },
      creato: new Date().toISOString(), tentativi: 3, errore: 'Il servizio ha risposto con un errore, non con una conferma' });
    renderPrenotazioni();
    const html = document.getElementById('prenotazioni-list').innerHTML;
    DB.coda = DB.coda.filter(v => v.docID !== p.PrenotazioneID);
    renderPrenotazioni();
    return { html, dopo: document.getElementById('prenotazioni-list').innerHTML };
  });
  ok('una prenotazione ferma dice perché non è partita, sulla sua scheda',
    fermaEvisibile.html.includes('Non è partita') &&
    fermaEvisibile.html.includes('non con una conferma'),
    fermaEvisibile.html.slice(0, 200));
  ok('e dice quanti tentativi ha fatto, con come riprovare',
    fermaEvisibile.html.includes('3 tentativi') && fermaEvisibile.html.includes('riprovare'));
  // Quelle arrivate in ufficio si guardano sulla lavagna e tornano con l'agenda:
  // qui restano solo quelle ancora da consegnare.
  ok('quella consegnata non si mostra più, e il titolo se ne va con lei',
    fermaEvisibile.dopo === '' && await page.evaluate(() =>
      document.getElementById('prenotazioni-titolo').style.display === 'none'));

  // E il caso peggiore: svuotaCoda() si ferma quando il servizio non risponde,
  // quindi la prenotazione dietro non viene nemmeno provata e non ha un errore
  // suo. Senza dirlo direbbe «da consegnare» e tacerebbe — ed è proprio il caso
  // in cui non è colpa sua.
  const inFila = await page.evaluate(async () => {
    const p = DB.prenotazioni[0];
    DB.coda.push({ docID: 'r-davanti', tipo: 'rapportino',
      doc: { tipo: 'rapportino', id: 'r-davanti', revisione: 1 },
      creato: new Date().toISOString(), tentativi: 2, errore: 'Il servizio non risponde' });
    DB.coda.push({ docID: p.PrenotazioneID, tipo: 'appuntamento',
      doc: { tipo: 'appuntamento', id: p.PrenotazioneID, revisione: 1 },
      creato: new Date().toISOString(), tentativi: 0, errore: '' });
    renderPrenotazioni();
    const html = document.getElementById('prenotazioni-list').innerHTML;
    DB.coda = [];
    renderPrenotazioni();
    return html;
  });
  ok('una prenotazione bloccata dietro un altro documento lo dice',
    inFila.includes('In fila dietro un altro documento'), inFila.slice(0, 200));
  ok('e dice quale documento la tiene ferma, e perché',
    inFila.includes('rapportino') && inFila.includes('Il servizio non risponde'));
  // Conta solo quello che le sta **davanti**: la coda si svuota in ordine, e un
  // documento accodato dopo non la trattiene. Dirlo comunque sarebbe dare la
  // colpa al vicino sbagliato.
  const erroreDietro = await page.evaluate(async () => {
    const p = DB.prenotazioni[0];
    DB.coda.push({ docID: p.PrenotazioneID, tipo: 'appuntamento',
      doc: { tipo: 'appuntamento', id: p.PrenotazioneID, revisione: 1 },
      creato: new Date().toISOString(), tentativi: 0, errore: '' });
    DB.coda.push({ docID: 'r-dietro', tipo: 'rapportino',
      doc: { tipo: 'rapportino', id: 'r-dietro', revisione: 1 },
      creato: new Date().toISOString(), tentativi: 2, errore: 'Il servizio non risponde' });
    renderPrenotazioni();
    const html = document.getElementById('prenotazioni-list').innerHTML;
    DB.coda = [];
    renderPrenotazioni();
    return html;
  });
  ok('ma un documento accodato dopo non le dà la colpa',
    !erroreDietro.includes('In fila dietro') && erroreDietro.includes('da consegnare'),
    erroreDietro.slice(0, 200));
  // Da quando il prossimo intervento si prenota, è lì che sta scritto cosa si
  // era detto di fare: aprendo una visita per quel cliente lo si ritrova.
  ok('e riaprendo una visita per quel cliente il promemoria lo ricorda',
    await page.evaluate(() => {
      mostraPromemoria(DB.prenotazioni[0].ClienteID);
      const el = document.getElementById('op-promemoria');
      return el.style.display === 'block' && el.textContent.includes('Potatura siepe di lauro');
    }));
  ok('un appuntamento di una versione futura si ferma e lo dice',
    await page.evaluate(() => {
      try { leggiAppuntamento({ tipo: 'appuntamento', versione: 99, id: 'x' }); return false; }
      catch (e) { return e.message.includes('versione'); }
    }));
  ok('il nome del file resta leggibile a occhio',
    await page.evaluate(d => /^2027-03-15-mario-rossi-/.test(nomeFileAppuntamento(d)), docAppuntamento),
    await page.evaluate(d => nomeFileAppuntamento(d), docAppuntamento));
  // In costruzione non si converte: o è di questa versione, o non si legge.
  ok('un appuntamento di un\'altra versione viene rifiutato',
    await page.evaluate(() => {
      try { leggiAppuntamento({ tipo: 'appuntamento', versione: 2, id: 'x' }); return false; }
      catch (e) { return e.message.includes('versione'); }
    }));


  // ── IL RILIEVO: L'ALTRA METÀ DEL RAPPORTINO ──
  // Il rapportino racconta un lavoro finito, il rilievo un lavoro da fare. Tutti
  // e due dicono *cosa* e *quanto* e lasciano all'ufficio *quanto vale*: è la
  // stessa divisione, e il motivo per cui qui non deve comparire un prezzo.
  await page.click('#nav-home');
  await page.click('#page-home .quick-card:has-text("Rilievo")');
  await page.waitForTimeout(150);
  ok('dalla home si arriva ai rilievi', await page.evaluate(() => currentPage) === 'rilievi');
  await page.click('#page-rilievi .btn-primary');
  await page.waitForTimeout(200);
  ok('il pannello del rilievo si apre', await page.isVisible('#overlay-rilievo .drawer'));
  // Il margine laterale lo dà .drawer-body, come per la prenotazione: è già
  // successo che un pannello nuovo se lo dimenticasse.
  ok('e i campi non arrivano al bordo dello schermo',
    await page.evaluate(() => {
      const pannello = document.querySelector('#overlay-rilievo .drawer');
      const bordo = pannello.getBoundingClientRect();
      return [...pannello.querySelectorAll('.form-control, .btn')].every(el => {
        const r = el.getBoundingClientRect();
        return r.left - bordo.left >= 12 && bordo.right - r.right >= 12;
      });
    }));
  // Le mezze giornate non si contano più a mano: escono dalle ore di
  // manodopera, che quindi si scrivono come righe — per insieme o a sé.
  ok('la manodopera è fra le voci, e il −/+ delle mezze giornate non c\'è più',
    await page.evaluate(() => [...document.getElementById('f-ril-voce').options]
      .some(o => o.value === 'manodopera') &&
      !document.querySelector('#overlay-rilievo .larghezza-ril') && typeof cambiaMezzeRilievo === 'undefined'));

  await page.fill('#f-ril-cliente-search', 'Mario');
  await page.waitForTimeout(200);
  await page.click('#ril-cliente-suggestions .suggestion-item');
  // Scegliendo un cliente dall'anagrafica del telefono i campi si riempiono, ma
  // restano campi: telefono e mail il telefono non li conosce, e si scrivono qui.
  ok('scegliendo il cliente nome e paese si riempiono da soli',
    await page.inputValue('#f-ril-nome') === 'Mario Rossi',
    await page.inputValue('#f-ril-nome'));
  await page.fill('#f-ril-telefono', '0461 000000');
  await page.fill('#f-ril-email', 'mario@esempio.it');
  await page.fill('#f-ril-via', 'Via dei Prati 14');
  // C'era un «che lavoro è» fra quattro, che non diceva niente se non «aspetta il
  // disegno» per due di loro — ed era una scelta sola per cose che stanno
  // insieme. Resta l'unico fatto che contava, in una casella.
  ok('non c\'è più da scegliere «che lavoro è»',
    await page.evaluate(() => !document.getElementById('f-ril-lavoro')));
  await page.check('#f-ril-disegno');
  // Dal giardino partono **lavorazioni**, non righe di preventivo: un fatto
  // misurato per cosa da fare. Il testo per il cliente e i materiali li fa
  // l'ufficio — scriverli qui era la voce, e sotto la stessa parola un'altra volta.
  // Le lavorazioni si scelgono per settore, gli stessi della visita: gli insiemi
  // erano un elenco in più che diceva la stessa cosa.
  const opzioniRil = await page.evaluate(() =>
    [...document.querySelectorAll('#f-ril-voce optgroup[label="Settori"] option')].map(o => o.value + '=' + o.textContent));
  ok('fra le lavorazioni ci sono i settori, con la misura che chiedono',
    opzioniRil.includes('settore:aiuole=Aiuole · a m²') && opzioniRil.includes('settore:siepe=Siepe · a m') &&
    opzioniRil.includes('settore:potature=Potature · solo ore') &&
    opzioniRil.includes('settore:irrigazione=Irrigazione · scritta a mano'), opzioniRil.join(' | '));
  ok('e gli insiemi non ci sono più, né fra i valori di partenza né da creare',
    await page.evaluate(() => !DEFAULT_ARRIVATI_DOPO.tipiOperazione.includes('siepe-nuova') &&
      !TIPI_DEFAULT.some(t => t.dettaglio === 'insieme') &&
      (() => { openOperazioneArchivio(''); const si = !!document.querySelector('[data-k=dettaglio-insieme]');
        closeDrawer('overlay-archivio'); return !si; })()));
  await page.selectOption('#f-ril-voce', 'settore:siepe');
  await page.waitForTimeout(150);
  const spunteSiepe = await page.evaluate(() =>
    [...document.querySelectorAll('#ril-righe .lav-riga:nth-child(1) .lav-spunta')].map(l => l.textContent.trim()));
  ok('scelto un settore, le sue lavorazioni si spuntano, come nella visita',
    spunteSiepe.includes('Piantumazione') && spunteSiepe.includes('Telo pacciamante') && spunteSiepe.includes('Bordura'),
    spunteSiepe.join(', '));
  await page.click('#overlay-rilievo .btn-primary');
  await page.waitForTimeout(300);
  ok('un settore senza niente di spuntato non parte, e lo dice',
    await page.evaluate(() => DB.rilievi.length) === 0 &&
    (await page.textContent('#toast')).includes('Spunta cosa c\'è da fare in «Siepe»'), await page.textContent('#toast'));
  await page.check('#ril-righe .lav-riga:nth-child(1) .lav-spunta:has-text("Piantumazione") input');
  await page.check('#ril-righe .lav-riga:nth-child(1) .lav-spunta:has-text("Telo pacciamante") input');
  // Una siepe si misura in metri, e dal campo partono la misura e una
  // descrizione di piante e stile: quali piante e quante, col sesto, le decide
  // l'ufficio.
  await page.fill('#ril-righe .lav-riga:nth-child(1) [aria-label="Misura"]', '24');
  const campiSiepe = await page.evaluate(() => {
    const carta = document.querySelector('#ril-righe .lav-riga');
    return { stile: !!carta.querySelector('[aria-label="Piante e stile"]'),
      sesto: !!carta.querySelector('[aria-label="Sesto"]'), piante: !!carta.querySelector('[aria-label="Piante"]'),
      spuntate: lavorazioniRilievo[0].Componenti.map(c => c.TipoID).join() };
  });
  ok('spuntata la piantumazione, la siepe chiede piante e stile, non il sesto né il numero',
    campiSiepe.stile && !campiSiepe.sesto && !campiSiepe.piante && campiSiepe.spuntate === 'piantumazione,telo-pacciamante',
    JSON.stringify(campiSiepe));
  await page.click('#overlay-rilievo .btn-primary');
  await page.waitForTimeout(300);
  ok('senza piante e stile il rilievo non parte, e lo dice',
    await page.evaluate(() => DB.rilievi.length) === 0 &&
    (await page.textContent('#toast')).includes('piante e stile di «Siepe»'), await page.textContent('#toast'));
  await page.fill('#ril-righe .lav-riga:nth-child(1) [aria-label="Piante e stile"]', 'lauro, fitta, alta 1,8 m');
  const cartaSiepe = await page.evaluate(() => {
    const carta = document.querySelector('#ril-righe .lav-riga');
    return { testo: carta.textContent,
      // Il nome non si ripete in una casella di testo sotto di sé: è il doppione
      // che c'era, e la descrizione per il cliente la scrive l'ufficio.
      doppione: [...carta.querySelectorAll('input[type=text]')].some(i => i.value === 'Siepe') };
  });
  ok('dice che le quantità le scrive l\'ufficio, senza ripetere il nome',
    cartaSiepe.testo.includes('le scrive l\'ufficio') && !cartaSiepe.doppione, cartaSiepe.testo.slice(0, 160));
  // Misura e ore non si chiedono: spesso escono dopo, dalle misure o dal disegno,
  // e in giardino fermare il rilievo voleva dire inventare un numero.
  ok('una siepe senza misura e senza ore parte lo stesso',
    await page.evaluate(() => {
      const l = { ...lavorazioniRilievo[0], Misura: '', Ore: '' };
      return cosaMancaLavorazione(l) === '' && cosaMancaLavorazione({ ...l, Stile: '' }).includes('piante e stile');
    }));
  // Un'aiuola si misura in m², e anche lì dal campo partono piante e stile; le
  // potature non si misurano, si stimano in ore.
  const aiuolaRil = await page.evaluate(() => {
    scegliDaElencoRilievo('settore:aiuole');
    spuntaLavorazioneRilievo(1, 'piantumazione', true);
    const carta = document.querySelector('#ril-righe .lav-riga:nth-child(2)');
    scegliDaElencoRilievo('settore:potature');
    const potature = document.querySelector('#ril-righe .lav-riga:nth-child(3)');
    const r = { sesto: !!carta.querySelector('[aria-label="Sesto"]'), piante: !!carta.querySelector('[aria-label="Piante"]'),
      stile: !!document.querySelector('#ril-righe .lav-riga:nth-child(2) [aria-label="Piante e stile"]'),
      unita: lavorazioniRilievo[1].Unita, misuraPotature: !!potature.querySelector('[aria-label="Misura"]') };
    togliRigaRilievo(2);
    togliRigaRilievo(1);
    togliRigaRilievo(0);
    return r;
  });
  ok('un\'aiuola si misura in m² e chiede piante e stile; le potature solo le ore',
    aiuolaRil.unita === 'm²' && aiuolaRil.stile && !aiuolaRil.piante && !aiuolaRil.sesto && !aiuolaRil.misuraPotature,
    JSON.stringify(aiuolaRil));
  // Un settore nato prima del campo Unità vale quello di sempre, e il modulo di
  // Archivi lo mostra: salvarlo con la casella vuota lo farebbe «solo ore».
  ok('un settore senza unità scritta vale quella di sempre, anche nel modulo di Archivi',
    await page.evaluate(() => misuraSettore({ SettoreID: 'prato' }) === 'm²' && misuraSettore({ SettoreID: 'siepe', Unita: '' }) === '' &&
      ARCHIVI.settori.campi.find(c => c.k === 'Unita').valore({ SettoreID: 'aiuole' }) === 'm²'));

  // Oltre ai settori, le singole operazioni: un trattamento, una potatura chiesti
  // da soli. Il trattamento si fattura a corpo, e le ore non si chiedono.
  const operRil = await page.evaluate(() => {
    const opzioni = [...document.querySelectorAll('#f-ril-voce option')].map(o => o.value + '=' + o.textContent);
    scegliDaElencoRilievo('operazione:trattamento-fitosanitario');
    scegliDaElencoRilievo('operazione:potatura-siepi');
    scegliDaElencoRilievo('operazione:concimazione');
    scegliDaElencoRilievo('settore:trattamenti');
    spuntaLavorazioneRilievo(3, 'trattamento-fitosanitario', true);
    const carta = n => document.querySelector('#ril-righe .lav-riga:nth-child(' + n + ')');
    const campi = n => ({ ore: !!carta(n).querySelector('[aria-label="Ore"]'), misura: !!carta(n).querySelector('[aria-label="Misura"]') });
    const r = {
      opzTratt: opzioni.find(x => x.startsWith('operazione:trattamento-fitosanitario=')) || '',
      opzSettore: opzioni.find(x => x.startsWith('settore:trattamenti=')) || '',
      generi: lavorazioniRilievo.map(l => l.Genere + ':' + (l.VoceID || '') + ':' + l.Nome + ':' + l.Unita).join('|'),
      tratt: campi(1), potatura: campi(2), concime: campi(3), settore: campi(4),
      aCorpoTesto: carta(1).textContent.includes('A corpo'),
      complete: lavorazioniRilievo.every(l => cosaMancaLavorazione(l) === ''),
      esporta: settoriPerUfficio().operazioni.some(o => o.tipoID === 'trattamento-fitosanitario' && o.voceID === 'trattamento'),
    };
    [3, 2, 1, 0].forEach(togliRigaRilievo);
    return r;
  });
  ok('fra le lavorazioni del rilievo ci sono anche le singole operazioni, e il trattamento dice «a corpo»',
    operRil.opzTratt.includes('Trattamento fitosanitario · a corpo') && operRil.opzSettore.includes('Trattamenti · a corpo'),
    operRil.opzTratt + ' / ' + operRil.opzSettore);
  ok('un\'operazione con voce è una voce col suo nome, senza voce è manodopera già nominata',
    operRil.generi === 'voce:trattamento:Trattamento fitosanitario:|manodopera::Potatura siepi:|voce:concime:Concimazione:kg|insieme::Trattamenti:',
    operRil.generi);
  ok('il trattamento non chiede ore né misura, da solo o col suo settore; la potatura le ore, la concimazione anche la misura',
    !operRil.tratt.ore && !operRil.tratt.misura && operRil.aCorpoTesto && !operRil.settore.ore &&
    operRil.potatura.ore && operRil.concime.misura && operRil.concime.ore, JSON.stringify(operRil));
  ok('le operazioni partono senza niente da completare, e vanno all\'ufficio con i settori',
    operRil.complete && operRil.esporta);

  await page.selectOption('#f-ril-voce', 'tappeto-erboso');
  await page.waitForTimeout(150);
  ok('una voce a misura porta la sua unità, senza menù da scegliere',
    await page.evaluate(() => lavorazioniRilievo[0].Unita === 'm²' &&
      !document.querySelector('#ril-righe .lav-riga select')));
  await page.fill('#ril-righe .lav-riga:nth-child(1) [aria-label="Misura"]', '240');
  await page.selectOption('#f-ril-voce', 'smaltimento-verde');
  await page.waitForTimeout(150);
  await page.fill('#ril-righe .lav-riga:nth-child(2) [aria-label="Misura"]', '150');
  ok('senza ore il rilievo dice che il lavoro andrà largo il minimo',
    (await page.textContent('#f-ril-mezze-eco')).includes('Nessuna ora'),
    await page.textContent('#f-ril-mezze-eco'));
  // Il lavoro che non lascia materiali è solo ore, con un nome: una potatura.
  await page.selectOption('#f-ril-voce', 'manodopera');
  await page.waitForTimeout(150);
  await page.fill('#f-ril-note', 'Accesso stretto, il camion resta in strada.\nRubinetto sul lato nord.');
  await page.click('#overlay-rilievo .btn-primary');
  await page.waitForTimeout(300);
  ok('una lavorazione di sole ore senza nome ferma il rilievo',
    await page.evaluate(() => DB.rilievi.length) === 0 &&
    (await page.textContent('#toast')).includes('cosa c\'è da fare'), await page.textContent('#toast'));
  await page.fill('#ril-righe .lav-riga:nth-child(3) [aria-label="cosa"]', 'Potatura');
  // Le mezze giornate sono le ore, 8 per mezza, per eccesso: 17,5 ore ne fanno
  // 3, non 2. E la virgola è come si scrivono i decimali qui.
  await page.fill('#ril-righe .lav-riga:nth-child(3) [aria-label="Ore"]', '17,5');
  ok('le mezze giornate escono dalle ore, arrotondate per eccesso, mentre si scrive',
    (await page.textContent('#f-ril-mezze-eco')).includes('17,5 h') &&
    (await page.textContent('#f-ril-mezze-eco')).includes('3 mezze giornate'),
    await page.textContent('#f-ril-mezze-eco'));
  ok('il conto è uno solo, e le mezze cominciate contano intere',
    await page.evaluate(() => mezzeDaOre(8) === 1 && mezzeDaOre(8.5) === 2 && mezzeDaOre(0) === 0 &&
      oreManodopera([0.1, 0.2, 7.7].map(q => ({ voceID: 'manodopera', quantita: q }))) === 8 &&
      oreManodopera([{ voceID: 'noleggio', quantita: 5, unita: 'h' }]) === 0 &&
      // Le ore dentro una riga a corpo contano come le altre.
      oreManodopera([{ voceID: '', componenti: [{ voceID: 'manodopera', quantita: 6 }] }]) === 6 &&
      pianteDaSesto(24, 0.4) === 61 && pianteDaSesto('10', '0,5') === 21));
  await page.click('#overlay-rilievo .btn-primary');
  await page.waitForTimeout(500);

  ok('il rilievo resta sul telefono', await page.evaluate(() => DB.rilievi.length) === 1);
  // La collezione assente vuol dire «nessun rilievo», che è il valore giusto:
  // non c'è niente da convertire, quindi non alza VERSIONE_DATI.
  ok('e una collezione che non c\'era nasce vuota, senza chiedere una migrazione',
    await page.evaluate(() => Array.isArray(normalizzaDB({}).rilievi) &&
      normalizzaDB({}).rilievi.length === 0 && VERSIONE_DATI === 13));

  // I settori si definiscono qui, e l'ufficio li legge da un file: le lavorazioni
  // devono viaggiare con nome e voce, perché lì non c'è un archivio dei tipi.
  const docSettori = await page.evaluate(() => settoriPerUfficio());
  ok('nel file per l\'ufficio solo quello che l\'ufficio legge',
    Object.keys(docSettori).join() === 'tipo,versione,esportato,settori,operazioni' &&
    Object.keys(docSettori.operazioni[0]).join() === 'tipoID,nome,voceID,voce,unita', JSON.stringify(docSettori.operazioni[0]));

  // Le piante: tre caselle col loro nome sopra, e la stessa unità sulla riga, nel
  // riepilogo e nello storico. Con «cassette» in Archivi la riga diceva «n», e un
  // lavoro legato alla voce «Piante» nel conto cambiava nome senza dire da dove veniva.
  const cassette = await page.evaluate(() => {
    const t = tipoDi('piantumazione');
    const r = {};
    openNuovaVisita();
    spuntaOperazione('piantumazione', 'aiuole');
    r.campi = [...document.querySelectorAll('#lavori-fatti .lavoro-campo > span:first-child')].map(x => x.textContent).join();
    r.testo = document.getElementById('lavori-fatti').textContent;
    togliOperazione(0);
    t.Unita = 'cassette';
    DB.tipiOperazione.push({ TipoID: 'cassette-fiorite', Nome: 'Cassette fiorite', dettaglio: 'quantita', Unita: 'cassette', VoceID: 'piante' });
    spuntaOperazione('piantumazione', 'aiuole');
    spuntaOperazione('cassette-fiorite', 'aiuole');
    modificaOperazione(0, 'Descrizione', 'Lauro');
    modificaOperazione(0, 'Quantita', '5');
    modificaOperazione(1, 'Quantita', '3');
    r.unita = [...document.querySelectorAll('#lavori-fatti .casella .unita, #lavori-fatti .lavoro-testa > .unita')].map(x => x.textContent).join();
    r.riepilogo = [...document.querySelectorAll('#conto-riepilogo .riepilogo-voce')].map(x => x.textContent.replace(/\s+/g, ' ').trim()).join(' | ');
    r.storico = etichetteOperazioni(pendingOperazioni).replace(/<[^>]+>/g, '');
    t.Unita = 'n';
    const impronta = improntaSettori(settoriPerUfficio());
    DB.tipiOperazione.pop();
    r.cambia = improntaSettori(settoriPerUfficio()) !== impronta;
    closeDrawer('overlay-visita');
    return r;
  });
  ok('le piante hanno una casella per volta col nome sopra, e niente «Mancano…»',
    cassette.campi === 'Che pianta,Quante,Prezzo di una' && !/Manca/.test(cassette.testo), cassette.campi + ' / ' + cassette.testo);
  ok('l\'unità della riga è quella che parte per il conto, e il riepilogo dice da che lavoro viene',
    cassette.unita === 'cassette,€,cassette' && cassette.riepilogo.includes('Piante – Lauroda Piantumazione 5 cassette') &&
    cassette.riepilogo.includes('Pianteda Cassette fiorite 3 cassette') && cassette.storico.includes('5 cassette'),
    JSON.stringify(cassette));
  ok('cambiata l\'unità di un\'operazione, o aggiunto un prodotto, l\'elenco riparte per l\'ufficio', cassette.cambia);
  const siepeEsportata = docSettori.settori.find(x => x.id === 'siepe');
  ok('il telefono esporta i settori con la loro unità e le loro lavorazioni',
    docSettori.tipo === 'settori' && docSettori.versione === 1 && !!siepeEsportata &&
    siepeEsportata.unita === 'm' && siepeEsportata.lavorazioni.some(c => c.voceID === 'piante' && c.nome === 'Piantumazione') &&
    docSettori.settori.some(x => x.id === 'irrigazione' && x.libero) &&
    docSettori.settori.some(x => x.id === 'potature' && x.unita === ''),
    JSON.stringify(siepeEsportata));

  const docRilievo = await page.evaluate(() => {
    const r = DB.rilievi[0];
    return costruisciRilievo({ rilievo: r, cliente: DB.clienti.find(c => c.ClienteID == r.ClienteID), voci: DB.voci });
  });
  ok('il documento è un rilievo, con la sua versione',
    docRilievo.tipo === 'rilievo' && docRilievo.versione === 1,
    docRilievo.tipo + ' v' + docRilievo.versione);
  // Sul telefono non ci sono prezzi, e in un documento che nasce lì non devono
  // comparire: il listino sta in ufficio, in un posto solo.
  ok('e non porta nessun prezzo: il listino sta in ufficio',
    !/prezzo|importo|euro/i.test(JSON.stringify(docRilievo)),
    JSON.stringify(docRilievo).slice(0, 120));
  // Telefono e mail scritti in giardino arrivano in ufficio: sono quello che
  // serve per richiamare e mandare il preventivo, e il telefono non li tiene.
  ok('il rilievo porta telefono, mail e via scritti in giardino',
    docRilievo.cliente.telefono === '0461 000000' && docRilievo.cliente.email === 'mario@esempio.it' &&
    docRilievo.cliente.indirizzo === 'Via dei Prati 14', JSON.stringify(docRilievo.cliente));
  ok('e resta collegato al cliente dell\'anagrafica da cui è partito',
    !!docRilievo.cliente.id && docRilievo.cliente.nome === 'Mario Rossi');
  // Il caso di tutti i giorni: uno che non è ancora cliente. Basta il nome.
  const sconosciuto = await page.evaluate(() => {
    apriRilievo();
    document.getElementById('f-ril-nome').value = 'Anna Nuova';
    document.getElementById('f-ril-telefono').value = '333 1234567';
    const a = anagraficaRilievo();
    const doc = costruisciRilievo({ rilievo: { RilievoID: 'x', Anagrafica: a, Righe: [] }, cliente: null, voci: DB.voci });
    closeDrawer('overlay-rilievo');
    return doc.cliente;
  });
  ok('per chi non è ancora cliente basta scriverne il nome',
    sconosciuto.nome === 'Anna Nuova' && sconosciuto.id === '' && sconosciuto.telefono === '333 1234567',
    JSON.stringify(sconosciuto));
  ok('porta le lavorazioni con misura e unità',
    docRilievo.lavorazioni.length === 3 && docRilievo.lavorazioni[0].misura === 240 &&
    docRilievo.lavorazioni[0].unita === 'm²' && docRilievo.lavorazioni[0].genere === 'voce',
    JSON.stringify(docRilievo.lavorazioni[0]));
  // La descrizione per il cliente la scrive l'ufficio: dal campo non parte.
  ok('e nessun testo per il cliente: quello lo scrive l\'ufficio',
    !('righe' in docRilievo) && docRilievo.lavorazioni.every(l => !l.descrizione));
  // Denormalizzato come il rapportino: l'ufficio ha il suo listino, ma un
  // rilievo si deve leggere da solo anche fra due anni.
  ok('e il nome della voce viaggia col suo identificativo',
    docRilievo.lavorazioni[0].voceID === 'tappeto-erboso' && docRilievo.lavorazioni[0].nome === 'Tappeto erboso');
  // I rilievi mandati prima portano righe con la descrizione già scritta: si
  // leggono come lavorazioni, la manodopera come ore, e quella descrizione resta.
  ok('un rilievo di prima, a righe, si legge come lavorazioni',
    await page.evaluate(() => {
      const r = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'p', righe: [
        { id: 'a', voceID: 'tappeto-erboso', voce: 'Tappeto erboso', descrizione: 'Posa in rotoli', quantita: 90, unita: 'm²' },
        { id: 'b', voceID: 'manodopera', voce: 'Manodopera', descrizione: 'Manodopera – Aiuola', quantita: 6, unita: 'h' }] });
      const [t, m] = r.lavorazioni;
      return t.genere === 'voce' && t.misura === 90 && t.descrizione === 'Posa in rotoli' &&
        m.genere === 'manodopera' && m.ore === 6 && m.nome === 'Manodopera – Aiuola';
    }));
  ok('il rilievo dice che aspetta il disegno, non che tipo di lavoro è',
    docRilievo.disegno === true && !('lavoro' in docRilievo), JSON.stringify({ d: docRilievo.disegno, l: docRilievo.lavoro }));
  // I rilievi mandati prima portano il vecchio «lavoro»: prato in rotoli e
  // irrigazione aspettavano il CAD, e si leggono ancora così.
  ok('un rilievo col vecchio tipo di lavoro si legge ancora, disegno compreso',
    await page.evaluate(() => {
      const vecchio = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'v', lavoro: 'prato-rotoli', righe: [] });
      const altro = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'w', lavoro: 'manutenzione', righe: [] });
      return vecchio.disegno === true && altro.disegno === false;
    }));
  ok('porta le ore e le mezze giornate che ne escono, che sono la larghezza sulla lavagna',
    docRilievo.ore === 17.5 && docRilievo.mezze === 3 && docRilievo.lavorazioni[2].ore === 17.5 &&
    docRilievo.lavorazioni[2].genere === 'manodopera' && docRilievo.lavorazioni[2].nome === 'Potatura',
    docRilievo.ore + ' h · ' + docRilievo.mezze);
  // I rilievi mandati prima delle ore sulle righe portano solo le mezze contate a
  // mano: valgono ancora, senza alzare la versione.
  ok('un rilievo di prima, senza ore, tiene le sue mezze giornate',
    await page.evaluate(() => {
      const r = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'm', mezze: 4, righe: [] });
      return r.mezze === 4 && r.ore === 0;
    }));
  ok('e le note, che sono quello che si vede solo stando lì',
    docRilievo.note.includes('Accesso stretto') && docRilievo.note.includes('Rubinetto'));
  ok('il nome del file resta leggibile a occhio',
    await page.evaluate(d => /-mario-rossi-ril-/.test(nomeFileRilievo(d)), docRilievo),
    await page.evaluate(d => nomeFileRilievo(d), docRilievo));
  // La solita regola della modalità costruzione: o è di questa versione, o si
  // rifiuta. Un rilievo letto a metà diventa un preventivo sbagliato, e un
  // preventivo sbagliato si firma.
  ok('un rilievo di un\'altra versione viene rifiutato',
    await page.evaluate(() => {
      try { leggiRilievo({ tipo: 'rilievo', versione: 99, id: 'x' }); return false; }
      catch (e) { return e.message.includes('versione'); }
    }));
  ok('e un file che non è un rilievo nemmeno si prova a leggerlo',
    await page.evaluate(() => {
      try { leggiRilievo({ tipo: 'listaspesa' }); return false; }
      catch (e) { return e.message.includes('non è un rilievo'); }
    }));
  ok('il rilievo è partito dalla stessa coda del rapportino',
    await page.evaluate(() => DB.rilievi[0].Consegnato !== ''));

  // Un rilievo senza righe è un foglio bianco: l'ufficio non ci può fare un
  // preventivo, e chi l'ha mandato non è più davanti al giardino per chiedere.
  ok('senza nemmeno una riga non si manda',
    await page.evaluate(async () => {
      const quanti = DB.rilievi.length;
      apriRilievo();
      // Il nome c'è: così si ferma per le righe e non per il nome. Senza, la
      // prova passava lo stesso — fermata da un'altra regola.
      document.getElementById('f-ril-nome').value = 'Qualcuno';
      await salvaRilievo();
      const fermato = DB.rilievi.length === quanti &&
        document.getElementById('overlay-rilievo').classList.contains('open');
      closeDrawer('overlay-rilievo');
      return fermato;
    }));
  ok('e senza un nome nemmeno: un preventivo ha bisogno di sapere per chi è',
    await page.evaluate(async () => {
      const quanti = DB.rilievi.length;
      apriRilievo();
      scegliDaElencoRilievo('piante');
      lavorazioniRilievo[0].Misura = 5;
      await salvaRilievo();
      const fermato = DB.rilievi.length === quanti &&
        document.getElementById('overlay-rilievo').classList.contains('open');
      closeDrawer('overlay-rilievo');
      return fermato;
    }));

  // Come per le prenotazioni: l'errore si legge accanto al documento che non è
  // partito, non solo sul banner in home. E chi è in fila dietro non ha un
  // errore suo — tacerlo vorrebbe dire dargli la colpa.
  const rilievoFermo = await page.evaluate(() => {
    const r = DB.rilievi[0];
    DB.coda.push({ docID: 'r-davanti', tipo: 'rapportino',
      doc: { tipo: 'rapportino', id: 'r-davanti', revisione: 1 },
      creato: new Date().toISOString(), tentativi: 2, errore: 'Il servizio non risponde' });
    DB.coda.push({ docID: r.RilievoID, tipo: 'rilievo',
      doc: { tipo: 'rilievo', id: r.RilievoID, revisione: 1 },
      creato: new Date().toISOString(), tentativi: 0, errore: '' });
    renderRilievi();
    const inFila = document.getElementById('rilievi-list').innerHTML;
    DB.coda[1].errore = 'Il servizio ha risposto con un errore, non con una conferma';
    DB.coda.shift();
    renderRilievi();
    const suo = document.getElementById('rilievi-list').innerHTML;
    aggiornaAvvisoCoda();
    const banner = document.getElementById('avviso-coda').innerHTML;
    DB.coda = [];
    renderRilievi();
    return { inFila, suo, banner };
  });
  ok('un rilievo bloccato dietro un altro documento lo dice',
    rilievoFermo.inFila.includes('In fila dietro un altro documento') &&
    rilievoFermo.inFila.includes('rapportino'), rilievoFermo.inFila.slice(0, 160));
  ok('e quando l\'errore è suo lo dice sulla sua scheda',
    rilievoFermo.suo.includes('Non è partito') &&
    rilievoFermo.suo.includes('non con una conferma'), rilievoFermo.suo.slice(0, 160));
  // Chiamare «rapportino» un rilievo manda a cercare nel posto sbagliato.
  ok('e il banner della coda lo chiama rilievo, non rapportino',
    rilievoFermo.banner.includes('rilievo') && !rilievoFermo.banner.includes('rapportino'),
    rilievoFermo.banner.slice(0, 160));
  // Finché è in coda la scheda dice di che lavoro si tratta e quanto è grosso;
  // una volta in ufficio sparisce, come le prenotazioni consegnate: là diventa un
  // preventivo, e ripeterlo qui vorrebbe dire due elenchi da tenere allineati.
  ok('finché è da consegnare la scheda dice se aspetta il disegno, e le mezze giornate',
    rilievoFermo.suo.includes('aspetta il disegno') && rilievoFermo.suo.includes('3 mezze giornate'),
    rilievoFermo.suo.slice(0, 160));
  ok('consegnato sparisce dall\'elenco, e con lui il titolo della sezione',
    (await page.textContent('#rilievi-list')).trim() === '' &&
    await page.evaluate(() => document.getElementById('rilievi-titolo').style.display) === 'none');
  await page.evaluate(() => { DB.visite[0].Consegnato = ''; return salvaDB({ conta: false }); });
  await ctx.unroute(CONSEGNA);

  // ── il rapportino come documento che viaggia verso l'ufficio ──
  const doc = await page.evaluate(() => costruisciRapportino({
    visita: DB.visite[0],
    cliente: DB.clienti.find(c => c.ClienteID == DB.visite[0].ClienteID),
    operazioni: DB.operazioni.filter(o => o.VisitaID == DB.visite[0].VisitaID),
    tipi: DB.tipiOperazione, voci: DB.voci,
    concimi: DB.concimi, sementi: DB.sementi, fitofarmaci: DB.fitofarmaci,
  }));
  ok('il documento porta il cliente e la data', doc.cliente.nome === 'Mario Rossi' && !!doc.data);
  // Quello che c'è da fare la prossima volta è una prenotazione, e viaggia col
  // suo documento: scriverlo anche qui voleva dire due posti da tenere allineati.
  ok('e non porta più il prossimo intervento', doc.prossimo === undefined);
  ok('un rapportino di un\'altra versione viene rifiutato', await page.evaluate(() => {
    try { leggiRapportino({ tipo: 'rapportino', versione: 1, id: 'x' }); return false; }
    catch (e) { return e.message.includes('versione'); }
  }));
  ok('il documento porta le ore calcolate', doc.ore.totale === 8 && doc.ore.fasce.length === 1);
  ok('e cosa si è fatto in ogni fascia', doc.ore.fasce[0].cosa === 'Potatura siepe lato strada');
  ok('il nome del prodotto viaggia col documento, non solo il codice',
    doc.operazioni.some(o => o.prodotto === 'Nitrophoska'),
    JSON.stringify(doc.operazioni.map(o => o.prodotto)));
  // La riga del conto porta `chiave` = l'identificativo dell'operazione, ma
  // l'operazione non portava il suo: la giunzione era monca, e l'ufficio vedeva
  // «Concime 25 kg» senza sapere quale. Due concimi diversi si fatturavano uguale.
  const conConcime = doc.operazioni.find(o => o.prodotto === 'Nitrophoska');
  ok('l\'operazione porta il suo identificativo, che è la chiave della riga',
    !!conConcime.id && doc.righe.some(r => r.chiave === conConcime.id),
    conConcime.id + ' · chiavi: ' + doc.righe.map(r => r.chiave).join(', '));
  ok('e il riferimento al prodotto, che serve al listino',
    !!conConcime.prodottoID &&
    conConcime.prodottoID === await page.evaluate(() => DB.concimi[0].ConcimeID),
    conConcime.prodottoID);

  // ── i prodotti che il telefono passa all'ufficio ──
  // Stessa divisione dei clienti: il campo sa cosa esiste, l'ufficio quanto
  // costa. L'archivio resta qui perché in giardino senza rete devi poter
  // scegliere un concime, e N% e K% servono al riquadro del prato.
  const prodotti = await page.evaluate(() => prodottiPerUfficio());
  ok('l\'elenco prodotti porta concimi, sementi e fitofarmaci',
    prodotti.tipo === 'prodotti' && prodotti.prodotti.length >= 1 &&
    prodotti.prodotti.some(p => p.genere === 'concime'),
    JSON.stringify(prodotti.prodotti.map(p => p.genere)));
  ok('con identificativo e nome, e nessun prezzo',
    prodotti.prodotti.every(p => p.id && p.nome && p.prezzo === undefined));
  ok('le righe del conto portano le quantità', doc.righe.length === 4);
  // Il documento porta le quantità e non i prezzi: il listino sta in ufficio.
  ok('nessun prezzo viaggia più dal cantiere',
    doc.righe.every(r => r.prezzoProposto === undefined));
  ok('ma le quantità sì', doc.righe.find(r => r.chiave === 'manodopera').quantita === 8);
  ok('l\'identificativo è quello della visita, così una correzione sostituisce',
    doc.id === await page.evaluate(() => DB.visite[0].VisitaID));

  ok('si rilegge quello che si è scritto', await page.evaluate(d => {
    const riletto = leggiRapportino(JSON.stringify(d));
    return riletto.id === d.id && riletto.ore.totale === d.ore.totale;
  }, doc));
  ok('un file che non è un rapportino viene respinto', await page.evaluate(() => {
    try { leggiRapportino('{"tipo":"altro"}'); return false; } catch (e) { return true; }
  }));
  ok('un file troncato viene respinto invece di passare a metà', await page.evaluate(() => {
    try { leggiRapportino('{"tipo":"rappo'); return false; } catch (e) { return true; }
  }));
  // Un documento scritto da una versione futura può avere campi che questa non
  // sa leggere: archiviarlo monco in silenzio sarebbe il guasto peggiore.
  ok('un rapportino di una versione futura si ferma e lo dice', await page.evaluate(() => {
    try { leggiRapportino({ tipo:'rapportino', versione: 99, id:'x' }); return false; }
    catch (e) { return e.message.includes('versione'); }
  }));
  ok('il nome del file resta leggibile a occhio', await page.evaluate(d =>
    /^\d{4}-\d{2}-\d{2}-mario-rossi-/.test(nomeFileRapportino(d)), doc));

  // ── il trattamento si fattura a corpo, non a litri ──
  ok('la voce trattamento è a corpo',
    await page.evaluate(() => isSi(DB.voci.find(v => v.VoceID === 'trattamento').ACorpo)));
  ok('il trattamento è agganciato alla voce a corpo, non al fitofarmaco',
    await page.evaluate(() => DB.tipiOperazione.find(t => t.TipoID === 'trattamento-fitosanitario').VoceID) === 'trattamento');
  ok('due litri di prodotto fanno una riga da uno, non da due', await page.evaluate(() => {
    const finta = { OperazioneID:'op-test', TipoID:'trattamento-fitosanitario',
      Tipo_operazione:'Trattamento fitosanitario', Quantita: 2, Unita:'l' };
    const riga = righeAutomatiche([], [finta]).find(r => r.Chiave === 'op-test');
    return riga && riga.Quantita === 1 && riga.Unita === '';
  }));

  // ── riaprendo la visita si ritrova tutto, conto compreso ──
  await page.click('#nav-visite');
  await page.click('.visit-card button:has-text("Apri")');
  await page.waitForTimeout(300);
  ok('riaprendo, il conto è quello di prima',
    await page.locator('#conto-riepilogo .riepilogo-voce').count() === 4 &&
    await page.locator('#conto-righe .conto-riga').count() === 1);
  ok('le quantità sono quelle di prima',
    (await page.locator('#conto-riepilogo .riepilogo-voce').first().textContent()).includes('8 h'));
  ok('la riga aggiunta a mano non sparisce',
    (await page.textContent('#conto-righe')).includes('Noleggio rullo'));

  // ── il prossimo intervento non si scrive più in fondo alla visita ──
  // Quello che c'è da fare la prossima volta è una prenotazione: viaggia col suo
  // documento e finisce sulla lavagna. Scriverlo anche qui voleva dire due posti
  // dove cercarlo e due da tenere allineati.
  ok('la visita non ha più il campo del prossimo intervento',
    await page.locator('#f-visita-prossimo').count() === 0);
  ok('ma ha la scorciatoia per prenotarlo',
    (await page.textContent('#overlay-visita .drawer')).includes('Prenota il prossimo intervento'));

  // Il cliente è quello che hai davanti: farlo ricercare un'altra volta sarebbe
  // lavoro inventato. E la visita modificata e non ancora salvata non si perde:
  // chiuderla per aprire la prenotazione buttava via le correzioni.
  await page.fill('#f-visita-note', 'Correzione non ancora salvata');
  await page.evaluate(() => prenotaDaVisita());
  await page.waitForTimeout(250);
  // Si guarda il campo nascosto, che è lo stato vero: il nome a video resta
  // scritto anche quando il cliente è stato scollegato, e fidarsene vuol dire
  // scrivere una prova che passa da sola.
  ok('la scorciatoia apre la prenotazione col cliente già messo',
    await page.evaluate(() => document.getElementById('f-pren-cliente').value) ===
    await page.evaluate(() => DB.visite[0].ClienteID));
  ok('e il nome si vede', (await page.textContent('#f-pren-cliente-nome')).includes('Mario Rossi'));
  ok('aprendo la prenotazione da zero non resta il cliente di prima',
    await page.evaluate(() => {
      apriPrenotazione();
      return document.getElementById('f-pren-cliente').value === '' &&
        document.getElementById('f-pren-cliente-nome').textContent === '';
    }));
  ok('la visita resta aperta sotto la prenotazione',
    await page.evaluate(() => document.getElementById('overlay-visita').classList.contains('open')));
  // Inviando la prenotazione si torna alla visita così com'era, modifiche comprese.
  const dopoPrenota = await page.evaluate(async () => {
    const quante = DB.prenotazioni.length;
    // la consegna qui non interessa: resta ferma, o proverebbe la rete vera
    const svuotaVera = window.svuotaCoda;
    window.svuotaCoda = () => {};
    scegliClientePrenotazione(DB.visite[0].ClienteID, 'Mario Rossi');
    document.getElementById('f-pren-note').value = 'Rifilare la siepe';
    document.getElementById('f-pren-sopralluogo').checked = true;
    await salvaPrenotazione();
    window.svuotaCoda = svuotaVera;
    const ultima = DB.prenotazioni[DB.prenotazioni.length - 1];
    const inCoda = DB.coda.find(v => v.docID === ultima.PrenotazioneID);
    apriPrenotazione();
    const ripulita = !document.getElementById('f-pren-sopralluogo').checked;
    closeDrawer('overlay-prenotazione');
    const r = {
      sopralluogo: ultima.Sopralluogo === 'Sì' && inCoda.doc.sopralluogo === true &&
        leggiAppuntamento(JSON.stringify(inCoda.doc)).sopralluogo === true,
      ripulita,
      salvata: DB.prenotazioni.length === quante + 1,
      prenotazioneChiusa: !document.getElementById('overlay-prenotazione').classList.contains('open'),
      visitaAperta: document.getElementById('overlay-visita').classList.contains('open'),
      nota: document.getElementById('f-visita-note').value,
    };
    // la prova non deve lasciare una prenotazione in giro per quelle che seguono
    const via = DB.prenotazioni.pop();
    DB.coda = DB.coda.filter(v => v.docID !== via.PrenotazioneID);
    await salvaDB({ conta: false });
    return r;
  });
  ok('inviata la prenotazione, la visita è ancora lì',
    dopoPrenota.salvata && dopoPrenota.prenotazioneChiusa && dopoPrenota.visitaAperta, JSON.stringify(dopoPrenota));
  ok('una prenotazione segnata sopralluogo parte come sopralluogo', dopoPrenota.sopralluogo);
  ok('e la prenotazione dopo riparte senza la spunta', dopoPrenota.ripulita);
  ok('con le modifiche non ancora salvate', dopoPrenota.nota === 'Correzione non ancora salvata', dopoPrenota.nota);
  // Col tasto indietro, con due pannelli aperti, si chiude quello sopra.
  await page.evaluate(() => apriPrenotazione());
  ok('il tasto indietro chiude la prenotazione e lascia la visita',
    await page.evaluate(() => { tornaIndietro();
      return !document.getElementById('overlay-prenotazione').classList.contains('open') &&
        document.getElementById('overlay-visita').classList.contains('open'); }));
  await page.evaluate(() => { document.getElementById('f-visita-note').value = ''; closeDrawer('overlay-visita'); });
  await page.waitForTimeout(150);

  // ── IL CONFERIMENTO DEL VERDE ──
  // Il peso del certificato si divide sui lavori il cui verde era nel cassone, in
  // proporzione alle stime e alla decina; quello che avanza va su «Altro».
  const ripartizione = await page.evaluate(() => {
    const a = ripartisciConferimento(1234, [{ chiave: 'a', stima: 300 }, { chiave: 'b', stima: 500 }], 200);
    const b = ripartisciConferimento(1234, [{ chiave: 'a', stima: 333 }, { chiave: 'b', stima: 333 }, { chiave: 'c', stima: 334 }], 0);
    const c = ripartisciConferimento(500, [{ chiave: 'a', fisso: 700 }], 0);
    const d = ripartisciConferimento(500, [{ chiave: 'a', stima: 0 }], 0);
    return { a: a.righe.map(r => r.kg).join(',') + '|' + a.altro, b: b.righe.map(r => r.kg).join(',') + '|' + b.altro,
      decine: b.righe.every(r => r.kg % 10 === 0), c: c.errore, d: d.errore, fattore: Math.round(a.fattore * 1000) };
  });
  ok('il certificato si divide in proporzione alle stime, alla decina, e il resto va su Altro',
    ripartizione.a === '370,620|244' && ripartizione.fattore === 1234, JSON.stringify(ripartizione));
  ok('e quando l\'arrotondamento supererebbe il certificato, Altro non va sotto zero',
    ripartizione.b === '410,410,410|4' && ripartizione.decine, JSON.stringify(ripartizione));
  ok('pesi scritti a mano oltre il certificato, o nessuna stima, fermano il conferimento',
    !!ripartizione.c && !!ripartizione.d, JSON.stringify(ripartizione));

  const conferimento = await page.evaluate(async () => {
    const cli = DB.clienti[0];
    const visita = (id, data, extra) => ({ VisitaID: id, Data: data, ClienteID: cli.ClienteID, Fasce: [], Ore_Visita: 1,
      Note_visita: '', Conto: [], ...extra });
    // Uno scarico come operazione, già partito; uno scritto in «+ Altro», mai
    // mandato; uno già pesato col suo certificato; e uno di tre mesi fa.
    const v1 = visita('verde-v1', isoGiorno(-1), { Consegnato: new Date().toISOString(), Revisione: 1,
      Conto: [{ Chiave: 'verde-op1', VoceID: 'smaltimento-verde', Voce: 'Smaltimento verde', Unita: 'kg', Quantita: 300 }] });
    const v2 = visita('verde-v2', isoGiorno(0), {
      Conto: [{ RigaID: 'verde-r2', VoceID: 'smaltimento-verde', Voce: 'Smaltimento verde', Unita: 'kg', Quantita: '500' }] });
    const v3 = visita('verde-v3', isoGiorno(0), {});
    const v4 = visita('verde-v4', isoGiorno(-90), {});
    const v5 = visita('verde-v5', isoGiorno(-20), {});
    const op = (id, vid, kg, extra) => ({ OperazioneID: id, VisitaID: vid, TipoID: 'scarico-verde', Tipo_operazione: 'Scarico verde',
      Quantita: String(kg), Unita: 'kg', Descrizione: '', ...extra });
    DB.visite.push(v1, v2, v3, v4, v5);
    DB.operazioni.push(op('verde-op1', 'verde-v1', 300), op('verde-op3', 'verde-v3', 800, { Pesato: 'Sì' }), op('verde-op4', 'verde-v4', 200),
      op('verde-op5', 'verde-v5', 150));
    DB.conferimenti = [];
    invioInCorso = true;   // la coda resta ferma: si guarda cosa c'è dentro
    const r = {};
    aggiornaSchedaConferimento();
    r.scheda = document.getElementById('conferimento-sub').textContent;
    apriConferimento();
    r.elenco = CONFERIMENTO.elenco.map(x => x.chiave).join(',');
    r.spuntati = CONFERIMENTO.spuntati.size;
    // Quello di prima dell'ultimo scarico non si vede, finché non lo si chiede.
    const righe = () => document.querySelectorAll('#conf-righe .conf-riga').length;
    r.visibili = righe();
    r.bottoneVecchi = (document.querySelector('#conf-righe button') || {}).textContent || '';
    mostraVerdeVecchio();
    r.conVecchi = righe();
    mostraVerdeVecchio();
    // I campi stanno uno sotto l'altro: il peso non sta più accanto alla data.
    const data = document.getElementById('f-conf-data').getBoundingClientRect();
    const peso = document.getElementById('f-conf-kg').getBoundingClientRect();
    r.sotto = peso.top >= data.bottom;
    document.getElementById('f-conf-kg').value = '1234';
    document.getElementById('f-conf-altro').value = '200';
    document.getElementById('f-conf-certificato').value = 'FIR 0042';
    ricalcolaConferimento();
    r.proposte = [...document.querySelectorAll('#conf-righe .conf-kg')].map(x => x.placeholder).join(',');
    r.altro = document.getElementById('conf-altro-kg').textContent;
    r.esito = document.getElementById('conf-esito').textContent;
    // Un peso scritto a mano resta quello; gli altri si dividono il resto.
    pesoConferimento('riga:verde-r2', '600');
    r.conFisso = document.querySelector('#conf-righe .conf-kg').placeholder + '|' + document.getElementById('conf-altro-kg').textContent;
    await confermaConferimento();
    const o1 = DB.operazioni.find(o => o.OperazioneID === 'verde-op1');
    const riga2 = DB.visite.find(v => v.VisitaID === 'verde-v2').Conto[0];
    const conf = DB.conferimenti[0];
    r.op1 = [o1.Quantita, o1.Pesato, o1.Stima, o1.Conferimento === conf.id].join('|');
    r.contoV1 = DB.visite.find(v => v.VisitaID === 'verde-v1').Conto[0].Quantita;
    r.riga2 = [riga2.Quantita, riga2.Pesato, riga2.Stima].join('|');
    r.conf = [conf.kg, conf.altro.kg, conf.certificato, conf.lavori.map(l => l.stima + '>' + l.kg).join(',')].join('|');
    const inCoda = DB.coda.filter(v => /^verde-|^conf-/.test(v.docID));
    r.coda = inCoda.map(v => v.tipo + ':' + (v.tipo === 'rapportino' ? v.docID : '')).sort().join(',');
    const rapp = inCoda.find(v => v.docID === 'verde-v1');
    r.rapportino = rapp ? JSON.stringify(rapp.doc.righe.find(x => x.voceID === 'smaltimento-verde')) : '';
    r.rigaAMano = JSON.stringify(costruisciRapportino({ visita: DB.visite.find(v => v.VisitaID === 'verde-v2'), cliente: cli,
      operazioni: [], tipi: DB.tipiOperazione, voci: DB.voci }).righe[0]);
    r.nome = comeSiChiama({ tipo: 'conferimento' });
    r.segno = spuntaPesato(o1, '');
    // Sbagliato? Si annulla: le stime tornano, i rapportini ripartono.
    const conferma = window.confirm;
    window.confirm = () => true;
    await annullaConferimento(conf.id);
    window.confirm = conferma;
    const o1b = DB.operazioni.find(o => o.OperazioneID === 'verde-op1');
    r.annullato = [o1b.Quantita, o1b.Pesato === undefined, DB.visite.find(v => v.VisitaID === 'verde-v1').Conto[0].Quantita,
      !!DB.conferimenti[0].annullato, DB.conferimenti[0].revisione].join('|');
    r.docAnnullato = !!(DB.coda.find(v => v.docID === conf.id) || {}).doc?.annullato;
    r.dopoAnnullo = verdeDaPesare().filter(x => /verde-/.test(x.chiave)).length;
    closeDrawer('overlay-conferimento');
    DB.visite = DB.visite.filter(v => !/^verde-/.test(v.VisitaID));
    DB.operazioni = DB.operazioni.filter(o => !/^verde-/.test(o.OperazioneID));
    DB.coda = DB.coda.filter(v => !/^verde-|^conf-/.test(v.docID));
    DB.conferimenti = [];
    invioInCorso = false;
    await salvaDB({ conta: false });
    renderAll();
    return r;
  });
  ok('in home la scheda dice quanto verde stimato aspetta di essere pesato',
    conferimento.scheda.startsWith('2 lavori') && conferimento.scheda.includes('800'), conferimento.scheda);
  ok('nel cassone ci sono gli scarichi stimati, come operazione o come riga a mano, non quelli già pesati né i vecchi',
    conferimento.elenco === 'op:verde-op5,op:verde-op1,riga:verde-r2' && conferimento.spuntati === 2, JSON.stringify(conferimento));
  ok('quelli di prima dell\'ultimo scarico non si vedono, e un bottone li mostra',
    conferimento.visibili === 2 && conferimento.bottoneVecchi.includes('Mostra 1 lavoro') && conferimento.conVecchi === 3,
    JSON.stringify(conferimento));
  ok('giorno e peso del certificato stanno uno sotto l\'altro', conferimento.sotto, JSON.stringify(conferimento));
  ok('il pannello propone i pesi in proporzione, e dice di quanto si sbagliavano le stime',
    conferimento.proposte === '370,620' && conferimento.altro.includes('244') && conferimento.esito.includes('23% più'),
    JSON.stringify(conferimento));
  ok('un peso scritto a mano resta quello, e gli altri si dividono il resto',
    conferimento.conFisso === '380|→ 254 kg', conferimento.conFisso);
  ok('confermando, la stima diventa il peso e lo scarico è segnato pesato, con la stima accanto',
    conferimento.op1.startsWith('380|Sì|300|true') && conferimento.contoV1 === 380 && conferimento.riga2 === '600|Sì|500',
    JSON.stringify(conferimento));
  ok('il conferimento si ricorda certificato, altro e ogni lavoro', conferimento.conf === '1234|254|FIR 0042|300>380,500>600',
    conferimento.conf);
  ok('riparte il rapportino già consegnato, non quello mai mandato, e parte il conferimento',
    conferimento.coda === 'conferimento:,rapportino:verde-v1', conferimento.coda);
  ok('nel rapportino il verde dice che è pesato, da quale conferimento e quanto si era stimato',
    /"pesato":true/.test(conferimento.rapportino) && /"stima":300/.test(conferimento.rapportino) &&
    /"conferimento":"conf-/.test(conferimento.rapportino), conferimento.rapportino);
  ok('una riga scritta a mano viaggia con la sua chiave, e il verde stimato lo dice',
    conferimento.rigaAMano.includes('"chiave":"riga-verde-r2"') && conferimento.rigaAMano.includes('"pesato":true'),
    conferimento.rigaAMano);
  ok('la coda lo chiama col suo nome, e sulla visita lo scarico dice quando è stato pesato',
    conferimento.nome === 'conferimento del verde' && conferimento.segno.includes('pesato il'), conferimento.segno);
  ok('annullato, le stime tornano al loro posto e il conferimento riparte annullato',
    conferimento.annullato === '300|true|300|true|2' && conferimento.docAnnullato && conferimento.dopoAnnullo === 3,
    JSON.stringify(conferimento));

  // Le modifiche ai clienti in attesa dell'ufficio sopravvivono alla riapertura e
  // al backup: normalizzaDB() le lasciava cadere.
  ok('le modifiche ai clienti in attesa restano dopo la riapertura e nel backup',
    await page.evaluate(() => {
      const m = [{ id: 'cli-prova', ClienteID: 'x', cliente: { id: 'x', nome: 'Prova' } }];
      const riletto = leggiDati({ ...DB, modificheClienti: m }, VERSIONE_DATI);
      return riletto.modificheClienti.length === 1 && riletto.modificheClienti[0].id === 'cli-prova';
    }));

  // ── la copia di sicurezza automatica ──
  // Una volta al giorno, quando c'è rete e qualcosa è cambiato, tutto il database
  // va nella cartella dell'ufficio: lo stesso file del backup a mano.
  const copiaAuto = await page.evaluate(async () => {
    const codaPrima = DB.coda.slice(), metaPrima = { ...META }, urlPrima = DB.impostazioni.UrlRapportini, fetchPrima = window.fetch;
    const r = {};
    DB.coda = [];
    DB.impostazioni.UrlRapportini = 'https://consegna.esempio.invalid/exec';
    META.ultimaCopiaAutomatica = null;
    META.modificheDalBackup = 3;
    let mandato = null;
    window.fetch = async (url, opz) => { mandato = JSON.parse(opz.body); return new Response('{"status":"ok"}'); };
    invioInCorso = true;   // si guarda la coda prima che parta
    r.preparata = preparaCopiaDelGiorno();
    r.unaSola = !preparaCopiaDelGiorno() && DB.coda.filter(v => v.tipo === 'backup').length === 1;
    r.leggera = DB.coda.find(v => v.tipo === 'backup').doc === null;
    r.nome = comeSiChiama(DB.coda[0]);
    invioInCorso = false;
    await svuotaCoda();
    r.tipo = mandato && mandato.tipo;
    r.clienti = mandato ? mandato.db.clienti.length === DB.clienti.length && mandato.db.visite.length === DB.visite.length : false;
    r.senzaSeStessa = mandato ? !mandato.db.coda.some(v => v.tipo === 'backup') : false;
    r.siImporta = mandato ? !!leggiDati(mandato.db, mandato.versione) : false;
    r.svuotata = !DB.coda.some(v => v.tipo === 'backup');
    r.segnata = giorniDa(META.ultimaCopiaAutomatica) === 0 && META.modificheDalBackup === 0;
    // Lo stesso giorno non riparte; il giorno dopo, senza modifiche, nemmeno.
    r.oggiNo = !preparaCopiaDelGiorno();
    renderDati();
    r.testo = (document.getElementById('stato-copia-auto') || {}).textContent || '';
    META.ultimaCopiaAutomatica = new Date(Date.now() - 86400000).toISOString();
    r.ieriSenzaModificheNo = !preparaCopiaDelGiorno();
    META.modificheDalBackup = 1;
    r.ieriConModificheSi = preparaCopiaDelGiorno();
    window.fetch = fetchPrima;
    DB.coda = codaPrima;
    DB.impostazioni.UrlRapportini = urlPrima;
    META = metaPrima;
    await salvaDB({ conta: false });
    return r;
  });
  ok('la copia del giorno entra in coda una volta sola, leggera, col suo nome',
    copiaAuto.preparata && copiaAuto.unaSola && copiaAuto.leggera && copiaAuto.nome === 'copia di sicurezza', JSON.stringify(copiaAuto));
  ok('parte con tutti i dati, senza se stessa, e si ripristina con «Importa backup»',
    copiaAuto.tipo === 'backup' && copiaAuto.clienti && copiaAuto.senzaSeStessa && copiaAuto.siImporta, JSON.stringify(copiaAuto));
  ok('consegnata, conta come backup fatto, e la pagina Dati lo dice',
    copiaAuto.svuotata && copiaAuto.segnata && copiaAuto.testo.includes('oggi'), JSON.stringify(copiaAuto));
  ok('non riparte lo stesso giorno né il giorno dopo senza modifiche, sì con le modifiche',
    copiaAuto.oggiNo && copiaAuto.ieriSenzaModificheNo && copiaAuto.ieriConModificheSi, JSON.stringify(copiaAuto));

  // ── i settori vanno in ufficio da soli ──
  // Si esportavano a mano, e in ufficio le operazioni restavano quelle di mesi
  // prima. Adesso partono dalla coda quando cambiano, e solo allora.
  const settoriAuto = await page.evaluate(async () => {
    const codaPrima = DB.coda.slice(), metaPrima = { ...META }, urlPrima = DB.impostazioni.UrlRapportini, fetchPrima = window.fetch;
    const r = {};
    DB.coda = [];
    META.ultimaCopiaAutomatica = new Date().toISOString();
    META.settoriMandati = null;
    DB.impostazioni.UrlRapportini = '';
    r.senzaIndirizzoNo = !preparaSettoriPerUfficio();
    DB.impostazioni.UrlRapportini = 'https://consegna.esempio.invalid/exec';
    const mandati = [];
    window.fetch = async (url, opz) => { mandati.push(JSON.parse(opz.body)); return new Response('{"status":"ok"}'); };
    await svuotaCoda();
    const m = mandati.find(d => d.tipo === 'settori');
    r.partito = !!m && m.versione === 1 && m.id === 'settori-' + dispositivo() && m.settori.length === settoriPerRilievo().length;
    r.operazioni = !!m && Array.isArray(m.operazioni) && m.operazioni.length === operazioniPerRilievo().length;
    r.leggeUfficio = !!m && m.settori.every(st => st.id && st.nome && Array.isArray(st.lavorazioni));
    r.svuotata = !DB.coda.some(v => v.tipo === 'settori');
    r.ricordato = !!META.settoriMandati;
    // Uguali, non ripartono.
    mandati.length = 0;
    await svuotaCoda();
    r.ugualiNo = !mandati.some(d => d.tipo === 'settori');
    // Cambiati, sì: un tipo nuovo in un settore.
    const st = DB.settori.find(x => !isSi(x.Libero) && x.Tipi), tipiPrima = st.Tipi;
    const altro = DB.tipiOperazione.find(t => !st.Tipi.split(',').includes(t.TipoID));
    st.Tipi = st.Tipi + ',' + altro.TipoID;
    r.nome = (preparaSettoriPerUfficio(), comeSiChiama(DB.coda.find(v => v.tipo === 'settori')));
    r.unaSola = !preparaSettoriPerUfficio() && DB.coda.filter(v => v.tipo === 'settori').length === 1;
    await svuotaCoda();
    const m2 = mandati.find(d => d.tipo === 'settori');
    r.cambiatiSi = !!m2 && m2.settori.find(x => x.id === st.SettoreID).lavorazioni.some(l => l.tipoID === altro.TipoID);
    st.Tipi = tipiPrima;
    window.fetch = fetchPrima;
    DB.coda = codaPrima;
    DB.impostazioni.UrlRapportini = urlPrima;
    META = metaPrima;
    await salvaDB({ conta: false });
    return r;
  });
  ok('senza indirizzo dello script i settori non entrano in coda', settoriAuto.senzaIndirizzoNo, JSON.stringify(settoriAuto));
  ok('con l\'indirizzo partono da soli, coi settori e le operazioni, nel formato che l\'ufficio legge',
    settoriAuto.partito && settoriAuto.operazioni && settoriAuto.leggeUfficio && settoriAuto.svuotata && settoriAuto.ricordato, JSON.stringify(settoriAuto));
  ok('uguali non ripartono; cambiati sì, una volta, col loro nome nella coda',
    settoriAuto.ugualiNo && settoriAuto.cambiatiSi && settoriAuto.unaSola && settoriAuto.nome === 'settori per l\'ufficio', JSON.stringify(settoriAuto));

  // ── pagato sul posto ──
  // Un cliente che paga subito, in contanti: il telefono scarica una copia del
  // listino con la chiave, dice quanto fa, e il rapportino porta quanto si è preso.
  await ctx.route(CONSEGNA + '?documento=listino*', r => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ tipo: 'listino', versione: 1, aggiornato: '2026-11-02T08:00:00.000Z',
      voci: [{ voceID: 'manodopera', voce: 'Manodopera', unita: 'h', prezzo: 30 },
        { voceID: 'trasferimento', voce: 'Trasferimento', unita: '', prezzo: '15' }],
      prodotti: [], ricette: { x: 1 } }) }));
  const sulPosto = await page.evaluate(async u => {
    const r = {};
    const impPrima = { ...DB.impostazioni };
    const visitePrima = DB.visite.length;
    DB.impostazioni.UrlRapportini = u;
    DB.impostazioni.ChiaveLettura = '';
    DB.listino = null;
    r.senzaChiave = await scaricaListino() === false && DB.listino === null;
    DB.impostazioni.ChiaveLettura = 'segreta';
    r.scaricato = await scaricaListino() && DB.listino.voci.length === 2 && DB.listino.voci[1].prezzo === 15 &&
      !('ricette' in DB.listino);
    r.resta = leggiDati({ ...DB }, VERSIONE_DATI).listino?.voci.length === 2;
    openNuovaVisita();
    const c = DB.clienti[0];
    selectVisitaCliente(c.ClienteID, c.Cliente);
    pendingFasce = [{ Data: document.getElementById('f-visita-data').value, Inizio: '08:00', Fine: '10:00', Persone: 2, proposta: false }];
    renderFasce();
    aggiornaConto();
    r.bottone = !!document.getElementById('btn-sul-posto');
    document.getElementById('btn-sul-posto').click();
    r.cifra = document.getElementById('sul-posto-cifra')?.textContent || '';
    // Il totale non si scrive da solo nella casella: è una proposta.
    r.vuoto = document.getElementById('f-incassato').value === '';
    document.getElementById('f-conto-libera').value = 'Noleggio rullo';
    aggiungiRigaLibera();
    r.mancano = (document.getElementById('sul-posto-totale')?.textContent || '').includes('Noleggio rullo');
    await saveVisita();
    r.fermato = DB.visite.length === visitePrima;
    document.getElementById('btn-usa-totale').click();
    r.preso = document.getElementById('f-incassato').value === '135';
    const campo = document.getElementById('f-incassato');
    campo.value = '130,5';
    campo.dispatchEvent(new Event('input'));
    await saveVisita();
    const v = DB.visite.find(x => x.Incasso);
    r.salvato = !!v && v.Incasso.Importo === 130.5 && v.Incasso.Data === dataISO(new Date());
    const doc = v ? costruisciRapportino({ visita: v, cliente: c, operazioni: [], tipi: DB.tipiOperazione, voci: DB.voci }) : {};
    r.nelRapportino = doc.incasso && doc.incasso.importo === 130.5 && doc.incasso.data === dataISO(new Date());
    renderVisite();
    r.nelloStorico = (document.getElementById('visite-list')?.textContent || '').includes('pagato sul posto');
    openModificaVisita(v.VisitaID);
    r.riaperto = document.getElementById('f-incassato')?.value === '130,5';
    pagatoSulPosto(false);
    await saveVisita();
    const dopo = DB.visite.find(x => x.VisitaID === v.VisitaID);
    r.tolto = !!dopo && !dopo.Incasso &&
      !('incasso' in costruisciRapportino({ visita: dopo, cliente: c, operazioni: [], tipi: DB.tipiOperazione, voci: DB.voci }));
    DB.visite = DB.visite.filter(x => x.VisitaID !== v.VisitaID);
    DB.operazioni = DB.operazioni.filter(o => o.VisitaID !== v.VisitaID);
    DB.impostazioni = impPrima;
    await salvaDB({ conta: false });
    renderAll();
    return r;
  }, CONSEGNA);
  await ctx.unroute(CONSEGNA + '?documento=listino*');
  ok('senza chiave il listino non si chiede; con la chiave arriva, senza le ricette, e resta',
    sulPosto.senzaChiave && sulPosto.scaricato && sulPosto.resta, JSON.stringify(sulPosto));
  ok('«Pagato sul posto» dice il totale a listino: 2 ore in due a 30 € più il trasferimento',
    sulPosto.bottone && sulPosto.cifra.replace(/\s/g, ' ').includes('135,00'), JSON.stringify(sulPosto));
  ok('e quali voci sono fuori perché senza prezzo', sulPosto.mancano, JSON.stringify(sulPosto));
  ok('il totale non si scrive da solo, e senza una cifra la visita non si salva',
    sulPosto.vuoto && sulPosto.fermato, JSON.stringify(sulPosto));
  ok('si prende con un tocco, si corregge con la virgola, e il rapportino porta l\'incasso',
    sulPosto.preso && sulPosto.salvato && sulPosto.nelRapportino, JSON.stringify(sulPosto));
  ok('lo storico lo dice, riaprendo lo si ritrova, e togliendolo sparisce dal rapportino',
    sulPosto.nelloStorico && sulPosto.riaperto && sulPosto.tolto, JSON.stringify(sulPosto));

  // ── i pezzi dell'irrigazione ──
  // Si scelgono dal catalogo dell'ufficio: categoria, pezzo, quanti. Il pezzo viaggia
  // col suo codice, e il totale sul posto lo conta al prezzo già ricaricato.
  await ctx.route(CONSEGNA + '?documento=listino*', r => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ tipo: 'listino', versione: 1, voci: [{ voceID: 'manodopera', voce: 'Manodopera', unita: 'h', prezzo: 30 },
      { voceID: 'trasferimento', voce: 'Trasferimento', unita: '', prezzo: 15 }], prodotti: [] }) }));
  const pezziPrima = await page.evaluate(async u => {
    const r = {};
    window.__impPrima = { ...DB.impostazioni };
    DB.impostazioni.UrlRapportini = u;
    DB.impostazioni.ChiaveLettura = '';
    DB.pezzi = null;
    r.senzaChiave = await scaricaPezzi() === false && DB.pezzi === null;
    openNuovaVisita();
    selectVisitaCliente(DB.clienti[0].ClienteID, DB.clienti[0].Cliente);
    apriSettore('irrigazione');
    const testo = () => document.getElementById('scelta-pezzi').textContent;
    r.diceChiave = /chiave di lettura/.test(testo());
    DB.impostazioni.ChiaveLettura = 'segreta';
    await scaricaPezzi();
    r.diceScript = /ridistribuito/.test(testo());
    r.altroveNo = (apriSettore('prato'), !document.getElementById('scelta-pezzi'));
    return r;
  }, CONSEGNA);
  rispostaPezzi = JSON.stringify({ tipo: 'pezzi-irrigazione', versione: 1, aggiornato: '2026-12-23T08:00:00Z', pezzi: [
    { codice: 'GN-1', nome: 'Giunto 25', unita: 'n', categoria: 'Raccorderia', prezzo: 1.95 },
    { codice: 'PE25', nome: 'Tubo PE 25', unita: 'm', categoria: 'Tubi', prezzo: 1.17 },
    { codice: '', nome: 'Elettrovalvola 1"', unita: 'n', categoria: 'Pozzetto', prezzo: 36.4 },
    { codice: 'NV', nome: 'Nastro dell\'idraulico', unita: 'n', categoria: 'Misti', prezzo: '' },
    { codice: 'Q-1', nome: 'Pezzo senza posto', unita: 'n', categoria: '', prezzo: 2 },
    ...Array.from({ length: 45 }, (_, i) => ({ codice: 'U-' + i, nome: 'MP ' + i, unita: 'n', categoria: 'Irrigatori', sotto: 'Ugelli', prezzo: 5 })),
    { codice: '', nome: 'Rotore SRM', unita: 'n', categoria: 'Irrigatori', prezzo: 9 },
    { codice: 'U-3', nome: 'MP gemello', unita: 'n', categoria: 'Irrigatori', sotto: 'Ugelli', prezzo: 5 }] });
  const pezziTel = await page.evaluate(async () => {
    const r = {};
    r.scaricati = await scaricaPezzi() && DB.pezzi.pezzi.length === 52 && leggiDati({ ...DB }, VERSIONE_DATI).pezzi.pezzi.length === 52;
    pendingFasce = [{ Data: document.getElementById('f-visita-data').value, Inizio: '08:00', Fine: '09:00', Persone: 1, proposta: false }];
    renderFasce(); aggiornaConto();
    apriSettore('irrigazione');
    const bottoni = () => [...document.querySelectorAll('.categorie-pezzi:not(.sotto) button')];
    r.categorie = bottoni().map(b => b.textContent.trim()).join();
    const apri = c => bottoni().find(b => b.textContent.trim() === c).click();
    const scelte = () => [...document.querySelectorAll('#elenco-pezzi .pezzo-scelta')];
    const campo = nome => [...document.querySelectorAll('#lavori-fatti .riga-pezzo')].find(x => x.textContent.includes(nome))?.querySelector('input');
    const scrivi = (nome, v) => { campo(nome).value = v; campo(nome).dispatchEvent(new Event('input')); };
    r.chiuse = scelte().length === 0;
    apri('Irrigatori');
    // In Irrigatori gli ugelli stanno sotto il loro bottone, tutti; cercandone uno per
    // nome si trova anche da fuori. Il codice non si legge e non si cerca.
    const sotto = () => [...document.querySelectorAll('.categorie-pezzi.sotto button')];
    r.sotto = scelte().length === 1 && scelte()[0].textContent.includes('Rotore SRM') && sotto().map(b => b.textContent.trim()).join() === 'Ugelli';
    const cerca = document.getElementById('f-cerca-pezzi');
    const cercato = v => { cerca.value = v; cerca.dispatchEvent(new Event('input')); return scelte().length; };
    r.cerca = cercato('mp 44') === 1 && document.getElementById('f-cerca-pezzi') === cerca && cercato('u-44') === 0;
    sotto()[0].click();
    r.molti = scelte().length === 46 && !/Rotore/.test(document.getElementById('elenco-pezzi').textContent);
    // Due ugelli con lo stesso codice sono due righe.
    [...scelte()].find(x => x.textContent.includes('MP 3') && !/MP 3\d/.test(x.textContent)).click();
    scelte().find(x => x.textContent.includes('MP gemello')).click();
    r.gemelli = pendingOperazioni.filter(o => o.Codice === 'U-3').map(o => o.Tipo_operazione).join() === 'MP 3,MP gemello';
    pendingOperazioni = pendingOperazioni.filter(o => o.Codice !== 'U-3');
    renderOperazioni();
    r.senzaCodice = !/U-\d/.test(document.getElementById('scelta-pezzi').textContent);
    apri('Raccorderia');
    r.sottoSparisce = sotto().length === 0;
    scelte()[0].click();
    r.senzaCodice = r.senzaCodice && !document.querySelector('.riga-pezzo').textContent.includes('GN-1');
    r.fuoco = document.activeElement === campo('Giunto 25');
    scrivi('Giunto 25', '4');
    // Toccato di nuovo non si raddoppia.
    scelte()[0].click();
    r.unoSolo = pendingOperazioni.filter(o => o.Codice === 'GN-1').length === 1 && campo('Giunto 25').value === '4';
    apri('Tubi'); scelte()[0].click(); scrivi('Tubo PE 25', '12,4');
    apri('Pozzetto'); scelte()[0].click();
    const quante = DB.visite.length;
    await saveVisita();
    r.fermato = DB.visite.length === quante;
    scrivi('Elettrovalvola', '2');
    // Dalla ricerca in cima, anche con un apostrofo nel nome: si passa al settore.
    cercaOperazioni('nastro');
    document.getElementById('f-op-cerca').value = 'nastro';
    document.querySelector('#operazioni-check .pezzo-scelta').click();
    r.dallaRicerca = settoreAperto === 'irrigazione' && document.getElementById('f-op-cerca').value === '' &&
      document.activeElement === campo('Nastro');
    scrivi('Nastro', '1');
    await scaricaListino();
    pagatoSulPosto(true);
    // 30 + 15 + 4×1,95 + 12,4×1,17 + 2×36,40 = 140,11; il nastro non ha prezzo, e si dice.
    r.cifra = contoSulPosto(rapportinoInCorso(), DB.listino, DB.pezzi.pezzi);
    r.aSchermo = document.getElementById('sul-posto-totale').textContent.replace(/\s+/g, ' ');
    pagatoSulPosto(false);
    await saveVisita();
    const v = DB.visite[DB.visite.length - 1];
    const ops = DB.operazioni.filter(o => o.VisitaID === v.VisitaID);
    const doc = leggiRapportino(JSON.stringify(costruisciRapportino({ visita: v, cliente: DB.clienti[0], operazioni: ops, tipi: DB.tipiOperazione, voci: DB.voci })));
    r.righe = doc.righe.filter(x => x.pezzo).map(x => [x.codice, x.voce, x.quantita, x.unita, x.prezzo].join('|')).join(';');
    r.operazioni = doc.operazioni.filter(o => o.pezzo).length;
    r.storico = etichetteOperazioni(ops);
    openModificaVisita(v.VisitaID);
    r.riaperta = settoreAperto === '' && campo('Tubo PE 25')?.value === '12,4';
    closeDrawer('overlay-visita');
    DB.visite = DB.visite.filter(x => x !== v);
    DB.operazioni = DB.operazioni.filter(o => o.VisitaID !== v.VisitaID);
    window.__doc = doc;
    return r;
  });
  rispostaPezzi = '<html>errore</html>';
  const pezziDopo = await page.evaluate(async () => {
    const r = { resta: await scaricaPezzi() === false && DB.pezzi.pezzi.length === 52 };
    DB.pezzi = null; DB.listino = null;
    DB.impostazioni = window.__impPrima;
    await salvaDB({ conta: false });
    renderAll();
    return r;
  });
  const rapportinoColPezzo = await page.evaluate(() => window.__doc);
  await ctx.unroute(CONSEGNA + '?documento=listino*');
  ok('senza pezzi il settore Irrigazione dice perché: la chiave, o lo script da ridistribuire',
    pezziPrima.senzaChiave && pezziPrima.diceChiave && pezziPrima.diceScript && pezziPrima.altroveNo, JSON.stringify(pezziPrima));
  ok('i pezzi si scaricano con la chiave e restano; uno scaricamento fallito non li cancella',
    pezziTel.scaricati && pezziDopo.resta, JSON.stringify(pezziTel));
  ok('si scelgono per categoria, nell\'ordine dell\'ufficio, Misti compreso, e in fondo i senza categoria',
    pezziTel.categorie === 'Irrigatori,Tubi,Raccorderia,Pozzetto,Misti,Senza categoria' && pezziTel.chiuse, pezziTel.categorie);
  ok('in Irrigatori c\'è la sottocategoria Ugelli, con tutti gli ugelli, e solo lì', pezziTel.sotto && pezziTel.molti && pezziTel.sottoSparisce, JSON.stringify(pezziTel));
  ok('due ugelli con lo stesso codice si scelgono tutti e due', pezziTel.gemelli, JSON.stringify(pezziTel));
  ok('i pezzi si cercano per nome, senza perdere la casella, e il codice sul telefono non si legge', pezziTel.cerca && pezziTel.senzaCodice, JSON.stringify(pezziTel));
  ok('toccato un pezzo si scrive subito quanti, e toccato due volte non si raddoppia',
    pezziTel.fuoco && pezziTel.unoSolo, JSON.stringify(pezziTel));
  ok('un pezzo senza quantità ferma il salvataggio: non arriverebbe nel conto', pezziTel.fermato, JSON.stringify(pezziTel));
  ok('la ricerca in cima trova anche i pezzi, e porta al settore', pezziTel.dallaRicerca, JSON.stringify(pezziTel));
  ok('pagato sul posto conta i pezzi al prezzo ricaricato, e nomina quello senza',
    pezziTel.cifra.totale === 140.11 && pezziTel.cifra.mancano.join() === 'Nastro dell\'idraulico' &&
    pezziTel.aSchermo.includes('140,11'), JSON.stringify(pezziTel));
  ok('nel rapportino il pezzo viaggia col codice e senza prezzo',
    pezziTel.righe === 'GN-1|Giunto 25|4|n|;PE25|Tubo PE 25|12.4|m|;|Elettrovalvola 1"|2|n|;NV|Nastro dell\'idraulico|1|n|' &&
    pezziTel.operazioni === 4, pezziTel.righe);
  ok('nello storico i pezzi sono un\'etichetta sola, e riaprendo si ritrovano',
    pezziTel.storico.includes('4 pezzi') && pezziTel.storico.includes('12,4 m') && pezziTel.riaperta, JSON.stringify(pezziTel));

  // ── backup ──
  const backup = await page.evaluate(() =>
    JSON.stringify({ app: 'GiardinoApp', versione: VERSIONE_DATI, esportato: new Date().toISOString(), db: DB }));
  await page.evaluate(() => { DB.clienti = []; DB.visite = []; DB.operazioni = []; return salvaDB(); });
  ok('dati azzerati per la prova', await page.evaluate(() => DB.clienti.length) === 0);
  await page.click('#nav-dati');
  await page.setInputFiles('#file-backup', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await page.waitForTimeout(400);
  ok('backup reimportato per intero',
    await page.evaluate(() => DB.clienti.length === 1 && DB.visite.length === 1 && DB.operazioni.length === 1));
  ok('contatore modifiche azzerato dal backup', await page.evaluate(() => META.modificheDalBackup) === 0);

  // ── modalità costruzione: i dati di un'altra versione non si convertono ──
  // Finché il sistema non è in servizio in azienda non si scrivono migrazioni.
  // Quello che non si sa leggere non viene convertito, ma nemmeno buttato: si
  // mette da parte e si può scaricare.
  ok('un database nuovo nasce con i suoi archivi di partenza',
    await page.evaluate(() => {
      const db = datiIniziali();
      return db.fasce.length === 3 && db.tipiOperazione.length > 0 && db.voci.length > 0
        && db.clienti.length === 0;
    }));
  // L'aggancio tipo → voce stava dentro una migrazione: un database nuovo ci
  // passava dentro per finta pur di raccoglierlo. Ora sta sul tipo.
  ok('e coi tipi già agganciati alle loro voci',
    await page.evaluate(() => {
      const db = datiIniziali();
      const conc = db.tipiOperazione.find(t => t.TipoID === 'concimazione');
      const taglio = db.tipiOperazione.find(t => t.TipoID === 'taglio-prato');
      const tratt = db.tipiOperazione.find(t => t.TipoID === 'trattamento-fitosanitario');
      return conc.VoceID === 'concime' && taglio.VoceID === '' && tratt.VoceID === 'trattamento';
    }));
  ok('i dati di questa versione si leggono',
    await page.evaluate(() => {
      const db = leggiDati({ clienti: [{ ClienteID: 'y', Cliente: 'Nuovo' }] }, VERSIONE_DATI);
      return !!db && db.clienti[0].Cliente === 'Nuovo';
    }));
  ok('quelli di un\'altra versione no, e lo dicono restituendo niente',
    await page.evaluate(() => leggiDati({ clienti: [] }, 7) === null &&
      leggiDati({ clienti: [] }, 99) === null && leggiDati({ clienti: [] }, undefined) === null));
  ok('un database vuoto resta leggibile',
    await page.evaluate(() => COLLEZIONI.every(k => Array.isArray(leggiDati(null, VERSIONE_DATI)[k]))));

  // Questa è la parte che conta: rompere la compatibilità non vuol dire
  // cancellare di nascosto. Quei dati sono l'unica copia rimasta.
  ok('i dati di un\'altra versione finiscono da parte, non nel cestino',
    await page.evaluate(() => {
      mettiDaParte({ versione: 7, db: { clienti: [{ ClienteID: 'vecchio', Cliente: 'Da recuperare' }] } });
      const vecchi = datiMessiDaParte();
      return !!vecchi && vecchi.versione === 7 && vecchi.db.clienti[0].Cliente === 'Da recuperare';
    }));
  // Un archivio vuoto di un'altra versione non è roba da salvare, e un avviso
  // che resta a video per niente insegna a ignorare gli avvisi.
  ok('un archivio vuoto non merita un avviso',
    await page.evaluate(() => contieneQualcosa({ clienti: [], visite: [], voci: [{ VoceID: 'x' }] }) === false &&
      contieneQualcosa({ clienti: [{ ClienteID: 'c' }] }) === true &&
      contieneQualcosa(null) === false));
  ok('e la pagina Dati offre di scaricarli',
    (await page.evaluate(() => { renderDatiDaParte(); return document.getElementById('dati-da-parte-wrap').innerHTML; }))
      .includes('scaricaDatiDaParte'));
  ok('in home resta un avviso che non sparisce da solo',
    await page.evaluate(() => {
      aggiornaAvvisoDatiDaParte();
      return document.getElementById('avviso-dati-vecchi').style.display === 'flex';
    }));
  ok('si cancellano solo con una conferma',
    await page.evaluate(() => {
      scartaDatiDaParte();   // il giro di prova accetta ogni conferma
      return datiMessiDaParte() === null &&
        document.getElementById('avviso-dati-vecchi').style.display === 'none';
    }));

  // Un backup di un'altra versione non si importa a metà: o è di questa
  // versione o resta nel file, da riaprire quando serve.
  ok('un backup di un\'altra versione viene rifiutato', await page.evaluate(async () => {
    const quanti = DB.clienti.length;
    const file = new File([JSON.stringify({ app: 'GiardinoApp', versione: 7,
      db: { clienti: [{ ClienteID: 'z', Cliente: 'Altra versione' }] } })], 'vecchio.json');
    await importaBackup({ files: [file], value: '' });
    return DB.clienti.length === quanti && !DB.clienti.some(c => c.ClienteID === 'z');
  }));

  // ── CSV ──
  const csv = await page.evaluate(() => {
    const { intestazioni, righe } = righeCSV('operazioni');
    return [intestazioni, ...righe].map(r => r.map(cellaCSV).join(';')).join('\n');
  });
  ok('CSV con separatore punto e virgola', csv.split('\n')[0].startsWith('Data;Cliente'));
  ok('CSV riporta il nome del concime', csv.includes('Nitrophoska'));
  ok('CSV con la virgola come decimale', /;6,00;/.test(csv), csv.split('\n')[1]);

  // ── apostrofo nel cognome: "Dall'Oglio" non è un caso di scuola ──
  await page.click('#nav-home');
  await page.click('.quick-card:has-text("Nuovo cliente")');
  await page.fill('#f-cliente-nome', "Luca Dall'Oglio");
  await page.click('#btn-salva-cliente');
  await page.waitForTimeout(300);
  await page.click('#nav-home');
  await page.click('#page-home .bottone-grande');
  await page.fill('#f-visita-cliente-search', 'Dall');
  await page.waitForTimeout(200);
  await page.click('#visita-cliente-suggestions .suggestion-item');
  await page.waitForTimeout(150);
  ok('cliente con apostrofo selezionabile',
    (await page.textContent('#f-visita-cliente-nome')).includes("Dall'Oglio"));

  // ── l'anagrafica che il telefono passa all'ufficio ──
  // Presa qui, con più di un cliente in archivio: in ufficio ne arriverà anche
  // uno che nei rapportini non compare, ed è il caso che conta.
  const anagraficaDalTelefono = await page.evaluate(() => anagraficaPerUfficio());
  ok('l\'anagrafica esce con i clienti e il loro identificativo',
    anagraficaDalTelefono.tipo === 'anagrafica' &&
    anagraficaDalTelefono.clienti.length >= 2 &&
    anagraficaDalTelefono.clienti.every(c => c.id),
    JSON.stringify(anagraficaDalTelefono.clienti.map(c => c.nome)));
  await page.evaluate(() => closeDrawer('overlay-visita'));

  // ── piantumazione: più piante diverse, ognuna col suo nome, numero e prezzo ──
  // In un lavoro se ne mettono di più tipi, e il prezzo sta sull'etichetta del
  // vaso: è l'unico prezzo che si scrive sul telefono.
  // Un cliente di passaggio: il rapportino parte, l'anagrafica non si riempie.
  const passaggio = await page.evaluate(async () => {
    const clientiPrima = DB.clienti.length;
    const svuotaVera = window.svuotaCoda;
    window.svuotaCoda = () => {};
    openNuovaVisita();
    filterVisitaClienti('Bianchi di passaggio');
    const proposta = document.getElementById('visita-cliente-suggestions').textContent.includes('solo per questa visita');
    scegliPassaggio('Bianchi di passaggio');
    document.getElementById('f-pass-via').value = 'Via Nuova 2';
    document.getElementById('f-pass-paese').value = 'Mezzolombardo';
    pendingFasce.forEach((f, i) => confermaFascia(i));
    await saveVisita({ invia: true });
    window.svuotaCoda = svuotaVera;
    const v = DB.visite.find(x => x.Passaggio && x.Passaggio.Cliente === 'Bianchi di passaggio');
    const inCoda = v && DB.coda.find(x => x.docID === v.VisitaID);
    const letto = inCoda && leggiRapportino(JSON.stringify(inCoda.doc));
    renderVisite();
    const elenco = document.getElementById('visite-list').innerHTML;
    const r = { proposta, clienti: DB.clienti.length - clientiPrima, salvata: !!v && v.ClienteID === '',
      doc: letto && letto.cliente, elenco: elenco.includes('Bianchi di passaggio') && elenco.includes('di passaggio') &&
        elenco.includes('Metti in anagrafica') };
    // riaprendola, il cliente di passaggio è ancora lì
    openModificaVisita(v.VisitaID);
    r.riaperta = document.getElementById('f-pass-paese').value === 'Mezzolombardo';
    closeDrawer('overlay-visita');
    await mettiInAnagrafica(v.VisitaID);
    const c = DB.clienti.find(x => x.Cliente === 'Bianchi di passaggio');
    r.dopo = { cliente: !!c && c.Citta === 'Mezzolombardo', legata: !!c && v.ClienteID === c.ClienteID, senzaPassaggio: !v.Passaggio };
    // pulizia: la prova non deve lasciare niente per quelle dopo
    DB.visite = DB.visite.filter(x => x !== v);
    DB.clienti = DB.clienti.filter(x => x !== c);
    DB.coda = DB.coda.filter(x => x.docID !== v.VisitaID);
    await salvaDB({ conta: false });
    return r;
  });
  ok('la ricerca del cliente propone «solo per questa visita»', passaggio.proposta);
  ok('una visita di passaggio si salva senza entrare in anagrafica', passaggio.salvata && passaggio.clienti === 0, JSON.stringify(passaggio));
  ok('e il rapportino parte col nome e l\'indirizzo, segnato di passaggio',
    passaggio.doc && passaggio.doc.nome === 'Bianchi di passaggio' && passaggio.doc.citta === 'Mezzolombardo' &&
    passaggio.doc.passaggio === true && passaggio.doc.id === '', JSON.stringify(passaggio.doc));
  ok('nell\'elenco delle visite si legge che è di passaggio, col bottone per l\'anagrafica', passaggio.elenco);
  ok('riaprendo la visita il cliente di passaggio è ancora lì', passaggio.riaperta);
  ok('«Metti in anagrafica» lo crea coi dati scritti e la visita diventa sua',
    passaggio.dopo.cliente && passaggio.dopo.legata && passaggio.dopo.senzaPassaggio, JSON.stringify(passaggio.dopo));

  // Due concimi diversi sullo stesso prato: il + accanto alla lavorazione
  // spuntata ne aggiunge un'altra, vuota, con la sua riga nel conto.
  const dueConcimi = await page.evaluate(() => {
    openNuovaVisita();
    const s = settorePerSpuntare('concimazione', '');
    apriSettore(s.SettoreID);
    const piuPrima = !!document.querySelector('.un-altro');
    spuntaOperazione('concimazione', s.SettoreID);
    // Il + c'è nel settore e sulla riga del lavoro: qui quello della riga.
    const nelSettore = !!document.querySelector('#operazioni-check .lav-scelta.on .un-altro');
    document.querySelector('#lavori-fatti .un-altro').click();
    const ops = pendingOperazioni.filter(o => o.TipoID === 'concimazione');
    const [c1, c2] = DB.concimi;
    modificaOperazione(pendingOperazioni.indexOf(ops[0]), 'ConcimeID', c1.ConcimeID);
    modificaOperazione(pendingOperazioni.indexOf(ops[0]), 'Quantita', '10');
    modificaOperazione(pendingOperazioni.indexOf(ops[1]), 'ConcimeID', (c2 || c1).ConcimeID);
    modificaOperazione(pendingOperazioni.indexOf(ops[1]), 'Quantita', '5');
    const r = { piuPrima, nelSettore, quante: ops.length, idDiversi: ops[0].OperazioneID !== ops[1].OperazioneID,
      stessoSettore: ops[0].Settore === ops[1].Settore,
      righe: contoCorrente.filter(x => ops.some(o => o.OperazioneID === x.Chiave)).length,
      via: document.querySelectorAll('#lavori-fatti .togli').length,
      piuTaglio: (() => { const t = DB.tipiOperazione.find(x => x.dettaglio === 'niente' || !x.dettaglio); return t ? haDettaglio(t) : false; })() };
    togliOperazione(pendingOperazioni.indexOf(ops[1]));
    r.dopoTolta = pendingOperazioni.filter(o => o.TipoID === 'concimazione').length;
    closeDrawer('overlay-visita');
    return r;
  });
  ok('il + compare solo accanto a una lavorazione spuntata', !dueConcimi.piuPrima && dueConcimi.nelSettore);
  ok('e aggiunge un altro concime nello stesso settore, con la sua riga nel conto',
    dueConcimi.quante === 2 && dueConcimi.idDiversi && dueConcimi.stessoSettore && dueConcimi.righe === 2,
    JSON.stringify(dueConcimi));
  ok('ognuno dei due si toglie da sé', dueConcimi.via === 2 && dueConcimi.dopoTolta === 1, JSON.stringify(dueConcimi));
  ok('una lavorazione senza niente da distinguere non ha il +', dueConcimi.piuTaglio === false);

  const piante = await page.evaluate(() => {
    openNuovaVisita();
    apriSettore('piantumazione');
    spuntaOperazione('piantumazione');
    const scrivi = (n, campo, v) => {
      const ops = pendingOperazioni.filter(o => o.TipoID === 'piantumazione');
      modificaOperazione(pendingOperazioni.indexOf(ops[n]), campo, v);
    };
    scrivi(0, 'Descrizione', 'Lauro'); scrivi(0, 'Quantita', '12'); scrivi(0, 'Prezzo', '14.5');
    aggiungiPianta();
    scrivi(1, 'Descrizione', 'Acero'); scrivi(1, 'Quantita', '3'); scrivi(1, 'Prezzo', '38');
    const campi = document.querySelectorAll('#lavori-fatti input[aria-label=pianta]').length;
    const righe = contoCorrente.filter(r => r.VoceID === 'piante').map(r => ({ voce: r.Voce, q: r.Quantita, p: r.Prezzo }));
    const ops = pendingOperazioni.filter(o => o.TipoID === 'piantumazione');
    const visita = { VisitaID: 'v-piante', Data: '2026-09-24', ClienteID: DB.clienti[0].ClienteID, Fasce: [],
      Conto: contoCorrente.map(r => ({ ...r })) };
    // un conto di una visita di prima, col suo prezzo storico, non deve viaggiare
    visita.Conto.push({ VoceID: 'noleggio', Voce: 'Noleggio rullo', Quantita: 1, Prezzo: 40 });
    const doc = costruisciRapportino({ visita, cliente: DB.clienti[0],
      operazioni: ops.map(o => ({ ...o, VisitaID: 'v-piante' })),
      tipi: DB.tipiOperazione, voci: DB.voci, concimi: DB.concimi, sementi: DB.sementi, fitofarmaci: DB.fitofarmaci });
    // nello storico: dodici lauri e tre aceri sono un'etichetta sola, non due
    const storico = document.createElement('div');
    storico.innerHTML = etichetteOperazioni([
      ...ops.map(o => ({ ...o })),
      { TipoID: 'taglio-prato', Tipo_operazione: 'Taglio prato', Flag_prato: 'Sì' },
    ]);
    const chiusa = storico.querySelector('details.op-piante');
    const vistaStorico = { etichette: storico.querySelectorAll('.op-tag').length,
      riassunto: chiusa && chiusa.querySelector('summary').textContent,
      elenco: chiusa && chiusa.querySelector('.op-piante-elenco').textContent, aperta: chiusa && chiusa.open };
    closeDrawer('overlay-visita');
    return { campi, righe, doc, vistaStorico };
  });
  ok('nello storico le piante sono un\'etichetta sola, accanto alle altre',
    piante.vistaStorico.etichette === 2 && /Piantumazione · 15 piante/.test(piante.vistaStorico.riassunto || ''),
    JSON.stringify(piante.vistaStorico));
  ok('e chiusa, con dentro l\'elenco delle piante',
    piante.vistaStorico.aperta === false &&
    /12 × Lauro/.test(piante.vistaStorico.elenco) && /3 × Acero/.test(piante.vistaStorico.elenco),
    piante.vistaStorico.elenco);
  ok('la piantumazione chiede pianta, numero e prezzo, e ne accetta più d\'una',
    piante.campi === 2, String(piante.campi));
  ok('ogni pianta ha la sua riga nel conto, col suo nome',
    piante.righe.length === 2 && piante.righe[0].voce.includes('Lauro') && piante.righe[1].voce.includes('Acero'),
    JSON.stringify(piante.righe));
  ok('il rapportino porta il prezzo delle piante',
    piante.doc.righe.filter(r => r.prezzo != null).map(r => r.prezzo).join(',') === '14.5,38',
    JSON.stringify(piante.doc.righe));
  ok('e nessun altro prezzo, nemmeno quelli rimasti sui conti di prima',
    piante.doc.righe.find(r => r.voce === 'Noleggio rullo').prezzo == null);

  // ── i tipi arrivati dopo: pacciamatura, ala, telo ──
  const aiuola = await page.evaluate(() => {
    const r = {};
    r.nuovi = ['pacciamatura', 'ala-gocciolante', 'telo-pacciamante'].every(id => !!tipoDi(id)) &&
      ['pacciamatura', 'ala-gocciolante', 'telo-pacciamante'].every(id => DB.voci.some(v => v.VoceID === id));
    r.unita = ['pacciamatura', 'ala-gocciolante', 'telo-pacciamante'].map(id => tipoDi(id).Unita).join(',');
    // un archivio di prima, senza i tipi nuovi: si aggiungono una volta sola
    const prova = { tipiOperazione: DB.tipiOperazione.filter(t => !['pacciamatura', 'bordura'].includes(t.TipoID)).map(t => ({ ...t })),
      voci: DB.voci.map(v => ({ ...v })), defaultAggiunti: [] };
    aggiungiDefaultArrivatiDopo(prova);
    r.aggiunti = prova.tipiOperazione.some(t => t.TipoID === 'bordura') && prova.tipiOperazione.some(t => t.TipoID === 'pacciamatura');
    r.nonDoppi = prova.tipiOperazione.filter(t => t.TipoID === 'telo-pacciamante').length === 1;
    prova.tipiOperazione = prova.tipiOperazione.filter(t => t.TipoID !== 'bordura');
    aggiungiDefaultArrivatiDopo(prova);
    r.cancellatoResta = !prova.tipiOperazione.some(t => t.TipoID === 'bordura');

    closeDrawer('overlay-visita');
    return r;
  });
  ok('ci sono pacciamatura, ala gocciolante e telo pacciamante', aiuola.nuovi);
  ok('in quintali, metri e metri quadri', aiuola.unita === 'q,m,m²', aiuola.unita);
  ok('su un telefono che ha già il suo archivio si aggiungono da soli, senza doppioni',
    aiuola.aggiunti && aiuola.nonDoppi, JSON.stringify(aiuola));
  ok('ma uno cancellato apposta non ritorna', aiuola.cancellatoResta);

  // ── I SETTORI DELLA VISITA ──
  // Le lavorazioni per settore, un settore aperto alla volta, e una casella di
  // ricerca. Nella visita gli insiemi non ci sono più: li hanno sostituiti i settori.
  const settori = await page.evaluate(() => {
    const r = {};
    // Un archivio di prima, senza settori: arrivano da soli, una volta sola.
    const vecchio = { tipiOperazione: DB.tipiOperazione.map(t => ({ ...t })), voci: DB.voci.map(v => ({ ...v })),
      defaultAggiunti: (DB.defaultAggiunti || []).filter(x => !x.startsWith('settori:')) };
    aggiungiDefaultArrivatiDopo(vecchio);
    r.arrivati = (vecchio.settori || []).map(s => s.SettoreID).join(',');
    r.tipiNuovi = ['asporto-terriccio', 'apporto-terra-vegetale', 'livellamento', 'bordura', 'potatura-alberature']
      .map(id => tipoDi(id) ? (tipoDi(id).Unita || 'ore') : 'manca').join(',');
    r.bordura = isSi(tipoDi('bordura').ChiedeCosa);

    openNuovaVisita();
    r.insiemi = [...document.querySelectorAll('#settori-griglia button, #operazioni-check .lav-scelta')]
      .some(e => e.textContent.includes('Aiuola') && !e.textContent.includes('Aiuole'));
    apriSettore('aiuole');
    r.unSoloAperto = document.querySelectorAll('#operazioni-check .settore-corpo').length === 1 &&
      document.querySelectorAll('#settori-griglia [aria-pressed=true]').length === 1;
    spuntaOperazione('pacciamatura');
    const pac = pendingOperazioni.find(o => o.TipoID === 'pacciamatura');
    modificaOperazione(pendingOperazioni.indexOf(pac), 'Quantita', '3');
    const riga = contoCorrente.find(x => x.VoceID === 'pacciamatura');
    r.conto = riga ? riga.Quantita + ' ' + riga.Unita : '';
    // Il diserbo totale sta nel prato e nelle aiuole, e i due settori non sono
    // legati: spuntato nelle aiuole, nel prato non compare.
    spuntaOperazione('diserbo-totale', 'aiuole');
    apriSettore('prato');
    r.nelPrato = [...document.querySelectorAll('#operazioni-check .settore-corpo .lav-scelta.on')].map(e => e.textContent.trim()).join('|');
    const dis = pendingOperazioni.find(o => o.TipoID === 'diserbo-totale');
    r.doveDiserbo = dis && dis.Settore + '/' + dis.SettoreNome;
    // La piantumazione delle aiuole e quella della siepe sono due lavori, con le loro piante.
    spuntaOperazione('piantumazione', 'aiuole');
    spuntaOperazione('piantumazione', 'siepe');
    r.duePiantumazioni = opDelTipo('piantumazione', 'aiuole').length === 1 && opDelTipo('piantumazione', 'siepe').length === 1;
    spuntaOperazione('piantumazione', 'siepe');
    r.toltaSoloSiepe = opDelTipo('piantumazione', 'aiuole').length === 1 && opDelTipo('piantumazione', 'siepe').length === 0;
    spuntaOperazione('piantumazione', 'aiuole');
    // Un'operazione registrata prima che i settori la ricordassero vale nel primo
    // settore che contiene il suo tipo.
    r.vecchia = settoreDiOperazione({ TipoID: 'pacciamatura' }) === 'aiuole';
    // La tessera dice quanti lavori ne arrivano; quali sono si legge in cima.
    r.contaAiuole = document.querySelector('[data-settore=aiuole] .settore-conta')?.textContent;
    r.spuntateAiuole = document.getElementById('lavori-fatti').textContent;
    // La ricerca guarda in tutti i settori e dice dove sta ogni lavorazione.
    cercaOperazioni('diserbo');
    r.trovati = [...document.querySelectorAll('#operazioni-check .lav-scelta')].map(e => e.textContent.replace(/\s+/g, ' ').trim());
    cercaOperazioni('DISERBÒ sel');
    r.senzaAccenti = document.querySelectorAll('#operazioni-check .lav-scelta').length === 1;
    cercaOperazioni('zzz');
    r.nessuno = document.getElementById('operazioni-check').textContent.includes('Nessuna lavorazione');
    cercaOperazioni('');
    // L'irrigazione cambia ogni volta: righe a mano, che partono nel conto.
    apriSettore('irrigazione');
    aggiungiRigaSettore('irrigazione');
    const irr = pendingOperazioni.find(o => o.Settore === 'irrigazione');
    const i = pendingOperazioni.indexOf(irr);
    modificaOperazione(i, 'Tipo_operazione', 'Elettrovalvola');
    modificaOperazione(i, 'Quantita', '2');
    r.irrigazione = contoCorrente.filter(x => x.Voce === 'Elettrovalvola').map(x => x.Quantita + ' ' + x.Unita).join();
    r.fraILavori = document.querySelector('#lavori-fatti input[aria-label=cosa]')?.value !== undefined;
    // Un tipo che non sta in nessun settore si trova lo stesso, in «Altre».
    DB.tipiOperazione.push({ TipoID: 'prova-fuori', Nome: 'Rimozione ceppo', dettaglio: 'niente', Unita: '' });
    r.altre = settoriVisita().some(s => s.SettoreID === '_altre' && s.Tipi.includes('prova-fuori'));
    DB.tipiOperazione = DB.tipiOperazione.filter(t => t.TipoID !== 'prova-fuori');
    closeDrawer('overlay-visita');
    return r;
  });
  ok('su un telefono che aveva già il suo archivio i settori arrivano da soli',
    settori.arrivati === 'prato,aiuole,potature,siepe,irrigazione,piantumazione,trattamenti', settori.arrivati);
  ok('con le lavorazioni nuove e le loro unità',
    settori.tipiNuovi === 'm³,m³,ore,m,ore' && settori.bordura, settori.tipiNuovi);
  ok('nella visita gli insiemi non ci sono più', !settori.insiemi);
  ok('un settore aperto alla volta', settori.unSoloAperto);
  ok('dentro un settore si spunta come prima, e il conto segue', settori.conto === '3 q', settori.conto);
  ok('i settori non sono legati: spuntata nelle aiuole, nel prato non compare',
    !settori.nelPrato.includes('Diserbo totale') && settori.doveDiserbo === 'aiuole/Aiuole',
    settori.nelPrato + ' · ' + settori.doveDiserbo);
  ok('la piantumazione delle aiuole e quella della siepe sono due lavori',
    settori.duePiantumazioni && settori.toltaSoloSiepe);
  ok('un\'operazione di prima, senza settore, vale nel primo che contiene il suo tipo', settori.vecchia);
  ok('la tessera dice quanti lavori ne arrivano, e quali sono si legge in cima',
    settori.contaAiuole === '2' && settori.spuntateAiuole.includes('Pacciamatura') && settori.spuntateAiuole.includes('Diserbo totale'),
    settori.contaAiuole + ' · ' + settori.spuntateAiuole);
  // Una riga per lavorazione e settore: il diserbo totale del prato e quello delle
  // aiuole sono due righe, e solo la seconda è spuntata.
  ok('la ricerca guarda in tutti i settori, una riga per settore',
    settori.trovati.length === 3 &&
    settori.trovati.some(t => t.includes('✓') && t.includes('Diserbo totale') && t.includes('Aiuole')) &&
    settori.trovati.some(t => !t.includes('✓') && t.includes('Diserbo totale') && t.includes('Prato')),
    settori.trovati.join(' | '));
  ok('senza badare a maiuscole e accenti, e dice quando non trova niente',
    settori.senzaAccenti && settori.nessuno);
  ok('l\'irrigazione si scrive a mano, e parte nel conto', settori.irrigazione === '2 n' && settori.fraILavori,
    settori.irrigazione);
  ok('un tipo fuori dai settori si trova in «Altre»', settori.altre);
  // ── LAVORI FATTI ──
  const lavori = await page.evaluate(async () => {
    const r = {};
    const prima = { visite: DB.visite, operazioni: DB.operazioni, clienti: DB.clienti, settori: DB.settori };
    const op = (v, t, settore) => ({ OperazioneID: generateID(), VisitaID: v, TipoID: t, Tipo_operazione: tipoDi(t).Nome, Settore: settore });
    DB.clienti = [{ ClienteID: 'ls1', Cliente: 'Con storia' }, { ClienteID: 'ls2', Cliente: 'Nuovo' }];
    DB.visite = [['a', 'ls1'], ['b', 'ls1'], ['c', 'altro']].map(([VisitaID, ClienteID]) => ({ VisitaID, ClienteID, Data: '2026-10-01' }));
    // Dodici piante in un giorno sono una volta sola: il taglio, in due visite, viene prima.
    DB.operazioni = [...Array.from({ length: 12 }, () => op('a', 'piantumazione', 'siepe')), op('a', 'taglio-prato', 'prato'), op('b', 'taglio-prato', 'prato'),
      op('c', 'arieggiatura', 'prato')];
    const soliti = () => [...document.querySelectorAll('.soliti button')].map(b => b.textContent.trim()).join();
    const titolo = () => document.querySelector('#lavori-soliti .sotto-titolo')?.textContent;
    openNuovaVisita();
    selectVisitaCliente('ls1', 'Con storia');
    r.soliti = titolo() + ': ' + soliti();
    document.querySelector('.soliti button:nth-child(2)').click();
    r.nelSuoSettore = pendingOperazioni[0].Settore;
    r.restaAlSuoPosto = soliti();
    // Un secondo tocco toglie il segno, ma non quello che ci si è scritto.
    document.querySelector('.soliti button:nth-child(2)').click();
    r.toltoVuoto = pendingOperazioni.length === 0;
    document.querySelector('.soliti button:nth-child(2)').click();
    modificaOperazione(0, 'Descrizione', 'Lauro');
    document.querySelector('.soliti button:nth-child(2)').click();
    r.scrittoResta = pendingOperazioni.length === 1 && pendingOperazioni[0].Descrizione === 'Lauro';
    // Il secondo dello stesso lavoro nasce accanto al primo.
    spuntaOperazione('taglio-prato', 'prato');
    aggiungiUguale('piantumazione', 'siepe');
    r.accanto = pendingOperazioni.map(o => o.TipoID).join();
    document.querySelectorAll('#lavori-fatti .togli')[1].click();
    r.toltoIlSecondo = pendingOperazioni.map(o => o.TipoID + '/' + o.Descrizione).join();
    // «+ altro» sulla riga: resta ferma lei, e la nuova compare sotto.
    const bottone = () => document.querySelector('#lavori-fatti .un-altro');
    bottone().scrollIntoView({ block: 'center' });
    const dov = bottone().getBoundingClientRect().top;
    bottone().click();
    r.rigaFerma = Math.abs(bottone().getBoundingClientRect().top - dov) <= 1 && pendingOperazioni.length === 3;
    togliOperazione(1);
    // «Da completare» porta al campo che manca.
    vaiAlMancante();
    r.portaAlCampo = document.activeElement.classList.contains('quanti');
    selectVisitaCliente('ls2', 'Nuovo');
    r.senzaStoria = titolo() + ': ' + soliti().replace(/ ✓/g, '');
    // La ricerca si apre dalla sua tessera, e aprendo un settore si chiude.
    apriCerca();
    const campo = document.getElementById('f-op-cerca');
    r.cercaAperta = campo.style.display === 'block' && document.activeElement === campo;
    campo.value = 'taglio'; cercaOperazioni('taglio');
    apriSettore('prato');
    r.cercaChiusa = campo.style.display === 'none' && campo.value === '' && document.querySelectorAll('#operazioni-check .lav-scelta').length > 3;
    // Una quantità che manca avvisa e non ferma.
    pendingFasce = [];
    const quante = DB.visite.length;
    r.mancano = pendingOperazioni.filter(o => cosaMancaOperazione(o).length).length;
    await saveVisita();
    r.salvata = DB.visite.length === quante + 1;
    // Riaperta, si legge tutto in cima senza aprire settori; un tipo cancellato si vede ancora.
    const v = DB.visite[DB.visite.length - 1];
    DB.operazioni.push({ OperazioneID: 'sparito', VisitaID: v.VisitaID, TipoID: 'non-c-e-piu', Tipo_operazione: 'Tipo cancellato' });
    openModificaVisita(v.VisitaID);
    r.riaperta = settoreAperto === '' && document.querySelectorAll('#lavori-fatti .lavoro').length === 3 &&
      document.getElementById('lavori-fatti').textContent.includes('Tipo cancellato');
    closeDrawer('overlay-visita');
    // Il disegno: quello del nome di partenza, neutro per un settore nuovo, o quello scelto.
    r.disegni = [{ SettoreID: 'prato' }, { SettoreID: 'nuovo' }, { SettoreID: 'nuovo', Disegno: 'muro' }, { SettoreID: 'prato', Disegno: 'neutro' }]
      .map(disegnoSettore).join();
    Object.assign(DB, prima);
    await salvaDB();
    openVoceArchivio('settori', 'potature');
    r.inArchivio = document.getElementById('f-arch-Disegno').value;
    closeDrawer('overlay-archivio');
    // Dalla home si arriva alla visita toccata, non in cima al registro.
    // Con visite alte uno schermo: quella toccata va cercata, non è già sotto gli occhi.
    const visiteVere = DB.visite;
    DB.visite = visiteVere.map(v => ({ ...v, Note_visita: 'riga\n'.repeat(40) }));
    renderHome(); renderVisite(); navTo('home');
    const riga = [...document.querySelectorAll('#home-visite-list .riga')].at(-1);
    riga.click();
    const arrivo = document.querySelector('.visit-card.cercata');
    const doveSta = arrivo && arrivo.getBoundingClientRect();
    r.arrivo = currentPage === 'visite' && !!arrivo && arrivo.textContent.includes(riga.querySelector('b').textContent) &&
      doveSta.top < innerHeight && doveSta.bottom > 0 && document.getElementById('content').scrollTop > 0;
    DB.visite = visiteVere; renderVisite();
    // Nei bottoni e nella barra i segni sono dell'app: le emoji ognuno le vede a modo suo.
    r.emoji = ['home', 'prossimi', 'visite', 'clienti', 'rilievi', 'dati'].flatMap(p => { navTo(p);
      return [...document.querySelectorAll('.page.active button, #navbar button')].filter(b => /\p{Extended_Pictographic}/u.test(b.textContent)).map(b => b.textContent.trim()); });
    // Ogni segno ha il suo simbolo, o al suo posto resta un vuoto.
    r.segniVuoti = [...document.querySelectorAll('use')].map(u => u.getAttribute('href')).filter(h => !document.querySelector(h));
    r.barra = [...document.querySelectorAll('#navbar .nav-item')].map(b => b.id.slice(4)).join();
    return r;
  });
  ok('dalle ultime visite in home si arriva a quella toccata', lavori.arrivo);
  ok('bottoni e barra senza emoji, e nessun segno vuoto', !lavori.emoji.length && !lavori.segniVuoti.length,
    lavori.emoji.join('|') + ' ' + lavori.segniVuoti.join());
  ok('«Di solito qui» propone i lavori di quel cliente, contati per visite', lavori.soliti === 'Di solito qui: Taglio prato,Piantumazione', lavori.soliti);
  ok('toccato, il lavoro nasce nel settore di allora e il pulsante resta dov\'era',
    lavori.nelSuoSettore === 'siepe' && lavori.restaAlSuoPosto === 'Taglio prato,Piantumazione ✓', JSON.stringify(lavori));
  ok('un secondo tocco toglie il segno, ma non quello che ci si è già scritto', lavori.toltoVuoto && lavori.scrittoResta);
  ok('un altro uguale nasce accanto al primo, e la ✕ toglie il suo',
    lavori.accanto === 'piantumazione,piantumazione,taglio-prato' && lavori.toltoIlSecondo === 'piantumazione/Lauro,taglio-prato/',
    lavori.accanto + ' · ' + lavori.toltoIlSecondo);
  ok('«+ altro» sulla riga di un lavoro non la fa scorrere via', lavori.rigaFerma);
  ok('«da completare» porta al campo che manca', lavori.portaAlCampo);
  ok('senza una storia lì propone i più usati, e lo dice', lavori.senzaStoria.startsWith('I più usati: Taglio prato'), lavori.senzaStoria);
  ok('la ricerca si apre dalla sua tessera, e aprendo un settore si chiude', lavori.cercaAperta && lavori.cercaChiusa);
  ok('una quantità che manca avvisa e non ferma il salvataggio', lavori.mancano === 1 && lavori.salvata, JSON.stringify(lavori));
  ok('riaperta la visita i lavori sono tutti in cima, anche di un tipo cancellato', lavori.riaperta);
  ok('ogni settore ha il suo disegno, neutro se è nuovo, e si sceglie in Archivi',
    lavori.disegni === 'prato,neutro,muro,neutro' && lavori.inArchivio === 'potature', lavori.disegni + ' · ' + lavori.inArchivio);
  ok('la barra in fondo: home, prossimi, registro, clienti, impostazioni', lavori.barra === 'home,prossimi,visite,clienti,dati', lavori.barra);

  // I settori si cambiano da Archivi: le lavorazioni le raggruppa chi lavora.
  ok('i settori si cambiano da Archivi',
    await page.evaluate(async () => {
      openVoceArchivio('settori', 'potature');
      const box = document.querySelector('#f-arch-Tipi input[value="livellamento"]');
      if (!box) return false;
      box.checked = true;
      await salvaVoceArchivio();
      const ok = tipiDelSettore(DB.settori.find(s => s.SettoreID === 'potature')).some(t => t.TipoID === 'livellamento');
      const s = DB.settori.find(x => x.SettoreID === 'potature');
      s.Tipi = s.Tipi.split(',').filter(x => x !== 'livellamento').join(',');
      await salvaDB();
      return ok;
    }));

  // Un settore nuovo si crea da Archivi, con la sua unità: domani «Giardino
  // roccioso» non chiede a nessuno, e il rilievo lo trova.
  const settoreNuovo = await page.evaluate(async () => {
    openVoceArchivio('settori');
    document.getElementById('f-arch-Nome').value = 'Giardino roccioso';
    document.getElementById('f-arch-Unita').value = 'm²';
    document.querySelectorAll('#f-arch-Tipi input').forEach(i => { i.checked = ['piantumazione', 'telo-pacciamante'].includes(i.value); });
    await salvaVoceArchivio();
    const st = settoriPerRilievo().find(x => x.Nome === 'Giardino roccioso');
    const s0 = DB.settori.find(x => x.Nome === 'Giardino roccioso');
    DB.settori = DB.settori.filter(x => x !== s0);
    await salvaDB();
    return st && st.Unita + '|' + st.lavorazioni.map(t => t.TipoID).join();
  });
  ok('un settore nuovo si crea da Archivi con la sua unità, e il rilievo lo trova',
    settoreNuovo === 'm²|piantumazione,telo-pacciamante', String(settoreNuovo));

  // ── LA TABELLA DELLE OPERAZIONI ──
  // Operazione e voce del conto si scrivono insieme: erano due archivi, e per una
  // «Cassette» si creava la voce in uno e si tornava a completare l'altro.
  const tab = await page.evaluate(async () => {
    const r = {};
    const copia = JSON.stringify([DB.tipiOperazione, DB.voci, DB.settori, DB.visite, DB.rilievi]);
    const confermaVera = window.confirm;
    window.confirm = () => true;
    navTo('dati');
    document.getElementById('imp-operazioni').open = true;
    const lista = document.getElementById('tabella-operazioni');
    const riga = nome => [...lista.querySelectorAll('tbody tr')].find(t => t.querySelector('button').textContent === nome);
    const celle = nome => riga(nome) && [...riga(nome).cells].map(c => c.innerText.replace(/\s+/g, ' ').trim()).join('/');
    const tocca = (k, v = '') => document.querySelector(`#archivio-campi [data-k="${k}-${v}"]`).click();
    const scrivi = (k, v) => { const e = document.getElementById('f-op-' + k); e.value = v; e.dispatchEvent(new Event('input')); };
    const giro = () => document.getElementById('op-giro').innerText.replace(/\s+/g, ' ');
    const aperto = () => document.getElementById('overlay-archivio').classList.contains('open');
    const avviso = () => document.getElementById('toast').textContent;
    const voci = () => DB.voci.length;

    // Aprire e salvare senza toccare niente non deve cambiare niente, per nessuna.
    const come = () => JSON.stringify([DB.tipiOperazione.map(t => [t.TipoID, t.Nome, t.dettaglio, t.Unita || '', t.VoceID || '', isSi(t.Prato), isSi(t.Siepe), isSi(t.ChiedeCosa), String(t.Ordine || '')]),
      DB.voci.map(v => [v.VoceID, v.Nome, v.Unita || '', isSi(v.ACorpo), v.Ordine]), DB.settori.map(s => s.Tipi)]);
    const prima = come();
    for (const t of [...DB.tipiOperazione]) { openOperazioneArchivio(t.TipoID); await salvaOperazioneArchivio(); if (aperto()) r.ferma = t.TipoID; }
    r.uguali = come() === prima;

    // Un settore con una sola operazione la apre subito; gli altri si aprono nella tabella.
    lista.querySelector('.imp-settore[data-id=piantumazione]').click();
    r.diretta = aperto() && document.getElementById('f-op-nome').value === 'Piantumazione' &&
      /Modifica il settore Piantumazione/.test(document.getElementById('archivio-campi').textContent);
    closeDrawer('overlay-archivio');
    lista.querySelector('.imp-settore[data-id=aiuole]').click();
    r.righe = [celle('Pacciamatura'), celle('Diserbo totale')].join(' | ');

    // Una nuova, con la sua voce che nasce insieme.
    lista.querySelector('.imp-piede .btn').click();
    scrivi('nome', 'Cassette');
    tocca('dettaglio', 'quantita');
    r.senzaUnita = (await salvaOperazioneArchivio(), aperto() && avviso());
    scrivi('unita', 'cassette');
    r.giro = giro();
    await salvaOperazioneArchivio();
    const t = DB.tipiOperazione.find(x => x.Nome === 'Cassette');
    r.nata = celle('Cassette');
    r.conto = righeAutomatiche([], [{ OperazioneID: 'x', TipoID: t.TipoID, Quantita: '5', Unita: 'cassette' }]).filter(x => x.Chiave === 'x').map(x => x.Quantita + ' ' + x.Unita + ' ' + x.Voce).join();
    // In una voce che c'è già: la sua, rimasta sola, se ne va; e la differenza si vede.
    const conSua = voci();
    riga('Cassette').click();
    tocca('modo', 'altra');
    r.senzaVoce = (await salvaOperazioneArchivio(), aperto() && avviso());
    const menu = document.getElementById('f-op-voceID');
    r.menu = [...menu.options].map(o => o.value).filter(v => v === t.VoceID || v === 'manodopera').join();
    menu.value = 'piante'; menu.dispatchEvent(new Event('change'));
    r.anche = document.getElementById('op-insieme').textContent;
    await salvaOperazioneArchivio();
    r.spostata = celle('Cassette') + ' ' + (conSua - voci());
    // Di nuovo con la sua, ma un nome già preso non passa.
    riga('Cassette').click();
    tocca('modo', 'sua');
    scrivi('nomeVoce', 'piante');
    r.doppia = (await salvaOperazioneArchivio(), aperto() && avviso());
    scrivi('nomeVoce', 'Cassette fiorite');
    tocca('corpo', '1');
    await salvaOperazioneArchivio();
    r.aCorpo = celle('Cassette');
    // Una voce già scritta in una visita non si butta.
    const suaVoce = DB.tipiOperazione.find(x => x.Nome === 'Cassette').VoceID;
    DB.visite = [...DB.visite, { VisitaID: 'con-voce', Conto: [{ VoceID: suaVoce, Voce: 'Cassette fiorite', Quantita: 1 }] }];
    riga('Cassette').click();
    r.togli = document.getElementById('archivio-togli').textContent;
    document.getElementById('archivio-togli').click();
    await new Promise(k => setTimeout(k, 200));
    r.eliminata = !celle('Cassette') && !aperto() && DB.voci.some(v => v.VoceID === suaVoce) &&
      !DB.settori.some(s => String(s.Tipi).split(',').includes(t.TipoID));
    DB.visite.pop();
    togliVoceRimastaSola(suaVoce);
    r.senzaVisita = !DB.voci.some(v => v.VoceID === suaVoce);
    // Il verde della discarica si riconosce dalla voce: resta anche senza operazione.
    DB.visite = []; DB.rilievi = [];   // o resterebbe perché è già in una visita
    openOperazioneArchivio('scarico-verde');
    tocca('modo', 'ore');
    r.verde = /conferimento del verde/.test(document.getElementById('archivio-campi').textContent);
    await salvaOperazioneArchivio();
    r.verdeResta = DB.voci.some(v => v.VoceID === VOCE_VERDE);
    cercaInTabella('fitofarm');
    r.cerca = [...lista.querySelectorAll('tbody tr button')].map(b => b.textContent).join();
    r.nonArriva = (cercaInTabella('scarico'), celle('Scarico verde'));
    cercaInTabella('');
    // Manodopera e trasferimento nascono da soli: non si eliminano.
    openVoceArchivio('voci', 'manodopera');
    r.manodopera = document.getElementById('archivio-togli').style.display;
    closeDrawer('overlay-archivio');
    // Un concime nuovo sul prato conta nell'azoto senza ricordarsene.
    openOperazioneArchivio('', 'prato');
    r.prato = tipoDalPannello(OP_APERTA).Prato;
    tocca('settori', 'prato');
    r.fuoriPrato = tipoDalPannello(OP_APERTA).Prato;
    closeDrawer('overlay-archivio');
    [DB.tipiOperazione, DB.voci, DB.settori, DB.visite, DB.rilievi] = JSON.parse(copia);
    await salvaDB();
    window.confirm = confermaVera;
    navTo('home');
    vaiAlBackup();
    r.backup = document.getElementById('imp-backup').open && currentPage === 'dati';
    return r;
  });
  ok('salvare un\'operazione senza toccarla non cambia niente, per nessuna', tab.uguali && !tab.ferma, tab.ferma);
  ok('un settore con una sola operazione la apre subito, e il settore si cambia da lì', tab.diretta);
  ok('nella tabella cosa chiede e cosa arriva', tab.righe === 'Pacciamatura/Quantità q/Pacciamatura q | Diserbo totale/Prodotto litri/Fitofarmaco litri', tab.righe);
  ok('un\'operazione nuova nasce con la sua voce del conto', tab.nata === 'Cassette/Quantità cassette/Cassette cassette' &&
    tab.conto === '5 cassette Cassette' && /arriva Cassette: 25 cassette/.test(tab.giro), JSON.stringify(tab));
  ok('senza unità, senza voce o con un nome già preso si ferma e lo dice',
    /unità/.test(tab.senzaUnita) && /quale voce/.test(tab.senzaVoce) && /c'è già/.test(tab.doppia), JSON.stringify(tab));
  ok('spostata in una voce che c\'è già dice con chi la divide, e la sua sparisce',
    /Piantumazione/.test(tab.anche) && tab.spostata === 'Cassette/Quantità cassette/Piante cassette, non numero 1' && tab.menu === '', JSON.stringify(tab));
  ok('la voce si rinomina e si mette a corpo da lì', tab.aCorpo === 'Cassette/Quantità cassette/Cassette fiorite a corpo', tab.aCorpo);
  ok('eliminata, la voce se ne va con lei, ma non se sta già in una visita', tab.togli === 'Elimina operazione' && tab.eliminata && tab.senzaVisita);
  ok('il verde della discarica avvisa e la sua voce resta', tab.verde && tab.verdeResta && tab.nonArriva.endsWith('/non arriva'), tab.nonArriva);
  ok('si cerca anche col nome nel conto', tab.cerca === 'Diserbo selettivo,Diserbo totale', tab.cerca);
  ok('manodopera e trasferimento non si eliminano', tab.manodopera === 'none');
  ok('un\'operazione nuova nel prato conta per il prato', tab.prato === 'Sì' && tab.fuoriPrato === '');
  ok('l\'avviso del backup in home porta alla sua scheda aperta', tab.backup);

  // La tessera di un settore con una sola operazione la segna, senza aprirsi: si
  // toccava «Piantumazione» per trovarci dentro «Piantumazione».
  const tessera = await page.evaluate(() => {
    const r = {};
    openNuovaVisita();
    const t = id => document.querySelector(`#settori-griglia [data-settore=${id}]`);
    t('prato').click();
    t('piantumazione').click();
    r.segnata = pendingOperazioni.map(o => o.TipoID + '/' + o.Settore).join() + '/' + settoreAperto;
    r.campo = document.activeElement.closest('.lavoro') ? 'riga' : '';
    r.conta = t('piantumazione').querySelector('.settore-conta')?.textContent;
    t('piantumazione').click();
    r.tolta = pendingOperazioni.length;
    t('piantumazione').click();
    modificaOperazione(0, 'Descrizione', 'Lauro');
    t('piantumazione').click();
    r.scritta = pendingOperazioni.length;
    t('aiuole').click();
    r.altri = settoreAperto;
    closeDrawer('overlay-visita');
    apriRilievo();
    scegliDaElencoRilievo('settore:trattamenti');
    scegliDaElencoRilievo('settore:aiuole');
    r.rilievo = lavorazioniRilievo.map(l => l.Componenti.length).join();
    [1, 0].forEach(togliRigaRilievo);
    closeDrawer('overlay-rilievo');
    navTo('dati');
    return r;
  });
  ok('la tessera di un settore con una sola operazione la segna e porta a scriverla',
    tessera.segnata === 'piantumazione/piantumazione/' && tessera.campo === 'riga' && tessera.conta === '1', JSON.stringify(tessera));
  ok('toccata di nuovo la toglie se è vuota, e la lascia se c\'è scritto qualcosa', tessera.tolta === 0 && tessera.scritta === 1);
  ok('gli altri settori si aprono come prima, e nel rilievo quella sola è già spuntata',
    tessera.altri === 'aiuole' && tessera.rilievo === '1,0', JSON.stringify(tessera));

  // ── rinumerare una fascia si porta dietro i clienti ──
  await page.click('#nav-dati');
  await page.waitForTimeout(200);
  await page.evaluate(() => openVoceArchivio('fasce', '1'));
  await page.fill('#f-arch-FasciaID', '7');
  await page.click('#overlay-archivio .btn-primary');
  await page.waitForTimeout(300);
  ok('cliente spostato sulla fascia rinumerata',
    await page.evaluate(() => DB.clienti.find(c => c.Cliente === 'Mario Rossi').FasciaID) === '7');
  ok('target ancora collegato dopo la rinumerazione',
    await page.evaluate(() => DB.clienti.find(c => c.Cliente === 'Mario Rossi').Target_N_g_m2_anno) == 25);

  // ── il prato sta sulla scheda del cliente, non in un report a parte ──
  // Il report Prati c'era e non l'ha mai aperto nessuno: la domanda «quanto ho
  // concimato qui» arriva guardando il cliente, non scorrendo un elenco di prati.
  await page.click('#nav-clienti');
  await page.click('.client-card');
  await page.waitForTimeout(200);
  const scheda = await page.textContent('#page-clienti');
  ok('la scheda dice fascia e superficie',
    scheda.includes('Fascia 7') && scheda.includes('200 mq'), scheda.slice(0, 120));
  ok('e quanto è stato distribuito, azoto e potassio',
    scheda.includes('Azoto distribuito') && scheda.includes('Potassio distribuito') &&
    scheda.includes('g/m²'));
  // Le barre sono la cosa che si guarda: una percentuale sola non dice se il
  // potassio è rimasto indietro.
  const barre = await page.evaluate(() =>
    [...document.querySelectorAll('#page-clienti .riquadro-prato .bar-fill')]
      .map(b => b.style.width));
  ok('due barre, una per azoto e una per potassio', barre.length === 2, JSON.stringify(barre));
  ok('e la loro larghezza è la percentuale vera',
    await page.evaluate(() => {
      const c = DB.clienti.find(x => x.Cliente === 'Mario Rossi');
      const d = calcPratoData(c, new Date().getFullYear());
      const larghe = [...document.querySelectorAll('#page-clienti .riquadro-prato .bar-fill')]
        .map(b => parseInt(b.style.width));
      // I due valori devono essere diversi, o la prova passerebbe anche se una
      // barra disegnasse la percentuale dell'altra.
      return larghe[0] === Math.round(d.pctN * 100) && larghe[1] === Math.round(d.pctK * 100) &&
        d.pctN > 0 && d.pctN !== d.pctK;
    }));
  // Il colore è quello che si guarda prima del numero: rosso se si è indietro,
  // giallo a metà strada, verde vicino al target. Qui l'azoto è al 24% e il
  // potassio al 40%, quindi le due barre non possono avere lo stesso colore.
  ok('e il colore dice a che punto è, senza leggere la percentuale',
    await page.evaluate(() => {
      const colore = b => ['verde', 'giallo', 'rosso'].find(x => b.classList.contains(x));
      const barre = [...document.querySelectorAll('#page-clienti .riquadro-prato .bar-fill')];
      const atteso = p => p >= 0.8 ? 'verde' : p >= 0.4 ? 'giallo' : 'rosso';
      const d = calcPratoData(DB.clienti.find(x => x.Cliente === 'Mario Rossi'), new Date().getFullYear());
      return colore(barre[0]) === atteso(d.pctN) && colore(barre[1]) === atteso(d.pctK) &&
        colore(barre[0]) !== colore(barre[1]);
    }));
  ok('con le ultime operazioni sul prato, che sono il perché di quei numeri',
    scheda.includes('Ult. concimazione') && scheda.includes('Ult. arieggiatura'));
  ok('la pagina Prati e la sua voce nella barra non ci sono più',
    await page.evaluate(() => !document.getElementById('page-prati') &&
      !document.getElementById('nav-prati') &&
      !document.body.innerHTML.includes("navTo('prati')")));

  // ── eliminazione a cascata ──
  await page.click('button.btn-danger:has-text("Elimina")');
  await page.waitForTimeout(400);
  ok('cliente eliminato con visite e operazioni',
    await page.evaluate(() => DB.visite.length === 0 && DB.operazioni.length === 0));

  // ── tasto indietro: chiude un livello per volta, non esce dall'app ──
  await page.click('#nav-visite');
  await page.goBack();
  await page.waitForTimeout(200);
  ok('indietro da una pagina riporta alla home', await page.isVisible('#page-home'));
  ok('indietro non ha fatto uscire dall\'app', await page.evaluate(() => typeof DB === 'object'));

  await page.click('#nav-home');
  await page.click('.quick-card:has-text("Nuovo cliente")');
  await page.waitForTimeout(200);
  ok('pannello aperto', await page.evaluate(() => !!document.querySelector('.overlay.open')));
  await page.goBack();
  await page.waitForTimeout(200);
  ok('indietro chiude il pannello', await page.evaluate(() => !document.querySelector('.overlay.open')));
  ok('indietro sul pannello lascia la pagina dov\'era', await page.isVisible('#page-clienti'));

  await page.click('.client-card');
  await page.waitForTimeout(200);
  await page.goBack();
  await page.waitForTimeout(200);
  ok('indietro dalla scheda cliente torna alla lista',
    await page.evaluate(() => !!document.getElementById('clienti-list')));

  await page.click('#nav-home');
  await page.waitForTimeout(150);

  // ── avviso di versione nuova ──
  ok('la barra di aggiornamento è nascosta finché non serve',
    !(await page.isVisible('#barra-aggiorna')));
  await page.evaluate(() => mostraAggiornamento());
  await page.waitForTimeout(150);
  ok('quando arriva una versione nuova la barra resta a video',
    await page.isVisible('#barra-aggiorna'));
  await page.evaluate(() => document.getElementById('barra-aggiorna').classList.remove('mostra'));

  // ── il service worker del cantiere non si prende l'app dell'ufficio ──
  // Ha lo scope sulla radice, quindi /ufficio/ gli passa davanti. Se la
  // cacheggiasse, l'app dell'ufficio si aggiornerebbe con le regole del telefono
  // — al secondo avvio — ma senza la barra che avvisa, e sul PC nessuno se ne
  // accorgerebbe. Si guarda la cache, non la pagina: l'emulazione offline di
  // Playwright non vale per le richieste che fa il service worker, e una prova
  // basata su quella passerebbe per il motivo sbagliato.
  await page.waitForTimeout(1200);  // lascia installare il service worker
  await page.goto(BASE + 'ufficio/', { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const ufficioInCache = await page.evaluate(async () => {
    for (const nome of await caches.keys()) {
      const chiavi = await (await caches.open(nome)).keys();
      if (chiavi.some(r => r.url.includes('/ufficio/'))) return true;
    }
    return false;
  });
  ok('il service worker del cantiere non mette in cache l\'app dell\'ufficio', !ufficioInCache);
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(400);

  // ── la versione, e «Cerca aggiornamenti» ──
  // Senza un segno non si sa se quello che si vede è già la versione nuova: la
  // versione è il numero di CACHE, e la dice il service worker che ha servito la
  // pagina.
  {
    const { readFileSync } = await import('node:fs');
    const attesa = readFileSync(resolve(RADICE, 'sw.js'), 'utf8').match(/giardinolog-(v\d+)/)[1];
    const versione = await page.evaluate(async () => {
      await new Promise(r => setTimeout(r, 300));
      navTo('dati');
      return { inUso: VERSIONE_IN_USO, scritta: document.getElementById('dati-versione').textContent };
    });
    ok('Impostazioni dice la versione installata, quella del service worker',
      versione.inUso === attesa && versione.scritta === 'Versione ' + attesa, JSON.stringify(versione) + ' attesa ' + attesa);
    await page.click('#btn-cerca-aggiornamenti');
    await page.waitForFunction(() => /ultima versione/.test(document.getElementById('toast').textContent), null, { timeout: 8000 })
      .catch(() => {});
    ok('«Cerca aggiornamenti» senza niente di nuovo lo dice, con la versione',
      (await page.textContent('#toast')).includes('Hai già l\'ultima versione (' + attesa + ')'), await page.textContent('#toast'));
    // Al primo avvio con una versione diversa da quella vista l'ultima volta, un
    // avviso dice che l'app si è aggiornata.
    await page.evaluate(() => localStorage.setItem(CHIAVE_VERSIONE_VISTA, 'v1'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => /aggiornata/.test(document.getElementById('toast').textContent), null, { timeout: 8000 })
      .catch(() => {});
    ok('dopo un aggiornamento, all\'avvio un avviso dice la versione nuova',
      (await page.textContent('#toast')).includes('App aggiornata alla versione ' + attesa) &&
      await page.evaluate(() => localStorage.getItem(CHIAVE_VERSIONE_VISTA)) === attesa, await page.textContent('#toast'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(800);
    ok('e non lo ripete all\'avvio dopo', !(await page.textContent('#toast')).includes('aggiornata'));
  }

  // Tornare online: setOffline(false) da solo non basta, perché la pagina se ne
  // accorge un momento dopo — e chi guarda navigator.onLine si fermerebbe prima
  // di provare, facendo passare le verifiche per il motivo sbagliato.
  const tornaOnline = async () => {
    await ctx.setOffline(false);
    await page.waitForFunction(() => navigator.onLine);
    await page.waitForTimeout(250);
  };

  // ── offline ──
  await ctx.setOffline(true);
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  ok('app si apre senza rete', await page.isVisible('#page-home'));
  ok('dati leggibili senza rete', await page.evaluate(() => DB.clienti.length) >= 1);


  // ── L'APP DELL'UFFICIO ──
  // Legge la cartella di Drive come una cartella normale del disco. Qui la
  // cartella è finta: l'API del browser apre una finestra di sistema che un test
  // non può toccare, ed è il motivo per cui tutto il contatto con quell'API sta
  // in un punto solo. Il documento che le diamo in pasto non è inventato — è
  // quello che l'app del cantiere ha prodotto poche righe sopra: se le due app
  // non si capiscono, si vede qui.
  const ctxU = await contestoDelGiro();
  const pagU = await ctxU.newPage();
  const erroriU = [];
  pagU.on('pageerror', e => erroriU.push(String(e)));
  pagU.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource')) erroriU.push('console: ' + m.text());
  });
  pagU.on('dialog', d => d.accept());
  await ctxU.route('**://fonts.googleapis.com/**', r => r.abort());
  await ctxU.route('**://fonts.gstatic.com/**', r => r.abort());
  // Le previsioni della lavagna: Open-Meteo finto, perché il giro non dipenda
  // dalla rete. Dice 70% di pioggia per oggi e i giorni dopo.
  let meteoChieste = 0;
  await ctxU.route('**://geocoding-api.open-meteo.com/**', r => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ results: [{ name: 'Lavis', latitude: 46.14, longitude: 11.11 }] }) }));
  await ctxU.route('**://api.open-meteo.com/**', r => {
    meteoChieste++;
    const giorni = [...Array(16)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() + i);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
    return r.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ daily: { time: giorni, precipitation_probability_max: giorni.map(() => 70) } }) });
  });
  await pagU.goto(BASE + 'ufficio/', { waitUntil: 'load' });
  await pagU.waitForTimeout(400);

  // ── COSA C'È DI NUOVO ──
  // Le modifiche arrivano senza che nessuno le annunci: il service worker
  // aggiorna in sottofondo e al secondo avvio la schermata è diversa. Il pannello
  // è l'annuncio, e si vede **una volta sola per versione**.
  ok('aprendo l\'app la prima volta il pannello delle novità si vede',
    await pagU.isVisible('#novita.aperto'));
  const schermoNovita = await pagU.textContent('#novita');
  ok('e dice cosa c\'è di nuovo, non cosa è cambiato nel codice',
    // l'ultima novità, qualunque sia: legata a una parola, si rompeva a ogni voce nuova
    schermoNovita.includes('Cosa c\'è di nuovo') &&
      schermoNovita.includes(await pagU.evaluate(() => NOVITA[0].titolo)),
    schermoNovita.slice(0, 120));
  // La prima volta in assoluto si mostra solo l'ultima: scaricare addosso tutta
  // la storia a chi apre l'app non è un annuncio, è un muro.
  ok('la prima volta ne mostra una sola, non tutta la storia',
    await pagU.evaluate(() => novitaDaMostrare().length) === 1 &&
    await pagU.evaluate(() => NOVITA.length) > 1,
    await pagU.evaluate(() => NOVITA.length + ' in tutto'));
  // Non si chiude cliccando fuori: un pannello che sparisce per un clic
  // distratto non l'ha letto nessuno.
  await pagU.mouse.click(5, 5);
  ok('un clic fuori non lo chiude', await pagU.isVisible('#novita.aperto'));
  await pagU.click('#novita .principale');
  await pagU.waitForTimeout(100);
  ok('«Ho capito» lo chiude', !await pagU.isVisible('#novita.aperto'));
  ok('e alla stessa versione non torna più',
    await pagU.evaluate(() => { const c = novitaDaMostrare().length; return c === 0 && !mostraNovita(); }));
  // Chiuso, quello che c'era scritto sparirebbe per sempre: la versione in fondo
  // alla barra lo riapre.
  await pagU.click('#versione-app');
  await pagU.waitForTimeout(100);
  ok('e dalla versione in fondo alla barra si rilegge tutto',
    await pagU.isVisible('#novita.aperto') &&
    (await pagU.textContent('#novita')).includes('La lavagna'));
  await pagU.click('#novita .principale');
  await pagU.waitForTimeout(100);
  // Una versione che non si conosce — un salto indietro, una voce tolta — non
  // vuol dire «mostra tutto»: si riparte dall'ultima, come la prima volta.
  ok('una versione sconosciuta non scatena tutta la storia',
    await pagU.evaluate(() => {
      localStorage.setItem(CHIAVE_NOVITA, 'versione-che-non-esiste');
      const quante = novitaDaMostrare().length;
      localStorage.setItem(CHIAVE_NOVITA, VERSIONE_APP);
      return quante;
    }) === 1);
  // Saltando una versione se ne vedono due: è il caso di chi apre l'app ogni
  // tanto, ed è il motivo per cui si tiene un elenco invece di un solo testo.
  ok('saltandone una, al prossimo avvio se ne vedono due',
    await pagU.evaluate(() => {
      localStorage.setItem(CHIAVE_NOVITA, NOVITA[2].versione);
      const quante = novitaDaMostrare().length;
      localStorage.setItem(CHIAVE_NOVITA, VERSIONE_APP);
      return quante;
    }) === 2);
  // La versione dell'app è la novità più recente, non un numero a parte: due
  // numeri da tenere allineati a mano divergono al primo che si dimentica.
  ok('la versione dell\'app è quella della novità più recente',
    await pagU.evaluate(() => VERSIONE_APP === NOVITA[0].versione && VERSIONE_APP !== ''));
  ok('e nessuna versione è ripetuta, o una si mangerebbe l\'altra',
    await pagU.evaluate(() => new Set(NOVITA.map(n => n.versione)).size === NOVITA.length));
  ok('le novità sono in ordine, dalla più recente',
    await pagU.evaluate(() => NOVITA.every((n, i) =>
      i === 0 || NOVITA[i - 1].data >= n.data)),
    await pagU.evaluate(() => NOVITA.map(n => n.data).join(' ')));

  ok('l\'app dell\'ufficio si apre e chiede la cartella',
    (await pagU.textContent('#pagina-arrivi')).includes('Collega la cartella'));

  await pagU.evaluate(() => {
    // Una cartella che sa fare solo quello che l'app le chiede: getFileHandle,
    // getDirectoryHandle, values(), createWritable.
    window.creaCartellaFinta = function (nome) {
      const file = new Map();
      const sotto = new Map();
      return {
        kind: 'directory', name: nome, _file: file, _sotto: sotto,
        async getDirectoryHandle(n, o) {
          if (!sotto.has(n)) {
            if (!o || !o.create) throw new Error('NotFoundError');
            sotto.set(n, window.creaCartellaFinta(n));
          }
          return sotto.get(n);
        },
        async getFileHandle(n, o) {
          if (!file.has(n)) {
            if (!o || !o.create) throw new Error('NotFoundError');
            file.set(n, '');
          }
          return {
            kind: 'file', name: n,
            async getFile() { const t = file.get(n); return { text: async () => t }; },
            async createWritable() { return { async write(t) { file.set(n, t); }, async close() {} }; },
          };
        },
        values() {
          const voci = [...file.keys()].map(n => ({ kind: 'file', name: n }))
            .concat([...sotto.keys()].map(n => ({ kind: 'directory', name: n })));
          return (async function* () { for (const v of voci) yield v; })();
        },
        async removeEntry(n) {
          if (!file.has(n) && !sotto.has(n)) throw new Error('NotFoundError');
          file.delete(n); sotto.delete(n);
        },
        async queryPermission() { return 'granted'; },
        async requestPermission() { return 'granted'; },
      };
    };
    // Mandare per mail passa dalla stampa del PDF e da un pannello che dice quale
    // file allegare: qui si preme «Apri la mail» come farebbe chi lo usa.
    window.confermaPdf = async attesa => {
      await new Promise(r => setTimeout(r, 30));
      // Un cliente senza mail: la si scrive, come farebbe chi manda.
      if (window.__mailScritta) {
        window.__mailChiesta = document.getElementById('pannello-posta').textContent;
        __mailScritta(window.__mailDaScrivere || 'cliente@esempio.it');
        await new Promise(r => setTimeout(r, 30));
      }
      window.__pdfDetto = document.getElementById('pannello-posta').textContent;
      if (window.__pdfSalvato) document.querySelector('#pannello-posta button.principale').click();
      return attesa;
    };
  });

  await pagU.evaluate(async ([d, ril]) => {
    window.RADICE = window.creaCartellaFinta('GiardinoApp');
    const arrivi = await window.RADICE.getDirectoryHandle('rapportini', { create: true });
    await scriviTesto(arrivi, nomeFileRapportino(d), JSON.stringify(d));
    // Drive a metà sincronizzazione lascia file troncati, e nella cartella può
    // finirci dentro qualcosa che non è un rapportino.
    await scriviTesto(arrivi, 'a-troncato.json', '{"tipo":"rapportino","id":"abc"');
    await scriviTesto(arrivi, 'b-altro.json', '{"tipo":"listaspesa"}');
    // E il rilievo, che è quello vero prodotto dal telefono qualche riga sopra:
    // se le due app non si capiscono su questo documento, si vede qui.
    const rilievi = await window.RADICE.getDirectoryHandle('rilievi', { create: true });
    await scriviTesto(rilievi, nomeFileRilievo(ril), JSON.stringify(ril));
    await scriviTesto(rilievi, 'z-troncato.json', '{"tipo":"rilievo","id":"xyz"');
    await usaCartella(window.RADICE);
  }, [doc, docRilievo]);
  await pagU.waitForTimeout(200);

  ok('il rapportino del cantiere arriva in ufficio',
    await pagU.evaluate(() => ARRIVI.length) === 1);
  ok('i file illeggibili si vedono invece di sparire',
    await pagU.evaluate(() => ILLEGGIBILI.length) === 3,
    await pagU.evaluate(() => ILLEGGIBILI.map(f => f.nome).join(', ')));
  ok('l\'elenco in arrivo li dice a schermo',
    (await pagU.textContent('#pagina-arrivi')).includes('non leggibili'));
  ok('il cliente si legge senza avere l\'anagrafica',
    (await pagU.textContent('#pagina-arrivi')).includes('Mario Rossi'));

  // il listino dell'ufficio è l'unico che conta: quello del cantiere è un'idea
  const prezzoApplicato = await pagU.evaluate(() => {
    const manodopera = ARRIVI[0].doc.righe.find(r => r.chiave === 'manodopera');
    importaVoce(manodopera.voceID, 'Manodopera', 'h');
    modificaVoce(manodopera.voceID, 'prezzo', '35');
    apriLavoro(ARRIVI[0].doc.id);
    return LAVORO.righe.find(r => r.chiave === 'manodopera').prezzo;
  });
  ok('il listino dell\'ufficio vince sul prezzo proposto dal cantiere', prezzoApplicato === 35);
  ok('la schermata del lavoro mostra le ore del cantiere',
    (await pagU.textContent('#pagina-lavoro')).includes('8,00 h'));
  ok('e sotto la fascia cosa si è fatto in quelle ore',
    (await pagU.textContent('#pagina-lavoro')).includes('Potatura siepe lato strada'));

  // Il giorno accanto agli orari: in ufficio si guarda la riga, non la testata.
  const giornoFascia = await pagU.evaluate(() => ({ atteso: giornoDellaSettimana(LAVORO.doc.data),
    riga: document.querySelector('#pagina-lavoro table.elenco tr').textContent }));
  ok('ogni fascia porta il giorno davanti all\'orario',
    !!giornoFascia.atteso && /^(Lun|Mar|Mer|Gio|Ven|Sab|Dom) \d{2}\/\d{2}\/\d{4}$/.test(giornoFascia.atteso) &&
    giornoFascia.riga.startsWith(giornoFascia.atteso), JSON.stringify(giornoFascia));
  // Un lavoro di più giorni: ogni fascia col suo, e quelle dei rapportini di prima
  // col giorno della visita.
  ok('ogni fascia col suo giorno, e senza quello della visita',
    await pagU.evaluate(() => {
      const html = righeFasce([{ data: '2026-09-22', inizio: '08:00', fine: '12:00', persone: 2, ore: 8 },
        { inizio: '13:00', fine: '15:00', persone: 1, ore: 2 }], '2026-09-23');
      return html.includes('Mar 22/09/2026') && html.includes('Mer 23/09/2026');
    }));
  const conto = await pagU.evaluate(() => totaleConteggio(LAVORO.righe));
  ok('il totale somma le righe complete', conto.totale > 0, JSON.stringify(conto));
  ok('e dice quante ne ha lasciate fuori', conto.escluse >= 1, JSON.stringify(conto));
  ok('l\'avvertenza sul totale incompleto è a schermo',
    (await pagU.textContent('#pagina-lavoro')).includes('fuori dal totale'));

  // ── il prezzo per prodotto ──
  // «Concime» è una categoria, «Nitrophoska» è quello che hai comprato: due
  // concimi diversi costano diverso, e con la sola voce generica si fatturavano
  // uguale. La voce resta la rete per chi non ha ancora un prezzo suo.
  const perProdotto = await pagU.evaluate(() => {
    const doc = ARRIVI[0] ? ARRIVI[0].doc : LAVORO.doc;
    const op = doc.operazioni.find(o => o.prodottoID);
    const riga = op && doc.righe.find(r => r.chiave === op.id);
    // Senza la giunzione le verifiche devono fallire e dirlo, non far morire il
    // giro con un errore che non spiega niente.
    if (!op || !riga) return { monco: true, soloVoce: {}, prezzo: null, voce: '', nome: '', id: '' };
    // Prima: solo la voce generica.
    importaVoce(riga.voceID, 'Concime', 'kg');
    modificaVoce(riga.voceID, 'prezzo', '2');
    apriLavoro(doc.id);
    const conVoce = LAVORO.righe.find(r => r.chiave === op.id);
    const soloVoce = { prezzo: conVoce.prezzo, prodotto: conVoce.prodotto, voce: conVoce.voce };
    // Poi: il prodotto ha il suo.
    aggiungiProdotto(op.prodottoID, op.prodotto, 'concime');
    modificaProdotto(op.prodottoID, 'prezzo', '3,5');
    apriLavoro(doc.id);
    const conProdotto = LAVORO.righe.find(r => r.chiave === op.id);
    return { soloVoce, prezzo: conProdotto.prezzo, prodotto: conProdotto.prodotto,
      voce: conProdotto.voce, nome: op.prodotto, id: op.prodottoID };
  });
  ok('la riga del conto si aggancia alla sua operazione',
    !perProdotto.monco, 'manca la giunzione fra riga e operazione');
  ok('senza prezzo suo, il prodotto prende quello della voce generica',
    perProdotto.soloVoce.prezzo === 2, JSON.stringify(perProdotto.soloVoce));
  ok('ma la riga dice già di quale prodotto si tratta',
    perProdotto.soloVoce.prodotto === 'Nitrophoska', perProdotto.soloVoce.prodotto);
  ok('col suo prezzo in listino, il prodotto vince sulla voce',
    perProdotto.prezzo === 3.5, String(perProdotto.prezzo));
  // La voce resta quella generica: il nome commerciale non deve finire sul
  // foglio che esce, e il foglio stampa `voce`.
  ok('e la voce resta generica, perché è quella che va al cliente',
    perProdotto.voce === 'Concime', perProdotto.voce);
  ok('in ufficio invece si legge voce e prodotto insieme',
    (await pagU.textContent('#pagina-lavoro')).includes('Concime — Nitrophoska'));

  // I fitosanitari si fatturano a corpo: nell'elenco valgono 1, e i litri
  // restano sull'operazione dove servono al registro dei trattamenti.
  ok('un prodotto a corpo si conta una volta, non a misura',
    await pagU.evaluate(id => {
      if (!id) return false;
      const doc = ARRIVI[0] ? ARRIVI[0].doc : LAVORO.doc;
      prodottoACorpo(id, true);
      apriLavoro(doc.id);
      const r = LAVORO.righe.find(x => x.prodottoID === id);
      const op = doc.operazioni.find(o => o.prodottoID === id);
      prodottoACorpo(id, false);
      apriLavoro(doc.id);
      return r.quantita === 1 && r.unita === '' && op.quantita !== 1;
    }, perProdotto.id));

  // Stessa regola dell'anagrafica: arrivano i nuovi, i prezzi già messi restano.
  ok('importando i prodotti dal telefono i prezzi già messi non si perdono',
    await pagU.evaluate(async (dati) => {
      await scriviTesto(window.RADICE, 'prodotti-dal-telefono.json', JSON.stringify(dati));
      if (!dati.prodotti[0].id || !prodottoInListino(dati.prodotti[0].id)) return false;
      const prima = prodottoInListino(dati.prodotti[0].id).prezzo;
      await importaProdotti();
      const dopo = prodottoInListino(dati.prodotti[0].id);
      return dopo.prezzo === prima && LISTINO.prodotti.some(p => p.prodottoID === 'nuovo-1');
    }, { tipo: 'prodotti', versione: 1, prodotti: [
      { id: perProdotto.id, genere: 'concime', nome: perProdotto.nome },
      { id: 'nuovo-1', genere: 'semente', nome: 'Loietto da rigenerazione' },
    ] }));
  ok('e quelli nuovi entrano senza prezzo, da mettere',
    await pagU.evaluate(() => !!prodottoInListino('nuovo-1') && prodottoInListino('nuovo-1').prezzo === ''));
  // importaProdotti scrive il listino su file: qui lo rimetto «da salvare»
  // com'era, o la prova più avanti non troverebbe più niente da salvare.
  await pagU.evaluate(() => { LISTINO_DA_SALVARE = true; });

  // un prezzo scritto a mano è una decisione, e non va risovrascritta
  await pagU.evaluate(() => {
    const i = LAVORO.righe.findIndex(r => r.chiave === 'manodopera');
    modificaRiga(i, 'prezzo', '40');
  });
  ok('un prezzo scritto a mano si segna come tale',
    await pagU.evaluate(() => LAVORO.righe.find(r => r.chiave === 'manodopera').manuale) === true);
  ok('l\'importo della riga si aggiorna senza ridisegnare la tabella',
    (await pagU.textContent('#pagina-lavoro')).includes('320,00 €'));

  await pagU.evaluate(() => archivia());
  await pagU.waitForTimeout(200);
  ok('archiviato, il lavoro esce dall\'elenco in arrivo',
    await pagU.evaluate(() => ARRIVI.length) === 0);
  ok('e compare in archivio', await pagU.evaluate(() => ARCHIVIO.length) === 1);
  const annoLavoro = String(doc.data).slice(0, 4);
  ok('l\'archivio è un file nella cartella di Drive, non nel browser',
    await pagU.evaluate(async a => {
      const archivio = await window.RADICE.getDirectoryHandle('archivio');
      return (await elencaFile(await archivio.getDirectoryHandle(a))).length;
    }, annoLavoro) === 1);
  // Il file deve raccontare il lavoro da solo anche fra due anni, senza il
  // telefono e senza la cartella degli arrivi.
  ok('il rapportino viaggia dentro il lavoro archiviato',
    await pagU.evaluate(() => !!ARCHIVIO[0].rapportino && ARCHIVIO[0].rapportino.operazioni.length > 0));
  ok('il totale archiviato è quello corretto a mano',
    await pagU.evaluate(() => ARCHIVIO[0].righe.find(r => r.chiave === 'manodopera').prezzo) == 40);

  // ── la stessa visita corretta e rimandata ──
  const revisioneCorretta = (Number(doc.revisione) || 1) + 1;
  await pagU.evaluate(async ({ d, rev }) => {
    const arrivi = await window.RADICE.getDirectoryHandle('rapportini');
    await scriviTesto(arrivi, nomeFileRapportino(d), JSON.stringify({ ...d, revisione: rev, note: 'ore corrette' }));
    await ricarica();
    disegna();
  }, { d: doc, rev: revisioneCorretta });
  ok('una revisione più recente torna fra i lavori da rivedere',
    await pagU.evaluate(() => ARRIVI.length === 1 && ARRIVI[0].corretto === true));
  ok('e si vede che è una correzione',
    (await pagU.textContent('#pagina-arrivi')).includes('corretto'));
  ok('il prezzo messo a mano sopravvive alla correzione',
    await pagU.evaluate(() => {
      apriLavoro(ARRIVI[0].doc.id);
      return LAVORO.righe.find(r => r.chiave === 'manodopera').prezzo;
    }) == 40);

  await pagU.evaluate(() => archivia());
  await pagU.waitForTimeout(200);
  // Due file con lo stesso lavoro dentro sono il modo migliore per fatturarlo
  // due volte: la revisione nuova riscrive quella vecchia.
  ok('la correzione riscrive il file, non ne affianca un secondo',
    await pagU.evaluate(async a => {
      const archivio = await window.RADICE.getDirectoryHandle('archivio');
      return (await elencaFile(await archivio.getDirectoryHandle(a))).length;
    }, annoLavoro) === 1);
  ok('in archivio resta un solo lavoro', await pagU.evaluate(() => ARCHIVIO.length) === 1);
  ok('con la revisione aggiornata',
    await pagU.evaluate(() => ARCHIVIO[0].revisione) === revisioneCorretta);

  // ── fatturato, e il listino che resta scritto ──
  await pagU.evaluate(() => cambiaStato(ARCHIVIO[0].id, 'fatturato'));
  await pagU.waitForTimeout(150);
  // Il nome del file nasce da data e cliente: se sul telefono il cliente viene
  // rinominato, la revisione nuova cadrebbe in un file diverso e lo stesso lavoro
  // starebbe in archivio due volte — pronto per essere fatturato due volte.
  await pagU.evaluate(async ({ d, rev }) => {
    const arrivi = await window.RADICE.getDirectoryHandle('rapportini');
    const corretto = { ...d, revisione: rev, cliente: { ...d.cliente, nome: 'Mario Rossi Junior' } };
    await scriviTesto(arrivi, nomeFileRapportino(corretto), JSON.stringify(corretto));
    await ricarica();
    apriLavoro(d.id);
    await archivia();
  }, { d: doc, rev: revisioneCorretta + 1 });
  await pagU.waitForTimeout(200);
  ok('un cliente rinominato non crea un secondo file per lo stesso lavoro',
    await pagU.evaluate(async a => {
      const archivio = await window.RADICE.getDirectoryHandle('archivio');
      return (await elencaFile(await archivio.getDirectoryHandle(a))).length;
    }, annoLavoro) === 1, 'file in archivio');
  ok('e in archivio il lavoro resta uno', await pagU.evaluate(() => ARCHIVIO.length) === 1);

  ok('lo stato fatturato finisce sul file, non solo a schermo',
    await pagU.evaluate(async () => { await ricarica(); return ARCHIVIO[0].stato; }) === 'fatturato');

  // Un prezzo appena battuto e non ancora salvato non deve sparire perché
  // qualcuno ha premuto Ricontrolla: la rilettura della cartella lo rispetta.
  ok('le modifiche al listino non salvate sopravvivono a una rilettura',
    await pagU.evaluate(async () => {
      await ricarica();
      const v = LISTINO.voci.find(x => String(x.prezzo) === '35');
      return !!v && LISTINO_DA_SALVARE === true;
    }));
  await pagU.evaluate(() => salvaListino());
  await pagU.waitForTimeout(150);
  ok('il listino si rilegge dalla cartella dopo il salvataggio',
    await pagU.evaluate(async () => {
      await ricarica();
      return LISTINO.voci.length >= 1 && LISTINO_DA_SALVARE === false;
    }));
  ok('le voci viste nei rapportini e non in listino si possono importare',
    await pagU.evaluate(() => vociMancanti().length) >= 1);

  // ── il foglio che va al cliente ──
  await pagU.evaluate(() => {
    vaiA('impostazioni');
    modificaImpostazione('azienda', 'Giardini Prova');
    modificaImpostazione('piva', '01234567890');
  });
  ok('il cartello delle impostazioni non salvate si accende',
    await pagU.isVisible('#impostazioni-da-salvare'));
  ok('le impostazioni non salvate sopravvivono a una rilettura',
    await pagU.evaluate(async () => { await ricarica(); return IMPOSTAZIONI.azienda; }) === 'Giardini Prova');
  await pagU.evaluate(() => salvaImpostazioni());
  await pagU.waitForTimeout(150);
  ok('l\'intestazione si rilegge dal file della cartella',
    await pagU.evaluate(async () => { await ricarica(); return IMPOSTAZIONI.piva; }) === '01234567890');

  const foglio = await pagU.evaluate(() => {
    window.print = () => {};  // in headless non c'è un dialogo di stampa da aprire
    stampaConto('archivio', ARCHIVIO[0].id);
    return { html: document.getElementById('foglio').innerHTML, titolo: document.title };
  });
  ok('il foglio porta l\'intestazione dell\'azienda', foglio.html.includes('Giardini Prova'));
  ok('e il cliente a cui va consegnato', foglio.html.includes('Mario Rossi'));
  // I prezzi del listino sono IVA inclusa: un importo su un foglio che esce senza
  // dirlo è un'ambiguità che qualcuno paga.
  ok('il totale dice che l\'IVA è inclusa', foglio.html.includes('IVA inclusa'));
  ok('una voce senza prezzo stampa «da definire», non uno spazio bianco',
    foglio.html.includes('da definire'));
  // Ore e operazioni restano in ufficio: al cliente va il conto.
  ok('il foglio non porta le operazioni agronomiche', !foglio.html.includes('Nitrophoska'));
  ok('né quello che si è scritto sulle fasce, che resta in ufficio', !foglio.html.includes('Potatura siepe lato strada'));
  ok('il nome che Chrome proporrà per il PDF parla di conto e cliente',
    /^Conto \d{4}-\d{2}-\d{2} Mario Rossi/.test(foglio.titolo), foglio.titolo);
  // Data, titolo e indirizzo dell'app li stampa Chrome nel margine della pagina:
  // a margine zero non ha dove metterli. Il bianco lo rimettono le fasce della
  // tabella, che si ripetono a ogni pagina.
  const margini = await pagU.evaluate(() => {
    // solo i fogli dell'app: quello dei caratteri di Google non si lascia leggere
    const regole = [...document.styleSheets].filter(f => !f.href).flatMap(f => [...f.cssRules])
      .filter(r => r.media && /print/.test(r.media.mediaText)).flatMap(r => [...r.cssRules]);
    const pagina = regole.find(r => r.type === CSSRule.PAGE_RULE);
    const foglio = document.getElementById('foglio');
    return { margine: pagina && pagina.style.margin,
      fasce: !!foglio.querySelector(':scope > table.foglio-pagina > thead') && !!foglio.querySelector(':scope > table.foglio-pagina > tfoot') };
  });
  ok('in stampa la pagina non ha margine, così Chrome non ci scrive data e indirizzo',
    /^0(px)?$/.test(margini.margine || ''), JSON.stringify(margini));
  ok('e il margine bianco lo danno le fasce che si ripetono a ogni pagina', margini.fasce);
  // Visto davvero, in stampa: la classe della tabella si chiamava «pagina», come
  // le schermate dell'app che stanno nascoste, e il foglio usciva bianco.
  await pagU.emulateMedia({ media: 'print' });
  const inStampa = await pagU.evaluate(() => ({
    foglio: document.getElementById('foglio').getBoundingClientRect().height,
    novita: getComputedStyle(document.getElementById('novita')).display }));
  await pagU.emulateMedia({ media: 'screen' });
  ok('in stampa il foglio si vede, e il pannello delle novità no',
    inStampa.foglio > 200 && inStampa.novita === 'none', JSON.stringify(inStampa));
  ok('il foglio non si vede a schermo: esiste solo per la stampa',
    !(await pagU.isVisible('#foglio')));
  // Sulla carta intestata i dati dell'azienda ci sono già: stampati sopra si
  // sovrapporrebbero al logo. Il resto del foglio resta quello di sempre.
  const senza = await pagU.evaluate(() => {
    stampaConto('archivio', ARCHIVIO[0].id, true);
    return document.getElementById('foglio').innerHTML;
  });
  ok('stampando senza intestazione i dati dell\'azienda non ci sono',
    !senza.includes('Giardini Prova') && !senza.includes('01234567890'));
  ok('ma il conto, il cliente e il totale sì',
    senza.includes('Conto dei lavori') && senza.includes('Mario Rossi') && senza.includes('IVA inclusa'));
  ok('anche in archivio le fasce dicono il giorno',
    await pagU.evaluate(() => { apriArchiviato(ARCHIVIO[0].id);
      const l = ARCHIVIO[0];
      return !!l.rapportino && document.body.innerHTML.includes(giornoDellaSettimana(l.rapportino.data || l.data)); }));
  ok('la pagina del lavoro archiviato ha il bottone senza intestazione',
    await pagU.evaluate(() => { apriArchiviato(ARCHIVIO[0].id);
      return document.body.innerHTML.includes('Stampa senza intestazione'); }));
  // ── la lavagna ──
  // Non è un calendario: è quello che in ufficio si tiene a matita. Le prove non
  // passano dal trascinamento del mouse ma dalla funzione che il rilascio chiama:
  // è lì che stanno le regole, e il trascinamento è solo il modo di invocarla.
  const settimana = await pagU.evaluate(() => {
    vaiA('lavagna');
    SETTIMANA = lunediDi(new Date('2026-09-21T12:00:00'));
    disegnaLavagna();
    return document.querySelector('#pagina-lavagna .settimana-num').textContent;
  });
  ok('la settimana ISO è quella giusta', settimana === 'Settimana 39', settimana);
  ok('la settimana ha sei giorni, non sette',
    await pagU.locator('#pagina-lavagna .giorno').count() === 6);
  ok('il sabato è a disposizione, non una giornata come le altre',
    (await pagU.textContent('#pagina-lavagna .giorno.sabato')).includes('a disposizione'));
  ok('ogni giorno è spezzato in mattina e pomeriggio',
    await pagU.locator('#pagina-lavagna .giorno').first().locator('.mezza').count() === 2);

  // Un lavoro messo in coda a mano, per le prove che seguono: le prenotazioni dal
  // cantiere hanno il loro giro più avanti.
  const messoAMano = await pagU.evaluate(async () => {
    apriModuloLavoro();
    document.getElementById('n-cliente').value = 'Mario Rossi Junior';
    document.getElementById('n-note').value = 'Potatura siepe di lauro';
    document.getElementById('n-ore').value = '4';
    document.getElementById('n-settimana').value = '2026-09-23';
    await salvaModuloLavoro();
    return LAVAGNA.lavori.length;
  });
  ok('un lavoro aggiunto a mano entra in coda', messoAMano === 1);
  // Guardando la coda la domanda è anche «da quanto aspetta».
  ok('col giorno in cui è stato inserito',
    await pagU.evaluate(() => LAVAGNA.lavori[0].inserito === isoData(new Date())),
    await pagU.evaluate(() => LAVAGNA.lavori[0].inserito));
  ok('e il cartellino lo dice',
    await pagU.evaluate(() => { disegnaLavagna(); const oggi = new Date();
      return document.querySelector('#pagina-lavagna .coda').textContent.includes('aggiunto in ufficio il ' +
        String(oggi.getDate()).padStart(2, '0') + '/' + String(oggi.getMonth() + 1).padStart(2, '0')); }));
  // Si sceglie un giorno e conta la sua settimana: il mercoledì 23 sta nella
  // settimana che apre lunedì 21.
  ok('col giorno scelto agganciato alla sua settimana',
    await pagU.evaluate(() => LAVAGNA.lavori[0].settimana) === '2026-09-21',
    await pagU.evaluate(() => LAVAGNA.lavori[0].settimana));
  ok('e scritta sul cartellino sempre nello stesso modo',
    await pagU.evaluate(() => etichettaSettimana(LAVAGNA.lavori[0].settimana)) === 'dal 21/09 · settimana 39',
    await pagU.evaluate(() => etichettaSettimana(LAVAGNA.lavori[0].settimana)));

  // ── dalla coda alla settimana: a matita ──
  const idLavoro = await pagU.evaluate(() => LAVAGNA.lavori[0].id);
  await pagU.evaluate(async id => spostaLavoro(id, '2026-09-22', 'pomeriggio'), idLavoro);
  await pagU.waitForTimeout(150);
  ok('trascinato in una mezza giornata diventa a matita',
    await pagU.evaluate(() => LAVAGNA.lavori[0].stato) === 'matita');
  ok('e si vede nel pomeriggio di quel giorno',
    await pagU.evaluate(() => LAVAGNA.lavori[0].giorno + ' ' + LAVAGNA.lavori[0].mezza) === '2026-09-22 pomeriggio');
  ok('la lavagna si è salvata da sola, senza un bottone',
    await pagU.evaluate(async () => {
      const l = JSON.parse(await leggiTesto(window.RADICE, 'lavagna.json'));
      return l.lavori[0].stato === 'matita' && l.lavori[0].giorno === '2026-09-22';
    }));

  // ── un tocco e il cliente ha confermato ──
  await pagU.evaluate(id => cambiaPenna(id), idLavoro);
  await pagU.waitForTimeout(120);
  ok('un clic sul cartellino lo segna confermato',
    await pagU.evaluate(() => LAVAGNA.lavori[0].stato) === 'confermato');
  ok('confermato si vede evidenziato, come sul foglio in ufficio',
    (await pagU.evaluate(() => { disegnaLavagna(); return document.getElementById('pagina-lavagna').innerHTML; }))
      .includes('cartellino confermato'));

  // ── la spunta: fatto, eseguito ──
  // Fatto è un interruttore sopra matita/confermato, non un terzo stato: così
  // togliendo la spunta il lavoro ritrova da sé dov'era, senza che nessuno debba
  // ricordarselo. E «confermato» continua a voler dire che il cliente lo sa.
  const spuntato = await pagU.evaluate(async id => {
    await spuntaFatto(id);
    const l = LAVAGNA.lavori.find(x => x.id === id);
    disegnaLavagna();
    return { fatto: l.fatto, stato: l.stato,
      html: document.getElementById('pagina-lavagna').innerHTML };
  }, idLavoro);
  ok('la spunta segna il lavoro come fatto', spuntato.fatto === true);
  ok('e non cancella se era a matita o confermato', spuntato.stato === 'confermato', spuntato.stato);
  ok('il cartellino diventa blu', spuntato.html.includes('cartellino confermato fatto'));
  ok('e lo dice anche a parole, non solo col colore',
    spuntato.html.includes('stato-cart">fatto'));
  // Spostare una cosa già avvenuta non vuol dire niente: prima si toglie la spunta.
  ok('un lavoro fatto non si trascina', spuntato.html.includes('draggable="false"'));

  const ritornato = await pagU.evaluate(async id => {
    // Il clic sul cartellino non deve fare niente finché è fatto.
    await cambiaPenna(id);
    const dopoClic = LAVAGNA.lavori.find(x => x.id === id).stato;
    await spuntaFatto(id);
    const l = LAVAGNA.lavori.find(x => x.id === id);
    const suFile = JSON.parse(await leggiTesto(window.RADICE, 'lavagna.json'))
      .lavori.find(x => x.id === id);
    return { dopoClic, fatto: l.fatto, stato: l.stato, suFileFatto: suFile.fatto };
  }, idLavoro);
  ok('finché è fatto il clic non lo rimette a matita', ritornato.dopoClic === 'confermato');
  ok('togliendo la spunta torna confermato, com\'era', 
    ritornato.fatto === false && ritornato.stato === 'confermato', JSON.stringify(ritornato));
  ok('e la spunta finisce su file, non solo a schermo', ritornato.suFileFatto === false);
  // Scriverla non basta: va anche riletta. Senza il campo in sistemaLavoro la
  // spunta spariva al primo Ricontrolla, e nessuno se ne accorgeva.
  ok('e si rilegge dalla cartella, invece di sparire al Ricontrolla',
    await pagU.evaluate(async id => {
      await spuntaFatto(id);
      await ricarica();
      const l = LAVAGNA.lavori.find(x => x.id === id);
      const tornato = !!(l && l.fatto);
      await spuntaFatto(id);   // rimesso com'era per le prove che seguono
      return tornato;
    }, idLavoro));

  // ── le colonne non si pestano i piedi ──
  // La colonna del giorno si dimensionava sul contenuto e sbordava su quella
  // dopo: le ore della mattina finivano sopra il «MATTINA» del giorno accanto.
  // Si vedeva solo a occhio, quindi qui si misura. Da quando la coda sta sotto,
  // a 1280 i giorni hanno tutta la larghezza e non sono più stretti: la prova si
  // fa su una finestra più piccola, o non proverebbe niente.
  await pagU.setViewportSize({ width: 1050, height: 800 });
  const sbordo = await pagU.evaluate(() => {
    // Un cartellino con dentro del testo vero, in una colonna stretta: su una
    // lavagna quasi vuota lo sbordo non si manifesta e la prova non prova niente.
    const finto = sistemaLavoro({ cliente: 'Amministrazione Condominio Tigli',
      luogo: 'Trento', note: 'Siepe perimetrale e potatura del grande tiglio', ore: 6,
      giorno: LAVAGNA.lavori.find(l => l.giorno).giorno, mezza: 'pomeriggio', stato: 'confermato' });
    LAVAGNA.lavori.push(finto);
    disegnaLavagna();
    const fuori = Math.max(0, ...[...document.querySelectorAll('#pagina-lavagna .giorno')].map(g => {
      const b = g.getBoundingClientRect();
      return Math.max(0, ...[...g.querySelectorAll('*')].map(e => e.getBoundingClientRect().right - b.right));
    }));
    const larga = document.querySelector('#pagina-lavagna .giorno').getBoundingClientRect().width;
    LAVAGNA.lavori = LAVAGNA.lavori.filter(l => l !== finto);
    disegnaLavagna();
    return { fuori, larga: Math.round(larga) };
  });
  ok('nessuna colonna sborda su quella accanto',
    Math.round(sbordo.fuori) === 0, sbordo.fuori + 'px, colonna ' + sbordo.larga + 'px');
  ok('e la prova è stata fatta su colonne davvero strette',
    sbordo.larga < 130, sbordo.larga + 'px');
  await pagU.setViewportSize({ width: 1280, height: 720 });

  // ── niente si muove da solo cambiando settimana ──
  await pagU.evaluate(() => { cambiaSettimana(1); });
  ok('cambiando settimana il cartellino non si porta dietro',
    !(await pagU.textContent('#pagina-lavagna .giorni')).includes('Mario Rossi'));
  ok('e il lavoro è rimasto sulla sua data, non su una casella',
    await pagU.evaluate(() => LAVAGNA.lavori[0].giorno) === '2026-09-22');
  await pagU.evaluate(() => { cambiaSettimana(-1); });
  ok('tornando indietro è ancora lì',
    (await pagU.textContent('#pagina-lavagna .giorni')).includes('Mario Rossi'));

  // ── il lavoro si allarga a mano, mezza giornata per volta ──
  // La larghezza la decide chi pianifica, non la stima ore: dedurla legava la
  // lavagna a un numero messo a occhio.
  await pagU.evaluate(async id => {
    const l = LAVAGNA.lavori.find(x => x.id === id);
    l.ore = 20;
    await spostaLavoro(id, '2026-09-25', 'mattina');   // venerdì mattina
  }, idLavoro);
  await pagU.waitForTimeout(150);
  ok('venti ore in una mezza giornata restano dove le metti',
    await pagU.evaluate(() => copertura(LAVAGNA.lavori[0]).length) === 1);
  await pagU.evaluate(async id => { await allarga(id); await allarga(id); }, idLavoro);
  await pagU.waitForTimeout(150);
  const spalmato = await pagU.evaluate(() => copertura(LAVAGNA.lavori[0]));
  ok('due tocchi su + lo allargano di due mezze giornate', spalmato.length === 3,
    JSON.stringify(spalmato));
  ok('e il − lo stringe di nuovo', await pagU.evaluate(async id => {
    await stringi(id);
    const largo = copertura(LAVAGNA.lavori[0]).length;
    await allarga(id);
    return largo;
  }, idLavoro) === 2);
  ok('sotto una mezza giornata non si scende', await pagU.evaluate(async id => {
    const l = LAVAGNA.lavori.find(x => x.id === id);
    const prima = l.mezze;
    l.mezze = 1;
    await stringi(id);
    const dopo = l.mezze;
    l.mezze = prima;
    return dopo === 1;
  }, idLavoro));
  // La domenica non si lavora. Va provato con un lavoro che ci arriva davvero:
  // partendo dal venerdì con tre mezze giornate si finisce il sabato, e la prova
  // passerebbe senza aver verificato niente.
  const oltreDomenica = await pagU.evaluate(async id => {
    const l = LAVAGNA.lavori.find(x => x.id === id);
    l.ore = 24;
    l.mezze = 3;
    await spostaLavoro(id, '2026-09-26', 'mattina');   // sabato mattina
    return copertura(l);
  }, idLavoro);
  ok('un lavoro che sfora il sabato salta la domenica',
    oltreDomenica.length === 3 && !oltreDomenica.some(x => x.giorno === '2026-09-27'),
    JSON.stringify(oltreDomenica));
  ok('e riprende il lunedì',
    oltreDomenica[2].giorno === '2026-09-28' && oltreDomenica[2].mezza === 'mattina',
    JSON.stringify(oltreDomenica));
  ok('quando sfora la settimana mostrata, il cartellino lo dice',
    (await pagU.evaluate(() => { disegnaLavagna(); return document.getElementById('pagina-lavagna').innerHTML; }))
      .includes('continua la settimana prossima'));

  // rimesso dove stava, per le prove che seguono
  await pagU.evaluate(async id => {
    const l = LAVAGNA.lavori.find(x => x.id === id);
    l.ore = 20;
    l.mezze = 3;
    await spostaLavoro(id, '2026-09-25', 'mattina');
  }, idLavoro);
  // Le ore seguono la larghezza, non il contrario: sono un'indicazione per chi
  // guarda la colonna, non un vincolo sulla pianificazione.
  ok('le ore si spalmano sulle mezze giornate che occupa',
    await pagU.evaluate(() => [
      oreNellaMezza(LAVAGNA.lavori[0], '2026-09-25', 'mattina'),
      oreNellaMezza(LAVAGNA.lavori[0], '2026-09-25', 'pomeriggio'),
      oreNellaMezza(LAVAGNA.lavori[0], '2026-09-26', 'mattina'),
    ].join('|')) === '6.67|6.67|6.67');

  // ── rimetterlo in coda lo fa slittare, e lo dice ──
  // La sua settimana torna quella mostrata: un lavoro previsto per marzo non
  // comparirebbe in coda a settembre, ed è proprio la regola che vogliamo.
  await pagU.evaluate(async id => {
    LAVAGNA.lavori.find(x => x.id === id).settimana = '2026-09-21';
    await spostaLavoro(id, '', '');
  }, idLavoro);
  await pagU.waitForTimeout(150);
  ok('tornato in coda, il lavoro è segnato come slittato',
    await pagU.evaluate(() => LAVAGNA.lavori[0].stato === 'lista' && LAVAGNA.lavori[0].rimandato === true));
  ok('e la coda lo dice a schermo',
    (await pagU.textContent('#pagina-lavagna')).includes('slittat'));

  // ── quello che è per più avanti non sta in mezzo ai piedi ──
  // Settimana dopo settimana la colonna diventava un elenco di cose che non si
  // potevano ancora toccare. Ora si vede quello che è ora di pianificare.
  const codaFiltrata = await pagU.evaluate(() => {
    SETTIMANA = lunediDi(new Date('2026-09-21T12:00:00'));
    MOSTRA_FUTURI = false;
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Per adesso', settimana: '2026-09-21', stato: 'lista' }));
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Per fra un mese', settimana: '2026-10-19', stato: 'lista' }));
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Senza settimana', stato: 'lista' }));
    disegnaLavagna();
    return document.querySelector('#pagina-lavagna .coda').innerHTML;
  });
  ok('quello della settimana mostrata si vede', codaFiltrata.includes('Per adesso'));
  // Senza settimana non ha un momento suo: quindi è adesso.
  ok('e anche quello senza settimana', codaFiltrata.includes('Senza settimana'));
  ok('quello di fra un mese no', !codaFiltrata.includes('Per fra un mese'));
  // Il pallino nella barra conta quello che la colonna mostra: se contasse
  // anche quello nascosto, uno dei due mentirebbe.
  ok('e il pallino conta quello che la colonna mostra',
    await pagU.evaluate(() => daPianificareOra().length ===
      document.querySelectorAll('#pagina-lavagna .coda-lista .cartellino').length));
  // Nascondere senza dire quanto, e senza un modo per guardarlo, è il tipo di
  // aiuto che fa perdere un lavoro.
  ok('ma la colonna dice quanti ne sta tenendo da parte',
    /\d+ lavor[oi] (è|sono) per (una settimana dopo|le settimane dopo)/.test(codaFiltrata), codaFiltrata.slice(0, 300));
  ok('e si possono guardare lo stesso',
    (await pagU.evaluate(() => { mostraFuturi(); return document.querySelector('#pagina-lavagna .coda').innerHTML; }))
      .includes('Per fra un mese'));
  // Spostandosi avanti con le frecce compare da solo: la settimana mostrata è
  // quella che decide, non l'oggi.
  ok('e passando a quella settimana compare da solo',
    await pagU.evaluate(() => {
      mostraFuturi();   // rimesso com'era
      SETTIMANA = lunediDi(new Date('2026-10-19T12:00:00'));
      disegnaLavagna();
      return document.querySelector('#pagina-lavagna .coda').innerHTML.includes('Per fra un mese');
    }));
  await pagU.evaluate(() => {
    LAVAGNA.lavori = LAVAGNA.lavori.filter(l => !['Per adesso', 'Per fra un mese', 'Senza settimana'].includes(l.cliente));
    SETTIMANA = lunediDi(new Date('2026-09-21T12:00:00'));
    disegnaLavagna();
  });

  // ── l'ordine della coda: chi scade prima, e i bloccati in fondo ──
  // Uno slittato non passa più davanti per il fatto di essere slittato: la griglia
  // si legge come una priorità, e lui ce l'ha come tutti, dalla sua settimana.
  const ordine = await pagU.evaluate(async () => {
    LAVAGNA.lavori.find(l => l.cliente.startsWith('Mario Rossi')).settimana = '2026-09-28';
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Scade prima', settimana: '2026-09-21', stato: 'lista' }));
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Scade dopo', settimana: '2026-09-22', stato: 'lista' }));
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Bloccato', settimana: '2026-09-21',
      requisiti: ['serve la piattaforma'], stato: 'lista' }));
    await salvaLavagna();
    disegnaLavagna();
    return LAVAGNA.lavori.filter(l => !piazzato(l)).sort(ordinaCoda).map(l => l.cliente);
  });
  ok('chi scade prima sta in cima', ordine[0] === 'Scade prima' && ordine[1] === 'Scade dopo', JSON.stringify(ordine));
  ok('e lo slittato non passa davanti a chi scade prima di lui',
    ordine[2].startsWith('Mario Rossi'), JSON.stringify(ordine));
  // Sotto la settimana, da sinistra a destra: i bloccati nella colonna loro.
  const colonne = await pagU.evaluate(() => {
    MOSTRA_FUTURI = true; disegnaLavagna();
    const nomi = sel => [...document.querySelectorAll('#pagina-lavagna ' + sel + ' .cliente-cart')].map(e => e.textContent);
    const griglia = document.querySelector('#pagina-lavagna .coda-lista.pronti');
    const r = { pronti: nomi('.coda-lista.pronti'), fermi: nomi('.coda-lista.fermi'),
      colonne: getComputedStyle(griglia).gridTemplateColumns.split(' ').length,
      sotto: griglia.getBoundingClientRect().top > document.querySelector('#pagina-lavagna .giorni').getBoundingClientRect().bottom };
    MOSTRA_FUTURI = false; disegnaLavagna();
    return r;
  });
  ok('la coda sta sotto la settimana', colonne.sotto);
  ok('i lavori da pianificare si riempiono su tre colonne', colonne.colonne === 3, String(colonne.colonne));
  ok('nell\'ordine di priorità', JSON.stringify(colonne.pronti) === JSON.stringify(ordine.filter(n => n !== 'Bloccato')),
    JSON.stringify(colonne.pronti));
  ok('e i bloccati stanno nella colonna loro, non in mezzo',
    JSON.stringify(colonne.fermi) === '["Bloccato"]' && !colonne.pronti.includes('Bloccato'), JSON.stringify(colonne));
  ok('e quello che non si può fare sta in fondo, anche se scade domani',
    ordine[ordine.length - 1] === 'Bloccato', JSON.stringify(ordine));

  // ── la coda chiusa, i sopralluoghi, l'ora ──
  const chiusi = await pagU.evaluate(async () => {
    const l = LAVAGNA.lavori.find(x => x.cliente === 'Scade prima');
    l.note = 'Potatura siepe\nchiedere la chiave del cancello';
    l.inserito = '2026-09-02';
    disegnaLavagna();
    const cart = () => [...document.querySelectorAll('#pagina-lavagna .coda-lista.pronti .cartellino')]
      .find(c => c.textContent.includes('Scade prima'));
    const prima = { chiuso: cart().classList.contains('chiuso'), testo: cart().textContent,
      bottoni: cart().querySelectorAll('button').length };
    cart().click();
    const aperto = { aperto: cart().classList.contains('aperto'), testo: cart().textContent,
      bottoni: cart().querySelectorAll('button').length };
    cart().click();
    return { prima, aperto, richiuso: cart().classList.contains('chiuso') };
  });
  ok('in coda i cartellini stanno chiusi', chiusi.prima.chiuso && chiusi.prima.bottoni === 0, JSON.stringify(chiusi.prima));
  // Si era chiesto apposta: dalla coda si vede cosa c'è da fare e da quando aspetta.
  ok('ma chiusi dicono lo stesso cosa c\'è da fare e quando è entrato',
    chiusi.prima.testo.includes('Potatura siepe') && chiusi.prima.testo.includes('il 02/09') &&
    !chiusi.prima.testo.includes('chiave del cancello'), chiusi.prima.testo);
  ok('e lo stato a parole', chiusi.prima.testo.includes('in attesa'));
  ok('un clic lo apre, con le note intere e i comandi',
    chiusi.aperto.aperto && chiusi.aperto.testo.includes('chiave del cancello') && chiusi.aperto.bottoni === 2,
    JSON.stringify(chiusi.aperto));
  ok('e un altro lo richiude', chiusi.richiuso);

  const sopra = await pagU.evaluate(async () => {
    apriModuloLavoro();
    document.getElementById('n-cliente').value = 'Da guardare';
    document.getElementById('n-note').value = 'Misurare il prato dietro casa';
    document.getElementById('n-sopralluogo').checked = true;
    await salvaModuloLavoro();
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Da guardare ma bloccato', sopralluogo: true,
      requisiti: ['manca il numero del cliente'], stato: 'lista' }));
    disegnaLavagna();
    const nomi = sel => [...document.querySelectorAll('#pagina-lavagna ' + sel + ' .cliente-cart')].map(e => e.textContent);
    const r = { sopralluoghi: nomi('.coda-lista.sopralluoghi'), pronti: nomi('.coda-lista.pronti'),
      fermi: nomi('.coda-lista.fermi'), segnato: LAVAGNA.lavori.find(l => l.cliente === 'Da guardare').sopralluogo,
      parola: document.querySelector('#pagina-lavagna .coda-lista.sopralluoghi').textContent.includes('sopralluogo') };
    LAVAGNA.lavori = LAVAGNA.lavori.filter(l => l.cliente !== 'Da guardare ma bloccato');
    await salvaLavagna();
    return r;
  });
  ok('un sopralluogo aggiunto a mano sta nella colonna sua',
    sopra.segnato === true && JSON.stringify(sopra.sopralluoghi) === '["Da guardare"]' &&
    !sopra.pronti.includes('Da guardare'), JSON.stringify(sopra));
  ok('e il cartellino lo dice a parole, non col colore', sopra.parola);
  ok('e un bloccato, chiuso, dice cosa manca',
    await pagU.evaluate(() => [...document.querySelectorAll('#pagina-lavagna .coda-lista.fermi .cartellino.chiuso')]
      .some(c => c.textContent.includes('serve la piattaforma'))));
  ok('un sopralluogo bloccato sta coi bloccati', sopra.fermi.includes('Da guardare ma bloccato'), JSON.stringify(sopra.fermi));

  const ora = await pagU.evaluate(async () => {
    const l = LAVAGNA.lavori.find(x => x.cliente === 'Da guardare');
    await spostaLavoro(l.id, '2026-09-22', 'mattina');
    const risposte = ['14.30'];
    const prompt0 = window.prompt;
    window.prompt = () => risposte.shift();
    await scriviOra(l.id);
    const dopo = { ora: l.ora, mezza: l.mezza, schermo: document.getElementById('pagina-lavagna').innerHTML.includes('14:30') };
    const suFile = JSON.parse(await leggiTesto(window.RADICE, 'lavagna.json')).lavori.find(x => x.id === l.id).ora;
    const agenda = costruisciAgenda(LAVAGNA.lavori, new Date('2026-09-21T12:00:00'))
      .appuntamenti.find(a => a.cliente === 'Da guardare');
    risposte.push('alle otto');
    await scriviOra(l.id);
    const sbagliata = l.ora;
    await spostaLavoro(l.id, '2026-09-23', 'mattina');
    const spostato = l.ora;
    await spostaLavoro(l.id, '', '');
    window.prompt = prompt0;
    return { dopo, suFile, agenda, sbagliata, spostato, inCoda: l.ora,
      letture: [leggiOra('8'), leggiOra('830'), leggiOra('8:30'), leggiOra('25:00'), leggiOra('')] };
  });
  ok('l\'ora si scrive sul cartellino e si legge davanti al nome', ora.dopo.ora === '14:30' && ora.dopo.schermo, JSON.stringify(ora.dopo));
  // L'ora è quella detta al cliente: è la mezza giornata che si adegua.
  ok('e un\'ora del pomeriggio sposta il cartellino al pomeriggio', ora.dopo.mezza === 'pomeriggio');
  ok('si salva sul file della lavagna', ora.suFile === '14:30');
  ok('e parte con l\'agenda', ora.agenda && ora.agenda.ora === '14:30', JSON.stringify(ora.agenda));
  ok('un\'ora che non è un\'ora non si scrive', ora.sbagliata === '14:30');
  ok('passando all\'altra mezza giornata l\'ora si toglie, o direbbe il contrario', ora.spostato === '');
  ok('e tornando in coda non resta appesa', ora.inCoda === '');
  ok('8, 830 e 8:30 sono la stessa ora; 25:00 non è un\'ora',
    JSON.stringify(ora.letture) === '["08:00","08:30","08:30","",""]', JSON.stringify(ora.letture));
  await pagU.evaluate(async () => {
    LAVAGNA.lavori = LAVAGNA.lavori.filter(l => l.cliente !== 'Da guardare');
    await salvaLavagna(); disegnaLavagna();
  });

  ok('un lavoro aggiunto a mano si rilegge dal file',
    await pagU.evaluate(async () => { await ricarica(); return LAVAGNA.lavori.length; }) === 4);
  ok('con la sua data di inserimento, che non va persa salvando',
    await pagU.evaluate(() => LAVAGNA.lavori.find(l => l.origine === 'aggiunto in ufficio').inserito === isoData(new Date())));

  // ── correggere un lavoro senza cancellarlo e riscriverlo ──
  ok('il modulo si riapre già compilato', await pagU.evaluate(() => {
    disegnaLavagna();
    apriModuloLavoro(LAVAGNA.lavori.find(l => l.cliente === 'Scade prima').id);
    return document.getElementById('n-cliente').value === 'Scade prima';
  }));
  ok('e salvando corregge quello che c\'era invece di aggiungerne un altro',
    await pagU.evaluate(async () => {
      const prima = LAVAGNA.lavori.length;
      document.getElementById('n-cliente').value = 'Scade prima, corretto';
      document.getElementById('n-ore').value = '3';
      document.getElementById('n-note').value = 'citofono sulla destra';
      await salvaModuloLavoro();
      return LAVAGNA.lavori.length === prima &&
        LAVAGNA.lavori.some(l => l.cliente === 'Scade prima, corretto' && l.ore === 3);
    }));
  // Le note dell'ufficio finiscono nello stesso campo di quelle del cantiere: da
  // lì tornano in giardino con l'agenda, e sono l'unica cosa che fa il giro.
  ok('le note battute in ufficio si salvano e si vedono sul cartellino',
    await pagU.evaluate(async () => {
      const l = LAVAGNA.lavori.find(x => x.cliente === 'Scade prima, corretto');
      const suFile = JSON.parse(await leggiTesto(window.RADICE, 'lavagna.json'))
        .lavori.find(x => x.cliente === 'Scade prima, corretto');
      disegnaLavagna();
      return l.note === 'citofono sulla destra' &&
        suFile.note === 'citofono sulla destra' &&
        document.getElementById('pagina-lavagna').innerHTML.includes('citofono sulla destra');
    }));
  // Il modulo non conosce dove sta sulla settimana né se è confermato:
  // ricostruire il lavoro da zero lo staccherebbe dalla lavagna.
  ok('correggere un lavoro già piazzato non lo stacca dal suo giorno',
    await pagU.evaluate(async id => {
      const l = LAVAGNA.lavori.find(x => x.id === id);
      await spostaLavoro(id, '2026-09-24', 'mattina');
      await cambiaPenna(id);
      apriModuloLavoro(id);
      document.getElementById('n-note').value = 'Potatura, con scala';
      await salvaModuloLavoro();
      return l.giorno === '2026-09-24' && l.mezza === 'mattina' &&
        l.stato === 'confermato' && l.note === 'Potatura, con scala';
    }, idLavoro));

  // ── la leggenda sta in fondo, dove non scavalca la lavagna ──
  const paginaLavagna = await pagU.evaluate(() => {
    disegnaLavagna();
    return document.getElementById('pagina-lavagna').innerHTML;
  });
  ok('la leggenda viene dopo la settimana, non prima',
    paginaLavagna.indexOf('legenda-lavagna') > paginaLavagna.indexOf('class="giorni"'),
    'leggenda a ' + paginaLavagna.indexOf('legenda-lavagna'));

  // ── l'anagrafica dell'ufficio ──
  ok('parte vuota finché non la si riempie',
    await pagU.evaluate(() => { vaiA('clienti'); return CLIENTI.length; }) === 0);
  ok('i clienti visti nei rapportini si possono prendere da lì',
    await pagU.evaluate(async () => {
      const mancanti = clientiMancanti().length;
      await prendiClientiDaiRapportini();
      return mancanti > 0 && CLIENTI.length === mancanti;
    }));
  ok('e finiscono su file, non solo a schermo',
    await pagU.evaluate(async () => {
      const a = JSON.parse(await leggiTesto(window.RADICE, 'clienti.json'));
      return a.tipo === 'anagrafica-ufficio' && a.clienti.length > 0;
    }));

  // Telefono e mail sono dell'ufficio: il cantiere non li conosce, e nessuna
  // importazione deve cancellarli.
  const telefonoMesso = await pagU.evaluate(async () => {
    modificaCliente(CLIENTI[0].id, 'telefono', '0461 000111');
    await salvaClienti();
    return CLIENTI[0].id;
  });
  ok('importando dal telefono arrivano i clienti nuovi',
    await pagU.evaluate(async doc => {
      await scriviTesto(window.RADICE, 'anagrafica-dal-telefono.json', JSON.stringify(doc));
      const prima = CLIENTI.length;
      await importaAnagrafica();
      return CLIENTI.length > prima;
    }, anagraficaDalTelefono));
  ok('ma un numero di telefono messo in ufficio non viene sovrascritto',
    await pagU.evaluate(id => (CLIENTI.find(c => c.id === id) || {}).telefono, telefonoMesso) === '0461 000111');
  ok('e reimportare non duplica niente',
    await pagU.evaluate(async doc => {
      const prima = CLIENTI.length;
      await scriviTesto(window.RADICE, 'anagrafica-dal-telefono.json', JSON.stringify(doc));
      await importaAnagrafica();
      return CLIENTI.length === prima;
    }, anagraficaDalTelefono));
  ok('senza il file dal telefono lo dice invece di tacere',
    await pagU.evaluate(async () => {
      const salva = CARTELLA;
      await scriviTesto(window.RADICE, 'anagrafica-dal-telefono.json', 'non è json');
      await importaAnagrafica();
      CARTELLA = salva;
      return document.getElementById('avviso').classList.contains('brutto');
    }));
  ok('le modifiche non salvate sopravvivono a una rilettura',
    await pagU.evaluate(async id => {
      modificaCliente(id, 'email', 'prova@esempio.it');
      await ricarica();
      return (CLIENTI.find(c => c.id === id) || {}).email === 'prova@esempio.it' && CLIENTI_DA_SALVARE === true;
    }, telefonoMesso));

  // ── l'archivio: si guarda, si stampa, si manda ──
  // Un secondo lavoro in archivio, di un altro cliente e già fatturato: con uno
  // solo, un filtro che non filtra passerebbe lo stesso.
  await pagU.evaluate(async a => {
    const archivio = await window.RADICE.getDirectoryHandle('archivio', { create: true });
    const anno = await archivio.getDirectoryHandle(a, { create: true });
    await scriviTesto(anno, '2026-05-04-verdi-altro.json', JSON.stringify({
      tipo: 'lavoro-archiviato', versione: 1, id: 'altro-lavoro', revisione: 1,
      cliente: { id: 'cliente-verdi', nome: 'Giuseppe Verdi', citta: 'Lavis' },
      data: '2026-05-04',
      righe: [{ chiave: 'manodopera', voce: 'Manodopera', quantita: 5, unita: 'h', prezzo: 35 }],
      totale: 175, righeSenzaPrezzo: 0, stato: 'fatturato', rapportino: null,
    }));
    await ricarica();
  }, annoLavoro);
  ok('due lavori in archivio, di due clienti diversi',
    await pagU.evaluate(() => ARCHIVIO.length) === 2);

  const archivio = await pagU.evaluate(() => { vaiA('archivio'); return document.getElementById('pagina-archivio').innerHTML; });
  ok('a sinistra c\'è il gestionale con i due stati',
    archivio.includes('Da pagare') && archivio.includes('Chiusi') && archivio.includes('Gestionale'));
  // L'archivio è due: le voci «Da pagare» e «Lavori chiusi» nella barra, e ognuna
  // mostra solo i suoi. Mescolati, un conto aperto si perdeva fra i chiusi.
  const dueArchivi = await pagU.evaluate(() => {
    // a questo punto del giro sono pagati tutti e due: uno torna aperto, per la prova
    const prima = ARCHIVIO.map(l => l.stato);
    const aperto = ARCHIVIO[ARCHIVIO.length - 1];
    aperto.stato = 'da-fatturare';
    const nomi = () => [...document.querySelectorAll('#elenco-archivio .nome-cliente')].length;
    const attiva = () => document.querySelector('.voce-barra.attiva')?.id;
    document.getElementById('v-da-pagare').click();
    const daPagare = { quanti: nomi(), voce: attiva(), lista: lavoriArchivio().map(l => l.id),
      pallino: document.getElementById('pallino-da-pagare').textContent };
    document.getElementById('v-pagati').click();
    const pagati = { quanti: nomi(), voce: attiva(), lista: lavoriArchivio().map(l => l.id) };
    apriArchiviato(aperto.id);
    const dentro = attiva();
    ARCHIVIO.forEach((l, k) => { l.stato = prima[k]; });
    apriArchivio('da-fatturare');
    return { daPagare, pagati, dentro, aperto: aperto.id };
  });
  ok('«Da pagare» nella barra mostra solo i conti aperti, e il pallino li conta',
    dueArchivi.daPagare.voce === 'v-da-pagare' && JSON.stringify(dueArchivi.daPagare.lista) === JSON.stringify([dueArchivi.aperto]) &&
    dueArchivi.daPagare.pallino === '1', JSON.stringify(dueArchivi));
  ok('«Lavori chiusi» solo quelli già pagati', dueArchivi.pagati.voce === 'v-pagati' &&
    dueArchivi.pagati.lista.length === 1 && !dueArchivi.pagati.lista.includes(dueArchivi.aperto), JSON.stringify(dueArchivi.pagati));
  ok('e un lavoro aperto da lì resta sotto la voce da cui si è entrati', dueArchivi.dentro === 'v-pagati', dueArchivi.dentro);

  // Fra i da pagare, tre colonne: da mandare, stampati e mandati. «Segna mandato» è
  // a mano, per il conto consegnato, e si toglie con lo stesso bottone; «stampato»
  // lo segna la stampa, e si toglie a mano.
  const mandati = await pagU.evaluate(async () => {
    const prima = ARCHIVIO.map(l => ({ stato: l.stato, inPosta: l.inPosta, stampato: l.stampato || '' }));
    const l = ARCHIVIO[ARCHIVIO.length - 1];
    await aggiornaArchiviato(l, { stato: 'da-fatturare', inPosta: '', stampato: '' });
    apriArchivio('da-fatturare');
    const colonne = () => [...document.querySelectorAll('#elenco-archivio .colonna-archivio')]
      .map(c => ({ titolo: c.querySelector('.titolo-colonna').textContent, schede: c.querySelectorAll('.scheda').length }));
    const r = { prima: colonne(), tuttaLarghezza: getComputedStyle(document.getElementById('contenuto')).maxWidth };
    await segnaMandato(l.id, true);
    r.dopo = colonne();
    r.suFile = await (async () => { await ricarica(); return !!ARCHIVIO.find(x => x.id === l.id).inPosta; })();
    apriArchivio('da-fatturare');
    r.scritto = document.getElementById('elenco-archivio').textContent.includes('mandato il ');
    await segnaMandato(l.id, false);
    r.tolto = colonne();
    // Stampare lo porta fra gli stampati, e lo scrive sul file.
    const stampa = window.print, conferma = window.confirm;
    window.print = () => {}; window.confirm = () => true;
    stampaConto('archivio', l.id);
    await new Promise(ok => setTimeout(ok, 50));
    r.stampato = colonne();
    r.stampatoSuFile = await (async () => { await ricarica(); return !!ARCHIVIO.find(x => x.id === l.id).stampato; })();
    apriArchivio('da-fatturare');
    r.scrittoStampato = document.getElementById('elenco-archivio').textContent.includes('stampato il ');
    // La stampa per la mail non lo segna: lo segna la posta, se parte.
    const l2 = ARCHIVIO.find(x => x.id === l.id);
    await aggiornaArchiviato(l2, { stampato: '' });
    stampaConto('archivio', l.id, false, true);
    await new Promise(ok => setTimeout(ok, 50));
    r.perPostaNo = !ARCHIVIO.find(x => x.id === l.id).stampato;
    // Mandato vince su stampato, e ristampare un mandato non lo sposta.
    await aggiornaArchiviato(l2, { stampato: new Date().toISOString(), inPosta: new Date().toISOString() });
    apriArchivio('da-fatturare');
    r.mandatoVince = colonne();
    await aggiornaArchiviato(l2, { stampato: '', inPosta: new Date().toISOString() });
    stampaConto('archivio', l.id);
    await new Promise(ok => setTimeout(ok, 50));
    r.ristampaNo = !ARCHIVIO.find(x => x.id === l.id).stampato;
    // «Non è stato stampato» lo rimette fra i da mandare.
    await aggiornaArchiviato(l2, { stampato: new Date().toISOString(), inPosta: '' });
    ARCHIVIATO = l.id; vaiA('archiviato');
    r.bottone = document.getElementById('pagina-archiviato').textContent.includes('Non è stato stampato');
    await nonStampato(l.id);
    apriArchivio('da-fatturare');
    r.rimesso = colonne();
    window.print = stampa; window.confirm = conferma;
    // rimesso com'era
    for (const [k, x] of ARCHIVIO.entries()) await aggiornaArchiviato(x, prima[k] || {});
    apriArchivio('da-fatturare');
    return r;
  });
  const conta = c => c.map(x => x.schede).join(',');
  ok('fra i da pagare ci sono tre colonne: da mandare, stampati e mandati',
    mandati.prima.length === 3 && mandati.prima[0].titolo.startsWith('Da mandare') &&
    mandati.prima[1].titolo.startsWith('Stampati') && mandati.prima[2].titolo.startsWith('Mandati') &&
    conta(mandati.prima) === '1,0,0', JSON.stringify(mandati.prima));
  // I lavori chiusi: il mese in corso a vista, i mesi passati dell'anno chiusi uno per
  // uno, gli anni prima raccolti per anno coi loro mesi dentro. Date relative a oggi,
  // o la prova invecchierebbe.
  const raccolti = await pagU.evaluate(() => {
    const oggi = new Date();
    const anno = oggi.getFullYear(), mese = oggi.getMonth() + 1;
    const d = (a, m, g) => a + '-' + String(m).padStart(2, '0') + '-' + String(g).padStart(2, '0');
    const finto = (id, data) => ({ id, data, stato: 'fatturato', cliente: { nome: 'Chiuso ' + id }, totale: 10 });
    const lavori = [finto('ora', d(anno, mese, 1))];
    if (mese > 1) lavori.push(finto('prima-1', d(anno, mese - 1, 3)), finto('prima-2', d(anno, mese - 1, 2)));
    lavori.push(finto('vecchio-dic', d(anno - 1, 12, 5)), finto('vecchio-mar', d(anno - 1, 3, 5)), finto('antico', d(anno - 3, 6, 1)));
    const prima = { filtro: FILTRO_ARCHIVIO, cliente: CLIENTE_ARCHIVIO, aperti: new Set(CHIUSI_APERTI) };
    FILTRO_ARCHIVIO = ''; CLIENTE_ARCHIVIO = ''; CHIUSI_APERTI = new Set();
    const box = document.createElement('div');
    box.innerHTML = chiusiRaccolti(lavori);
    const fuori = [...box.children].filter(x => x.matches('.scheda')).map(x => x.textContent.includes('Chiuso ora'));
    const gruppi = [...box.querySelectorAll(':scope > details.gruppo-chiusi')].map(g => ({
      chiave: g.dataset.gruppo, aperto: g.open, titolo: g.querySelector('summary').textContent,
      mesi: [...g.querySelectorAll(':scope > .dentro-gruppo > details.gruppo-chiusi')].map(x => x.dataset.gruppo),
    }));
    const r = { fuori, gruppi, gennaio: mese === 1 };
    // Aperto a mano resta aperto ridisegnando; cercando un nome stanno tutti aperti.
    segnaGruppoChiusi(String(anno - 1), true);
    box.innerHTML = chiusiRaccolti(lavori);
    r.resta = box.querySelector('details[data-gruppo="' + (anno - 1) + '"]').open;
    CHIUSI_APERTI = new Set();
    FILTRO_ARCHIVIO = 'chiuso';
    box.innerHTML = chiusiRaccolti(lavori);
    r.cercando = [...box.querySelectorAll('details.gruppo-chiusi')].every(g => g.open);
    FILTRO_ARCHIVIO = prima.filtro; CLIENTE_ARCHIVIO = prima.cliente; CHIUSI_APERTI = prima.aperti;
    r.anno = anno;
    return r;
  });
  {
    const g = raccolti.gruppi, a = raccolti.anno;
    const attesi = (raccolti.gennaio ? [] : [null]).concat([String(a - 1), String(a - 3)]);
    ok('fra i lavori chiusi, quelli del mese in corso stanno a vista', raccolti.fuori.length === 1 && raccolti.fuori[0],
      JSON.stringify(raccolti));
    ok('i mesi passati dell\'anno stanno chiusi, uno per mese, e dicono quanti lavori hanno',
      raccolti.gennaio || (g[0].chiave.slice(0, 4) === String(a) && !g[0].aperto && g[0].titolo.includes('2 lavori')),
      JSON.stringify(g));
    ok('gli anni di prima sono raccolti per anno, coi loro mesi dentro',
      g.length === attesi.length && g.slice(-2).map(x => x.chiave).join() === attesi.slice(-2).join() &&
      g[g.length - 2].mesi.join() === (a - 1) + '-12,' + (a - 1) + '-03' && g.every(x => !x.aperto), JSON.stringify(g));
    ok('un gruppo aperto resta aperto ridisegnando, e cercando stanno tutti aperti', raccolti.resta && raccolti.cercando,
      JSON.stringify(raccolti));
  }
  ok('le tre colonne prendono tutta la larghezza della finestra', mandati.tuttaLarghezza === 'none', mandati.tuttaLarghezza);
  ok('«Segna mandato» lo sposta fra i mandati, e resta scritto sul file',
    conta(mandati.dopo) === '0,0,1' && mandati.suFile, JSON.stringify(mandati));
  ok('e la scheda dice da quando è stato mandato', mandati.scritto);
  ok('togliendo il segno torna fra quelli da mandare', conta(mandati.tolto) === '1,0,0', JSON.stringify(mandati.tolto));
  ok('stampare il conto lo porta fra gli stampati, scritto sul file e sulla scheda',
    conta(mandati.stampato) === '0,1,0' && mandati.stampatoSuFile && mandati.scrittoStampato, JSON.stringify(mandati));
  ok('la stampa per la mail non lo segna stampato', mandati.perPostaNo, JSON.stringify(mandati));
  ok('mandato vince su stampato, e ristampare un mandato non lo sposta',
    conta(mandati.mandatoVince) === '0,0,1' && mandati.ristampaNo, JSON.stringify(mandati));
  ok('«Non è stato stampato» lo rimette fra quelli da mandare',
    mandati.bottone && conta(mandati.rimesso) === '1,0,0', JSON.stringify(mandati));
  // Solo quanti, non quanto: le somme a schermo il capo non le vuole.
  ok('il gestionale dice quanti, senza le somme', !archivio.includes('stato-somma') && archivio.includes('stato-conta'));

  // ── dalla scheda cliente ai suoi conti ──
  // Chiusa, una scheda è solo il nome: con tutti i campi aperti l'elenco era un
  // muro di caselle.
  const schede = await pagU.evaluate(() => {
    CLIENTI_APERTI = new Set();
    if (!CLIENTI.some(c => c.id === 'cliente-verdi')) CLIENTI.push(sistemaCliente({ id: 'cliente-verdi', nome: 'Giuseppe Verdi' }));
    // Un omonimo parziale: «Verdi» non deve portarsi dietro i conti di «Giuseppe Verdi».
    CLIENTI.push(sistemaCliente({ id: 'cliente-verdini', nome: 'Giuseppe Verdini' }));
    vaiA('clienti');
    const el = document.getElementById('elenco-clienti');
    const chiuse = el.querySelectorAll('input').length === 0 && el.querySelectorAll('.testa-cliente').length === CLIENTI.length;
    apriChiudiCliente('cliente-verdi');
    const aperta = el.querySelectorAll('input').length > 0 && el.innerHTML.includes('Vedi conti (1)');
    const verdini = contiDelCliente(CLIENTI.find(c => c.id === 'cliente-verdini')).length;
    vediConti('cliente-verdi');
    const pag = document.getElementById('pagina-archivio');
    const r = { chiuse, aperta, verdini, pagina: PAGINA,
      nomi: [...pag.querySelectorAll('#elenco-archivio .nome-cliente')].map(e => e.textContent),
      detto: pag.innerHTML.includes('Solo i conti di') };
    tuttiIClienti();
    r.tutti = document.querySelectorAll('#pagina-archivio #elenco-archivio .scheda').length;
    CLIENTI = CLIENTI.filter(c => c.id !== 'cliente-verdini');
    return r;
  });
  ok('in Clienti le schede chiuse mostrano solo il nome', schede.chiuse, JSON.stringify(schede));
  ok('e un clic le apre con i campi e «Vedi conti»', schede.aperta, JSON.stringify(schede));
  ok('«Vedi conti» porta in archivio con i soli conti di quel cliente',
    schede.pagina === 'archivio' && schede.nomi.length === 1 && schede.nomi[0] === 'Giuseppe Verdi', JSON.stringify(schede));
  ok('e l\'archivio dice che sta mostrando solo quelli', schede.detto);
  ok('un nome che ne contiene un altro non si porta dietro i suoi conti', schede.verdini === 0);
  ok('e togliendo il filtro tornano tutti', schede.tutti === 2, JSON.stringify(schede));

  const dettaglio = await pagU.evaluate(() => {
    apriArchiviato(ARCHIVIO.find(l => l.id !== 'altro-lavoro').id);
    return document.getElementById('pagina-archiviato').innerHTML;
  });
  ok('un clic apre il conto, senza passare dalla stampa',
    dettaglio.includes('Conto') && dettaglio.includes('IVA inclusa'));
  // Ore e operazioni non vanno al cliente ma qui servono: sono il perché del totale.
  ok('e mostra anche le ore e le operazioni, che sul foglio del cliente non vanno',
    dettaglio.includes('Totale ore') && dettaglio.includes('Nitrophoska'));
  ok('con stampa e invio a portata', dettaglio.includes('stampaConto(') && dettaglio.includes('inviaConto('));

  // L'invio non manda niente: apre la posta con tutto scritto, e l'ultimo tocco
  // è di chi la usa. Per questo si segna "in posta" e non "inviato".
  const posta = await pagU.evaluate(async () => {
    window.apriPosta = url => { window.__posta = url; };
    const l = ARCHIVIO.find(x => x.id !== 'altro-lavoro');
    const c = CLIENTI.find(x => x.id === (l.cliente && l.cliente.id));
    if (c) { modificaCliente(c.id, 'email', 'cliente@esempio.it'); await salvaClienti(); }
    document.getElementById('foglio').innerHTML = '';
    window.__posta = '';
    const attesa = inviaConto(l.id);
    await new Promise(r => setTimeout(r, 30));
    // Prima il PDF: la stampa è partita, e finché non si preme «Apri la mail» la
    // posta resta chiusa e il lavoro non si segna.
    const primaDelClic = { stampato: document.getElementById('foglio').textContent.includes('Conto dei lavori'),
      posta: window.__posta, inPosta: l.inPosta || '' };
    await confermaPdf(attesa);
    return { url: window.__posta || '', inPosta: l.inPosta, primaDelClic, detto: window.__pdfDetto,
      nome: 'Conto ' + l.data.slice(0, 10) + ' ' + l.cliente.nome };
  });
  ok('«Invia al cliente» apre prima la stampa, per salvare il PDF',
    posta.primaDelClic.stampato && posta.primaDelClic.posta === '', JSON.stringify(posta.primaDelClic));
  ok('e dice quale PDF allegare, col nome già pronto', posta.detto.includes(posta.nome + '.pdf'), posta.detto);
  ok('la posta si apre col destinatario preso dall\'anagrafica',
    posta.url.startsWith('mailto:cliente%40esempio.it'), posta.url.slice(0, 60));
  // Il conto sta nel PDF: scritto anche nella mail ne erano due copie.
  ok('nel corpo solo due righe di saluto, il conto è il PDF',
    decodeURIComponent(posta.url).includes('in allegato il conto dei lavori del') &&
    !decodeURIComponent(posta.url).includes('TOTALE'), decodeURIComponent(posta.url).split('body=')[1]);
  ok('il lavoro si segna in posta, non inviato', !!posta.inPosta);
  ok('e la data finisce sul file, non solo a schermo',
    await pagU.evaluate(async () => { await ricarica(); return !!ARCHIVIO.find(l => l.inPosta); }));

  // L'IBAN esce sotto il totale, sul foglio e nella mail, anche senza
  // intestazione: è dove pagare, e la carta intestata non lo dice.
  const iban = await pagU.evaluate(() => {
    const prima = IMPOSTAZIONI.iban;
    IMPOSTAZIONI.iban = 'it60x0542811101000000123456';
    const l = ARCHIVIO.find(x => x.id !== 'altro-lavoro');
    const foglio = costruisciFoglio({ cliente: l.cliente, data: l.data, righe: l.righe, senzaIntestazione: true });
    IMPOSTAZIONI.iban = '';
    const senza = costruisciFoglio({ cliente: l.cliente, data: l.data, righe: l.righe });
    IMPOSTAZIONI.iban = prima;
    return { foglio: foglio.includes('IT60 X054 2811 1010 0000 0123 456'), senza: senza.includes('IBAN') };
  });
  ok('l\'IBAN esce sul conto stampato, a gruppi di quattro, anche senza intestazione', iban.foglio, JSON.stringify(iban));
  ok('vuoto non esce', !iban.senza, JSON.stringify(iban));

  // Il mittente: un mailto non sa sceglierlo, quindi con un indirizzo la posta si
  // apre in Gmail da quell'account; con più d'uno si sceglie, e annullando non si
  // segna niente.
  const mittente = await pagU.evaluate(async () => {
    window.apriPosta = url => { window.__posta = url; };
    const prima = IMPOSTAZIONI.mittenti;
    const l = ARCHIVIO.find(x => x.id !== 'altro-lavoro');
    IMPOSTAZIONI.mittenti = 'conti@azienda.it';
    window.__posta = '';
    await confermaPdf(inviaConto(l.id));
    const uno = window.__posta;
    IMPOSTAZIONI.mittenti = 'conti@azienda.it\ninfo@azienda.it';
    window.__posta = '';
    const inPostaPrima = l.inPosta;
    // Annullando dopo la stampa non si apre niente e non si segna niente: il PDF
    // forse non c'è.
    const attesa0 = inviaConto(l.id);
    await new Promise(r => setTimeout(r, 30));
    __pdfSalvato(false);
    await attesa0;
    const annullatoPdf = window.__posta === '' && l.inPosta === inPostaPrima;
    const attesa = inviaConto(l.id);
    await new Promise(r => setTimeout(r, 30));
    __pdfSalvato(true);
    await new Promise(r => setTimeout(r, 30));
    const pannello = document.getElementById('pannello-posta');
    const aperto = pannello.classList.contains('aperto') && pannello.textContent.includes('info@azienda.it');
    __sceltaMittente(null);
    await attesa;
    const annullato = { posta: window.__posta, inPosta: l.inPosta === inPostaPrima };
    const attesa2 = inviaConto(l.id);
    await new Promise(r => setTimeout(r, 30));
    __pdfSalvato(true);
    await new Promise(r => setTimeout(r, 30));
    __sceltaMittente('info@azienda.it');
    await attesa2;
    const due = window.__posta;
    IMPOSTAZIONI.mittenti = prima;
    return { uno, aperto, annullato, due, annullatoPdf };
  });
  ok('annullando dopo la stampa la posta non si apre e il conto non si segna', mittente.annullatoPdf);
  ok('con un mittente la posta si apre in Gmail da quell\'account, col destinatario',
    mittente.uno.startsWith('https://mail.google.com/mail/?authuser=conti%40azienda.it') &&
    mittente.uno.includes('to=cliente%40esempio.it') && decodeURIComponent(mittente.uno).includes('in allegato il conto'),
    mittente.uno.slice(0, 90));
  ok('con più mittenti si sceglie, e annullando non si apre la posta né si segna',
    mittente.aperto && mittente.annullato.posta === '' && mittente.annullato.inPosta, JSON.stringify(mittente.annullato));
  ok('e la posta parte dall\'indirizzo scelto', mittente.due.includes('authuser=info%40azienda.it'), mittente.due.slice(0, 70));

  // Senza mail il conto non parte a vuoto: la mail si chiede prima di stampare e
  // segnare, e finisce in anagrafica — la volta dopo c'è già.
  const senzaMail = await pagU.evaluate(async () => {
    const l = ARCHIVIO.find(x => x.id !== 'altro-lavoro');
    const c = CLIENTI.find(x => x.id === (l.cliente && l.cliente.id));
    if (c) { modificaCliente(c.id, 'email', ''); await salvaClienti(); }
    const pannello = document.getElementById('pannello-posta');
    const inPostaPrima = l.inPosta;
    document.getElementById('foglio').innerHTML = '';
    window.__posta = '';
    // annullando non succede niente: niente stampa, niente posta, niente segno
    let attesa = inviaConto(l.id);
    await new Promise(r => setTimeout(r, 30));
    const chiesta = pannello.textContent.includes('Manca la mail di') && !!document.getElementById('mail-cliente');
    const primaDellaStampa = !document.getElementById('foglio').textContent.includes('Conto dei lavori');
    __mailScritta(null);
    await attesa;
    const annullato = window.__posta === '' && l.inPosta === inPostaPrima &&
      !document.getElementById('foglio').textContent.includes('Conto dei lavori');
    // una mail storta non passa, e il pannello resta lì
    attesa = inviaConto(l.id);
    await new Promise(r => setTimeout(r, 30));
    document.getElementById('mail-cliente').value = 'rossi chiocciola esempio';
    [...pannello.querySelectorAll('button')].find(b => b.textContent.includes('Salva e continua')).click();
    const storta = !!window.__mailScritta && pannello.textContent.includes('Non sembra una mail');
    document.getElementById('mail-cliente').value = 'rossi.nuovo@esempio.it';
    [...pannello.querySelectorAll('button')].find(b => b.textContent.includes('Salva e continua')).click();
    await confermaPdf(attesa);
    const salvata = (CLIENTI.find(x => x.id === (l.cliente && l.cliente.id)) || {}).email;
    const suFile = JSON.parse(await leggiTesto(CARTELLA, 'clienti.json')).clienti
      .some(x => x.id === l.cliente.id && x.email === 'rossi.nuovo@esempio.it');
    return { chiesta, primaDellaStampa, annullato, storta, salvata, suFile,
      posta: window.__posta.startsWith('mailto:rossi.nuovo%40esempio.it') };
  });
  ok('senza mail la chiede prima di stampare e di segnare', senzaMail.chiesta && senzaMail.primaDellaStampa, JSON.stringify(senzaMail));
  ok('e annullando non parte niente', senzaMail.annullato);
  ok('una mail storta non passa', senzaMail.storta);
  ok('scritta, finisce in anagrafica, sul file, e la posta parte a lei',
    senzaMail.salvata === 'rossi.nuovo@esempio.it' && senzaMail.suFile && senzaMail.posta, JSON.stringify(senzaMail));
  // E chi non è in anagrafica ci entra, coi dati del lavoro.
  ok('un cliente che non è in anagrafica ci entra con la sua mail',
    await pagU.evaluate(async () => {
      const prima = CLIENTI.length;
      const attesa = mailPerInvio({ nome: 'Gino Passante', citta: 'Lavis' });
      await new Promise(r => setTimeout(r, 30));
      __mailScritta('gino@esempio.it');
      const mail = await attesa;
      const nuovo = CLIENTI.find(c => c.nome === 'Gino Passante');
      const ok = mail === 'gino@esempio.it' && CLIENTI.length === prima + 1 && nuovo.email === mail && nuovo.citta === 'Lavis';
      CLIENTI = CLIENTI.filter(c => c !== nuovo);
      await salvaClienti();
      return ok;
    }));

  ok('il filtro gestionale mostra solo quello che chiede',
    await pagU.evaluate(async () => {
      vaiA('archivio');
      await cambiaStato(ARCHIVIO.find(l => l.id !== 'altro-lavoro').id, 'da-fatturare');
      filtraStato('fatturato');
      const fatturati = lavoriArchivio();
      filtraStato('da-fatturare');
      const aperti = lavoriArchivio();
      return fatturati.length === 1 && fatturati[0].id === 'altro-lavoro' &&
        aperti.length === 1 && aperti[0].id !== 'altro-lavoro' &&
        document.querySelector('.voce-barra.attiva').id === 'v-da-pagare';
    }) === true);
  const raccolto = await pagU.evaluate(() => {
    cambiaRaccolta('cliente');
    apriArchivio('da-fatturare');
    const daPagare = document.getElementById('pagina-archivio').innerHTML;
    apriArchivio('fatturato');
    const pagati = document.getElementById('pagina-archivio').innerHTML;
    apriArchivio('da-fatturare');
    return { daPagare, pagati };
  });
  const gruppiCliente = h => (h.match(/gruppo-cliente/g) || []).length;
  ok('raccogliendo per cliente i lavori stanno sotto il loro nome',
    gruppiCliente(raccolto.daPagare) === 1 && gruppiCliente(raccolto.pagati) === 1, [gruppiCliente(raccolto.daPagare), gruppiCliente(raccolto.pagati)]);
  ok('e nessun gruppo mostra una somma', !raccolto.daPagare.includes('da incassare') && !raccolto.pagati.includes('da incassare'));
  await pagU.evaluate(() => cambiaRaccolta('data'));

  // ── le piante in ufficio: prezzo dal cantiere, nome sul conto ──
  const pianteU = await pagU.evaluate(d => {
    const righe = costruisciConteggio(d, null).filter(r => r.voceID === 'piante');
    const r = { voci: righe.map(x => x.voce), prezzi: righe.map(x => x.prezzo), manuali: righe.every(x => x.manuale) };
    // Il cantiere corregge il prezzo e rimanda: il prezzo venuto da lì segue.
    const corretto = JSON.parse(JSON.stringify(d));
    corretto.righe.find(x => x.voce.includes('Lauro')).prezzo = 15;
    r.dopoCorrezione = costruisciConteggio(corretto, righe).find(x => x.voce.includes('Lauro')).prezzo;
    // Ma se l'ufficio l'ha cambiato a mano, resta quello dell'ufficio.
    const aMano = righe.map(x => ({ ...x }));
    aMano[0].prezzo = 13; aMano[0].manuale = true; aMano[0].daCantiere = false;
    r.aManoResta = costruisciConteggio(corretto, aMano).find(x => x.voce.includes('Lauro')).prezzo;
    r.foglio = costruisciFoglio({ cliente: d.cliente, data: d.data, righe: costruisciConteggio(d, null) });
    // Le piante non si chiedono in listino: con un rapportino che ne porta,
    // e senza la voce «piante», la pagina Listino non le propone.
    const voci0 = LISTINO.voci; const arrivi0 = ARRIVI;
    LISTINO.voci = voci0.filter(v => v.voceID !== 'piante');
    ARRIVI = [{ doc: d }];
    r.chiesteInListino = vociMancanti().filter(v => v.voceID === 'piante').length;
    // E una voce aggiunta quando le proponeva, col nome della prima pianta, non
    // si porta dietro quel nome sulle altre.
    LISTINO.voci = voci0.filter(v => v.voceID !== 'piante').concat([{ voceID: 'piante', voce: 'Piante – Lauro', unita: 'n', prezzo: '' }]);
    r.conNomeVecchio = costruisciConteggio(d, null).filter(x => x.voceID === 'piante').map(x => x.voce);
    LISTINO.voci = voci0; ARRIVI = arrivi0;
    return r;
  }, piante.doc);
  ok('le piante non si chiedono in listino: il prezzo lo porta il cantiere', pianteU.chiesteInListino === 0,
    String(pianteU.chiesteInListino));
  ok('e una voce «Piante – Lauro» già in listino non diventa «Piante – Lauro – Acero»',
    JSON.stringify(pianteU.conNomeVecchio) === '["Piante – Lauro","Piante – Acero"]', JSON.stringify(pianteU.conNomeVecchio));
  ok('in ufficio il prezzo delle piante è quello del cantiere', pianteU.prezzi.join(',') === '14.5,38', JSON.stringify(pianteU));
  ok('e conta come scritto a mano: il listino non lo tocca', pianteU.manuali);
  ok('se il cantiere lo corregge, il prezzo segue', pianteU.dopoCorrezione === 15, String(pianteU.dopoCorrezione));
  ok('ma se l\'ufficio l\'ha cambiato a mano resta quello dell\'ufficio', pianteU.aManoResta === 13, String(pianteU.aManoResta));
  ok('sul foglio del cliente le piante escono col loro nome',
    pianteU.foglio.includes('Lauro') && pianteU.foglio.includes('Acero'));

  // ── più voci del conto unite in una, a corpo ──
  // Una siepe nuova: piante, pali, telo… e al cliente una voce sola. Il prezzo
  // proposto è la somma, e una volta deciso non si sovrascrive.
  const gruppo = await pagU.evaluate(d => {
    const prima = PAGINA;
    LAVORO = { doc: d, righe: costruisciConteggio(d, null), stato: 'da-fatturare', corretto: false };
    vaiA('lavoro');
    const r = {};
    const indici = LAVORO.righe.map((x, i) => x.voceID === 'piante' ? i : -1).filter(i => i >= 0);
    indici.forEach(i => sceltaRiga(i, true));
    unisciRighe();
    const g = LAVORO.righe.find(x => x.gruppo);
    r.dentro = g ? g.componenti.length : 0;
    r.prezzo = g && g.prezzo;
    r.aCorpo = g && g.quantita === 1;
    const i = LAVORO.righe.indexOf(g);
    modificaRiga(i, 'voce', 'Fornitura piante siepe');
    r.foglio = costruisciFoglio({ cliente: d.cliente, data: d.data, righe: LAVORO.righe });
    r.totale = totaleConteggio(LAVORO.righe).totale;
    r.altri = totaleConteggio(LAVORO.righe.filter(x => !x.gruppo)).totale;
    // il cantiere rimanda il rapportino: due lauri in più
    const corretto = JSON.parse(JSON.stringify(d));
    corretto.righe.find(x => x.voce.includes('Lauro')).quantita = 14;
    LAVORO.righe = costruisciConteggio(corretto, LAVORO.righe);
    LAVORO.doc = corretto;
    const g2 = LAVORO.righe.find(x => x.gruppo);
    r.dopo = { prezzo: g2.prezzo, nome: g2.voce, lauri: g2.componenti.find(c => c.voce.includes('Lauro')).quantita };
    disegnaLavoro();
    r.avviso = document.getElementById('pagina-lavoro').textContent.includes('Le voci dentro sono cambiate');
    usaSommaGruppo(LAVORO.righe.indexOf(g2));
    r.conSomma = LAVORO.righe.find(x => x.gruppo).prezzo;
    sciogliGruppo(LAVORO.righe.findIndex(x => x.gruppo));
    r.sciolto = !LAVORO.righe.some(x => x.gruppo) && LAVORO.righe.filter(x => x.voceID === 'piante').length === 2;
    LAVORO = null; vaiA(prima);
    return r;
  }, piante.doc);
  ok('due voci spuntate si uniscono in un gruppo che le tiene dentro', gruppo.dentro === 2, JSON.stringify(gruppo));
  ok('a corpo, col prezzo proposto uguale alla somma', gruppo.aCorpo && gruppo.prezzo === 288, String(gruppo.prezzo));
  ok('al cliente arriva il gruppo col suo nome, non le voci dentro',
    gruppo.foglio.includes('Fornitura piante siepe') && !gruppo.foglio.includes('Lauro'));
  ok('e il totale conta il gruppo una volta sola, non anche le voci dentro',
    Math.abs(gruppo.totale - (288 + gruppo.altri)) < 0.005 && !gruppo.foglio.includes('Acero'), JSON.stringify([gruppo.totale, gruppo.altri]));
  ok('se il cantiere rimanda il rapportino il gruppo tiene nome e prezzo',
    gruppo.dopo.prezzo === 288 && gruppo.dopo.nome === 'Fornitura piante siepe', JSON.stringify(gruppo.dopo));
  ok('mentre le voci dentro seguono il rapportino', gruppo.dopo.lauri === 14, JSON.stringify(gruppo.dopo));
  ok('e la schermata dice che sotto è cambiato qualcosa', gruppo.avviso);
  ok('la somma nuova si prende solo con un tocco', gruppo.conSomma === 317, String(gruppo.conSomma));
  ok('e un gruppo si scioglie rimettendo le voci com\'erano', gruppo.sciolto);

  // ── due lavori dello stesso cliente in un conto unico ──
  // Due giornate, due rapportini, un foglio solo: un blocco per lavoro con la sua
  // data e il suo subtotale, il totale in fondo. Due clienti insieme si possono
  // unire, ma l'app lo dice e il conto non parte finché non si sceglie a chi va.
  const insieme = await pagU.evaluate(async a => {
    const archivio = await window.RADICE.getDirectoryHandle('archivio', { create: true });
    const anno = await archivio.getDirectoryHandle(a, { create: true });
    await scriviTesto(anno, '2026-05-11-verdi-secondo.json', JSON.stringify({
      tipo: 'lavoro-archiviato', versione: 1, id: 'secondo-verdi', revisione: 1,
      cliente: { id: 'cliente-verdi', nome: 'Giuseppe Verdi', citta: 'Lavis' },
      data: '2026-05-11',
      righe: [{ chiave: 'manodopera', voce: 'Manodopera', quantita: 2, unita: 'h', prezzo: 35 },
              { voce: 'Smaltimento verde', quantita: 1, unita: '', prezzo: '' }],
      totale: 70, righeSenzaPrezzo: 1, stato: 'da-fatturare', rapportino: null,
    }));
    await ricarica();
    vaiA('archivio');
    const r = {};
    const altroCliente = ARCHIVIO.find(l => l.id !== 'altro-lavoro' && l.id !== 'secondo-verdi');
    scegliLavoro('altro-lavoro', true);
    scegliLavoro(altroCliente.id, true);
    const avviso = document.getElementById('avviso');
    const bottoni = () => [...document.querySelectorAll('.barra-scelti button')].filter(b => /insieme/i.test(b.textContent));
    r.misti = { entrambi: SCELTI_ARCHIVIO.size === 2,
      avviso: avviso.textContent.includes('clienti diversi') && !avviso.classList.contains('brutto'),
      scelta: !!document.querySelector('.barra-scelti select[aria-label="intesta il conto a"]'),
      bloccati: bottoni().length === 3 && bottoni().every(b => b.disabled) };
    document.getElementById('foglio').innerHTML = '';
    stampaConto('insieme');
    r.misti.senzaScelta = !document.getElementById('foglio').textContent.includes('Conto dei lavori');
    const altroNome = altroCliente.cliente.nome;
    intestaContoA(chiaveCliente(ARCHIVIO.find(l => l.id === 'altro-lavoro').cliente));
    r.misti.sbloccati = bottoni().every(b => !b.disabled);
    stampaConto('insieme');
    const fogliMisto = document.getElementById('foglio').textContent;
    r.misti.foglio = fogliMisto.includes('Giuseppe Verdi') && fogliMisto.includes('per ' + altroNome);
    r.misti.intestato = fogliMisto.indexOf('Giuseppe Verdi') < fogliMisto.indexOf('per ' + altroNome);
    r.misti.altroNome = altroNome;
    scegliLavoro(altroCliente.id, false);
    scegliLavoro('secondo-verdi', true);
    r.scelti = [...SCELTI_ARCHIVIO].sort().join(',');
    r.barra = document.getElementById('elenco-archivio').innerHTML.includes('Stampa insieme');
    stampaConto('insieme');
    const foglio = document.getElementById('foglio');
    r.foglio = { blocchi: foglio.querySelectorAll('.riga-blocco').length,
      sub: foglio.querySelectorAll('.riga-subtotale').length,
      totale: foglio.querySelector('.riga-totale').textContent,
      date: foglio.textContent.includes('04/05/2026') && foglio.textContent.includes('11/05/2026'),
      parziale: foglio.textContent.includes('non è compresa') };
    window.apriPosta = url => { window.__posta = url; };
    window.__posta = '';
    document.getElementById('foglio').innerHTML = '';
    await confermaPdf(inviaInsieme());
    r.posta = decodeURIComponent(window.__posta);
    r.pdf = window.__pdfDetto;
    r.inPosta = ARCHIVIO.filter(l => l.id === 'altro-lavoro' || l.id === 'secondo-verdi').every(l => !!l.inPosta);
    r.dopo = SCELTI_ARCHIVIO.size;
    // e il file d'archivio lo ricorda, non solo lo schermo
    r.suFile = JSON.parse(await leggiTesto(anno, '2026-05-11-verdi-secondo.json')).inPosta ? true : false;
    await anno.removeEntry('2026-05-11-verdi-secondo.json');
    await ricarica();
    return r;
  }, annoLavoro);
  ok('due clienti diversi si spuntano insieme, con un avviso e la scelta di a chi intestare il conto',
    insieme.misti.entrambi && insieme.misti.avviso && insieme.misti.scelta, JSON.stringify(insieme.misti));
  ok('finché non si sceglie, stampa e posta non partono',
    insieme.misti.bloccati && insieme.misti.senzaScelta, JSON.stringify(insieme.misti));
  ok('scelto, il conto è intestato a lui e il lavoro dell\'altro dice per chi era',
    insieme.misti.sbloccati && insieme.misti.foglio && insieme.misti.intestato, JSON.stringify(insieme.misti));
  ok('due lavori dello stesso cliente si spuntano insieme', insieme.scelti === 'altro-lavoro,secondo-verdi' && insieme.barra, insieme.scelti);
  ok('il foglio unico ha un blocco e un subtotale per lavoro',
    insieme.foglio.blocchi === 2 && insieme.foglio.sub === 2 && insieme.foglio.date, JSON.stringify(insieme.foglio));
  ok('e il totale li somma', insieme.foglio.totale.includes('245,00'), insieme.foglio.totale);
  ok('dicendo che una voce da definire resta fuori', insieme.foglio.parziale);
  ok('«Manda insieme» fa un PDF solo e una mail sola, che nomina i due lavori',
    insieme.pdf.includes('.pdf') && insieme.posta.includes('in allegato il conto dei lavori del 04/05/2026, 11/05/2026') &&
    !insieme.posta.includes('TOTALE'), insieme.posta.slice(0, 400));
  ok('e li segna in posta tutti e due, anche sul file', insieme.inPosta && insieme.suFile && insieme.dopo === 0);

  // ── togliere un lavoro dall'archivio ──
  // Non è una correzione — quella si fa rimandando il rapportino dal cantiere —
  // è per il lavoro che non ci doveva stare. E siccome tocca l'unica copia di
  // lavoro fatto, la conferma deve dire cosa succede dopo.
  const domande = await pagU.evaluate(async () => {
    const chieste = [];
    const vero = window.confirm;
    window.confirm = t => { chieste.push(t); return false; };
    const conArrivo = ARCHIVIO.find(l => l.id !== 'altro-lavoro');
    const senzaArrivo = ARCHIVIO.find(l => l.id === 'altro-lavoro');
    await eliminaArchiviato(conArrivo.id);
    await eliminaArchiviato(senzaArrivo.id);
    window.confirm = vero;
    return { chieste, quanti: ARCHIVIO.length, testi: [chieste[0] || '', chieste[1] || ''] };
  });
  ok('annullando la conferma non si cancella niente', domande.quanti === 2, String(domande.quanti));
  // La conferma stessa è il pezzo che conta: senza, un tocco distratto su un
  // bottone rosso porta via l'unica copia di un lavoro fatto.
  ok('e la conferma viene chiesta, una per lavoro',
    domande.chieste.length === 2, String(domande.chieste.length));
  // Un lavoro è «in arrivo» perché l'archivio non ne ha copia: se il rapportino è
  // ancora in rapportini/, toglierlo lo rimette in fila. Se non c'è più, quel file
  // era l'ultima copia. Sono due cose diverse e la conferma non le può confondere.
  ok('la conferma dice che il lavoro torna fra quelli in arrivo',
    domande.testi[0].includes('torna fra quelli in arrivo'), domande.testi[0]);
  ok('e per quello senza rapportino dice che è l\'unica copia',
    domande.testi[1].includes('unica copia'), domande.testi[1]);
  ok('e in entrambi i casi dice di chi e di quanto',
    domande.testi.every(t => t.includes('€')) &&
    domande.testi[1].includes('Giuseppe Verdi'), domande.testi[1]);

  // Confermando, il file se ne va davvero dalla cartella: non basta sparire da
  // ARCHIVIO, o al Ricontrolla successivo tornerebbe.
  const dopoElimina = await pagU.evaluate(async () => {
    const l = ARCHIVIO.find(x => x.id === 'altro-lavoro');
    // Se non c'è più, qualcosa l'ha già portato via: la verifica deve fallire e
    // dirlo, non far morire il giro con un errore che non spiega niente.
    if (!l) return { restano: ARCHIVIO.length, ancoraSuDisco: null, mancava: true };
    const nome = l.file, anno = l.anno;
    await eliminaArchiviato(l.id);
    const archivio = await window.RADICE.getDirectoryHandle('archivio');
    const cartellaAnno = await archivio.getDirectoryHandle(anno);
    return { restano: ARCHIVIO.length, ancoraSuDisco: await esisteFile(cartellaAnno, nome) };
  });
  ok('confermando il lavoro esce dall\'archivio',
    dopoElimina.restano === 1 && !dopoElimina.mancava, JSON.stringify(dopoElimina));
  ok('e il file non è più nella cartella', dopoElimina.ancoraSuDisco === false);

  // Quello il cui rapportino è ancora in rapportini/ torna fra quelli in arrivo,
  // ed è esattamente la regola dell'app: in arrivo perché l'archivio non ne ha copia.
  const tornato = await pagU.evaluate(async () => {
    const l = ARCHIVIO[0];
    if (!l) return { inArchivio: 0, inArrivo: false, mancava: true };
    const id = l.id;
    await eliminaArchiviato(id);
    return { inArchivio: ARCHIVIO.length, inArrivo: ARRIVI.some(a => a.doc.id === id) };
  });
  ok('e chi ha ancora il rapportino in arrivo torna in fila, invece di sparire',
    tornato.inArchivio === 0 && tornato.inArrivo === true && !tornato.mancava,
    JSON.stringify(tornato));

  // Un lavoro archiviato da una versione futura può avere campi che questa non
  // sa leggere: fermarsi è meglio che mostrare un totale sbagliato.
  ok('un lavoro archiviato di una versione futura si ferma e lo dice',
    await pagU.evaluate(() => {
      try { leggiLavoro({ tipo: 'lavoro-archiviato', versione: 99, id: 'x' }); return false; }
      catch (e) { return e.message.includes('recente'); }
    }));
  ok('un file che non è un lavoro archiviato viene respinto',
    await pagU.evaluate(() => {
      try { leggiLavoro('{"tipo":"altro"}'); return false; } catch (e) { return true; }
    }));

  // ── la prenotazione dal cantiere entra da sola, con le sue note ──
  // Chi prenota è in giardino col cliente davanti: chiedere all'ufficio di
  // ricopiarle vorrebbe dire perderne una ogni tanto. Il documento non è
  // inventato — è quello che l'app del cantiere ha prodotto all'inizio del giro.
  const prenotata = await pagU.evaluate(async d => {
    const cartella = await window.RADICE.getDirectoryHandle('appuntamenti', { create: true });
    await scriviTesto(cartella, nomeFileAppuntamento(d), JSON.stringify(d));
    await ricarica();
    return LAVAGNA.lavori.find(l => l.da === d.id) || null;
  }, docAppuntamento);
  ok('la prenotazione depositata compare sulla lavagna senza premere niente',
    !!prenotata && prenotata.origine === 'prenotato da Matteo',
    JSON.stringify(prenotata && prenotata.origine));
  ok('con la settimana, non con un giorno inventato',
    prenotata && prenotata.settimana === '2027-03-15' && !prenotata.giorno,
    prenotata && prenotata.settimana + ' / ' + prenotata.giorno);
  // La fascia «prenotazioni arrivate dal cantiere» non c'è più: lo dice già ogni
  // cartellino accanto all'origine, e una fascia che non chiede niente è rumore.
  const fasciaPrenotati = await pagU.evaluate(() => {
    const prima = MOSTRA_FUTURI;
    MOSTRA_FUTURI = true;
    vaiA('lavagna');
    const testo = document.getElementById('pagina-lavagna').textContent;
    const carta = [...document.querySelectorAll('#pagina-lavagna article.cartellino')]
      .find(a => a.textContent.includes('prenotato da Matteo'));
    const tag = carta && carta.querySelector('.tipo-cart');
    const r = { fascia: /prenotazion[ei] arrivat[ae]/.test(testo), cartellino: testo.includes('prenotato da Matteo'),
      tag: tag ? tag.textContent : '', coloreTag: tag ? getComputedStyle(tag).backgroundColor : '',
      coloreCarta: carta ? getComputedStyle(carta).backgroundColor : '' };
    MOSTRA_FUTURI = prima;
    vaiA('lavagna');
    return r;
  });
  ok('in lavagna niente fascia delle prenotazioni arrivate, ma il cartellino dice da dove viene',
    !fasciaPrenotati.fascia && fasciaPrenotati.cartellino, JSON.stringify(fasciaPrenotati));
  ok('e porta l\'etichetta del tipo di lavoro, colorata lei e non il cartellino',
    fasciaPrenotati.tag === 'Prato' && fasciaPrenotati.coloreTag === 'rgb(75, 138, 42)' &&
    fasciaPrenotati.coloreCarta !== fasciaPrenotati.coloreTag, JSON.stringify(fasciaPrenotati));
  // Era un difetto vero: le note del cantiere venivano lette e buttate via, e
  // sono proprio la cosa che deve tornare in giardino. Sulla lavagna «cosa c'è da
  // fare» e «cosa ricordare» sono un campo solo — due caselle per dire la stessa
  // cosa ne lasciavano sempre una indietro — e la prenotazione ne porta ancora
  // due: qui si controlla che non se ne perda nessuno.
  ok('e con le note scritte in giardino, che l\'ufficio non deve perdere',
    prenotata && prenotata.note === 'Potatura siepe di lauro\nchiedere della chiave del cancello',
    JSON.stringify(prenotata && prenotata.note));
  ok('il modulo della lavagna ha un campo solo per quello che c\'è da fare',
    await pagU.evaluate(() => {
      apriModuloLavoro();
      const uno = !document.getElementById('n-cosa') && !!document.getElementById('n-note');
      chiudiModuloLavoro();
      return uno;
    }));
  ok('col giorno in cui è stata fatta in giardino',
    prenotata && prenotata.inserito === await pagU.evaluate(d => isoData(new Date(d.creato)), docAppuntamento),
    JSON.stringify(prenotata && prenotata.inserito));
  // Le prenotazioni entrate prima che la lavagna segnasse la data: il documento
  // ce l'ha ancora, e rileggendo la cartella la si recupera.
  ok('una prenotazione entrata senza data la recupera dal suo documento',
    await pagU.evaluate(async id => {
      LAVAGNA.lavori.find(l => l.da === id).inserito = '';
      await salvaLavagna();
      await ricarica();
      return !!LAVAGNA.lavori.find(l => l.da === id).inserito;
    }, docAppuntamento.id));
  ok('e la data resta anche rileggendo la lavagna dal file',
    await pagU.evaluate(async id => { await ricarica(); return !!LAVAGNA.lavori.find(l => l.da === id).inserito; },
      docAppuntamento.id));
  ok('rileggendo la cartella non entra una seconda volta',
    await pagU.evaluate(async id => {
      const quanti = LAVAGNA.lavori.filter(l => l.da === id).length;
      await ricarica();
      return quanti === 1 && LAVAGNA.lavori.filter(l => l.da === id).length === 1;
    }, docAppuntamento.id));

  // ── l'agenda che l'ufficio manda in cantiere ──
  // Il terzo documento, e il primo che va nell'altro verso. Porta solo giorno,
  // mezza giornata, cliente e note: passa per un indirizzo pubblico per chi lo
  // conosce, e quello che non parte non si può perdere per strada.
  //
  // I giorni sono contati da oggi e non scritti a mano: l'agenda guarda avanti, e
  // una data fissa in un test funziona finché non arriva quel giorno.
  const agendaPrima = JSON.parse(await pagU.evaluate(async () => {
    // La domenica sulla lavagna non c'è: un lavoro piazzato lì non si vede, e le
    // prove che lo cercano sui giorni fallivano ogni volta che «fra tre giorni»
    // cadeva di domenica. Si scivola al giorno dopo (o prima, per il passato).
    const fraGiorni = n => {
      const d = new Date(); d.setDate(d.getDate() + n);
      if (d.getDay() === 0) d.setDate(d.getDate() + (n < 0 ? -1 : 1));
      return dataISO(d);
    };
    window.GIORNI = { ieri: fraGiorni(-1), presto: fraGiorni(1), dopo: fraGiorni(3) };
    LAVAGNA.lavori = [
      sistemaLavoro({ cliente: 'Ieri', giorno: window.GIORNI.ieri, mezza: 'mattina', stato: 'confermato' }),
      sistemaLavoro({ cliente: 'Pomeriggio', giorno: window.GIORNI.presto, mezza: 'pomeriggio',
        luogo: 'via dei Tigli 4', ore: 6, requisiti: ['serve la piattaforma'],
        note: 'chiedere della chiave del cancello', stato: 'confermato' }),
      sistemaLavoro({ cliente: 'Mattina', giorno: window.GIORNI.presto, mezza: 'mattina', stato: 'matita' }),
      sistemaLavoro({ cliente: 'In coda', settimana: window.GIORNI.presto, stato: 'lista' }),
    ];
    for (let i = 1; i <= 10; i++) {
      LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Numero ' + i, giorno: fraGiorni(20 + i), mezza: 'mattina' }));
    }
    await salvaLavagna();
    // Tollerante di proposito: se l'agenda non c'è la verifica deve fallire e
    // dirlo, non far morire tutto il giro con un NotFoundError.
    window.leggiAgendaScritta = async () => {
      try { return await leggiTesto(window.RADICE, 'agenda.json'); }
      catch (e) { return '{"mancante":true,"appuntamenti":[]}'; }
    };
    return await window.leggiAgendaScritta();
  }));
  ok('la lavagna salvandosi scrive l\'agenda per il cantiere',
    agendaPrima.tipo === 'agenda' && agendaPrima.versione === 1);
  ok('ci stanno solo i dieci appuntamenti più vicini',
    agendaPrima.appuntamenti.length === 10, String(agendaPrima.appuntamenti.length));
  ok('in ordine, prima la mattina e poi il pomeriggio',
    agendaPrima.appuntamenti[0]?.cliente === 'Mattina' && agendaPrima.appuntamenti[1]?.cliente === 'Pomeriggio',
    agendaPrima.appuntamenti.map(a => a.cliente).join(' → '));
  ok('quello di ieri non ci sta: l\'agenda guarda avanti',
    !agendaPrima.appuntamenti.some(a => a.cliente === 'Ieri'));
  ok('e nemmeno quello che è ancora in coda, che non ha un giorno suo',
    !agendaPrima.appuntamenti.some(a => a.cliente === 'In coda'));
  ok('le note ci sono: sono l\'unica cosa che fa il giro completo',
    agendaPrima.appuntamenti[1]?.note === 'chiedere della chiave del cancello');

  // «Li aggiorna alla modifica del calendario»: non c'è un bottone da ricordarsi.
  const agendaScritta = await pagU.evaluate(async () => {
    const l = LAVAGNA.lavori.find(x => x.cliente === 'Mattina');
    await spostaLavoro(l.id, window.GIORNI.dopo, 'pomeriggio');
    return await window.leggiAgendaScritta();
  });
  const agenda = JSON.parse(agendaScritta);
  const spostato = (agenda.appuntamenti || []).find(a => a.cliente === 'Mattina');
  ok('spostando un cartellino l\'agenda si riscrive da sola',
    !!spostato && spostato.giorno === await pagU.evaluate(() => window.GIORNI.dopo),
    spostato && spostato.giorno);
  // Il vincolo che conta: quello che non parte non si può leggere per strada.
  // L'ora detta al cliente sì: è arrivata dopo, ed è la cosa che in giardino serve
  // di più. La stima delle ore di lavoro no. E un sì/no e un codice per dire se è
  // un sopralluogo, che non dicono niente di nessuno.
  ok('niente indirizzi, ore, requisiti o prezzi nell\'agenda',
    agenda.appuntamenti.length > 0 &&
    agenda.appuntamenti.every(a => Object.keys(a).sort().join(',') === 'cliente,giorno,id,mezza,note,ora,sopralluogo') &&
    !agendaScritta.includes('Tigli') && !agendaScritta.includes('piattaforma'),
    Object.keys(agenda.appuntamenti[0] || {}).join(','));

  // Un'agenda scritta lunedì, giovedì partiva ancora da lunedì: aprendo l'ufficio
  // la si rifà da oggi, una volta al giorno.
  const rinfrescata = await pagU.evaluate(async () => {
    const vecchia = JSON.parse(await window.leggiAgendaScritta());
    vecchia.da = '2026-01-05';
    await scriviTesto(window.RADICE, 'agenda.json', JSON.stringify(vecchia));
    await rinfrescaAgenda();
    const dopo = JSON.parse(await window.leggiAgendaScritta());
    // e se è già di oggi non la si riscrive
    const scritture = [];
    const scriviVera = window.scriviTesto;
    window.scriviTesto = async (c, nome, t) => { scritture.push(nome); return scriviVera(c, nome, t); };
    await rinfrescaAgenda();
    window.scriviTesto = scriviVera;
    return { da: dopo.da, oggi: isoData(new Date()), riscritte: scritture.length };
  });
  ok('aprendo l\'ufficio l\'agenda vecchia si rifà da oggi', rinfrescata.da === rinfrescata.oggi, JSON.stringify(rinfrescata));
  ok('e una di oggi non si riscrive a ogni giro', rinfrescata.riscritte === 0, JSON.stringify(rinfrescata));

  // ── I SOPRALLUOGHI: DALLA LAVAGNA AL RILIEVO ──
  // L'ufficio mette un sopralluogo con via e telefono; in giardino servono —
  // dove andare, chi chiamare — ma sono dati di persone vere, e l'agenda si legge
  // con l'indirizzo e basta. Quindi viaggiano in un file a parte, che lo script
  // consegna solo con la chiave.
  const conSopralluogo = await pagU.evaluate(async () => {
    LAVAGNA.lavori.push(sistemaLavoro({ id: 'sop-1', cliente: 'Anna Verdi', luogo: 'Lavis',
      via: 'Via delle Rose 3', telefono: '333 9876543', email: 'anna@esempio.it',
      note: 'vuole una siepe sul confine', sopralluogo: true, stato: 'matita',
      giorno: window.GIORNI.dopo, mezza: 'mattina' }));
    LAVAGNA.lavori.push(sistemaLavoro({ id: 'sop-coda', cliente: 'Ancora in coda', via: 'Via X 1',
      telefono: '000', sopralluogo: true, stato: 'lista' }));
    await salvaLavagna();
    let sop = '{}';
    try { sop = await leggiTesto(window.RADICE, 'sopralluoghi.json'); } catch (e) { sop = '{"mancante":true}'; }
    return { agenda: await window.leggiAgendaScritta(), sop };
  });
  ok('salvando la lavagna si scrive anche il file dei sopralluoghi',
    !conSopralluogo.sop.includes('mancante'), conSopralluogo.sop.slice(0, 80));
  // Il vincolo che conta: via e telefono non escono per la strada senza chiave.
  ok('via, telefono e mail di un sopralluogo non finiscono nell\'agenda',
    !conSopralluogo.agenda.includes('Via delle Rose') && !conSopralluogo.agenda.includes('333 9876543') &&
    !conSopralluogo.agenda.includes('anna@esempio.it'));
  ok('ma l\'agenda dice che è un sopralluogo, e quale',
    JSON.parse(conSopralluogo.agenda).appuntamenti.some(a => a.sopralluogo && a.id === 'sop-1'));
  const sopScritti = JSON.parse(conSopralluogo.sop);
  ok('il file dei sopralluoghi porta via, paese, telefono e mail',
    sopScritti.sopralluoghi?.some(x => x.id === 'sop-1' && x.via === 'Via delle Rose 3' &&
      x.paese === 'Lavis' && x.telefono === '333 9876543'), JSON.stringify(sopScritti.sopralluoghi));
  // Uno ancora in coda non ha un momento suo: la stessa regola dell'agenda.
  ok('e solo quelli piazzati su un giorno, non quelli ancora in coda',
    !conSopralluogo.sop.includes('Ancora in coda'));
  ok('i lavori normali nel file dei sopralluoghi non ci sono',
    sopScritti.sopralluoghi?.every(x => x.id.startsWith('sop')));
  // Via e telefono di ogni appuntamento in agenda viaggiano lì, a parte: dal lavoro
  // o dall'anagrafica dell'ufficio. Nell'agenda, che si legge senza chiave, mai.
  const contattiAgenda = await pagU.evaluate(async () => {
    CLIENTI.push({ id: 'cli-contatti', nome: 'Paolo Neri', indirizzo: 'Via dei Campi 9', citta: 'Mezzocorona',
      telefono: '0461 555 123', email: '' });
    LAVAGNA.lavori.push(sistemaLavoro({ id: 'lav-contatti', cliente: 'paolo neri ', stato: 'confermato',
      giorno: window.GIORNI.dopo, mezza: 'pomeriggio', note: 'taglio' }));
    await salvaLavagna();
    const sop = JSON.parse(await leggiTesto(window.RADICE, 'sopralluoghi.json'));
    const agenda = await window.leggiAgendaScritta();
    LAVAGNA.lavori = LAVAGNA.lavori.filter(l => l.id !== 'lav-contatti');
    CLIENTI = CLIENTI.filter(c => c.id !== 'cli-contatti');
    await salvaLavagna();
    return { contatti: sop.contatti || [], agenda };
  });
  ok('il file dei sopralluoghi porta via e telefono anche degli altri appuntamenti, dall\'anagrafica',
    contattiAgenda.contatti.some(c => c.id === 'lav-contatti' && c.via === 'Via dei Campi 9' &&
      c.paese === 'Mezzocorona' && c.telefono === '0461 555 123') &&
    contattiAgenda.contatti.some(c => c.id === 'sop-1' && c.telefono === '333 9876543'), JSON.stringify(contattiAgenda.contatti));
  ok('e nell\'agenda resta il solo codice, senza via né telefono',
    JSON.parse(contattiAgenda.agenda).appuntamenti.some(a => a.id === 'lav-contatti') &&
    !contattiAgenda.agenda.includes('0461 555 123') && !contattiAgenda.agenda.includes('Via dei Campi'));
  // Nel modulo i contatti compaiono solo per un sopralluogo: su un lavoro
  // normale sarebbero tre caselle vuote in più.
  const moduloContatti = await pagU.evaluate(() => {
    vaiA('lavagna');
    apriModuloLavoro();
    const prima = document.getElementById('n-contatti').style.display;
    document.getElementById('n-sopralluogo').checked = true;
    mostraContattiSopralluogo();
    const dopo = document.getElementById('n-contatti').style.display;
    chiudiModuloLavoro();
    return { prima, dopo };
  });
  ok('nel modulo i contatti compaiono solo spuntando «sopralluogo»',
    moduloContatti.prima === 'none' && moduloContatti.dopo === 'block', JSON.stringify(moduloContatti));
  // Anche dal computer il lavoro si etichetta, e correggendolo le spunte ci sono.
  // ── la pioggia sulla lavagna ──
  // Un segnaposto, non un lavoro: nasce in cima alla coda, si trascina sul giorno
  // e lo occupa tutto; non ha matita né penna, e va in agenda perché in giardino
  // si sappia che quel giorno non si lavora.
  const pioggia = await pagU.evaluate(async () => {
    vaiA('lavagna');
    const bottone = [...document.querySelectorAll('#pagina-lavagna button')].some(b => b.textContent.includes('Giorno di pioggia'));
    await aggiungiPioggia();
    const l = LAVAGNA.lavori.find(x => x.pioggia);
    const primoInCoda = document.querySelector('#pagina-lavagna .coda-lista.pronti article');
    const oggi = isoData(new Date());
    await spostaLavoro(l.id, oggi, 'mattina');
    SETTIMANA = lunediDi(new Date());
    disegnaLavagna();
    const statoPrima = l.stato;
    await cambiaPenna(l.id);
    await spuntaFatto(l.id);
    const giorno = [...document.querySelectorAll('#pagina-lavagna .meteo-giorno')].find(x => x.dataset.giorno === oggi);
    // Il pomeriggio ha un cartellino suo, col velo della pioggia.
    const seguito = document.querySelector('#pagina-lavagna article.seguito[data-lavoro="' + l.id + '"]');
    const pomeriggio = !!seguito && seguito.textContent.includes('Pioggia') && seguito.textContent.includes('continua da');
    const pieno = !!seguito && seguito.classList.contains('pioggia') &&
      getComputedStyle(seguito).backgroundImage.includes('gradient');
    const agenda = costruisciAgenda(LAVAGNA.lavori).appuntamenti.find(a => a.cliente === 'Pioggia');
    const r = { bottone, mezze: l.mezze, primo: primoInCoda && primoInCoda.classList.contains('pioggia'),
      piazzato: piazzato(l), pomeriggio, pieno, statoUguale: l.stato === statoPrima && !l.fatto,
      agenda: agenda ? agenda.giorno + '|' + agenda.note : '',
      senzaPaese: giorno ? giorno.textContent : 'nessuna testata' };
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => !x.pioggia);
    await salvaLavagna();
    disegnaLavagna();
    return r;
  });
  ok('accanto a «+ Aggiungi appuntamento» c\'è il giorno di pioggia, che nasce in cima alla coda largo un giorno',
    pioggia.bottone && pioggia.mezze === 2 && pioggia.primo, JSON.stringify(pioggia));
  ok('trascinato sul giorno lo occupa tutto, e non ha matita, penna né spunta',
    pioggia.piazzato && pioggia.pomeriggio && pioggia.statoUguale, JSON.stringify(pioggia));
  ok('e dove prosegue c\'è un cartellino col velo della pioggia', pioggia.pieno, JSON.stringify(pioggia));
  // ── le assenze ──
  // Come la pioggia, un segnaposto: chi non c'è, perché e per quanto. Il perché
  // resta in ufficio: sull'agenda, che si legge senza chiave, va solo il nome.
  const assenza = await pagU.evaluate(async () => {
    vaiA('lavagna');
    const r = {};
    r.bottone = [...document.querySelectorAll('#pagina-lavagna button')].some(b => b.textContent.includes('Assenza'));
    apriModuloAssenza();
    document.getElementById('a-chi').value = '';
    const prima = LAVAGNA.lavori.length;
    await salvaModuloAssenza();
    r.senzaNome = LAVAGNA.lavori.length === prima;
    document.getElementById('a-chi').value = "Matteo non c'è";
    document.getElementById('a-perche').value = 'visita medica';
    document.getElementById('a-durata').value = '4';
    await salvaModuloAssenza();
    const l = LAVAGNA.lavori.find(x => x.assenza);
    r.campi = l ? [l.cliente, l.note, l.mezze, l.stato].join('|') : '';
    const primo = document.querySelector('#pagina-lavagna .coda-lista.pronti article');
    r.primo = !!primo && primo.classList.contains('assenza');
    const oggi = isoData(new Date());
    await spostaLavoro(l.id, oggi, 'mattina');
    SETTIMANA = lunediDi(new Date());
    disegnaLavagna();
    const carta = document.querySelector('#pagina-lavagna .mezza-corpo article.assenza[data-lavoro="' + l.id + '"]');
    r.carta = carta ? carta.textContent : '';
    r.colore = carta ? getComputedStyle(carta).backgroundColor : '';
    r.prosegue = !!document.querySelector('#pagina-lavagna article.seguito.assenza[data-lavoro="' + l.id + '"]');
    const statoPrima = l.stato;
    await cambiaPenna(l.id);
    await spuntaFatto(l.id);
    r.nienteStati = l.stato === statoPrima && !l.fatto;
    const voce = costruisciAgenda(LAVAGNA.lavori).appuntamenti.find(a => a.id === l.id);
    r.agenda = voce ? voce.cliente + '|' + voce.note : 'assente';
    // Si corregge col suo modulo, restando al suo giorno.
    apriModuloAssenza(l.id);
    document.getElementById('a-perche').value = 'ferie';
    await salvaModuloAssenza();
    r.corretta = l.note === 'ferie' && l.giorno === oggi;
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => !x.assenza);
    await salvaLavagna();
    disegnaLavagna();
    return r;
  });
  ok('accanto alla pioggia c\'è «Assenza», e senza chi non c\'è non si mette niente',
    assenza.bottone && assenza.senzaNome, JSON.stringify(assenza));
  ok('l\'assenza ha chi, perché e quanto dura, e nasce in cima alla coda',
    assenza.campi === "Matteo non c'è|visita medica|4|lista" && assenza.primo, JSON.stringify(assenza));
  ok('sul giorno è rossa pallida, dice chi e perché, e prosegue come gli altri',
    assenza.carta.includes("Matteo non c'è") && assenza.carta.includes('visita medica') &&
    assenza.colore === 'rgb(251, 236, 234)' && assenza.prosegue, JSON.stringify(assenza));
  ok('non ha matita, penna né spunta', assenza.nienteStati, JSON.stringify(assenza));
  ok('sull\'agenda dei telefoni va il nome e non il perché', assenza.agenda === "Matteo non c'è|", assenza.agenda);
  ok('e si corregge col suo modulo, restando al suo giorno', assenza.corretta, JSON.stringify(assenza));
  // Lo stesso per un lavoro: il pomeriggio preso ha il colore del suo stato.
  const prosegue = await pagU.evaluate(async () => {
    const oggi = isoData(new Date());
    const l = sistemaLavoro({ cliente: 'Prova Lunga', note: 'siepe', stato: 'lista', mezze: 2 });
    LAVAGNA.lavori.push(l);
    await spostaLavoro(l.id, oggi, 'mattina');
    l.stato = 'confermato';
    SETTIMANA = lunediDi(new Date());
    disegnaLavagna();
    const sel = () => document.querySelector('#pagina-lavagna article.seguito[data-lavoro="' + l.id + '"]');
    const verde = sel() && sel().classList.contains('confermato') &&
      getComputedStyle(sel()).backgroundColor === 'rgb(241, 250, 243)';
    // Grande come il cartellino da cui parte, non una fascia che riempie la mezza.
    const primo = document.querySelector('#pagina-lavagna article.cartellino:not(.seguito)[data-lavoro="' + l.id + '"]');
    const alto = sel() && primo && Math.abs(sel().getBoundingClientRect().width - primo.getBoundingClientRect().width) < 2 &&
      sel().getBoundingClientRect().height <= primo.getBoundingClientRect().height + 2;
    l.fatto = true;
    disegnaLavagna();
    const blu = sel() && sel().classList.contains('fatto');
    l.fatto = false; l.stato = 'matita';
    disegnaLavagna();
    const grigio = sel() && sel().classList.contains('matita');
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => x !== l);
    await salvaLavagna();
    disegnaLavagna();
    return { verde, blu, grigio, alto };
  });
  ok('un lavoro che prosegue ha nella mezza giornata dopo un cartellino col colore del suo',
    prosegue.verde && prosegue.blu && prosegue.grigio, JSON.stringify(prosegue));
  ok('e grande come gli altri, non una fascia che riempie la mezza giornata', prosegue.alto, JSON.stringify(prosegue));

  // Un lavoro cominciato di domenica che prosegue al lunedì: il nome del giorno
  // veniva da un elenco che si ferma al sabato, e la lavagna non si disegnava più.
  const domenica = await pagU.evaluate(() => {
    const lun = lunediDi(new Date());
    const dom = new Date(lun); dom.setDate(lun.getDate() - 1);
    const l = sistemaLavoro({ cliente: 'Prova Domenica', note: 'x', stato: 'matita',
      giorno: isoData(dom), mezza: 'pomeriggio', mezze: 2 });
    LAVAGNA.lavori.push(l);
    SETTIMANA = lun;
    let errore = '';
    try { disegnaLavagna(); } catch (e) { errore = e.message; }
    const testo = (document.querySelector('#pagina-lavagna article.seguito[data-lavoro="' + l.id + '"]') || {}).textContent || '';
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => x !== l);
    disegnaLavagna();
    return { errore, testo };
  });
  ok('un lavoro cominciato di domenica non blocca la lavagna, e dice da che giorno continua',
    !domenica.errore && domenica.testo.includes('continua da dom'), JSON.stringify(domenica));

  // L'ordine dentro una mezza giornata lo decide chi pianifica: lasciato sopra un
  // cartellino va prima di quello, nello spazio libero va in fondo.
  const riordino = await pagU.evaluate(async () => {
    const oggi = isoData(new Date());
    const nuovi = ['Ordine A', 'Ordine B', 'Ordine C', 'Ordine D'].map(n =>
      sistemaLavoro({ cliente: n, note: 'prova', stato: 'lista' }));
    LAVAGNA.lavori.push(...nuovi);
    const [A, B, C, D] = nuovi;
    for (const l of [A, B, C]) await spostaLavoro(l.id, oggi, 'mattina');
    await spostaLavoro(D.id, oggi, 'pomeriggio');
    SETTIMANA = lunediDi(new Date());
    disegnaLavagna();
    const zona = m => document.querySelector('#pagina-lavagna .mezza-corpo[data-giorno="' + oggi + '"]' +
      (m === 'mattina' ? '' : ':not(:first-of-type)'));
    const zone = () => [...document.querySelectorAll('#pagina-lavagna .mezza-corpo[data-giorno="' + oggi + '"]')];
    const nomi = z => [...z.querySelectorAll('article.cartellino')].map(x => x.textContent.match(/Ordine \w/)?.[0]).filter(Boolean).join(',');
    const carta = (z, l) => z.querySelector('article[data-lavoro="' + l.id + '"]');
    const lascia = async (l, z, sopra) => {
      TRASCINATO = l.id;
      const e = { preventDefault() {}, target: sopra || z };
      sopraZona(e, z);
      const segnato = !!(sopra && sopra.classList.contains('prima-qui'));
      await rilascia(e, z, oggi, z === zone()[0] ? 'mattina' : 'pomeriggio');
      return segnato;
    };
    const r = { inizio: nomi(zone()[0]) };
    // C lasciato sopra A: va prima di A, e la riga ocra lo diceva.
    r.segno = await lascia(C, zone()[0], carta(zone()[0], A));
    r.cSuA = nomi(zone()[0]);
    // A nello spazio libero: va in fondo.
    r.aInFondo = (await lascia(A, zone()[0], null), nomi(zone()[0]));
    // D dal pomeriggio sopra B: cambia mezza giornata e si mette prima di B.
    await lascia(D, zone()[0], carta(zone()[0], B));
    r.dSuB = nomi(zone()[0]);
    r.dMattina = D.mezza === 'mattina';
    // Riordinare un confermato nella stessa mezza giornata non chiede niente.
    B.stato = 'confermato';
    disegnaLavagna();
    const conferma = window.confirm;
    let chieste = 0;
    window.confirm = () => { chieste++; return true; };
    await lascia(B, zone()[0], carta(zone()[0], C));
    window.confirm = conferma;
    r.bPrimo = nomi(zone()[0]);
    r.chieste = chieste;
    // L'agenda dei telefoni segue lo stesso ordine.
    r.agenda = costruisciAgenda(LAVAGNA.lavori).appuntamenti.filter(x => /^Ordine/.test(x.cliente)).map(x => x.cliente.slice(-1)).join(',');
    r.suFile = JSON.parse(await leggiTesto(CARTELLA, 'lavagna.json')).lavori
      .filter(x => /^Ordine/.test(x.cliente)).map(x => x.cliente.slice(-1)).join(',');
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => !/^Ordine/.test(x.cliente));
    await salvaLavagna();
    disegnaLavagna();
    return r;
  });
  ok('in una mezza giornata i lavori stanno nell\'ordine in cui li metti', riordino.inizio === 'Ordine A,Ordine B,Ordine C', JSON.stringify(riordino));
  ok('lasciato sopra un cartellino, va prima di quello, e la riga ocra lo dice prima',
    riordino.segno && riordino.cSuA === 'Ordine C,Ordine A,Ordine B', JSON.stringify(riordino));
  ok('nello spazio libero, va in fondo', riordino.aInFondo === 'Ordine C,Ordine B,Ordine A', JSON.stringify(riordino));
  ok('anche arrivando da un\'altra mezza giornata si mette dove lo lasci',
    riordino.dSuB === 'Ordine C,Ordine D,Ordine B,Ordine A' && riordino.dMattina, JSON.stringify(riordino));
  ok('riordinare un confermato nella stessa mezza giornata non chiede conferma',
    riordino.bPrimo === 'Ordine B,Ordine C,Ordine D,Ordine A' && riordino.chieste === 0, JSON.stringify(riordino));
  ok('e l\'ordine resta sul file e vale per l\'agenda dei telefoni',
    riordino.suFile === 'B,C,D,A' && riordino.agenda === 'B,C,D,A', JSON.stringify(riordino));
  // Un lavoro che prosegue è un cartellino come gli altri: ci si mette un
  // appuntamento dopo, e trascinandolo gli si cambia solo il posto lì dentro.
  const dopoSeguito = await pagU.evaluate(async () => {
    const oggi = isoData(new Date());
    const lungo = sistemaLavoro({ cliente: 'Seguito L', note: 'siepe', stato: 'lista', mezze: 2 });
    const breve = sistemaLavoro({ cliente: 'Seguito B', note: 'prato', stato: 'lista' });
    LAVAGNA.lavori.push(lungo, breve);
    await spostaLavoro(lungo.id, oggi, 'mattina');
    SETTIMANA = lunediDi(new Date());
    disegnaLavagna();
    const pomeriggio = () => [...document.querySelectorAll('#pagina-lavagna .mezza-corpo[data-giorno="' + oggi + '"]')][1];
    const nomi = () => [...pomeriggio().querySelectorAll('article.cartellino')].map(x => x.textContent.match(/Seguito \w/)?.[0]).join(',');
    const carta = l => pomeriggio().querySelector('article[data-lavoro="' + l.id + '"]');
    const lascia = async (l, sopra, da) => {
      if (da) iniziaTrascino({}, l.id, da.giorno, da.mezza); else iniziaTrascino({}, l.id);
      const z = da && da.zona ? da.zona : pomeriggio();
      const e = { preventDefault() {}, target: sopra || z };
      sopraZona(e, z);
      await rilascia(e, z, oggi, da && da.zona ? 'mattina' : 'pomeriggio');
    };
    const r = {};
    // Nello spazio libero, dopo quello che prosegue.
    await lascia(breve, null);
    r.dopo = nomi();
    // B lasciato sopra il cartellino che prosegue va prima di lui.
    await lascia(breve, carta(lungo));
    r.sopra = nomi();
    // E quello che prosegue, lasciato sopra B, torna prima di B: il lavoro resta dov'era.
    await lascia(lungo, carta(breve), { giorno: oggi, mezza: 'pomeriggio' });
    r.prima = nomi();
    r.fermo = lungo.giorno + '|' + lungo.mezza === oggi + '|mattina';
    // E portato su un'altra mezza giornata non sposta niente: lo dice.
    const zonaMattina = [...document.querySelectorAll('#pagina-lavagna .mezza-corpo[data-giorno="' + oggi + '"]')][0];
    await lascia(lungo, null, { giorno: oggi, mezza: 'pomeriggio', zona: zonaMattina });
    r.ancoraFermo = lungo.giorno + '|' + lungo.mezza === oggi + '|mattina';
    r.detto = document.getElementById('avviso').textContent;
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => !/^Seguito/.test(x.cliente));
    await salvaLavagna();
    disegnaLavagna();
    return r;
  });
  ok('dopo un lavoro che prosegue si può mettere un appuntamento', dopoSeguito.dopo === 'Seguito L,Seguito B', JSON.stringify(dopoSeguito));
  ok('e il cartellino che prosegue si riordina senza spostare il lavoro',
    dopoSeguito.sopra === 'Seguito B,Seguito L' && dopoSeguito.prima === 'Seguito L,Seguito B' && dopoSeguito.fermo,
    JSON.stringify(dopoSeguito));
  ok('portato su un\'altra mezza giornata non sposta niente, e dice da dove trascinarlo',
    dopoSeguito.ancoraFermo && dopoSeguito.detto.includes('cartellino da cui parte'), JSON.stringify(dopoSeguito));
  ok('e va in agenda, così in giardino si sa che quel giorno non si lavora',
    /^\d{4}-\d{2}-\d{2}\|non si lavora$/.test(pioggia.agenda), pioggia.agenda);

  // Le previsioni: col paese in Impostazioni, sopra ogni giorno la probabilità di
  // pioggia. Senza paese non si chiede niente a nessuno.
  const primaDelMeteo = meteoChieste;
  const meteo = await pagU.evaluate(async () => {
    const citta = IMPOSTAZIONI.citta;
    const senza = { chiesto: false };
    IMPOSTAZIONI.citta = '';
    METEO = null;
    await caricaMeteo();
    senza.meteo = METEO;
    IMPOSTAZIONI.citta = '38015 Lavis (TN)';
    try { localStorage.removeItem(CHIAVE_LUOGO_METEO); } catch (e) {}
    vaiA('lavagna');
    await new Promise(ok => setTimeout(ok, 300));
    const oggi = isoData(new Date());
    const el = [...document.querySelectorAll('#pagina-lavagna .meteo-giorno')].find(x => x.dataset.giorno === oggi);
    const r = { senza: senza.meteo, testo: el ? el.textContent : 'nessuna testata', luogo: METEO && METEO.luogo,
      titolo: el && el.querySelector('span') ? el.querySelector('span').title : '' };
    // Una seconda lavagna nella stessa ora non richiede niente.
    disegnaLavagna();
    await new Promise(ok => setTimeout(ok, 100));
    IMPOSTAZIONI.citta = citta;
    return r;
  });
  ok('senza il paese in Impostazioni le previsioni non si chiedono',
    meteo.senza === null && meteoChieste >= primaDelMeteo, JSON.stringify(meteo.senza));
  ok('col paese, sopra il giorno c\'è la nuvola con la probabilità di pioggia, e dice da dove viene',
    meteo.testo.includes('🌧️') && meteo.testo.includes('70%') && meteo.luogo === 'Lavis' &&
    meteo.titolo.includes('Lavis') && meteo.titolo.includes('Open-Meteo'), JSON.stringify(meteo));
  ok('e si chiedono una volta l\'ora, non a ogni mossa sulla lavagna', meteoChieste - primaDelMeteo === 1,
    String(meteoChieste - primaDelMeteo));
  // Il paese scritto in un altro modo si trova lo stesso; e quando le previsioni non
  // arrivano la lavagna dice perché, invece di perdere la nuvola in silenzio.
  const meteoScritto = await pagU.evaluate(async () => {
    const citta = IMPOSTAZIONI.citta;
    const r = {};
    IMPOSTAZIONI.citta = '38015 Lavis TN';
    METEO = null;
    try { localStorage.removeItem(CHIAVE_LUOGO_METEO); } catch (e) {}
    await caricaMeteo();
    r.cercato = JSON.parse(localStorage.getItem(CHIAVE_LUOGO_METEO) || '{}').paese;
    r.arrivato = !!(METEO && Object.keys(METEO.giorni).length) && !METEO_NON_ARRIVATO;
    IMPOSTAZIONI.citta = '';
    METEO = null;
    vaiA('lavagna');
    await new Promise(ok => setTimeout(ok, 100));
    r.nota = (document.getElementById('meteo-non-arrivato') || {}).textContent || '';
    IMPOSTAZIONI.citta = citta;
    METEO = null;
    METEO_NON_ARRIVATO = '';
    return r;
  });
  ok('«38015 Lavis TN» si cerca come Lavis, e le previsioni arrivano', meteoScritto.cercato === 'Lavis' && meteoScritto.arrivato,
    JSON.stringify(meteoScritto));
  ok('senza previsioni la lavagna dice perché', meteoScritto.nota.includes('manca il paese della sede'), JSON.stringify(meteoScritto));

  const tipiUfficio = await pagU.evaluate(async () => {
    vaiA('lavagna');
    apriModuloLavoro();
    document.getElementById('n-cliente').value = 'Tipi di Prova';
    document.querySelector('#n-tipi input[value="potature"]').checked = true;
    document.querySelector('#n-tipi input[value="prato"]').checked = true;
    await salvaModuloLavoro();
    const l = LAVAGNA.lavori.find(x => x.cliente === 'Tipi di Prova');
    const tipiSalvati = l.tipi.join();
    const carta = [...document.querySelectorAll('#pagina-lavagna article.cartellino')]
      .find(a => a.textContent.includes('Tipi di Prova'));
    const tag = carta ? [...carta.querySelectorAll('.tipo-cart')].map(x => x.textContent).join() : '';
    apriModuloLavoro(l.id);
    const spunte = [...document.querySelectorAll('#n-tipi input')].map(i => i.value + ':' + i.checked).join();
    document.querySelector('#n-tipi input[value="prato"]').checked = false;
    await salvaModuloLavoro();
    const dopo = LAVAGNA.lavori.find(x => x.cliente === 'Tipi di Prova').tipi.join();
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => x.cliente !== 'Tipi di Prova');
    await salvaLavagna();
    disegnaLavagna();
    return { tipi: tipiSalvati, tag, spunte, dopo,
      legenda: document.querySelector('.legenda-lavagna').textContent.includes('Potature') };
  });
  ok('anche dall\'ufficio un lavoro si etichetta, e la lavagna lo mostra in coda',
    tipiUfficio.tipi === 'potature,prato' && tipiUfficio.tag === 'Potature,Prato' && tipiUfficio.legenda,
    JSON.stringify(tipiUfficio));
  // Il telefono sotto il cliente, per tutti: sta sul cartellino e finisce nella
  // scheda dell'anagrafica — chi non c'è ci entra, a chi non l'ha si scrive, uno
  // diverso si chiede. Anche dalle prenotazioni che arrivano.
  const telLavagna = await pagU.evaluate(async () => {
    const r = {};
    const clientiPrima = CLIENTI.map(c => ({ ...c }));
    const conferma = window.confirm;
    vaiA('lavagna');
    apriModuloLavoro();
    const campo = document.getElementById('n-telefono');
    r.visibile = !!campo && !campo.closest('#n-contatti') &&
      campo.previousElementSibling && campo.previousElementSibling.id === 'n-clienti-noti';
    document.getElementById('n-cliente').value = 'Telefono Nuovo';
    document.getElementById('n-luogo').value = 'Lavis';
    campo.value = '333 111 2222';
    await salvaModuloLavoro();
    const nuovo = CLIENTI.find(c => c.nome === 'Telefono Nuovo');
    r.creato = !!nuovo && nuovo.telefono === '333 111 2222' && nuovo.citta === 'Lavis';
    r.lavoro = (LAVAGNA.lavori.find(l => l.cliente === 'Telefono Nuovo') || {}).telefono === '333 111 2222';
    const carta = [...document.querySelectorAll('#pagina-lavagna article.cartellino')].find(a => a.textContent.includes('Telefono Nuovo'));
    if (carta && !carta.querySelector('.telefono-cart')) carta.click();   // in coda si apre con un clic
    const aperta = [...document.querySelectorAll('#pagina-lavagna article.cartellino')].find(a => a.textContent.includes('Telefono Nuovo'));
    const link = aperta && aperta.querySelector('.telefono-cart a');
    r.link = link ? link.getAttribute('href') : '';
    r.suFile = await (async () => { await ricarica(); return (CLIENTI.find(c => c.nome === 'Telefono Nuovo') || {}).telefono; })();
    // Un cliente che c'è e non ha numero: si scrive.
    CLIENTI.push(sistemaCliente({ id: 'c-senza-tel', nome: 'Senza Numero', citta: 'Trento' }));
    await salvaClienti();
    vaiA('lavagna');
    apriModuloLavoro();
    document.getElementById('n-cliente').value = 'Senza Numero';
    document.getElementById('n-telefono').value = '0461 555';
    await salvaModuloLavoro();
    r.riempito = (CLIENTI.find(c => c.id === 'c-senza-tel') || {}).telefono === '0461 555';
    // Uno diverso si chiede: no lo lascia, sì lo cambia. Lo stesso numero scritto
    // con altri spazi non chiede niente.
    let domande = 0;
    window.confirm = () => { domande++; return false; };
    apriModuloLavoro();
    document.getElementById('n-cliente').value = 'Senza Numero';
    document.getElementById('n-telefono').value = '0461 55 5';
    await salvaModuloLavoro();
    r.stessoNonChiede = domande === 0;
    apriModuloLavoro();
    document.getElementById('n-cliente').value = 'Senza Numero';
    document.getElementById('n-telefono').value = '340 999 0000';
    await salvaModuloLavoro();
    r.noLasciato = domande === 1 && CLIENTI.find(c => c.id === 'c-senza-tel').telefono === '0461 555';
    window.confirm = () => true;
    apriModuloLavoro();
    document.getElementById('n-cliente').value = 'Senza Numero';
    document.getElementById('n-telefono').value = '340 999 0000';
    await salvaModuloLavoro();
    r.siCambiato = CLIENTI.find(c => c.id === 'c-senza-tel').telefono === '340 999 0000';
    window.confirm = conferma;
    // Correggendo un lavoro di prima senza numero, il campo prende quello dell'anagrafica.
    const vecchio = sistemaLavoro({ cliente: 'Senza Numero', stato: 'lista' });
    LAVAGNA.lavori.push(vecchio);
    apriModuloLavoro(vecchio.id);
    r.dallAnagrafica = document.getElementById('n-telefono').value === '340 999 0000';
    chiudiModuloLavoro();
    // Una prenotazione che arriva col telefono: sul lavoro, e nella scheda.
    const cartella = await CARTELLA.getDirectoryHandle('appuntamenti', { create: true });
    const doc = costruisciAppuntamento({ prenotazione: { PrenotazioneID: 'pren-capo-tel', Note: 'potatura', PrenotatoDa: 'Chiara' },
      cliente: { Cliente: 'Arrivato Col Numero', Citta: 'Zambana', Telefono: '347 000 1111' } });
    await scriviTesto(cartella, nomeFileAppuntamento(doc), JSON.stringify(doc));
    await ricarica();
    r.arrivatoLavoro = (LAVAGNA.lavori.find(l => l.da === 'pren-capo-tel') || {}).telefono === '347 000 1111';
    r.arrivatoScheda = (CLIENTI.find(c => c.nome === 'Arrivato Col Numero') || {}).telefono === '347 000 1111';
    // Si pulisce.
    await cartella.removeEntry(nomeFileAppuntamento(doc));
    LAVAGNA.lavori = LAVAGNA.lavori.filter(l => !['Telefono Nuovo', 'Senza Numero', 'Arrivato Col Numero'].includes(l.cliente));
    await salvaLavagna();
    CLIENTI = clientiPrima;
    await scriviClienti();
    await ricarica();
    vaiA('lavagna');
    return r;
  });
  ok('nel modulo della lavagna il telefono sta subito sotto il cliente, anche senza sopralluogo',
    telLavagna.visibile, JSON.stringify(telLavagna));
  ok('un cliente nuovo col telefono entra in anagrafica, e il numero resta sul file',
    telLavagna.creato && telLavagna.lavoro && telLavagna.suFile === '333 111 2222', JSON.stringify(telLavagna));
  ok('sul cartellino il numero si tocca per chiamare', telLavagna.link === 'tel:3331112222', JSON.stringify(telLavagna));
  ok('a un cliente senza numero si scrive, uno diverso si chiede, lo stesso no',
    telLavagna.riempito && telLavagna.stessoNonChiede && telLavagna.noLasciato && telLavagna.siCambiato, JSON.stringify(telLavagna));
  ok('correggendo un lavoro senza numero, il campo prende quello dell\'anagrafica',
    telLavagna.dallAnagrafica, JSON.stringify(telLavagna));
  ok('una prenotazione col telefono lo porta sul lavoro e nella scheda del cliente',
    telLavagna.arrivatoLavoro && telLavagna.arrivatoScheda, JSON.stringify(telLavagna));

  // Un appuntamento già piazzato si corregge senza toglierlo dal suo giorno, e il
  // bottone per aggiungerne uno sta fra la settimana e la coda.
  const piazzatoCorretto = await pagU.evaluate(async () => {
    vaiA('lavagna');
    SETTIMANA = lunediDi(new Date(window.GIORNI.dopo + 'T12:00:00'));
    disegnaLavagna();
    const carta = [...document.querySelectorAll('#pagina-lavagna .giorni article.cartellino')]
      .find(a => a.textContent.includes('Anna Verdi'));
    const matita = carta && [...carta.querySelectorAll('button')].find(b => b.title === 'Modifica');
    const stato = LAVAGNA.lavori.find(l => l.id === 'sop-1').stato;
    if (matita) matita.click();
    const modulo = document.getElementById('n-cliente');
    const nome = modulo && modulo.value;
    document.getElementById('n-note').value = 'vuole una siepe sul confine, portare il metro';
    await salvaModuloLavoro();
    const l = LAVAGNA.lavori.find(x => x.id === 'sop-1');
    const giorni = document.querySelector('#pagina-lavagna .giorni');
    const aggiungi = document.querySelector('#pagina-lavagna .aggiungi-lavagna');
    const coda = document.querySelector('#pagina-lavagna .coda-sotto');
    return { matita: !!matita, nome, note: l.note, giorno: l.giorno === window.GIORNI.dopo, stato: l.stato === stato,
      ordine: !!(giorni && aggiungi && coda) && giorni.nextElementSibling === aggiungi && aggiungi.nextElementSibling === coda,
      testo: aggiungi ? aggiungi.textContent : '' };
  });
  ok('un appuntamento già in lavagna ha la ✎ e si corregge restando al suo giorno',
    piazzatoCorretto.matita && piazzatoCorretto.nome === 'Anna Verdi' && piazzatoCorretto.note.includes('portare il metro') &&
    piazzatoCorretto.giorno && piazzatoCorretto.stato, JSON.stringify(piazzatoCorretto));
  ok('«+ Aggiungi appuntamento» sta subito sotto la settimana, sopra la coda',
    piazzatoCorretto.ordine && piazzatoCorretto.testo.includes('Aggiungi appuntamento'), JSON.stringify(piazzatoCorretto));
  ok('e correggendolo le spunte ci sono, e si tolgono',
    tipiUfficio.spunte === 'potature:true,prato:true' && tipiUfficio.dopo === 'potature', JSON.stringify(tipiUfficio));

  // E ora il giro completo: quel file esatto, letto dall'app del cantiere. Se le
  // due app non si capiscono si vede qui, come per il rapportino.
  await tornaOnline();
  agendaDalServizio = agendaScritta;
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(500);
  const scaricata = await page.evaluate(async u => {
    DB.impostazioni.UrlRapportini = u;
    const esito = await scaricaAgenda();
    navTo('prossimi');
    return { esito, quanti: DB.agenda?.appuntamenti.length || 0,
      atteso: DB.agenda?.appuntamenti[0]
        ? giornoScritto(DB.agenda.appuntamenti[0].giorno) : '—',
      primo: DB.agenda?.appuntamenti[0]?.giorno,
      giorni: document.querySelectorAll('#agenda-list .giorno-agenda').length,
      attesi: new Set(DB.agenda?.appuntamenti.map(a => a.giorno)).size,
      schermo: document.getElementById('agenda-list').innerHTML };
  }, CONSEGNA);
  ok('il telefono scarica l\'agenda scritta dall\'ufficio',
    scaricata.esito === true && scaricata.quanti === 10, JSON.stringify(scaricata.esito));
  ok('e la mostra con giorno, cliente e note',
    scaricata.schermo.includes(scaricata.atteso) && scaricata.atteso.includes(String(Number(scaricata.primo.slice(8)))) &&
    scaricata.giorni === scaricata.attesi &&
    scaricata.schermo.includes('Pomeriggio') &&
    scaricata.schermo.includes('chiedere della chiave del cancello'),
    scaricata.atteso + ' | ' + scaricata.schermo.slice(0, 160));

  // Sul telefono si vede da oggi in avanti, anche se l'agenda è di qualche giorno fa.
  const daOggi = await page.evaluate(() => {
    const prima = DB.agenda;
    const ieri = new Date(); ieri.setDate(ieri.getDate() - 1);
    DB.agenda = { ...prima, appuntamenti: [{ giorno: dataISO(ieri), mezza: 'mattina', cliente: 'Già passato', note: '', ora: '' },
      ...prima.appuntamenti] };
    renderAgenda();
    const html = document.getElementById('agenda-list').innerHTML;
    DB.agenda = prima; renderAgenda();
    return { passato: html.includes('Già passato'), futuri: prima.appuntamenti.some(a => html.includes(a.cliente)) };
  });
  ok('sul telefono l\'agenda parte da oggi, non dal giorno in cui è stata scritta',
    !daOggi.passato && daOggi.futuri, JSON.stringify(daOggi));

  // La home dice dove si va oggi; senza niente oggi, il primo giorno con qualcosa. E
  // non dice «libero»: un lavoro partito ieri e lungo tre giorni in agenda non c'è.
  const casa = await page.evaluate(() => {
    const prima = DB.agenda, r = {};
    const fra = n => { const d = new Date(); d.setDate(d.getDate() + n); return dataISO(d); };
    const testo = () => document.getElementById('home-agenda-titolo').textContent + ' | ' + document.getElementById('home-agenda').textContent.replace(/\s+/g, ' ');
    const con = appuntamenti => { DB.agenda = { ...prima, appuntamenti }; renderAgenda(); return testo(); };
    const a = (giorno, cliente, ora = '') => ({ giorno, mezza: 'pomeriggio', ora, cliente, note: 'nota <b>di prova</b>' });
    r.oggi = con([a(fra(-1), 'Di ieri'), a(fra(0), 'Primo', '14:30'), a(fra(0), 'Secondo'), a(fra(2), 'Terzo')]);
    r.dopo = con([a(fra(2), 'Terzo')]);
    r.niente = con([]);
    r.grassetti = (() => { con([a(fra(0), 'Primo')]); return document.querySelectorAll('#home-agenda small b, #agenda-list small b').length; })();
    DB.agenda = null; renderAgenda(); r.mai = testo();
    DB.agenda = prima; renderAgenda();
    // Riaperta il mattino dopo, l'app sospesa non deve mostrare i lavori di ieri.
    document.getElementById('testata-data').textContent = 'ieri'; giornoMostrato = fra(-1); agendaScaricataA = Date.now();
    document.dispatchEvent(new Event('visibilitychange'));
    r.risveglio = document.getElementById('testata-data').textContent;
    return r;
  });
  ok('la home dice i lavori di oggi, con l\'ora, e non quelli di ieri o di dopodomani',
    casa.oggi.startsWith('Oggi |') && casa.oggi.includes('14:30') && casa.oggi.includes('Primo') && casa.oggi.includes('Pomeriggio') &&
    casa.oggi.includes('Secondo') && !casa.oggi.includes('Di ieri') && !casa.oggi.includes('Terzo'), casa.oggi);
  ok('senza lavori oggi mostra il primo giorno con qualcosa, e lo dice',
    casa.dopo.startsWith('Prossimo giorno · ') && casa.dopo.includes('Oggi non ne comincia nessuno') && casa.dopo.includes('Terzo'), casa.dopo);
  ok('un\'agenda vuota e una mai scaricata non si somigliano',
    casa.niente.includes('Niente in programma') && casa.mai.includes('scaricali da Prossimi'), casa.niente + ' / ' + casa.mai);
  ok('le note dell\'agenda restano testo', casa.grassetti === 0);
  ok('riaperta il giorno dopo, la home si rifà', casa.risveglio !== 'ieri', casa.risveglio);

  // Con la chiave, accanto a ogni appuntamento via e telefono, da toccare per
  // chiamare. Senza, la pagina dice da dove arrivano.
  const agendaContatti = await page.evaluate(() => {
    const prima = { agenda: DB.agenda, sop: DB.sopralluoghi, chiave: DB.impostazioni.ChiaveLettura };
    const a = DB.agenda.appuntamenti[0];
    DB.agenda = { ...prima.agenda, appuntamenti: [{ ...a, id: 'lav-x' }] };
    DB.sopralluoghi = { sopralluoghi: [], contatti: [{ id: 'lav-x', via: 'Via dei Campi 9', paese: 'Mezzocorona', telefono: '0461 555 123' }] };
    DB.impostazioni.ChiaveLettura = 'segreta';
    renderAgenda();
    const con = document.getElementById('agenda-list').innerHTML;
    DB.sopralluoghi = null;
    DB.impostazioni.ChiaveLettura = '';
    renderAgenda();
    const senza = document.getElementById('agenda-list').innerHTML;
    DB.agenda = prima.agenda; DB.sopralluoghi = prima.sop; DB.impostazioni.ChiaveLettura = prima.chiave;
    renderAgenda();
    return { con, senza };
  });
  ok('con la chiave l\'agenda del telefono mostra via e telefono, e il numero si chiama',
    agendaContatti.con.includes('Via dei Campi 9, Mezzocorona') && agendaContatti.con.includes('href="tel:0461555123"'),
    agendaContatti.con.slice(0, 300));
  ok('senza la chiave non ci sono, e la pagina dice che arrivano con la chiave',
    !agendaContatti.senza.includes('0461') && agendaContatti.senza.includes('arrivano'), agendaContatti.senza.slice(-200));

  // ── IL TELEFONO LEGGE I SOPRALLUOGHI ──
  // Con la chiave arrivano completi; senza, si vedono lo stesso dall'agenda col
  // solo nome, e la pagina dice cosa manca.
  let chiaviRicevute = [];
  // Il telefono prende l'agenda nuova, quella col sopralluogo; e la consegna del
  // rilievo che nasce qui va intercettata, o partirebbe verso la rete vera.
  agendaDalServizio = conSopralluogo.agenda;
  await page.evaluate(() => scaricaAgenda());
  await ctx.route(CONSEGNA, r => r.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify({ status: 'ok' }) }));
  await ctx.route(CONSEGNA + '?documento=sopralluoghi*', r => {
    const chiave = new URL(r.request().url()).searchParams.get('chiave') || '';
    chiaviRicevute.push(chiave);
    return r.fulfill({ status: 200, contentType: 'application/json',
      body: chiave === 'giusta' ? conSopralluogo.sop
        : JSON.stringify({ status: 'error', msg: 'chiave sbagliata' }) });
  });
  const senzaChiave = await page.evaluate(async () => {
    DB.impostazioni.ChiaveLettura = '';
    DB.sopralluoghi = null;
    const esito = await scaricaSopralluoghi();
    navTo('rilievi');
    return { esito, html: document.getElementById('sopralluoghi-list').innerHTML };
  });
  // Una richiesta che si sa già rifiutata è solo un errore in più da leggere.
  ok('senza chiave i sopralluoghi non si chiedono nemmeno', senzaChiave.esito === false &&
    chiaviRicevute.length === 0, String(chiaviRicevute.length));
  ok('ma si vedono lo stesso, dall\'agenda, col solo nome',
    senzaChiave.html.includes('Anna Verdi') && !senzaChiave.html.includes('Via delle Rose'),
    senzaChiave.html.slice(0, 160));
  ok('e la pagina dice che via e telefono arrivano con la chiave',
    senzaChiave.html.includes('chiave'));
  const chiaveSbagliata = await page.evaluate(async () => {
    DB.impostazioni.ChiaveLettura = 'sbagliata';
    await scaricaSopralluoghi();
    return document.getElementById('sopralluoghi-list').innerHTML;
  });
  // Una chiave sbagliata non deve sembrare «nessun sopralluogo».
  ok('una chiave sbagliata si legge sulla pagina, non sembra un elenco vuoto',
    chiaveSbagliata.includes('chiave sbagliata') && chiaveSbagliata.includes('Anna Verdi'),
    chiaveSbagliata.slice(0, 160));
  const conChiave = await page.evaluate(async () => {
    DB.impostazioni.ChiaveLettura = 'giusta';
    const esito = await scaricaSopralluoghi();
    return { esito, html: document.getElementById('sopralluoghi-list').innerHTML };
  });
  ok('con la chiave giusta arrivano via e telefono',
    conChiave.esito === true && conChiave.html.includes('Via delle Rose 3') &&
    conChiave.html.includes('tel:3339876543'), conChiave.html.slice(0, 200));
  ok('e restano per quando il campo manca',
    await page.evaluate(() => normalizzaDB(JSON.parse(JSON.stringify(DB))).sopralluoghi?.sopralluoghi.length) === 1);

  // Al tocco si apre il rilievo con l'anagrafica già scritta, da correggere
  // invece che da ribattere col cliente davanti.
  const precompilato = await page.evaluate(() => {
    apriRilievo('sop-1');
    const a = anagraficaRilievo();
    return { a, sop: document.getElementById('f-ril-sopralluogo').value,
      da: document.getElementById('f-ril-da').textContent };
  });
  ok('il rilievo del sopralluogo nasce con nome, via, paese, telefono e mail',
    precompilato.a.Cliente === 'Anna Verdi' && precompilato.a.Indirizzo === 'Via delle Rose 3' &&
    precompilato.a.Citta === 'Lavis' && precompilato.a.Telefono === '333 9876543' &&
    precompilato.a.Email === 'anna@esempio.it', JSON.stringify(precompilato.a));
  ok('e dice da quale sopralluogo arriva, con le note dell\'ufficio',
    precompilato.da.includes('Dal sopralluogo') && precompilato.da.includes('siepe sul confine'));
  const fattoDaSop = await page.evaluate(async () => {
    scegliDaElencoRilievo('piante');
    lavorazioniRilievo[0].Misura = 40;
    await salvaRilievo();
    const r = DB.rilievi[DB.rilievi.length - 1];
    const doc = costruisciRilievo({ rilievo: r, cliente: null, voci: DB.voci });
    renderSopralluoghi();
    return { sop: doc.sopralluogo, html: document.getElementById('sopralluoghi-list').innerHTML };
  });
  ok('il rilievo porta con sé il filo del sopralluogo', fattoDaSop.sop === 'sop-1');
  ok('e il sopralluogo sulla pagina si segna fatto', fattoDaSop.html.includes('Rilievo mandato'));
  await page.waitForTimeout(400);
  // La chiave si toglie — anche dal salvato: una ricarica più avanti nel giro la
  // ritroverebbe, e chiederebbe i sopralluoghi a un indirizzo che non c'è più.
  await page.evaluate(async () => { DB.impostazioni.ChiaveLettura = ''; await salvaDB({ conta: false }); });
  await ctx.unroute(CONSEGNA + '?documento=sopralluoghi*');
  await ctx.unroute(CONSEGNA);

  // In giardino il campo spesso non c'è, ed è lì che l'agenda serve.
  await ctx.setOffline(true);
  await page.goto(BASE, { waitUntil: 'load' });
  await page.waitForTimeout(600);
  ok('senza rete resta l\'agenda scaricata prima',
    await page.evaluate(() => { navTo('prossimi'); return DB.agenda?.appuntamenti.length; }) === 10);
  ok('e non finge di aggiornarla',
    await page.evaluate(async () => await scaricaAgenda()) === false);

  // Un'agenda di un'altra versione si rifiuta, e quella di prima resta: mostrarne
  // una letta a metà manderebbe qualcuno nel posto sbagliato.
  await tornaOnline();
  agendaDalServizio = JSON.stringify({ tipo: 'agenda', versione: 99, appuntamenti: [] });
  const primaDiRifiutare = agendaChieste;
  ok('un\'agenda di un\'altra versione non sostituisce quella buona',
    await page.evaluate(async () => {
      const esito = await scaricaAgenda();
      return esito === false && DB.agenda?.appuntamenti.length === 10;
    }));
  // Senza questo la verifica sopra passerebbe anche se il documento non fosse
  // mai stato chiesto: «false» lo restituisce anche chi si è fermato prima.
  ok('e per dirlo l\'ha davvero chiesta', agendaChieste > primaDiRifiutare,
    primaDiRifiutare + ' → ' + agendaChieste);

  // Apps Script risponde 200 con una pagina HTML quando fallisce: la stessa
  // trappola dell'invio, e vale anche in lettura.
  tipoAgenda = 'text/html';
  agendaDalServizio = '<html>Errore</html>';
  ok('una pagina HTML al posto dell\'agenda non cancella quella che c\'è',
    await page.evaluate(async () => {
      const esito = await scaricaAgenda();
      return esito === false && DB.agenda?.appuntamenti.length === 10;
    }));

  // ── un'anagrafica sola ──
  // La tiene l'ufficio. Il telefono la scarica con la chiave e manda le sue
  // modifiche coi soli campi cambiati; l'ufficio le applica da sé. Si prova il
  // giro intero: telefono → script → ufficio → script → telefono.
  const postati = [];
  await ctx.route(CONSEGNA, r => {
    const doc = JSON.parse(r.request().postData() || '{}');
    postati.push(doc);
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok' }) });
  });
  const telA = await page.evaluate(async url => {
    DB.impostazioni.UrlRapportini = url;
    DB.impostazioni.ChiaveLettura = 'giusta';
    DB.coda = DB.coda.filter(v => v.tipo !== 'cliente');
    DB.modificheClienti = [];
    // La coda si ferma un momento: si guardano i documenti prima che partano, o
    // la consegna — che il salvataggio fa partire da sé — li porterebbe via.
    invioInCorso = true;
    // Un cliente nuovo scritto in giardino, con telefono e mail.
    openNuovoCliente();
    document.getElementById('f-cliente-nome').value = 'Sincro Nuovo';
    document.getElementById('f-cliente-citta').value = 'Lavis';
    document.getElementById('f-cliente-telefono').value = '333 1112223';
    document.getElementById('f-cliente-email').value = 'sincro@esempio.it';
    await saveCliente();
    const c = DB.clienti.find(x => x.Cliente === 'Sincro Nuovo');
    const nuovo = DB.coda.find(v => v.tipo === 'cliente' && v.doc.cliente.id === c.ClienteID);
    // Poi corretto: parte solo il campo cambiato.
    editCliente(c.ClienteID);
    document.getElementById('f-cliente-indirizzo').value = 'Via Nuova 1';
    await saveCliente();
    const corretto = DB.coda.filter(v => v.tipo === 'cliente' && v.doc.cliente.id === c.ClienteID)[1];
    invioInCorso = false;
    return { id: c.ClienteID, nuovo: nuovo && nuovo.doc, corretto: corretto && corretto.doc,
      inAttesa: DB.modificheClienti.length, nome: comeSiChiama(nuovo) };
  }, CONSEGNA);
  ok('un cliente nuovo sul telefono parte per l\'ufficio, con telefono e mail',
    !!telA.nuovo && telA.nuovo.nuovo === true && telA.nuovo.cliente.telefono === '333 1112223' &&
    telA.nuovo.cliente.email === 'sincro@esempio.it', JSON.stringify(telA.nuovo));
  ok('corretto, parte solo quello che è cambiato',
    !!telA.corretto && telA.corretto.cliente.indirizzo === 'Via Nuova 1' && !('telefono' in telA.corretto.cliente) &&
    telA.corretto.nuovo === false, JSON.stringify(telA.corretto));
  ok('e la coda lo chiama per nome', telA.nome === 'modifica a un cliente');

  // In ufficio: le modifiche arrivano nella cartella clienti/ e si applicano da sole.
  const uffA = await pagU.evaluate(async ([nuovo, corretto]) => {
    const prima = CLIENTI.length;
    // L'ufficio ha già un «Rossi Mario» che il telefono conosce come «Mario Rossi»:
    // il doppione da unire, con un numero suo da non perdere.
    CLIENTI.push(sistemaCliente({ id: 'uff-mario', nome: 'Mario Rossi', citta: 'Lavis' }),
      sistemaCliente({ id: 'uff-doppio', nome: 'rossi mario', telefono: '0461 555666' }));
    await salvaClienti();
    const cartella = await window.RADICE.getDirectoryHandle('clienti', { create: true });
    await scriviTesto(cartella, nuovo.id + '.json', JSON.stringify(nuovo));
    await scriviTesto(cartella, corretto.id + '.json', JSON.stringify(corretto));
    await ricarica();
    const c = CLIENTI.find(x => x.id === nuovo.cliente.id);
    const r = { aggiunto: CLIENTI.length === prima + 3, c: c && { ...c },
      applicate: ANAGRAFICA_EXTRA.applicate.includes(nuovo.id) && ANAGRAFICA_EXTRA.applicate.includes(corretto.id) };
    // Rilette, non si applicano due volte: un nome corretto a mano qui resta.
    c.telefono = '0461 000000';
    await salvaClienti();
    await ricarica();
    r.unaVolta = CLIENTI.find(x => x.id === nuovo.cliente.id).telefono === '0461 000000';
    // Un «nuovo» per un cliente che l'ufficio ha già riempie solo i vuoti.
    const vecchio = CLIENTI.find(x => x.id === 'uff-mario');
    const telVecchio = vecchio.telefono = '0461 222333';
    await salvaClienti();
    const giro = { tipo: 'cliente', versione: 1, id: 'cli-giro', creato: new Date().toISOString(), nuovo: true,
      cliente: { id: vecchio.id, nome: vecchio.nome, telefono: '', email: 'dal-telefono@esempio.it' } };
    await scriviTesto(cartella, 'giro.json', JSON.stringify(giro));
    await ricarica();
    const v2 = CLIENTI.find(x => x.id === vecchio.id);
    r.soloVuoti = v2.telefono === telVecchio && v2.email === 'dal-telefono@esempio.it';
    r.file = await leggiTesto(window.RADICE, 'clienti.json');
    return r;
  }, [telA.nuovo, telA.corretto]);
  ok('in ufficio la modifica del telefono entra da sola', uffA.aggiunto && uffA.c &&
    uffA.c.nome === 'Sincro Nuovo' && uffA.c.indirizzo === 'Via Nuova 1' && uffA.c.telefono === '333 1112223' &&
    uffA.applicate, JSON.stringify(uffA.c));
  ok('e una volta sola: quello corretto dopo in ufficio resta', uffA.unaVolta);
  ok('il primo giro del telefono non cancella i numeri messi in ufficio, riempie solo i vuoti', uffA.soloVuoti);

  // I doppioni: proposti, e uniti scegliendo i campi.
  const doppi = await pagU.evaluate(async () => {
    const mario = CLIENTI.find(c => c.id === 'uff-mario');
    vaiA('clienti');
    const bottone = [...document.querySelectorAll('#pagina-clienti button')].find(b => b.textContent.includes('Unisci doppioni'));
    if (bottone) bottone.click();
    const pagina = document.getElementById('pagina-clienti');
    const coppie = doppioniProposti();
    const i = coppie.findIndex(c => [c.a.id, c.b.id].includes('uff-doppio'));
    const r = { proposta: i >= 0 && coppie[i].perche.includes('stesso nome'),
      riquadro: !!pagina.querySelector('#doppioni'), bottone: !!bottone };
    if (i < 0) return r;
    // Resta il codice di Mario (ha i conti), ma il telefono si prende dal doppione.
    const lato = coppie[i].a.id === 'uff-doppio' ? 'a' : 'b';
    const altro = lato === 'a' ? 'b' : 'a';
    pagina.querySelector('input[name="u-' + i + '-codice"][value="' + altro + '"]').checked = true;
    pagina.querySelector('input[name="u-' + i + '-telefono"][value="' + lato + '"]').checked = true;
    pagina.querySelector('input[name="u-' + i + '-nome"][value="' + altro + '"]').checked = true;
    await unisciClienti(i);
    const unito = CLIENTI.find(c => c.id === mario.id);
    r.unito = !CLIENTI.some(c => c.id === 'uff-doppio') && unito.telefono === '0461 555666' && unito.nome === mario.nome;
    r.uniti = ANAGRAFICA_EXTRA.uniti['uff-doppio'] === mario.id;
    r.conti = contiDelCliente(unito).length;
    r.mario = mario.id;
    r.suFile = JSON.parse(await leggiTesto(window.RADICE, 'clienti.json')).uniti['uff-doppio'] === mario.id;
    // Due persone diverse non si ripropongono.
    CLIENTI.push(sistemaCliente({ id: 'omonimo-1', nome: 'Gino Bianchi' }), sistemaCliente({ id: 'omonimo-2', nome: 'Bianchi Gino' }));
    const j = doppioniProposti().findIndex(c => [c.a.id, c.b.id].includes('omonimo-1'));
    await sonoDistinti(j);
    r.distinti = !doppioniProposti().some(c => [c.a.id, c.b.id].includes('omonimo-1'));
    // Eliminare dall'ufficio lo segna, per il telefono.
    const conferma = window.confirm;
    window.confirm = () => true;
    eliminaCliente('omonimo-2');
    window.confirm = conferma;
    await salvaClienti();
    r.eliminato = ANAGRAFICA_EXTRA.eliminati.includes('omonimo-2');
    r.file = await leggiTesto(window.RADICE, 'clienti.json');
    return r;
  });
  ok('«Unisci doppioni» propone lo stesso nome scritto in un altro ordine', doppi.bottone && doppi.proposta && doppi.riquadro, JSON.stringify(doppi));
  ok('unendo, resta un contatto solo coi campi scelti', doppi.unito, JSON.stringify(doppi));
  ok('e il codice del doppione porta a quello rimasto, anche nel file', doppi.uniti && doppi.suFile);
  ok('«sono due persone diverse» non si ripropone', doppi.distinti);
  ok('un cliente eliminato in ufficio è segnato per il telefono', doppi.eliminato);

  // Il telefono scarica l'anagrafica dell'ufficio: telefono e mail arrivano, le
  // unioni spostano le visite, gli eliminati spariscono.
  anagraficaDalServizio = doppi.file;
  const telB = await page.evaluate(async ([uffFile, mario]) => {
    const r = {};
    // Il doppione c'era anche sul telefono, con una visita sua.
    DB.clienti.push({ ClienteID: 'uff-doppio', Cliente: 'rossi mario', Condiviso: 'Sì' });
    DB.visite.push({ VisitaID: 'v-doppio', ClienteID: 'uff-doppio', Data: '2026-10-01' });
    DB.clienti.push({ ClienteID: 'omonimo-2', Cliente: 'Bianchi Gino', Condiviso: 'Sì' });
    // Una correzione fatta qui e non ancora arrivata in ufficio.
    const sincro = DB.clienti.find(c => c.Cliente === 'Sincro Nuovo');
    sincro.Note_cliente = 'cancello verde';
    annunciaCliente(sincro, { ...sincro, Note_cliente: '', Condiviso: 'Sì' });
    const ok = await scaricaAnagrafica();
    const m = DB.clienti.find(c => c.ClienteID === mario);
    r.ok = ok;
    r.telefono = m && m.Telefono === '0461 555666' && isSi(m.Condiviso);
    r.spostata = DB.visite.find(v => v.VisitaID === 'v-doppio').ClienteID === mario && !DB.clienti.some(c => c.ClienteID === 'uff-doppio');
    r.eliminato = !DB.clienti.some(c => c.ClienteID === 'omonimo-2');
    r.inAttesaResta = DB.clienti.find(c => c.Cliente === 'Sincro Nuovo').Note_cliente === 'cancello verde';
    r.vecchieTolte = !DB.modificheClienti.some(x => JSON.parse(uffFile).applicate.includes(x.id));
    // La scheda col numero da toccare, e senza «Elimina»: si elimina dall'ufficio.
    showCliente(mario);
    const scheda = document.getElementById('page-clienti').innerHTML;
    r.tel = scheda.includes('tel:0461555666');
    r.senzaElimina = !scheda.includes('eliminaCliente(');
    const prima = DB.clienti.length;
    await eliminaCliente(mario);
    r.nonElimina = DB.clienti.length === prima;
    DB.visite = DB.visite.filter(v => v.VisitaID !== 'v-doppio');
    return r;
  }, [doppi.file, doppi.mario]);
  ok('il telefono scarica l\'anagrafica dell\'ufficio, con telefono e mail', telB.ok && telB.telefono, JSON.stringify(telB));
  ok('le visite del doppione unito passano al contatto rimasto', telB.spostata);
  ok('un cliente eliminato in ufficio sparisce anche dal telefono', telB.eliminato);
  ok('una correzione non ancora arrivata in ufficio non si perde scaricando', telB.inAttesaResta && telB.vecchieTolte);
  ok('sul telefono la scheda ha il numero da toccare, e non si elimina', telB.tel && telB.senzaElimina && telB.nonElimina);

  // Si rimette in ordine per le prove che seguono: niente chiave, niente
  // modifiche in coda, e i clienti di prima senza il segno dell'anagrafica.
  await page.evaluate(async () => {
    DB.impostazioni.ChiaveLettura = '';
    DB.coda = DB.coda.filter(v => v.tipo !== 'cliente');
    DB.modificheClienti = [];
    DB.clienti.forEach(c => { delete c.Condiviso; delete c.FuoriAnagrafica; });
    await salvaDB({ conta: false });
  });
  await ctx.unroute(CONSEGNA);
  anagraficaDalServizio = null;

  // ── l'app del capo: la pagina Prossimi e nient'altro ──
  // Quello che l'ufficio ha messo in lavagna e il modo di prenotarne altri, dallo
  // stesso script del telefono e con gli stessi due documenti. Il cliente si
  // scrive a mano: sul telefono del capo non c'è un'anagrafica.
  tipoAgenda = 'application/json';
  agendaDalServizio = agendaScritta;
  await tornaOnline();
  const consegneCapo = [];
  let capoRisponde = 'ok';
  await ctx.route(CONSEGNA, r => {
    if (r.request().method() !== 'POST') return r.fallback();
    consegneCapo.push(JSON.parse(r.request().postData() || '{}'));
    return capoRisponde === 'html'
      ? r.fulfill({ status: 200, contentType: 'text/html', body: '<html>Errore</html>' })
      : r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'ok' }) });
  });
  const pagC = await ctx.newPage();
  pagC.on('pageerror', e => erroriJS.push('capo: ' + e));
  pagC.on('console', m => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) erroriJS.push('capo console: ' + m.text()); });
  pagC.on('response', r => { if (r.status() >= 400) risorseKO.push(`${r.url()} (HTTP ${r.status()})`); });
  await pagC.goto(BASE + 'capo/?indirizzo=' + encodeURIComponent(CONSEGNA) + '&nome=Chiara', { waitUntil: 'load' });
  await pagC.waitForFunction(() => document.querySelectorAll('#agenda .card .cliente').length > 0, null, { timeout: 5000 }).catch(() => {});
  const capoAvvio = await pagC.evaluate(a => {
    const oggi = dataISO(new Date());
    const attesi = JSON.parse(a).appuntamenti.filter(x => x.giorno >= oggi);
    const testo = document.getElementById('agenda').textContent;
    return { cerca: location.search, indirizzo: indirizzo(), nome: nome(), carte: document.querySelectorAll('#agenda .card .cliente').length,
      attesi: attesi.length, primo: attesi[0] && testo.includes(attesi[0].cliente),
      niente: !document.body.textContent.match(/Visite|Rilievi|Clienti/) };
  }, agendaScritta);
  ok('l\'app del capo prende l\'indirizzo dal link e lo toglie dalla barra',
    capoAvvio.cerca === '' && capoAvvio.indirizzo === CONSEGNA && capoAvvio.nome === 'Chiara', JSON.stringify(capoAvvio));
  ok('e mostra quello che è in lavagna da oggi in avanti, come la pagina Prossimi del telefono',
    capoAvvio.attesi > 0 && capoAvvio.carte === capoAvvio.attesi && capoAvvio.primo && capoAvvio.niente, JSON.stringify(capoAvvio));

  // Il modulo si riapre se si è chiuso: se un difetto lo facesse partire senza
  // note, la prova deve fallire e il giro andare avanti.
  const compilaCapo = async campi => {
    if (!await pagC.evaluate(() => document.getElementById('velo-prenotazione').classList.contains('aperto'))) {
      await pagC.click('#prenota');
    }
    for (const [id, v] of Object.entries(campi)) {
      if (v === true) await pagC.check(id); else await pagC.fill(id, v);
    }
  };
  const ester = { '#p-cliente': 'Ester Rossi', '#p-paese': 'Lavis', '#p-telefono': '333 222 1111', '#p-settimana': '2026-11-12', '#p-ore': '4,5',
    '#p-sopralluogo': true, '#p-tipi input[value="potature"]': true };
  await compilaCapo(ester);
  await pagC.click('#p-salva');
  await pagC.waitForTimeout(300);
  ok('senza note la prenotazione del capo non parte, e lo dice',
    consegneCapo.length === 0 && (await pagC.textContent('#avviso')).includes('cosa c\'è da fare'),
    await pagC.textContent('#avviso'));
  consegneCapo.length = 0;
  await compilaCapo({ ...ester, '#p-note': 'Guardare la siepe lato strada' });
  await pagC.click('#p-salva');
  await pagC.waitForTimeout(500);
  const docCapo = consegneCapo[0] || {};
  ok('con le note parte verso l\'ufficio: un appuntamento come quelli del telefono, col nome di chi ha prenotato',
    docCapo.tipo === 'appuntamento' && docCapo.prenotatoDa === 'Chiara' && docCapo.cliente?.nome === 'Ester Rossi' &&
    docCapo.cliente?.citta === 'Lavis' && docCapo.cliente?.telefono === '333 222 1111' &&
    docCapo.settimana === '2026-11-09' && docCapo.ore === 4.5 &&
    docCapo.sopralluogo === true && docCapo.note === 'Guardare la siepe lato strada' &&
    JSON.stringify(docCapo.tipi) === '["potature"]' &&
    String(docCapo.id).startsWith('pren-capo-'), JSON.stringify(docCapo));
  ok('e arrivata, non resta fra quelle da consegnare',
    await pagC.evaluate(() => leggi(CHIAVI.coda, []).length === 0 &&
      document.getElementById('da-consegnare-titolo').style.display === 'none'));

  // Apps Script che risponde con una pagina HTML: la prenotazione resta, col suo
  // errore accanto, anche ricaricando la pagina.
  capoRisponde = 'html';
  await compilaCapo({ '#p-cliente': 'Bruno Neri', '#p-note': 'Taglio prato' });
  await pagC.click('#p-salva');
  await pagC.waitForTimeout(500);
  await pagC.reload({ waitUntil: 'load' });
  await pagC.waitForTimeout(400);
  const capoFermo = await pagC.evaluate(() => ({ coda: leggi(CHIAVI.coda, []).length,
    testo: document.getElementById('da-consegnare').textContent,
    titolo: document.getElementById('da-consegnare-titolo').style.display }));
  ok('una prenotazione non partita resta sul telefono del capo, col perché accanto',
    capoFermo.coda === 1 && capoFermo.titolo !== 'none' && capoFermo.testo.includes('Bruno Neri') &&
    capoFermo.testo.includes('Non è partita'), JSON.stringify(capoFermo));
  capoRisponde = 'ok';
  await pagC.click('#da-consegnare .errore');
  await pagC.waitForTimeout(500);
  ok('e toccandola riparte',
    await pagC.evaluate(() => leggi(CHIAVI.coda, []).length) === 0 &&
    consegneCapo.filter(d => d.cliente?.nome === 'Bruno Neri').length >= 2);

  // Senza campo si apre lo stesso, con quello scaricato l'ultima volta.
  await pagC.evaluate(() => navigator.serviceWorker.ready);
  await pagC.reload({ waitUntil: 'load' });
  await pagC.waitForTimeout(300);
  await ctx.setOffline(true);
  // Senza service worker la ricarica offline fallisce: deve diventare una prova
  // fallita, non un giro interrotto.
  const capoOffline = await pagC.reload({ waitUntil: 'load', timeout: 5000 })
    .then(() => pagC.waitForTimeout(500))
    .then(() => pagC.evaluate(() => document.querySelectorAll('#agenda .card .cliente').length))
    .catch(e => 'non si apre: ' + e.message.split('\n')[0]);
  ok('senza rete l\'app del capo si apre con l\'agenda di prima', capoOffline === capoAvvio.carte, String(capoOffline));
  await tornaOnline();

  // In ufficio arriva in lavagna come le altre, e dice da chi viene.
  const daCapo = await pagU.evaluate(async d => {
    const cartella = await window.RADICE.getDirectoryHandle('appuntamenti', { create: true });
    const nome = nomeFileAppuntamento(d);
    await scriviTesto(cartella, nome, JSON.stringify(d));
    await ricarica();
    const l = LAVAGNA.lavori.find(x => x.da === d.id);
    const r = l ? { origine: l.origine, cliente: l.cliente, luogo: l.luogo, settimana: l.settimana, tipi: l.tipi.join() } : null;
    LAVAGNA.lavori = LAVAGNA.lavori.filter(x => x.da !== d.id);
    await salvaLavagna();
    await cartella.removeEntry(nome);
    return r;
  }, docCapo);
  ok('in lavagna la prenotazione del capo dice «prenotato da Chiara»',
    daCapo && daCapo.origine === 'prenotato da Chiara' && daCapo.cliente === 'Ester Rossi' && daCapo.luogo === 'Lavis' &&
    daCapo.tipi === 'potature',
    JSON.stringify(daCapo));
  // Senza nome solo «prenotato», e i cartellini di prima perdono il ruolo: «dal
  // cantiere» e «dal capo» suonavano male, e il nome non si può recuperare.
  ok('senza nome il cartellino dice solo «prenotato», e quelli di prima anche',
    await pagU.evaluate(() => origineDellaPrenotazione({ prenotatoDa: '  ' }) === 'prenotato' &&
      sistemaLavoro({ cliente: 'X', origine: 'prenotato dal cantiere' }).origine === 'prenotato' &&
      sistemaLavoro({ cliente: 'X', origine: 'prenotato dal capo' }).origine === 'prenotato' &&
      sistemaLavoro({ cliente: 'X', origine: 'telefonata' }).origine === 'telefonata'));
  await ctx.unroute(CONSEGNA);
  await pagC.close();

  // ── il conto si salva da solo, e uno da pagare si corregge dall'archivio ──
  // Col solo bottone capitava di correggere i prezzi e passare ad altro: in
  // archivio restavano gli importi di prima, e in ufficio si credeva il conto giusto.
  const salvataggio = await pagU.evaluate(async d => {
    const r = {};
    const nuovo = JSON.parse(JSON.stringify(d));
    nuovo.id = 'visita-autosalvata'; nuovo.revisione = 1; nuovo.cliente = { id: 'c-auto', nome: 'Anna Salvata' };
    const arrivi = await window.RADICE.getDirectoryHandle('rapportini', { create: true });
    await scriviTesto(arrivi, nomeFileRapportino(nuovo), JSON.stringify(nuovo));
    await ricarica();
    apriLavoro(nuovo.id);
    const i = LAVORO.righe.findIndex(x => x.chiave === 'manodopera');
    modificaRiga(i, 'prezzo', '41');
    r.primaDelTempo = !ARCHIVIO.some(l => l.id === nuovo.id);
    await new Promise(ok => setTimeout(ok, 1200));
    const inArchivio = ARCHIVIO.find(l => l.id === nuovo.id);
    r.salvato = !!inArchivio && inArchivio.righe.find(x => x.chiave === 'manodopera').prezzo == 41;
    r.restaQui = PAGINA === 'lavoro';
    r.nonPiuInArrivo = !ARRIVI.some(a => a.doc.id === nuovo.id);
    r.detto = document.getElementById('stato-salvataggio').textContent.includes('Salvato');
    // e su file, non solo in memoria
    await ricarica();
    const riletto = ARCHIVIO.find(l => l.id === nuovo.id);
    r.suFile = !!riletto && riletto.righe.find(x => x.chiave === 'manodopera').prezzo == 41;
    LAVORO = null; vaiA('archivio');
    r.bottoneInElenco = document.getElementById('elenco-archivio').innerHTML.includes('modificaArchiviato(');

    // uno da pagare si riapre e si corregge senza tornare in arrivo
    modificaArchiviato(nuovo.id);
    r.riaperto = PAGINA === 'lavoro' && LAVORO && LAVORO.dallArchivio;
    const j = LAVORO.righe.findIndex(x => x.chiave === 'manodopera');
    modificaRiga(j, 'prezzo', '43');
    await tornaAgliArrivi();
    r.tornato = PAGINA === 'archiviato';
    r.corretto = ARCHIVIO.find(l => l.id === nuovo.id).righe.find(x => x.chiave === 'manodopera').prezzo == 43;
    // uno pagato no
    await cambiaStato(nuovo.id, 'fatturato');
    modificaArchiviato(nuovo.id);
    r.pagatoFermo = PAGINA !== 'lavoro';
    r.pagatoSenzaBottone = !document.getElementById('pagina-archiviato').innerHTML.includes('Modifica il conto');

    // pulizia: le prove che seguono non devono trovarselo
    const l = ARCHIVIO.find(x => x.id === nuovo.id);
    const cartellaAnno = await (await window.RADICE.getDirectoryHandle('archivio')).getDirectoryHandle(l.anno);
    await cartellaAnno.removeEntry(l.file);
    await arrivi.removeEntry(nomeFileRapportino(nuovo));
    await ricarica();
    vaiA('archivio');
    return r;
  }, doc);
  ok('una modifica al conto in arrivo si salva da sola', salvataggio.salvato, JSON.stringify(salvataggio));
  ok('su file, non solo a schermo', salvataggio.suFile);
  ok('senza portare via dalla schermata mentre si scrive', salvataggio.restaQui);
  ok('e la schermata dice che è salvato', salvataggio.detto);
  ok('salvato, il lavoro non è più fra quelli in arrivo', salvataggio.nonPiuInArrivo);
  ok('un conto da pagare ha il suo «Modifica» anche nell\'elenco', salvataggio.bottoneInElenco);
  ok('e si riapre dall\'archivio senza passare dagli arrivi', salvataggio.riaperto);
  ok('la correzione finisce nello stesso lavoro archiviato', salvataggio.corretto && salvataggio.tornato, JSON.stringify(salvataggio));
  ok('un conto già pagato non si riapre', salvataggio.pagatoFermo && salvataggio.pagatoSenzaBottone);
  // ── IL RILIEVO ARRIVA IN UFFICIO ──
  // Il giro completo del quarto documento: il telefono l'ha scritto in giardino,
  // il servizio l'ha depositato, l'ufficio lo legge. Qui si legge e non si tocca
  // — un file, un solo autore, come i rapportini.
  ok('il rilievo del cantiere arriva in ufficio',
    await pagU.evaluate(() => RILIEVI.length) === 1,
    await pagU.evaluate(() => RILIEVI.length + ' letti'));
  await pagU.click('#v-preventivi');
  await pagU.waitForTimeout(200);
  const schermoRilievi = await pagU.textContent('#pagina-preventivi');
  ok('la schermata mostra il cliente e il tipo di lavoro',
    schermoRilievi.includes('Mario Rossi') && schermoRilievi.includes('nuovo'),
    schermoRilievi.slice(0, 160));
  // Le righe non stanno nell'elenco ma nella schermata del preventivo, dove si
  // prezzano: qui basta quanto lavoro è, per decidere da quale cominciare.
  // «Ricontrolla» contava solo i rapportini: un rilievo arrivato non compariva nel
  // messaggio, e «1 da lavorare» faceva cercare un rapportino fra i preventivi.
  ok('dopo una rilettura il messaggio dice rapportini e rilievi, e dove stanno',
    await pagU.evaluate(() => {
      const m = riassuntoRicontrolla();
      return /rilievo da preventivare in «Preventivi»/.test(m) && (!ARRIVI.length || /in «In arrivo»/.test(m));
    }), await pagU.evaluate(() => riassuntoRicontrolla()));
  ok('l\'elenco dice quante lavorazioni e quante mezze giornate, non le lavorazioni stesse',
    schermoRilievi.includes('3 lavorazioni') && schermoRilievi.includes('3 mezze giornate'),
    schermoRilievi.slice(0, 200));
  ok('le note del campo si leggono come sono state scritte',
    schermoRilievi.includes('Accesso stretto') && schermoRilievi.includes('Rubinetto sul lato nord'));
  // Il prato in rotoli ha bisogno dell'area, che esce dal CAD: un rilievo di quel
  // tipo è incompleto per costruzione, e aprirlo credendolo finito costa un giro.
  ok('e dice che aspetta ancora il disegno', schermoRilievi.includes('aspetta il disegno'));
  // Chi ha telefono e mail lo sa solo l'anagrafica dell'ufficio, ed è quello che
  // serve per richiamare e mandare il preventivo: un rilievo di qualcuno che lì
  // non c'è va segnalato, uno di un cliente noto no. Mario Rossi a questo punto
  // è già stato aggiunto, quindi i due casi si guardano entrambi.
  ok('un cliente già in anagrafica non viene segnalato',
    !schermoRilievi.includes('non in anagrafica'),
    await pagU.evaluate(() => CLIENTI.map(c => c.nome).join(', ')));
  ok('ma uno che non c\'è sì', await pagU.evaluate(() => {
    const tenuti = CLIENTI;
    CLIENTI = [];
    disegnaPreventivi();
    const html = document.getElementById('pagina-preventivi').innerHTML;
    CLIENTI = tenuti;
    disegnaPreventivi();
    return html.includes('non in anagrafica');
  }));
  // Un rilievo troncato è un preventivo che non si fa: non può stare nascosto in
  // una console, e chi lo cerca sta su questa pagina, non su «In arrivo».
  ok('un rilievo illeggibile si vede sulla sua pagina, non solo su quella dei rapportini',
    schermoRilievi.includes('non leggibili') && schermoRilievi.includes('rilievi/z-troncato.json'),
    schermoRilievi.slice(0, 200));
  // Un rilievo è «da preventivare» finché non esiste un preventivo per quella
  // revisione, non perché qualcuno l'abbia spostato: è la stessa regola dei
  // rapportini in arrivo. E il pallino conta quello, non tutti i rilievi.
  ok('il rilievo compare fra gli aperti, da preventivare',
    schermoRilievi.includes('Rilievi da preventivare') && schermoRilievi.includes('Aperti'));
  ok('il pallino conta i rilievi che aspettano un preventivo',
    await pagU.textContent('#pallino-preventivi') === '1');
  // L'ufficio non scrive in rilievi/ nemmeno per segnare che ha guardato: il
  // file resta dov'è, com'era.
  ok('l\'ufficio non ha toccato la cartella dei rilievi',
    await pagU.evaluate(async () => {
      const c = await window.RADICE.getDirectoryHandle('rilievi');
      const nomi = [];
      for await (const v of c.values()) nomi.push(v.name);
      return nomi.length === 2;
    }));

  // ── DAL RILIEVO AL PREVENTIVO ──
  // Il margine fra il costo che esce dal listino e il prezzo che va al cliente
  // dipende da troppe cose per essere una regola: l'app propone il prezzo di
  // listino e chi firma lo corregge. Un prezzo proposto resta **segnato** finché
  // non viene guardato, come una fascia oraria proposta sul telefono — e lì come
  // qui blocca quello che esce.
  await pagU.evaluate(() => {
    // Un prezzo in listino per il tappeto erboso, nessuno per lo smaltimento:
    // servono tutti e due i casi.
    importaVoce('tappeto-erboso', 'Tappeto erboso', 'm²');
    modificaVoce('tappeto-erboso', 'prezzo', '12');
    apriPreventivo(RILIEVI[0].doc.id);
  });
  await pagU.waitForTimeout(200);
  const schermoPrev = await pagU.textContent('#pagina-preventivo');
  // Le quantità stanno dentro i campi, quindi non le vede textContent: si
  // guardano i valori, o la prova passerebbe anche con la tabella vuota.
  const campiPrev = await pagU.evaluate(() =>
    [...document.querySelectorAll('#pagina-preventivo input')].map(i => i.value).join('|'));
  const trasf = await pagU.evaluate(() => PREVENTIVO.doc.righe.filter(r => r.voceID === 'trasferimento')
    .map(r => r.descrizione + ':' + r.quantita + ':' + r.chiave).join());
  ok('un preventivo nuovo ha già la riga del trasferimento, come riga dell\'ufficio', trasf === 'Trasferimento:1:', trasf);
  // Col trasferimento in listino la riga nasceva col prezzo e senza quantità, e
  // restava fuori dal totale: ne vale uno anche lì.
  const trasfListino = await pagU.evaluate(() => {
    const prima = LISTINO.voci.slice();
    LISTINO.voci = LISTINO.voci.filter(v => v.voceID !== 'trasferimento')
      .concat([{ voceID: 'trasferimento', voce: 'Trasferimento', unita: 'n', prezzo: 25, aCorpo: false }]);
    const r = rigaTrasferimento();
    LISTINO.voci = prima;
    return r.quantita + '|' + r.prezzo + '|' + importoRiga(r);
  });
  ok('e col trasferimento in listino vale uno ed entra nel totale', trasfListino === '1|25|25', trasfListino);
  ok('il preventivo porta le righe del rilievo, con quantità e prezzo',
    campiPrev.includes('240') && schermoPrev.includes('m²'),
    campiPrev + ' § ' + schermoPrev.slice(0, 120));
  ok('e le mezze giornate che escono dalle ore del campo',
    schermoPrev.includes('3 mezze giornate · 17,5 h'), schermoPrev.slice(0, 160));
  // Una lavorazione diventa una riga a corpo: al cliente un prezzo solo, e sotto,
  // in ufficio, i componenti che lo fanno — qui le ore, a prezzo di listino. Il
  // prezzo proposto è la loro somma, da guardare come gli altri.
  const potatura = await pagU.evaluate(() => {
    const r = PREVENTIVO.doc.righe.find(x => x.lavorazione && x.lavorazione.genere === 'manodopera');
    return r && { unita: r.unita, quantita: r.quantita, prezzo: r.prezzo, proposto: r.proposto,
      descrizione: r.descrizione, comp: r.componenti.map(c => c.voceID + ':' + c.quantita + '×' + c.prezzo) };
  });
  ok('la potatura arriva come riga a corpo, con le ore fra i componenti',
    potatura && potatura.unita === 'a corpo' && potatura.quantita === 1 &&
    potatura.comp.join() === 'manodopera:17.5×35' && potatura.descrizione === 'Potatura',
    JSON.stringify(potatura));
  ok('e il prezzo proposto è la somma dei componenti a listino',
    potatura && potatura.prezzo === 612.5 && potatura.proposto === true, JSON.stringify(potatura));
  ok('i componenti si vedono sotto la loro riga, con la somma a listino',
    await pagU.evaluate(() => !!document.querySelector('#pagina-preventivo tr.componenti') &&
      document.querySelector('#pagina-preventivo .somma-componenti').textContent.includes('612,50')));
  // Le caselle dei numeri sono strette, e i componenti stanno nelle colonne della
  // loro riga: la regola generale dei campi stava sotto quella che li stringe, e un
  // «1» finiva in una casella larga mezzo schermo, con i componenti fuori colonna.
  const colonnePrev = await pagU.evaluate(() => {
    // La quantità della voce a corpo sta nella riga del prezzo, in testa; i
    // componenti si misurano a voce aperta, o non occupano niente.
    const voce = document.querySelector('#pagina-preventivo tbody.voce.corpo');
    if (voce && !voce.classList.contains('aperta')) apriVoce(Number(voce.dataset.voce));
    const comp = voce && voce.querySelector('tr.componenti');
    const tot = voce && voce.querySelector('tr.prezzo-voce');
    const q = tot && tot.querySelector('td.qta input.stretto');
    const qc = comp && comp.querySelector('td.qta input.stretto');
    if (!q || !qc) return null;
    const a = q.getBoundingClientRect(), b = qc.getBoundingClientRect();
    return { larga: Math.round(a.width), destra: Math.round(a.right), destraComp: Math.round(b.right) };
  });
  ok('le caselle dei numeri sono strette, e i componenti stanno in colonna con la riga',
    colonnePrev && colonnePrev.larga <= 100 && Math.abs(colonnePrev.destra - colonnePrev.destraComp) <= 2, JSON.stringify(colonnePrev));
  // La descrizione per il cliente non arriva dal campo: nasce dal nome della voce
  // e la scrive l'ufficio, guardando quello che il campo ha misurato.
  ok('la descrizione nasce dal nome, e accanto c\'è quello che il campo ha misurato',
    await pagU.evaluate(() => PREVENTIVO.doc.righe[0].descrizione) === 'Tappeto erboso' &&
    schermoPrev.includes('dal campo: Tappeto erboso · 240 m²'), schermoPrev.slice(0, 300));
  await pagU.evaluate(() => modificaRigaPreventivo(0, 'descrizione', 'Fornitura e posa di tappeto erboso in rotoli'));
  ok('il prezzo arriva dal listino, proposto',
    await pagU.evaluate(() => PREVENTIVO.doc.righe[0].prezzo) === 12 &&
    await pagU.evaluate(() => PREVENTIVO.doc.righe[0].proposto) === true);
  // Un prezzo che non c'è non è una proposta: è un buco. Segnarlo direbbe che
  // c'è qualcosa da confermare dove invece non c'è ancora niente.
  ok('una riga senza prezzo in listino non è una proposta, è un buco',
    await pagU.evaluate(() => PREVENTIVO.doc.righe[1].prezzo) === '' &&
    await pagU.evaluate(() => PREVENTIVO.doc.righe[1].proposto) === false);
  ok('la casella del prezzo proposto si vede che aspetta',
    await pagU.evaluate(() => !!document.querySelector('#pagina-preventivo input.prezzo.proposto')));
  ok('e la schermata dice quanti aspettano, e che il margine lo decidi tu',
    /aspett(a|ano) una conferma/.test(schermoPrev) && schermoPrev.includes('margine'),
    schermoPrev.slice(0, 200));

  // Qui si ferma: è la stampa che esce di qui, come sul telefono si ferma il
  // salvataggio della visita con una fascia oraria mai guardata.
  const stampaFermata = await pagU.evaluate(() => {
    let stampato = false;
    const vera = window.print;
    window.print = () => { stampato = true; };
    stampaPreventivo();
    window.print = vera;
    return { stampato, avviso: document.getElementById('avviso').textContent };
  });
  ok('con un prezzo da confermare la stampa si ferma, e dice perché',
    stampaFermata.stampato === false && stampaFermata.avviso.includes('conferma'),
    JSON.stringify(stampaFermata));

  // Toccare un prezzo proposto significa farlo proprio. Non si ridisegna la
  // tabella mentre si scrive, quindi la casella deve tornare bianca da sola.
  await pagU.fill('#pagina-preventivo input.prezzo', '18');
  await pagU.waitForTimeout(150);
  ok('scrivendoci dentro il prezzo diventa una decisione e la casella torna bianca',
    await pagU.evaluate(() => PREVENTIVO.doc.righe[0].prezzo) === 18 &&
    await pagU.evaluate(() => PREVENTIVO.doc.righe[0].proposto) === false &&
    await pagU.evaluate(() => !document.querySelector('#pagina-preventivo input.prezzo').classList.contains('proposto')));
  // 240 m² a 18 € e 17,5 h di manodopera a 35 €.
  ok('e il totale segue senza che si ricarichi la pagina',
    (await pagU.textContent('#totale-preventivo')).includes('4.932,50'),
    await pagU.textContent('#totale-preventivo'));

  // Una tariffa dice quanto costa una cosa che forse servirà — il conferimento a
  // discarica, il costo orario — e **non entra nel totale**: sommarla direbbe
  // una cifra che non esiste. Sui preventivi veri c'è sempre.
  await pagU.evaluate(() => {
    const i = PREVENTIVO.doc.righe.findIndex(r => r.voceID === 'smaltimento-verde');
    modificaRigaPreventivo(i, 'descrizione', 'Eventuale conferimento a discarica');
    modificaPrezzoRiga(i, '0,22');
    cambiaTipoRiga(i, 'tariffa');
  });
  await pagU.waitForTimeout(150);
  const conTariffa = await pagU.evaluate(() => totalePreventivo(PREVENTIVO.doc.righe));
  ok('una riga a tariffa resta fuori dal totale',
    conTariffa.totale === 4932.5 && conTariffa.tariffe === 1, JSON.stringify(conTariffa));

  // Le ore corrette in ufficio cambiano la larghezza in lavagna: le mezze
  // giornate si rifanno dalle righe, non si leggono dal rilievo. E si aggiornano
  // mentre si scrive, come il totale.
  const oreCorrette = await pagU.evaluate(() => {
    const i = PREVENTIVO.doc.righe.findIndex(r => r.lavorazione && r.lavorazione.genere === 'manodopera');
    const sotto = [], prezzi = [];
    modificaComponente(i, 0, 'quantita', '30');
    sotto.push(document.getElementById('mezze-preventivo').textContent);
    prezzi.push(document.getElementById('prezzo-riga-' + i).value);
    modificaComponente(i, 0, 'quantita', '17,5');
    sotto.push(document.getElementById('mezze-preventivo').textContent);
    prezzi.push(document.getElementById('prezzo-riga-' + i).value);
    return { sotto, prezzi };
  });
  ok('correggendo le ore in ufficio le mezze giornate seguono, senza ridisegnare',
    oreCorrette.sotto[0] === '4 mezze giornate · 30 h' && oreCorrette.sotto[1] === '3 mezze giornate · 17,5 h',
    oreCorrette.sotto.join(' / '));
  ok('e il prezzo ancora da guardare segue la somma dei componenti',
    oreCorrette.prezzi.join(' / ') === '1050 / 612,5', oreCorrette.prezzi.join(' / '));
  ok('una tariffa a ore non occupa la lavagna, e un rilievo di prima tiene le sue mezze',
    await pagU.evaluate(() => {
      const tariffa = mezzePreventivo({ mezze: 0, righe: [
        { voceID: 'manodopera', quantita: 12, tipo: 'tariffa' }] });
      const vecchio = mezzePreventivo({ mezze: 4, righe: [{ voceID: 'piante', quantita: 3, tipo: 'totale' }] });
      return tariffa.mezze === 0 && vecchio.mezze === 4 && vecchio.ore === 0;
    }));
  // Siepe nuda e siepe con telo non durano uguale: ogni soluzione conta le sue
  // ore più quelle comuni, e l'elenco dice da quanto a quanto.
  ok('con le alternative le mezze giornate sono quelle della soluzione, più le comuni',
    await pagU.evaluate(() => {
      const d = { mezze: 0, soluzioni: [{ id: 'a', nome: 'Nuda' }, { id: 'b', nome: 'Con telo' }], righe: [
        { voceID: 'manodopera', quantita: 6, tipo: 'totale', soluzione: '' },
        { voceID: 'manodopera', quantita: 2, tipo: 'totale', soluzione: 'a' },
        { voceID: 'manodopera', quantita: 12, tipo: 'totale', soluzione: 'b' }] };
      return mezzePreventivo(d, 'a').mezze === 1 && mezzePreventivo(d, 'b').mezze === 3 &&
        etichettaMezzePreventivo(d) === 'da 1 a 3 mezze giornate';
    }));

  // Confermati tutti, la stampa passa — e sul foglio va la descrizione, non la
  // voce di listino: «Tappeto erboso» non dice al cliente cosa ha comprato.
  const foglioPrev = await pagU.evaluate(() => {
    confermaTuttiIPrezzi();
    let stampato = false;
    const vera = window.print;
    window.print = () => { stampato = true; };
    stampaPreventivo();
    window.print = vera;
    return { stampato, html: document.getElementById('foglio').innerHTML };
  });
  ok('confermati i prezzi la stampa parte', foglioPrev.stampato === true);
  ok('il foglio porta la descrizione scritta in ufficio',
    foglioPrev.html.includes('Fornitura e posa di tappeto erboso in rotoli'));
  // Al cliente la riga a corpo e basta: le ore e i materiali dentro sono il conto
  // dell'ufficio, come le fasce orarie di un rapportino.
  ok('e la potatura come una riga a corpo, senza i suoi componenti',
    foglioPrev.html.includes('Potatura') && foglioPrev.html.includes('a corpo') &&
    !foglioPrev.html.includes('ore stimate in giardino') && !foglioPrev.html.includes('17,5'));
  ok('e la frase di apertura dei preventivi veri',
    foglioPrev.html.includes('migliore offerta'));
  // Come i preventivi veri: logo a sinistra e intestazione a destra, località e
  // data per esteso, la tabella a griglia con l'unità prima della quantità.
  const formaPrev = await pagU.evaluate(async () => {
    const tenute = { ...IMPOSTAZIONI };
    // Un logo vero passa dal caricamento: si rimpicciolisce e finisce nelle impostazioni.
    const tela = document.createElement('canvas'); tela.width = 1600; tela.height = 400;
    tela.getContext('2d').fillRect(0, 0, 1600, 400);
    const blob = await new Promise(ok => tela.toBlob(ok, 'image/png'));
    vaiA('impostazioni');
    await caricaLogo(new File([blob], 'logo.png', { type: 'image/png' }));
    const caricato = await new Promise(ok => { const i = new Image(); i.onload = () => ok(i.width + 'x' + i.height); i.src = IMPOSTAZIONI.logo; });
    const inImpostazioni = !!document.getElementById('anteprima-logo');
    Object.assign(IMPOSTAZIONI, { azienda: 'Giardini Prova', citta: '38015 Lavis (TN)', indirizzo: 'Via dei Prati 1' });
    // Alla stampa il logo dev'essere già caricato: window.print() parte subito dopo
    // mettiNelFoglio(), e un'immagine appena nata usciva larga zero.
    // Un logo che nessuno ha ancora guardato, come aprendo l'app al mattino: quello
    // appena caricato sta a schermo nelle impostazioni, ed è già in memoria.
    const nuovo = document.createElement('canvas'); nuovo.width = 600; nuovo.height = 150;
    nuovo.getContext('2d').fillRect(10, 10, 300, 100);
    IMPOSTAZIONI.logo = nuovo.toDataURL('image/png');
    await preparaLogo();
    mettiNelFoglio(costruisciFoglioPreventivo({ ...PREVENTIVO.doc, creato: '2026-10-05T08:00:00Z' }));
    const pronto = () => { const i = document.querySelector('#foglio img'); return !!i && i.complete && i.naturalWidth > 0; };
    const prontoPreventivo = pronto();
    const f = document.getElementById('foglio');
    const testata = f.querySelector('.prev-testata');
    const r = {
      caricato, inImpostazioni,
      logoPrima: testata && testata.firstElementChild.querySelector('img') != null,
      aziendaDopo: testata && testata.lastElementChild.textContent.includes('Giardini Prova'),
      colonne: [...f.querySelectorAll('table.griglia thead th')].slice(0, 5).map(th => th.textContent).join('|'),
      luogo: (f.querySelector('.prev-luogo-data') || {}).textContent,
      firma: !!f.querySelector('.prev-firma') && f.querySelector('.prev-firma').textContent.includes('Giardini Prova') &&
        !f.querySelector('.prev-firma div:empty'),
      titolone: !!f.querySelector('h1'),
      prontoPreventivo,
    };
    // E sul conto lo stesso: il logo a sinistra, l'intestazione a destra; senza
    // intestazione, niente logo, perché la carta intestata ce l'ha già.
    const conto = document.createElement('div');
    conto.innerHTML = costruisciFoglio({ cliente: { nome: 'Mario Rossi' }, data: '2026-10-05', righe: [] });
    const testaConto = conto.querySelector('.intestazione');
    r.contoLogo = !!testaConto && testaConto.firstElementChild.querySelector('img') != null &&
      testaConto.lastElementChild.textContent.includes('Giardini Prova');
    conto.innerHTML = costruisciFoglio({ cliente: { nome: 'Mario Rossi' }, data: '2026-10-05', righe: [], senzaIntestazione: true });
    r.contoSenza = !conto.querySelector('img');
    mettiNelFoglio(costruisciFoglio({ cliente: { nome: 'Mario Rossi' }, data: '2026-10-05', righe: [] }));
    r.prontoConto = pronto();
    Object.keys(IMPOSTAZIONI).forEach(k => delete IMPOSTAZIONI[k]);
    Object.assign(IMPOSTAZIONI, tenute);
    IMPOSTAZIONI_DA_SALVARE = false;
    vaiA('preventivo');
    return r;
  });
  ok('il logo si carica rimpicciolito, e si vede nelle impostazioni',
    formaPrev.caricato === '600x150' && formaPrev.inImpostazioni, formaPrev.caricato);
  ok('sul foglio il logo sta a sinistra e l\'intestazione a destra, senza un titolo in grande',
    formaPrev.logoPrima && formaPrev.aziendaDopo && !formaPrev.titolone, JSON.stringify(formaPrev));
  ok('anche sul conto il logo sta a sinistra e l\'intestazione a destra', formaPrev.contoLogo, JSON.stringify(formaPrev));
  ok('quando parte la stampa il logo è già caricato, sul preventivo e sul conto',
    formaPrev.prontoPreventivo && formaPrev.prontoConto, JSON.stringify(formaPrev));
  ok('e stampando senza intestazione il logo non esce', formaPrev.contoSenza, JSON.stringify(formaPrev));
  ok('la tabella è quella dei preventivi veri: Descrizione, UM, Q.tà, Costo un., Totale',
    formaPrev.colonne === 'Descrizione|UM|Q.tà|Costo un.|Totale', formaPrev.colonne);
  ok('con la località senza CAP e la data per esteso, e il nome dell\'azienda in fondo senza la riga per la firma',
    formaPrev.luogo === 'Lavis, 5 ottobre 2026' && formaPrev.firma, formaPrev.luogo);
  ok('la tariffa sta sotto il totale, fuori da esso',
    foglioPrev.html.includes('Non compreso nel totale') &&
    foglioPrev.html.includes('Eventuale conferimento a discarica'));
  ok('il totale dichiara che è IVA inclusa, come il conto',
    foglioPrev.html.includes('IVA inclusa') && foglioPrev.html.includes('4.932,50'));
  // La quantità e la sua unità sono due colonne attaccate: senza un margine si
  // leggono come una parola sola — «Q.tàUM» in testa, «90n» sotto. Si vede solo
  // a occhio, quindi qui si **misura**, come lo sbordo delle colonne in lavagna.
  const distanze = await pagU.evaluate(() => {
    const f = document.getElementById('foglio');
    f.innerHTML = costruisciFoglioPreventivo(PREVENTIVO.doc);
    f.style.display = 'block';
    const stretti = [];
    // Il riquadro della cella non dice niente: le celle di una tabella si toccano
    // sempre, e il margine sta dentro. Quello che si legge è il **testo**, quindi
    // si misura quello.
    const quantoOccupa = el => {
      const r = document.createRange();
      r.selectNodeContents(el);
      const b = r.getBoundingClientRect();
      return b.width ? b : el.getBoundingClientRect();
    };
    // Ogni numero allineato a destra seguito da del testo: è la coppia che si
    // incolla, ovunque capiti. Guardarne solo una — quella della quantità —
    // lascerebbe fuori tutte le altre tabelle, che hanno lo stesso difetto.
    // Con una voce aperta, o i suoi componenti non si misurano.
    const prima = document.querySelector('#pagina-preventivo tbody.voce.corpo');
    if (prima && !prima.classList.contains('aperta')) apriVoce(Number(prima.dataset.voce));
    [...document.querySelectorAll('#foglio td.num, #foglio th.num, ' +
      '#pagina-preventivo td.num, #pagina-preventivo th.num')].forEach(cella => {
      const dopo = cella.nextElementSibling;
      if (!dopo || dopo.classList.contains('num')) return;
      // I componenti delle voci chiuse non sono a schermo: non c'è niente da misurare.
      if (!cella.getClientRects().length) return;
      if (!cella.textContent.trim() || !dopo.textContent.trim()) return;
      const a = quantoOccupa(cella), b = quantoOccupa(dopo);
      if (b.left - a.right < 6) stretti.push(
        cella.textContent.trim().slice(0, 14) + '|' + dopo.textContent.trim().slice(0, 14) +
        ' (' + Math.round(b.left - a.right) + 'px)');
    });
    f.style.display = '';
    return stretti;
  });
  ok('un numero allineato a destra non si incolla al testo che lo segue',
    distanze.length === 0, distanze.join(' | ') || 'tutte staccate');

  // Sul conto gli importi andavano a capo col loro «€» sotto, e prezzo e importo
  // affiancati si leggevano come un numero solo: «467,50467,50 €». Si misura il
  // testo su un foglio largo quanto la pagina stampata, con voci lunghe e cifre grosse.
  const contoLargo = await pagU.evaluate(() => {
    const f = document.getElementById('foglio');
    f.innerHTML = costruisciFoglio({ cliente: { nome: 'Oratorio' }, data: '2026-11-23', righe: [
      { voce: 'Noleggio piattaforma aerea per abbattimento di un gelso, senza pulizia area, compresa la manodopera necessaria',
        quantita: 1, unita: 'a corpo', prezzo: 12430 },
      { voce: 'Pulizia area compreso smaltimento verde presso discarica autorizzata, con trasporto e conferimento',
        quantita: 1250.5, unita: 'kg', prezzo: 1467.5 }] });
    f.style.display = 'block';
    f.style.width = '180mm';
    const testo = el => { const r = document.createRange(); r.selectNodeContents(el); return r; };
    const problemi = [];
    [...f.querySelectorAll('td.num')].forEach(cella => {
      if (!cella.textContent.trim()) return;
      // Una riga sola: tutti i pezzi del testo alla stessa altezza.
      const pezzi = [...testo(cella).getClientRects()].filter(x => x.width);
      if (new Set(pezzi.map(x => Math.round(x.top))).size > 1) problemi.push('a capo: ' + cella.textContent.trim());
      const prima = cella.previousElementSibling;
      if (prima && prima.textContent.trim()) {
        const a = testo(prima).getBoundingClientRect(), b = testo(cella).getBoundingClientRect();
        if (Math.abs(a.top - b.top) < 4 && b.left - a.right < 6) problemi.push('attaccato: ' + prima.textContent.trim() + '|' + cella.textContent.trim());
      }
    });
    f.style.display = ''; f.style.width = '';
    return problemi;
  });
  ok('sul conto gli importi grossi stanno su una riga, staccati fra loro',
    contoLargo.length === 0, contoLargo.join(' | ') || 'su una riga');

  // Salvato nella cartella, e da lì rientra: il preventivo è un file come
  // l'archivio, perché il PC dell'ufficio ha già il suo backup.
  await pagU.evaluate(async () => { await salvaPreventivo(); });
  await pagU.waitForTimeout(300);
  ok('il preventivo si scrive nella cartella e si rilegge',
    await pagU.evaluate(() => PREVENTIVI.length) === 1,
    await pagU.evaluate(() => PREVENTIVI.map(p => p.anno + '/' + p.file).join(', ')));
  ok('e il rilievo non è più fra quelli da preventivare',
    await pagU.evaluate(() => rilieviDaPreventivare().length) === 0);
  ok('i prezzi confermati restano confermati dopo la rilettura',
    await pagU.evaluate(() => PREVENTIVI[0].doc.righe.every(r => !r.proposto)));
  ok('un preventivo di un\'altra versione viene rifiutato',
    await pagU.evaluate(() => {
      try { leggiPreventivo({ tipo: 'preventivo', versione: 99, id: 'x' }); return false; }
      catch (e) { return e.message.includes('versione'); }
    }));

  // Il sì del cliente costa un clic, e porta il lavoro sulla lavagna largo le
  // mezze giornate del rilievo: lo stesso numero, misurato una volta sola. Non
  // su un giorno — quello lo decide chi pianifica, e niente si muove da solo.
  const lavoriPrima = await pagU.evaluate(() => LAVAGNA.lavori.length);
  await pagU.evaluate(async () => { await accettaPreventivo(); });
  await pagU.waitForTimeout(400);
  const accettato = await pagU.evaluate(() => {
    const l = LAVAGNA.lavori[LAVAGNA.lavori.length - 1];
    return { quanti: LAVAGNA.lavori.length, stato: PREVENTIVO.doc.stato,
      cliente: l.cliente, mezze: l.mezze, ore: l.ore, giorno: l.giorno, colonna: l.stato, origine: l.origine };
  });
  ok('accettato, il lavoro entra sulla lavagna',
    accettato.quanti === lavoriPrima + 1 && accettato.cliente === 'Mario Rossi',
    JSON.stringify(accettato));
  ok('largo le mezze giornate che escono dalle ore, e con quelle ore',
    accettato.mezze === 3 && accettato.ore === 17.5, accettato.mezze + ' · ' + accettato.ore + ' h');
  ok('in colonna e senza un giorno: quello lo decide chi pianifica',
    accettato.giorno === '' && accettato.colonna === 'lista');
  ok('e il preventivo si segna accettato', accettato.stato === 'accettato');
  // Due volte non deve entrare due volte: `visti` vale anche qui.
  await pagU.evaluate(async () => { await accettaPreventivo(); });
  await pagU.waitForTimeout(300);
  ok('riaccettarlo non lo mette in lavagna una seconda volta',
    await pagU.evaluate(() => LAVAGNA.lavori.length) === lavoriPrima + 1);

  // ── APERTI, INVIATI, CONFERMATI, RIFIUTATI ──
  // Quattro mucchi, come si teneva sulla scrivania. Il mucchio è lo stato scritto
  // nel file, non una cartella: spostare file su Drive che sincronizza è il modo
  // migliore per ritrovarsene due copie.
  const gruppi = await pagU.evaluate(async () => {
    const giorno = 86400000;
    const fai = (id, campi) => ({ ...costruisciPreventivo({ id, revisione: 1, cliente: { nome: 'Cliente ' + id },
      righe: [], mezze: 1 }, null), ...campi });
    const docs = [
      fai('g-bozza', {}),
      fai('g-mandato', { stato: 'mandato', mandato: new Date(Date.now() - 5 * giorno).toISOString() }),
      fai('g-vecchio', { stato: 'mandato', mandato: new Date(Date.now() - 45 * giorno).toISOString() }),
      fai('g-si', { stato: 'accettato' }),
      fai('g-no', { stato: 'rifiutato', rifiutato: new Date().toISOString() }),
    ];
    return { gruppi: docs.map(d => d.id + '=' + gruppoPreventivo(d)).join(' '),
      scaduto: preventivoScaduto(docs[2]), fresco: preventivoScaduto(docs[1]) };
  });
  ok('ogni preventivo sta nel suo mucchio',
    gruppi.gruppi === 'g-bozza=aperti g-mandato=inviati g-vecchio=rifiutati g-si=confermati g-no=rifiutati',
    gruppi.gruppi);
  // Scaduto non è rifiutato: il cliente non ha detto niente. Sta coi rifiutati
  // perché non è più da aspettare, ma resta scritto così.
  ok('uno mandato da più giorni della validità passa fra i rifiutati come scaduto',
    gruppi.scaduto === true && gruppi.fresco === false);
  ok('e i giorni si cambiano in Impostazioni, anche per quelli già mandati',
    await pagU.evaluate(() => {
      const d = { stato: 'mandato', mandato: new Date(Date.now() - 45 * 86400000).toISOString() };
      const tenuta = IMPOSTAZIONI.validita;
      IMPOSTAZIONI.validita = '60';
      const ancoraInviato = gruppoPreventivo(d) === 'inviati';
      IMPOSTAZIONI.validita = tenuta;
      return ancoraInviato;
    }));

  // ── COSA MANCA PRIMA DI MANDARLO ──
  // Accanto a ogni bozza, nell'elenco, una casella per quello che la tiene ferma:
  // si scrive lì senza aprire il preventivo, e finisce nel suo file.
  const cosaManca = await pagU.evaluate(async () => {
    const r = {};
    const primaPrev = PREVENTIVO, primaPagina = PAGINA;
    const fai = (id, nome) => costruisciPreventivo(leggiRilievo({ tipo: 'rilievo', versione: 1, id, revisione: 1,
      origine: 'ufficio', creato: '2026-11-12T08:00:00Z', cliente: { nome },
      lavorazioni: [{ id: 'm1', genere: 'manodopera', nome: 'Potatura', ore: 2 }] }), null);
    const bozza = fai('cm-bozza', 'Prova Cosa Manca');
    const mandato = { ...fai('cm-mandato', 'Prova Mandato'), stato: 'mandato', mandato: new Date().toISOString() };
    await scriviPreventivo({ doc: bozza, file: '', anno: '' });
    await scriviPreventivo({ doc: mandato, file: '', anno: '' });
    const gruppo = GRUPPO_PREVENTIVI;
    vaiA('preventivi');
    scegliGruppoPreventivi('aperti');
    const casella = document.querySelector('textarea.cosa-manca[data-preventivo="cm-bozza"]');
    r.casella = !!casella;
    // Il clic nella casella scrive, non apre il preventivo.
    casella.click();
    r.restaElenco = PAGINA === 'preventivi';
    casella.value = 'Prezzo delle piante dal vivaio';
    casella.dispatchEvent(new Event('input', { bubbles: true }));
    // Mentre si scrive l'elenco non si ridisegna: la casella resta quella.
    r.stessaCasella = document.querySelector('textarea.cosa-manca[data-preventivo="cm-bozza"]') === casella;
    await new Promise(ok => setTimeout(ok, 1000));
    const p = PREVENTIVI.find(x => x.doc.id === 'cm-bozza');
    const cartella = await sottocartella(await sottocartella(CARTELLA, CARTELLA_PREVENTIVI), p.anno);
    r.nelFile = JSON.parse(await leggiTesto(cartella, p.file)).cosaManca;
    // Un preventivo già mandato non ha niente da aspettare: la casella non c'è.
    scegliGruppoPreventivi('inviati');
    r.mandatoSenza = !document.querySelector('textarea.cosa-manca[data-preventivo="cm-mandato"]') &&
      document.getElementById('pagina-preventivi').textContent.includes('Prova Mandato');
    // Aperto il preventivo, la stessa nota sta in cima; e sul foglio non va.
    apriPreventivo('cm-bozza');
    const inCima = document.getElementById('cosa-manca-aperto');
    r.inCima = !!inCima && inCima.value === 'Prezzo delle piante dal vivaio';
    r.foglio = !costruisciFoglioPreventivo(PREVENTIVO.doc).includes('vivaio');
    // Rifatto da un rilievo corretto, la nota resta.
    r.rifatto = costruisciPreventivo({ ...PREVENTIVO.doc.daRilievo, revisione: 2 }, PREVENTIVO.doc).cosaManca ===
      'Prezzo delle piante dal vivaio';
    // Via le prove, per quelle che seguono.
    for (const id of ['cm-bozza', 'cm-mandato']) {
      const q = PREVENTIVI.find(x => x.doc.id === id);
      await (await sottocartella(await sottocartella(CARTELLA, CARTELLA_PREVENTIVI), q.anno)).removeEntry(q.file);
    }
    PREVENTIVO = primaPrev;
    await ricarica();
    GRUPPO_PREVENTIVI = gruppo;
    vaiA(primaPagina);
    r.tolti = !PREVENTIVI.some(x => x.doc.id.startsWith('cm-'));
    return r;
  });
  ok('accanto a ogni bozza c\'è una casella per cosa manca, che si scrive senza aprire il preventivo',
    cosaManca.casella && cosaManca.restaElenco && cosaManca.stessaCasella, JSON.stringify(cosaManca));
  ok('e quello che si scrive finisce da solo nel file del preventivo',
    cosaManca.nelFile === 'Prezzo delle piante dal vivaio', JSON.stringify(cosaManca));
  ok('un preventivo già mandato la casella non ce l\'ha', cosaManca.mandatoSenza, JSON.stringify(cosaManca));
  ok('aperto, la stessa nota sta in cima al preventivo, sul foglio no, e un rilievo corretto non la toglie',
    cosaManca.inCima && cosaManca.foglio && cosaManca.rifatto && cosaManca.tolti, JSON.stringify(cosaManca));

  // ── SOLUZIONI ALTERNATIVE, SEZIONI, E I CONTI CHE AIUTANO ──
  // «Siepe nuda o con telo e porfido»: due varianti dello stesso lavoro, ognuna
  // col suo totale, che si escludono a vicenda. Un preventivo che le sommasse
  // direbbe una cifra che non esiste.
  const conSoluzioni = await pagU.evaluate(() => {
    aggiungiSoluzione();
    aggiungiSoluzione();
    const [a, b] = PREVENTIVO.doc.soluzioni;
    rinominaSoluzione(a.id, 'Siepe nuda');
    rinominaSoluzione(b.id, 'Con telo e porfido');
    // Una riga comune, una per variante: la comune entra nel totale di tutte.
    aggiungiRigaPreventivo('');
    const comune = PREVENTIVO.doc.righe[PREVENTIVO.doc.righe.length - 1];
    comune.descrizione = 'Preparazione del terreno'; comune.quantita = 1; comune.prezzo = 100;
    comune.proposto = false;
    aggiungiRigaPreventivo('');
    const r1 = PREVENTIVO.doc.righe[PREVENTIVO.doc.righe.length - 1];
    r1.descrizione = 'Siepe nuda'; r1.quantita = 1; r1.prezzo = 500; r1.proposto = false;
    r1.soluzione = a.id;
    aggiungiRigaPreventivo('');
    const r2 = PREVENTIVO.doc.righe[PREVENTIVO.doc.righe.length - 1];
    r2.descrizione = 'Telo e porfido'; r2.quantita = 1; r2.prezzo = 900; r2.proposto = false;
    r2.soluzione = b.id;
    disegnaPreventivo();
    return { totali: totaliPreventivo(PREVENTIVO.doc), forchetta: forchettaPreventivo(PREVENTIVO.doc),
      a: a.id, b: b.id };
  });
  ok('con due soluzioni non c\'è più un totale solo',
    conSoluzioni.totali.unico === null && conSoluzioni.totali.soluzioni.length === 2,
    JSON.stringify(conSoluzioni.totali));
  // Il totale di una soluzione comprende la parte comune: è quello che il cliente
  // pagherebbe scegliendo quella, e lasciarla fuori sarebbe un prezzo che non esiste.
  ok('ogni soluzione porta dentro le righe comuni',
    conSoluzioni.totali.soluzioni[0].totale === 5532.5 &&
    conSoluzioni.totali.soluzioni[1].totale === 5932.5,
    conSoluzioni.totali.soluzioni.map(x => x.nome + '=' + x.totale).join(' '));
  // È quello che si risponde al telefono prima che il cliente scelga.
  ok('e l\'elenco dice da quanto a quanto',
    conSoluzioni.forchetta.includes('da') && conSoluzioni.forchetta.includes('5.532,50') &&
    conSoluzioni.forchetta.includes('5.932,50'), conSoluzioni.forchetta);

  const foglioSol = await pagU.evaluate(() => {
    confermaTuttiIPrezzi();
    return costruisciFoglioPreventivo(PREVENTIVO.doc);
  });
  ok('il foglio stampa un totale per soluzione, col suo nome',
    foglioSol.includes('TOTALE SIEPE NUDA') && foglioSol.includes('TOTALE CON TELO E PORFIDO'),
    foglioSol.slice(foglioSol.indexOf('TOTALE'), foglioSol.indexOf('TOTALE') + 120));
  // Due totali uno sotto l'altro, senza dirlo, si leggono come una somma da fare.
  ok('e dice a parole che si escludono',
    foglioSol.includes('alternative fra loro'));
  ok('la riga comune non si ripete in ogni soluzione',
    (foglioSol.match(/Preparazione del terreno/g) || []).length === 1);
  // Una soluzione senza righe sue è il lavoro comune e basta: stampare
  // l'intestazione di una tabella sopra il vuoto sembra un foglio rotto.
  const solaComune = await pagU.evaluate(() => {
    const id = PREVENTIVO.doc.soluzioni[0].id;
    const righe = PREVENTIVO.doc.righe.filter(r => r.soluzione === id);
    const tenute = righe.map(r => r.soluzione);
    righe.forEach(r => { r.soluzione = ''; });
    const dopo = costruisciFoglioPreventivo(PREVENTIVO.doc);
    righe.forEach((r, i) => { r.soluzione = tenute[i]; });
    const prima = costruisciFoglioPreventivo(PREVENTIVO.doc);
    // Non il numero di intestazioni — ce n'è una anche per le tariffe — ma
    // **quante se ne perdono** svuotando una soluzione: esattamente la sua.
    const conta = h => (h.match(/<thead>/g) || []).length;
    return { tolte: conta(prima) - conta(dopo),
      detto: dopo.includes('sole lavorazioni elencate sopra'),
      prima: conta(prima), dopo: conta(dopo) };
  });
  ok('una soluzione senza righe sue non stampa una tabella vuota, lo dice a parole',
    solaComune.tolte === 1 && solaComune.detto, JSON.stringify(solaComune));

  // Togliere una soluzione non butta via le sue righe: tornano comuni. Buttarle
  // vorrebbe dire perdere lavoro per un clic.
  const dopoAverTolto = await pagU.evaluate(id => {
    const prima = PREVENTIVO.doc.righe.length;
    togliSoluzione(id);
    return { soluzioni: PREVENTIVO.doc.soluzioni.length,
      orfane: PREVENTIVO.doc.righe.filter(r => r.soluzione === id).length,
      perse: prima - PREVENTIVO.doc.righe.length };
  }, conSoluzioni.a);
  ok('togliendo una soluzione le sue righe tornano comuni, non spariscono',
    dopoAverTolto.soluzioni === 1 && dopoAverTolto.orfane === 0 && dopoAverTolto.perse === 0,
    JSON.stringify(dopoAverTolto));

  // Una sezione è un titolo: niente da sommare, e non è una riga senza prezzo.
  const conSezione = await pagU.evaluate(() => {
    const prima = totaliPreventivo(PREVENTIVO.doc).soluzioni[0];
    const esclusePrima = prima.escluse;
    aggiungiSezionePreventivo();
    PREVENTIVO.doc.righe[PREVENTIVO.doc.righe.length - 1].descrizione = 'Zona davanti casa';
    const dopo = totaliPreventivo(PREVENTIVO.doc).soluzioni[0];
    return { prima: prima.totale, dopo: dopo.totale, escluse: dopo.escluse - esclusePrima,
      daConfermare: prezziDaConfermare(PREVENTIVO.doc.righe),
      foglio: costruisciFoglioPreventivo(PREVENTIVO.doc) };
  });
  ok('una sezione non cambia il totale e non conta come riga senza prezzo',
    conSezione.prima === conSezione.dopo && conSezione.escluse === 0 &&
    conSezione.daConfermare === 0, JSON.stringify({ ...conSezione, foglio: undefined }));
  ok('e sul foglio è un titolo, non una riga di numeri',
    conSezione.foglio.includes('sezione-foglio') && conSezione.foglio.includes('Zona davanti casa'));

  // Con le alternative «ha accettato» non basta: va saputo quale, o il lavoro
  // entra in lavagna senza che si sappia cosa si è venduto.
  const senzaScelta = await pagU.evaluate(async () => {
    const quanti = LAVAGNA.lavori.length;
    await accettaPreventivo();
    return { quanti: LAVAGNA.lavori.length === quanti,
      detto: document.getElementById('avviso').textContent };
  });
  ok('con due soluzioni il sì generico non passa, e dice cosa manca',
    senzaScelta.quanti && senzaScelta.detto.includes('Quale soluzione'), JSON.stringify(senzaScelta));
  const sceltaFatta = await pagU.evaluate(async id => {
    await accettaPreventivo(id);
    return { stato: PREVENTIVO.doc.stato, scelta: PREVENTIVO.doc.scelta };
  }, conSoluzioni.b);
  ok('scegliendo la soluzione il preventivo si accetta e ricorda quale',
    sceltaFatta.stato === 'accettato' && sceltaFatta.scelta === conSoluzioni.b,
    JSON.stringify(sceltaFatta));

  // Un preventivo uscito si legge com'è arrivato al cliente, e non si tocca: il
  // foglio a schermo, nessun campo, e i bottoni di quello che resta da fare.
  const consegnato = await pagU.evaluate(async () => {
    const d = PREVENTIVO.doc;
    vaiA('preventivo');
    const pagina = document.getElementById('pagina-preventivo');
    const bottoni = [...pagina.querySelectorAll('.bottoni button')].map(b => b.textContent.trim());
    const r = {
      foglio: !!pagina.querySelector('.anteprima .prev'),
      campi: pagina.querySelectorAll('input:not([type=checkbox]), select, textarea').length,
      bottoni,
    };
    // Mandato e non ancora deciso: confermato o declinato.
    const tenuto = { stato: d.stato, scelta: d.scelta, mandato: d.mandato };
    d.stato = 'mandato'; d.scelta = ''; d.mandato = new Date().toISOString();
    disegnaPreventivo();
    r.daDecidere = [...pagina.querySelectorAll('.bottoni button')].map(b => b.textContent.trim());
    // Il preventivo per il cantiere: la scheda a schermo, e le note si scrivono.
    [...pagina.querySelectorAll('.bottoni button')].find(b => b.textContent.includes('per il cantiere')).click();
    r.cantiere = !!pagina.querySelector('#anteprima-cantiere') && !!document.getElementById('note-cantiere');
    const area = document.getElementById('note-cantiere');
    area.value = 'Chiave del cancello dalla vicina';
    area.dispatchEvent(new Event('input'));
    r.campoResta = document.getElementById('note-cantiere') === area;
    r.nellaScheda = document.getElementById('anteprima-cantiere').textContent.includes('Chiave del cancello dalla vicina');
    await salvaNoteCantiereOra();
    const radice = await CARTELLA.getDirectoryHandle('preventivi');
    const anno = await radice.getDirectoryHandle(PREVENTIVO.anno);
    r.suFile = JSON.parse(await leggiTesto(anno, PREVENTIVO.file)).noteCantiere === 'Chiave del cancello dalla vicina';
    let stampato = '';
    const vera = window.print;
    window.print = () => { stampato = document.getElementById('foglio').textContent; };
    stampaSchedaCantiere();
    window.print = vera;
    r.stampata = stampato.includes('Note per il cantiere') && stampato.includes('Chiave del cancello') && !stampato.includes('€');
    await chiudiCantierePreventivo();
    r.tornato = !!pagina.querySelector('#anteprima-preventivo');
    // Ristampare quello che è partito non chiede di riguardare i prezzi.
    stampato = '';
    window.print = () => { stampato = document.getElementById('foglio').textContent; };
    stampaPreventivo();
    window.print = vera;
    r.ristampa = stampato.length > 0;
    Object.assign(d, tenuto);
    await salvaPreventivo();
    return r;
  });
  ok('un preventivo consegnato si legge come il foglio del cliente, senza campi da modificare',
    consegnato.foglio && consegnato.campi === 0, JSON.stringify(consegnato));
  ok('accettato: ristampa, rimanda, cantiere, elimina — e niente più conferma',
    ['Ristampa', 'Rimanda per mail', 'Preventivo per il cantiere'].every(x => consegnato.bottoni.includes(x)) &&
    consegnato.bottoni.some(x => x.includes('Elimina')) && !consegnato.bottoni.some(x => x.includes('Confermato')),
    consegnato.bottoni.join(' | '));
  ok('mandato: confermato, sulla soluzione, o declinato',
    consegnato.daDecidere.some(x => x.startsWith('✓ Confermato:')) && consegnato.daDecidere.includes('✕ Declinato'),
    consegnato.daDecidere.join(' | '));
  ok('il preventivo per il cantiere si vede a schermo, e le note si scrivono senza perdere il campo',
    consegnato.cantiere && consegnato.campoResta && consegnato.nellaScheda);
  ok('le note si salvano sul file e si stampano nella scheda, senza prezzi',
    consegnato.suFile && consegnato.stampata);
  ok('dalla scheda si torna al preventivo, che si ristampa com\'è', consegnato.tornato && consegnato.ristampa);
  // «Consegnato a mano» non faceva niente: la funzione aveva lo stesso nome di
  // quella dei conti in archivio, e vinceva l'altra.
  const aMano = await pagU.evaluate(async () => {
    const d = PREVENTIVO.doc;
    const tenuto = { stato: d.stato, mandato: d.mandato };
    d.stato = 'bozza';
    disegnaPreventivo();
    [...document.querySelectorAll('#pagina-preventivo .barra-preventivo button')]
      .find(b => b.textContent.includes('Consegnato a mano')).click();
    await new Promise(r => setTimeout(r, 200));
    const r = { stato: PREVENTIVO.doc.stato, data: !!PREVENTIVO.doc.mandato,
      solaLettura: !!document.querySelector('#pagina-preventivo .anteprima') };
    Object.assign(PREVENTIVO.doc, tenuto);
    await salvaPreventivo();
    return r;
  });
  ok('«Consegnato a mano» lo segna mandato, e da lì si legge e basta',
    aMano.stato === 'mandato' && aMano.data && aMano.solaLettura, JSON.stringify(aMano));

  // Il cliente chiede di cambiarlo: la versione mandata si mette da parte, com'era,
  // e il preventivo torna bozza con le stesse righe. Stesso file, stesso id.
  const versione = await pagU.evaluate(async () => {
    const tenuto = JSON.parse(JSON.stringify(PREVENTIVO.doc));
    const id = PREVENTIVO.doc.id;
    const lavori = LAVAGNA.lavori.length;
    vaiA('preventivo');
    [...document.querySelectorAll('#pagina-preventivo .bottoni button')]
      .find(b => b.textContent.includes('Nuova versione')).click();
    await new Promise(r => setTimeout(r, 300));
    const d = PREVENTIVO.doc;
    const v = (d.versioniPrecedenti || [])[0] || {};
    const pagina = document.getElementById('pagina-preventivo');
    const r = {
      stato: d.stato, numero: d.numeroVersione, quante: (d.versioniPrecedenti || []).length,
      vecchia: { stato: v.stato, numero: v.numeroVersione, righe: JSON.stringify(v.righe) === JSON.stringify(tenuto.righe),
        senzaRilievo: !v.daRilievo },
      modificabile: pagina.querySelectorAll('input[type=text]').length > 0,
      storia: pagina.textContent.includes('Versioni mandate prima') && pagina.textContent.includes('Versione 1'),
      fogliVecchi: pagina.querySelectorAll('details .anteprima').length,
      testata: pagina.querySelector('.sottotitolo').textContent.includes('versione 2'),
      lavagna: LAVAGNA.lavori.length === lavori,
      file: PREVENTIVI.filter(p => p.doc.id === id).length,
    };
    // Riaperto dal rilievo, la storia resta: il preventivo si rifà, le versioni no.
    apriPreventivo(id);
    r.riaperto = PREVENTIVO.doc.numeroVersione === 2 && (PREVENTIVO.doc.versioniPrecedenti || []).length === 1;
    PREVENTIVO.doc = tenuto;
    await salvaPreventivo();
    return r;
  });
  ok('«Nuova versione» torna bozza modificabile, numero 2, con la stessa riga di prima',
    versione.stato === 'bozza' && versione.numero === 2 && versione.modificabile && versione.testata, JSON.stringify(versione));
  ok('e la versione mandata resta da parte, com\'era, nello stesso file',
    versione.quante === 1 && versione.vecchia.stato === 'accettato' && versione.vecchia.numero === 1 &&
    versione.vecchia.righe && versione.vecchia.senzaRilievo && versione.file === 1, JSON.stringify(versione.vecchia));
  ok('si rivede in fondo, col suo foglio', versione.storia && versione.fogliVecchi === 1);
  ok('non rimette il lavoro in lavagna, e riaprendolo la storia resta', versione.lavagna && versione.riaperto);

  // Dai metri e dal sesto d'impianto al numero di piante: è la formula del foglio
  // della segretaria, col «più uno» della pianta di testa.
  const pianteSesto = await pagU.evaluate(() => ({
    siepe: pianteDaSesto(24, 0.4),
    virgola: pianteDaSesto('24', '0,4'),
    vuoto: pianteDaSesto('', 0.4),
    zero: pianteDaSesto(24, 0),
  }));
  ok('24 metri a sesto 0,40 fanno 61 piante, non 60: ce n\'è una a ogni estremo',
    pianteSesto.siepe === 61, JSON.stringify(pianteSesto));
  ok('e la virgola si scrive come viene naturale', pianteSesto.virgola === 61);
  ok('senza i numeri non inventa un risultato',
    pianteSesto.vuoto === null && pianteSesto.zero === null, JSON.stringify(pianteSesto));
  // Le prove che seguono scrivono nel modulo: si fanno su una bozza, e il
  // preventivo accettato si rimette com'era in fondo.
  await pagU.evaluate(() => {
    window.__tenuto = { stato: PREVENTIVO.doc.stato };
    PREVENTIVO.doc.stato = 'bozza';
    disegnaPreventivo();
  });

  // La virgola è come si scrivono i decimali qui. Un `type="number"` la rifiuta e
  // lascia la casella vuota: «0,4» diventa niente e il conto non si fa. Il listino
  // usava già campi di testo apposta, questi no — e si vedeva solo provando a
  // scrivere un prezzo come lo si scrive davvero.
  const virgole = await pagU.evaluate(() => {
    const campi = [...document.querySelectorAll('#pagina-preventivo input.stretto')];
    const numerici = campi.filter(c => c.type === 'number').length;
    // E la prova vera: scriverci dentro una virgola e vedere se arriva al modello.
    const prezzo = document.querySelector('#pagina-preventivo input.prezzo');
    prezzo.value = '12,50';
    prezzo.dispatchEvent(new Event('input'));
    const riga = PREVENTIVO.doc.righe[0];
    Object.assign(PREVENTIVO.doc, window.__tenuto);
    disegnaPreventivo();
    return { numerici, quanti: campi.length, prezzo: riga.prezzo };
  });
  ok('nessun campo decimale rifiuta la virgola',
    virgole.numerici === 0 && virgole.quanti > 0, JSON.stringify(virgole));
  ok('e un prezzo scritto con la virgola arriva al modello come numero',
    virgole.prezzo === 12.5, String(virgole.prezzo));

  // Mandato non vuol dire accettato, e nemmeno «partito»: l'app sa di averlo
  // messo in posta, non sa cosa ne è stato. La data serve perché la domanda vera
  // è da quanto aspetta una risposta.
  const attese = await pagU.evaluate(() => {
    const ieri = new Date(Date.now() - 86400000).toISOString();
    const settimana = new Date(Date.now() - 7 * 86400000).toISOString();
    return { oggi: daQuantoAspetta(new Date().toISOString()), ieri: daQuantoAspetta(ieri),
      settimana: daQuantoAspetta(settimana), rotta: daQuantoAspetta('boh') };
  });
  ok('un preventivo mandato dice da quanto aspetta, non solo la data',
    attese.ieri === 'da ieri' && attese.settimana === 'da 7 giorni' && attese.oggi === 'oggi',
    JSON.stringify(attese));
  ok('e una data illeggibile non diventa «da NaN giorni»', attese.rotta === '', attese.rotta);
  // Il no del cliente si scrive con la sua data, e il preventivo passa fra i
  // rifiutati. Se richiama, si accetta lo stesso.
  const rifiutato = await pagU.evaluate(async () => {
    const id = PREVENTIVI[0].doc.id;
    apriPreventivo(id);
    const tenuto = { stato: PREVENTIVO.doc.stato, scelta: PREVENTIVO.doc.scelta };
    PREVENTIVO.doc.stato = 'mandato';
    PREVENTIVO.doc.mandato = new Date().toISOString();
    await rifiutaPreventivo();
    const letto = PREVENTIVI.find(p => p.doc.id === id).doc;
    scegliGruppoPreventivi('rifiutati');
    const html = document.getElementById('pagina-preventivi').innerHTML;
    // si rimette com'era, per le prove che seguono
    apriPreventivo(id);
    Object.assign(PREVENTIVO.doc, tenuto);
    await salvaPreventivo();
    scegliGruppoPreventivi('aperti');
    return { stato: letto.stato, data: !!letto.rifiutato, html };
  });
  ok('«ha detto no» lo segna rifiutato, con la data, e lo sposta fra i rifiutati',
    rifiutato.stato === 'rifiutato' && rifiutato.data && rifiutato.html.includes('rifiutato il'),
    JSON.stringify({ ...rifiutato, html: rifiutato.html.slice(0, 80) }));

  // Per mail come il conto: si segna mandato **prima** di aprire la posta, e se
  // non si riesce a segnarlo la posta non si apre.
  const perMail = await pagU.evaluate(async () => {
    const id = PREVENTIVI[0].doc.id;
    apriPreventivo(id);
    const tenuto = { stato: PREVENTIVO.doc.stato, mandato: PREVENTIVO.doc.mandato };
    let aperta = '';
    const vera = window.apriPosta;
    window.apriPosta = u => { aperta = u; };
    PREVENTIVO.doc.stato = 'bozza';
    PREVENTIVO.doc.cliente.email = 'cliente@esempio.it';
    await confermaPdf(inviaPreventivo());
    const pdf = window.__pdfDetto;
    const dopo = { stato: PREVENTIVO.doc.stato, mandato: !!PREVENTIVO.doc.mandato };
    // e se il salvataggio fallisce, la posta resta chiusa
    aperta = aperta || '';
    const primaApertura = aperta;
    aperta = '';
    const veraScrivi = window.scriviTesto;
    window.scriviTesto = async () => { throw new Error('Drive non risponde'); };
    PREVENTIVO.doc.stato = 'bozza';
    await confermaPdf(inviaPreventivo());
    const statoDopoFallito = PREVENTIVO.doc.stato;
    window.scriviTesto = veraScrivi;
    window.apriPosta = vera;
    Object.assign(PREVENTIVO.doc, tenuto);
    await salvaPreventivo();
    return { primaApertura, dopo, apertaDopoFallito: aperta, statoDopoFallito, pdf };
  });
  ok('«Manda per mail» passa dal PDF del preventivo, e apre la posta col destinatario e il saluto',
    perMail.pdf.includes('Preventivo ') && perMail.pdf.includes('.pdf') &&
    perMail.primaApertura.startsWith('mailto:cliente%40esempio.it') &&
    decodeURIComponent(perMail.primaApertura).includes('in allegato il nostro preventivo') &&
    !decodeURIComponent(perMail.primaApertura).includes('migliore offerta'),
    perMail.primaApertura.slice(0, 120));
  ok('e lo segna mandato', perMail.dopo.stato === 'mandato' && perMail.dopo.mandato);
  ok('se non si riesce a segnarlo, la posta non si apre e lo stato non cambia',
    perMail.apertaDopoFallito === '' && perMail.statoDopoFallito === 'bozza',
    JSON.stringify(perMail));

  // Dal rilievo arrivano telefono e mail: chi non c'è si aggiunge con un clic, a
  // chi c'è si riempie solo quello che manca.
  const anagrafe = await pagU.evaluate(async () => {
    const tenuti = CLIENTI.map(c => ({ ...c }));
    const d = { cliente: { nome: 'Anna Nuova', citta: 'Lavis', telefono: '333 1234567', email: 'anna@esempio.it' } };
    const primaNuovo = cosaPortaInAnagrafica(d);
    CLIENTI.push(sistemaCliente({ nome: 'Anna Nuova', telefono: '0461 999999' }));
    const giaNota = cosaPortaInAnagrafica(d);
    CLIENTI = tenuti;
    return { primaNuovo, giaNota };
  });
  ok('chi non è in anagrafica si propone di aggiungerlo', anagrafe.primaNuovo?.nuovo === true,
    JSON.stringify(anagrafe.primaNuovo));
  ok('a chi c\'è si porta solo quello che manca, senza toccare il numero già scritto',
    anagrafe.giaNota && !anagrafe.giaNota.nuovo && anagrafe.giaNota.campi.includes('mail') &&
    !anagrafe.giaNota.campi.includes('telefono'), JSON.stringify(anagrafe.giaNota));
  // Con due alternative la somma di tutte le righe è la cifra che non esiste: è
  // quella che l'avviso dopo il salvataggio mostrava.
  const avvisoSalvato = await pagU.evaluate(async () => {
    const p = PREVENTIVI.find(x => (x.doc.soluzioni || []).length);
    apriPreventivo(p.doc.id);
    const tenute = JSON.parse(JSON.stringify({ s: PREVENTIVO.doc.soluzioni, r: PREVENTIVO.doc.righe }));
    PREVENTIVO.doc.soluzioni = [{ id: 'x1', nome: 'Una' }, { id: 'x2', nome: 'Altra' }];
    PREVENTIVO.doc.righe = [
      { descrizione: 'a', quantita: 1, prezzo: 100, tipo: 'totale', soluzione: 'x1' },
      { descrizione: 'b', quantita: 1, prezzo: 300, tipo: 'totale', soluzione: 'x2' }];
    await salvaPreventivo();
    const testo = document.getElementById('avviso').textContent;
    PREVENTIVO.doc.soluzioni = tenute.s;
    PREVENTIVO.doc.righe = tenute.r;
    await salvaPreventivo();
    return testo;
  });
  ok('l\'avviso dopo il salvataggio dice la forchetta, non la somma delle alternative',
    avvisoSalvato.includes('da 100,00') && avvisoSalvato.includes('300,00') && !avvisoSalvato.includes('400,00'),
    avvisoSalvato);

  // ── DALLA SIEPE MISURATA ALLA RIGA A CORPO, E ALLA SCHEDA DI CANTIERE ──
  // Un rilievo di prima: «Siepe nuova · 24 m · lauro · sesto 0,40 · 10 h», fatto
  // con un insieme, si legge ancora. 61 piante dal sesto, telo e ala proposti
  // quanto la misura, le ore. Al cliente una riga a corpo; in cantiere una scheda
  // senza prezzi.
  const siepe = await pagU.evaluate(() => {
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-siepe', revisione: 1,
      creato: '2026-10-02T08:00:00Z', cliente: { nome: 'Carla Bianchi', indirizzo: 'Via Roma 1', citta: 'Lavis', telefono: '333 1112223' },
      note: 'Il camion resta in strada', lavorazioni: [{
        id: 'l1', genere: 'insieme', nome: 'Siepe nuova', unita: 'm', misura: 24, pianta: 'lauro 80-100', sesto: 0.4, ore: 10,
        note: 'lato strada',
        insieme: { id: 'siepe-nuova', nome: 'Siepe nuova', componenti: [
          { tipoID: 'piantumazione', voceID: 'piante', voce: 'Piante', unita: 'n' },
          { tipoID: 'telo-pacciamante', voceID: 'telo-pacciamante', voce: 'Telo pacciamante', unita: 'm²' },
          { tipoID: 'ala-gocciolante', voceID: 'ala-gocciolante', voce: 'Ala gocciolante', unita: 'm' }] } }] });
    const d = costruisciPreventivo(rilievo, null);
    const r = d.righe[0];
    // Una copia, presa prima di toccare niente: sotto si corregge il telo a mano.
    const comp = JSON.parse(JSON.stringify(Object.fromEntries(r.componenti.map(c => [c.voceID, c]))));
    // Il campo rimanda il rilievo con la siepe allungata: le quantità seguono, il
    // prezzo deciso e il telo corretto a mano restano.
    r.prezzo = 999; r.proposto = false;
    const telo = r.componenti.find(c => c.voceID === 'telo-pacciamante');
    telo.quantita = 40; telo.quantitaMano = true;
    r.descrizione = 'Fornitura e messa a dimora di siepe di lauro';
    const rev = leggiRilievo({ ...rilievo, revisione: 2, lavorazioni: [{ ...rilievo.lavorazioni[0], misura: 30 }] });
    const d2 = costruisciPreventivo(rev, d);
    const r2 = d2.righe[0];
    const comp2 = Object.fromEntries(r2.componenti.map(c => [c.voceID, c]));
    const scheda = costruisciSchedaCantiere(d2);
    // Le ricette non ci sono più: il listino ha solo voci e prodotti.
    vaiA('listino');
    const listino = document.getElementById('pagina-listino').textContent;
    vaiA('preventivo');
    return {
      unita: r.unita, descrizione0: d.righe[0] && costruisciPreventivo(rilievo, null).righe[0].descrizione,
      piante: comp.piante && comp.piante.quantita, pianteCalcolo: comp.piante && comp.piante.calcolo,
      pianteVoce: comp.piante && comp.piante.voce,
      telo: comp['telo-pacciamante'].quantita, ala: comp['ala-gocciolante'].quantita,
      alaCalcolo: comp['ala-gocciolante'].calcolo, ore: comp.manodopera && comp.manodopera.quantita,
      piante2: comp2.piante.quantita, telo2: comp2['telo-pacciamante'].quantita,
      prezzo2: r2.prezzo, proposto2: r2.proposto, descrizione2: r2.descrizione,
      mezze: mezzePreventivo(d).mezze, scheda, listino,
    };
  });
  ok('la siepe diventa una riga a corpo, con la descrizione da correggere',
    siepe.unita === 'a corpo' && siepe.descrizione0 === 'Siepe nuova di lauro 80-100 — 24 ml',
    siepe.descrizione0);
  ok('le piante escono dal sesto, col perché accanto',
    siepe.piante === 61 && siepe.pianteCalcolo === '24 m a sesto 0,4' && siepe.pianteVoce === 'Piante – lauro 80-100',
    JSON.stringify([siepe.piante, siepe.pianteCalcolo, siepe.pianteVoce]));
  ok('telo e ala proposti quanto la misura, e lo dicono',
    siepe.telo === 24 && siepe.ala === 24 && siepe.alaCalcolo === 'come la misura: 24 m',
    JSON.stringify([siepe.telo, siepe.ala, siepe.alaCalcolo]));
  ok('le ore stanno fra i componenti, e fanno le mezze giornate',
    siepe.ore === 10 && siepe.mezze === 2, JSON.stringify([siepe.ore, siepe.mezze]));
  ok('rimandata dal campo, le quantità seguono e le decisioni dell\'ufficio restano',
    siepe.piante2 === 76 && siepe.telo2 === 40 && siepe.prezzo2 === 999 && siepe.proposto2 === false &&
    siepe.descrizione2 === 'Fornitura e messa a dimora di siepe di lauro',
    JSON.stringify([siepe.piante2, siepe.telo2, siepe.prezzo2, siepe.descrizione2]));
  // La scheda è per il cantiere: misure, sesto, piante, materiali, ore, e quello
  // che si è visto in giardino. Un prezzo lì sopra non serve e finisce dove non deve.
  ok('la scheda di cantiere dice misura, sesto, piante, materiali e ore',
    siepe.scheda.includes('Scheda di cantiere') && siepe.scheda.includes('sesto 0,4') &&
    siepe.scheda.includes('Piante – lauro 80-100') && siepe.scheda.includes('76') &&
    siepe.scheda.includes('Telo pacciamante') && siepe.scheda.includes('10 h') &&
    siepe.scheda.includes('lato strada'), siepe.scheda.slice(0, 300));
  ok('con i materiali da ordinare e le note del sopralluogo',
    siepe.scheda.includes('Materiali da ordinare') && siepe.scheda.includes('Il camion resta in strada') &&
    siepe.scheda.includes('333 1112223'));
  ok('e senza un prezzo',
    !/€|999|prezzo/i.test(siepe.scheda), (siepe.scheda.match(/.{40}(€|999|prezzo).{40}/i) || [''])[0]);
  ok('e il listino non ha più le ricette: un elenco in meno',
    !siepe.listino.includes('per ogni metro') && !siepe.listino.includes('m² per m'), siepe.listino.slice(0, 200));
  ok('la scheda di cantiere si stampa anche coi prezzi ancora da guardare',
    await pagU.evaluate(() => {
      let stampato = false;
      const vera = window.print;
      window.print = () => { stampato = true; };
      const r = PREVENTIVO.doc.righe.find(x => x.tipo === 'totale');
      const prima = r.proposto;
      r.proposto = true;
      stampaSchedaCantiere();
      r.proposto = prima;
      window.print = vera;
      return stampato && document.getElementById('foglio').innerHTML.includes('Scheda di cantiere');
    }));

  // ── IL RILIEVO SCRITTO IN UFFICIO ──
  // Chi telefona o passa in ufficio: il rilievo si scrive alla scrivania, con le
  // stesse lavorazioni del telefono, e ne esce lo stesso preventivo. Uno arrivato
  // dal telefono invece non si corregge da qui: un file, un solo autore.
  const rilTelefono = await pagU.evaluate(() => {
    vaiA('preventivi');
    return { bottone: document.getElementById('pagina-preventivi').textContent.includes('Nuovo rilievo'),
      modificabile: RILIEVI.filter(r => r.doc.origine !== 'ufficio').some(r => rilievoDellUfficio(r.doc.id)) };
  });
  ok('in Preventivi c\'è «Nuovo rilievo»', rilTelefono.bottone);
  ok('e un rilievo arrivato dal telefono non si corregge dall\'ufficio', !rilTelefono.modificabile);

  const rilUff = await pagU.evaluate(async () => {
    // Da casa, con una cartella vuota: nessun rilievo arrivato, nessun listino.
    window.CASA = window.creaCartellaFinta('Casa');
    await usaCartella(window.CASA);
    vaiA('preventivi');
    [...document.querySelectorAll('#pagina-preventivi button')].find(b => b.textContent.includes('Nuovo rilievo')).click();
    const pagina = PAGINA;
    const insiemi = settoriConosciuti().map(x => x.id).join();
    await salvaRilievoUfficio();
    const vuotoFermo = !window.CASA._sotto.has('rilievi');
    CLIENTI.push({ id: 'cli-casa', nome: 'Bianchi Casa', indirizzo: 'Via dei Prati 3', citta: 'Lavis', telefono: '0461 111', email: '' });
    scriviClienteRilievo('telefono', '333 999');
    scriviClienteRilievo('nome', 'Bianchi Casa');
    const cliente = { ...RILIEVO_UFFICIO.doc.cliente, campoCitta: document.getElementById('ril-uff-citta').value };
    aggiungiLavorazioneUfficio('settore:siepe');
    modificaLavorazioneUfficio(0, 'misura', '24');
    const spunteModulo = [...document.querySelectorAll('#ril-uff-lavorazioni .spunte-settore label')].map(l => l.textContent.trim()).join();
    await salvaRilievoUfficio();
    const senzaSpunteFermo = !window.CASA._sotto.has('rilievi') && PAGINA === 'rilievo';
    spuntaLavorazioneUfficio(0, 'piantumazione', true);
    spuntaLavorazioneUfficio(0, 'telo-pacciamante', true);
    const campoSesto = !!document.querySelector('#ril-uff-lavorazioni [aria-label="sesto"]');
    const campoStile = !!document.querySelector('#ril-uff-lavorazioni [aria-label="stile"]');
    await salvaRilievoUfficio();
    const senzaStileFermo = !window.CASA._sotto.has('rilievi') && PAGINA === 'rilievo';
    modificaLavorazioneUfficio(0, 'stile', 'lauro, fitta');
    // Misura e ore non sono obbligatorie: con piante e stile la siepe parte.
    const senzaOreParte = lavorazioneIncompleta(leggiLavorazione({ ...RILIEVO_UFFICIO.doc.lavorazioni[0], misura: '', ore: '' })) === '';
    modificaLavorazioneUfficio(0, 'ore', '10');
    aggiungiLavorazioneUfficio('manodopera');
    modificaLavorazioneUfficio(1, 'nome', 'Potatura arbusti');
    modificaLavorazioneUfficio(1, 'ore', '5');
    const oreSchermo = document.getElementById('ril-uff-ore').textContent;
    await salvaRilievoUfficio();
    const doc = RILIEVI[0] && RILIEVI[0].doc;
    const siepe = PREVENTIVO.doc.righe.find(r => (r.componenti || []).length);
    const i = PREVENTIVO.doc.righe.indexOf(siepe);
    const j = siepe.componenti.findIndex(c => c.voceID === VOCE_PIANTE);
    const primaDelSesto = { ...siepe.componenti[j] };
    const siepeComp = siepe.componenti.map(c => c.voceID + ':' + c.quantita).join();
    const riassuntoSiepe = riassuntoLavorazione(siepe.lavorazione);
    // In ufficio si sceglie la pianta e il sesto, e dal sesto escono le piante.
    modificaPiantaComponente(i, j, 'Lauro 80-100');
    modificaSestoComponente(i, j, '0,40');
    const piante = siepe.componenti[j].quantita;
    const qtaSchermo = document.getElementById('qta-comp-' + i + '-' + j).value;
    // E una seconda pianta, col suo numero e il suo prezzo.
    aggiungiPiantaComponente(i);
    const seconda = j + 1;
    modificaPiantaComponente(i, seconda, 'Photinia');
    modificaComponente(i, seconda, 'quantita', '4');
    modificaComponente(i, seconda, 'prezzo', '30');
    const pianteRighe = PREVENTIVO.doc.righe[i].componenti.filter(c => c.voceID === VOCE_PIANTE).map(c => c.voce + ':' + c.quantita).join();
    const calcoloSeconda = PREVENTIVO.doc.righe[i].componenti[seconda].calcolo;
    const scheda = costruisciSchedaCantiere(PREVENTIVO.doc);
    modificaPrezzoRiga(i, '1500', null);
    await salvaPreventivo();
    const bottoneModifica = document.getElementById('pagina-preventivo').textContent.includes('Modifica il rilievo');
    // La correzione: la siepe è più lunga. Stesso file, revisione nuova, prezzo tenuto.
    modificaRilievoUfficio(doc.id);
    const stileRiletto = RILIEVO_UFFICIO.doc.lavorazioni[0].stile;
    modificaLavorazioneUfficio(0, 'misura', '30');
    await salvaRilievoUfficio();
    const dopo = PREVENTIVO.doc.righe.find(r => (r.componenti || []).length);
    const pianteDopo = dopo.componenti.filter(c => c.voceID === VOCE_PIANTE);
    return {
      pagina, insiemi, vuotoFermo, cliente, campoSesto, senzaStileFermo, senzaOreParte, oreSchermo,
      spunteModulo, senzaSpunteFermo, campoStile,
      componentiSiepe: siepeComp, riassuntoSiepe,
      origine: doc.origine, rev: doc.revisione, mezze: doc.mezze, stile: doc.lavorazioni[0].stile,
      primaDelSesto: primaDelSesto.quantita + '|' + primaDelSesto.calcolo, piante, qtaSchermo, pianteRighe, calcoloSeconda,
      schedaPiante: scheda.includes('Piante – Lauro 80-100') && scheda.includes('Piante – Photinia') && scheda.includes('lauro, fitta'),
      bottoneModifica, stileRiletto,
      file: [...window.CASA._sotto.get('rilievi')._file.keys()].length, rev2: RILIEVI[0].doc.revisione,
      pianteDopo: pianteDopo.map(c => c.voce + ':' + c.quantita).join(), prezzo2: dopo.prezzo,
      prezzoPhotinia: (pianteDopo[1] || {}).prezzo, paginaFine: PAGINA,
    };
  });
  ok('«Nuovo rilievo» apre il modulo, anche da una cartella vuota con prato, aiuole e siepe già pronti',
    rilUff.pagina === 'rilievo' && rilUff.insiemi === 'prato,aiuole,siepe', JSON.stringify(rilUff));
  ok('scelto un settore, le sue lavorazioni si spuntano, e senza spunte non si salva',
    rilUff.spunteModulo.includes('Piantumazione') && rilUff.spunteModulo.includes('Bordura') && rilUff.senzaSpunteFermo,
    rilUff.spunteModulo);
  ok('in preventivo le lavorazioni spuntate partono quanto la misura, e il campo le dice tutte',
    rilUff.componentiSiepe === 'piante:,telo-pacciamante:24,manodopera:10' &&
    rilUff.riassuntoSiepe.includes('piantumazione, telo pacciamante'), rilUff.componentiSiepe + ' / ' + rilUff.riassuntoSiepe);
  ok('un rilievo senza nome e senza lavorazioni non si salva', rilUff.vuotoFermo);
  ok('scegliendo un cliente dall\'anagrafica si riempie solo quello che manca',
    rilUff.cliente.id === 'cli-casa' && rilUff.cliente.citta === 'Lavis' && rilUff.cliente.campoCitta === 'Lavis' &&
    rilUff.cliente.telefono === '333 999', JSON.stringify(rilUff.cliente));
  ok('il modulo chiede piante e stile, non il sesto, e le ore dicono le mezze giornate',
    rilUff.campoStile && !rilUff.campoSesto && /15 h · 2 mezze giornate/.test(rilUff.oreSchermo), rilUff.oreSchermo);
  ok('le regole del telefono valgono anche qui: senza piante e stile la siepe si ferma, senza misura e ore no',
    rilUff.senzaStileFermo && rilUff.senzaOreParte);
  ok('salvato, il rilievo è dell\'ufficio e porta piante e stile',
    rilUff.origine === 'ufficio' && rilUff.rev === 1 && rilUff.mezze === 2 && rilUff.stile === 'lauro, fitta',
    JSON.stringify(rilUff));
  ok('nel preventivo le piante aspettano l\'ufficio: nessun numero, e lo dice',
    rilUff.primaDelSesto === '|da scegliere in ufficio', rilUff.primaDelSesto);
  ok('scelto il sesto in ufficio, 24 m a 0,40 sono 61 piante, anche a schermo',
    rilUff.piante === 61 && rilUff.qtaSchermo === '61', rilUff.piante + ' / ' + rilUff.qtaSchermo);
  ok('e nella riga ci stanno più piante, ognuna col suo nome, e dicono chi le ha contate',
    rilUff.pianteRighe === 'Piante – Lauro 80-100:61,Piante – Photinia:4' && rilUff.calcoloSeconda === 'scritte in ufficio',
    rilUff.pianteRighe + ' / ' + rilUff.calcoloSeconda);
  ok('la scheda di cantiere le elenca, con piante e stile del campo', rilUff.schedaPiante);
  ok('e dal preventivo si riapre per correggerlo', rilUff.bottoneModifica && rilUff.stileRiletto === 'lauro, fitta');
  ok('corretto, riscrive lo stesso file con una revisione nuova',
    rilUff.file === 1 && rilUff.rev2 === 2, JSON.stringify(rilUff));
  ok('e il preventivo segue la misura tenendo prezzo, sesto e piante decisi in ufficio',
    rilUff.pianteDopo === 'Piante – Lauro 80-100:76,Piante – Photinia:4' && rilUff.prezzo2 === 1500 &&
    rilUff.prezzoPhotinia === 30 && rilUff.paginaFine === 'preventivo',
    rilUff.pianteDopo + ', ' + rilUff.prezzo2 + ', ' + rilUff.prezzoPhotinia);

  // Il cestino: un preventivo si elimina, e la conferma dice cosa succede dopo —
  // un rilievo scritto in ufficio se ne va con lui, uno del telefono resta e il
  // preventivo torna da fare. Il preventivo che c'era resta aperto per le prove dopo.
  const cestino = await pagU.evaluate(async () => {
    const prima = PREVENTIVO;
    const contaRilievi = () => [...window.CASA._sotto.get('rilievi')._file.keys()].length;
    const contaPreventivi = () => [...window.CASA._sotto.get('preventivi')._sotto.values()]
      .reduce((n, c) => n + c._file.size, 0);
    nuovoRilievoUfficio();
    scriviClienteRilievo('nome', 'Da buttare');
    aggiungiLavorazioneUfficio('manodopera');
    modificaLavorazioneUfficio(0, 'nome', 'Prova');
    modificaLavorazioneUfficio(0, 'ore', '2');
    await salvaRilievoUfficio();
    await salvaPreventivo();
    const r0 = contaRilievi(), p0 = contaPreventivi();
    const bottone = [...document.querySelectorAll('#pagina-preventivo button.pericolo')].some(b => b.textContent.includes('🗑'));
    const chieste = [];
    const vero = window.confirm;
    window.confirm = t => { chieste.push(t); return false; };
    await eliminaPreventivo();
    const annullato = contaRilievi() === r0 && contaPreventivi() === p0;
    window.confirm = t => { chieste.push(t); return true; };
    await eliminaPreventivo();
    const tolti = { rilievi: r0 - contaRilievi(), preventivi: p0 - contaPreventivi(), pagina: PAGINA,
      ancora: PREVENTIVI.some(p => p.doc.cliente && p.doc.cliente.nome === 'Da buttare') };
    // Un rilievo del telefono: la conferma lo dice, e il lavoro in lavagna resta.
    RILIEVI.push({ nome: 'finto.json', doc: { id: 'ril-tel', origine: '' } });
    PREVENTIVO = { doc: { id: 'ril-tel', cliente: { nome: 'Dal campo' }, stato: 'accettato', righe: [] }, file: 'x.json', anno: '2026' };
    window.confirm = t => { chieste.push(t); return false; };
    await eliminaPreventivo();
    RILIEVI.pop();
    window.confirm = vero;
    PREVENTIVO = prima;
    return { bottone, annullato, tolti, testi: chieste };
  });
  ok('il preventivo ha il bottone rosso col cestino', cestino.bottone);
  ok('annullando non si cancella niente', cestino.annullato, JSON.stringify(cestino.tolti));
  ok('confermando se ne va, e il rilievo scritto in ufficio con lui',
    cestino.tolti.rilievi === 1 && cestino.tolti.preventivi === 1 && cestino.tolti.pagina === 'preventivi' && !cestino.tolti.ancora,
    JSON.stringify(cestino.tolti));
  ok('la conferma dice cosa succede: col rilievo del telefono torna fra gli aperti, e la lavagna resta',
    cestino.testi[0].includes('se ne va con lui') && cestino.testi[2].includes('torna fra gli aperti') &&
    cestino.testi[2].includes('lavagna resta'), cestino.testi.join(' § '));

  // ── LE ORE PER VOCE, E LA MANODOPERA CHE LE SOMMA ──
  // In un settore ogni voce ha le sue ore, scritte in ufficio; la manodopera in
  // fondo è le ore di cantiere — dal campo, correggibili — più quelle delle voci.
  // Una voce senza ore non è un errore, e una lavorazione senza voce resta per le
  // sue ore. Il totale della riga sta in fondo.
  const oreVoce = await pagU.evaluate(() => {
    const prima = PREVENTIVO;
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-ore', revisione: 1, origine: 'ufficio',
      creato: '2026-10-09T08:00:00Z', cliente: { nome: 'Prova Ore' }, lavorazioni: [{
        id: 'p1', genere: 'insieme', nome: 'Siepe', unita: 'm', misura: 24, ore: 8, stile: 'lauro',
        insieme: { id: 'siepe', nome: 'Siepe', componenti: [
          { tipoID: 'piantumazione', nome: 'Piantumazione', voceID: 'piante', voce: 'Piante', unita: 'n' },
          { tipoID: 'telo-pacciamante', nome: 'Telo pacciamante', voceID: 'telo-pacciamante', voce: 'Telo pacciamante', unita: 'm²' },
          { tipoID: 'livellamento', nome: 'Livellamento terra', voceID: '', voce: '', unita: '' }] } }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    disegnaPreventivo();
    const r = d.righe[0];
    const chiavi = r.componenti.map(c => c.chiave).join();
    const mano0 = { ...r.componenti[r.componenti.length - 1] };
    const jTelo = r.componenti.findIndex(c => c.voceID === 'telo-pacciamante');
    const jLiv = r.componenti.findIndex(c => c.soloOre);
    const jMano = r.componenti.findIndex(c => c.manodoperaSettore);
    const jPiante = r.componenti.findIndex(c => c.voceID === VOCE_PIANTE);
    // La scheda della voce: testa, riga del prezzo, poi i componenti e il piede.
    const scheda0 = document.querySelector('#pagina-preventivo tbody.voce.corpo');
    const blocco = [...scheda0.querySelectorAll('tr')];
    const dopoPiante = blocco[jPiante + 3];
    const sesto = blocco[jPiante + 2].textContent;
    // Si guarda lo stile e non l'ingombro: qui la pagina del preventivo non è quella a schermo.
    const visibili = () => blocco.filter(tr => getComputedStyle(tr).display !== 'none').map(tr => tr.className.split(' ')[0]).join();
    const chiusa = { righe: visibili(), riepilogo: scheda0.querySelector('.riepilogo-voce').textContent,
      ore: document.getElementById('ore-riga-0').textContent };
    apriVoce(0);
    const aperta = scheda0.classList.contains('aperta') && visibili().includes('componenti');
    apriVoce(0);
    const richiusa = !scheda0.classList.contains('aperta') && visibili() === chiusa.righe;
    // Livellamento senza ore e piante senza ore: nessun buco in più.
    const mancanoSoloOre = sommaComponenti([r.componenti[jLiv]]).mancano;
    modificaOreComponente(0, jTelo, '2');
    modificaOreComponente(0, jLiv, '1,5');
    const dopoVoci = { q: r.componenti[jMano].quantita, schermo: document.getElementById('qta-comp-0-' + jMano).textContent,
      calcolo: document.getElementById('calc-comp-0-' + jMano).textContent };
    modificaOreCantiere(0, jMano, '6');
    const dopoCantiere = r.componenti[jMano].quantita;
    const mezze = document.getElementById('mezze-preventivo').textContent;
    const scheda = costruisciSchedaCantiere(d);
    // Il campo rimanda il rilievo con la siepe più lunga: ore delle voci e ore di
    // cantiere scritte in ufficio restano.
    const d2 = costruisciPreventivo(leggiRilievo({ ...rilievo, revisione: 2,
      lavorazioni: [{ ...rilievo.lavorazioni[0], misura: 30, ore: 12 }] }), d);
    const r2 = d2.righe[0];
    // Un preventivo di prima, con la manodopera fra gli altri componenti: aperto,
    // la manodopera passa in fondo e le sue ore diventano quelle di cantiere.
    const vecchio = JSON.parse(JSON.stringify(costruisciPreventivo(rilievo, null)));
    const rv = vecchio.righe[0];
    rv.componenti = rv.componenti.filter(c => !c.manodoperaSettore && !c.soloOre).map(c => { delete c.ore; return c; });
    rv.componenti.splice(1, 0, { chiave: 'manodopera', voceID: 'manodopera', voce: 'Manodopera', unita: 'h', quantita: 9, quantitaMano: true, prezzo: '' });
    PREVENTIVO = { doc: vecchio, file: '', anno: '' };
    disegnaPreventivo();
    const vecchioDopo = rv.componenti.map(c => c.chiave + ':' + c.quantita).join();
    PREVENTIVO = prima;
    disegnaPreventivo();
    return {
      chiavi, mano0: mano0.oreCantiere + '|' + mano0.quantita + '|' + mano0.calcolo,
      prezzoInTesta: blocco[0].classList.contains('testa-voce') && !!blocco[0].querySelector('textarea.descrizione-riga') &&
        !!blocco[1].querySelector('#prezzo-riga-0') && !!blocco[1].querySelector('#imp-riga-0') &&
        blocco[2].classList.contains('componenti'),
      chiusa, aperta, richiusa,
      altraPianta: !!(dopoPiante && dopoPiante.classList.contains('altra-pianta')),
      sesto, mancanoSoloOre, dopoVoci, dopoCantiere, mezze, scheda,
      oreTelo2: r2.componenti.find(c => c.voceID === 'telo-pacciamante').ore,
      mano2: r2.componenti.find(c => c.manodoperaSettore).quantita, vecchioDopo,
    };
  });
  ok('in un settore la manodopera sta in fondo, dopo le voci e anche le lavorazioni senza voce',
    oreVoce.chiavi === 'piante,telo-pacciamante,ore:livellamento,manodopera' &&
    oreVoce.mano0 === '8|8|ore di cantiere', oreVoce.chiavi + ' / ' + oreVoce.mano0);
  ok('ogni voce è una scheda: in testa la descrizione, sotto la riga del prezzo, poi i componenti',
    oreVoce.prezzoInTesta, JSON.stringify(oreVoce));
  ok('chiusa mostra solo descrizione e prezzo, e dice quanti componenti ha, quanto fanno e le ore',
    oreVoce.chiusa.righe === 'testa-voce,prezzo-voce,piede-voce' && /4 componenti/.test(oreVoce.chiusa.riepilogo) &&
    /a listino/.test(oreVoce.chiusa.riepilogo) && oreVoce.chiusa.ore === '8 h', JSON.stringify(oreVoce.chiusa));
  ok('si apre e si richiude con un clic, senza ridisegnare', oreVoce.aperta && oreVoce.richiusa, JSON.stringify(oreVoce));
  ok('«+ Un\'altra pianta» sta sotto l\'ultima pianta', oreVoce.altraPianta, JSON.stringify(oreVoce));
  ok('il sesto dice cos\'è: metri fra le piante', oreVoce.sesto.includes('m fra le piante'), oreVoce.sesto);
  ok('una lavorazione senza voce e senza ore non è un buco', oreVoce.mancanoSoloOre === 0);
  ok('le ore delle voci si sommano alla manodopera mentre si scrivono, e lo dice',
    oreVoce.dopoVoci.q === 11.5 && oreVoce.dopoVoci.schermo === '11,5' &&
    oreVoce.dopoVoci.calcolo === '8 h di cantiere + 3,5 h delle voci', JSON.stringify(oreVoce.dopoVoci));
  ok('le ore di cantiere si correggono, e le mezze giornate seguono',
    oreVoce.dopoCantiere === 9.5 && oreVoce.mezze.includes('2 mezze giornate') && oreVoce.mezze.includes('9,5 h'),
    oreVoce.dopoCantiere + ' / ' + oreVoce.mezze);
  ok('la scheda di cantiere ha le ore per voce e non dice da dove escono le quantità',
    oreVoce.scheda.includes('Livellamento terra') && oreVoce.scheda.includes('1,5 h') &&
    !oreVoce.scheda.includes('come la misura') && !oreVoce.scheda.includes('Da dove') &&
    !oreVoce.scheda.includes('da scegliere in ufficio'), oreVoce.scheda.slice(0, 400));
  ok('rimandato dal campo, ore delle voci e di cantiere scritte in ufficio restano',
    oreVoce.oreTelo2 === 2 && oreVoce.mano2 === 9.5, oreVoce.oreTelo2 + ' / ' + oreVoce.mano2);
  ok('un preventivo di prima porta la manodopera in fondo, con le sue ore come ore di cantiere',
    oreVoce.vecchioDopo === 'piante:,telo-pacciamante:24,manodopera:9', oreVoce.vecchioDopo);

  // Il preventivo si modifica tutto: righe su e giù, voci libere, capitoli a corpo
  // scritti in ufficio, componenti tolti e aggiunti. E un rilievo corretto non
  // disfa niente: l'ordine resta, quello tolto resta tolto, quello aggiunto resta.
  const modifiche = await pagU.evaluate(() => {
    const prima = PREVENTIVO;
    const lav = [
      { id: 'p1', genere: 'insieme', nome: 'Siepe', unita: 'm', misura: 24, ore: 8, stile: 'lauro',
        insieme: { id: 'siepe', nome: 'Siepe', componenti: [
          { tipoID: 'piantumazione', nome: 'Piantumazione', voceID: 'piante', voce: 'Piante', unita: 'n' },
          { tipoID: 'telo-pacciamante', nome: 'Telo pacciamante', voceID: 'telo-pacciamante', voce: 'Telo pacciamante', unita: 'm²' }] } },
      { id: 'v1', genere: 'manodopera', nome: 'Potatura olivo', ore: 3 },
    ];
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-mod', revisione: 1, origine: 'ufficio',
      creato: '2026-11-12T08:00:00Z', cliente: { nome: 'Prova Modifiche' }, lavorazioni: lav });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    disegnaPreventivo();
    const r = {};
    const ordine = () => d.righe.map(x => x.chiave || (x.tipo === 'sezione' ? 'sezione' : x.libera ? 'libera'
      : Array.isArray(x.componenti) ? 'capitolo' : x.voceID || '?')).join(',');
    r.inizio = ordine();
    // Su e giù: il titolo di sezione aggiunto in fondo sale in cima.
    aggiungiSezionePreventivo();
    // Ogni voce ha la sua maniglia da trascinare, e le frecce ▲ ▼ non ci sono più.
    const comandi = [...document.querySelectorAll('#pagina-preventivo .comandi-riga')];
    r.frecce = comandi.length === d.righe.length &&
      comandi.every(c => c.querySelector('button.maniglia[draggable="true"]')) &&
      !document.querySelector('#pagina-preventivo button.sposta');
    for (let i = d.righe.length - 1; i > 0; i--) spostaRigaPreventivo(i, -1);
    r.sezioneSu = ordine();
    spostaRigaPreventivo(0, -1);   // la prima non sale oltre
    r.ferma = ordine() === r.sezioneSu;
    // Una voce libera: tutto a mano, anche l'unità.
    aggiungiRigaLiberaPreventivo();
    const iLib = d.righe.length - 1;
    const um = [...document.querySelectorAll('#pagina-preventivo tbody tr')].some(tr => tr.querySelector('input[aria-label="unità"]'));
    modificaRigaPreventivo(iLib, 'descrizione', 'Pulizia del tombino');
    modificaRigaPreventivo(iLib, 'unita', 'cad');
    modificaRigaPreventivo(iLib, 'quantita', '2');
    modificaPrezzoRiga(iLib, '15', null);
    r.libera = um && importoRiga(d.righe[iLib]) === 30 && d.righe[iLib].unita === 'cad';
    // Un capitolo a corpo scritto in ufficio, coi suoi componenti: il prezzo segue la somma.
    aggiungiCapitoloPreventivo();
    const iCap = d.righe.length - 1;
    aggiungiComponente(iCap, 'libera');
    modificaTestoComponente(iCap, 0, 'voce', 'Ghiaia lavata');
    modificaTestoComponente(iCap, 0, 'unita', 'q');
    modificaComponente(iCap, 0, 'quantita', '3');
    modificaComponente(iCap, 0, 'prezzo', '12');
    r.capitolo = d.righe[iCap].prezzo === 36 && d.righe[iCap].proposto === true && d.righe[iCap].componenti[0].voce === 'Ghiaia lavata';
    // Nella siepe: via il telo, dentro una cosa scritta a mano, prima della manodopera.
    const iSiepe = d.righe.findIndex(x => x.chiave === 'p1');
    const jTelo = d.righe[iSiepe].componenti.findIndex(c => c.voceID === 'telo-pacciamante');
    // La ✕ chiede: con «no» non succede niente.
    const conferma = window.confirm;
    let domanda = '';
    window.confirm = m => { domanda = m; return false; };
    togliComponente(iSiepe, jTelo);
    r.chiedeComponente = domanda.includes('Telo pacciamante') && d.righe[iSiepe].componenti.some(c => c.voceID === 'telo-pacciamante');
    window.confirm = () => true;
    togliComponente(iSiepe, jTelo);
    aggiungiComponente(iSiepe, 'libera');
    const comp = d.righe[iSiepe].componenti;
    const jAgg = comp.findIndex(c => c.aggiunta);
    modificaTestoComponente(iSiepe, jAgg, 'voce', 'Pali tutori');
    r.siepe = comp.map(c => c.manodoperaSettore ? 'manodopera' : c.aggiunta ? 'aggiunta' : c.chiave).join() &&
      !comp.some(c => c.voceID === 'telo-pacciamante') && comp[comp.length - 1].manodoperaSettore &&
      jAgg === comp.length - 2 && JSON.stringify(d.righe[iSiepe].tolti) === '["telo-pacciamante"]';
    const manoVia = [...document.querySelectorAll('#pagina-preventivo tr.mano-settore button.via')].length;
    r.manodoperaResta = manoVia === 0;
    // Via la potatura del campo: si ricorda, e si riprende dal menù.
    window.confirm = m => { domanda = m; return false; };
    togliRigaPreventivo(d.righe.findIndex(x => x.chiave === 'v1'));
    r.chiedeRiga = domanda.includes('Potatura olivo') && domanda.includes('fra le tolte') && d.righe.some(x => x.chiave === 'v1');
    // Una riga appena aggiunta e vuota si toglie senza domande.
    let domande = 0;
    window.confirm = () => { domande++; return true; };
    aggiungiRigaLiberaPreventivo();
    togliRigaPreventivo(d.righe.length - 1);
    r.vuotaSenzaDomanda = domande === 0;
    togliRigaPreventivo(d.righe.findIndex(x => x.chiave === 'v1'));
    window.confirm = conferma;
    r.tolta = JSON.stringify(d.tolte) === '["v1"]' &&
      !!document.querySelector('#pagina-preventivo optgroup[label="Dal rilievo, tolte"] option[value="rilievo:v1"]');
    r.prima = ordine();
    // Il campo rimanda il rilievo con una lavorazione in più.
    const rev = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-mod', revisione: 2, origine: 'ufficio',
      creato: '2026-11-12T08:00:00Z', cliente: { nome: 'Prova Modifiche' },
      lavorazioni: lav.concat([{ id: 'n1', genere: 'manodopera', nome: 'Taglio prato', ore: 2 }]) });
    const d2 = costruisciPreventivo(rev, d);
    const ordine2 = d2.righe.map(x => x.chiave || (x.tipo === 'sezione' ? 'sezione' : x.libera ? 'libera'
      : Array.isArray(x.componenti) ? 'capitolo' : x.voceID || '?')).join(',');
    r.dopo = ordine2;
    const siepe2 = d2.righe.find(x => x.chiave === 'p1');
    r.siepeDopo = !siepe2.componenti.some(c => c.voceID === 'telo-pacciamante') &&
      siepe2.componenti.some(c => c.aggiunta && c.voce === 'Pali tutori') &&
      siepe2.componenti[siepe2.componenti.length - 1].manodoperaSettore;
    r.capitoloDopo = ((d2.righe.find(x => Array.isArray(x.componenti) && !x.chiave) || { componenti: [] }).componenti[0] || {}).voce === 'Ghiaia lavata';
    // Rimessa dal menù, la potatura torna.
    aggiungiDalListinoPreventivo('rilievo:v1');
    r.rimessa = d.righe.some(x => x.chiave === 'v1') && d.tolte.length === 0;
    PREVENTIVO = prima;
    disegnaPreventivo();
    return r;
  });
  ok('le righe del preventivo hanno la maniglia al posto delle frecce, e la prima non sale oltre',
    modifiche.frecce && modifiche.sezioneSu.startsWith('sezione,') && modifiche.ferma, JSON.stringify(modifiche));
  ok('una voce libera si scrive tutta a mano, anche l\'unità', modifiche.libera, JSON.stringify(modifiche));
  ok('un capitolo a corpo scritto in ufficio si riempie coi suoi componenti, e il prezzo segue la somma',
    modifiche.capitolo, JSON.stringify(modifiche));
  ok('dentro una voce si toglie un componente e se ne aggiunge un altro, prima della manodopera che resta',
    modifiche.siepe && modifiche.manodoperaResta, JSON.stringify(modifiche));
  ok('una riga del campo tolta si ricorda, e si riprende dal menù', modifiche.tolta && modifiche.rimessa, JSON.stringify(modifiche));
  ok('togliere una riga o un componente chiede conferma; una riga vuota appena aggiunta no',
    modifiche.chiedeComponente && modifiche.chiedeRiga && modifiche.vuotaSenzaDomanda, JSON.stringify(modifiche));

  // ── TRASCINARE UNA VOCE, E COPIARLA COME ALTERNATIVA ──
  // Le voci si spostano trascinando la maniglia — col mouse vero, qui — o con le
  // frecce della tastiera sulla maniglia; il ⧉ copia una voce come soluzione
  // alternativa, sotto l'originale.
  const tieni = await pagU.evaluate(() => {
    window.__primaTrascina = PREVENTIVO;
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-trascina', revisione: 1, origine: 'ufficio',
      creato: '2026-11-12T08:00:00Z', cliente: { nome: 'Prova Trascina' }, lavorazioni: [
        { id: 'a', genere: 'manodopera', nome: 'Alfa', ore: 1 },
        { id: 'b', genere: 'manodopera', nome: 'Beta', ore: 1 },
        { id: 'c', genere: 'manodopera', nome: 'Gamma', ore: 1 }] });
    PREVENTIVO = { doc: costruisciPreventivo(rilievo, null), file: '', anno: '' };
    vaiA('preventivo');
    return PREVENTIVO.doc.righe.map(r => r.chiave || r.voceID).join(',');
  });
  // Alfa sotto Gamma: si prende la maniglia della prima e la si lascia sulla metà
  // bassa della terza.
  const terza = pagU.locator('#pagina-preventivo tbody.voce[data-voce="2"]');
  // Al centro della finestra: in fondo la copre la barra del preventivo, che resta lì.
  await terza.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const scatola = await terza.boundingBox();
  await pagU.locator('#pagina-preventivo button.maniglia[data-riga="0"]').dragTo(terza,
    { targetPosition: { x: 40, y: scatola.height - 12 } });
  await pagU.waitForTimeout(100);
  const trascina = await pagU.evaluate(() => {
    const d = PREVENTIVO.doc;
    const ordine = () => d.righe.map(r => r.chiave || r.voceID).join(',');
    const r = { trascinato: ordine() };
    r.segniTolti = !document.querySelector('#pagina-preventivo .prima-qui, #pagina-preventivo .dopo-qui, #pagina-preventivo .trascinata');
    // Dalla tastiera: la freccia su sulla maniglia, e la maniglia resta sotto le dita.
    const ultima = d.righe.length - 1;
    document.querySelector('#pagina-preventivo button.maniglia[data-riga="' + ultima + '"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    r.tastiera = ordine();
    r.fuoco = document.activeElement && document.activeElement.dataset.riga === String(ultima - 1);
    // Il bordo delle voci è più scuro di quello dei campi: si vede dove finisce una voce.
    const bordo = getComputedStyle(document.querySelector('#pagina-preventivo tbody.voce > tr.testa-voce > td')).borderTopColor;
    const chiaro = getComputedStyle(document.documentElement).getPropertyValue('--border').trim();
    r.bordo = bordo;
    r.bordoScuro = (() => {
      const n = c => (c.match(/\d+/g) || []).slice(0, 3).map(Number).reduce((a, b) => a + b, 0);
      const t = document.createElement('div'); t.style.color = chiaro; document.body.appendChild(t);
      const c = getComputedStyle(t).color; t.remove();
      return n(bordo) < n(c) - 60;
    })();
    // Il ⧉ su Beta: due soluzioni, Beta nella prima, la copia nella seconda e subito sotto.
    const iBeta = d.righe.findIndex(x => x.chiave === 'b');
    r.titoloSenzaCopia = !document.querySelector('#pagina-preventivo tbody.voce.sezione button.copia-alternativa');
    document.querySelector('#pagina-preventivo tbody.voce[data-voce="' + iBeta + '"] button.copia-alternativa').click();
    const [s1, s2] = d.soluzioni || [];
    const copia = d.righe[iBeta + 1];
    r.copia = d.soluzioni.length === 2 && d.righe[iBeta].soluzione === s1.id && copia.soluzione === s2.id &&
      copia.chiave === '' && copia.descrizione === d.righe[iBeta].descrizione;
    r.riquadro = document.getElementById('pagina-preventivo').textContent.includes('Soluzioni alternative');
    // Un'altra copia, della copia: una terza soluzione, e la seconda resta della copia.
    alternativaDaVoce(iBeta + 1);
    r.terza = d.soluzioni.length === 3 && d.righe[iBeta + 1].soluzione === s2.id && d.righe[iBeta + 2].soluzione === d.soluzioni[2].id;
    PREVENTIVO = window.__primaTrascina;
    disegnaPreventivo();
    return r;
  });
  ok('una voce si trascina dalla maniglia e cade dove la si lascia',
    tieni === 'a,b,c,trasferimento' && trascina.trascinato === 'b,c,a,trasferimento' && trascina.segniTolti,
    tieni + ' → ' + trascina.trascinato);
  ok('e dalla tastiera si sposta con le frecce sulla maniglia, che resta sotto le dita',
    trascina.tastiera === 'b,c,trasferimento,a' && trascina.fuoco, trascina.tastiera);
  ok('il bordo di ogni voce è più scuro di quello dei campi', trascina.bordoScuro, trascina.bordo);
  ok('il ⧉ copia una voce come soluzione alternativa, subito sotto, e l\'originale va nella prima',
    trascina.copia && trascina.riquadro && trascina.titoloSenzaCopia, JSON.stringify(trascina));
  ok('e copiando ancora nasce una terza soluzione', trascina.terza, JSON.stringify(trascina));

  // Le frasi per le descrizioni: a destra, per categoria o senza, e con un clic
  // nella voce scelta, al punto del cursore. Stanno in un file dell'ufficio.
  const frasi = await pagU.evaluate(async () => {
    const prima = PREVENTIVO, conferma = window.confirm;
    const r = {};
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-frasi', revisione: 1, origine: 'ufficio',
      creato: '2026-11-12T08:00:00Z', cliente: { nome: 'Prova Frasi' }, lavorazioni: [
        { id: 's1', genere: 'insieme', nome: 'Siepe', unita: 'm', misura: 10, ore: 4, stile: 'lauro',
          insieme: { id: 'siepe', nome: 'Siepe', componenti: [
            { tipoID: 'piantumazione', nome: 'Piantumazione', voceID: 'piante', voce: 'Piante', unita: 'n' }] } }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    r.pannello = !!document.getElementById('pannello-frasi') &&
      document.getElementById('pannello-frasi').textContent.includes('Nessuna frase ancora');
    // Una frase nuova, con la sua categoria.
    FRASE_IN_MODIFICA = 'nuova'; ridisegnaFrasi();
    document.getElementById('frase-categoria').value = 'Prato';
    document.getElementById('frase-testo').value = 'Formazione di tappeto erboso con lavorazione del terreno e apporto di terriccio';
    await salvaFrase('');
    const prato = FRASI[0];
    r.salvataSuFile = JSON.parse(await leggiTesto(CARTELLA, FILE_FRASI)).frasi.length === 1;
    // La voce scelta è l'ultima descrizione cliccata.
    const campo = document.querySelector('#pagina-preventivo textarea[data-riga="0"]');
    r.textarea = !!campo;
    campo.focus();
    r.scelta = FRASE_DOVE === 0 && document.getElementById('dove-frasi').textContent.includes('Vanno in') &&
      !!campo.closest('tr.riga-scelta-frasi');
    // Al punto del cursore, con gli spazi giusti.
    d.righe[0].descrizione = 'Siepe: e basta'; campo.value = d.righe[0].descrizione;
    campo.focus(); campo.setSelectionRange(6, 6);
    usaFrase(prato.id);
    r.alCursore = d.righe[0].descrizione === 'Siepe: ' + prato.testo + ' e basta';
    // In una descrizione vuota è la descrizione.
    d.righe[1].descrizione = '';
    disegnaPreventivo();
    document.querySelector('#pagina-preventivo textarea[data-riga="1"]').focus();
    usaFrase(prato.id);
    r.vuota = d.righe[1].descrizione === prato.testo;
    // Una descrizione scritta bene diventa una frase, col settore come categoria.
    d.righe[0].descrizione = 'Fornitura e messa a dimora di siepe di lauro';
    disegnaPreventivo();
    document.querySelector('#pagina-preventivo textarea[data-riga="0"]').focus();
    fraseDallaDescrizione();
    r.bozza = document.getElementById('frase-categoria').value === 'Siepe' &&
      document.getElementById('frase-testo').value === 'Fornitura e messa a dimora di siepe di lauro';
    await salvaFrase('');
    // Raccolte per categoria; quella del settore della voce scelta viene prima, aperta:
    // basta cliccare nella sua descrizione.
    document.querySelector('#pagina-preventivo textarea[data-riga="1"]').focus();
    document.querySelector('#pagina-preventivo textarea[data-riga="0"]').focus();
    const gruppi = [...document.querySelectorAll('#pannello-frasi details')].map(x => x.querySelector('summary').textContent.split(' ·')[0] + (x.open ? '+' : '-'));
    r.gruppi = gruppi.join(',');
    // La ricerca non bada ad accenti e maiuscole.
    FRASI_CERCA = 'TAPPETO'; ridisegnaFrasi();
    r.cerca = document.querySelectorAll('#pannello-frasi .testo-frase').length === 1;
    FRASI_CERCA = ''; ridisegnaFrasi();
    // Rileggendo la cartella ci sono ancora.
    await ricarica();
    r.riletto = FRASI.length === 2;
    // Togliere chiede.
    window.confirm = () => false;
    await togliFrase(FRASI[0].id);
    r.togliChiede = FRASI.length === 2;
    window.confirm = () => true;
    await togliFrase(FRASI[0].id);
    r.tolta = FRASI.length === 1 && JSON.parse(await leggiTesto(CARTELLA, FILE_FRASI)).frasi.length === 1;
    // Sul foglio una frase va a capo dove l'ha messa chi l'ha scritta.
    r.foglio = costruisciFoglioPreventivo({ ...d, righe: [{ ...d.righe[1], descrizione: 'riga uno\nriga due' }] }).includes('class="desc"');
    // Un file delle frasi che c'è e non si legge non si riscrive.
    await scriviTesto(CARTELLA, FILE_FRASI, '{"tipo":"frasi-prev');
    await ricarica();
    r.nonLetto = NON_LETTI.has(FILE_FRASI) && FRASI.length === 0 && !(await salvaFrasi()) &&
      (await leggiTesto(CARTELLA, FILE_FRASI)) === '{"tipo":"frasi-prev';
    await CARTELLA.removeEntry(FILE_FRASI);
    window.confirm = conferma;
    await ricarica();
    PREVENTIVO = prima;
    disegnaPreventivo();
    return r;
  });
  ok('a destra del preventivo c\'è il pannello delle frasi, e una frase nuova si salva sul file',
    frasi.pannello && frasi.salvataSuFile && frasi.textarea, JSON.stringify(frasi));
  ok('la voce scelta è l\'ultima descrizione cliccata, e il pannello dice quale', frasi.scelta, JSON.stringify(frasi));
  ok('un clic mette la frase al punto del cursore con gli spazi giusti, e in una descrizione vuota è la descrizione',
    frasi.alCursore && frasi.vuota, JSON.stringify(frasi));
  ok('una descrizione scritta diventa una frase, col settore come categoria', frasi.bozza, JSON.stringify(frasi));
  ok('le frasi stanno per categoria, e quella del settore della voce scelta viene prima, aperta',
    frasi.gruppi === 'Siepe+,Prato-', frasi.gruppi);
  ok('la ricerca non bada a maiuscole, e rileggendo la cartella le frasi ci sono',
    frasi.cerca && frasi.riletto, JSON.stringify(frasi));
  ok('togliere una frase chiede, e il file segue', frasi.togliChiede && frasi.tolta, JSON.stringify(frasi));
  ok('sul foglio una descrizione va a capo dove l\'ha messa chi l\'ha scritta', frasi.foglio);
  ok('un file delle frasi che non si legge non si riscrive', frasi.nonLetto, JSON.stringify(frasi));
  ok('il rilievo corretto tiene l\'ordine deciso: la nuova lavorazione dopo l\'ultima del campo, la tolta non torna',
    modifiche.dopo === 'sezione,p1,n1,trasferimento,libera,capitolo' && modifiche.prima === 'sezione,p1,trasferimento,libera,capitolo',
    modifiche.prima + ' → ' + modifiche.dopo);
  ok('e nella voce restano tolto il componente tolto e aggiunto quello aggiunto, anche nei capitoli dell\'ufficio',
    modifiche.siepeDopo && modifiche.capitoloDopo, JSON.stringify(modifiche));

  // ── IL PREVENTIVO SI SALVA DA SOLO ──
  // C'era «Salva» in fondo alla pagina, e uscendo senza premerlo le modifiche
  // sparivano in silenzio. Qui si guarda il file, non la memoria: è lì che il
  // lavoro deve arrivare.
  const daSolo = await pagU.evaluate(async () => {
    const prima = PREVENTIVO, scriviVero = window.scriviTesto, conferma = window.confirm;
    const r = {};
    const aspetta = ms => new Promise(ok => setTimeout(ok, ms));
    const cartRilievi = await sottocartella(CARTELLA, CARTELLA_RILIEVI, true);
    const rilievo = rev => JSON.stringify({ tipo: 'rilievo', versione: 1, id: 'ril-dasolo', revisione: rev, origine: 'ufficio',
      creato: '2026-11-15T08:00:00Z', cliente: { nome: 'Prova Dasolo' },
      lavorazioni: [{ id: 'l1', genere: 'manodopera', nome: 'Potatura', ore: rev === 1 ? 4 : 6 }] });
    await scriviTesto(cartRilievi, 'ril-dasolo.json', rilievo(1));
    await ricarica();
    const suFile = async () => {
      const radice = await sottocartella(CARTELLA, CARTELLA_PREVENTIVI, false);
      const anno = radice && await sottocartella(radice, '2026', false);
      if (!anno) return null;
      const nome = (await elencaFile(anno)).find(n => n.includes('ril-dasolo'));
      return nome ? JSON.parse(await leggiTesto(anno, nome)) : null;
    };
    const scrivi = (selettore, testo) => {
      const el = document.querySelector('#pagina-preventivo ' + selettore);
      el.value = testo;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const stato = () => (document.getElementById('stato-preventivo') || {}).textContent || '';

    // Aprire non è modificare: niente file, e il rilievo resta da preventivare.
    apriPreventivo('ril-dasolo');
    await aspetta(1000);
    r.apertoSenzaFile = !(await suFile()) && rilieviDaPreventivare().some(x => x.doc.id === 'ril-dasolo') &&
      stato().includes('Non ancora salvato') && !!document.getElementById('salva-ora');
    // La barra: fissa in fondo, coi bottoni in gruppi, e senza più «Salva» fra i bottoni.
    const barra = document.getElementById('barra-preventivo');
    r.barra = getComputedStyle(barra).position === 'sticky' &&
      [...barra.querySelectorAll('.etichetta-gruppo')].map(x => x.textContent).join() === 'Documento,Il cliente' &&
      ![...document.querySelectorAll('#pagina-preventivo button')].some(b => b.textContent.trim() === 'Salva') &&
      document.querySelector('#pagina-preventivo button.torna-indietro').textContent.includes('Tutti i preventivi');
    r.barraTotale = document.getElementById('barra-totale').textContent;

    // Una modifica si scrive nel file un momento dopo, senza toccare niente.
    scrivi('textarea[data-riga="0"]', 'Potatura di contenimento di tre aceri');
    r.subitoDice = stato().includes('da salvare');
    const campo = document.querySelector('#pagina-preventivo textarea[data-riga="0"]');
    campo.focus();
    await aspetta(1100);
    const f1 = await suFile();
    r.scritto = !!f1 && f1.righe[0].descrizione === 'Potatura di contenimento di tre aceri';
    r.campoResta = document.activeElement === campo && document.contains(campo);
    r.dice = /^Salvato alle \d\d:\d\d$/.test(stato()) && !document.getElementById('salva-ora');
    r.inElenco = PREVENTIVI.some(x => x.doc.id === 'ril-dasolo' && x.doc.righe[0].descrizione.includes('tre aceri')) &&
      !rilieviDaPreventivare().some(x => x.doc.id === 'ril-dasolo');
    r.eliminaCompare = !!document.querySelector('#barra-preventivo button.pericolo');

    // Il totale della barra segue il numero sotto le dita.
    const prezzo = document.querySelector('#pagina-preventivo input.prezzo');
    prezzo.value = '500'; prezzo.dispatchEvent(new Event('input', { bubbles: true }));
    r.barraSegue = document.getElementById('barra-totale').textContent !== r.barraTotale &&
      document.getElementById('barra-totale').textContent.includes('500');

    // Uscendo subito, quello che aspettava si scrive lo stesso: è il guasto di prima.
    scrivi('textarea[data-riga="0"]', 'Potatura — uscito senza aspettare');
    document.getElementById('v-lavagna').click();
    await aspetta(300);
    r.uscendo = (await suFile()).righe[0].descrizione === 'Potatura — uscito senza aspettare';
    apriPreventivo('ril-dasolo');
    r.riaperto = PREVENTIVO.doc.righe[0].descrizione === 'Potatura — uscito senza aspettare' &&
      Number(PREVENTIVO.doc.righe[0].prezzo) === 500;

    // Un salvataggio fallito si legge nella barra, in rosso, e non si perde niente:
    // tornando all'elenco e riaprendo c'è ancora quello scritto, e «Riprova» lo salva.
    window.scriviTesto = async () => { throw new Error('disco pieno'); };
    scrivi('textarea[data-riga="0"]', 'Potatura — col disco pieno');
    await aspetta(1100);
    r.fallito = stato().includes('Non salvato: disco pieno') &&
      !!document.querySelector('#barra-preventivo .stato-salvataggio.brutto') &&
      document.getElementById('salva-ora').textContent === 'Riprova';
    vaiA('preventivi');
    await aspetta(200);
    apriPreventivo('ril-dasolo');
    r.nonPerso = PREVENTIVO.doc.righe[0].descrizione === 'Potatura — col disco pieno' &&
      (await suFile()).righe[0].descrizione === 'Potatura — uscito senza aspettare';
    window.scriviTesto = scriviVero;
    document.getElementById('salva-ora').click();
    await aspetta(300);
    r.riprovato = (await suFile()).righe[0].descrizione === 'Potatura — col disco pieno' && stato().startsWith('Salvato alle');

    // Il rilievo corretto: il preventivo si rifà, ma non si salva da solo all'apertura.
    await scriviTesto(cartRilievi, 'ril-dasolo.json', rilievo(2));
    await ricarica();
    apriPreventivo('ril-dasolo');
    await aspetta(1000);
    r.rifatto = stato().includes('Rifatto dal rilievo corretto') && (await suFile()).rilievo === 1 &&
      rilieviDaPreventivare().some(x => x.doc.id === 'ril-dasolo');
    document.getElementById('salva-ora').click();
    await aspetta(300);
    r.rifattoSalvato = (await suFile()).rilievo === 2 && !rilieviDaPreventivare().some(x => x.doc.id === 'ril-dasolo');

    // Eliminato con una modifica ancora in attesa, il file non ricompare.
    scrivi('textarea[data-riga="0"]', 'Potatura — da buttare');
    window.confirm = () => true;
    await eliminaPreventivo();
    await aspetta(1100);
    r.eliminato = !(await suFile()) && !PREVENTIVI.some(x => x.doc.id === 'ril-dasolo');
    window.confirm = conferma;
    window.scriviTesto = scriviVero;
    PREVENTIVO = prima;
    vaiA('preventivi');
    return r;
  });
  ok('aprire un rilievo non è modificarlo: niente file, resta da preventivare, e la barra offre «Salva ora»',
    daSolo.apertoSenzaFile, JSON.stringify(daSolo));
  ok('la barra del preventivo resta in fondo alla finestra, coi bottoni in gruppi, e l\'elenco si raggiunge dall\'alto',
    daSolo.barra, JSON.stringify(daSolo));
  ok('una modifica si scrive nel file da sola, e lo dice prima e dopo', daSolo.subitoDice && daSolo.scritto && daSolo.dice, JSON.stringify(daSolo));
  ok('salvando da solo il campo non sparisce da sotto le dita', daSolo.campoResta, JSON.stringify(daSolo));
  ok('salvato, il rilievo non è più da preventivare, l\'elenco lo sa e compare «Elimina»',
    daSolo.inElenco && daSolo.eliminaCompare, JSON.stringify(daSolo));
  ok('il totale della barra segue il numero sotto le dita', daSolo.barraSegue, JSON.stringify(daSolo));
  ok('uscendo dalla schermata senza aspettare, la modifica è nel file e riaprendo si ritrova',
    daSolo.uscendo && daSolo.riaperto, JSON.stringify(daSolo));
  ok('un salvataggio fallito si legge nella barra in rosso, con «Riprova»', daSolo.fallito, JSON.stringify(daSolo));
  ok('e non si perde: riaprendo c\'è ancora quello scritto, e riprovando arriva nel file',
    daSolo.nonPerso && daSolo.riprovato, JSON.stringify(daSolo));
  ok('rifatto da un rilievo corretto non si salva da solo all\'apertura: lo dice, e si salva con un clic',
    daSolo.rifatto && daSolo.rifattoSalvato, JSON.stringify(daSolo));
  ok('eliminato con una modifica in attesa, il file non ricompare', daSolo.eliminato, JSON.stringify(daSolo));

  // ── LA PULIZIA DEL PREVENTIVO ──
  // Un solo menù per aggiungere, le note del sopralluogo in cima, le frasi accanto
  // a qualsiasi larghezza, le ore di cantiere che dicono cosa sono, e niente più
  // «Dai metri alle piante»: il sesto si scrive nella riga della pianta.
  const pulizia = await pagU.evaluate(async () => {
    const prima = PREVENTIVO;
    let scelta = null;
    try { scelta = localStorage.getItem(CHIAVE_FRASI_A_VISTA); localStorage.removeItem(CHIAVE_FRASI_A_VISTA); } catch (e) {}
    const r = {};
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-pulizia', revisione: 1, origine: 'ufficio',
      creato: '2026-11-16T08:00:00Z', cliente: { nome: 'Prova Pulizia' }, note: 'Il camion resta in strada',
      lavorazioni: [{ id: 's1', genere: 'insieme', nome: 'Siepe', unita: 'm', misura: 10, ore: 4, stile: 'lauro',
        insieme: { id: 'siepe', nome: 'Siepe', componenti: [
          { tipoID: 'piantumazione', nome: 'Piantumazione', voceID: 'piante', voce: 'Piante', unita: 'n' }] } }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    const pagina = document.getElementById('pagina-preventivo');
    // Un menù solo, e nessun bottone «+ …» accanto.
    const menu = document.getElementById('aggiungi-al-preventivo');
    r.menu = !!menu && [...menu.querySelectorAll('optgroup[label="Da scrivere"] option')].map(o => o.value).join() ===
      'libera,capitolo,sezione,irrigazione' &&
      ![...pagina.querySelectorAll('.aggiungi-voci button, .aggiungi-voci label')].length;
    const scegli = v => { menu2().value = v; menu2().dispatchEvent(new Event('change', { bubbles: true })); };
    const menu2 = () => document.getElementById('aggiungi-al-preventivo');
    const righePrima = d.righe.length;
    scegli('libera');
    scegli('capitolo');
    scegli('sezione');
    const nuove = d.righe.slice(righePrima);
    r.aggiunge = nuove.length === 3 && nuove[0].libera === true && Array.isArray(nuove[1].componenti) && nuove[2].tipo === 'sezione';
    r.capitoloAperto = PREVENTIVO.aperta === nuove[1];
    // L'impianto apre la scelta del file del progetto.
    let aperto = 0;
    document.getElementById('file-irrigazione').click = () => { aperto++; };
    scegli('irrigazione');
    r.irrigazione = aperto === 1 && d.righe.length === righePrima + 3;
    // Le note del sopralluogo stanno in cima, prima delle voci.
    const nota = pagina.querySelector('.dal-sopralluogo');
    const tabella = pagina.querySelector('table.tabella-voci');
    r.notaInCima = !!nota && nota.textContent.includes('Il camion resta in strada') &&
      !!(nota.compareDocumentPosition(tabella) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      pagina.querySelectorAll('.nota-rilievo').length === 1;
    // «Dai metri alle piante» non c'è più.
    r.senzaMetri = !document.getElementById('sesto-metri') && !pagina.textContent.includes('Dai metri alle piante');
    // Le ore di cantiere e la loro somma dicono cosa sono.
    const mano = pagina.querySelector('tr.mano-settore');
    r.didascalie = [...mano.querySelectorAll('.didascalia')].map(x => x.textContent).join() === 'di cantiere,in tutto' &&
      mano.querySelector('td.qta span').textContent === '4';
    // Le frasi: a 1280 px chiuse, con un bottone per aprirle; aperte stanno accanto, non sotto.
    const blocco = pagina.querySelector('.preventivo-con-frasi');
    const pannello = document.getElementById('pannello-frasi');
    const bottone = pagina.querySelector('button.apri-frasi');
    r.larghezza = window.innerWidth;
    r.chiuse = blocco.classList.contains('senza-frasi') && getComputedStyle(pannello).display === 'none' &&
      getComputedStyle(bottone).display !== 'none';
    bottone.click();
    const colonna = pagina.querySelector('.preventivo-colonna').getBoundingClientRect();
    const p = pannello.getBoundingClientRect();
    r.accanto = !blocco.classList.contains('senza-frasi') && p.width > 200 && p.left >= colonna.right - 1 &&
      p.top < colonna.top + 200 && getComputedStyle(bottone).display === 'none';
    // E la tabella sta ancora tutta nella sua colonna: niente da scorrere di lato.
    const righe = pagina.querySelector('.preventivo-righe');
    r.tabellaIntera = righe.scrollWidth <= righe.clientWidth + 1;
    r.strette = righe.scrollWidth + '/' + righe.clientWidth;
    // La scelta resta, anche ridisegnando.
    disegnaPreventivo();
    r.resta = !document.querySelector('#pagina-preventivo .preventivo-con-frasi').classList.contains('senza-frasi') &&
      localStorage.getItem(CHIAVE_FRASI_A_VISTA) === 'si';
    document.querySelector('#pannello-frasi .testa-frasi button').click();
    r.richiuse = document.querySelector('#pagina-preventivo .preventivo-con-frasi').classList.contains('senza-frasi') &&
      localStorage.getItem(CHIAVE_FRASI_A_VISTA) === 'no';
    // Niente di questa prova deve finire nella cartella.
    clearTimeout(TIMER_PREVENTIVO);
    PREVENTIVO.daSalvare = false;
    try { if (scelta == null) localStorage.removeItem(CHIAVE_FRASI_A_VISTA); else localStorage.setItem(CHIAVE_FRASI_A_VISTA, scelta); } catch (e) {}
    PREVENTIVO = prima;
    vaiA('preventivi');
    return r;
  });
  ok('per aggiungere al preventivo c\'è un menù solo, con in cima quello che si scrive a mano', pulizia.menu, JSON.stringify(pulizia));
  ok('dal menù nascono voce libera, capitolo (aperto) e titolo di sezione', pulizia.aggiunge && pulizia.capitoloAperto, JSON.stringify(pulizia));
  ok('e l\'impianto di irrigazione apre la scelta del file del progetto', pulizia.irrigazione, JSON.stringify(pulizia));
  ok('le note del sopralluogo stanno in cima, prima delle voci, una volta sola', pulizia.notaInCima, JSON.stringify(pulizia));
  ok('«Dai metri alle piante» non c\'è più', pulizia.senzaMetri, JSON.stringify(pulizia));
  ok('le ore di cantiere e il loro totale dicono cosa sono', pulizia.didascalie, JSON.stringify(pulizia));
  ok('su uno schermo stretto le frasi stanno chiuse, con un bottone per aprirle', pulizia.chiuse, JSON.stringify(pulizia));
  ok('aperte stanno accanto al preventivo e non sotto', pulizia.accanto, JSON.stringify(pulizia));
  ok('e con le frasi aperte la tabella sta ancora tutta nella sua colonna, senza scorrere di lato',
    pulizia.tabellaIntera, pulizia.strette + ' a ' + pulizia.larghezza + ' px');
  ok('la scelta resta ridisegnando, e la ✕ le richiude', pulizia.resta && pulizia.richiuse, JSON.stringify(pulizia));

  // ── GLI STRUMENTI SOTTO LE FRASI ──
  // Una calcolatrice e le piante dal sesto, in fila e su un'area, accanto al
  // preventivo. Non sono dati: restano ridisegnando e non finiscono nel file.
  const strumenti = await pagU.evaluate(async () => {
    const prima = PREVENTIVO;
    let scelta = null;
    try { scelta = localStorage.getItem(CHIAVE_FRASI_A_VISTA); localStorage.setItem(CHIAVE_FRASI_A_VISTA, 'si'); } catch (e) {}
    const r = {};
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-strumenti', revisione: 1, origine: 'ufficio',
      creato: '2026-11-19T08:00:00Z', cliente: { nome: 'Prova Strumenti' },
      lavorazioni: [{ id: 'm1', genere: 'manodopera', nome: 'Pulizia', ore: 2 }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    const pannello = () => document.getElementById('pannello-strumenti');
    const frasi = document.getElementById('pannello-frasi').getBoundingClientRect();
    const st = pannello().getBoundingClientRect();
    r.sotto = !!pannello().closest('.colonna-laterale') && st.top >= frasi.bottom - 1 && st.width > 200;
    const scrivi = (k, v) => { const el = pannello().querySelector('[data-strumento="' + k + '"]'); el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true })); };
    const testo = id => document.getElementById(id).textContent;
    scrivi('conto', '24 x 0,4 + 3');
    r.conto = testo('strumento-conto');
    scrivi('metri', '24'); scrivi('sestoFila', '0,4');
    r.fila = testo('strumento-fila');
    scrivi('area', '18'); scrivi('sestoArea', '0,3');
    r.area = testo('strumento-area');
    // Ridisegnando il preventivo i conti restano, e il preventivo non ne sa niente.
    const impronta = improntaPreventivo(d);
    disegnaPreventivo();
    r.restano = pannello().querySelector('[data-strumento="conto"]').value === '24 x 0,4 + 3' &&
      testo('strumento-fila').startsWith('61') && improntaPreventivo(d) === impronta;
    scrivi('conto', '2 +');
    r.aMeta = testo('strumento-conto');
    r.regole = valutaConto('(2+3) x 2') === 10 && valutaConto('120 : 4') === 30 && valutaConto('10%') === 0.1 &&
      valutaConto('-3 + 5') === 2 && valutaConto('alert(1)') === null && valutaConto('') === null;
    // Chiudendo la colonna se ne vanno anche gli strumenti.
    mostraFrasi(false);
    r.chiusi = getComputedStyle(document.querySelector('#pagina-preventivo .colonna-laterale')).display === 'none';
    STRUMENTI = { conto: '', metri: '', sestoFila: '', area: '', sestoArea: '' };
    clearTimeout(TIMER_PREVENTIVO);
    PREVENTIVO.daSalvare = false;
    try { if (scelta == null) localStorage.removeItem(CHIAVE_FRASI_A_VISTA); else localStorage.setItem(CHIAVE_FRASI_A_VISTA, scelta); } catch (e) {}
    PREVENTIVO = prima;
    vaiA('preventivi');
    return r;
  });
  ok('sotto le frasi ci sono gli strumenti, nella stessa colonna', strumenti.sotto, JSON.stringify(strumenti));
  ok('la calcolatrice fa il conto scritto come si dice, con la virgola e la x', strumenti.conto === '= 12,6', strumenti.conto);
  ok('le piante in fila: 24 m a sesto 0,4 sono 61', strumenti.fila.startsWith('61 piante'), strumenti.fila);
  ok('le piante su un\'area: 18 m² a sesto 0,3 sono 200 in quadro e 231 a quinconce',
    strumenti.area.startsWith('200 in quadro') && strumenti.area.includes('231 a quinconce'), strumenti.area);
  ok('i conti restano ridisegnando il preventivo, e non entrano nel suo file', strumenti.restano, JSON.stringify(strumenti));
  ok('un conto a metà lo dice, e la calcolatrice fa solo conti', strumenti.aMeta === 'conto da finire' && strumenti.regole,
    JSON.stringify(strumenti));
  ok('chiudendo la colonna se ne vanno anche gli strumenti', strumenti.chiusi, JSON.stringify(strumenti));

  // ── LA MISURA DEL CAMPO SI CORREGGE IN UFFICIO ──
  // Una siepe presa a 26 m che rimisurata è 28: la misura si scrive sulla voce, e i
  // materiali «come la misura» e le piante dal sesto la seguono. Resta quando arriva
  // il rilievo corretto; il campo continua a dire quello che ha detto.
  const misuraUfficio = await pagU.evaluate(async () => {
    const prima = PREVENTIVO;
    const r = {};
    const voce = LISTINO.voci.find(v => v.voceID && v.voceID !== VOCE_MANODOPERA && v.voceID !== 'piante' && !v.aCorpo);
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-misura', revisione: 1, origine: 'ufficio',
      creato: '2026-11-19T08:00:00Z', cliente: { nome: 'Prova Misura' },
      lavorazioni: [
        { id: 's1', genere: 'insieme', nome: 'Siepe', unita: 'm', misura: 26, ore: 6, stile: 'lauro',
          insieme: { id: 'siepe', nome: 'Siepe', componenti: [
            { tipoID: 'piantumazione', nome: 'Piantumazione', voceID: 'piante', voce: 'Piante', unita: 'n' },
            { tipoID: 'telo', nome: 'Telo', voceID: voce.voceID, voce: voce.voce, unita: 'm' }] } },
        { id: 'v1', genere: 'voce', nome: 'Smaltimento verde', voceID: voce.voceID, unita: 'kg', misura: 300 }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    const i = d.righe.findIndex(x => x.chiave === 's1');
    const comp = () => d.righe[i].componenti;
    const jp = comp().findIndex(c => c.voceID === 'piante');
    modificaSestoComponente(i, jp, '0,5');
    r.primaPiante = comp()[jp].quantita;
    r.descrizionePrima = d.righe[i].descrizione;
    // Il campo misura c'è, accanto a «dal campo», con 26.
    const campo = () => document.querySelector('#pagina-preventivo tbody.voce[data-voce="' + i + '"] input.misura-riga');
    r.casella = !!campo() && campo().value === '26';
    campo().value = '28';
    campo().dispatchEvent(new Event('input', { bubbles: true }));
    campo().dispatchEvent(new Event('change', { bubbles: true }));
    const riga = d.righe[i];
    const telo = riga.componenti.find(c => c.voceID === voce.voceID);
    const piante = riga.componenti.find(c => c.voceID === 'piante');
    r.segue = riga.misuraUfficio === 28 && telo.quantita === 28 && piante.quantita === 57 &&
      riga.lavorazione.misura === 26 && riga.descrizione === 'Siepe — 28 ml';
    r.visti = { telo: telo.quantita, piante: piante.quantita, descrizione: riga.descrizione };
    const testa = document.querySelector('#pagina-preventivo tbody.voce[data-voce="' + i + '"]').textContent;
    r.dice = testa.includes('dal campo: Siepe · 26 m') && testa.includes('corretta in ufficio');
    // La scheda di cantiere dice 28.
    r.scheda = costruisciSchedaCantiere(d).includes('>28<');
    // Il verde a misura: scritto in ufficio, resta.
    const iv = d.righe.findIndex(x => x.chiave === 'v1');
    modificaRigaPreventivo(iv, 'quantita', '420');
    // Arriva il rilievo corretto, col campo che dice ancora 26 e 300.
    const rifatto = costruisciPreventivo({ ...rilievo, revisione: 2 }, d);
    const rs = rifatto.righe.find(x => x.chiave === 's1');
    const rv = rifatto.righe.find(x => x.chiave === 'v1');
    r.resta = rs.misuraUfficio === 28 && rs.componenti.find(c => c.voceID === voce.voceID).quantita === 28 &&
      rs.componenti.find(c => c.voceID === 'piante').quantita === 57 && rv.quantita === 420;
    // Tolta la correzione, si torna alla misura del campo.
    const ic = d.righe.findIndex(x => x.chiave === 's1');
    campo().value = '';
    campo().dispatchEvent(new Event('input', { bubbles: true }));
    campo().dispatchEvent(new Event('change', { bubbles: true }));
    const torna = d.righe[ic];
    r.torna = !torna.misuraUfficio && torna.componenti.find(c => c.voceID === voce.voceID).quantita === 26 &&
      torna.descrizione === 'Siepe — 26 ml';
    clearTimeout(TIMER_PREVENTIVO);
    PREVENTIVO.daSalvare = false;
    PREVENTIVO = prima;
    vaiA('preventivi');
    return r;
  });
  ok('accanto a «dal campo» la misura si corregge, con quella del campo già scritta', misuraUfficio.casella,
    JSON.stringify(misuraUfficio));
  ok('scritta la misura giusta, materiali, piante dal sesto e descrizione la seguono; il campo resta com\'era',
    misuraUfficio.segue && misuraUfficio.dice, JSON.stringify(misuraUfficio));
  ok('la scheda di cantiere dice la misura corretta', misuraUfficio.scheda, JSON.stringify(misuraUfficio));
  ok('la misura corretta in ufficio resta quando arriva il rilievo corretto, anche nelle righe a misura',
    misuraUfficio.resta, JSON.stringify(misuraUfficio));
  ok('vuotando la casella si torna alla misura del campo', misuraUfficio.torna, JSON.stringify(misuraUfficio));

  // ── UN SETTORE INTERO NEL PREVENTIVO ──
  // Dal menù «+ Aggiungi» si sceglie un settore, se ne spuntano le lavorazioni e
  // nasce la stessa voce a corpo di un rilievo: materiali quanto la misura, ore per
  // voce, manodopera in fondo. È dell'ufficio, e un rilievo corretto non la toglie.
  const settorePrev = await pagU.evaluate(async () => {
    const prima = PREVENTIVO, primiSettori = SETTORI_TELEFONO;
    const r = {};
    const voce = LISTINO.voci.find(v => v.voceID && v.voceID !== VOCE_MANODOPERA && !v.aCorpo && v.unita);
    SETTORI_TELEFONO = { esportato: '2026-11-16T08:00:00Z', operazioni: [], settori: [
      { id: 'aiuole', nome: 'Aiuole', unita: 'm²', libero: false, lavorazioni: [
        { tipoID: 'telo', nome: 'Telo pacciamante', voceID: voce.voceID, voce: voce.voce, unita: voce.unita },
        { tipoID: 'piantumazione', nome: 'Piantumazione', voceID: 'piante', voce: 'Piante', unita: 'n' },
        { tipoID: 'livellamento', nome: 'Livellamento', voceID: '', voce: '', unita: '' }] },
      { id: 'irrigazione', nome: 'Irrigazione', unita: '', libero: true, lavorazioni: [] }] };
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-settore', revisione: 1, origine: 'ufficio',
      creato: '2026-11-16T08:00:00Z', cliente: { nome: 'Prova Settore' },
      lavorazioni: [{ id: 'm1', genere: 'manodopera', nome: 'Pulizia', ore: 2 }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    const attesa = () => new Promise(x => setTimeout(x, 0));
    const scegli = v => { const m = document.getElementById('aggiungi-al-preventivo'); m.value = v;
      m.dispatchEvent(new Event('change', { bubbles: true })); };
    const menu = document.getElementById('aggiungi-al-preventivo');
    r.nelMenu = [...menu.querySelectorAll('optgroup[label="Settori"] option')].map(o => o.value).join() === 'settore:aiuole,settore:irrigazione';
    const quante = d.righe.length;
    // Annullando non si aggiunge niente.
    scegli('settore:aiuole');
    const pannello = document.getElementById('pannello-posta');
    r.chiede = pannello.classList.contains('aperto') && pannello.querySelectorAll('input[type=checkbox]').length === 3 &&
      !!pannello.querySelector('#settore-misura');
    pannello.querySelector('button.secondaria').click();
    await attesa();
    r.annulla = d.righe.length === quante && !pannello.classList.contains('aperto');
    // Telo e livellamento, 18 m².
    scegli('settore:aiuole');
    const spunte = pannello.querySelectorAll('input[type=checkbox]');
    spunte[0].checked = true; spunte[2].checked = true;
    pannello.querySelector('#settore-misura').value = '18,5';
    pannello.querySelector('button.principale').click();
    await attesa();
    const riga = d.righe[d.righe.length - 1];
    const comp = riga.componenti || [];
    r.riga = d.righe.length === quante + 1 && riga.chiave === '' && riga.unita === 'a corpo' && riga.lavorazione.ufficio === true;
    r.componenti = comp.length === 3 && comp[0].voceID === voce.voceID && comp[0].quantita === 18.5 &&
      comp[1].soloOre === true && comp[1].voce === 'Livellamento' && comp[2].manodoperaSettore === true &&
      !comp.some(c => c.voceID === 'piante');
    r.componentiVisti = comp.map(c => (c.voce || '') + ':' + c.quantita).join('|');
    r.aperta = PREVENTIVO.aperta === riga;
    const scheda = document.querySelector('#pagina-preventivo tbody.voce.aperta');
    r.dice = !!scheda && scheda.textContent.includes('settore: Aiuole') && !scheda.textContent.includes('dal campo');
    // Un rilievo corretto non la toglie.
    const rifatto = costruisciPreventivo({ ...rilievo, revisione: 2 }, d);
    r.resta = rifatto.righe.some(x => x.lavorazione && x.lavorazione.ufficio && x.componenti.length === 3);
    // L'irrigazione, che è scritta a mano, diventa un capitolo col suo nome.
    scegli('settore:irrigazione');
    await attesa();
    const irr = d.righe[d.righe.length - 1];
    r.libero = d.righe.length === quante + 2 && Array.isArray(irr.componenti) && irr.descrizione === 'Irrigazione' &&
      PREVENTIVO.aperta === irr;
    clearTimeout(TIMER_PREVENTIVO);
    PREVENTIVO.daSalvare = false;
    SETTORI_TELEFONO = primiSettori;
    PREVENTIVO = prima;
    vaiA('preventivi');
    return r;
  });
  ok('nel menù «+ Aggiungi» del preventivo ci sono i settori del telefono', settorePrev.nelMenu, JSON.stringify(settorePrev));
  ok('scegliendo un settore se ne spuntano le lavorazioni, e annullando non si aggiunge niente',
    settorePrev.chiede && settorePrev.annulla, JSON.stringify(settorePrev));
  ok('nasce una voce a corpo dell\'ufficio, aperta, che dice da dove viene',
    settorePrev.riga && settorePrev.aperta && settorePrev.dice, JSON.stringify(settorePrev));
  ok('dentro, solo le lavorazioni spuntate: il materiale quanto la misura, le ore, la manodopera in fondo',
    settorePrev.componenti, settorePrev.componentiVisti);
  ok('un rilievo corretto non la toglie', settorePrev.resta, JSON.stringify(settorePrev));
  ok('un settore scritto a mano, come l\'irrigazione, diventa un capitolo col suo nome', settorePrev.libero, JSON.stringify(settorePrev));

  // ── I DATI DEL CLIENTE SI CORREGGONO SUL PREVENTIVO ──
  // Un numero sbagliato dal campo si corregge sul preventivo aperto, resta quando
  // arriva il rilievo corretto, e se il cliente è in anagrafica si corregge anche lì.
  const datiCliente = await pagU.evaluate(async () => {
    const prima = PREVENTIVO;
    const r = {};
    const attesa = () => new Promise(x => setTimeout(x, 50));
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-dati-cliente', revisione: 1, origine: 'ufficio',
      creato: '2026-11-16T08:00:00Z', cliente: { nome: 'Prova Dati Cliente', telefono: '333 111', citta: 'Lavis' },
      lavorazioni: [{ id: 'm1', genere: 'manodopera', nome: 'Pulizia', ore: 2 }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    const pagina = document.getElementById('pagina-preventivo');
    const pannello = document.getElementById('pannello-posta');
    const scrivi = (k, v) => { pannello.querySelector('[data-campo="' + k + '"]').value = v; };
    const bottone = () => [...pagina.querySelectorAll('.contatti-preventivo button')].find(b => b.textContent.includes('Modifica i dati'));
    r.bottone = !!bottone();
    bottone().click();
    r.pannello = pannello.classList.contains('aperto') && pannello.querySelectorAll('input[data-campo]').length === 5 &&
      pannello.querySelector('[data-campo="telefono"]').value === '333 111' && !pannello.querySelector('#cliente-anche-anagrafica');
    // Annullando non cambia niente.
    scrivi('telefono', '999');
    pannello.querySelector('button.secondaria').click();
    await attesa();
    r.annulla = d.cliente.telefono === '333 111' && !d.clienteUfficio;
    bottone().click();
    scrivi('telefono', '333 222'); scrivi('indirizzo', 'Via Nuova 3');
    pannello.querySelector('button.principale').click();
    await attesa();
    r.corretto = d.cliente.telefono === '333 222' && d.cliente.indirizzo === 'Via Nuova 3' && d.cliente.citta === 'Lavis' &&
      d.clienteUfficio && d.clienteUfficio.telefono === '333 222' && !('citta' in d.clienteUfficio) &&
      document.querySelector('#pagina-preventivo .contatti-preventivo').textContent.includes('333 222');
    // Il rilievo corretto porta un numero suo e un paese nuovo: vince quello dell'ufficio, il resto segue il campo.
    const rifatto = costruisciPreventivo({ ...rilievo, revisione: 2, cliente: { ...rilievo.cliente, telefono: '333 000', citta: 'Trento' } }, d);
    r.resta = rifatto.cliente.telefono === '333 222' && rifatto.cliente.indirizzo === 'Via Nuova 3' && rifatto.cliente.citta === 'Trento';
    // Uno uscito non si corregge da qui.
    d.stato = 'mandato'; d.mandato = new Date().toISOString();
    disegnaPreventivo();
    r.uscito = !bottone();
    d.stato = 'bozza'; d.mandato = '';
    // Il nome si sceglie fra quelli dell'anagrafica, e gli altri dati arrivano da lì:
    // il preventivo si lega a quella scheda, e l'anagrafica non cambia.
    const altro = sistemaCliente({ nome: 'Mario Rossi Suggerito', indirizzo: 'Via dei Pini 9', citta: 'Mezzocorona',
      telefono: '340 555', email: 'mario@example.com' });
    CLIENTI.push(altro);
    disegnaPreventivo();
    bottone().click();
    r.suggerito = [...pannello.querySelectorAll('#clienti-preventivo option')].some(o => o.value === 'Mario Rossi Suggerito');
    const nome = pannello.querySelector('[data-campo="nome"]');
    nome.value = 'Mario Rossi Suggerito';
    nome.dispatchEvent(new Event('input', { bubbles: true }));
    r.riempito = pannello.querySelector('[data-campo="telefono"]').value === '340 555' &&
      pannello.querySelector('[data-campo="citta"]').value === 'Mezzocorona' &&
      !!pannello.querySelector('#cliente-anche-anagrafica');
    pannello.querySelector('button.principale').click();
    await new Promise(x => setTimeout(x, 300));
    r.legato = d.cliente.id === altro.id && d.cliente.nome === 'Mario Rossi Suggerito' && d.cliente.telefono === '340 555' &&
      clienteDelPreventivo(d) === altro && altro.indirizzo === 'Via dei Pini 9' && !CLIENTI_DA_SALVARE;
    CLIENTI.splice(CLIENTI.indexOf(altro), 1);
    d.cliente = { nome: 'Prova Dati Cliente', telefono: '333 222', indirizzo: 'Via Nuova 3', citta: 'Lavis' };
    delete d.clienteUfficio;
    // In anagrafica: si corregge anche lì, se lo si lascia spuntato.
    const noto = sistemaCliente({ nome: 'Prova Dati Cliente', telefono: '333 111' });
    CLIENTI.push(noto);
    disegnaPreventivo();
    bottone().click();
    r.spunta = !!pannello.querySelector('#cliente-anche-anagrafica:checked');
    scrivi('email', 'prova@example.com');
    pannello.querySelector('button.principale').click();
    await new Promise(x => setTimeout(x, 300));
    r.anagrafica = noto.email === 'prova@example.com' && !CLIENTI_DA_SALVARE;
    CLIENTI.splice(CLIENTI.indexOf(noto), 1);
    await salvaClienti();
    clearTimeout(TIMER_PREVENTIVO);
    PREVENTIVO.daSalvare = false;
    PREVENTIVO = prima;
    vaiA('preventivi');
    return r;
  });
  ok('sul preventivo aperto c\'è «✎ Modifica i dati» del cliente, coi dati già scritti',
    datiCliente.bottone && datiCliente.pannello, JSON.stringify(datiCliente));
  ok('annullando non cambia niente; salvando, il preventivo dice i dati nuovi', datiCliente.annulla && datiCliente.corretto,
    JSON.stringify(datiCliente));
  ok('i dati corretti in ufficio restano quando arriva il rilievo corretto', datiCliente.resta, JSON.stringify(datiCliente));
  ok('un preventivo uscito non li corregge da qui', datiCliente.uscito, JSON.stringify(datiCliente));
  ok('il nome suggerisce i clienti dell\'anagrafica, e sceglierne uno riempie via, paese, telefono e mail',
    datiCliente.suggerito && datiCliente.riempito, JSON.stringify(datiCliente));
  ok('e il preventivo si lega a quella scheda, senza toccarla', datiCliente.legato, JSON.stringify(datiCliente));
  ok('chi è in anagrafica si corregge anche lì, se lo si lascia spuntato', datiCliente.spunta && datiCliente.anagrafica,
    JSON.stringify(datiCliente));

  // Il tool dell'irrigazione si apre dalla barra dell'ufficio, in una scheda sua.
  const linkIrrigazione = await pagU.evaluate(() => {
    const a = document.getElementById('v-irrigazione');
    const conf = document.getElementById('v-conferimenti');
    return { c: !!a, href: a && a.href, target: a && a.target,
      dopo: !!(a && conf && (conf.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING)) };
  });
  ok('nella barra dell\'ufficio, sotto Conferimenti, c\'è il tool dell\'irrigazione, in una scheda nuova',
    linkIrrigazione.c && linkIrrigazione.dopo && linkIrrigazione.target === '_blank' &&
    new URL(linkIrrigazione.href).pathname.endsWith('/irrigazione/'), JSON.stringify(linkIrrigazione));
  {
    const r = await fetch(linkIrrigazione.href);
    ok('e l\'indirizzo porta davvero al tool', r.ok && (await r.text()).includes('progettoPerIlPreventivo'), String(r.status));
  }

  // ── L'IMPIANTO DI IRRIGAZIONE: DAL TOOL DEI SETTORI AL PREVENTIVO ──
  // Il tool conta i materiali dal progetto e li salva col progetto; l'ufficio li
  // prende e ci mette i prezzi d'acquisto del listino dell'irrigazione, per codice,
  // col ricarico della riga. Il file è quello vero salvato dal tool: se i due
  // programmi smettono di capirsi, si vede qui.
  const pagI = await ctxU.newPage();
  const erroriI = [];
  pagI.on('pageerror', e => erroriI.push(String(e)));
  pagI.on('dialog', d => d.accept());
  await pagI.goto(BASE + 'irrigazione/', { waitUntil: 'load' });
  const tool = await pagI.evaluate(() => {
    const r = {};
    applicaMateriali(`Codice;Descrizione;Unità;Per;Ogni;Quanti
PROS-04;Corpo statico a scomparsa 10 cm;n;irrigatore Hunter Rotator;1;1
PROS-04;Corpo statico a scomparsa 10 cm;n;irrigatore Hunter PS;1;1
PGP-ADJ;Rotore PGP-ADJ;n;irrigatore Hunter PGP-ADJ;1;1
PGV-101;Elettrovalvola 1";n;settore;1;1
;Raccordo maschio 1";n;settore;1;2
PZ-RECT;Pozzetto rettangolare;n;settore;3;1
X-CORE-4;Centralina 4 stazioni;n;;;
PE25;Tubo PE ø25;m;;;`, 'applica');
    catalog.find(x => x.serie === 'Hunter Rotator' && x.modello === 'MP2000' && x.colore === 'Nero').codice = 'MP2000-90';
    rows = [
      {id:1, settore:1, serie:'Hunter Rotator', modello:'MP2000', arco:'90°', qta:4},
      {id:2, settore:1, serie:'Hunter Rotator', modello:'MP2000', arco:'180°', qta:2},
      {id:3, settore:2, serie:'Hunter PS', modello:'12A', arco:'180°', qta:3},
      {id:4, settore:3, serie:'Hunter PGP-ADJ', modello:'Ug. 3 rosso', arco:'3 bar', qta:2},
      {id:5, settore:4, serie:'Hunter PS', modello:'12A', arco:'90°', qta:2},
    ];
    uid = 6;
    document.getElementById('cliente').value = 'Rossi Irrigazione';
    renderRows();
    const m = () => progettoPerIlPreventivo().materiali;
    const trova = d => m().find(x => x.descrizione === d) || {};
    r.ugello = trova('Ugello Hunter Rotator MP2000 Nero').quantita === 6 && trova('Ugello Hunter Rotator MP2000 Nero').codice === 'MP2000-90';
    // Lo stesso articolo da due regole è una riga sola.
    r.corpo = trova('Corpo statico a scomparsa 10 cm').quantita === 11 &&
      m().filter(x => x.codice === 'PROS-04').length === 1;
    r.rotore = trova('Rotore PGP-ADJ').quantita === 2;
    r.valvole = trova('Elettrovalvola 1"').quantita === 4 && trova('Raccordo maschio 1"').quantita === 8;
    r.pozzetti = trova('Pozzetto rettangolare').quantita === 2 && trova('Pozzetto rettangolare').calcolo.includes('ogni 3 settori');
    // Senza regola non si propone: centralina e tubo si aggiungono a mano.
    r.senzaRegola = !trova('Centralina 4 stazioni').quantita;
    // Una quantità corretta resta tua anche se i settori cambiano.
    const vv = document.querySelector('#materiali tr[data-chiave="c:pgv-101"] input[data-f=quantita]');
    // Sette, non cinque: col settore in più la regola darebbe cinque da sola.
    vv.value = '7'; vv.dispatchEvent(new Event('input', { bubbles: true })); vv.dispatchEvent(new Event('change', { bubbles: true }));
    rows.push({id:6, settore:5, serie:'Hunter PS', modello:'12A', arco:'90°', qta:1});
    renderRows();
    r.mano = trova('Elettrovalvola 1"').quantita === 7 && trova('Raccordo maschio 1"').quantita === 10;
    // Tolta una proposta, non torna.
    document.querySelector('#materiali tr[data-chiave="d:raccordo maschio 1\\""] button[data-azione=togli]').click();
    r.tolto = !trova('Raccordo maschio 1"').quantita && !document.getElementById('rimettiTolti').hidden;
    // Aggiunti a mano: la centralina dal catalogo (col codice) e 120 m di tubo.
    const agg = document.getElementById('aggiungiMateriale');
    agg.value = 'cat:' + materialiCatalogo.findIndex(x => x.codice === 'X-CORE-4'); agg.dispatchEvent(new Event('change'));
    let q = [...document.querySelectorAll('#materiali tr.aggiunto input[data-f=quantita]')].pop();
    q.value = '1'; q.dispatchEvent(new Event('input', { bubbles: true }));
    agg.value = 'mano'; agg.dispatchEvent(new Event('change'));
    const ultima = [...document.querySelectorAll('#materiali tr.aggiunto')].pop();
    const d = ultima.querySelector('[data-f=descrizione]');
    d.value = 'tubo pe ø25'; d.dispatchEvent(new Event('input', { bubbles: true }));
    q = ultima.querySelector('[data-f=quantita]'); q.value = '1200'; q.dispatchEvent(new Event('input', { bubbles: true }));
    r.aggiunti = trova('Centralina 4 stazioni').codice === 'X-CORE-4' && trova('Centralina 4 stazioni').quantita === 1 &&
      (m().find(x => x.codice === 'PE25') || {}).quantita === 1200;
    // Mille e duecento metri restano milleduecento quando si ridisegna.
    renderMateriali();
    r.migliaia = (m().find(x => x.codice === 'PE25') || {}).quantita === 1200 &&
      [...document.querySelectorAll('#materiali input[data-f=quantita]')].some(x => x.value === '1200');
    r.senzaCodice = document.getElementById('senzaCodice').textContent.includes('codice del fornitore');
    return r;
  });
  ok('il tool conta gli ugelli dalla distinta, col codice del catalogo', tool.ugello, JSON.stringify(tool));
  ok('e dalle regole corpi, rotori, valvole e raccordi, con lo stesso articolo in una riga sola',
    tool.corpo && tool.rotore && tool.valvole, JSON.stringify(tool));
  ok('«ogni 3 settori» arrotonda per eccesso, e quello senza regola non si propone', tool.pozzetti && tool.senzaRegola, JSON.stringify(tool));
  ok('una quantità corretta resta quando i settori cambiano, le altre seguono', tool.mano, JSON.stringify(tool));
  ok('una proposta tolta non torna, e si può rimettere', tool.tolto, JSON.stringify(tool));
  ok('si aggiunge a mano dal catalogo o scrivendo, e il codice viene dal nome', tool.aggiunti, JSON.stringify(tool));
  ok('1200 metri non diventano 1,2 ridisegnando, e il tool dice quanti materiali non hanno codice',
    tool.migliaia && tool.senzaCodice, JSON.stringify(tool));

  // Salva progetto: il file vero, scaricato.
  const [scaricato] = await Promise.all([pagI.waitForEvent('download'), pagI.click('#save')]);
  const { readFileSync: leggiFileI } = await import('node:fs');
  const progettoTesto = leggiFileI(await scaricato.path(), 'utf8');
  const progetto = JSON.parse(progettoTesto);
  ok('il progetto salvato dice cosa è, la versione, i settori e i materiali',
    progetto.tipo === 'progetto-irrigazione' && progetto.versione === 1 && progetto.id &&
    progetto.settori.length === 5 && progetto.settori[0].irrigatori.length === 2 &&
    progetto.materiali.some(m => m.codice === 'PGV-101' && m.quantita === 7) &&
    scaricato.suggestedFilename() === 'irrigazione_Rossi_Irrigazione.json', scaricato.suggestedFilename());
  // Riaperto, torna com'era: le quantità corrette, i tolti, gli aggiunti, lo stesso id.
  await pagI.reload({ waitUntil: 'load' });
  await pagI.setInputFiles('#openFile', { name: 'irrigazione_Rossi_Irrigazione.json', mimeType: 'application/json',
    buffer: Buffer.from(progettoTesto) });
  await pagI.waitForFunction(() => rows.length === 6);
  const riaperto = await pagI.evaluate(() => ({ id: progettoID, materiali: progettoPerIlPreventivo().materiali }));
  ok('riaperto nel tool, il progetto torna com\'era, con lo stesso identificativo',
    riaperto.id === progetto.id && JSON.stringify(riaperto.materiali) === JSON.stringify(progetto.materiali),
    JSON.stringify(riaperto.materiali.map(m => m.descrizione + ' ' + m.quantita)));
  // Un progetto salvato col tool di prima si apre lo stesso.
  await pagI.setInputFiles('#openFile', { name: 'vecchio.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ cliente: 'Vecchio', qdisp: '30', rows: [{ id: 1, settore: 1, serie: 'Hunter PS',
      modello: '12A', arco: '90°', qta: 2 }], catalog: [{ serie: 'Hunter PS', modello: '12A', colore: 'Verde', arco: '90°',
      pressione: '2,1', raggio: '3,7', q: 2.46 }], conta: {} })) });
  await pagI.waitForFunction(() => document.getElementById('cliente').value === 'Vecchio');
  const vecchio = await pagI.evaluate(() => progettoPerIlPreventivo().materiali.map(m => m.descrizione + ' ' + m.quantita));
  ok('un progetto salvato col tool di prima si apre, e i materiali escono dalle regole', vecchio.includes('Ugello Hunter PS 12A Verde 2') &&
    vecchio.some(x => x.startsWith('Elettrovalvola')), vecchio.join(', '));
  // L'ala gocciolante: una riga del catalogo senza portata. Occupa un settore — e
  // quindi vuole l'elettrovalvola — ma non è un irrigatore e non conta nell'acqua.
  // E i T della linea: in ogni settore gli irrigatori meno uno.
  const ala = await pagI.evaluate(() => {
    const prima = { rows: rows.map(x => ({ ...x })), mat: materialiToText(), stato: JSON.parse(JSON.stringify(statoMateriali)) };
    const r = {};
    r.inCatalogo = catalog.some(x => x.serie === 'Ala gocciolante' && x.q === 0) &&
      parseCatalog(catalogToText()).some(x => x.serie === 'Ala gocciolante');
    statoMateriali = { mano: {}, tolti: [], aggiunti: [] };
    applicaMateriali(`Codice;Descrizione;Unità;Per;Ogni;Quanti
PROS-04;Corpo statico;n;irrigatore;1;1
PGV-101;Elettrovalvola 1";n;settore;1;1
T20;Raccordo a T 20;n;irrigatore-1;1;1
T25;Raccordo a T 25;n;irrigatore-1 Hunter PS;1;1`, 'applica');
    rows = [
      {id:1, settore:1, serie:'Hunter Rotator', modello:'MP2000', arco:'90°', qta:4},
      {id:2, settore:1, serie:'Hunter Rotator', modello:'MP2000', arco:'180°', qta:2},
      {id:3, settore:2, serie:'Hunter PS', modello:'12A', arco:'180°', qta:3},
      {id:4, settore:3, serie:'Hunter Rotator', modello:'MP2000', arco:'90°', qta:1},
    ];
    uid = 5;
    // L'ala si sceglie dalla serie: modello e posa vengono da soli, una scelta sola com'è.
    rows.push({id:5, settore:4, serie:'', modello:'', arco:'', qta:1});
    renderRows();
    const sel = document.querySelector('#rows tr[data-id="5"] select[data-f=serie]');
    sel.value = 'Ala gocciolante'; sel.dispatchEvent(new Event('input', { bubbles: true }));
    const riga = rows.find(x => x.id === 5);
    r.daSola = riga.modello === 'Standard' && riga.arco === 'in linea';
    const m = () => progettoPerIlPreventivo().materiali;
    const trova = d => m().find(x => x.descrizione === d) || {};
    r.valvole = trova('Elettrovalvola 1"').quantita === 4;
    r.corpi = trova('Corpo statico').quantita === 10;
    r.niente = !m().some(x => /ala gocciolante/i.test(x.descrizione)) &&
      !document.getElementById('distinta').textContent.includes('Ala gocciolante');
    const riepilogo = document.getElementById('summary').textContent;
    r.portata = !riepilogo.includes('qdisp') && conteggiProgetto().irrigatori === 10 && conteggiProgetto().settori === 4;
    // T: settore 1 sei irrigatori → 5, settore 2 tre → 2, settore 3 uno → 0, l'ala → niente.
    r.t20 = trova('Raccordo a T 20').quantita === 7;
    r.t20calcolo = trova('Raccordo a T 20').calcolo;
    // Con la serie, solo quella: tre PS nel settore 2 → 2.
    r.t25 = trova('Raccordo a T 25').quantita === 2;
    // Rimesso com'era, per il resto del giro.
    rows = prima.rows; statoMateriali = prima.stato;
    applicaMateriali(prima.mat, 'applica');
    renderRows();
    return r;
  });
  ok('nel catalogo ugelli c\'è l\'ala gocciolante, senza portata, e si sceglie dalla sola serie', ala.inCatalogo && ala.daSola,
    JSON.stringify(ala));
  ok('un settore di sola ala gocciolante vuole la sua elettrovalvola, ma l\'ala non è un irrigatore né un ugello',
    ala.valvole && ala.corpi && ala.niente && ala.portata, JSON.stringify(ala));
  ok('i T si contano settore per settore, irrigatori meno uno, anche per una serie sola', ala.t20 && ala.t25, JSON.stringify(ala));

  // ── LA MAPPA: DAL DXF AGLI IRRIGATORI, AI TUBI, AI MATERIALI ──
  // Il disegno è in centimetri e coi numeri grossi di un rilievo georeferenziato: la
  // scala deve uscire dalla linea di un metro, non da quello che il file dichiara. Il
  // giardino è 20 × 10 m; clic e trascinamenti sono quelli veri del mouse.
  const pagM = await ctxU.newPage();
  const erroriM = [];
  pagM.on('pageerror', e => erroriM.push(String(e)));
  pagM.on('dialog', d => d.accept());
  await pagM.setViewportSize({ width: 1400, height: 1000 });
  await pagM.goto(BASE + 'irrigazione/', { waitUntil: 'load' });
  // L'MP800SR a 180° è stato per un mese a 4,59 l/min invece di 1,59, più che a 210°: a
  // occhio non si vede, e un settore sembrava chiedere il triplo dell'acqua.
  const storte = await pagM.evaluate(() => {
    const base = parseCatalog(CATALOGO_BASE).filter(gradiVoce).sort((a, b) => gradiVoce(a) - gradiVoce(b));
    return { quante: base.length, male: base.filter((x, i) => base.slice(i + 1).some(y => y.serie === x.serie && y.modello === x.modello &&
      gradiVoce(y) > gradiVoce(x) && y.q <= x.q)).map(x => [x.serie, x.modello, x.arco, x.q].join(' ')) };
  });
  ok('nel catalogo di partenza un arco più largo butta sempre più acqua', storte.quante > 10 && !storte.male.length, JSON.stringify(storte));
  const giardino = (dx, conScala) => {
    const X = 660000 + dx, Y = 5110000, e = (...c) => c.join('\n');
    const linea = (l, a, b, c, d) => e(0, 'LINE', 8, l, 10, X + a, 20, Y + b, 11, X + c, 21, Y + d);
    return e(0, 'SECTION', 2, 'HEADER', 9, '$INSUNITS', 70, 4, 0, 'ENDSEC',
      0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 0, 'LAYER', 2, 'Quote', 70, 0, 62, -3, 0, 'ENDTAB', 0, 'ENDSEC',
      0, 'SECTION', 2, 'BLOCKS', 0, 'BLOCK', 2, 'ALBERO', 10, 0, 20, 0, 0, 'CIRCLE', 8, '0', 10, 0, 20, 0, 40, 50, 0, 'ENDBLK', 0, 'ENDSEC',
      0, 'SECTION', 2, 'ENTITIES',
      0, 'LWPOLYLINE', 8, 'Prato', 90, 4, 70, 1, 10, X, 20, Y, 10, X + 2000, 20, Y, 10, X + 2000, 20, Y + 1000, 10, X, 20, Y + 1000,
      0, 'INSERT', 8, 'Verde', 2, 'ALBERO', 10, X + 1000, 20, Y + 500, 41, 2, 42, 2,
      linea('Quote', -90000, 0, -80000, 0),
      ...(conScala ? [linea('SCALA', 100, 100, 200, 100)] : [linea('Muro', 0, 200, 1200, 200)]),
      0, 'TEXT', 8, 'Verde', 10, X + 300, 20, Y + 300, 40, 40, 1, 'Pozzo %%c80 <b>', 0, 'ENDSEC', 0, 'EOF') + '\n\n\n';
  };
  const caricaDXF = async (testo, nome) => pagM.evaluate(([t, n]) => caricaMappa(new File([t], n)), [testo, nome]);
  await caricaDXF(giardino(0, false), 'giardino.dxf');
  // Dove sta, in pagina, un punto del giardino detto in metri dall'angolo in alto a sinistra.
  const dove = (x, y) => pagM.evaluate(([x, y]) => { const r = document.getElementById('tela').getBoundingClientRect();
    return [r.left + x * 100 * vista.s + vista.x, r.top + y * 100 * vista.s + vista.y]; }, [x, y]);
  const clicM = async (x, y) => { const [a, b] = await dove(x, y); await pagM.mouse.click(a, b); };
  const tiraM = async (da, a) => { await pagM.mouse.move(...da); await pagM.mouse.down(); await pagM.mouse.move(...a, { steps: 4 }); await pagM.mouse.up(); };
  const mappa1 = await pagM.evaluate(() => ({ w: mappa.sfondo.w, h: mappa.sfondo.h, mpu: mappa.mpu, strumento,
    quote: mappa.sfondo.livelli.find(l => l.nome === 'Quote').spento, albero: mappa.sfondo.livelli.some(l => l.nome === 'Verde' && l.d.length > 100),
    testi: document.querySelectorAll('#telaSfondo text').length, bloccato: document.querySelector('[data-strumento=irrigatore]').disabled }));
  ok('il DXF si legge: misure e blocchi, senza i testi, e un livello spento in CAD resta spento e fuori dalle misure',
    mappa1.w === 2000 && mappa1.h === 1000 && mappa1.quote && mappa1.albero && mappa1.testi === 0, JSON.stringify(mappa1));
  ok('senza scala non si posa niente, e si va dritti a prenderla', mappa1.mpu === 0 && mappa1.strumento === 'scala' && mappa1.bloccato, JSON.stringify(mappa1));
  // Il muro di 12 m, cliccato un po' storto: i capi si agganciano.
  await pagM.fill('#mScala', '12,0');
  await clicM(0.1, 8.08); await clicM(11.93, 7.95);
  ok('la scala si prende da una linea qualunque di cui si sa la misura, e il clic si aggancia ai capi',
    await pagM.evaluate(() => Math.abs(mappa.mpu - 0.01) < 1e-9 && strumento === 'irrigatore'), await pagM.textContent('#mappaMsg'));
  await caricaDXF(giardino(0, true), 'giardino.dxf');
  ok('una linea di un metro sul livello SCALA la prende da sola, qualunque unità dichiari il file',
    await pagM.evaluate(() => Math.abs(mappa.mpu - 0.01) < 1e-9 && document.getElementById('mappaMsg').textContent.includes('20 × 10 m')),
    await pagM.textContent('#mappaMsg'));

  // Quattro MP2000 negli angoli, girati verso il prato tirando il mouse; uno a metà lato, a 180°.
  await pagM.selectOption('#mSerie', 'Hunter Rotator');
  await pagM.selectOption('#mModello', 'MP2000');
  await pagM.selectOption('#mArco', '90°');
  for (const [x, y, a, b] of [[0, 0, 1, 1], [20, 0, -1, 1], [20, 10, -1, -1], [0, 10, 1, -1]])
    await tiraM(await dove(x, y), await dove(x + 2 * a, y + 2 * b));
  await pagM.selectOption('#mArco', '180°');
  await tiraM(await dove(10, 0), await dove(10, 2));
  const posati = await pagM.evaluate(() => {
    const k = vista.s / mappa.mpu, d = document.querySelector('#telaDisegno .getto').getAttribute('d');
    return { giri: mappa.irrigatori.map(i => i.giro), raggio: Number(/A([\d.]+)/.exec(d)[1]) / k, veli: document.querySelectorAll('#telaDisegno .getto').length,
      opaco: Number(document.querySelector('#telaDisegno .getto').getAttribute('fill-opacity')),
      righe: rows.map(r => [r.settore, r.modello, r.arco, r.qta].join(' ')), q: conteggiProgetto().irrigatori };
  });
  ok('ogni irrigatore è uno spicchio trasparente largo quanto la gittata del catalogo, girato dove si tira',
    posati.giri.join() === '45,135,225,315,90' && Math.abs(posati.raggio - 6.1) < .02 && posati.veli === 5 && posati.opaco < .5, JSON.stringify(posati));
  ok('e la tabella dei settori si compila da sola', posati.righe.join() === '1 MP2000 90° 4,1 MP2000 180° 1' && posati.q === 5, JSON.stringify(posati));

  // L'arco si allarga tirando il pallino: da 180° a 270° cambia l'ugello, 200° no.
  const tiraFine = async verso => {
    const m = await pagM.evaluate(() => { const c = document.querySelector('[data-maniglia=fine]').getBoundingClientRect(); return [c.left + 6, c.top + 6]; });
    const c = await dove(10, 0);
    await tiraM(m, [c[0] + 90 * Math.cos(verso * Math.PI / 180), c[1] + 90 * Math.sin(verso * Math.PI / 180)]);
    return pagM.evaluate(() => { const i = mappa.irrigatori[4], f = formaIrr(i); return { gradi: i.gradi, arco: i.arco, colore: f.it.colore, q: f.q,
      riga: (progettoPerIlPreventivo().settori[0].irrigatori.find(x => x.quantita === 1) || {}).arco }; });
  };
  const a200 = await tiraFine(200), a270 = await tiraFine(270);
  ok('a 200° resta l\'ugello nero, con la portata in proporzione, e l\'angolo vero va nel progetto',
    a200.gradi === 200 && a200.colore === 'Nero' && a200.q > 2.92 && a200.q < 4.17 && a200.riga === '200°', JSON.stringify(a200));
  ok('a 270° serve l\'ugello verde', a270.gradi === 270 && a270.colore === 'Verde' && a270.q === 4.17, JSON.stringify(a270));
  await pagM.click('#mappaAnnulla'); await pagM.click('#mappaAnnulla');
  ok('«Annulla» torna indietro di un passo alla volta', await pagM.evaluate(() => mappa.irrigatori[4].gradi === 180 && mappa.irrigatori.length === 5));

  // Il rotore: nel catalogo la colonna Arco è la pressione, e l'angolo è libero.
  const generi = await pagM.evaluate(() => {
    const rot = { serie: 'Hunter PGP-ADJ', modello: 'Ug. 3 rosso', arco: '3 bar', gradi: 120, giro: 0, x: 0, y: 0 };
    const str = { serie: 'Hunter Rotator', modello: 'MPSS-530', arco: 'Striscia', gradi: 0, giro: 0, x: 0, y: 0 };
    const f = formaIrr(rot), s = formaIrr(str), p = (x, y) => ({ x: x * 100, y: y * 100 });
    return { rotore: f.genere === 'rotore' && f.gradi === 120 && f.q === 4.1 && bagna(rot, f, p(9, 0)) && !bagna(rot, f, p(0, 9)),
      striscia: s.genere === 'striscia' && Math.abs(s.area - 13.5) < 1e-9 && bagna(str, s, p(1, 4)) && !bagna(str, s, p(2, 0)) && !bagna(str, s, p(-1, 0)) };
  });
  ok('il rotore ha l\'angolo libero con la sua portata, e la striscia bagna un rettangolo', generi.rotore && generi.striscia, JSON.stringify(generi));

  // I tubi: la principale dal pozzo, poi una linea del settore 2 per i due di destra.
  await pagM.click('[data-strumento=tubo]');
  await pagM.selectOption('#tTipo', 'principale');
  await clicM(3, 5); await clicM(15, 5); await pagM.keyboard.press('Enter');
  await pagM.selectOption('#tTipo', 'settore');
  await pagM.fill('#tSettore', '2'); await pagM.press('#tSettore', 'Tab');
  await clicM(15, 5); await clicM(20, 5); await clicM(20, 0); await clicM(20, 0);
  await clicM(20, 5.05); await clicM(20, 10); await pagM.keyboard.press('Enter');
  const tubi = await pagM.evaluate(() => {
    const m = progettoPerIlPreventivo(), t = d => m.materiali.find(x => x.descrizione.includes(d)) || {};
    return { n: mappa.tubi.length, metri: metriTubi(), settori: mappa.irrigatori.map(i => i.settore).join(''), valvole: t('Elettrovalvola').quantita,
      principale: t('linea principale').quantita, linee: t('linee dei settori').quantita, da: t('linee dei settori').calcolo, conti: document.getElementById('mappaConti').textContent };
  });
  ok('i tubi si misurano in metri, linea principale e linee dei settori, e vanno nei materiali',
    tubi.n === 3 && Math.abs(tubi.metri.principale - 12) < .1 && Math.abs(tubi.metri.settore - 15) < .1 &&
    tubi.principale >= 12 && tubi.principale <= 13 && tubi.linee >= 15 && tubi.linee <= 16 && /dalla mappa/.test(tubi.da), JSON.stringify(tubi));
  ok('gli irrigatori collegati prendono il settore della linea, e quelli rimasti fuori si contano',
    tubi.settori === '12211' && tubi.valvole === 2 && tubi.conti.includes('3 irrigatori non sono collegati'), JSON.stringify(tubi));
  // Spostato un irrigatore, il suo tubo lo segue.
  await pagM.click('[data-strumento=scegli]');
  await tiraM(await dove(20, 0), await dove(20, 2));
  const segue = await pagM.evaluate(() => metriTubi().settore);
  ok('spostato un irrigatore, il tubo lo segue e si accorcia', Math.abs(segue - 13) < .1, String(segue));

  // Il pozzetto, fissato dove i tubi ci sono già: la principale e la linea del settore lo seguono.
  await pagM.click('[data-strumento=pozzetto]');
  await clicM(15.1, 5.05);
  const pozzo = await pagM.evaluate(() => ({ n: mappa.pozzetti.length, legati: mappa.tubi.flatMap(t => t.punti).filter(p => p.poz === mappa.pozzetti[0].id).length }));
  await pagM.click('[data-strumento=scegli]');
  await tiraM(await dove(15, 5), await dove(13, 5));
  const pozzoMosso = await pagM.evaluate(() => metriTubi());
  ok('il pozzetto si fissa sul punto dei tubi, e spostandolo i tubi lo seguono',
    pozzo.n === 1 && pozzo.legati === 2 && Math.abs(pozzoMosso.principale - 10) < .15 && Math.abs(pozzoMosso.settore - 15) < .15,
    JSON.stringify([pozzo, pozzoMosso]));
  await pagM.keyboard.press('Delete');
  ok('tolto il pozzetto i tubi restano, e si può annullare', await pagM.evaluate(() => {
    const m = metriTubi().principale, tolto = !mappa.pozzetti.length; annullaMappa();
    return tolto && Math.abs(m - 10) < .15 && mappa.pozzetti.length === 1 && Math.abs(metriTubi().principale - m) < 1e-6; }));
  // Schermo intero e ritorno: la mappa cresce, e tornando la vista è quella di prima.
  const telaM = () => pagM.evaluate(() => { const r = document.getElementById('tela').getBoundingClientRect();
    return { w: r.width, h: r.height, fondo: r.bottom, s: vista.s, x: vista.x, y: vista.y, finestra: innerHeight }; });
  const ridotta = await telaM();
  await pagM.click('#mappaIntera'); await pagM.waitForTimeout(400);
  const grande = await telaM();
  await pagM.click('[data-strumento=tubo]'); await clicM(1, 9); await clicM(2, 9); await pagM.keyboard.press('Enter');
  const tuboGrande = await pagM.evaluate(() => { const p = mappa.tubi[mappa.tubi.length - 1].punti; const l = lunghezzaPunti(p); annullaMappa(); return l; });
  await pagM.click('#mappaIntera'); await pagM.waitForTimeout(400);
  const tornata = await telaM();
  ok('a schermo intero la mappa riempie la finestra, ci si lavora, e tornando la vista è quella di prima',
    ridotta.h < ridotta.finestra / 2 && grande.h > grande.finestra * .75 && grande.fondo <= grande.finestra && // Quanto cresce lo dice il lato che stringe: il disegno, intero prima, resta intero.
    Math.abs(grande.s / ridotta.s - Math.min(grande.w / 2000, grande.h / 1000) / Math.min(ridotta.w / 2000, ridotta.h / 1000)) < .01 && grande.s > ridotta.s &&
    Math.abs(tuboGrande - 1) < .1 && Math.abs(tornata.h - ridotta.h) < 1 && Math.abs(tornata.s / ridotta.s - 1) < .01 && Math.abs(tornata.x - ridotta.x) < 2,
    JSON.stringify([ridotta, grande, tornata, tuboGrande]));

  // Salvato e riaperto è lo stesso progetto; il disegno corretto e spostato in CAD tiene tutto al suo posto.
  const [scaricatoM] = await Promise.all([pagM.waitForEvent('download'), pagM.click('#save')]);
  const testoM = leggiFileI(await scaricatoM.path(), 'utf8');
  const primaM = await pagM.evaluate(() => JSON.stringify([mappa.irrigatori, mappa.tubi, mappa.pozzetti, progettoPerIlPreventivo().materiali]));
  await pagM.reload({ waitUntil: 'load' });
  await pagM.setInputFiles('#openFile', { name: 'm.json', mimeType: 'application/json', buffer: Buffer.from(testoM) });
  await pagM.waitForFunction(() => mappa.irrigatori.length === 5);
  ok('il progetto con la mappa, salvato e riaperto, torna com\'era, senza righe doppie',
    await pagM.evaluate(p => JSON.stringify([mappa.irrigatori, mappa.tubi, mappa.pozzetti, progettoPerIlPreventivo().materiali]) === p, primaM));
  ok('e l\'ufficio lo legge come prima', await pagU.evaluate(t => { const p = leggiProgettoIrrigazione(t);
    return p.settori.length === 2 && p.materiali.some(m => /linee dei settori/.test(m.descrizione)); }, testoM));
  // L'ala tirata sulla mappa: il nome dev'essere quello del listino, o il prezzo non si trova.
  const alaM = await pagM.evaluate(() => {
    mappa.tubi.push({ id: 900, tipo: 'ala', settore: 3, punti: [{ x: 0, y: 500 }, { x: 750, y: 500 }] });
    sincronizzaMappa();
    const p = progettoPerIlPreventivo(), m = p.materiali.find(x => /gocciolante/.test(x.descrizione)) || {};
    const out = { m, settori: p.settori.length, ugelli: catalogToText() };
    mappa.tubi.pop(); sincronizzaMappa();
    return out;
  });
  const alaU = await pagU.evaluate(([t, m]) => { const prima = IRRIGAZIONE.articoli;
    IRRIGAZIONE.articoli = ugelliCatalogoIrrigazione(t); const a = articoloIrrigazione(m); IRRIGAZIONE.articoli = prima; return a; }, [alaM.ugelli, alaM.m]);
  ok('l\'ala tirata sulla mappa va a metri, occupa il suo settore e in ufficio il listino la ritrova',
    alaM.settori === 3 && alaM.m.quantita === 8 && alaM.m.unita === 'm' && !!alaU && alaU.ala === true, JSON.stringify([alaM.m, alaU]));
  const x0 = await pagM.evaluate(() => mappa.irrigatori[0].x);
  await caricaDXF(giardino(0, true).replace('Prato\n90\n4\n70\n1\n10\n660000', 'Prato\n90\n4\n70\n1\n10\n659500'), 'giardino2.dxf');
  ok('caricato il disegno corretto, gli irrigatori restano dove erano nel giardino',
    await pagM.evaluate(x => Math.abs(mappa.irrigatori[0].x - x - 500) < 1 && mappa.irrigatori.length === 5, x0));
  const rifiuti = await pagM.evaluate(async () => { const out = [];
    for (const [n, t] of [['a.dwg', 'AC1032'], ['b.dxf', 'AC1032xx'], ['c.dxf', 'ciao\nmondo\n']]) { await caricaMappa(new File([t], n)); out.push(document.getElementById('mappaMsg').textContent); }
    return { out, resta: mappa.sfondo.nome }; });
  ok('un DWG o un file che non è un disegno si rifiuta dicendolo, e la mappa di prima resta',
    /DXF/.test(rifiuti.out[0]) && /DWG/.test(rifiuti.out[1]) && /non è un DXF/.test(rifiuti.out[2]) && rifiuti.resta === 'giardino2.dxf', JSON.stringify(rifiuti));
  ok('nessun errore JavaScript sulla mappa', erroriM.length === 0, erroriM.join(' | '));
  if (process.env.FOTO_MAPPA) await pagM.screenshot({ path: process.env.FOTO_MAPPA, fullPage: true });
  await pagM.close();
  // Una serie con un codice solo: ogni ugello la sua riga, o non si sa quanti ordinarne.
  // E un progetto salvato quando andavano per codice tiene quello che si era deciso.
  const perNome = await pagI.evaluate(async () => {
    const prima = { rows: rows.map(x => ({ ...x })), stato: statoMateriali, codici: catalog.map(x => x.codice) };
    const r = {};
    catalog.forEach(x => { if (x.serie === 'Hunter PS') x.codice = 'PSK'; if (x.serie === 'Hunter SRM') x.codice = 'SRMK'; });
    const srm = catalog.find(x => x.serie === 'Hunter SRM');
    rows = [
      { id: 1, settore: 1, serie: 'Hunter PS', modello: '12A', arco: '180°', qta: 3 },
      { id: 2, settore: 1, serie: 'Hunter PS', modello: '10A', arco: '180°', qta: 2 },
      { id: 3, settore: 2, serie: 'Hunter PS', modello: '12A', arco: '90°', qta: 1 },
      { id: 4, settore: 2, serie: 'Hunter SRM', modello: srm.modello, arco: srm.arco, qta: 4 },
    ];
    const conta = () => progettoPerIlPreventivo().materiali.filter(m => /^Ugello/.test(m.descrizione))
      .map(m => [m.descrizione.replace(/^Ugello Hunter /, ''), m.codice, m.quantita].join(' ')).join();
    statoMateriali = { mano: {}, tolti: [], aggiunti: [] };
    renderRows();
    r.divisi = conta().startsWith('PS 12A Verde PSK 4,PS 10A Rosso PSK 2,SRM') && conta().endsWith(' SRMK 4');
    // Il codice su una riga sola della serie vale per tutti i suoi modelli.
    catalog.forEach(x => { if (x.serie === 'Hunter PS') x.codice = ''; });
    catalog.filter(x => x.serie === 'Hunter PS' && x.modello === '12A').pop().codice = 'PSK';
    renderRows();
    r.dellaSerie = conta().startsWith('PS 12A Verde PSK 4,PS 10A Rosso PSK 2');
    // Tolto uno, l'altro resta.
    [...document.querySelectorAll('#materiali tr')].find(t => t.textContent.includes('PS 10A')).querySelector('[data-azione=togli]').click();
    r.togliUno = conta().startsWith('PS 12A Verde PSK 4,SRM');
    const riapri = async stato => {
      const d = { cliente: 'Riaperto ' + Math.random(), rows, conta: {}, statoMateriali: stato };
      const dt = new DataTransfer(); dt.items.add(new File([JSON.stringify(d)], 'p.json'));
      const f = document.getElementById('openFile'); f.files = dt.files; f.dispatchEvent(new Event('change'));
      for (let i = 0; i < 100 && document.getElementById('cliente').value !== d.cliente; i++) await new Promise(ok => setTimeout(ok, 20));
      await new Promise(ok => setTimeout(ok, 0));
    };
    // Il totale di due ugelli non si sa dividere; quello di uno solo resta suo.
    await riapri({ mano: { 'c:psk': 9, 'c:srmk': 7 }, tolti: [], aggiunti: [] });
    r.mano = conta().startsWith('PS 12A Verde PSK 4,PS 10A Rosso PSK 2,SRM') && conta().endsWith(' SRMK 7');
    await riapri({ mano: {}, tolti: ['c:psk'], aggiunti: [] });
    r.tolti = conta().startsWith('SRM') && conta().endsWith(' SRMK 4');
    catalog.forEach((x, i) => { x.codice = prima.codici[i]; });
    salvaCatalogo();
    rows = prima.rows; statoMateriali = prima.stato;
    renderRows();
    return r;
  });
  ok('nel tool ogni ugello ha la sua riga, anche con lo stesso codice del fornitore', perNome.divisi && perNome.dellaSerie && perNome.togliUno, JSON.stringify(perNome));
  ok('un progetto di prima, con gli ugelli per codice, tiene i tolti e la quantità di un ugello solo',
    perNome.mano && perNome.tolti, JSON.stringify(perNome));

  // ── IL CATALOGO COMUNE, NELLA CARTELLA ──
  // Con due PC in ufficio il catalogo nel browser erano due cataloghi. Adesso sta in
  // catalogo-irrigazione.json, nella cartella GiardinoApp: qui la cartella è una
  // cartella del browser, e «l'altro PC» scrive nel file direttamente.
  const comune = await pagI.evaluate(async () => {
    const r = {};
    const pausa = ms => new Promise(ok => setTimeout(ok, ms));
    const prima = { ugelli: catalogToText(), materiali: materialiToText(), rows: rows.map(x => ({ ...x })) };
    const radice = await navigator.storage.getDirectory();
    const dir = await radice.getDirectoryHandle('giro-catalogo-' + Date.now(), { create: true });
    const leggiFile = async () => JSON.parse(await (await (await dir.getFileHandle('catalogo-irrigazione.json')).getFile()).text());
    const scriviFile = async testo => { const w = await (await dir.getFileHandle('catalogo-irrigazione.json', { create: true })).createWritable(); await w.write(testo); await w.close(); };
    const stato = () => document.getElementById('statoCatalogo');
    // Il primo PC che si collega ci mette il suo catalogo.
    await usaCartellaCatalogo(dir);
    const primo = await leggiFile();
    r.creato = primo.tipo === 'catalogo-irrigazione' && primo.versione === 1 && primo.ugelli === catalogToText() &&
      primo.materiali === materialiToText() && stato().classList.contains('comune') && stato().textContent.includes('Catalogo comune');
    // Un pezzo aggiunto qui finisce nel file.
    document.getElementById('catText').value = catalogToText() + '\nProva;Comune Uno;Blu;90°;2;5;3,5;CU1';
    document.getElementById('catApply').click();
    await pausa(700);
    r.scritto = (await leggiFile()).ugelli.includes('CU1');
    // L'altro PC ne aggiunge un altro: tornando sulla finestra lo si ritrova.
    const altro = await leggiFile();
    altro.ugelli += '\nProva;Altro PC;Rosso;180°;2;6;4;AP1';
    altro.aggiornato = new Date(Date.now() + 1000).toISOString();
    await scriviFile(JSON.stringify(altro));
    window.dispatchEvent(new Event('focus'));
    await pausa(300);
    r.dallAltro = catalog.some(x => x.codice === 'AP1') && document.getElementById('catText').value.includes('AP1') &&
      document.getElementById('catMsg').textContent.includes('un altro PC');
    // Un catalogo che si sta scrivendo e non è ancora applicato non si butta.
    const altro2 = await leggiFile();
    altro2.ugelli += '\nProva;Altro PC Due;Rosso;360°;2;6;4;AP2';
    altro2.aggiornato = new Date(Date.now() + 2000).toISOString();
    await scriviFile(JSON.stringify(altro2));
    document.getElementById('catText').value += '\nProva;Sto scrivendo;Verde;90°;2;5;3;SS1';
    window.dispatchEvent(new Event('focus'));
    await pausa(300);
    r.nonButta = document.getElementById('catText').value.includes('SS1') && !catalog.some(x => x.codice === 'AP2');
    document.getElementById('catText').value = catalogToText();
    await rileggiCatalogoComune(false);
    r.poiArriva = catalog.some(x => x.codice === 'AP2');
    // Un progetto vecchio, col catalogo di allora, non cancella le voci di adesso:
    // entrano solo quelle che mancavano.
    const conProgetto = [{ serie: 'Prova', modello: 'Dal Progetto', colore: 'Nero', arco: '90°', pressione: '2', raggio: '4', q: 2, codice: 'DP1' }];
    window.__progetto = JSON.stringify({ cliente: 'Progetto vecchio', rows: [], catalog: conProgetto, conta: {} });
    return r;
  });
  await pagI.setInputFiles('#openFile', { name: 'vecchio2.json', mimeType: 'application/json',
    buffer: Buffer.from(await pagI.evaluate(() => window.__progetto)) });
  await pagI.waitForFunction(() => document.getElementById('cliente').value === 'Progetto vecchio');
  await pagI.waitForTimeout(700);
  Object.assign(comune, await pagI.evaluate(async () => {
    const r = {};
    const pausa = ms => new Promise(ok => setTimeout(ok, ms));
    const dir = CARTELLA_CATALOGO;
    const leggiFile = async () => JSON.parse(await (await (await dir.getFileHandle('catalogo-irrigazione.json')).getFile()).text());
    const f = await leggiFile();
    r.progetto = catalog.some(x => x.codice === 'AP1') && catalog.some(x => x.codice === 'CU1') && catalog.some(x => x.codice === 'DP1') &&
      f.ugelli.includes('AP1') && f.ugelli.includes('DP1');
    // Il secondo PC, col suo catalogo diverso: si usa il comune, e il suo si può scaricare.
    applyCatalog(catalogToText().replace(/\n[^\n]*CU1[^\n]*/, '') + '\nProva;Solo Qui;Giallo;90°;2;5;3;SQ1', 'cartella');
    await usaCartellaCatalogo(dir);
    r.secondo = catalog.some(x => x.codice === 'CU1') && !catalog.some(x => x.codice === 'SQ1') &&
      [...document.querySelectorAll('#catMsg button')].some(b => b.textContent.includes('Scarica quello di questo browser'));
    // Un file che c'è e non si legge non si sovrascrive, e lo dice.
    const radice = await navigator.storage.getDirectory();
    const rotta = await radice.getDirectoryHandle('giro-catalogo-rotto-' + Date.now(), { create: true });
    const w = await (await rotta.getFileHandle('catalogo-irrigazione.json', { create: true })).createWritable();
    await w.write('{"tipo":"catalogo-irr'); await w.close();
    await usaCartellaCatalogo(rotta);
    r.rottoDetto = document.getElementById('statoCatalogo').classList.contains('errore') &&
      document.getElementById('statoCatalogo').textContent.includes('non lo sovrascrivo');
    document.getElementById('catText').value = catalogToText() + '\nProva;Dopo Rotto;Blu;90°;2;5;3;DR1';
    document.getElementById('catApply').click();
    await pausa(700);
    r.rottoIntatto = (await (await (await rotta.getFileHandle('catalogo-irrigazione.json')).getFile()).text()) === '{"tipo":"catalogo-irr';
    // Rimesso com'era, per il resto del giro.
    CARTELLA_CATALOGO = null; CATALOGO_BLOCCATO = '';
    return r;
  }));
  ok('il primo PC che collega la cartella ci mette il suo catalogo, e in alto lo dice', comune.creato, JSON.stringify(comune));
  ok('un pezzo aggiunto nel tool finisce nel catalogo comune', comune.scritto, JSON.stringify(comune));
  ok('quello che aggiunge l\'altro PC si ritrova tornando sulla finestra', comune.dallAltro, JSON.stringify(comune));
  ok('ma non sopra un catalogo che si sta scrivendo e non è ancora applicato',
    comune.nonButta && comune.poiArriva, JSON.stringify(comune));
  ok('aprire un progetto vecchio non cancella le voci del catalogo: entrano solo quelle che mancavano',
    comune.progetto, JSON.stringify(comune));
  ok('un PC col catalogo diverso usa quello comune, e il suo si può scaricare', comune.secondo, JSON.stringify(comune));
  ok('un catalogo comune che non si legge non si sovrascrive, e lo dice', comune.rottoDetto && comune.rottoIntatto,
    JSON.stringify(comune));

  ok('nessun errore JavaScript nel tool dei settori', erroriI.length === 0, erroriI.join(' | '));
  await pagI.close();

  // L'ufficio: il listino dell'irrigazione e il progetto nel preventivo.
  const irrUff = await pagU.evaluate(async ({ testo, vecchioTesto }) => {
    const prima = PREVENTIVO, conferma = window.confirm;
    const r = {};
    // Il listino del fornitore come esce da Excel, con un prezzo «1.234,50».
    await importaListinoIrrigazione(new File([
      'Codice;Descrizione;Unità;Prezzo\n' +
      'PROS-04;Corpo Pro-Spray 10 cm;n;4,20\n' +
      'MP2000-90;Ugello MP2000 90-210;n;6,10\n' +
      'PGV-101;Elettrovalvola PGV 1";n;28,00\n' +
      'X-CORE-4;Centralina X-Core 4;n;1.234,50\n' +
      'PE25;Tubo PE 25;m;0,90\n'], 'listino.csv'));
    r.importato = IRRIGAZIONE.articoli.length === 5 && articoloIrrigazione({ codice: 'x-core-4' }).costo === 1234.5 &&
      JSON.parse(await leggiTesto(CARTELLA, FILE_LISTINO_IRRIGAZIONE)).articoli.length === 5;
    // Un listino nuovo aggiorna i prezzi e aggiunge, non raddoppia.
    await importaListinoIrrigazione(new File(['PGV-101;Elettrovalvola PGV 1";n;30\nPZ-RECT;Pozzetto;n;15'], 'nuovo.csv'));
    r.aggiornato = IRRIGAZIONE.articoli.length === 6 && articoloIrrigazione({ codice: 'PGV-101' }).costo === 30;
    IRRIGAZIONE.ricarico = 30; IRRIGAZIONE_DA_SALVARE = true;
    await salvaListinoIrrigazione();
    await ricarica();
    r.riletto = IRRIGAZIONE.ricarico === 30 && IRRIGAZIONE.articoli.length === 6;

    // Il progetto nel preventivo.
    const rilievo = leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-irr', revisione: 1, origine: 'ufficio',
      creato: '2026-11-12T08:00:00Z', cliente: { nome: 'Rossi Irrigazione' }, disegno: true, lavorazioni: [
        { id: 'l1', genere: 'manodopera', nome: 'Pulizia', ore: 2 }] });
    const d = costruisciPreventivo(rilievo, null);
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    await importaProgettoIrrigazione(new File([testo], 'irrigazione_Rossi_Irrigazione.json'));
    const i = d.righe.findIndex(x => x.irrigazione);
    const riga = d.righe[i];
    const comp = k => riga.componenti.find(c => c.codice === k) || {};
    r.riga = i >= 0 && riga.unita === 'a corpo' && /5 settori/.test(riga.descrizione);
    // Prezzo d'acquisto più il ricarico; quello che il listino non ha è un buco.
    r.prezzi = comp('PGV-101').prezzo === 39 && comp('PGV-101').quantita === 7 && comp('PROS-04').prezzo === 5.46 &&
      comp('PE25').quantita === 1200 && comp('PGP-ADJ').prezzo === '' && /non nel listino/.test(comp('PGP-ADJ').calcolo);
    r.dice = /acquisto/.test(comp('PGV-101').calcolo) && /\+ 30%/.test(comp('PGV-101').calcolo);
    // Il prezzo a corpo è una proposta: la somma, da confermare.
    r.proposto = riga.proposto && riga.prezzo === sommaComponenti(riga.componenti).totale;
    // Le ore si scrivono qui, e fanno le mezze giornate.
    const mano = riga.componenti.find(c => c.chiave === CHIAVE_MANODOPERA_IRRIGAZIONE);
    mano.quantita = 14;
    r.mezze = mezzePreventivo(d).ore === 16 && mezzePreventivo(d).mezze === 2;
    // Deciso in ufficio: un prezzo, un componente tolto, il ricarico della riga.
    comp('PROS-04').prezzo = 5; comp('PROS-04').prezzoMano = true;
    window.confirm = () => true;
    togliComponente(i, riga.componenti.findIndex(c => c.codice === 'PZ-RECT'));
    disegnaPreventivo();
    const jValvola = riga.componenti.findIndex(c => c.codice === 'PGV-101');
    modificaRicaricoRiga(i, '50');
    r.ricarico = comp('PGV-101').prezzo === 45 && comp('PROS-04').prezzo === 5;
    // Mentre si scrive il ricarico, i prezzi cambiano nelle loro caselle e il
    // calcolo lo dice: prima cambiava solo la somma, e sembrava non fare niente.
    r.ricaricoVisto = document.getElementById('prezzo-comp-' + i + '-' + jValvola).value === '45' &&
      /\+ 50%/.test(document.getElementById('calc-comp-' + i + '-' + jValvola).textContent) &&
      document.getElementById('ricarico-avviso-' + i).textContent === '';
    // Senza prezzi d'acquisto il ricarico non ha su cosa lavorare, e lo dice.
    r.senzaCosti = /nessun materiale ha un prezzo d'acquisto/.test(avvisoRicarico({ componenti: [
      { irrigazione: true, costo: '' }, { chiave: CHIAVE_MANODOPERA_IRRIGAZIONE }] })) &&
      /scritti a mano/.test(avvisoRicarico({ componenti: [{ irrigazione: true, costo: 3, prezzoMano: true }] })) &&
      avvisoRicarico({ componenti: [{ irrigazione: true, costo: 3 }, { irrigazione: true, costo: '' }] }) === '';
    // Il progetto corretto: 6 valvole invece di 5. Stesso id, stessa riga.
    const corretto = JSON.parse(testo);
    corretto.materiali.find(m => m.codice === 'PGV-101').quantita = 6;
    await importaProgettoIrrigazione(new File([JSON.stringify(corretto)], 'irrigazione_Rossi_Irrigazione.json'));
    const riga2 = d.righe.find(x => x.irrigazione);
    const comp2 = k => riga2.componenti.find(c => c.codice === k) || {};
    r.reimport = d.righe.filter(x => x.irrigazione).length === 1 && comp2('PGV-101').quantita === 6 &&
      comp2('PROS-04').prezzo === 5 && !comp2('PZ-RECT').codice && riga2.irrigazione.ricarico === 50 &&
      riga2.componenti.find(c => c.chiave === CHIAVE_MANODOPERA_IRRIGAZIONE).quantita === 14;
    // La scheda di cantiere: i settori con i loro irrigatori, e niente prezzi.
    const scheda = costruisciSchedaCantiere(d);
    r.scheda = scheda.includes('Settore 1') && scheda.includes('4 × Hunter Rotator MP2000 Nero 90°') &&
      scheda.includes('Elettrovalvola 1') && !scheda.includes('€') && !scheda.includes('acquisto');
    // Al cliente va la riga a corpo, non i codici né i prezzi d'acquisto.
    const foglio = costruisciFoglioPreventivo(d);
    r.foglio = foglio.includes('impianto di irrigazione automatico') && !foglio.includes('PGV-101') && !foglio.includes('acquisto');
    // Il listino dice cosa manca, e lo si mette con un clic.
    vaiA('listino');
    r.mancanti = document.getElementById('listino-irrigazione').textContent.includes('Nei preventivi e non in listino') &&
      document.getElementById('listino-irrigazione').textContent.includes('Rotore PGP-ADJ');
    // Un progetto salvato col tool di prima si rifiuta dicendo cosa fare.
    let errore = '';
    const avvisaPrima = window.avvisa;
    window.avvisa = (t) => { errore = t; };
    vaiA('preventivo');
    // Ugelli diversi con lo stesso codice: una riga ciascuno anche qui, e di un preventivo
    // di prima, che li aveva insieme, restano il prezzo e i tolti.
    const serie = { id: 's', cliente: '', salvato: '', settori: [], materiali: ['A', 'B'].map((x, i) =>
      ({ codice: 'KS', descrizione: 'Ugello Serie ' + x, unita: 'n', quantita: 3 + i, calcolo: 'dalla distinta' }))
      .concat([{ codice: 'KU', descrizione: 'Ugello Uno', unita: 'n', quantita: 2, calcolo: '' }]) };
    const diPrima = { componenti: [
      { chiave: 'irr:c:ks', irrigazione: true, codice: 'KS', voce: 'Ugello Serie A', quantita: 12, quantitaMano: true, prezzo: 5, prezzoMano: true },
      { chiave: 'irr:c:ku', irrigazione: true, codice: 'KU', voce: 'Ugello Uno', quantita: 8, quantitaMano: true, prezzo: '', prezzoMano: false }] };
    const ug = x => x.componenti.filter(c => c.irrigazione).map(c => [c.voce, c.quantita, c.prezzoMano ? c.prezzo : ''].join(' ')).join();
    r.serie = ug(rigaIrrigazione(serie)) === 'Ugello Serie A 3 ,Ugello Serie B 4 ,Ugello Uno 2 ' &&
      ug(rigaIrrigazione(serie, diPrima)) === 'Ugello Serie A 3 5,Ugello Serie B 4 5,Ugello Uno 8 ' &&
      ug(rigaIrrigazione(serie, { ...diPrima, tolti: ['irr:c:ks'] })) === 'Ugello Uno 8 ';
    r.serieDetto = ug(rigaIrrigazione(serie, diPrima));
    await importaProgettoIrrigazione(new File([vecchioTesto], 'vecchio.json'));
    r.vecchio = /salvalo di nuovo/.test(errore) && d.righe.filter(x => x.irrigazione).length === 1;
    await importaProgettoIrrigazione(new File([JSON.stringify({ ...JSON.parse(testo), versione: 2 })], 'futuro.json'));
    r.futuro = /versione 2/.test(errore);
    // Il progetto di un altro cliente si chiede.
    let chiesto = '';
    window.confirm = t => { chiesto = t; return false; };
    await importaProgettoIrrigazione(new File([JSON.stringify({ ...JSON.parse(testo), id: 'altro', cliente: 'Bianchi' })], 'b.json'));
    r.altroCliente = /Bianchi/.test(chiesto) && d.righe.filter(x => x.irrigazione).length === 1;
    window.avvisa = avvisaPrima;
    // Un listino dell'irrigazione che non si legge non si riscrive.
    await scriviTesto(CARTELLA, FILE_LISTINO_IRRIGAZIONE, '{"tipo":"listino-irr');
    await ricarica();
    r.nonLetto = NON_LETTI.has(FILE_LISTINO_IRRIGAZIONE) && !(await salvaListinoIrrigazione()) &&
      (await leggiTesto(CARTELLA, FILE_LISTINO_IRRIGAZIONE)) === '{"tipo":"listino-irr';
    await CARTELLA.removeEntry(FILE_LISTINO_IRRIGAZIONE);
    window.confirm = conferma;
    await ricarica();
    PREVENTIVO = prima;
    vaiA('preventivi');
    return r;
  }, { testo: progettoTesto, vecchioTesto: JSON.stringify({ cliente: 'Vecchio', rows: [], catalog: [] }) });
  ok('il listino del fornitore si importa da CSV, con «1.234,50», e il file si scrive', irrUff.importato, JSON.stringify(irrUff));
  ok('un listino nuovo aggiorna i prezzi e aggiunge gli articoli, e il ricarico resta rileggendo',
    irrUff.aggiornato && irrUff.riletto, JSON.stringify(irrUff));
  ok('il progetto diventa una voce a corpo dell\'impianto, coi settori nella descrizione', irrUff.riga, JSON.stringify(irrUff));
  ok('i materiali hanno il prezzo d\'acquisto più il ricarico, trovati per codice; quello che manca è un buco',
    irrUff.prezzi && irrUff.dice, JSON.stringify(irrUff));
  ok('il prezzo a corpo è la somma proposta, e le ore scritte qui fanno le mezze giornate',
    irrUff.proposto && irrUff.mezze, JSON.stringify(irrUff));
  ok('il ricarico della riga cambia i prezzi, non quello scritto a mano', irrUff.ricarico, JSON.stringify(irrUff));
  ok('scrivendo il ricarico i prezzi dei materiali cambiano nelle loro caselle', irrUff.ricaricoVisto, JSON.stringify(irrUff));
  ok('senza prezzi d\'acquisto il ricarico dice che non ha su cosa lavorare', irrUff.senzaCosti, JSON.stringify(irrUff));
  ok('il progetto corretto aggiorna la stessa riga: quantità nuove, e restano prezzo, tolti, ricarico e ore',
    irrUff.reimport, JSON.stringify(irrUff));
  ok('nel preventivo gli ugelli con lo stesso codice restano divisi, e quello deciso prima resta',
    irrUff.serie, JSON.stringify(irrUff));
  ok('la scheda di cantiere dice cosa va su quale settore, senza prezzi', irrUff.scheda, JSON.stringify(irrUff));
  ok('al cliente va la voce a corpo, senza codici né prezzi d\'acquisto', irrUff.foglio, JSON.stringify(irrUff));
  ok('il listino dice quali articoli dei preventivi non ci sono', irrUff.mancanti, JSON.stringify(irrUff));
  ok('un progetto del tool di prima o di una versione futura si rifiuta dicendo cosa fare',
    irrUff.vecchio && irrUff.futuro, JSON.stringify(irrUff));
  ok('il progetto di un altro cliente si chiede prima di usarlo', irrUff.altroCliente, JSON.stringify(irrUff));
  ok('un listino dell\'irrigazione che non si legge non si riscrive', irrUff.nonLetto, JSON.stringify(irrUff));

  // ── IL CATALOGO DEL TOOL NEL LISTINO DELL'UFFICIO ──
  // Una tabella sola per i pezzi: quelli del catalogo del tool e i prezzi del
  // fornitore. Un pezzo con una categoria va anche nel catalogo, e il catalogo si
  // rilegge e si cambia riga per riga: quello che il tool ci ha scritto nel
  // frattempo resta.
  const catUff = await pagU.evaluate(async rapportino => {
    const r = {};
    const conferma = window.confirm, avvisaPrima = window.avvisa;
    let avviso = '';
    window.avvisa = t => { avviso = t; };
    window.confirm = () => true;
    const FILE = FILE_CATALOGO_IRRIGAZIONE;
    const leggiCat = async () => JSON.parse(await leggiTesto(CARTELLA, FILE));
    // Il catalogo come lo scriveva il tool fino a ieri: sei colonne, senza categoria.
    await scriviTesto(CARTELLA, FILE, JSON.stringify({ tipo: 'catalogo-irrigazione', versione: 1, aggiornato: '2026-12-10T08:00:00Z',
      ugelli: 'Serie;Modello;Colore;Arco;Pressione;Raggio;Portata;Codice\nHunter Rotator;MP2000;Nero;90°;2,8;4,5;1,2;MP2000-90\n' +
        'Hunter Rotator;MP2000;Nero;180°;2,8;5;2,9;\nHunter Rotator;MP3000;Verde;210°;2,8;5;3,4;\nHunter PS;PS-10;;90°;2;3;2,5;\nHunter PS;PS-12;;180°;2;3;5;\n' +
        'Rain;R1;;90°;2;3;1;R1-Q\nRain;R1;;180°;2;3;2;R1-H\nRain;R2;;90°;2;3;1;\nRack A1;4;Rosso;;3;4;2;RK\nRack A1;6;Rosso;;3,5;4;2;RK\nRack A2;4;Rosso;;3;4;2;RK\nRack A3;4;Rosso;;3;4;2;rk\nRack B1;4;Blu;;3;4;2;\nRack B1;6;Oro;;4;5;3;\nRack C1;4;Verde;;3;4;2;\nRack C1;6;Giallo;;3;4;2;\nCorpo X;4;;;3;4;2;\n' +
        'Ala gocciolante;Standard;;in linea;;;0;ALA-16',
      materiali: 'Codice;Descrizione;Unità;Per;Ogni;Quanti\nPGV-101;Elettrovalvola 1";n;settore;1;1\n;Centralina;n;;;\n' +
        ';Sensore pioggia;n;;;\nRT-1;Raccordo a T;n;irrigatore-1;1;1\n;Filtro a Y;n;;;\n;Valvola di sfiato;n;;;\n;Rack B1 4 Blu;n;;;\n;Corpo X;n;;;' }));
    await importaListinoIrrigazione(new File(['PGV-101;Elettrovalvola PGV 1";n;28\nPE25;Tubo PE 25;m;0,90\nMP2000-90;Ugello;n;6,10\nHU-9;Filtro;n;9'], 'l.csv'));
    // Prezzati quando in listino andavano per modello e colore.
    ['4 Verde', '6 Giallo'].forEach((x, i) => IRRIGAZIONE.articoli.push({ codice: '', descrizione: 'Ugello Rack C1 ' + x, unita: 'n', costo: 7 + i }));
    IRRIGAZIONE.ricarico = 30; IRRIGAZIONE_DA_SALVARE = true;
    await salvaListinoIrrigazione();
    await ricarica();
    vaiA('listino');
    const riga = k => IRRIGAZIONE.articoli.find(a => (a.codice || a.descrizione) === k);
    const indice = k => IRRIGAZIONE.articoli.indexOf(riga(k));
    const tr = k => document.querySelector('#articoli-irrigazione tr[data-riga="' + indice(k) + '"]');
    // Il pezzo del listino prende il nome e la regola dal catalogo; quello solo nel
    // catalogo arriva senza prezzo; l'ugello col codice è un Irrigatore, e si cambia nel tool.
    r.unita = riga('PGV-101').costo === 28 && riga('PGV-101').descrizione === 'Elettrovalvola 1"' &&
      /per settore/.test(tr('PGV-101').textContent) && riga('Centralina').costo === '' && riga('RT-1').inCatalogo &&
      riga('MP2000-90').ugello && riga('MP2000-90').costo === 6.1 && riga('MP2000-90').descrizione === 'Hunter Rotator' &&
      tr('MP2000-90').querySelector('input[aria-label="codice"]') && !tr('MP2000-90').querySelector('input[aria-label="descrizione"]') && !tr('MP2000-90').querySelector('button') &&
      tr('MP2000-90').textContent.includes('Irrigatori') &&
      IRRIGAZIONE.articoli.filter(a => /Hunter PS/.test(a.descrizione)).length === 1 && IRRIGAZIONE.articoli.filter(a => /Rotator|MP\d000/.test(a.descrizione)).length === 1;
    r.ala = riga('ALA-16').descrizione === 'Ala gocciolante' && riga('ALA-16').unita === 'm' && /Tubi/.test(tr('ALA-16').textContent) &&
      !/ugello/i.test(tr('ALA-16').textContent);
    // Più serie con un codice solo: tutte in tabella, un prezzo per tutti. Quello già
    // scritto fra i materiali senza «Ugello» davanti è lo stesso, e non si raddoppia.
    const rack = () => IRRIGAZIONE.articoli.filter(a => /^rk$/i.test(a.codice));
    r.serie = rack().map(a => a.descrizione).join() === 'Rack A1,Rack A2,Rack A3' &&
      IRRIGAZIONE.articoli.filter(a => /Rack B1/.test(a.descrizione)).length === 1 && riga('Rack B1').sotto === 'Ugelli' &&
      /9 serie di ugelli/.test(document.getElementById('catalogo-arrivato').textContent);
    // Due modelli prezzati diversi: uno è il prezzo della serie, l'altro resta da guardare. E
    // il progetto, che dice modello e colore, trova il prezzo della serie.
    r.dalColore = riga('Rack C1').costo === 7 && riga('Ugello Rack C1 6 Giallo').costo === 8 && !riga('Ugello Rack C1 4 Verde') &&
      articoloIrrigazione({ codice: '', descrizione: 'Ugello Rack C1 4 Verde' }) === riga('Rack C1') &&
      articoloIrrigazione({ codice: '', descrizione: 'Ugello Hunter Rotator MP3000 Verde' }) === riga('MP2000-90');
    // Una serie con due codici sono due prezzi: resta divisa, e il modello che il codice non
    // ce l'ha non ne prende uno a caso.
    r.divisa = riga('R1-Q').descrizione === 'Rain R1 90°' && riga('R1-H').descrizione === 'Rain R1 180°' && riga('Rain R2').ugello &&
      articoloIrrigazione({ codice: '', descrizione: 'Ugello Rain R2' }) === riga('Rain R2') &&
      articoloIrrigazione({ codice: '', descrizione: 'Ugello Rain R1' }) === null;
    // Il corpo e la serie dei suoi ugelli con lo stesso nome restano due articoli.
    r.omonimo = !riga('Corpo X').ugello && riga('Corpo X').inCatalogo && riga('Ugello Corpo X').ugello;
    const ultimo = IRRIGAZIONE.articoli.indexOf(rack()[2]);
    modificaArticoloIrrigazione(ultimo, 'costo', '2');
    r.serieInsieme = rack().every(a => a.costo === 2) && tr('RK').querySelector('input.prezzo').value === '2';
    // Un ugello senza codice si prezza qui.
    modificaArticoloIrrigazione(indice('Hunter PS'), 'costo', '4');
    // Il prezzo per il cliente: acquisto più il ricarico, uno per tutti, e segue mentre si scrive.
    r.ricaricato = document.getElementById('ricaricato-irr-' + indice('PGV-101')).textContent === formattaEuro(36.4);
    modificaRicaricoIrrigazione('50');
    modificaArticoloIrrigazione(indice('PE25'), 'costo', '1');
    r.segue = document.getElementById('ricaricato-irr-' + indice('PGV-101')).textContent === formattaEuro(42) &&
      document.getElementById('ricaricato-irr-' + indice('PE25')).textContent === formattaEuro(1.5);
    // Le modifiche: una categoria a un pezzo del fornitore, un codice e un prezzo a
    // uno del catalogo, un giunto nuovo, un irrigatore da completare nel tool, uno tolto.
    modificaArticoloIrrigazione(indice('PE25'), 'categoria', 'Tubi');
    const jc = indice('Centralina');
    modificaArticoloIrrigazione(jc, 'costo', '120');
    modificaArticoloIrrigazione(jc, 'codice', 'XC-4');
    modificaArticoloIrrigazione(jc, 'categoria', 'Pozzetto');
    aggiungiArticoloIrrigazione();
    modificaArticoloIrrigazione(0, 'codice', 'GN-1');
    modificaArticoloIrrigazione(0, 'descrizione', 'Giunto 25');
    modificaArticoloIrrigazione(0, 'categoria', 'Raccorderia');
    modificaArticoloIrrigazione(0, 'costo', '1,5');
    aggiungiArticoloIrrigazione();
    modificaArticoloIrrigazione(0, 'codice', 'I-25');
    modificaArticoloIrrigazione(0, 'descrizione', 'Irrigatore I-25');
    const spunta = () => document.querySelector('#articoli-irrigazione tr[data-riga="0"] .da-completare-irr');
    const nascostaPrima = spunta().style.display === 'none';
    modificaArticoloIrrigazione(0, 'categoria', 'Irrigatori');
    r.spunta = nascostaPrima && spunta().style.display === '';
    modificaArticoloIrrigazione(0, 'daCompletare', true);
    togliArticoloIrrigazione(indice('Sensore pioggia'));
    // Un pezzo del catalogo di prima, senza categoria: corretto qui, non esce dal tool.
    modificaArticoloIrrigazione(indice('Filtro a Y'), 'unita', 'pz');
    modificaArticoloIrrigazione(indice('Valvola di sfiato'), 'categoria', 'Raccorderia');
    // Una regola non si toglie dall'ufficio: il pezzo resta nel catalogo, perde il prezzo.
    togliArticoloIrrigazione(indice('PGV-101'));
    r.regolaResta = riga('PGV-101') && riga('PGV-101').costo === '';
    // Intanto il tool scrive nel catalogo: un ugello e un pozzetto.
    const intanto = await leggiCat();
    intanto.ugelli += '\nNuovo;U2;;90°;2;3;1;U2X';
    // E dà il codice a un ugello che qui era già prezzato.
    intanto.ugelli = intanto.ugelli.replace(/(Hunter PS;PS-1\d;.*);$/gm, '$1;PS10');
    intanto.materiali += '\n;Pozzetto;n;settore;3;1';
    intanto.aggiornato = '2026-12-10T09:00:00Z';
    await scriviTesto(CARTELLA, FILE, JSON.stringify(intanto));
    // Una rilettura della cartella prima di Salva non porta via niente.
    await ricarica();
    r.restaDaSalvare = riga('GN-1') && riga('XC-4') && riga('PE25').categoria === 'Tubi' && IRRIGAZIONE_DA_SALVARE &&
      !riga('Centralina') && !riga('Sensore pioggia') && riga('Valvola di sfiato').categoria === 'Raccorderia';
    r.salvato = await salvaListinoIrrigazione();
    const cat = await leggiCat();
    const mat = materialiCatalogoIrrigazione(cat.materiali);
    const m = k => mat.find(x => (x.codice || x.descrizione) === k);
    r.catalogo = cat.materiali.startsWith('Codice;Descrizione;Unità;Per;Ogni;Quanti;Categoria\n') &&
      m('PE25') && m('PE25').categoria === 'Tubi' && m('XC-4') && m('XC-4').categoria === 'Pozzetto' && !m('Centralina') &&
      m('GN-1').categoria === 'Raccorderia' && m('GN-1').descrizione === 'Giunto 25' && !m('Sensore pioggia') && !m('I-25') &&
      m('PGV-101').per === 'settore' && m('RT-1').per === 'irrigatore-1' && m('Pozzetto') && cat.ugelli.includes('U2X') &&
      m('Filtro a Y') && m('Filtro a Y').unita === 'pz' && m('Valvola di sfiato').categoria === 'Raccorderia' &&
      cat.daCompletare.length === 1 && cat.daCompletare[0].codice === 'I-25' && cat.aggiornato !== '2026-12-10T09:00:00Z';
    // Nel listino vanno i prezzi; i pezzi del catalogo senza prezzo non ci servono.
    const listino = JSON.parse(await leggiTesto(CARTELLA, FILE_LISTINO_IRRIGAZIONE)).articoli;
    const l = k => listino.find(a => a.codice === k);
    r.listino = l('XC-4').costo === 120 && l('GN-1').costo === 1.5 && l('PE25').costo === 1 && !l('RT-1') && !l('PGV-101') &&
      !listino.some(a => a.descrizione === 'Pozzetto') && !IRRIGAZIONE_DA_SALVARE;
    // Riletto, tutto torna dalla cartella.
    await ricarica();
    vaiA('listino');
    r.riletto = riga('PE25').categoria === 'Tubi' && riga('GN-1').costo === 1.5 && riga('I-25').daCompletare &&
      riga('Pozzetto').regola === 'per settore' && riga('U2X') && riga('U2X').ugello;
    // I pezzi per il telefono: quelli del catalogo, col prezzo già ricaricato (50%) e
    // senza quello d'acquisto; uguali non si riscrivono.
    const perTel = await leggiTesto(CARTELLA, FILE_PEZZI);
    const pz = leggiPezzi(perTel).pezzi, z = k => pz.find(x => (x.codice || x.nome) === k);
    r.perTelefono = z('GN-1').prezzo === 2.25 && z('GN-1').categoria === 'Raccorderia' && z('PE25').prezzo === 1.5 && z('PE25').unita === 'm' &&
      z('RT-1').prezzo === '' && z('MP2000-90').categoria === 'Irrigatori' && z('MP2000-90').sotto === 'Ugelli' &&
      z('MP2000-90').nome === 'Hunter Rotator' && z('MP2000-90').prezzo === 9.15 && z('GN-1').sotto === '' && z('I-25') && !z('HU-9') &&
      !/costo|ricarico/.test(perTel);
    r.serieTelefono = pz.filter(x => /^Rack A/.test(x.nome) && x.sotto === 'Ugelli' && x.prezzo === 3).length === 3 &&
      listino.filter(a => /^rk$/i.test(a.codice)).length === 1 && rack().length === 3 && rack().every(a => a.costo === 2);
    r.nomiTelefono = z('ALA-16').nome === 'Ala gocciolante' && z('ALA-16').categoria === 'Tubi' && z('ALA-16').sotto === '' &&
      riga('R1-Q').descrizione === 'Rain R1 90°' && riga('R1-H').descrizione === 'Rain R1 180°' && !z('R1-Q') && !z('R1-H') &&
      pz.filter(x => /^Rain/.test(x.nome)).map(x => x.nome + '|' + x.codice + '|' + x.sotto).join() === 'Rain||Ugelli' && !pz.some(x => /°/.test(x.nome)) && !pz.some(x => /^Ugello/.test(x.nome) && x.nome !== 'Ugello Corpo X');
    await ricarica();
    r.nonRiscritto = (await leggiTesto(CARTELLA, FILE_PEZZI)) === perTel;
    // Il conto di un rapportino coi pezzi: per codice, e per nome solo chi il codice non ce l'ha.
    modificaRicaricoIrrigazione('30');
    modificaArticoloIrrigazione(indice('RT-1'), 'costo', '2');
    const docP = { ...rapportino, righe: rapportino.righe.concat({ chiave: 'x9', voceID: '', voce: 'Giunto 25', quantita: 1, unita: 'n', prezzo: null, pezzo: true, codice: 'ALTRO' }) };
    const conto = costruisciConteggio(docP, null);
    const c = k => conto.find(x => x.pezzo && x.codice === k);
    r.conto = c('GN-1').prezzo === 1.95 && c('GN-1').quantita === 4 && !c('GN-1').manuale && c('PE25').prezzo === 1.3 && c('PE25').unita === 'm' &&
      c('NV').prezzo === '' && c('ALTRO').prezzo === '' && c('GN-1').voce === 'Giunto 25' && voceConProdotto(c('GN-1')) === 'Giunto 25 — GN-1';
    // Un prezzo deciso in ufficio resta anche se il rapportino torna corretto.
    c('GN-1').prezzo = 3; c('GN-1').manuale = true;
    r.contoManuale = costruisciConteggio(docP, conto).find(x => x.codice === 'GN-1').prezzo === 3;
    // Il prezzo segue l'ugello che ha avuto il codice dopo; uno senza codice si trova per nome.
    r.segueCodice = riga('PS10').costo === 4 && !riga('Hunter PS');
    const ps = riga('PS10');
    ps.codice = '';
    r.perNome = ['Hunter PS', 'Hunter PS PS-10'].every(voce => pezzoDellaRiga({ voce, codice: '' }, pezziColPrezzo())?.prezzo === 5.2);
    ps.codice = 'PS10';
    // La serie con due codici sul telefono è una riga sola: il prezzo c'è solo se è uno, e
    // un rapportino di prima, col codice, trova ancora il suo.
    const docR = { ...rapportino, righe: ['', 'R1-H'].map((codice, i) => ({ chiave: 'r' + i, voceID: '', voce: 'Rain', quantita: 1, unita: 'n', prezzo: null, pezzo: true, codice })) };
    const prezziR = (q, h, r2 = q) => { riga('R1-Q').costo = q; riga('R1-H').costo = h; riga('Rain R2').costo = r2;
      return costruisciConteggio(docR, null).filter(x => x.pezzo).map(x => x.prezzo).join('|'); };
    const costiR = ['R1-Q', 'R1-H', 'Rain R2'].map(k => riga(k).costo);
    r.serieRaccolta = [prezziR(10, 10), prezziR(10, 20), prezziR(10, '')];
    prezziR(...costiR);
    // Senza ricarico niente prezzo: sarebbe quello d'acquisto. Lo zero scritto sì.
    disegnaListino();
    modificaRicaricoIrrigazione('');
    r.senzaRicarico = costruisciConteggio(docP, null).find(x => x.codice === 'GN-1').prezzo === '' &&
      document.getElementById('senza-ricarico').style.display === 'block';
    modificaRicaricoIrrigazione('0');
    r.ricaricoZero = costruisciConteggio(docP, null).find(x => x.codice === 'GN-1').prezzo === 1.5 &&
      document.getElementById('senza-ricarico').style.display === 'none';
    // Con modifiche da salvare l'elenco del telefono aspetta il Salva.
    await ricarica();
    r.aspetta = (await leggiTesto(CARTELLA, FILE_PEZZI)) === perTel;
    modificaRicaricoIrrigazione('50');
    modificaArticoloIrrigazione(indice('RT-1'), 'costo', '');
    await salvaListinoIrrigazione();
    // Le categorie filtrano senza ridisegnare, e la ricerca vale insieme.
    filtraCategoriaIrrigazione('Tubi');
    const visibili = () => [...document.querySelectorAll('#articoli-irrigazione tr[data-riga]')].filter(x => x.style.display !== 'none')
      .map(x => IRRIGAZIONE.articoli[x.dataset.riga].codice || IRRIGAZIONE.articoli[x.dataset.riga].descrizione);
    r.filtro = JSON.stringify(visibili().sort()) === '["ALA-16","PE25"]' &&
      document.querySelector('.filtri-irrigazione button[data-categoria="Tubi"]').getAttribute('aria-pressed') === 'true';
    filtraCategoriaIrrigazione('Pozzetto');
    cercaArticoliIrrigazione('xc');
    r.cerca = JSON.stringify(visibili()) === '["XC-4"]';
    cercaArticoliIrrigazione(''); filtraCategoriaIrrigazione('');
    // Tolta la categoria, il pezzo esce dal catalogo e resta in listino col suo prezzo.
    modificaArticoloIrrigazione(indice('GN-1'), 'categoria', '');
    await salvaListinoIrrigazione();
    r.tolta = !materialiCatalogoIrrigazione((await leggiCat()).materiali).some(x => x.codice === 'GN-1') &&
      riga('GN-1') && riga('GN-1').costo === 1.5 && !riga('GN-1').inCatalogo;
    // Un articolo che col catalogo non c'entra, corretto qui, non riscrive il catalogo.
    const primaDi = (await leggiCat()).aggiornato;
    modificaArticoloIrrigazione(indice('HU-9'), 'descrizione', 'Filtro a rete');
    await salvaListinoIrrigazione();
    r.nonRiscrive = (await leggiCat()).aggiornato === primaDi && riga('HU-9').descrizione === 'Filtro a rete';
    // Il codice di un ugello si scrive qui, una volta: va su tutte le righe della serie.
    const scrivi = (j, codice) => { modificaArticoloIrrigazione(j, 'codice', codice.slice(0, 1));
      modificaArticoloIrrigazione(j, 'codice', codice); codiceUgelloScritto(j); };
    disegnaListino();
    scrivi(indice('Rack B1'), 'RKB');
    // A1 esce dal codice della serie, C1 ci entra: chi resta tiene il prezzo, chi entra lo prende.
    scrivi(IRRIGAZIONE.articoli.findIndex(a => a.descrizione === 'Rack A1'), 'RK1');
    // A una rilettura della cartella, prima di Salva, la serie non perde il prezzo che A1 portava.
    unisciCatalogoIrrigazione();
    r.serieTiene = IRRIGAZIONE.articoli.filter(a => /^Rack A[23]$/.test(a.descrizione)).map(a => a.costo).join() === '2,2';
    scrivi(indice('Rack C1'), 'RK');
    // Una serie con due codici: cambia solo quello scritto.
    scrivi(indice('R1-H'), 'R1-Z');
    // Il codice che stava su una riga sola va anche sugli altri modelli della serie.
    scrivi(indice('MP2000-90'), 'MP-X');
    const conCodice = () => IRRIGAZIONE.articoli.filter(a => a.serie && /^rack/.test(a.serie))
      .map(a => a.descrizione + ' ' + a.codice + ' ' + a.costo).sort().join();
    const attesi = 'Rack A1 RK1 2,Rack A2 RK 2,Rack A3 rk 2,Rack B1 RKB ,Rack C1 RK 2';
    r.codici = [conCodice()];
    CATALOGO_IRR = catalogoIrrigazioneDa(await leggiCat());
    unisciCatalogoIrrigazione();
    r.codici.push(conCodice());
    await salvaListinoIrrigazione();
    r.codici.push(conCodice());
    await ricarica();
    r.codici.push(conCodice().replace('rk', 'RK'));
    const ugelliOra = (await leggiCat()).ugelli;
    r.codiciGiusti = r.codici.every(x => x.toLowerCase() === attesi.toLowerCase()) &&
      /Rack B1;4;Blu;;3;4;2;RKB\nRack B1;6;Oro;;4;5;3;RKB\nRack C1;4;Verde;;3;4;2;RK\nRack C1;6;Giallo;;3;4;2;RK\n/.test(ugelliOra) &&
      ugelliOra.split('RK1').length === 3 && (ugelliOra.match(/^Hunter Rotator;MP[23]000;.*;MP-X$/gm) || []).length === 3 && !ugelliOra.includes('MP2000-90') && r.serieTiene && /Rain;R1;;90°;2;3;1;R1-Q\nRain;R1;;180°;2;3;2;R1-Z\nRain;R2;;90°;2;3;1;\n/.test(ugelliOra) &&
      JSON.parse(await leggiTesto(CARTELLA, FILE_LISTINO_IRRIGAZIONE)).articoli.filter(a => /^rk$/i.test(a.codice)).length === 1;
    window.__catalogoUfficio = await leggiTesto(CARTELLA, FILE);
    // Lo stesso codice su tutte le righe di una serie divisa: diventa una riga sola.
    disegnaListino();
    modificaArticoloIrrigazione(indice('R1-Q'), 'costo', '3');
    scrivi(indice('R1-Z'), 'R1-Q');
    scrivi(indice('Rain R2'), 'R1-Q');
    await salvaListinoIrrigazione();
    await ricarica();
    const rain = IRRIGAZIONE.articoli.filter(a => /^Rain/.test(a.descrizione));
    r.riunita = rain.length === 1 && rain[0].descrizione === 'Rain' && rain[0].codice === 'R1-Q' && rain[0].costo === 3 &&
      ((await leggiCat()).ugelli.match(/^Rain;.*;R1-Q$/gm) || []).length === 3;
    r.rain = rain.map(a => [a.descrizione, a.codice, a.costo].join(' '));
    // Un ugello aggiunto nel tool compare tornando sulla finestra, senza Ricontrolla; ma
    // non mentre qualcuno sta scrivendo un prezzo.
    const dalToolOra = await leggiCat();
    dalToolOra.ugelli += '\nNuovo U3;4;;90°;2;3;1;';
    await scriviTesto(CARTELLA, FILE, JSON.stringify(dalToolOra));
    vaiA('listino');
    while (CATALOGO_IN_LETTURA) await new Promise(k => setTimeout(k, 5));
    r.alRitorno = !!tr('Nuovo U3') && leggiPezzi(await leggiTesto(CARTELLA, FILE_PEZZI)).pezzi.some(x => x.nome === 'Nuovo U3');
    dalToolOra.ugelli += '\nNuovo U4;4;;90°;2;3;1;';
    await scriviTesto(CARTELLA, FILE, JSON.stringify(dalToolOra));
    const inUso = tr('Nuovo U3').querySelector('input');
    inUso.focus();
    await rinfrescaCatalogoIrrigazione();
    r.nonDisturba = inUso.isConnected && !riga('Nuovo U4');
    inUso.blur();
    window.dispatchEvent(new Event('focus'));
    while (CATALOGO_IN_LETTURA) await new Promise(k => setTimeout(k, 5));
    r.alFuoco = !!tr('Nuovo U4');
    // Un catalogo che c'è e non si legge non si riscrive, e lo dice.
    await scriviTesto(CARTELLA, FILE, '{"tipo":"catalogo-irr');
    await ricarica();
    modificaArticoloIrrigazione(indice('PE25'), 'categoria', 'Raccorderia');
    avviso = '';
    r.pezziProtetti = leggiPezzi(await leggiTesto(CARTELLA, FILE_PEZZI)).pezzi.length > 3;
    r.rotto = !(await salvaListinoIrrigazione()) && /non si legge/.test(avviso) &&
      (await leggiTesto(CARTELLA, FILE)) === '{"tipo":"catalogo-irr' && IRRIGAZIONE_DA_SALVARE;
    // Senza catalogo nella cartella, si dice di aprire il tool una volta.
    await CARTELLA.removeEntry(FILE);
    await ricarica();
    avviso = '';
    r.manca = !(await salvaListinoIrrigazione()) && /apri una volta il tool/.test(avviso);
    IRRIGAZIONE.articoli.forEach(a => { delete a.toccato; });
    IRRIGAZIONE_DA_SALVARE = false;
    await CARTELLA.removeEntry(FILE_LISTINO_IRRIGAZIONE);
    await ricarica();
    window.confirm = conferma; window.avvisa = avvisaPrima;
    vaiA('preventivi');
    return r;
  }, rapportinoColPezzo);
  ok('nel listino dell\'irrigazione ci sono i pezzi del catalogo del tool: nome e regola da lì, gli ugelli tutti, una volta sola, fra gli Irrigatori',
    catUff.unita, JSON.stringify(catUff));
  ok('un pezzo aggiunto nel tool compare in Listino tornandoci, senza Ricontrolla e senza disturbare chi scrive',
    catUff.alRitorno && catUff.nonDisturba && catUff.alFuoco, JSON.stringify(catUff));
  ok('più serie con lo stesso codice ci sono tutte, in listino e sul telefono, con un prezzo solo',
    catUff.serie && catUff.serieInsieme && catUff.serieTelefono, JSON.stringify(catUff));
  ok('in listino degli ugelli c\'è solo la serie, e il prezzo scritto per modello non si perde', catUff.dalColore, JSON.stringify(catUff));
  ok('il codice di un ugello scritto in listino va su tutte le righe della serie, col suo prezzo', catUff.codiciGiusti, JSON.stringify(catUff));
  ok('una serie con codici diversi resta divisa, e con lo stesso codice su tutte torna una riga', catUff.divisa && catUff.riunita, JSON.stringify(catUff));
  ok('una serie di ugelli che si chiama come un materiale non ci finisce dentro', catUff.omonimo, JSON.stringify(catUff));
  ok('l\'ala gocciolante non è un ugello: sta fra i Tubi, a metri', catUff.ala, JSON.stringify(catUff));
  ok('al telefono gli ugelli vanno una riga per serie, senza gradi, anche coi codici diversi che in Listino la dividono', catUff.nomiTelefono, JSON.stringify(catUff));
  ok('e nel conto quella riga ha il prezzo solo se è lo stesso per tutta la serie; chi ha il codice trova il suo',
    JSON.stringify(catUff.serieRaccolta) === '["13|13","|26","|"]', JSON.stringify(catUff.serieRaccolta));
  ok('il prezzo di un ugello senza codice si trova per nome, e lo segue quando nel tool ha il codice', catUff.segueCodice && catUff.perNome, JSON.stringify(catUff));
  ok('accanto al prezzo d\'acquisto c\'è quello per il cliente, col ricarico unico, che segue mentre si scrive',
    catUff.ricaricato && catUff.segue, JSON.stringify(catUff));
  ok('«da completare nel tool» compare solo per un Irrigatore', catUff.spunta, JSON.stringify(catUff));
  ok('un pezzo che il tool conta da solo, tolto qui, resta nel catalogo e perde solo il prezzo', catUff.regolaResta, JSON.stringify(catUff));
  ok('una rilettura della cartella prima di Salva non porta via le modifiche', catUff.restaDaSalvare, JSON.stringify(catUff));
  ok('al Salva il catalogo si cambia riga per riga: categorie, pezzi nuovi e tolti, e quello scritto intanto dal tool resta',
    catUff.salvato && catUff.catalogo, JSON.stringify(catUff));
  ok('nel listino restano i prezzi, non i pezzi del catalogo senza prezzo', catUff.listino, JSON.stringify(catUff));
  ok('riletta la cartella, categorie e prezzi tornano', catUff.riletto, JSON.stringify(catUff));
  ok('al telefono vanno i pezzi del catalogo col prezzo già ricaricato, mai quello d\'acquisto, e uguali non si riscrivono',
    catUff.perTelefono && catUff.nonRiscritto && catUff.aspetta, JSON.stringify(catUff));
  ok('un catalogo che non si legge non svuota i pezzi del telefono', catUff.pezziProtetti, JSON.stringify(catUff));
  ok('un pezzo segnato dal telefono arriva nel conto già ricaricato, trovato per codice, col codice solo in ufficio',
    catUff.conto && catUff.contoManuale, JSON.stringify(catUff));
  ok('senza ricarico il conto non prende il prezzo d\'acquisto, e il listino lo dice; uno zero scritto vale',
    catUff.senzaRicarico && catUff.ricaricoZero, JSON.stringify(catUff));
  ok('le categorie filtrano la tabella, insieme alla ricerca', catUff.filtro && catUff.cerca, JSON.stringify(catUff));
  ok('tolta la categoria, il pezzo esce dal catalogo e resta in listino col suo prezzo', catUff.tolta, JSON.stringify(catUff));
  ok('un articolo che col catalogo non c\'entra, corretto, non riscrive il catalogo', catUff.nonRiscrive, JSON.stringify(catUff));
  ok('un catalogo del tool che non si legge non si riscrive, e uno che manca si dice', catUff.rotto && catUff.manca, JSON.stringify(catUff));

  // E il tool legge quello che l'ufficio ha scritto: le categorie, e l'irrigatore da
  // completare, che chiede all'apertura.
  const pagI2 = await ctxU.newPage();
  const erroriI2 = [];
  pagI2.on('pageerror', e => erroriI2.push(String(e)));
  await pagI2.goto(BASE + 'irrigazione/', { waitUntil: 'load' });
  const dalTool = await pagI2.evaluate(async testo => {
    const r = {};
    const pausa = ms => new Promise(ok => setTimeout(ok, ms));
    const radice = await navigator.storage.getDirectory();
    const dir = await radice.getDirectoryHandle('giro-categorie-' + Date.now(), { create: true });
    const leggiFile = async () => JSON.parse(await (await (await dir.getFileHandle('catalogo-irrigazione.json')).getFile()).text());
    const scriviFile = async d => { const w = await (await dir.getFileHandle('catalogo-irrigazione.json', { create: true })).createWritable(); await w.write(JSON.stringify(d)); await w.close(); };
    await scriviFile(JSON.parse(testo));
    await usaCartellaCatalogo(dir);
    const dlg = document.getElementById('dlgCompletare');
    const m = k => materialiCatalogo.find(x => x.codice === k) || {};
    r.categorie = m('PE25').categoria === 'Tubi' && m('XC-4').categoria === 'Pozzetto' && m('PGV-101').per === 'settore' &&
      document.getElementById('matText').value.split('\n')[0] === 'Codice;Descrizione;Unità;Per;Ogni;Quanti;Categoria';
    r.elencoCategorie = CATEGORIE.join();
    r.chiede = dlg.open && document.getElementById('dlgCosa').textContent.includes('Irrigatore I-25') &&
      document.getElementById('dlgCosa').textContent.includes('I-25');
    // Senza portata non si aggiunge, e lo dice.
    document.getElementById('dcSerie').value = 'Prova I';
    document.getElementById('dcModello').value = 'I-25';
    document.getElementById('dcArco').value = '360°';
    document.getElementById('dcUgello').click();
    r.servePortata = dlg.open && /portata/.test(document.getElementById('dcErrore').textContent) && !catalog.some(x => x.codice === 'I-25');
    document.getElementById('dcPortata').value = '12,5';
    document.getElementById('dcRaggio').value = '7';
    document.getElementById('dcUgello').click();
    await pausa(700);
    const f1 = await leggiFile();
    r.ugello = !dlg.open && catalog.some(x => x.codice === 'I-25' && x.q === 12.5 && x.serie === 'Prova I') &&
      f1.ugelli.includes('I-25') && Array.isArray(f1.daCompletare) && f1.daCompletare.length === 0 && f1.materiali.includes('PE25;Tubo PE 25;m;;;;Tubi');
    // Un altro dall'ufficio, che non è un ugello: va fra i materiali, sotto Irrigatori.
    f1.daCompletare = [{ codice: 'C-9', descrizione: 'Corpo C-9', unita: 'n' }];
    f1.aggiornato = new Date(Date.now() + 1000).toISOString();
    await scriviFile(f1);
    window.dispatchEvent(new Event('focus'));
    await pausa(300);
    r.riapre = dlg.open && document.getElementById('dlgCosa').textContent.includes('Corpo C-9');
    document.getElementById('dcNonUgello').click();
    await pausa(700);
    const f2 = await leggiFile();
    r.nonUgello = !dlg.open && m('C-9').categoria === 'Irrigatori' && Array.isArray(f2.daCompletare) && f2.daCompletare.length === 0 &&
      f2.materiali.includes('C-9;Corpo C-9;n;;;;Irrigatori');
    // «Più tardi»: resta nel file, e in alto c'è il bottone per riprenderlo.
    f2.daCompletare = [{ codice: 'D-1', descrizione: 'Irrigatore D-1', unita: 'n' }];
    f2.aggiornato = new Date(Date.now() + 2000).toISOString();
    await scriviFile(f2);
    window.dispatchEvent(new Event('focus'));
    await pausa(300);
    document.getElementById('dcDopo').click();
    const bottone = [...document.querySelectorAll('#statoCatalogo button')].find(b => b.textContent.includes('da completare'));
    r.dopo = !dlg.open && ((await leggiFile()).daCompletare || []).length === 1 && !!bottone;
    if (bottone) bottone.click();
    r.ripreso = !!bottone && dlg.open;
    document.getElementById('dcDopo').click();
    // Cambiato sotto: l'ufficio scrive mentre qui si modifica. Il tool non lo copre:
    // prende quello del file, e il suo si scarica.
    const f3 = await leggiFile();
    f3.materiali += '\nEXT-1;Pezzo dall\'ufficio;n;;;;Raccorderia';
    f3.aggiornato = new Date(Date.now() + 3000).toISOString();
    await scriviFile(f3);
    document.getElementById('catText').value = catalogToText() + '\nProva;Mio;Blu;90°;2;5;3;MIO1';
    document.getElementById('catApply').click();
    await pausa(800);
    const f4 = await leggiFile();
    r.nonCopre = f4.materiali.includes('EXT-1') && !f4.ugelli.includes('MIO1') && f4.aggiornato === f3.aggiornato &&
      m('EXT-1').categoria === 'Raccorderia' && !catalog.some(x => x.codice === 'MIO1') &&
      [...document.querySelectorAll('#catMsg button')].some(b => b.textContent.includes('Scarica le tue modifiche'));
    // E una scrittura dopo, sul catalogo ormai allineato, passa.
    document.getElementById('catText').value = catalogToText() + '\nProva;Mio;Blu;90°;2;5;3;MIO1';
    document.getElementById('catApply').click();
    await pausa(800);
    r.poiScrive = (await leggiFile()).ugelli.includes('MIO1') && (await leggiFile()).materiali.includes('EXT-1');
    return r;
  }, await pagU.evaluate(() => window.__catalogoUfficio));
  ok('il tool legge le categorie scritte dall\'ufficio, nella settima colonna', dalTool.categorie, JSON.stringify(dalTool));
  const leggiQui = f => leggiFileQui(resolve(RADICE, f), 'utf8');
  ok('l\'ufficio chiede il rapportino.js di questa versione, non quello in cache',
    leggiQui('ufficio/index.html').includes('rapportino.js?v=' + leggiQui('sw.js').match(/giardinolog-v(\d+)/)[1] + '"'));
  // Il tool non carica rapportino.js e ha una copia sua dell'elenco: se divergono, una
  // categoria aggiunta di qua di là non si sceglie.
  ok('le categorie sono le stesse nel tool, nell\'ufficio e sul telefono, Misti compreso',
    dalTool.elencoCategorie === await pagU.evaluate(() => CATEGORIE_IRRIGAZIONE.join()) && dalTool.elencoCategorie.includes('Misti'), dalTool.elencoCategorie);
  ok('un irrigatore da completare si chiede all\'apertura, e senza portata non entra',
    dalTool.chiede && dalTool.servePortata, JSON.stringify(dalTool));
  ok('completato, è un ugello del catalogo comune e non si chiede più', dalTool.ugello, JSON.stringify(dalTool));
  ok('«Non è un ugello» lo mette fra i materiali, sotto Irrigatori', dalTool.riapre && dalTool.nonUgello, JSON.stringify(dalTool));
  ok('«Più tardi» lo lascia nel file, e in alto c\'è il bottone per riprenderlo', dalTool.dopo && dalTool.ripreso, JSON.stringify(dalTool));
  ok('il tool non scrive sopra un catalogo cambiato da altri: prende quello, e il suo si scarica',
    dalTool.nonCopre && dalTool.poiScrive, JSON.stringify(dalTool));
  ok('nessun errore JavaScript nel tool, con le categorie', erroriI2.length === 0, erroriI2.join(' | '));
  await pagI2.close();

  // ── LE SINGOLE OPERAZIONI IN UFFICIO ──
  // Nel nuovo rilievo e nel preventivo si aggiungono anche le operazioni da sole.
  // Il trattamento è a corpo nel listino: vale 1, e non chiede ore né misura.
  const operUff = await pagU.evaluate(() => {
    const prima = { prev: PREVENTIVO, tel: SETTORI_TELEFONO, voci: LISTINO.voci.slice() };
    LISTINO.voci.push({ voceID: 'trattamento', voce: 'Trattamento fitosanitario', unita: '', prezzo: 80, aCorpo: true });
    // Un file di prima, senza operazioni: valgono le lavorazioni dei settori.
    const daiSettori = operazioniConosciute().map(o => o.tipoID);
    SETTORI_TELEFONO = { esportato: '2026-10-09T08:00:00Z', settori: SETTORI_DI_PARTENZA, operazioni: [
      { tipoID: 'trattamento-fitosanitario', nome: 'Trattamento fitosanitario', voceID: 'trattamento', voce: 'Trattamento fitosanitario', unita: '' },
      { tipoID: 'potatura-siepi', nome: 'Potatura siepi', voceID: '', voce: '', unita: '' }] };
    const d = costruisciPreventivo(leggiRilievo({ tipo: 'rilievo', versione: 1, id: 'ril-oper', revisione: 1, origine: 'ufficio',
      creato: '2026-10-09T08:00:00Z', cliente: { nome: 'Prova Operazioni' }, lavorazioni: [
        { id: 'o1', genere: 'voce', voceID: 'trattamento', nome: 'Trattamento fitosanitario', unita: '' },
        { id: 'o2', genere: 'insieme', nome: 'Trattamenti', unita: '', insieme: { id: 'trattamenti', nome: 'Trattamenti', componenti: [
          { tipoID: 'trattamento-fitosanitario', nome: 'Trattamento fitosanitario', voceID: 'trattamento', voce: 'Trattamento fitosanitario', unita: '' }] } }] }), null);
    const trattRiga = d.righe[0];
    const trattComp = d.righe[1].componenti.find(c => c.voceID === 'trattamento');
    PREVENTIVO = { doc: d, file: '', anno: '' };
    vaiA('preventivo');
    const opzioni = [...document.querySelectorAll('#pagina-preventivo select option')].map(o => o.value + '=' + o.textContent);
    aggiungiDalListinoPreventivo('operazione:trattamento-fitosanitario');
    aggiungiDalListinoPreventivo('operazione:potatura-siepi');
    const aggiunte = d.righe.slice(-2).map(r => [r.descrizione, r.voceID, r.quantita, r.unita, r.prezzo].join(':')).join('|');
    nuovoRilievoUfficio();
    const opzRilievo = [...document.querySelectorAll('#pagina-rilievo option')].map(o => o.value).filter(v => v.startsWith('operazione:'));
    aggiungiLavorazioneUfficio('operazione:trattamento-fitosanitario');
    aggiungiLavorazioneUfficio('operazione:potatura-siepi');
    const lav = RILIEVO_UFFICIO.doc.lavorazioni.map(l => l.genere + ':' + l.nome).join('|');
    const righe = document.querySelectorAll('#ril-uff-lavorazioni tbody tr');
    const campiTratt = !righe[0] || !!righe[0].querySelector('[aria-label="misura"], [aria-label="ore"]');
    const orePotatura = !!(righe[1] && righe[1].querySelector('[aria-label="ore"]'));
    RILIEVO_UFFICIO = null;
    PREVENTIVO = prima.prev; SETTORI_TELEFONO = prima.tel; LISTINO.voci = prima.voci;
    vaiA('preventivo');
    return { daiSettori: daiSettori.includes('livellamento') && daiSettori.includes('piantumazione'),
      tratt: [trattRiga.quantita, trattRiga.unita, trattRiga.prezzo].join(':'),
      comp: trattComp && trattComp.quantita + ':' + trattComp.calcolo,
      opzioni: opzioni.some(x => x === 'operazione:trattamento-fitosanitario=Trattamento fitosanitario · a corpo') &&
        opzioni.some(x => x === 'operazione:potatura-siepi=Potatura siepi · solo ore') && opzioni.some(x => x.startsWith('voce:')),
      aggiunte, opzRilievo: opzRilievo.join(), lav, campiTratt, orePotatura };
  });
  ok('le operazioni vengono dal file del telefono, e da un file di prima dalle lavorazioni dei settori',
    operUff.daiSettori && operUff.opzRilievo === 'operazione:trattamento-fitosanitario,operazione:potatura-siepi', operUff.opzRilievo);
  ok('un trattamento dal campo vale 1 a corpo col prezzo del listino, da solo o nel suo settore',
    operUff.tratt === '1::80' && operUff.comp === '1:a corpo', operUff.tratt + ' / ' + operUff.comp);
  ok('nel preventivo si aggiunge un\'operazione: il trattamento a 1, la potatura a ore',
    operUff.opzioni && operUff.aggiunte.startsWith('Trattamento fitosanitario:trattamento:1::80|Potatura siepi:manodopera::h:'),
    operUff.aggiunte);
  ok('e nel nuovo rilievo dell\'ufficio: il trattamento senza ore né misura, la potatura con le ore',
    operUff.lav === 'voce:Trattamento fitosanitario|manodopera:Potatura siepi' && !operUff.campiTratt && operUff.orePotatura,
    JSON.stringify(operUff));

  // I settori del telefono in ufficio: letti dal file a ogni rilettura, nel
  // «Nuovo rilievo», con la loro unità e le loro lavorazioni.
  const setTel = await pagU.evaluate(async doc => {
    doc.settori.push({ id: 'giardino-roccioso', nome: 'Giardino roccioso', unita: 'm²', libero: false,
      lavorazioni: [{ tipoID: 'telo-pacciamante', nome: 'Telo pacciamante', voceID: 'telo-pacciamante', voce: 'Telo pacciamante', unita: 'm²' }] });
    await scriviTesto(window.CASA, 'settori-dal-telefono.json', JSON.stringify(doc));
    await ricarica();
    const roccioso = settoriConosciuti().find(x => x.id === 'giardino-roccioso');
    nuovoRilievoUfficio();
    const modulo = document.getElementById('pagina-rilievo').textContent;
    const opzione = !!document.querySelector('#pagina-rilievo option[value="settore:giardino-roccioso"]');
    const irrigazione = !!document.querySelector('#pagina-rilievo option[value="settore:irrigazione"]');
    RILIEVO_UFFICIO = null;
    // Un file rovinato si vede, come un rapportino troncato.
    await scriviTesto(window.CASA, 'settori-dal-telefono.json', '{"tipo":"settori"');
    await ricarica();
    const rotto = ILLEGGIBILI.some(f => f.nome === 'settori-dal-telefono.json');
    const restano = settoriConosciuti().some(x => x.id === 'siepe');
    vaiA('preventivi');
    return { roccioso: roccioso && roccioso.lavorazioni.map(c => c.voceID).join(), opzione, irrigazione,
      dice: modulo.includes('quelli del telefono'), rotto, restano };
  }, docSettori);
  ok('i settori esportati dal telefono si leggono in ufficio, con le loro lavorazioni',
    setTel.roccioso === 'telo-pacciamante', JSON.stringify(setTel));
  ok('e si scelgono nel «Nuovo rilievo», che dice da dove vengono',
    setTel.opzione && setTel.irrigazione && setTel.dice, JSON.stringify(setTel));
  ok('un file dei settori rovinato si vede, e restano quelli di partenza', setTel.rotto && setTel.restano);

  // ── L'UNITÀ NEL CONTO ──
  // Nel conto l'unità è quella contata in giardino, col nome del lavoro accanto.
  const contoUnita = await pagU.evaluate(() => {
    const prima = { voci: LISTINO.voci, prodotti: LISTINO.prodotti };
    LISTINO.prodotti = [];
    LISTINO.voci = [
      { voceID: 'piante', voce: 'Piante', unita: 'n', prezzo: 4, aCorpo: false },
      { voceID: 'bordura', voce: 'Bordura', unita: 'ml', prezzo: 9, aCorpo: false },
      { voceID: 'terriccio', voce: 'Terriccio', unita: 'm³', prezzo: 30, aCorpo: false },
      { voceID: 'trattamento', voce: 'Trattamento fitosanitario', unita: '', prezzo: 80, aCorpo: true },
      { voceID: 'concime', voce: 'Concime', unita: 'kg', prezzo: 2, aCorpo: false },
    ];
    const r = {};
    const rap = { righe: [
      { chiave: 'a', voceID: 'piante', voce: 'Piante', quantita: 5, unita: 'cassette' },
      { chiave: 'b', voceID: 'piante', voce: 'Piante – Lauro', quantita: 2, unita: 'pz', prezzo: 7 },
      { chiave: 'c', voceID: 'bordura', voce: 'Bordura – corten', quantita: 3, unita: 'm' },
      { chiave: 'd', voceID: 'trattamento', voce: 'Trattamento fitosanitario', quantita: 1, unita: '' },
    ], operazioni: [
      { id: 'a', tipoID: 'cassette-fiorite', nome: 'Cassette fiorite', quantita: 5, unita: 'cassette' },
      { id: 'b', tipoID: 'piantumazione', nome: 'Piantumazione', descrizione: 'Lauro', quantita: 2, unita: 'pz' },
      { id: 'c', tipoID: 'bordura', nome: 'Bordura', descrizione: 'corten', quantita: 3, unita: 'm' },
      { id: 'd', tipoID: 'trattamento-fitosanitario', nome: 'Trattamento fitosanitario', quantita: 2, unita: 'l' },
    ] };
    const righe = costruisciConteggio(rap, null);
    r.conto = righe.map(x => [x.voce, x.quantita, x.unita, x.prezzo, x.unitaListino || '', x.lavoro || ''].join(':')).join('|');
    r.sotto = sottoLaVoce(righe[0]);
    r.deciso = sottoLaVoce({ ...righe[0], manuale: true });
    LISTINO.voci = prima.voci; LISTINO.prodotti = prima.prodotti;
    return r;
  });
  ok('nel conto resta l\'unità contata in giardino, col nome del lavoro e l\'avviso sul prezzo',
    contoUnita.conto === 'Piante:5:cassette:4:n:Cassette fiorite|Piante – Lauro:2:n:7::Piantumazione|Bordura:3:ml:9::Bordura – corten|Trattamento fitosanitario:1::80::' &&
    contoUnita.sotto.includes('contato in cassette, il listino è a n') && !contoUnita.deciso.includes('contato in'),
    contoUnita.conto + ' / ' + contoUnita.sotto);

  // ── IL VERDE IN UFFICIO ──
  // Le righe scritte a mano sul telefono non si raddoppiano quando il rapportino
  // torna corretto: quelle già in archivio senza chiave si riconoscono dalla voce.
  const righeAMano = await pagU.evaluate(() => {
    const vecchie = [
      { chiave: '', voceID: 'smaltimento-verde', voce: 'Smaltimento verde', quantita: 150, unita: 'kg', prezzo: 0.2, manuale: true },
      { chiave: '', voceID: '', voce: 'Noleggio rullo', quantita: 1, unita: '', prezzo: 50, manuale: true, ufficio: true },
    ];
    const doc = r => ({ righe: [r], operazioni: [] });
    const verde = c => ({ chiave: c, voceID: 'smaltimento-verde', voce: 'Smaltimento verde', quantita: 200, unita: 'kg', pesato: true, stima: 150 });
    const legacy = costruisciConteggio(doc(verde('')), vecchie);
    const nuova = costruisciConteggio(doc(verde('riga-x')), vecchie);
    const poi = costruisciConteggio(doc(verde('riga-x')), nuova);
    const quante = rr => rr.filter(r => r.voceID === 'smaltimento-verde').length + '/' + rr.length;
    const v = nuova.find(r => r.voceID === 'smaltimento-verde');
    return { legacy: quante(legacy), nuova: quante(nuova), poi: quante(poi), prezzo: v.prezzo, quantita: v.quantita,
      pesato: v.pesato, stima: v.stimaVerde, etichetta: etichettaVerde(v),
      stimato: etichettaVerde({ voceID: 'smaltimento-verde', pesato: false }), vecchio: etichettaVerde({ voceID: 'smaltimento-verde' }) };
  });
  ok('una riga a mano del telefono non si raddoppia quando il rapportino torna corretto',
    righeAMano.legacy === '1/2' && righeAMano.nuova === '1/2' && righeAMano.poi === '1/2', JSON.stringify(righeAMano));
  ok('e tiene il prezzo deciso in ufficio, con la quantità nuova',
    righeAMano.prezzo === 0.2 && righeAMano.quantita === 200, JSON.stringify(righeAMano));
  ok('nel conto il verde dice pesato o stimato, e un rapportino di prima non dice niente',
    righeAMano.pesato === true && righeAMano.stima === 150 && righeAMano.etichetta.includes('pesato') &&
    righeAMano.stimato.includes('stimato') && righeAMano.vecchio === '', JSON.stringify(righeAMano));

  // Prima di stampare o mandare un conto col verde ancora stimato, si chiede.
  const avvisoVerde = await pagU.evaluate(() => {
    const conferma = window.confirm, stampa = window.print, lavoro = LAVORO;
    let chieste = 0, risposta = false;
    window.confirm = m => { if (!/verde/.test(m)) return true; chieste++; return risposta; };
    window.print = () => {};
    const riga = pesato => ({ chiave: 'riga-x', voceID: 'smaltimento-verde', voce: 'Smaltimento verde', quantita: 200, unita: 'kg', prezzo: 0.2, pesato });
    LAVORO = { doc: { id: 'prova-verde', cliente: { nome: 'Verdi' }, data: '2026-10-30' }, righe: [riga(false)] };
    const fermato = !stampaConto('lavoro');
    const chiesteStimato = chieste;
    risposta = true;
    const passato = !!stampaConto('lavoro');
    chieste = 0;
    LAVORO.righe = [riga(true)];
    stampaConto('lavoro');
    const chiestePesato = chieste;
    window.confirm = conferma; window.print = stampa; LAVORO = lavoro;
    return { fermato, chiesteStimato, passato, chiestePesato };
  });
  ok('un conto col verde ancora stimato chiede prima di stampare, e annullando non stampa',
    avvisoVerde.fermato && avvisoVerde.chiesteStimato >= 1 && avvisoVerde.passato, JSON.stringify(avvisoVerde));
  ok('col verde pesato non chiede niente', avvisoVerde.chiestePesato === 0, JSON.stringify(avvisoVerde));

  // Una correzione che arriva per un conto già pagato non lo riapre: si legge, si
  // segna vista, e il conto resta com'è. Per uno già mandato, aprirla lo chiede.
  const dopoPagato = await pagU.evaluate(async () => {
    const arrivi = await CARTELLA.getDirectoryHandle('rapportini', { create: true });
    const rapportino = (id, rev, kg, pesato) => {
      const d = costruisciRapportino({
        visita: { VisitaID: id, Data: '2026-10-30', Revisione: rev - 1, Fasce: [],
          Conto: [{ RigaID: 'r-' + id, VoceID: 'smaltimento-verde', Voce: 'Smaltimento verde', Unita: 'kg', Quantita: kg, Pesato: pesato ? 'Sì' : '' }] },
        cliente: { ClienteID: 'c-' + id, Cliente: 'Verde ' + id }, operazioni: [], tipi: [], voci: [] });
      return d;
    };
    const metti = async d => { await scriviTesto(arrivi, nomeFileRapportino(d), JSON.stringify(d)); };
    await metti(rapportino('pagato', 1, 150, false));
    await metti(rapportino('mandato', 1, 150, false));
    await ricarica();
    for (const id of ['pagato', 'mandato']) { apriLavoro(id); await archivia(); }
    await cambiaStato('pagato', 'fatturato');
    await aggiornaArchiviato(ARCHIVIO.find(l => l.id === 'mandato'), { inPosta: '2026-11-01T09:00:00.000Z' });
    await metti(rapportino('pagato', 2, 200, true));
    await metti(rapportino('mandato', 2, 200, true));
    await ricarica();
    vaiA('arrivi');
    const r = {};
    const a = ARRIVI.find(x => x.doc.id === 'pagato');
    r.chiuso = !!a && a.chiuso;
    const scheda = [...document.querySelectorAll('#pagina-arrivi .scheda')].find(x => x.textContent.includes('Verde pagato'));
    r.testo = scheda ? scheda.textContent : '';
    r.cliccabile = scheda ? scheda.classList.contains('cliccabile') : null;
    LAVORO = null;
    apriLavoro('pagato');
    r.nonAperto = LAVORO === null;
    const conferma = window.confirm;
    let domanda = '';
    window.confirm = m => { domanda = m; return false; };
    apriLavoro('mandato');
    window.confirm = conferma;
    r.mandato = LAVORO === null && /posta/.test(domanda);
    await correzioneVista('pagato');
    await ricarica();
    r.sparito = !ARRIVI.some(x => x.doc.id === 'pagato');
    r.contoUguale = ARCHIVIO.find(l => l.id === 'pagato').righe.find(x => x.voceID === 'smaltimento-verde').quantita;
    // Si pulisce: questi lavori non devono pesare sulle prove che seguono.
    for (const id of ['pagato', 'mandato']) {
      for (const rev of [1, 2]) { try { await arrivi.removeEntry(nomeFileRapportino(rapportino(id, rev, 1))); } catch (e) { /* già tolto */ } }
      const l = ARCHIVIO.find(x => x.id === id);
      if (l) {
        const cartella = await (await CARTELLA.getDirectoryHandle('archivio')).getDirectoryHandle(l.anno);
        await cartella.removeEntry(l.file);
      }
    }
    await ricarica();
    disegna();
    return r;
  });
  ok('la correzione di un conto pagato si legge in arrivo, col verde che cambia, e non si apre',
    dopoPagato.chiuso && dopoPagato.testo.includes('dopo il pagamento') && dopoPagato.testo.includes('150 → 200') &&
    dopoPagato.cliccabile === false && dopoPagato.nonAperto, JSON.stringify(dopoPagato));
  ok('segnata «Visto» sparisce, e il conto pagato resta com\'era',
    dopoPagato.sparito && dopoPagato.contoUguale === 150, JSON.stringify(dopoPagato));
  ok('aprire la correzione di un conto già mandato lo chiede, e annullando non si apre',
    dopoPagato.mandato, JSON.stringify(dopoPagato));

  // In arrivo, la correzione che porta solo la pesata dice «verde confermato», e
  // un rapportino col verde ancora stimato dice «da confermare».
  const etichetteVerde = await pagU.evaluate(async () => {
    const arrivi = await CARTELLA.getDirectoryHandle('rapportini', { create: true });
    const rapportino = (id, rev, kg, pesato, note) => costruisciRapportino({
      visita: { VisitaID: id, Data: '2026-10-30', Revisione: rev - 1, Fasce: [], Note_visita: note || '',
        Conto: [{ RigaID: 'r-' + id, VoceID: 'smaltimento-verde', Voce: 'Smaltimento verde', Unita: 'kg', Quantita: kg, Pesato: pesato ? 'Sì' : '' }] },
      cliente: { ClienteID: 'c-' + id, Cliente: 'Verde ' + id }, operazioni: [], tipi: [], voci: [] });
    const metti = async d => { await scriviTesto(arrivi, nomeFileRapportino(d), JSON.stringify(d)); };
    await metti(rapportino('solo', 1, 150, false));
    await metti(rapportino('anche', 1, 150, false));
    await ricarica();
    vaiA('arrivi');
    const scheda = nome => ([...document.querySelectorAll('#pagina-arrivi .scheda')].find(x => x.textContent.includes(nome)) || {}).textContent || '';
    const r = { stimato: scheda('Verde solo') };
    for (const id of ['solo', 'anche']) { apriLavoro(id); await archivia(); }
    await metti(rapportino('solo', 2, 200, true));
    await metti(rapportino('anche', 2, 200, true, 'tornati per il cancello'));
    await ricarica();
    vaiA('arrivi');
    r.solo = scheda('Verde solo');
    r.anche = scheda('Verde anche');
    apriLavoro('solo');
    r.lavoro = document.querySelector('#pagina-lavoro .sottotitolo').textContent;
    LAVORO = null;
    for (const id of ['solo', 'anche']) {
      for (const rev of [1, 2]) { try { await arrivi.removeEntry(nomeFileRapportino(rapportino(id, rev, 1))); } catch (e) { /* già tolto */ } }
      const l = ARCHIVIO.find(x => x.id === id);
      if (l) await (await (await CARTELLA.getDirectoryHandle('archivio')).getDirectoryHandle(l.anno)).removeEntry(l.file);
    }
    await ricarica();
    vaiA('arrivi');
    return r;
  });
  ok('un rapportino col verde stimato dice «smaltimento verde da confermare»',
    etichetteVerde.stimato.includes('smaltimento verde da confermare'), etichetteVerde.stimato);
  ok('corretto solo per la pesata dice «smaltimento verde confermato», non «corretto · rev»',
    etichetteVerde.solo.includes('smaltimento verde confermato') && !etichetteVerde.solo.includes('rev 2') &&
    etichetteVerde.lavoro.includes('smaltimento verde confermato'), JSON.stringify(etichetteVerde));
  ok('se è cambiato anche altro resta «corretto», col verde confermato accanto',
    etichetteVerde.anche.includes('corretto · rev 2') && etichetteVerde.anche.includes('smaltimento verde confermato'),
    etichetteVerde.anche);

  // Pagato sul posto: il conto si fa lo stesso, e va dritto fra i chiusi. Il cliente
  // non ne ha il foglio, quindi si corregge ancora. Il prezzo di una riga lo decide
  // `prezzoDiListino()`, lo stesso conto che il telefono fa in giardino.
  const sulPostoU = await pagU.evaluate(async () => {
    const r = {};
    const listino = { voci: [{ voceID: 'concime', prezzo: 2 }, { voceID: 'trattamento', prezzo: 40, aCorpo: true },
      { voceID: 'piante', prezzo: 9 }], prodotti: [{ prodottoID: 'nitro', prezzo: 3 }] };
    const doc = { operazioni: [{ id: 'o1', prodottoID: 'nitro' }, { id: 'o2', prodottoID: 'altro' }, { id: 'o3', tipoID: 'piantumazione' }],
      righe: [{ chiave: 'o1', voceID: 'concime', quantita: 10 }, { chiave: 'o2', voceID: 'concime', quantita: 10 },
        { chiave: 't', voceID: 'trattamento', quantita: 25 }, { chiave: 'o3', voceID: 'piante', quantita: 2, prezzo: 12 },
        { chiave: 'riga-x', voceID: '', voce: 'Noleggio', quantita: 1 }] };
    const conto = contoSulPosto(doc, listino);
    // 10×3 (il prodotto vince) + 10×2 (la voce) + 40 a corpo + 2×12 (dall'etichetta del vaso)
    r.regole = conto.totale === 114 && conto.mancano.length === 1 && conto.mancano[0] === 'Noleggio';
    // Ricontrollare la cartella rilegge il listino dal file: il prezzo del verde si
    // rimette ogni volta, prima di aprire il lavoro.
    const conVerde = () => { LISTINO = { ...LISTINO, voci: LISTINO.voci.filter(v => v.voceID !== 'smaltimento-verde')
      .concat([{ voceID: 'smaltimento-verde', voce: 'Smaltimento verde', unita: 'kg', prezzo: 0.1 }]) }; };
    const arrivi = await CARTELLA.getDirectoryHandle('rapportini', { create: true });
    const rapportino = (rev, kg, incasso) => costruisciRapportino({
      visita: { VisitaID: 'sulposto', Data: '2026-11-05', Revisione: rev - 1, Fasce: [],
        ...(incasso != null ? { Incasso: { Importo: incasso, Data: '2026-11-05' } } : {}),
        Conto: [{ RigaID: 'r-sp', VoceID: 'smaltimento-verde', Voce: 'Smaltimento verde', Unita: 'kg', Quantita: kg }] },
      cliente: { ClienteID: 'c-sp', Cliente: 'Contanti Bianchi' }, operazioni: [], tipi: [], voci: [] });
    const metti = async d => { await scriviTesto(arrivi, nomeFileRapportino(d), JSON.stringify(d)); };
    await metti(rapportino(1, 150, 14));
    await ricarica();
    vaiA('arrivi');
    const scheda = () => ([...document.querySelectorAll('#pagina-arrivi .scheda')].find(x => x.textContent.includes('Contanti Bianchi')) || {});
    r.arrivo = scheda().textContent || '';
    conVerde();
    apriLavoro('sulposto');
    r.lavoro = document.getElementById('riepilogo')?.textContent || '';
    await archivia();
    const l = ARCHIVIO.find(x => x.id === 'sulposto');
    r.chiuso = !!l && l.stato === 'fatturato';
    apriArchivio('fatturato');
    r.fraIChiusi = (document.getElementById('pagina-archivio')?.textContent || '').includes('pagato sul posto');
    ARCHIVIATO = 'sulposto';
    vaiA('archiviato');
    r.archiviato = document.getElementById('pagina-archiviato')?.textContent || '';
    r.siModifica = r.archiviato.includes('Modifica il conto');
    // La pesata arriva dopo: la correzione si apre, e il conto resta fra i chiusi.
    await metti(rapportino(2, 200, 14));
    await ricarica();
    const a = ARRIVI.find(x => x.doc.id === 'sulposto');
    r.correzioneAperta = !!a && !a.chiuso;
    conVerde();
    apriLavoro('sulposto');
    await archivia();
    r.restaChiuso = ARCHIVIO.find(x => x.id === 'sulposto').stato === 'fatturato';
    // Il telefono lo toglie: non era stato pagato. Torna fra i da pagare.
    await metti(rapportino(3, 200, null));
    await ricarica();
    apriLavoro('sulposto');
    await archivia();
    r.tornaDaPagare = ARCHIVIO.find(x => x.id === 'sulposto').stato === 'da-fatturare';
    LAVORO = null;
    for (const rev of [1, 2, 3]) { try { await arrivi.removeEntry(nomeFileRapportino(rapportino(rev, 1))); } catch (e) { /* già tolto */ } }
    const fatto = ARCHIVIO.find(x => x.id === 'sulposto');
    if (fatto) await (await (await CARTELLA.getDirectoryHandle('archivio')).getDirectoryHandle(fatto.anno)).removeEntry(fatto.file);
    await ricarica();
    vaiA('arrivi');
    return r;
  });
  ok('il prezzo di una riga: le piante dal vaso, poi il prodotto, poi la voce, a corpo vale uno',
    sulPostoU.regole, JSON.stringify(sulPostoU));
  ok('in arrivo un lavoro pagato sul posto lo dice, con quanto si è preso',
    sulPostoU.arrivo.includes('pagato sul posto') && sulPostoU.arrivo.includes('14,00'), sulPostoU.arrivo);
  ok('aperto, dice di quanto il conto non torna con l\'incasso',
    sulPostoU.lavoro.includes('Pagato sul posto') && sulPostoU.lavoro.includes('1,00') && sulPostoU.lavoro.includes('in più'),
    sulPostoU.lavoro);
  ok('archiviato, va dritto fra i lavori chiusi, e si può ancora modificare',
    sulPostoU.chiuso && sulPostoU.fraIChiusi && sulPostoU.archiviato.includes('pagato sul posto') && sulPostoU.siModifica,
    JSON.stringify(sulPostoU));
  ok('la correzione col verde pesato si apre e il lavoro resta chiuso; senza incasso torna da pagare',
    sulPostoU.correzioneAperta && sulPostoU.restaChiuso && sulPostoU.tornaDaPagare, JSON.stringify(sulPostoU));

  // Il registro dei conferimenti: i file in conferimenti/, letti e basta.
  const registro = await pagU.evaluate(async () => {
    const cartella = await CARTELLA.getDirectoryHandle('conferimenti', { create: true });
    const doc = costruisciConferimento({ id: 'conf-prova', data: '2026-11-02', certificato: 'FIR 0042', kg: 1234,
      altro: { stima: 200, kg: 254 }, lavori: [{ rapportino: 'v1', cliente: 'Mario Rossi', data: '2026-11-01', stima: 300, kg: 380 },
        { rapportino: 'v2', cliente: 'Anna Verdi', data: '2026-11-02', stima: 500, kg: 600 }] });
    const annullato = costruisciConferimento({ ...doc, id: 'conf-annullato', data: '2026-11-01', kg: 500, revisione: 2, annullato: '2026-11-02' });
    await scriviTesto(cartella, 'buono.json', JSON.stringify(doc));
    await scriviTesto(cartella, 'annullato.json', JSON.stringify(annullato));
    await scriviTesto(cartella, 'troncato.json', '{"tipo":"conferim');
    await ricarica();
    vaiA('conferimenti');
    const pagina = document.getElementById('pagina-conferimenti');
    const r = { n: CONFERIMENTI.length, testo: pagina.textContent, barrato: !!pagina.querySelector('tr.annullato'),
      voce: !!document.getElementById('v-conferimenti') && document.getElementById('v-conferimenti').classList.contains('attiva') };
    for (const n of ['buono.json', 'annullato.json', 'troncato.json']) await cartella.removeEntry(n);
    await ricarica();
    vaiA('arrivi');
    return r;
  });
  ok('il registro legge i conferimenti, col certificato, i kg ai clienti e su altro, e ogni lavoro',
    registro.n === 2 && registro.testo.includes('FIR 0042') && registro.testo.includes('980') &&
    registro.testo.includes('Mario Rossi') && registro.testo.includes('300 → 380') && registro.voce, registro.testo.slice(0, 400));
  ok('il mese somma solo quelli validi, e un annullato si vede barrato',
    registro.testo.includes('1234 kg · 980 ai clienti · 254 altro') && registro.barrato, registro.testo.slice(0, 300));
  ok('dice di quanto si sbagliavano le stime, e un file troncato si vede',
    registro.testo.includes('+23%') && registro.testo.includes('troncato.json'), registro.testo.slice(0, 500));

  // ── i dati spariti dal desktop ──
  // Una cartella sbagliata, o Drive che non l'ha ancora riempita, si presentano
  // come una cartella vuota: l'app lo dice e non scrive niente da sola. E un
  // file che c'è ma non si legge non si riscrive col vuoto: era la lavagna che
  // ripartiva da zero e le prenotazioni in arrivo la salvavano sopra quella vera.
  const protezioni = await pagU.evaluate(async d => {
    const vuota = window.creaCartellaFinta('Vuota');
    const pren = await vuota.getDirectoryHandle('appuntamenti', { create: true });
    await scriviTesto(pren, nomeFileAppuntamento(d), JSON.stringify(d));
    await usaCartella(vuota);
    const vuotaDetta = CARTELLA_VUOTA && !!document.getElementById('allarme-vuota');
    const vuotaFerma = !vuota._file.has('agenda.json') && !vuota._file.has('lavagna.json') &&
      !vuota._sotto.has('copie') && LAVAGNA.lavori.length === 0;
    await cominciaQui();
    const cominciata = !CARTELLA_VUOTA && vuota._file.has('lavagna.json') &&
      LAVAGNA.lavori.some(l => l.da === d.id) && !document.getElementById('allarme-vuota');

    const rotta = window.creaCartellaFinta('Rotta');
    const lavagnaTroncata = '{"tipo":"lavagna","versione":' + VERSIONE_LAVAGNA + ',"lavori":[{"id":"vero"';
    await scriviTesto(rotta, 'lavagna.json', lavagnaTroncata);
    await scriviTesto(rotta, 'clienti.json', JSON.stringify({ tipo: 'anagrafica-ufficio', versione: 1,
      clienti: [{ id: 'c1', nome: 'Rossi' }] }));
    await scriviTesto(rotta, 'agenda.json', '{"tipo":"agenda","vecchia":true}');
    const pren2 = await rotta.getDirectoryHandle('appuntamenti', { create: true });
    await scriviTesto(pren2, nomeFileAppuntamento(d), JSON.stringify(d));
    // Trentuno giorni di copie già fatte: se ne tengono trenta, oggi compreso.
    const copie = await rotta.getDirectoryHandle('copie', { create: true });
    for (let i = 1; i <= 31; i++) {
      const g = new Date(); g.setDate(g.getDate() - i);
      await copie.getDirectoryHandle(isoData(g), { create: true });
    }
    await usaCartella(rotta);
    const oggi = isoData(new Date());
    const nonLetta = NON_LETTI.has('lavagna.json') && !CARTELLA_VUOTA;
    const intatta = rotta._file.get('lavagna.json') === lavagnaTroncata;
    const agendaIntatta = rotta._file.get('agenda.json') === '{"tipo":"agenda","vecchia":true}';
    const detto = !!document.getElementById('allarme-non-letti') &&
      document.getElementById('cartella-allarme').textContent.includes('Gestisci versioni');
    LAVAGNA.lavori.push(sistemaLavoro({ cliente: 'Nuovo' }));
    const salvata = await salvaLavagna();
    const ancoraIntatta = rotta._file.get('lavagna.json') === lavagnaTroncata;
    const copiaOggi = copie._sotto.get(oggi);
    const copiata = !!copiaOggi && copiaOggi._file.has('clienti.json') && !copiaOggi._file.has('lavagna.json');
    const giorni = [...copie._sotto.keys()].sort();
    const ilPiuVecchio = new Date(); ilPiuVecchio.setDate(ilPiuVecchio.getDate() - 31);
    const tenute = giorni.length === 30 && !giorni.includes(isoData(ilPiuVecchio)) && giorni.includes(oggi);

    // Drive finisce di sincronizzare: la lavagna si legge, e tutto riparte.
    // (dentro la cartella finta: l'app, giustamente, si rifiuterebbe)
    rotta._file.set('lavagna.json', JSON.stringify({ tipo: 'lavagna', versione: VERSIONE_LAVAGNA,
      lavori: [{ id: 'vero', cliente: 'Verdi' }], visti: [] }));
    await ricontrolla();
    const ripartita = !NON_LETTI.size && LAVAGNA.lavori.some(l => l.id === 'vero') &&
      LAVAGNA.lavori.some(l => l.da === d.id) && !document.getElementById('allarme-non-letti') &&
      rotta._file.get('agenda.json').includes('"da"');
    // La copia di oggi è di stamattina: rileggendo non si riscrive.
    const copiaFerma = !copiaOggi._file.has('lavagna.json');
    return { vuotaDetta, vuotaFerma, cominciata, nonLetta, intatta, agendaIntatta, detto, salvata,
      ancoraIntatta, copiata, tenute, giorni: giorni.length, ripartita, copiaFerma };
  }, docAppuntamento);
  ok('una cartella senza niente dell\'ufficio lo dice, sopra la pagina', protezioni.vuotaDetta, JSON.stringify(protezioni));
  ok('e finché non si conferma non scrive niente da sola: né lavagna, né agenda, né copie', protezioni.vuotaFerma);
  ok('«comincio da qui» la avvia, e le prenotazioni entrano', protezioni.cominciata);
  ok('una lavagna che c\'è e non si legge resta com\'è, anche con prenotazioni in arrivo',
    protezioni.nonLetta && protezioni.intatta, JSON.stringify(protezioni));
  ok('e l\'agenda dei telefoni non diventa vuota', protezioni.agendaIntatta);
  ok('l\'avviso dice dove ritrovare la versione buona', protezioni.detto);
  ok('salvare sopra una lavagna non letta si rifiuta', protezioni.salvata === false && protezioni.ancoraIntatta);
  ok('ogni giorno una copia dei file letti, non di quelli rotti', protezioni.copiata);
  ok('e se ne tengono trenta giorni', protezioni.tenute, protezioni.giorni);
  ok('quando Drive la riporta, la lavagna si legge e le prenotazioni entrano', protezioni.ripartita);
  ok('la copia del giorno non si riscrive rileggendo', protezioni.copiaFerma);

  // ── IL SEMAFORO DELLA CARTELLA ──
  // Google Drive per desktop si è fermato e l'app è rimasta vuota, su «Lettura in
  // corso…», senza dire altro. In fondo alla barra adesso c'è un semaforo: verde
  // se la cartella risponde, giallo mentre legge, rosso se non risponde — e in cima
  // alla pagina cosa fare. Qui Drive si ferma per finta: una cartella che aspetta
  // finché non la si sblocca.
  const semaforo = await pagU.evaluate(async () => {
    const r = {};
    const colore = () => document.querySelector('#stato-cartella .semaforo').className.replace('semaforo', '').trim();
    const testo = () => document.getElementById('stato-cartella').textContent;
    const pausa = ms => new Promise(ok => setTimeout(ok, ms));
    // Una cartella che risponde solo quando `via` si risolve, o in ritardo di `ritardo` ms.
    const appesa = (vera, via, ritardo) => {
      const aspetta = async () => { if (via) await via; if (ritardo) await pausa(ritardo); };
      return {
        kind: 'directory', name: vera.name,
        values() {
          const it = vera.values();
          return { async next() { await aspetta(); return it.next(); }, [Symbol.asyncIterator]() { return this; } };
        },
        async getDirectoryHandle(...a) { await aspetta(); return vera.getDirectoryHandle(...a); },
        async getFileHandle(...a) { await aspetta(); return vera.getFileHandle(...a); },
        async removeEntry(...a) { await aspetta(); return vera.removeEntry(...a); },
      };
    };
    const buona = CARTELLA;
    const attesa = ATTESA_CARTELLA;
    r.verde = colore() === 'verde' && testo().includes('Drive risponde');
    ATTESA_CARTELLA = 150;
    // Drive si ferma mentre si lavora: il segno di vita non arriva, e il semaforo va rosso.
    let riparti;
    const ferma = new Promise(ok => { riparti = ok; });
    CARTELLA = appesa(buona, ferma);
    await sondaCartella();
    r.rossoSonda = colore() === 'rosso' && testo().includes('Drive è aperto') &&
      !!document.getElementById('allarme-ferma') &&
      document.getElementById('cartella-allarme').textContent.includes('Google Drive per desktop');
    // Drive riparte: la risposta che aspettava arriva, e torna verde da solo.
    riparti();
    await pausa(50);
    r.verdeDaSolo = colore() === 'verde' && !document.getElementById('allarme-ferma');
    // All'apertura, una lettura che non finisce: non resta su «Lettura in corso…».
    let riparti2;
    const ferma2 = new Promise(ok => { riparti2 = ok; });
    const lettura = usaCartella(appesa(buona, ferma2));
    r.gialloSubito = colore() === 'giallo' && testo().includes('Lettura in corso');
    await pausa(500);
    r.rossoLettura = colore() === 'rosso' && !!document.getElementById('allarme-ferma');
    riparti2();
    await lettura;
    r.verdeDopo = colore() === 'verde' && !document.getElementById('allarme-ferma');
    // Una lettura solo lenta: Drive risponde al segno di vita, e il semaforo resta giallo.
    CARTELLA = appesa(buona, null, 40);
    const lenta = ricontrolla();
    await pausa(400);
    r.lentaGialla = colore() === 'giallo';
    await lenta;
    r.lentaVerde = colore() === 'verde';
    ATTESA_CARTELLA = attesa;
    await usaCartella(buona);
    return r;
  });
  ok('in fondo alla barra il semaforo è verde quando la cartella risponde', semaforo.verde, JSON.stringify(semaforo));
  ok('se Drive si ferma va rosso, e in cima alla pagina dice cosa fare', semaforo.rossoSonda, JSON.stringify(semaforo));
  ok('e quando Drive riparte torna verde da solo', semaforo.verdeDaSolo, JSON.stringify(semaforo));
  ok('una lettura che non finisce non resta su «Lettura in corso…»: va rossa, e finita torna verde',
    semaforo.gialloSubito && semaforo.rossoLettura && semaforo.verdeDopo, JSON.stringify(semaforo));
  ok('una lettura solo lenta resta gialla, perché Drive risponde', semaforo.lentaGialla && semaforo.lentaVerde,
    JSON.stringify(semaforo));

  ok('nessun errore JavaScript nell\'app dell\'ufficio', erroriU.length === 0, erroriU.join(' | '));
  await ctxU.close();

  // ── LO SCRIPT: I SOPRALLUOGHI SOLO CON LA CHIAVE ──
  // Lo script gira su Google e non qui, ma la sua regola più delicata si prova
  // lo stesso, con dei servizi finti: via e telefono non escono senza chiave, e
  // se la chiave sullo script non c'è non escono a nessuno.
  {
    const { readFileSync } = await import('node:fs');
    const vm = await import('node:vm');
    const sorgente = readFileSync(resolve(RADICE, 'ufficio/ricevi-rapportini.gs'), 'utf8');
    const provaScript = proprieta => {
      const file = { 'agenda.json': '{"tipo":"agenda"}', 'sopralluoghi.json': '{"tipo":"sopralluoghi","telefono":"333"}',
        'clienti.json': '{"tipo":"anagrafica-ufficio","clienti":[{"telefono":"0461 777"}]}',
        'listino.json': '{"tipo":"listino","voci":[{"voceID":"manodopera","prezzo":30}]}',
        'pezzi-irrigazione.json': '{"tipo":"pezzi-irrigazione","pezzi":[{"codice":"GN-1","prezzo":1.95}]}' };
      const cartella = {
        getFoldersByName: () => ({ hasNext: () => true, next: () => cartella }),
        getFilesByName: n => {
          let dato = false;
          return { hasNext: () => !dato && n in file,
            next: () => { dato = true; return { getBlob: () => ({ getDataAsString: () => file[n] }) }; } };
        },
      };
      const c = {
        DriveApp: { getRootFolder: () => cartella },
        PropertiesService: { getScriptProperties: () => ({ getProperty: k => proprieta[k] || null }) },
        ContentService: {
          MimeType: { JSON: 'json' },
          createTextOutput: t => ({ testo: t, setMimeType() { return this; } }),
        },
      };
      vm.createContext(c);
      vm.runInContext(sorgente, c);
      return parametri => c.doGet({ parameter: parametri }).testo;
    };
    const senzaChiaveSulloScript = provaScript({});
    const conChiave = provaScript({ CHIAVE_LETTURA: 'segreta' });
    // I settori del telefono vanno nella cartella GiardinoApp, col nome che
    // l'ufficio legge e sempre quello: salvati a mano, Drive aggiungeva «(1)».
    const provaPost = doc => {
      const scritti = [], cestinati = [];
      const cartellaDi = percorso => ({
        getFoldersByName: n => { let dato = false; return { hasNext: () => !dato, next: () => { dato = true; return cartellaDi(percorso.concat(n)); } }; },
        createFolder: n => cartellaDi(percorso.concat(n)),
        getFilesByName: n => { let dato = false; const c = percorso.join('/') + '/' + n;
          return { hasNext: () => !dato, next: () => { dato = true; return { setTrashed: () => cestinati.push(c) }; } }; },
        createFile: (n, testo) => scritti.push({ dove: percorso.join('/') + '/' + n, testo }),
      });
      const c = {
        DriveApp: { getRootFolder: () => cartellaDi([]) },
        PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
        ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ testo: t, setMimeType() { return this; } }) },
      };
      vm.createContext(c);
      vm.runInContext(sorgente, c);
      const risposta = JSON.parse(c.doPost({ postData: { contents: JSON.stringify(doc) } }).testo);
      return { risposta, scritti, cestinati };
    };
    const settoriMandati = provaPost({ tipo: 'settori', versione: 1, id: 'settori-telefono', settori: [{ id: 'prato', nome: 'Prato' }], operazioni: [] });
    ok('lo script scrive i settori in GiardinoApp, sopra quelli di prima, col nome che l\'ufficio legge',
      settoriMandati.risposta.status === 'ok' && settoriMandati.scritti.length === 1 &&
      settoriMandati.scritti[0].dove === 'GiardinoApp/settori-dal-telefono.json' &&
      settoriMandati.cestinati.includes('GiardinoApp/settori-dal-telefono.json'), JSON.stringify(settoriMandati));
    ok('e lo dice nella risposta di controllo, versione 11',
      JSON.parse(conChiave({})).accetta.includes('settori') && JSON.parse(conChiave({})).versione === 11);
    ok('un tipo sconosciuto resta respinto',
      provaPost({ tipo: 'lavagna', id: 'x' }).risposta.status === 'error');
    ok('lo script senza chiave impostata non consegna i sopralluoghi a nessuno',
      !senzaChiaveSulloScript({ documento: 'sopralluoghi', chiave: '' }).includes('333') &&
      !senzaChiaveSulloScript({ documento: 'sopralluoghi', chiave: 'qualunque' }).includes('333'),
      senzaChiaveSulloScript({ documento: 'sopralluoghi' }));
    ok('con la chiave impostata, una chiave sbagliata o mancante non passa',
      !conChiave({ documento: 'sopralluoghi', chiave: 'altra' }).includes('333') &&
      !conChiave({ documento: 'sopralluoghi' }).includes('333') &&
      conChiave({ documento: 'sopralluoghi', chiave: 'altra' }).includes('chiave sbagliata'));
    ok('e quella giusta sì', conChiave({ documento: 'sopralluoghi', chiave: 'segreta' }).includes('333'));
    // L'anagrafica è il file più delicato che esce di lì: telefoni e mail di tutti.
    ok('l\'anagrafica esce solo con la chiave giusta',
      !senzaChiaveSulloScript({ documento: 'anagrafica', chiave: '' }).includes('0461 777') &&
      !conChiave({ documento: 'anagrafica', chiave: 'altra' }).includes('0461 777') &&
      conChiave({ documento: 'anagrafica', chiave: 'segreta' }).includes('0461 777'));
    ok('e lo script accetta le modifiche ai clienti, nella loro cartella',
      JSON.parse(conChiave({})).accetta.includes('cliente'));
    ok('e i conferimenti del verde', JSON.parse(conChiave({})).accetta.includes('conferimento'));
    ok('e le copie di sicurezza dei telefoni', JSON.parse(conChiave({})).accetta.includes('backup'));
    // Il listino esce con la chiave, per il totale di chi paga sul posto.
    ok('il listino esce solo con la chiave giusta, dalla versione 9',
      !senzaChiaveSulloScript({ documento: 'listino', chiave: '' }).includes('"prezzo"') &&
      !conChiave({ documento: 'listino', chiave: 'altra' }).includes('"prezzo"') &&
      conChiave({ documento: 'listino', chiave: 'segreta' }).includes('"prezzo"') &&
      JSON.parse(conChiave({})).versione >= 9);
    ok('e così i pezzi dell\'irrigazione, dalla versione 11',
      !senzaChiaveSulloScript({ documento: 'pezzi', chiave: '' }).includes('GN-1') &&
      !conChiave({ documento: 'pezzi', chiave: 'altra' }).includes('GN-1') &&
      conChiave({ documento: 'pezzi', chiave: 'segreta' }).includes('GN-1'));
    ok('l\'agenda resta leggibile senza chiave, come prima',
      senzaChiaveSulloScript({ documento: 'agenda' }).includes('"tipo":"agenda"'));
    // Il nome del file non si prende mai da chi chiama.
    ok('un nome di file qualunque non si legge, chiave o no',
      conChiave({ documento: 'lavagna', chiave: 'segreta' }).includes('non leggibile') &&
      conChiave({ documento: 'impostazioni', chiave: 'segreta' }).includes('non leggibile'));
    const stato = JSON.parse(conChiave({}));
    ok('la risposta di controllo dice se la chiave c\'è, mai quale sia',
      stato.chiave === 'impostata' && !JSON.stringify(stato).includes('segreta') &&
      JSON.parse(senzaChiaveSulloScript({})).chiave === 'manca', JSON.stringify(stato));
  }

  // ── bilancio ──
  ok('nessun errore JavaScript in tutto il giro', erroriJS.length === 0, erroriJS.join(' | '));
  // Lo script finto non è una risorsa dell'app: fra una prova e l'altra resta senza
  // rotta, e il telefono — che manda da solo le modifiche ai clienti — ci prova lo
  // stesso. È la coda che fa il suo lavoro, non un file che manca.
  const mancanti = risorseKO.filter(u => !/fonts\.(googleapis|gstatic)\.com|consegna\.esempio\.invalid/.test(u));
  ok('nessuna risorsa dell\'app mancante', mancanti.length === 0, mancanti.join(' | '));
} finally {
  await browser.close();
  chiudi();
}

for (const { passato, nome, extra } of esiti) {
  console.log(`${passato ? '  ok' : 'FALLITO'}  ${nome}${extra ? '  — ' + extra : ''}`);
}
const falliti = esiti.filter(e => !e.passato);
console.log(falliti.length
  ? `\n${falliti.length} verifiche fallite su ${esiti.length}`
  : `\n${esiti.length} verifiche passate`);
process.exit(falliti.length ? 1 : 0);
