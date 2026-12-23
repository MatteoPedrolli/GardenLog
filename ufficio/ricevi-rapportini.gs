/**
 * Riceve i rapportini dall'app del cantiere e li deposita come file nella
 * cartella di Drive dell'account giardini. Da incollare in Apps Script e
 * distribuire come applicazione web.
 *
 * COME SI INSTALLA
 *  1. script.google.com → Nuovo progetto, con l'account dei giardini
 *  2. incolla questo file al posto di quello che c'è
 *  3. Distribuisci → Nuova distribuzione → tipo "Applicazione web"
 *       Esegui come:    io
 *       Chi ha accesso: CHIUNQUE          ← senza questo l'app non può scrivere
 *  4. copia l'indirizzo che ti dà e incollalo nell'app, in Dati → Rapportino
 *
 * SE LO AGGIORNI: non basta salvare. Va rifatta una distribuzione (Distribuisci →
 * Gestisci distribuzioni → matita → Versione: nuova → Distribuisci), altrimenti
 * continua a girare la versione di prima e l'indirizzo resta lo stesso.
 *
 * PERCHÉ "CHIUNQUE": l'app sul telefono non è collegata a un account Google, e
 * non può autenticarsi. Chi conosce l'indirizzo può depositare un file in questa
 * cartella e leggere l'agenda — nient'altro: non l'archivio, e i prezzi,
 * l'anagrafica e i sopralluoghi solo se ha anche la chiave. Se l'indirizzo
 * dovesse girare, si rifà la distribuzione e cambia; se gira la chiave, si cambia
 * la proprietà e la si riscrive sul telefono.
 *
 * I SOPRALLUOGHI SI LEGGONO SOLO CON LA CHIAVE (vedi RISERVATI): portano via e
 * telefono, e senza la proprietà CHIAVE_LETTURA non escono a nessuno.
 *
 * L'AGENDA SI LEGGE SENZA CHIAVE, ed è il motivo per cui contiene solo
 * giorno, mezza giornata, cliente e note: chi la scrive (l'app dell'ufficio) tiene
 * indirizzi, telefoni, ore e prezzi fuori dal file proprio perché questo
 * indirizzo è pubblico per chi lo conosce. Chi aggiungesse un campo lì lo
 * pubblicherebbe qui.
 */

const CARTELLA_RADICE = 'GiardinoApp';

// Ogni tipo di documento ha la sua cartella. Il telefono manda rapportini di
// fine lavoro, prenotazioni di appuntamenti e rilievi per i preventivi: sono cose
// diverse e in ufficio le guardano schermate diverse, quindi non stanno nello
// stesso mucchio.
//
// CHI AGGIUNGE UNA RIGA QUI DEVE RIFARE LA DISTRIBUZIONE, o il servizio continua
// a girare la versione di prima e respinge il documento nuovo — che resta in coda
// sul telefono col suo errore.
const CARTELLE = {
  rapportino: 'rapportini',
  appuntamento: 'appuntamenti',
  rilievo: 'rilievi',
  // Le modifiche ai clienti fatte dal telefono: una per file, coi soli campi
  // cambiati. L'ufficio le applica all'anagrafica e non le tocca più.
  cliente: 'clienti',
  // I conferimenti del verde in discarica: il peso del certificato e come si è
  // ripartito sui lavori. L'ufficio ne tiene il registro.
  conferimento: 'conferimenti',
  // La copia di sicurezza di ogni telefono, una al giorno: tutto il suo database,
  // da rimettere su un telefono nuovo. Non si legge da qui: si prende dal Drive.
  backup: 'backup',
};

// I documenti che non stanno in una cartella loro: un file solo, sempre lo stesso,
// nella cartella GiardinoApp, dove l'ufficio lo legge. I settori e le operazioni
// del telefono si salvavano a mano nel Drive, e Drive chiamava il secondo
// «settori-dal-telefono (1).json», che l'ufficio non leggeva. Il nome lo decide
// questa riga, non chi manda.
const IN_RADICE = {
  settori: 'settori-dal-telefono.json',
};

// Quanti giorni di copie di sicurezza si tengono per ogni telefono. Le più vecchie
// vanno nel cestino di Drive, che le tiene ancora un mese.
const GIORNI_COPIE = 30;

// I file che il telefono può leggere. L'elenco sta qui e non nella richiesta: il
// nome del file non si prende mai da chi chiama, o l'indirizzo diventerebbe un
// modo per leggersi il listino o l'anagrafica.
const LEGGIBILI = {
  agenda: 'agenda.json',
};

