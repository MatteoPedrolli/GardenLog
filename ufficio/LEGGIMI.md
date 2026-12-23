# La parte su Drive

L'app del cantiere deposita i rapportini in una cartella di Drive dell'account
giardini; l'app dell'ufficio, sul PC, legge quella stessa cartella come una
cartella normale del disco.

```
  TELEFONO ──POST──→ Apps Script ──→ Drive: GiardinoApp/rapportini/
      ↑                                 │
      │                            Drive per desktop
      │                                 ↓
      └──GET agenda──← Apps Script ← PC UFFICIO ──→ prezzi, archivio
```

Nell'altro verso torna una cosa sola: l'**agenda**, i prossimi sei appuntamenti
già pianificati. Tutto il resto resta in ufficio.

La cartella, dopo un po' di lavoro, ha questa forma:

```
  GiardinoApp/
    rapportini/                    ← ci scrive il telefono, l'ufficio legge
      2026-09-18-mario-rossi-<id>.json
    appuntamenti/                  ← ci scrive il telefono: le prenotazioni
      2027-03-15-mario-rossi-<id>.json
    archivio/                      ← ci scrive l'ufficio
      2026/
        2026-09-18-mario-rossi-<id>.json
    clienti.json                   ← l'anagrafica dell'ufficio
    listino.json                   ← i prezzi, solo dell'ufficio (il telefono lo legge con la chiave)
    frasi-preventivo.json          ← le frasi per le descrizioni dei preventivi
    impostazioni.json              ← l'intestazione del conto
    lavagna.json                   ← la pianificazione
    clienti/                       ← ci scrive il telefono: le modifiche ai clienti
    conferimenti/                  ← ci scrive il telefono: il verde pesato in discarica
    backup/                        ← ci scrive il telefono: una copia di sicurezza al giorno
    agenda.json                    ← ci scrive l'ufficio, il telefono la legge
    anagrafica-dal-telefono.json   ← il file che il telefono esporta, da importare
    prodotti-dal-telefono.json     ← concimi, sementi e fitofarmaci, da importare
    copie/2026-10-20/              ← la copia del giorno, ci scrive l'ufficio
```

Le prenotazioni depositate in `appuntamenti/` compaiono **da sole** sulla lavagna:
non c'è niente da premere. Chi prenota è in giardino col cliente davanti.

## L'agenda: l'unica cosa che torna in cantiere

`agenda.json` lo scrive l'ufficio e lo legge il telefono, ed è l'unico file che va
in quel verso. Si riscrive **a ogni salvataggio della lavagna** — cioè a ogni
mossa: un'agenda da aggiornare a mano è un'agenda che in giardino dice il giorno
sbagliato.

Contiene i **prossimi sei appuntamenti** già piazzati su una mezza giornata, da
oggi in avanti, e di ognuno solo **giorno, mezza giornata, cliente e note**. Non
indirizzi, non telefoni, non ore, non prezzi: l'indirizzo dello script è pubblico
per chi lo conosce, e quello che non parte non si può leggere per strada. Chi
aggiunge un campo lì lo pubblica là.

Le note sì, e sono il motivo per cui l'agenda esiste: sono la cosa che fa il giro
completo. Il cantiere le scrive prenotando, l'ufficio se le tiene sul cartellino,
e tornano in giardino il giorno del lavoro. Per questo sulla lavagna il cartellino
ha **un campo di testo e non due**: le operazioni si scrivono lì, e da lì partono.

Sul telefono l'agenda si scarica quando c'è rete e **resta salvata**: in giardino
il campo spesso non c'è, ed è lì che serve sapere dove si va domani.

## L'app dell'ufficio

Sta in `index.html`, qui dentro, e si apre col browser dallo stesso indirizzo
dell'app del cantiere con `/ufficio/` in fondo. Al primo avvio chiede di scegliere
la cartella `GiardinoApp`; da allora se la ricorda, e ogni tanto chiede il permesso
con un clic — Chrome non lo tiene per sempre.

Fa tre cose: mostra i rapportini arrivati e non ancora archiviati, ci applica il
listino e li archivia. Serve **Chrome o Edge su PC**: l'accesso a una cartella del
disco è un'API che Safari e i browser da telefono non hanno. Non è un limite che
dà fastidio — quella cartella esiste solo sul PC dell'ufficio.

**L'archivio dell'ufficio sono file in quella cartella**, non dati dentro il
browser. È il motivo per cui si è scelto Drive: la cartella sta sul PC, che ha il
suo backup automatico, e IndexedDB del browser non ci finirebbe dentro. Quello che
conta deve stare dove il backup passa.

Un lavoro archiviato si porta dentro il rapportino per intero. Fra due anni quel
file deve raccontare il lavoro da solo, anche se la cartella degli arrivi è stata
svuotata e il telefono cambiato.

Un lavoro si può anche **togliere** dall'archivio, dalla sua scheda. Non serve a
correggerlo — per quello si rimanda il rapportino dal cantiere — ma al lavoro che
non ci doveva stare. La conferma dice cosa succede: se il rapportino è ancora in
`rapportini/` torna fra quelli in arrivo, altrimenti quel file era l'unica copia.

