// ── IL RAPPORTINO COME DOCUMENTO ──
// È il solo formato che le due app si scambiano: il telefono lo produce,
// l'ufficio lo legge. Le due app NON condividono un database — il telefono ha
// le sue visite, l'ufficio il suo archivio — quindi ciò che non deve divergere
// non è il modello dei dati ma questo documento. Per questo sta in un file suo,
// caricato da entrambe, con la sua versione e i suoi test.
//
// Regola che tiene in piedi tutto: **il documento è denormalizzato**. L'ufficio
// non ha l'archivio prodotti del telefono e non può risolvere un ConcimeID, così
// i nomi viaggiano insieme ai riferimenti. Un rapportino si legge da solo, anche
// fra due anni, anche se nel frattempo quel concime è stato cancellato.

const VERSIONE_RAPPORTINO = 3;

function costruisciRapportino({ visita, cliente, operazioni, tipi, voci, concimi, sementi, fitofarmaci }) {
  const nomeProdotto = (o) => {
    if (o.ConcimeID) return (concimi || []).find(x => x.ConcimeID == o.ConcimeID)?.Concime || '';
    if (o.SementeID) return (sementi || []).find(x => x.SementeID == o.SementeID)?.Nome_commerciale || '';
    if (o.FitofarmacaID) return (fitofarmaci || []).find(x => x.FitofarmacaID == o.FitofarmacaID)?.Nome_commerciale || '';
    return '';
  };
  // Il prezzo che arriva dal cantiere è solo quello delle piante: sta
  // sull'etichetta del vaso. Si prende dall'operazione e non dalla riga del conto,
  // perché i conti delle visite di prima portano ancora i loro prezzi storici, e
  // quelli non devono viaggiare come se fossero un listino.
  const prezzoPianta = o => o && o.TipoID === 'piantumazione' && o.Prezzo !== '' && o.Prezzo != null &&
    !isNaN(parseFloat(o.Prezzo)) ? parseFloat(o.Prezzo) : null;
  const fasce = (visita.Fasce || []).map(f => ({
    inizio: f.Inizio, fine: f.Fine,
    persone: Number(f.Persone) || 1,
    // Cosa si è fatto in quelle ore. È un campo in più: un ufficio fermo alla
    // versione di prima lo ignora, e il documento resta della stessa versione.
    cosa: String(f.Cosa || '').trim(),
    // Il giorno della fascia: un lavoro di più giorni sta in un rapportino solo, e
    // ogni fascia dice il suo. Arrivato dopo, senza alzare la versione: un ufficio
    // che non lo conosce usa la data della visita, come prima.
    data: f.Data || visita.Data || '',
    ore: Number((((minutiRapportino(f.Fine) - minutiRapportino(f.Inizio)) / 60) * (Number(f.Persone) || 1)).toFixed(2)),
  }));

  return {
    tipo: 'rapportino',
    versione: VERSIONE_RAPPORTINO,
    // L'identificativo è quello della visita: rimandare lo stesso rapportino
    // corretto deve sostituire il precedente, non affiancarglisi.
    id: visita.VisitaID,
    revisione: (Number(visita.Revisione) || 0) + 1,
    creato: new Date().toISOString(),
    cliente: {
      id: cliente?.ClienteID || visita.ClienteID || '',
      nome: cliente?.Cliente || '',
      indirizzo: cliente?.Indirizzo || '',
      citta: cliente?.Citta || '',
      // Di passaggio: un intervento senza seguito, che sul telefono non è entrato
      // in anagrafica. L'ufficio non lo propone fra i clienti da aggiungere — se
      // serve, lo si mette a mano. Arrivato dopo, senza alzare la versione.
      ...(visita.Passaggio && !visita.ClienteID ? { passaggio: true } : {}),
    },
    data: visita.Data || '',
    ore: {
      fasce,
      totale: Number(fasce.reduce((s, f) => s + f.ore, 0).toFixed(2)) || Number(visita.Ore_Visita) || 0,
    },
    operazioni: (operazioni || []).map(o => {
      const tipo = (tipi || []).find(t => t.TipoID === o.TipoID);
      return {
        // L'identificativo dell'operazione è la chiave di giunzione con la riga
        // del conto, che porta già lo stesso valore in `chiave`. Senza, l'ufficio
        // vede «Concime 25 kg» e non sa *quale* concime, anche se il nome sta
        // due campi più in là: due concimi diversi si fatturavano uguale.
        id: o.OperazioneID || '',
        tipoID: o.TipoID || '',
        // Il riferimento al prodotto viaggia accanto al nome, come sempre qui:
        // l'identificativo serve al listino, il nome a leggere il documento fra
        // due anni anche se quel prodotto è stato cancellato.
        prodottoID: o.ConcimeID || o.SementeID || o.FitofarmacaID || '',
        nome: o.Tipo_operazione || tipo?.Nome || '',
        descrizione: o.Descrizione || '',
        quantita: o.Quantita === '' || o.Quantita == null ? null : Number(o.Quantita),
        unita: o.Unita || '',
        prezzo: prezzoPianta(o),
        prodotto: nomeProdotto(o),
        // Il settore dove è stata spuntata, col nome: piantumazione nelle aiuole e
        // nella siepe sono due lavori diversi. Arrivato dopo, senza alzare la versione.
        settore: o.SettoreNome || '',
        prato: !!o.Flag_prato && String(o.Flag_prato).trim() !== '',
        siepe: !!o.Flag_siepe && String(o.Flag_siepe).trim() !== '',
        // Un pezzo scelto dal catalogo dell'irrigazione, col codice del fornitore.
        ...(o.Pezzo ? { pezzo: true, codice: o.Codice || '' } : {}),
      };
    }),
    // Le righe viaggiano con le quantità e senza prezzi: il listino sta in
    // ufficio ed è l'ufficio a decidere quanto vale ognuna. Il cantiere dice
    // cosa è stato fatto e quanto, che è la cosa che solo lui sa.
    righe: (visita.Conto || []).map(r => {
      const op = (operazioni || []).find(o => o.OperazioneID && o.OperazioneID === r.Chiave);
      return {
        // Una riga scritta a mano non nasce da niente e non aveva una chiave: a
        // ogni rapportino corretto l'ufficio non la riconosceva più e se la
        // ritrovava due volte. Adesso porta la sua, presa dalla riga stessa.
        chiave: r.Chiave || (r.RigaID ? 'riga-' + r.RigaID : ''),
        voceID: r.VoceID || '',
        voce: r.Voce || '',
        quantita: r.Quantita === '' || r.Quantita == null ? null : Number(r.Quantita),
        unita: r.Unita || '',
        prezzo: prezzoPianta(op),
        // Il verde dice se il suo peso è quello della discarica o una stima a
        // occhio, e da quale conferimento viene. Solo sul verde, e senza alzare
        // la versione: un ufficio che non lo conosce lo ignora.
        ...(r.VoceID === VOCE_VERDE ? pesataDelVerde(op || r) : {}),
        // Un pezzo dell'irrigazione porta il suo codice: è con quello che l'ufficio
        // trova il prezzo, e il nome non basta — cambia una parola e non si trova
        // più. Senza alzare la versione: un ufficio che non lo conosce vede una riga
        // scritta a mano, com'era prima.
        ...(op && op.Pezzo ? { pezzo: true, codice: op.Codice || '' } : {}),
      };
    }),
    // Niente «prossimo intervento»: quello che c'è da fare la prossima volta è
    // una prenotazione, e viaggia col suo documento. Scriverlo anche qui voleva
    // dire due posti dove cercarlo e due da tenere allineati.
    note: visita.Note_visita || '',
    // Pagato sul posto, in contanti: quanto si è preso davvero e quando. In ufficio
    // il conto si fa lo stesso, e va dritto fra i chiusi. Arrivato senza alzare la
    // versione: un ufficio che non lo conosce lo ignora, e il conto resta da pagare.
    ...(incassoDellaVisita(visita) ? { incasso: incassoDellaVisita(visita) } : {}),
  };
}

// L'incasso scritto sulla visita, se c'è e dice un numero: un «Pagato sul posto»
// senza cifra non è un incasso, e `saveVisita()` non lo lascia salvare.
function incassoDellaVisita(visita) {
  const i = visita && visita.Incasso;
  if (!i) return null;
  const testo = String(i.Importo == null ? '' : i.Importo).replace(',', '.').trim();
  const importo = testo === '' ? NaN : Number(testo);
  if (isNaN(importo) || importo < 0) return null;
  return { importo: Number(importo.toFixed(2)), data: i.Data || visita.Data || '' };
}