// E quelli che si leggono **solo con la chiave**, perché portano via, telefono e
// mail di persone vere. La chiave non sta nel codice — questo file è pubblico —
// ma nelle proprietà dello script (Impostazioni progetto → Proprietà script →
// CHIAVE_LETTURA), e sul telefono in Dati.
//
// Se la proprietà non c'è, questi file non escono a nessuno. È voluto: chiuso
// finché qualcuno non lo apre apposta, non aperto finché qualcuno non se ne
// accorge. L'ufficio scrive sopralluoghi.json comunque, e senza questa regola
// basterebbe l'indirizzo per leggerlo.
const RISERVATI = {
  sopralluoghi: 'sopralluoghi.json',
  // L'anagrafica dell'ufficio, che il telefono scarica per averla uguale: nomi,
  // vie, telefoni e mail di tutti i clienti. È il file più delicato che esce di
  // qui, e senza chiave non esce.
  anagrafica: 'clienti.json',
  // Il listino, per il totale sul posto quando un cliente paga subito in
  // contanti. Il telefono lo legge e basta: i prezzi si decidono in ufficio.
  // Non porta dati di persone, ma sono i prezzi dell'azienda, e senza chiave
  // non escono.
  listino: 'listino.json',
  // I pezzi dell'irrigazione, da scegliere in giardino: nome, categoria e prezzo
  // per il cliente. Il prezzo d'acquisto e il ricarico non ci sono dentro, ma sono
  // comunque prezzi dell'azienda, e senza chiave non escono.
  pezzi: 'pezzi-irrigazione.json',
};

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) throw new Error('richiesta vuota');
    const doc = JSON.parse(e.postData.contents);
    const dove = CARTELLE[doc.tipo];
    const fisso = IN_RADICE[doc.tipo];
    if (!dove && !fisso) throw new Error('tipo di documento sconosciuto: ' + doc.tipo);
    if (!doc.id) throw new Error('documento senza identificativo');

    const radice = sottocartella(DriveApp.getRootFolder(), CARTELLA_RADICE);
    const cartella = fisso ? radice : sottocartella(radice, dove);
    const nome = fisso || nomeFile(doc);

    // Stesso rapportino rimandato dopo una correzione: la revisione vecchia va
    // nel cestino, non affianco. Due versioni dello stesso lavoro nella stessa
    // cartella sono il modo migliore per fatturarlo due volte.
    const vecchi = cartella.getFilesByName(nome);
    while (vecchi.hasNext()) vecchi.next().setTrashed(true);

    cartella.createFile(nome, JSON.stringify(doc, null, 2), 'application/json');
    if (doc.tipo === 'backup') togliCopieVecchie(cartella, doc.id);
    return risposta({ status: 'ok', tipo: doc.tipo, file: nome, revisione: doc.revisione || 1 });
  } catch (err) {
    return risposta({ status: 'error', msg: String((err && err.message) || err) });
  }
}

// Senza parametri serve a verificare dal browser che la distribuzione risponda.
// Con ?documento=agenda restituisce l'agenda scritta dall'ufficio: è l'unica
// lettura che questo servizio concede, e l'unico file che può nominare.
function doGet(e) {
  try {
    const quale = (e && e.parameter && e.parameter.documento) || '';
    const chiave = PropertiesService.getScriptProperties().getProperty('CHIAVE_LETTURA') || '';
    if (!quale) {
      // Dice se la chiave c'è, mai quale sia: serve a verificare da un browser
      // che la distribuzione sia quella giusta e la chiave impostata.
      return risposta({ status: 'ok', servizio: 'rapportini', versione: 11,
        accetta: Object.keys(CARTELLE).concat(Object.keys(IN_RADICE)), leggibili: Object.keys(LEGGIBILI),
        riservati: Object.keys(RISERVATI), chiave: chiave ? 'impostata' : 'manca' });
    }
    // Un nome preso da una lista, non dalla richiesta: così l'indirizzo non
    // diventa un modo per leggere il listino o l'anagrafica.
    let nome = LEGGIBILI[quale];
    if (!nome && RISERVATI[quale]) {
      if (!chiave) throw new Error('manca la chiave sul servizio: i ' + quale + ' non si leggono senza');
      if ((e.parameter.chiave || '') !== chiave) throw new Error('chiave sbagliata');
      nome = RISERVATI[quale];
    }
    if (!nome) throw new Error('documento non leggibile: ' + quale);

    const radice = sottocartella(DriveApp.getRootFolder(), CARTELLA_RADICE);
    const file = radice.getFilesByName(nome);
    if (!file.hasNext()) throw new Error('l\'ufficio non ha ancora scritto ' + nome);
    return ContentService.createTextOutput(file.next().getBlob().getDataAsString())
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return risposta({ status: 'error', msg: String((err && err.message) || err) });
  }
}

function togliCopieVecchie(cartella, id) {
  const limite = Date.now() - GIORNI_COPIE * 86400000;
  const tutti = cartella.getFiles();
  while (tutti.hasNext()) {
    const f = tutti.next();
    if (f.getName().indexOf(id) >= 0 && f.getDateCreated().getTime() < limite) f.setTrashed(true);
  }
}

function nomeFile(doc) {
  // Un conferimento non è di un cliente: porta il suo nome, o la cartella si
  // riempirebbe di «cliente» che non dicono niente.
  const pulito = String((doc.cliente && doc.cliente.nome) || (doc.tipo === 'conferimento' ? 'conferimento' : doc.tipo === 'backup' ? 'copia-' + (doc.da || 'telefono') : 'cliente'))
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  // Il rapportino porta la data del lavoro, l'appuntamento il lunedì della
  // settimana in cui andrebbe fatto: in entrambi i casi la cartella resta
  // leggibile a occhio.
  const data = String(doc.data || doc.settimana || '').slice(0, 10) || 'senza-data';
  return data + '-' + pulito + '-' + doc.id + '.json';
}

function sottocartella(padre, nome) {
  const trovate = padre.getFoldersByName(nome);
  return trovate.hasNext() ? trovate.next() : padre.createFolder(nome);
}

function risposta(oggetto) {
  return ContentService.createTextOutput(JSON.stringify(oggetto))
    .setMimeType(ContentService.MimeType.JSON);
}