**Se i dati sembrano spariti** quasi sempre l'app sta guardando la cartella
sbagliata, o Drive sul PC non l'ha sincronizzata: i file sono ancora su
drive.google.com. L'app lo dice con un avviso rosso in cima — «in questa cartella
non c'è niente dell'ufficio» — e finché non si conferma non scrive niente da sola.
Se un file c'è ma non si legge, l'avviso lo nomina e l'app **non lo sovrascrive**.

Per tornare indietro ci sono due strade:

- **`copie/`**: ogni giorno, alla prima apertura, l'app copia lavagna, anagrafica,
  listino e impostazioni in `copie/<data>/`, com'erano quella mattina, e ne tiene
  trenta giorni. Per rimettere la lavagna di ieri si copia
  `copie/<ieri>/lavagna.json` al posto di `lavagna.json` e si preme Ricontrolla.
- **drive.google.com**: tasto destro sul file → *Informazioni sul file* →
  *Gestisci versioni*; e il *Cestino* per quello che è stato cancellato, per
  trenta giorni.

## L'app del capo

Sta in `capo/`, e si apre dallo stesso indirizzo dell'app del cantiere con `/capo/`
in fondo. È la pagina Prossimi del telefono e basta: quello che è in programma
sulla lavagna, e un bottone per prenotare. Legge l'agenda e manda prenotazioni
dallo **stesso script**, quindi non c'è niente da installare in più.

Per collegarla basta mandare al capo un link solo, con l'indirizzo dello script
dentro:

```
https://<indirizzo dell'app>/capo/?indirizzo=<indirizzo dello script>&nome=<il suo nome>
```

Aperto il link, indirizzo e nome restano salvati sul suo telefono e spariscono
dalla barra; da lì si aggiunge alla schermata home come l'app del cantiere. Per
cambiarli c'è «Impostazioni» in fondo alla pagina.

Le sue prenotazioni entrano in lavagna come quelle del cantiere. Ogni cartellino
dice chi l'ha prenotato col nome scritto nelle impostazioni della sua app —
«prenotato da Chiara», «prenotato da Matteo» — e solo «prenotato» se il nome
non c'è.

## L'anagrafica è una sola

`clienti.json` è l'anagrafica di tutti: la tiene l'ufficio, e il telefono la
scarica — con la chiave, perché porta telefoni e mail. Quando sul telefono si crea
o si corregge un cliente parte una modifica coi soli campi cambiati, che finisce in
`clienti/`; l'ufficio la applica da solo alla prima apertura, e l'avviso lo dice.
Fino ad allora la correzione si vede sul telefono e in ufficio non ancora.

I **doppioni** — lo stesso cliente scritto una volta qui e una sul telefono — si
uniscono da Clienti → «Unisci doppioni»: per ogni campo si sceglie cosa tenere, e
i conti e le visite dell'altro seguono il contatto che resta. Un cliente **si
elimina solo da qui**: sul telefono sparisce, e le sue visite là restano.

Serve lo script aggiornato (sotto): quello di prima non conosce né le modifiche ai
clienti né l'anagrafica, e le lascia in coda sul telefono col loro errore.

## Il verde pesato in discarica

Il verde si stima a occhio in giardino, e in discarica lo pesano. Quando si scarica,
sul telefono si fa il **conferimento**: i kg del certificato si ripartiscono sui
lavori il cui verde era nel cassone, in proporzione alle stime, e su «Altro» per il
verde che non è di nessun cliente. I rapportini di quei lavori ripartono corretti,
col verde **pesato**, e il conferimento finisce in `conferimenti/`: è il registro che
si legge alla pagina **Conferimenti**.

Serve lo script aggiornato (versione 7): quello di prima non conosce i conferimenti
e li lascia in coda sul telefono col loro errore. I rapportini corretti arrivano lo
stesso.

## La copia di sicurezza dei telefoni

Ogni telefono, una volta al giorno, manda da solo una copia di tutti i suoi dati in
`backup/`. Se un telefono si perde o si cambia, sul telefono nuovo si apre l'app, si va
in Impostazioni → «Importa backup» e si sceglie dal Drive l'ultimo file di quel telefono.
Lo script tiene gli ultimi trenta giorni e butta nel cestino i più vecchi.

Dentro c'è anche la chiave di lettura e i contatti dei clienti: la cartella `backup/`
non va condivisa con nessuno. Serve lo script alla versione 8.

## Pagato sul posto

Quando un cliente paga subito, in contanti, sul telefono in fondo alla visita si
tocca **«Pagato sul posto»**: il telefono dice il totale a listino e si scrive quanto
si è preso. Il listino lo legge da `listino.json`, con la chiave di lettura come
l'anagrafica, e ne tiene una copia per quando il campo manca: non lo modifica mai.

In ufficio il rapportino arriva con scritto **«pagato sul posto»** e la cifra. Il
conto si fa come sempre; aperto, dice se torna con l'incasso e di quanto no.
Archiviato, va **dritto fra i lavori chiusi**: non c'è niente da mandare. Resta
modificabile anche lì, perché al cliente non è arrivato nessun foglio.