function minutiRapportino(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

// Rilegge un documento arrivato da fuori. Non si fida di niente: un file può
// essere troncato, scritto da una versione futura, o non essere un rapportino.
function leggiRapportino(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (!doc || doc.tipo !== 'rapportino') throw new Error('Questo file non è un rapportino');
  const versione = Number(doc.versione) || 0;
  // Finché si è in costruzione non si converte niente: o è di questa versione,
  // o non si legge. Archiviare un documento monco senza dirlo a nessuno è il
  // guasto peggiore che possa capitare qui dentro.
  if (versione !== VERSIONE_RAPPORTINO) {
    throw new Error(`Rapportino della versione ${versione || '?'}: questa app legge la ${VERSIONE_RAPPORTINO}`);
  }
  if (!doc.id) throw new Error('Rapportino senza identificativo');
  return {
    ...doc,
    versione,
    revisione: Number(doc.revisione) || 1,
    cliente: doc.cliente || { id: '', nome: '' },
    ore: doc.ore || { fasce: [], totale: 0 },
    operazioni: Array.isArray(doc.operazioni) ? doc.operazioni : [],
    righe: Array.isArray(doc.righe) ? doc.righe : [],
  };
}

// Il nome del file porta data e cliente perché la cartella di Drive resti
// leggibile a occhio, e l'identificativo perché due lavori dallo stesso cliente
// nello stesso giorno non si sovrascrivano.
function nomeFileRapportino(doc) {
  const pulito = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const data = (doc.data || '').slice(0, 10) || 'senza-data';
  return `${data}-${pulito(doc.cliente?.nome) || 'cliente'}-${doc.id}.json`;
}

// ── L'APPUNTAMENTO COME DOCUMENTO ──
// Il secondo documento che le due app si scambiano, e va nella direzione opposta
// al rapportino solo nel tempo: il cantiere prenota, l'ufficio pianifica. Nasce
// perché il prossimo intervento scritto su una visita è una nota — «torna a
// marzo» — mentre una prenotazione è una richiesta di mettere qualcosa in
// calendario, e le due cose non si assomigliano abbastanza da condividere un
// campo.
//
// Denormalizzato come il rapportino, e per lo stesso motivo: l'ufficio deve
// poterlo leggere anche se quel cliente non ce l'ha ancora in anagrafica.
//
// **Un campo di testo, non due.** Portava un «cosa c'è da fare» accanto alle
// note, ed erano due caselle per dire la stessa cosa: una delle due restava
// sempre indietro, e in ufficio arrivavano da riunire. Quello che c'è da fare si
// scrive nelle note, che sono anche l'unica cosa che fa il giro completo — da lì
// finiscono sull'agenda e tornano in giardino.

const VERSIONE_APPUNTAMENTO = 3;

// ── I TIPI DI LAVORO ──
// Le etichette che si mettono prenotando — potature, prato — perché guardando la
// lavagna si veda a colpo d'occhio che lavori ci sono da fare, senza leggere le
// note di ognuno. Stanno qui perché le usano tutte e tre le app: chi prenota dal
// telefono, chi dal telefono del capo, e l'ufficio che le legge sui cartellini.
// Per aggiungerne una basta una riga.
//
// Il colore sta solo sull'etichetta, e l'etichetta è **piena** — fondo colorato,
// scritta bianca, in minuscolo — apposta: in lavagna verde e blu sono già degli
// stati, «confermato» e «fatto», scritti in maiuscolo su una pastiglia chiara.
// Due segni diversi per due cose diverse, e la parola c'è sempre.
const TIPI_LAVORO = [
  { id: 'potature', nome: 'Potature', colore: '#2d6cdf' },
  { id: 'prato', nome: 'Prato', colore: '#4b8a2a' },
];

// Un elenco di tipi letto da qualunque parte: un array, o la stringa che arriva da
// un modulo. Quelli che non si conoscono restano — un telefono più nuovo può
// averne uno in più — e si leggono col loro nome nudo.
function tipiLavoro(grezzo) {
  const lista = Array.isArray(grezzo) ? grezzo : String(grezzo || '').split(',');
  return [...new Set(lista.map(t => String(t || '').trim()).filter(Boolean))];
}

function tipoLavoro(id) {
  return TIPI_LAVORO.find(t => t.id === id) || { id, nome: id, colore: '#6b6458' };
}

// ── LE SETTIMANE ──
// Un appuntamento non si fissa in un giorno preciso ma in una settimana, e una
// settimana si identifica col **lunedì che la apre**: una data sola, che si
// ordina da sé e non ha i pasticci di capodanno dei numeri di settimana (la
// settimana 1 può cominciare a dicembre). Il numero resta per leggerla.
//
// Sta qui perché la usano tutte e due le app, e due definizioni di «quale
// settimana» che divergono sarebbero peggio di nessuna.

// Una data come la scrivono i documenti: aaaa-mm-gg, letta in ora locale. Non
// toISOString, che passa per UTC e a Trento restituisce il giorno prima per
// tutta la sera.
function dataISO(data) {
  const d = data instanceof Date ? data : new Date(data);
  if (isNaN(d)) return '';
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
    '-' + String(d.getDate()).padStart(2, '0');
}

function lunediDellaSettimana(data) {
  const d = new Date(data);
  if (isNaN(d)) return '';
  // Mezzogiorno, non mezzanotte: con l'ora legale e i fusi, una data a
  // mezzanotte scivola al giorno prima passando per toISOString.
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dataISO(d);
}

// La settimana 1 è quella che contiene il 1° gennaio, e le settimane partono di
// lunedì. È come si contano sul calendario appeso in ufficio, ed è la regola che
// conta: se il capo o il commercialista dicono «settimana 40» deve essere la
// stessa di qui.
//
// Non è la regola ISO, che fa partire la settimana 1 dal primo giovedì e ogni
// tanto tira fuori una settimana 53 a fine dicembre. Le due coincidono per quasi
// tutto l'anno e divergono solo a cavallo di capodanno.
function lunediDellaPrimaSettimana(anno) {
  return lunediDellaSettimana(new Date(anno, 0, 1));
}

function numeroSettimana(data) {
  const lunedi = lunediDellaSettimana(data);
  if (!lunedi) return 0;
  // A quale anno appartiene questa settimana? A fine dicembre può già essere la
  // prima dell'anno dopo, e i primi giorni di gennaio possono essere ancora
  // dell'anno prima: si guarda dove cade rispetto ai due inizi possibili.
  const annoSolare = Number(lunedi.slice(0, 4));
  let anno = annoSolare + 1;
  let primo = lunediDellaPrimaSettimana(anno);
  if (lunedi < primo) {
    anno = annoSolare;
    primo = lunediDellaPrimaSettimana(anno);
    if (lunedi < primo) primo = lunediDellaPrimaSettimana(--anno);
  }
  const giorni = (new Date(lunedi + 'T12:00:00') - new Date(primo + 'T12:00:00')) / 86400000;
  return 1 + Math.round(giorni / 7);
}

// Come si scrive una settimana, ovunque compaia: «dal 22/06 · settimana 26».
// L'anno compare solo quando non è quello in corso: un 2029 battuto al posto di
// 2026 si leggeva «dal 24/09 · settimana 39», identico a quello giusto, e il
// lavoro spariva fra quelli «per più avanti» senza che niente lo dicesse.
function etichettaSettimana(lunedi) {
  if (!lunedi) return '';
  const d = new Date(lunedi + 'T12:00:00');
  if (isNaN(d)) return '';
  const giorno = String(d.getDate()).padStart(2, '0');
  const mese = String(d.getMonth() + 1).padStart(2, '0');
  const anno = d.getFullYear() === new Date().getFullYear() ? '' : '/' + d.getFullYear();
  return `dal ${giorno}/${mese}${anno} · settimana ${numeroSettimana(d)}`;
}

function costruisciAppuntamento({ prenotazione, cliente }) {
  return {
    tipo: 'appuntamento',
    versione: VERSIONE_APPUNTAMENTO,
    id: prenotazione.PrenotazioneID,
    revisione: (Number(prenotazione.Revisione) || 0) + 1,
    creato: new Date().toISOString(),
    cliente: {
      id: (cliente && cliente.ClienteID) || prenotazione.ClienteID || '',
      nome: (cliente && cliente.Cliente) || prenotazione.Cliente || '',
      indirizzo: (cliente && cliente.Indirizzo) || '',
      citta: (cliente && cliente.Citta) || '',
      // Il numero per raggiungerlo, scritto prenotando: quello detto al telefono
      // vince su quello che c'era in anagrafica. In ufficio sta sul cartellino e
      // riempie la scheda del cliente. Arrivato dopo, senza alzare la versione: il
      // file passa dallo script ma non si legge da lì, e nell'agenda non va.
      telefono: String(prenotazione.Telefono || (cliente && cliente.Telefono) || '').trim(),
    },
    ore: Number(prenotazione.Ore) || 0,
    // La settimana in cui andrebbe fatto, scritta come il lunedì che la apre.
    // Non un giorno preciso: quando si prenota in giardino il giorno non si sa
    // ancora, e fingere di saperlo vorrebbe dire spostarlo tre volte.
    settimana: prenotazione.Settimana ? lunediDellaSettimana(prenotazione.Settimana) : '',
    requisiti: String(prenotazione.Requisiti || '').split(',').map(r => r.trim()).filter(r => r),
    // Arrivato dopo, senza alzare la versione: un appuntamento che non lo porta
    // non è un sopralluogo, ed è quello che erano tutti prima.
    sopralluogo: prenotazione.Sopralluogo === 'Sì' || prenotazione.Sopralluogo === true,
    note: prenotazione.Note || '',
    // Chi ha prenotato, col nome scritto nelle impostazioni della sua app: in
    // lavagna il cartellino dice «prenotato da Matteo», e chi pianifica sa a chi
    // chiedere. Arrivato dopo, senza alzare la versione: un appuntamento che non
    // lo porta dice solo «prenotato».
    prenotatoDa: String(prenotazione.PrenotatoDa || '').trim(),
    // Potature, prato: arrivati dopo, senza alzare la versione. Senza, non dice
    // che lavoro è, ed è quello che erano tutti prima.
    tipi: tipiLavoro(prenotazione.Tipi),
  };
}

function leggiAppuntamento(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (!doc || doc.tipo !== 'appuntamento') throw new Error('Questo file non è un appuntamento');
  const versione = Number(doc.versione) || 0;
  // Finché si è in costruzione non si converte niente: o è di questa versione,
  // o non si legge. Un documento letto male è peggio di uno rifiutato.
  if (versione !== VERSIONE_APPUNTAMENTO) {
    throw new Error(`Appuntamento della versione ${versione || '?'}: questa app legge la ${VERSIONE_APPUNTAMENTO}`);
  }
  if (!doc.id) throw new Error('Appuntamento senza identificativo');
  return {
    ...doc,
    versione,
    revisione: Number(doc.revisione) || 1,
    cliente: doc.cliente || { id: '', nome: '' },
    ore: Number(doc.ore) || 0,
    settimana: doc.settimana || '',
    requisiti: Array.isArray(doc.requisiti) ? doc.requisiti : [],
    sopralluogo: !!doc.sopralluogo,
    prenotatoDa: String(doc.prenotatoDa || '').trim(),
    tipi: tipiLavoro(doc.tipi),
  };
}

// Come si legge sul cartellino. «Prenotato dal cantiere» e «dal capo» dicevano un
// ruolo e non una persona, e a chi lo leggeva suonava male: adesso c'è il nome, e
// senza nome solo «prenotato».
function origineDellaPrenotazione(doc) {
  const chi = String((doc && doc.prenotatoDa) || '').trim();
  return chi ? 'prenotato da ' + chi : 'prenotato';
}

function nomeFileAppuntamento(doc) {
  const pulito = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const quando = (doc.settimana || '').slice(0, 10) || 'senza-settimana';
  return `${quando}-${pulito(doc.cliente && doc.cliente.nome) || 'cliente'}-${doc.id}.json`;
}

// ── L'AGENDA COME DOCUMENTO ──
// Il terzo documento, e il primo che va **dall'ufficio al cantiere**: le mezze
// giornate già pianificate, così chi è in giardino sa dove si va domani senza
// telefonare in ufficio.
//
// Porta **solo** giorno, mezza giornata, ora, nome del cliente e note. Non
// indirizzi, non telefoni, non stime ore, non prezzi: viaggia per un indirizzo che è pubblico per
// chi lo conosce, e quello che non parte non si può perdere per strada. Le note
// sono lì perché sono l'unica cosa che fa il giro completo — il cantiere le
// scrive prenotando, l'ufficio le tiene sul cartellino, e tornano in giardino.
// L'ora è arrivata dopo, senza alzare la versione: è quella detta al cliente, e
// in giardino è la cosa che serve di più. Un telefono vecchio semplicemente non
// la mostra; un'agenda vecchia arriva senza, che vuol dire «ora non fissata».
//
// Dieci appuntamenti e non tutti: è l'orizzonte che serve in cantiere. Oltre, la
// pianificazione cambia ancora e una lista lunga sarebbe una lista sbagliata.

const VERSIONE_AGENDA = 1;
const APPUNTAMENTI_IN_AGENDA = 10;

// L'ordine è quello della lavagna letta da sinistra: prima il giorno, poi la
// mattina e poi il pomeriggio.
function primaLaMattina(mezza) {
  return mezza === 'pomeriggio' ? '2' : '1';
}

// Prende i lavori della lavagna e ne ricava l'agenda. Solo quelli che hanno un
// giorno: un lavoro ancora in colonna non ha un momento suo, e metterlo in agenda
// vorrebbe dire prometterlo.
// Quali lavori finiscono in agenda: in un posto solo, perché i contatti che
// viaggiano coi sopralluoghi devono essere quelli degli stessi appuntamenti.
function lavoriInAgenda(lavori, da) {
  return (lavori || [])
    .filter(l => l && l.giorno && l.giorno >= da)
    .sort((a, b) => (a.giorno + primaLaMattina(a.mezza) + (a.ora || '')).localeCompare(
      b.giorno + primaLaMattina(b.mezza) + (b.ora || '')))
    .slice(0, APPUNTAMENTI_IN_AGENDA);
}

function costruisciAgenda(lavori, oggi) {
  const da = oggi ? dataISO(oggi) : dataISO(new Date());
  const voci = lavoriInAgenda(lavori, da)
    .map(l => ({
      giorno: l.giorno,
      mezza: l.mezza === 'pomeriggio' ? 'pomeriggio' : 'mattina',
      ora: /^\d{2}:\d{2}$/.test(l.ora || '') ? l.ora : '',
      cliente: l.cliente || '',
      // Di un'assenza va il nome e non il perché: l'agenda si legge senza chiave,
      // e «visita medica» accanto a un nome non deve uscire dall'ufficio.
      note: l.assenza ? '' : l.note || '',
      // Se è un sopralluogo, e quale. Non dicono niente di nessuno — un sì/no e
      // un codice — e servono al telefono per elencare i sopralluoghi anche
      // senza la chiave. Arrivati dopo, senza alzare VERSIONE_AGENDA. Il codice
      // ora ce l'hanno tutti: è quello con cui il telefono ritrova via e telefono
      // di un appuntamento nel file che arriva con la chiave.
      sopralluogo: !!l.sopralluogo,
      id: l.id || '',
    }));
  return {
    tipo: 'agenda',
    versione: VERSIONE_AGENDA,
    aggiornata: new Date().toISOString(),
    da,
    appuntamenti: voci,
  };
}

function leggiAgenda(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (!doc || doc.tipo !== 'agenda') throw new Error('Questo file non è un\'agenda');
  const versione = Number(doc.versione) || 0;
  // Come per gli altri documenti: o è di questa versione, o si rifiuta. Mostrare
  // un\'agenda letta a metà manderebbe qualcuno nel posto sbagliato.
  if (versione !== VERSIONE_AGENDA) {
    throw new Error(`Agenda della versione ${versione || '?'}: questa app legge la ${VERSIONE_AGENDA}`);
  }
  return {
    tipo: 'agenda',
    versione,
    aggiornata: doc.aggiornata || '',
    da: doc.da || '',
    appuntamenti: (Array.isArray(doc.appuntamenti) ? doc.appuntamenti : [])
      .filter(a => a && a.giorno)
      .map(a => ({
        giorno: String(a.giorno).slice(0, 10),
        mezza: a.mezza === 'pomeriggio' ? 'pomeriggio' : 'mattina',
        ora: /^\d{2}:\d{2}$/.test(a.ora || '') ? a.ora : '',
        cliente: a.cliente || '',
        note: a.note || '',
        sopralluogo: !!a.sopralluogo,
        id: a.id || '',
      })),
  };
}

// ── I SOPRALLUOGHI COME DOCUMENTO ──
// Il secondo documento che va dall'ufficio al telefono, ed è l'unico che porta
// **dati di contatto**: via, telefono, mail di chi ha chiesto un sopralluogo.
// In giardino servono — dove andare, chi chiamare se il cancello è chiuso — e
// il cliente spesso non è ancora in nessuna anagrafica del telefono.
//
// Per questo **non sta nell'agenda**, che si legge con l'indirizzo dello script
// e basta. Sta in un file suo che lo script consegna **solo con la chiave**, e
// se la chiave sullo script non c'è non lo consegna a nessuno: chiuso finché
// qualcuno non lo apre apposta, non aperto finché qualcuno non se ne accorge.
//
// Solo i sopralluoghi già piazzati su una mezza giornata, da oggi in avanti:
// la stessa regola dell'agenda, e per la stessa ragione — uno ancora in colonna
// non ha un momento suo.
const VERSIONE_SOPRALLUOGHI = 1;

// `anagrafica` sono i clienti dell'ufficio ({nome, indirizzo, citta, telefono}):
// un lavoro normale non porta i contatti con sé, e il telefono li cerca lì.
function contattiAppuntamento(l, anagrafica) {
  const nome = String(l.cliente || '').trim().toLowerCase();
  const c = nome ? (anagrafica || []).find(x => x && String(x.nome || '').trim().toLowerCase() === nome) : null;
  // Quello scritto sul lavoro vince: è l'ultimo detto al telefono.
  return {
    id: l.id || '',
    via: l.via || (c && c.indirizzo) || '',
    paese: l.luogo || (c && c.citta) || '',
    telefono: l.telefono || (c && c.telefono) || '',
  };
}

function costruisciSopralluoghi(lavori, oggi, anagrafica) {
  const da = oggi ? dataISO(oggi) : dataISO(new Date());
  return {
    tipo: 'sopralluoghi',
    versione: VERSIONE_SOPRALLUOGHI,
    aggiornato: new Date().toISOString(),
    da,
    sopralluoghi: (lavori || [])
      .filter(l => l && l.sopralluogo && l.giorno && l.giorno >= da)
      .sort((a, b) => (a.giorno + primaLaMattina(a.mezza) + (a.ora || '')).localeCompare(
        b.giorno + primaLaMattina(b.mezza) + (b.ora || '')))
      .slice(0, APPUNTAMENTI_IN_AGENDA)
      .map(l => ({
        id: l.id || '',
        giorno: l.giorno,
        mezza: l.mezza === 'pomeriggio' ? 'pomeriggio' : 'mattina',
        ora: /^\d{2}:\d{2}$/.test(l.ora || '') ? l.ora : '',
        cliente: l.cliente || '',
        paese: l.luogo || '',
        via: l.via || '',
        telefono: l.telefono || '',
        email: l.email || '',
        note: l.note || '',
      })),
    // Via e telefono di tutti gli appuntamenti in agenda, non solo dei
    // sopralluoghi: in giardino servono anche per un cliente di sempre, se il
    // telefono non lo ha in anagrafica o il cancello è chiuso. Stanno qui e non
    // nell'agenda per la stessa ragione dei sopralluoghi: questo file esce solo
    // con la chiave. Arrivati dopo, senza alzare VERSIONE_SOPRALLUOGHI.
    contatti: lavoriInAgenda(lavori, da)
      .filter(l => l.id)
      .map(l => contattiAppuntamento(l, anagrafica))
      .filter(c => c.via || c.telefono),
  };
}

function leggiSopralluoghi(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  // Lo script, quando rifiuta, risponde con un suo JSON d'errore: quel messaggio
  // — «chiave sbagliata», «manca la chiave» — è proprio quello da far leggere.
  if (doc && doc.status === 'error') throw new Error(doc.msg || 'il servizio ha rifiutato');
  if (!doc || doc.tipo !== 'sopralluoghi') throw new Error('Questo file non è un elenco di sopralluoghi');
  const versione = Number(doc.versione) || 0;
  if (versione !== VERSIONE_SOPRALLUOGHI) {
    throw new Error(`Sopralluoghi della versione ${versione || '?'}: questa app legge la ${VERSIONE_SOPRALLUOGHI}`);
  }
  return {
    tipo: 'sopralluoghi',
    versione,
    aggiornato: doc.aggiornato || '',
    da: doc.da || '',
    sopralluoghi: (Array.isArray(doc.sopralluoghi) ? doc.sopralluoghi : [])
      .filter(x => x && x.id && x.giorno)
      .map(x => ({
        id: String(x.id),
        giorno: String(x.giorno).slice(0, 10),
        mezza: x.mezza === 'pomeriggio' ? 'pomeriggio' : 'mattina',
        ora: /^\d{2}:\d{2}$/.test(x.ora || '') ? x.ora : '',
        cliente: x.cliente || '', paese: x.paese || '', via: x.via || '',
        telefono: x.telefono || '', email: x.email || '', note: x.note || '',
      })),
    // Un file di prima non li ha: vuol dire nessun contatto, non un errore.
    contatti: (Array.isArray(doc.contatti) ? doc.contatti : [])
      .filter(x => x && x.id)
      .map(x => ({ id: String(x.id), via: x.via || '', paese: x.paese || '', telefono: x.telefono || '' })),
  };
}

// Come si legge una mezza giornata: «Mar 23/06 mattina».
function etichettaMezzaGiornata(giorno, mezza) {
  const d = new Date(giorno + 'T12:00:00');
  if (isNaN(d)) return '';
  const nomi = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
  const gg = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${nomi[d.getDay()]} ${gg}/${mm} ${mezza === 'pomeriggio' ? 'pomeriggio' : 'mattina'}`;
}

// ── IL RILIEVO COME DOCUMENTO ──
// Il quarto documento, e il secondo che va dal cantiere all'ufficio. È il
// taccuino del preventivo: quello che si vede stando lì, scritto col cliente
// davanti, e che in ufficio diventa un preventivo con i prezzi addosso.
//
// **Dal giardino partono lavorazioni, non righe di preventivo.** Una lavorazione è
// un fatto misurato: «Siepe · 24 m · lauro 80-100 · sesto 0,40 · 10 h». Le righe
// col testo per il cliente, le quantità dei materiali e i prezzi li fa l'ufficio:
// scriverli in giardino voleva dire scrivere due volte la stessa cosa — la voce e
// una descrizione uguale sotto — e fare sul telefono conti che spettano a chi ha
// il listino. Il campo dice *cosa* e *quanto*, la cosa che solo lui sa.
//
// Denormalizzato come il rapportino: il nome della voce e la composizione
// dell'insieme viaggiano coi loro identificativi, perché l'ufficio deve poter
// leggere un rilievo anche fra due anni, anche se quell'insieme nel frattempo è
// cambiato o non c'è più.
//
// Una mezza giornata sono otto ore di manodopera: quattro d'orologio in due. Sta
// qui e non in una delle due app perché la usano entrambe — la lavagna per sapere
// quante mezze giornate occupa un lavoro, il rilievo per dire quanto ci vuole — e
// due idee diverse di quanto dura una mezza giornata sarebbero peggio di nessuna.
const ORE_MEZZA = 8;

// Le mezze giornate di un preventivo **non si stimano a parte**: sono le ore di
// manodopera, sommate e arrotondate per eccesso. Erano un numero col suo −/+, e
// le righe dicevano cosa c'era da fare senza dire quanto lavoro costava. Adesso
// le ore stanno sulla lavorazione e la lavagna ne riceve la somma. Per eccesso
// perché una mezza giornata cominciata è occupata: con 9 ore non si comincia un
// altro lavoro nel pomeriggio.
const VOCE_MANODOPERA = 'manodopera';
// Le piante si contano dal sesto, non da un coefficiente: è la voce che
// l'ufficio riconosce per farlo.
const VOCE_PIANTE = 'piante';

// Il numero scritto con la virgola, com'è scritto qui: «2,5» sono due ore e mezza,
// non una casella vuota.
function numeroDaTesto(valore) {
  if (valore === '' || valore == null) return 0;
  const n = Number(String(valore).replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

const alCentesimo = n => Math.round(n * 100) / 100;

// Le ore di un elenco di righe (di un preventivo): la voce manodopera e basta, e
// anche quella dentro una riga a corpo, fra i suoi componenti. Un noleggio a ore
// è in ore ma non è lavoro nostro, e non occupa la lavagna. Si arrotonda al
// centesimo prima di dividere: tre righe da 0,1 non devono fare
// 0,30000000000000004 e saltare alla mezza dopo.
function oreManodopera(righe) {
  const somma = (righe || []).reduce((t, r) => {
    if (!r) return t;
    const proprie = r.voceID === VOCE_MANODOPERA ? numeroDaTesto(r.quantita) : 0;
    return t + proprie + (Array.isArray(r.componenti) ? oreManodopera(r.componenti) : 0);
  }, 0);
  return alCentesimo(somma);
}

// Le ore di un rilievo stanno sulle lavorazioni.
function oreDelleLavorazioni(lavorazioni) {
  return alCentesimo((lavorazioni || []).reduce((t, l) => t + numeroDaTesto(l && l.ore), 0));
}

function mezzeDaOre(ore) {
  const n = Number(ore) || 0;
  return n > 0 ? Math.ceil(n / ORE_MEZZA) : 0;
}

// La formula è quella del foglio di calcolo della segretaria: metri diviso il
// sesto d'impianto, **più uno**, arrotondato per difetto. Il più uno è la pianta
// di testa: una siepe di 24 m a sesto 0,40 ne vuole 61, non 60, perché ce n'è una
// a ogni estremo. Sta qui perché la fanno tutte e due le app: il telefono la
// mostra mentre si scrive il sesto, l'ufficio la usa per il conto.
function pianteDaSesto(metri, sesto) {
  const m = parseFloat(String(metri).replace(',', '.'));
  const s = parseFloat(String(sesto).replace(',', '.'));
  if (isNaN(m) || isNaN(s) || m <= 0 || s <= 0) return null;
  // Il piccolo margine evita che 24 / 0,4 = 59,999… perda la pianta di testa.
  return Math.floor(m / s + 1 + 1e-9);
}

// Quante piante chiede una lavorazione: dal sesto quando si misura in metri (una
// fila), scritte a mano quando si misura un'area — su un'aiuola il sesto non dice
// quante file ci stanno.
function pianteDellaLavorazione(l) {
  if (!l) return null;
  if (l.unita === 'm' && numeroDaTesto(l.sesto) > 0) return pianteDaSesto(l.misura, l.sesto);
  const n = numeroDaTesto(l.piante);
  return n > 0 ? Math.round(n) : null;
}

const VERSIONE_RILIEVO = 1;

// Elenco chiuso perché sui preventivi scritti a mano la stessa unità compare in
// modi diversi — `cad` e `cad.` nello stesso mazzo — e due scritture non si
// sommano. Sono **le unità che usano già le voci di listino** (`h`, `n`, `kg`,
// `l`, `sacchi`, `m²`) più i metri lineari e l'a corpo: un elenco che non le
// coprisse farebbe scegliere al menù qualcos'altro, e una riga direbbe m² dove il
// modello dice n. È già successo.
const UNITA_RILIEVO = ['m²', 'ml', 'n', 'kg', 'l', 'h', 'sacchi', 'a corpo'];

// I quattro generi di lavorazione. **Insieme**: un'aiuola, una siepe — si misura
// una volta e i materiali li conta l'ufficio. **Voce**: una cosa del listino a
// misura, come il verde da smaltire. **Manodopera**: solo ore, per quello che non
// lascia materiali (una potatura). **Libera**: scritta a mano, quando non c'è
// niente che le somigli.
const GENERI_LAVORAZIONE = ['insieme', 'voce', 'manodopera', 'libera'];

function lavorazioneDalTelefono(l) {
  return {
    id: l.LavID || '',
    genere: GENERI_LAVORAZIONE.includes(l.Genere) ? l.Genere : 'libera',
    nome: l.Nome || '',
    insieme: l.Genere === 'insieme' ? {
      id: l.TipoID || '',
      nome: l.Nome || '',
      // Le lavorazioni spuntate del settore, con il loro nome: anche quelle senza
      // voce, che sono manodopera, dicono all'ufficio cosa c'è da fare.
      componenti: (l.Componenti || []).map(c => ({
        tipoID: c.TipoID || '', nome: c.Nome || '', voceID: c.VoceID || '', voce: c.Voce || '', unita: c.Unita || '',
      })),
    } : null,
    voceID: l.Genere === 'voce' ? (l.VoceID || '') : '',
    misura: numeroDaTesto(l.Misura),
    unita: l.Unita || '',
    pianta: l.Pianta || '',
    sesto: numeroDaTesto(l.Sesto),
    piante: numeroDaTesto(l.Piante),
    // Piante e stile, scritti in giardino: «perenni da sole, stile naturale».
    // Arrivato dopo, senza alzare VERSIONE_RILIEVO: un rilievo di prima non ce
    // l'ha, e porta la pianta col sesto o il numero, che valgono ancora.
    stile: l.Stile || '',
    ore: numeroDaTesto(l.Ore),
    note: l.Note || '',
  };
}

// Cosa manca a una lavorazione perché l'ufficio ci possa fare un preventivo. Sta
// qui perché i rilievi si scrivono in due posti — in giardino e alla scrivania —
// e due idee diverse di «completo» farebbero partire dall'ufficio quello che il
// telefono avrebbe fermato. Lavora sulla forma del documento (`leggiLavorazione`).
function lavorazioneIncompleta(l) {
  const nome = l.nome || 'la lavorazione';
  const conPiante = l.genere === 'insieme' && l.insieme &&
    (l.insieme.componenti || []).some(c => c.voceID === VOCE_PIANTE || c.tipoID === 'piantumazione');
  if ((l.genere === 'manodopera' || l.genere === 'libera') && !String(l.nome || '').trim()) {
    return 'Scrivi cosa c\'è da fare nella lavorazione di sole ore';
  }
  // Un settore senza niente di spuntato non dice cosa c'è da fare.
  if (l.genere === 'insieme' && !(l.insieme && (l.insieme.componenti || []).length)) {
    return `Spunta cosa c'è da fare in «${nome}»`;
  }
  // Misura e ore non si chiedono: spesso escono dopo, dalle misure prese col
  // metro o dal disegno, e fermare il rilievo in giardino per un numero che non
  // c'è ancora voleva dire inventarlo. In ufficio i componenti senza misura restano
  // da scrivere, e un lavoro senza ore va in lavagna largo il minimo: tutti e due
  // lo dicono.
  // Quante piante e quali le decide l'ufficio: dal campo partono la misura e una
  // descrizione di piante e stile, ed è quella che non si può più chiedere dopo.
  // Un rilievo di prima, con la pianta scritta, vale ancora.
  if (conPiante && !String(l.stile || '').trim() && !String(l.pianta || '').trim()) {
    return `Scrivi piante e stile di «${nome}»`;
  }
  return '';
}

function costruisciRilievo({ rilievo, cliente, voci }) {
  const perID = {};
  (voci || []).forEach(v => { perID[v.VoceID] = v; });
  const lavorazioni = (rilievo.Lavorazioni || []).map(lavorazioneDalTelefono);
  // Un rilievo salvato sul telefono prima delle lavorazioni porta le righe di
  // allora: partono come lavorazioni, così l'ufficio ne legge un genere solo.
  (rilievo.Righe || []).forEach(r => lavorazioni.push(lavorazioneDaRiga({
    id: r.RigaID, voceID: r.VoceID,
    voce: r.Voce || (perID[r.VoceID] && perID[r.VoceID].Nome) || '',
    descrizione: r.Descrizione, quantita: numeroDaTesto(r.Quantita), unita: r.Unita,
  })));
  const ore = oreDelleLavorazioni(lavorazioni);
  return {
    tipo: 'rilievo',
    versione: VERSIONE_RILIEVO,
    id: rilievo.RilievoID,
    revisione: (Number(rilievo.Revisione) || 0) + 1,
    creato: new Date().toISOString(),
    // L'anagrafica scritta sul rilievo vince su quella del telefono: è quello che
    // si è visto e chiesto stando lì. Telefono e mail sono arrivati dopo, senza
    // alzare VERSIONE_RILIEVO: un ufficio che non li conosce li ignora, un
    // rilievo vecchio arriva senza — che vuol dire «non scritti».
    cliente: (() => {
      const a = rilievo.Anagrafica || {};
      return {
        id: (cliente && cliente.ClienteID) || rilievo.ClienteID || '',
        nome: a.Cliente || (cliente && cliente.Cliente) || rilievo.Cliente || '',
        indirizzo: a.Indirizzo || (cliente && cliente.Indirizzo) || '',
        citta: a.Citta || (cliente && cliente.Citta) || '',
        telefono: a.Telefono || '',
        email: a.Email || '',
      };
    })(),
    // Il sopralluogo della lavagna da cui nasce, se nasce da uno.
    sopralluogo: rilievo.SopralluogoID || '',
    // Il rilievo aspetta un numero che esce dal CAD — l'area del prato, lo schema
    // degli irrigatori — e finché non arriva non è finito. Era tutto quello che
    // diceva il «tipo di lavoro» che c'era prima, ed è l'unica cosa rimasta.
    disegno: !!rilievo.Disegno,
    lavorazioni,
    // Ore e mezze escono dalle lavorazioni, non da un campo a parte: lo stesso
    // fatto misurato una volta sola. Viaggiano scritte lo stesso, perché un
    // ufficio che le legge non deve rifare il conto, e `mezze` c'era già.
    ore,
    mezze: mezzeDaOre(ore),
    note: rilievo.Note || '',
  };
}