Serve lo script alla versione 9: quello di prima non consegna il listino, e il
telefono chiede solo quanto si è incassato, senza il totale.

## I settori e le operazioni del telefono

Il «Nuovo rilievo» e il menù «+ Aggiungi» del preventivo prendono settori e operazioni
da `settori-dal-telefono.json`, nella cartella GiardinoApp. Il telefono lo manda **da
solo** quando li cambi in Archivi, dalla stessa coda dei rapportini, e lo script lo
scrive sempre con quel nome, sopra quello di prima. Serve lo script alla versione 10:
quello di prima lo respinge, e sul telefono resta «settori per l'ufficio» da consegnare.
Senza script si fa ancora a mano, da ⚙️ Dati › «Esporta settori».

## L'impianto di irrigazione

Il progetto si fa col **tool dei settori**, `irrigazione/index.html` (si apre anche
con un doppio clic, senza rete): settori, irrigatori e, in fondo, i **materiali
dell'impianto**. Gli ugelli escono dalla distinta, corpi, valvole, raccordi e pozzetti
dalle regole del *Catalogo materiali e regole*; centralina, sensore pioggia e metri di
tubo si aggiungono a mano. Ogni materiale ha il **codice del fornitore**: va scritto
una volta nel catalogo, ed è con quello che l'ufficio trova il prezzo.

«Salva progetto» scarica `irrigazione_<cliente>.json`: conviene metterlo nella
cartella GiardinoApp, in `irrigazione/`. In ufficio, nel preventivo,
**«💧 Impianto di irrigazione dal progetto»** lo legge e fa una voce a corpo con i
materiali dentro. I prezzi sono quelli d'acquisto della sezione **Irrigazione** del
Listino (`listino-irrigazione.json`, si importa dal CSV del fornitore:
Codice;Descrizione;Unità;Prezzo) più il **ricarico**, che sta sulla riga
dell'impianto e si cambia lì. Le ore della posa si scrivono nel preventivo, alla
riga «Manodopera». Correggendo il progetto e reimportandolo, le quantità seguono il
progetto e quello deciso in ufficio resta.

### I pezzi scelti dal telefono

Nel settore Irrigazione della visita il telefono fa scegliere i pezzi del catalogo:
categoria, pezzo, quanti (gli ugelli in Irrigatori › Ugelli). L'elenco glielo prepara l'ufficio in `pezzi-irrigazione.json`,
a ogni apertura e salvando il Listino: solo i pezzi del catalogo, col prezzo **per il
cliente** (acquisto più ricarico). Il prezzo d'acquisto resta in ufficio. Il file non si
modifica a mano.

Esce solo con la chiave di lettura, e serve lo script alla versione 11: con quello di
prima il telefono dice che va ridistribuito, e le righe si scrivono a mano.

## Due pezzi da installare, una volta sola

**1. Lo script che riceve** — `ricevi-rapportini.gs`, da incollare in
[script.google.com](https://script.google.com) con l'account dei giardini e
distribuire come applicazione web. Le istruzioni sono in testa al file.
L'indirizzo che ne esce va incollato nell'app, in Dati → Rapportino.

Quando lo script cambia **non basta salvare**: va rifatta la distribuzione
(Distribuisci → Gestisci distribuzioni → matita → Versione: **nuova**), o continua
a girare quella di prima. E va rifatta sulla distribuzione che c'è già, non come
distribuzione nuova: una nuova dà un indirizzo diverso, e il telefono continua a
parlare col vecchio.

**2. Google Drive per desktop** sul PC dell'ufficio, collegato allo stesso
account. La cartella `GiardinoApp` diventa così una cartella vera sul disco, e
l'app dell'ufficio ci accede direttamente.

## Perché così

Il telefono non può scrivere su una cartella del PC dell'ufficio: dovrebbe
raggiungerlo da fuori, e le connessioni italiane spesso non lo permettono
(CGNAT). Drive fa da cassetta delle lettere e risolve il problema senza aprire
niente verso l'esterno — e come effetto secondario porta l'archivio fuori sede,
con lo storico delle versioni, senza che nessuno debba ricordarsi di fare un
backup.

## Chi scrive cosa

Un file, un solo autore. Il telefono deposita in `rapportini/` e non tocca
altro; l'ufficio legge da lì, scrive nel suo archivio e scrive `agenda.json`, che
il telefono legge e non tocca. Nessuno sovrascrive il lavoro di nessuno. Anche
l'anagrafica segue la regola: il telefono non scrive `clienti.json`, deposita in
`clienti/` una modifica per file, e l'ufficio la riporta nel suo.

Per questo un rapportino risulta «in arrivo» perché **l'archivio non ne ha ancora
una copia a quella revisione**, non perché qualcuno lo abbia spostato: l'ufficio
non scrive in `rapportini/` nemmeno per segnare che ha finito.

E per questo la stessa visita corretta e rimandata **riscrive il suo file
d'archivio** invece di affiancarne un secondo: il nome nasce da data e cliente, e
un cliente rinominato sul telefono metterebbe lo stesso lavoro in archivio due
volte — pronto per essere fatturato due volte.