// I rilievi mandati prima delle lavorazioni portano `righe`, con la descrizione
// per il cliente già scritta in giardino. Si leggono come lavorazioni, senza
// alzare VERSIONE_RILIEVO: una riga di manodopera è manodopera, ogni altra è una
// voce a misura — e la descrizione scritta allora resta, perché qualcuno l'ha
// pensata.
function lavorazioneDaRiga(r) {
  const manodopera = r.voceID === VOCE_MANODOPERA;
  return {
    id: r.id || '',
    genere: manodopera ? 'manodopera' : (r.voceID ? 'voce' : 'libera'),
    nome: manodopera ? (r.descrizione || 'Manodopera') : (r.voce || r.descrizione || ''),
    insieme: null,
    voceID: manodopera ? '' : (r.voceID || ''),
    misura: manodopera ? 0 : numeroDaTesto(r.quantita),
    unita: manodopera ? '' : (r.unita || ''),
    pianta: '', sesto: 0, piante: 0, stile: '',
    ore: manodopera ? numeroDaTesto(r.quantita) : 0,
    note: '',
    descrizione: manodopera ? '' : (r.descrizione || ''),
  };
}

function leggiLavorazione(l) {
  const ins = l.insieme;
  return {
    id: l.id || '',
    genere: GENERI_LAVORAZIONE.includes(l.genere) ? l.genere : 'libera',
    nome: l.nome || '',
    insieme: ins ? {
      id: ins.id || '', nome: ins.nome || '',
      componenti: (Array.isArray(ins.componenti) ? ins.componenti : []).map(c => ({
        tipoID: c.tipoID || '', nome: c.nome || '', voceID: c.voceID || '', voce: c.voce || '', unita: c.unita || '',
      })),
    } : null,
    voceID: l.voceID || '',
    misura: numeroDaTesto(l.misura),
    unita: l.unita || '',
    pianta: l.pianta || '',
    sesto: numeroDaTesto(l.sesto),
    piante: numeroDaTesto(l.piante),
    stile: l.stile || '',
    ore: numeroDaTesto(l.ore),
    note: l.note || '',
    descrizione: l.descrizione || '',
  };
}

function leggiRilievo(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (!doc || doc.tipo !== 'rilievo') throw new Error('Questo file non è un rilievo');
  const versione = Number(doc.versione) || 0;
  // La solita regola della modalità costruzione: o è di questa versione, o si
  // rifiuta dicendolo. Un rilievo letto a metà diventa un preventivo sbagliato,
  // e un preventivo sbagliato si firma.
  if (versione !== VERSIONE_RILIEVO) {
    throw new Error(`Rilievo della versione ${versione || '?'}: questa app legge la ${VERSIONE_RILIEVO}`);
  }
  if (!doc.id) throw new Error('Rilievo senza identificativo');
  const lavorazioni = Array.isArray(doc.lavorazioni)
    ? doc.lavorazioni.map(leggiLavorazione)
    : (Array.isArray(doc.righe) ? doc.righe : []).map(lavorazioneDaRiga);
  const { righe, ...resto } = doc;
  return {
    ...resto,
    versione,
    revisione: Number(doc.revisione) || 1,
    cliente: {
      id: '', nome: '', indirizzo: '', citta: '', telefono: '', email: '',
      ...(doc.cliente || {}),
    },
    sopralluogo: doc.sopralluogo || '',
    // I rilievi mandati prima portano il vecchio «lavoro» invece di «disegno»: due
    // dei quattro tipi aspettavano il CAD, e si leggono ancora così. Senza alzare
    // VERSIONE_RILIEVO — un campo in meno da guardare, non un formato diverso.
    disegno: !!doc.disegno || ['prato-rotoli', 'irrigazione'].includes(doc.lavoro),
    lavorazioni,
    // I rilievi di prima delle ore sulle righe portano solo le mezze contate a
    // mano: valgono ancora, e `ore` assente vuol dire questo.
    ore: Number(doc.ore) || 0,
    mezze: Number(doc.mezze) || 0,
    note: doc.note || '',
  };
}

function nomeFileRilievo(doc) {
  const pulito = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  const quando = (doc.creato || '').slice(0, 10) || 'senza-data';
  return `${quando}-${pulito(doc.cliente && doc.cliente.nome) || 'cliente'}-${doc.id}.json`;
}

// ── LO SMALTIMENTO DEL VERDE ──
// In giardino il verde si stima a occhio; in discarica lo pesano, e il certificato
// dice il peso vero di tutto il cassone. Il **conferimento** è la quadratura fra le
// due cose: il peso del certificato si ripartisce sui lavori il cui verde era nel
// cassone, in proporzione a quanto si era stimato, e le loro stime diventano pesi.
// Nel cassone c'è anche verde che non è di nessun cliente: è la riga «Altro», che
// si stima a occhio come le altre e si prende quello che avanza.
const VOCE_VERDE = 'smaltimento-verde';
const VERSIONE_CONFERIMENTO = 1;
// I pesi si arrotondano alla decina: un lavoro da 137 kg stimati non è più preciso
// di uno da 140, e il cliente legge meglio il secondo. Quello che avanza
// dall'arrotondamento va su Altro, e non su un cliente.
const ARROTONDA_VERDE = 10;

// Un peso è di un conferimento, scritto a mano da un certificato già in mano (i
// lavori grossi, con due o tre scarichi pesati uno per uno), o una stima.
function pesataDelVerde(x) {
  const pesato = !!x && !!x.Pesato && String(x.Pesato).trim() !== '';
  const stima = x && x.Stima !== '' && x.Stima != null && !isNaN(Number(x.Stima)) ? Number(x.Stima) : null;
  return {
    pesato,
    ...(pesato && x.Conferimento ? { conferimento: String(x.Conferimento) } : {}),
    ...(pesato && stima != null ? { stima } : {}),
  };
}

// `righe` sono i lavori nel cassone, ognuno con la sua stima e, se l'ha scritto a
// mano, il suo peso (`fisso`). Quelli senza peso scritto si dividono quello che
// resta del certificato in proporzione alle stime, Altro compreso; Altro prende
// quello che avanza. Non può andare sotto zero: se l'arrotondamento per eccesso
// supera il certificato, si toglie una decina a chi è stato arrotondato di più.
function ripartisciConferimento(totale, righe, stimaAltro) {
  const T = Number(totale) || 0;
  const conStima = x => Math.max(0, Number(x) || 0);
  const lista = (righe || []).map(r => ({
    chiave: r.chiave, stima: conStima(r.stima),
    fisso: r.fisso === '' || r.fisso == null || isNaN(Number(r.fisso)) ? null : Math.max(0, Number(r.fisso)),
  }));
  const altroStima = conStima(stimaAltro);
  const fissi = lista.filter(r => r.fisso != null);
  const liberi = lista.filter(r => r.fisso == null);
  const restante = T - fissi.reduce((s, r) => s + r.fisso, 0);
  const S = liberi.reduce((s, r) => s + r.stima, 0) + altroStima;
  const esatto = new Map();
  lista.forEach(r => {
    if (r.fisso != null) r.kg = r.fisso;
    else {
      const x = S > 0 && restante > 0 ? restante * r.stima / S : 0;
      esatto.set(r, x);
      r.kg = Math.round(x / ARROTONDA_VERDE) * ARROTONDA_VERDE;
    }
  });
  let altro = T - lista.reduce((s, r) => s + r.kg, 0);
  while (altro < 0) {
    const giu = liberi.filter(r => r.kg >= ARROTONDA_VERDE)
      .sort((a, b) => (b.kg - esatto.get(b)) - (a.kg - esatto.get(a)))[0];
    if (!giu) break;
    giu.kg -= ARROTONDA_VERDE;
    altro += ARROTONDA_VERDE;
  }
  const stimeTutte = lista.reduce((s, r) => s + r.stima, 0) + altroStima;
  let errore = '';
  if (T <= 0) errore = 'Scrivi i kg del certificato';
  else if (altro < 0) errore = 'I pesi scritti a mano fanno più del certificato';
  else if (S <= 0 && liberi.length && restante > 0) errore = 'Nessuna stima da cui ripartire: scrivi i pesi a mano';
  return {
    righe: lista.map(r => ({ chiave: r.chiave, stima: r.stima, kg: r.kg, fisso: r.fisso != null })),
    altro: Math.max(0, Number(altro.toFixed(2))),
    // Di quanto le stime erano sotto o sopra il peso vero: 1,25 vuol dire che il
    // cassone pesava un quarto più di quanto si era detto.
    fattore: stimeTutte > 0 && T > 0 ? T / stimeTutte : null,
    errore,
  };
}

// `lavori` porta per ognuno il rapportino (l'id della visita), cliente e data per
// leggerlo da solo, e stima e peso. Un conferimento sbagliato si annulla: torna
// con la revisione alzata e `annullato`, e le stime tornano al loro posto.
function costruisciConferimento({ id, data, certificato, kg, altro, lavori, revisione, annullato, da }) {
  return {
    tipo: 'conferimento',
    versione: VERSIONE_CONFERIMENTO,
    id: id || 'conf-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    revisione: Number(revisione) || 1,
    creato: new Date().toISOString(),
    da: String(da || ''),
    data: String(data || '').slice(0, 10),
    certificato: String(certificato || '').trim(),
    kg: Number(kg) || 0,
    altro: { stima: Number(altro && altro.stima) || 0, kg: Number(altro && altro.kg) || 0 },
    lavori: (lavori || []).map(l => ({
      rapportino: String(l.rapportino || ''),
      chiave: String(l.chiave || ''),
      cliente: String(l.cliente || ''),
      data: String(l.data || '').slice(0, 10),
      stima: Number(l.stima) || 0,
      kg: Number(l.kg) || 0,
    })),
    ...(annullato ? { annullato: String(annullato) } : {}),
  };
}

function leggiConferimento(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (!doc || doc.tipo !== 'conferimento') throw new Error('Questo file non è un conferimento del verde');
  const versione = Number(doc.versione) || 0;
  if (versione !== VERSIONE_CONFERIMENTO) {
    throw new Error(`Conferimento della versione ${versione || '?'}: questa app legge la ${VERSIONE_CONFERIMENTO}`);
  }
  if (!doc.id) throw new Error('Conferimento senza identificativo');
  if (!(Number(doc.kg) > 0)) throw new Error('Conferimento senza peso');
  return {
    ...costruisciConferimento({ ...doc, altro: doc.altro || {} }),
    id: String(doc.id), creato: doc.creato || '', versione,
  };
}

// ── L'ANAGRAFICA CONDIVISA ──
// Una sola anagrafica, che tiene l'ufficio in clienti.json: è il file che il
// backup del PC copre. Il telefono la scarica — con la chiave, perché porta
// telefoni e mail di persone vere — e quando crea o corregge un cliente manda
// una **modifica**: un documento piccolo con i soli campi cambiati, che l'ufficio
// applica appena si apre. Solo i campi cambiati, così se dal telefono si corregge
// la via e in ufficio il numero, restano giuste tutte e due.
const VERSIONE_CLIENTE = 1;
const VERSIONE_ANAGRAFICA = 1;

// I campi che l'anagrafica ha in comune, coi nomi dell'ufficio e del telefono. Il
// resto — il prato, la siepe, le coordinate — è del telefono e resta lì.
const CAMPI_CLIENTE = [
  ['nome', 'Cliente'], ['indirizzo', 'Indirizzo'], ['citta', 'Citta'],
  ['telefono', 'Telefono'], ['email', 'Email'], ['note', 'Note_cliente'],
];

// `cliente` è quello del telefono; `campi` i nomi (dell'ufficio) da mandare, o
// tutti per un cliente nuovo. Il nome viaggia sempre: lo script ci fa il nome del
// file, e l'ufficio lo legge se non trova il codice.
function costruisciModificaCliente({ cliente, campi, nuovo, da }) {
  const c = cliente || {};
  const quali = nuovo || !campi ? CAMPI_CLIENTE.map(([k]) => k) : campi;
  const dati = { id: String(c.ClienteID || ''), nome: String(c.Cliente || '').trim() };
  CAMPI_CLIENTE.forEach(([k, t]) => { if (quali.includes(k)) dati[k] = String(c[t] || '').trim(); });
  return {
    tipo: 'cliente',
    versione: VERSIONE_CLIENTE,
    id: 'cli-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    creato: new Date().toISOString(),
    nuovo: !!nuovo,
    da: String(da || ''),
    cliente: dati,
  };
}

function leggiModificaCliente(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (!doc || doc.tipo !== 'cliente') throw new Error('Questo file non è una modifica a un cliente');
  const versione = Number(doc.versione) || 0;
  if (versione !== VERSIONE_CLIENTE) {
    throw new Error(`Modifica di un cliente della versione ${versione || '?'}: questa app legge la ${VERSIONE_CLIENTE}`);
  }
  if (!doc.id || !doc.cliente || !doc.cliente.id) throw new Error('Modifica di un cliente senza codice');
  const cliente = { id: String(doc.cliente.id) };
  CAMPI_CLIENTE.forEach(([k]) => { if (k in doc.cliente) cliente[k] = String(doc.cliente[k] || ''); });
  return { tipo: 'cliente', versione, id: String(doc.id), creato: doc.creato || '', nuovo: !!doc.nuovo,
    da: doc.da || '', cliente };
}

// Il file dell'ufficio, letto dal telefono così com'è: clienti, chi è stato unito
// a chi, chi è stato tolto, e quali modifiche del telefono sono già dentro.
function leggiAnagraficaCondivisa(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (doc && doc.status === 'error') throw new Error(doc.msg || 'il servizio ha rifiutato');
  if (!doc || doc.tipo !== 'anagrafica-ufficio') throw new Error('Questo file non è l\'anagrafica dell\'ufficio');
  const versione = Number(doc.versione) || 0;
  if (versione !== VERSIONE_ANAGRAFICA) {
    throw new Error(`Anagrafica della versione ${versione || '?'}: questa app legge la ${VERSIONE_ANAGRAFICA}`);
  }
  const uniti = doc.uniti && typeof doc.uniti === 'object' ? doc.uniti : {};
  return {
    tipo: 'anagrafica-ufficio', versione, aggiornato: doc.aggiornato || '',
    clienti: (Array.isArray(doc.clienti) ? doc.clienti : []).filter(c => c && c.id).map(c => {
      const x = { id: String(c.id) };
      CAMPI_CLIENTE.forEach(([k]) => { x[k] = String(c[k] || ''); });
      return x;
    }),
    uniti: Object.fromEntries(Object.entries(uniti).filter(([a, b]) => a && b).map(([a, b]) => [String(a), String(b)])),
    eliminati: (Array.isArray(doc.eliminati) ? doc.eliminati : []).map(String),
    applicate: (Array.isArray(doc.applicate) ? doc.applicate : []).map(String),
  };
}

// Dove è finito un codice dopo una o più unioni: A unito a B, poi B unito a C,
// porta a C. Un giro chiuso non dovrebbe esistere, ma se c'è ci si ferma.
function codiceUnito(id, uniti) {
  let x = id;
  const visti = new Set();
  while (uniti && uniti[x] && !visti.has(x)) { visti.add(x); x = uniti[x]; }
  return x;
}

// Due contatti sono forse la stessa persona se il nome è lo stesso a meno di
// accenti, maiuscole e ordine («Rossi Mario» e «mario rossi»), o se hanno lo
// stesso telefono o la stessa mail. È una proposta: l'unione la decide chi guarda.
function chiaveNome(nome) {
  return String(nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');
}

function cifreTelefono(t) {
  const d = String(t || '').replace(/\D/g, '').replace(/^0039|^39(?=3\d{8,9}$)/, '');
  return d.length >= 6 ? d.slice(-9) : '';
}

function forseDoppi(clienti, distinti) {
  const lontani = new Set((distinti || []).map(String));
  const coppie = [];
  const lista = (clienti || []).filter(c => c && c.id);
  for (let i = 0; i < lista.length; i++) {
    for (let j = i + 1; j < lista.length; j++) {
      const a = lista[i], b = lista[j];
      if (lontani.has([a.id, b.id].sort().join('|'))) continue;
      const perche = [];
      if (chiaveNome(a.nome) && chiaveNome(a.nome) === chiaveNome(b.nome)) perche.push('stesso nome');
      if (cifreTelefono(a.telefono) && cifreTelefono(a.telefono) === cifreTelefono(b.telefono)) perche.push('stesso telefono');
      const ma = String(a.email || '').trim().toLowerCase();
      if (ma && ma === String(b.email || '').trim().toLowerCase()) perche.push('stessa mail');
      if (perche.length) coppie.push({ a, b, perche });
    }
  }
  return coppie;
}

// ── IL CONTO SUL POSTO ──
// Un cliente che paga subito, in contanti: in giardino serve il totale, e il
// listino sta in ufficio. Il telefono ne scarica una copia, con la chiave come
// l'anagrafica, e la usa **solo** per dire quanto fa: non la modifica, si riscrive
// intera a ogni scaricamento, e quella vecchia di qualche giorno va bene lo stesso
// — conta quello che si scrive come incassato, non il totale proposto.
//
// Il prezzo di una riga si decide qui, in un posto solo, perché lo usano tutte e
// due le app: un totale in giardino diverso da quello che esce in ufficio per lo
// stesso lavoro sarebbe peggio di nessun totale.
const VERSIONE_LISTINO = 1;

const prezzoValido = p => p !== '' && p != null && !isNaN(Number(p));

function leggiListinoUfficio(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (doc && doc.status === 'error') throw new Error(doc.msg || 'il servizio ha rifiutato');
  if (!doc || doc.tipo !== 'listino') throw new Error('Questo file non è il listino dell\'ufficio');
  const versione = Number(doc.versione) || 0;
  if (versione !== VERSIONE_LISTINO) {
    throw new Error(`Listino della versione ${versione || '?'}: questa app legge la ${VERSIONE_LISTINO}`);
  }
  return {
    tipo: 'listino', versione, aggiornato: doc.aggiornato || '',
    voci: (Array.isArray(doc.voci) ? doc.voci : []).filter(v => v && v.voceID).map(v => ({
      voceID: String(v.voceID), voce: String(v.voce || ''), unita: String(v.unita || ''),
      prezzo: prezzoValido(v.prezzo) ? Number(v.prezzo) : '', aCorpo: !!v.aCorpo })),
    prodotti: (Array.isArray(doc.prodotti) ? doc.prodotti : []).filter(p => p && (p.prodottoID || p.id)).map(p => ({
      prodottoID: String(p.prodottoID || p.id), nome: String(p.nome || ''),
      prezzo: prezzoValido(p.prezzo) ? Number(p.prezzo) : '', aCorpo: !!p.aCorpo })),
  };
}

// ── I PEZZI DELL'IRRIGAZIONE ──
// Il catalogo del tool e i prezzi del fornitore stanno in ufficio, in due file. Al
// telefono ne arriva uno solo, scritto dall'ufficio: i pezzi con la loro categoria e
// il prezzo **per il cliente**, già ricaricato. Il prezzo d'acquisto e il ricarico
// non ci sono: in giardino non servono, e quel file esce dalla cartella. `sotto` è
// la sottocategoria, che c'è solo sul telefono: gli ugelli sono tanti, e in mezzo a
// corpi e rotori li coprivano.
const VERSIONE_PEZZI = 1;
// Le stesse del tool dei settori, che non carica questo file e ne ha una copia sua.
const CATEGORIE_IRRIGAZIONE = ['Irrigatori', 'Tubi', 'Raccorderia', 'Pozzetto', 'Misti'];

function costruisciPezzi(pezzi) {
  return {
    tipo: 'pezzi-irrigazione', versione: VERSIONE_PEZZI, aggiornato: new Date().toISOString(),
    pezzi: (pezzi || []).map(p => ({ codice: p.codice || '', nome: p.nome || p.codice || '', unita: p.unita || 'n',
      categoria: p.categoria || '', sotto: p.sotto || '', prezzo: prezzoValido(p.prezzo) ? Number(p.prezzo) : '' })).filter(p => p.nome),
  };
}

function leggiPezzi(grezzo) {
  let doc = grezzo;
  if (typeof grezzo === 'string') {
    try { doc = JSON.parse(grezzo); }
    catch (e) { throw new Error('Il file non è leggibile: non è JSON valido'); }
  }
  if (doc && doc.status === 'error') throw new Error(doc.msg || 'il servizio ha rifiutato');
  if (!doc || doc.tipo !== 'pezzi-irrigazione') throw new Error('Questo file non è l\'elenco dei pezzi dell\'irrigazione');
  const versione = Number(doc.versione) || 0;
  if (versione !== VERSIONE_PEZZI) {
    throw new Error(`Pezzi della versione ${versione || '?'}: questa app legge la ${VERSIONE_PEZZI}`);
  }
  return {
    tipo: 'pezzi-irrigazione', versione, aggiornato: doc.aggiornato || '',
    pezzi: (Array.isArray(doc.pezzi) ? doc.pezzi : []).filter(p => p && (p.nome || p.codice)).map(p => ({
      codice: String(p.codice || ''), nome: String(p.nome || p.codice), unita: String(p.unita || 'n'),
      categoria: String(p.categoria || ''), sotto: String(p.sotto || ''), prezzo: prezzoValido(p.prezzo) ? Number(p.prezzo) : '' })),
  };
}

// Il pezzo di una riga: per codice, se ce l'ha; se no per nome. Un codice che
// l'elenco non conosce non si cerca per nome: due pezzi con lo stesso nome e codici
// diversi sono due prezzi diversi. È la regola del preventivo.
function pezzoDellaRiga(riga, pezzi) {
  const pulito = t => String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const tutti = pezzi || [];
  const codice = pulito(riga.codice);
  if (codice) return tutti.find(p => pulito(p.codice) === codice) || null;
  const nome = pulito(riga.voce);
  // In ufficio un ugello risponde anche al nome col modello, com'era scritto sul telefono prima.
  return nome ? tutti.find(p => !p.codice && pulito(p.nome) === nome) || tutti.find(p => pulito(p.nome) === nome) ||
    tutti.find(p => (p.nomi || []).includes(nome)) || null : null;
}

// Due unità che dicono la stessa cosa, comunque scritte: «mq» e «m²», «pz» e «n».
// Serve a riconoscere quelle **diverse** davvero — cassette contate in giardino, piante
// a numero in listino — senza dare un allarme per un'abbreviazione.
const UNITA_UGUALI = [['n', 'nr', 'num', 'numero', 'pz', 'pezzo', 'pezzi', 'cad', 'pianta', 'piante'],
  ['m', 'ml', 'mt', 'metro', 'metri'], ['m2', 'mq'], ['m3', 'mc'], ['kg', 'chili', 'chilo'],
  ['l', 'lt', 'litro', 'litri'], ['q', 'ql', 'quintale', 'quintali'], ['h', 'ora', 'ore'], ['sacco', 'sacchi'],
  ['cassetta', 'cassette'], ['vaso', 'vasi'], ['rotolo', 'rotoli'], ['bancale', 'bancali']];
function stessaUnita(a, b) {
  const pulita = u => {
    const t = String(u || '').toLowerCase().replace(/²/g, '2').replace(/³/g, '3').replace(/[.\s°]/g, '');
    const gruppo = UNITA_UGUALI.find(g => g.includes(t));
    return gruppo ? gruppo[0] : t;
  };
  return pulita(a) === pulita(b);
}

// Quanto vale una riga del rapportino a listino. Il prezzo delle piante arriva
// dal cantiere, che lo legge sull'etichetta del vaso; poi il prodotto, quando ha
// un prezzo suo («Nitrophoska», non «Concime»); poi la voce. Una voce o un
// prodotto a corpo valgono 1, qualunque sia la quantità. Un pezzo dell'irrigazione
// non ha una voce: il suo prezzo, già ricaricato, sta fra i pezzi.
function prezzoDellaRiga(doc, riga, listino, pezzi) {
  const voci = (listino && listino.voci) || [];
  const prodotti = (listino && listino.prodotti) || [];
  const voce = riga.voceID ? voci.find(v => v.voceID === riga.voceID) || null : null;
  const op = riga.chiave && riga.chiave !== 'manodopera'
    ? ((doc && doc.operazioni) || []).find(o => o.id && o.id === riga.chiave) || null : null;
  const prodotto = op && op.prodottoID ? prodotti.find(p => p.prodottoID === op.prodottoID) || null : null;
  const dalCantiere = prezzoValido(riga.prezzo) ? Number(riga.prezzo) : null;
  let prezzo = '';
  if (dalCantiere != null) prezzo = dalCantiere;
  else if (prodotto && prezzoValido(prodotto.prezzo)) prezzo = Number(prodotto.prezzo);
  else if (voce && prezzoValido(voce.prezzo)) prezzo = Number(voce.prezzo);
  else if (riga.pezzo) {
    const pezzo = pezzoDellaRiga(riga, pezzi);
    if (pezzo && prezzoValido(pezzo.prezzo)) prezzo = Number(pezzo.prezzo);
  }
  const aCorpo = prodotto ? !!prodotto.aCorpo : !!(voce && voce.aCorpo);
  return { prezzo, dalCantiere, aCorpo, voce, prodotto, operazione: op };
}

// Il totale del rapportino a listino, e le righe che non ci sono dentro perché
// manca il prezzo o la quantità: un totale che sembra finito mentre gli manca il
// noleggio fa incassare meno, e va detto quale manca.
function contoSulPosto(doc, listino, pezzi) {
  let totale = 0;
  const mancano = [];
  ((doc && doc.righe) || []).forEach(r => {
    const p = prezzoDellaRiga(doc, r, listino, pezzi);
    const q = p.aCorpo ? 1 : (prezzoValido(r.quantita) ? Number(r.quantita) : null);
    if (p.prezzo === '' || q == null) mancano.push(r.voce || (p.voce && p.voce.voce) || 'voce senza nome');
    else totale += q * p.prezzo;
  });
  return { totale: Number(totale.toFixed(2)), mancano };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    VERSIONE_RAPPORTINO, costruisciRapportino, leggiRapportino, nomeFileRapportino, incassoDellaVisita,
    VERSIONE_LISTINO, leggiListinoUfficio, prezzoDellaRiga, contoSulPosto, stessaUnita,
    VERSIONE_PEZZI, CATEGORIE_IRRIGAZIONE, costruisciPezzi, leggiPezzi, pezzoDellaRiga,
    VERSIONE_APPUNTAMENTO, costruisciAppuntamento, leggiAppuntamento, nomeFileAppuntamento, origineDellaPrenotazione,
    TIPI_LAVORO, tipiLavoro, tipoLavoro,
    VERSIONE_AGENDA, APPUNTAMENTI_IN_AGENDA, costruisciAgenda, leggiAgenda, etichettaMezzaGiornata,
    ORE_MEZZA, VOCE_MANODOPERA, VOCE_PIANTE, numeroDaTesto, oreManodopera, oreDelleLavorazioni,
    mezzeDaOre, pianteDaSesto, pianteDellaLavorazione, GENERI_LAVORAZIONE,
    VERSIONE_SOPRALLUOGHI, costruisciSopralluoghi, leggiSopralluoghi,
    VOCE_VERDE, VERSIONE_CONFERIMENTO, ARROTONDA_VERDE, pesataDelVerde, ripartisciConferimento,
    costruisciConferimento, leggiConferimento,
    VERSIONE_CLIENTE, VERSIONE_ANAGRAFICA, CAMPI_CLIENTE, costruisciModificaCliente, leggiModificaCliente,
    leggiAnagraficaCondivisa, codiceUnito, chiaveNome, cifreTelefono, forseDoppi,
    VERSIONE_RILIEVO, UNITA_RILIEVO,
    costruisciRilievo, leggiRilievo, leggiLavorazione, lavorazioneIncompleta, nomeFileRilievo,
    dataISO, lunediDellaSettimana, lunediDellaPrimaSettimana, numeroSettimana, etichettaSettimana,
  };
}
