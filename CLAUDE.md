# GiardinoApp — note per chi ci lavora

App per registrare gli interventi di giardinaggio: clienti, visite, operazioni,
appuntamenti, e su ogni cliente lo stato di concimazione del prato. La usa una
persona sola, quasi sempre dal telefono, spesso in giardino senza campo.

## Com'è fatta

- `index.html` — l'app del cantiere: stili, markup e codice in un file solo
- `ufficio/index.html` — l'app dell'ufficio, stessa forma, un file solo
- `capo/index.html` — l'app del capo: solo la pagina Prossimi, con il suo service worker
- `irrigazione/index.html` — il tool dei settori d'irrigazione, per progettare un impianto
  e contarne i materiali: un file solo, si apre anche con un doppio clic
- `rapportino.js` — il documento che le due app si scambiano, caricato da entrambe
- `sw.js` — service worker, serve l'app dalla cache così si apre offline
- `manifest.json` + icone — installazione sulla schermata home
- `test/` — giro di prova con un browser vero, su entrambe le app

Nessun build, nessun framework, nessuna dipendenza a runtime. Si apre il file e
funziona. Prima di aggiungere un pacchetto, chiedersi se serve davvero: finora
non è mai servito.

## I vincoli che contano

**I dati stanno sul dispositivo.** IndexedDB come archivio, `localStorage` come
seconda copia per Safari in navigazione privata. Non c'è un server: l'app non
deve tornare a dipendere dalla rete per salvare o leggere. Le uniche cose che
escono verso l'esterno sono la ricerca degli indirizzi sul telefono (Nominatim) e
le previsioni della lavagna in ufficio (Open-Meteo), e tutte e due possono
fallire senza conseguenze.

**Niente fotografie nel database.** Sarebbe la cosa più utile da aggiungere a un
rilievo — una foto della siepe risponde a quello che in ufficio non si può più
chiedere — ma `salvaDB()` ricopia tutto il database in `localStorage` come seconda
copia, e lì ci stanno circa 5 MB: due foto e ogni salvataggio comincia a fallire.
Chi le vuole le tenga **fuori** dal database mirrorato e fuori dal backup, in un
archivio suo da cui partono e poi si scartano. Non è un dettaglio da scoprire a
cose fatte.

**Il backup è l'unica rete di sicurezza.** Se l'unica copia dei dati sparisce
con il telefono, sono persi. Ogni cosa che tocca i dati deve tenerne conto: un
salvataggio fallito va detto a chiaro schermo, non messo in console; una
condivisione annullata non va segnata come backup fatto.

**Il backup parte anche da solo.** Una rete che bisogna ricordarsi di stendere prima o
poi non c'è: una volta al giorno, quando c'è rete e qualcosa è cambiato, il telefono
manda una **copia di sicurezza** di tutto il database nella cartella dell'ufficio, in
`backup/` (`preparaCopiaDelGiorno()`, documento `backup` nella stessa coda dei
rapportini). È lo stesso file del backup a mano — `app`, `versione`, `esportato`, `db` —
e si ripristina con «Importa backup» scegliendolo dal Drive. La copia si costruisce **al
momento di partire** (`costruisciCopiaSicurezza()`), non quando entra in coda: sarebbe
vecchia, e una copia del database dentro il database ne raddoppierebbe il peso, che in
`localStorage` è contato. Consegnata con `status: "ok"`, conta come backup fatto. Lo
script tiene un file al giorno per telefono (`Dispositivo` nelle impostazioni) e butta
quelli più vecchi di trenta giorni; la conosce dalla versione 8. Porta anche la chiave
di lettura e i contatti dei clienti: sta nella cartella dell'ufficio, e lo script non la
consegna a nessuno. Quello che si fa senza campo resta solo sul telefono finché la rete
non torna: nessuna copia lo evita. Il backup a mano resta, per averne una copia altrove.

**Tutto in italiano.** Interfaccia, nomi delle funzioni nuove, commenti,
messaggi di errore. Il codice più vecchio ha nomi inglesi (`renderClienti`,
`saveVisita`): lasciarli dov'è, non serve una rinominazione di massa.

**I commenti spiegano il perché, non il cosa.** Quelli che ci sono raccontano
il caso che li ha fatti nascere — il doppio tocco che creava visite doppie,
Apps Script che rispondeva 200 con dentro una pagina di errore. Vale la pena
continuare così: sono la memoria dei problemi già incontrati.

## Come si lavora

```
npm test     # il giro di prova, serve playwright (npm i)
npm start    # server locale: i service worker non vanno su file://
```

Quando cambiano `index.html` o `ufficio/index.html` si alza il numero di `CACHE`
in `sw.js`, o il telefono continua a servire la copia vecchia. Lo stesso numero va in
`rapportino.js?v=…` dentro `ufficio/index.html`: senza, per dieci minuti dopo una
pubblicazione l'ufficio gira con la pagina nuova e il `rapportino.js` di prima. Il giro di
prova controlla che siano uguali.

Le correzioni del beta testing sono **piccole** e vanno su `main`: i lavori grossi
(i preventivi) vanno avanti su un ramo loro, e un rifacimento fatto qui ci si
scontrerebbe. Prima di ogni modifica `git fetch origin main`.

Di domenica i browser del giro di prova credono che sia lunedì (`contestoDelGiro()`):
la domenica sulla lavagna non ha colonna, e le prove che piazzano un cartellino su
«oggi» fermavano il giro a metà, come se l'app fosse rotta.

I test vanno lanciati prima di ogni commit. Coprono le cose che rompendosi non
si fanno notare: il calcolo di azoto e potassio, la persistenza dopo la
ricarica, il backup, le eliminazioni a cascata, l'apertura offline. Se una
funzionalità nuova tocca i dati, merita una verifica lì dentro.

## Modalità costruzione

**Dal 23/09/2026 la suite è in servizio in azienda**: rapportini veri, fatture
vere. La regola di questa sezione resta — **non si scrivono migrazioni**, lo schema
cambia quando serve, si alza `VERSIONE_DATI` e i dati di una versione diversa non
vengono convertiti — ma non si alza più `VERSIONE_DATI` da soli.

**Prima di alzarla si chiede, dicendo cosa costa**: quali dati di chi lavora
finiscono in `CHIAVE_DA_PARTE` al primo avvio, e quali backup e documenti in giro
(rapportini in coda, appuntamenti, agenda) non si riaprono più. Con dati veri sul
telefono e in ufficio, un cambio di schema non è più un dettaglio di chi scrive il
codice: è una decisione di chi li usa.

Mantenere nove passaggi di conversione per dati che nessuno userà più costava più
di quanto valessero, e ogni passaggio era una cosa in più che poteva rompersi
senza farsi notare. Gli archivi di partenza stavano lì dentro: un database nuovo
attraversava le migrazioni *per finta* pur di raccoglierli. Ora stanno in
`datiIniziali()`, dove si leggono.

**Rompere la compatibilità non vuol dire cancellare di nascosto.** Quello che non
si sa leggere finisce in `CHIAVE_DA_PARTE` prima che il primo salvataggio lo
ricopra, la home mostra un avviso che resta, e dalla pagina Dati si scarica come
file. Sono l'unica copia rimasta: si cancellano solo con una conferma. Un backup
di un'altra versione, allo stesso modo, viene rifiutato invece che importato a
metà — il file resta lì, da riaprire quando servirà.

**Il rovesciamento è un passaggio da fare apposta, non una data.** Essere in
servizio non lo fa scattare da solo: finché siamo in beta testing la regola resta
questa. Il giorno in cui si decide, da lì in poi ogni cambio di schema vuole la
sua migrazione, o si perdono dati veri. Chi fa quel passaggio alza `VERSIONE_DATI`
un'ultima volta, rimette l'imbuto e riscrive questa sezione.

## La schermata visita è un rapporto, non un registro

Segue l'ordine del rapportino che si consegna a fine lavoro: cliente, ore,
operazioni, note. Non è estetica — scorrere lo schermo
nello stesso ordine del foglio evita di tradurre da una forma all'altra alla
fine di una giornata di lavoro. Chi la riordina perde quel vantaggio.

**Un cliente può essere di passaggio.** Ci sono interventi senza seguito, e metterli
in anagrafica la riempiva di nomi visti una volta, più difficile da usare per i
clienti veri. Nella ricerca del cliente c'è sempre «*nome* · solo per questa
visita»: nome, via e paese stanno sulla visita (`Passaggio`, con `ClienteID` vuoto)
e non in `DB.clienti`. Il rapportino parte come gli altri — il cliente viaggia già
per esteso — con `passaggio: true`, e l'ufficio non lo propone fra quelli da
aggiungere: se serve, si aggiunge a mano. Niente scheda cliente, prato o storico,
che hanno senso solo per chi si segue. Se torna, **«Metti in anagrafica»** sulla
visita lo crea coi dati già scritti; e per **prenotare** il prossimo intervento lo
si mette in anagrafica, chiedendolo: una prenotazione è un seguito. Campo arrivato
senza alzare versioni.

**La riga del conto porta il nome della voce, non del lavoro.** Un'operazione «Cassette»
legata alla voce «Piante» nel conto è «Piante», e chi l'aveva segnata non la ritrovava. Il
riepilogo del telefono dice «da Cassette» (`daCheLavoro()`), e in ufficio sotto la voce c'è
«segnato come …» (`lavoroDellaRiga()`, `sottoLaVoce()`): al cliente non va.

**L'unità nel conto è quella contata in giardino.** In ufficio vinceva quella del listino, e
cinque cassette diventavano cinque piante. Se sono solo scritte in modo diverso (mq e m²,
`stessaUnita()`) vale quella del listino; se sono diverse davvero resta quella del giardino e
la riga dice che il listino è a un'altra unità (`unitaListino`). Il prezzo **resta**: si avvisa,
non si toglie.

**Le ore sono un calcolo, non un numero.** Fasce orarie con orario e numero di
persone; il totale lo fa `oreTotali()`. Una fascia che l'app propone resta
`proposta: true` finché non viene toccata o confermata, e `saveVisita()` si
rifiuta di salvare se ne resta una: le ore finiscono in fattura, e un orario
precompilato che nessuno ha guardato è un errore che paga il cliente.

Sotto ogni fascia c'è **una riga di testo, `Cosa`**: cosa si è fatto in quelle ore.
Viaggia nel rapportino (`ore.fasce[].cosa`) e in ufficio si legge sotto la sua
fascia, nel lavoro in arrivo e in archivio; **al cliente non arriva**, come le
fasce. Scriverla non conferma l'orario di una fascia proposta: sono due cose
diverse, e un «potatura» scritto sotto un orario mai guardato non lo rende giusto.

**Ogni fascia ha il suo giorno** (`Data`, sopra gli orari, col nome del giorno
accanto). Si era detto che un lavoro di più giorni fossero più visite, e in
giardino non è andata così: lo stesso lavoro si chiude in un rapportino solo, e le
ore di martedì non vanno confuse con quelle di mercoledì. Una fascia nuova prende
il giorno dell'ultima — si continua la stessa giornata, o si passa alla dopo —
e cambiando la data della visita la seguono le fasce che stavano sul suo giorno,
non le altre: quelle qualcuno le ha messe apposta. Come «Cosa», il giorno non
conferma l'orario. Viaggia nel rapportino (`ore.fasce[].data`) senza alzare la
versione, e in ufficio sta **davanti all'orario** («Lun 21/09/2026», `righeFasce()`);
i rapportini di prima, senza, mostrano la data della visita.

**I «Lavori fatti» sono un elenco solo, in cima**, e i settori servono ad aggiungere.
Le lavorazioni erano spuntate dentro i settori: per rileggere cosa si era fatto
bisognava aprirli uno a uno, e una quantità vuota si scopriva in ufficio. Una riga per
operazione (`rigaLavoro()`): disegno del settore, nome, quantità, unità, ✕, e sotto solo
quello che quel tipo chiede in più (`dettaglio`: niente, concime, semente, fitofarmaco,
quantita). L'elenco dei tipi viene da `DB.tipiOperazione`, e i flag prato/siepe li mette
il tipo, non l'utente.

- **Ogni casella ha il suo nome sopra** (`campoLavoro()`: «Che pianta», «Quante», «Prezzo di
  una»), quando un lavoro ne chiede più d'una; un telo, che chiede solo i metri, ha la quantità
  accanto al nome. In fila e coi soli suggerimenti dentro, una volta scritte non dicevano più
  cosa fossero. L'unità è quella che parte per il conto (`unitaDelLavoro()`).
- **Quello che manca è in ocra** (`cosaMancaOperazione()`), con la casella vuota
  tratteggiata come il prezzo che aspetta in ufficio e «N da completare» nella barra. C'era
  anche scritto «Mancano pianta e quantità», tolto su richiesta: diceva due volte la stessa cosa. **Avvisa e non ferma**: i chili a
  volte si sanno dopo. Fermano il salvataggio solo i pezzi dell'irrigazione senza quantità
  e le righe a mano senza «cosa», come prima. Mentre si scrive cambiano i segni e non la
  riga (`segnaLavoro()`).
- **La barra in fondo resta in vista**: quanti lavori, quanti da completare — toccata, porta
  al primo campo che manca — e «Salva e invia».
- **«Di solito qui»** (`lavoriSoliti()`): i quattro lavori più fatti da quel cliente,
  contati per visite; senza una storia lì, «I più usati». Quelli già segnati restano al loro
  posto con la spunta: sparendo, un doppio tocco ne avrebbe segnato un altro.
- **Aggiungendo, le tessere restano ferme** sotto il dito anche se l'elenco sopra si allunga
  (`renderOperazioni({ fermo: true })`), o il tocco dopo finirebbe su un altro lavoro.
- **Un secondo tocco toglie il segno, ma non quello che ci si è scritto**
  (`toccaLavorazione()`): porta alla riga, e per toglierla c'è la ✕.
- I campi sono da **16 px** in su: sotto, l'iPhone ingrandisce la pagina entrandoci.

**Le lavorazioni stanno per settore.** Con trenta tipi un elenco solo da scorrere
col pollice non reggeva, e a voce si dice «sul prato ho fatto…». I settori — Prato,
Aiuole, Potature, Siepe, Irrigazione, Piantumazione, Trattamenti — sono un archivio
(`DB.settori`, Impostazioni › Operazioni e voci del conto): ognuno elenca i `TipoID` che
contiene, e le lavorazioni le raggruppa chi lavora, non chi programma. Sono
arrivati con `DEFAULT_ARRIVATI_DOPO`, come i tipi nuovi che si portavano dietro
(asporto terriccio, terra vegetale, livellamento, bordura, potatura alberature):
nessuna versione alzata.

**Ogni settore è una tessera col suo disegno**, un settore aperto alla volta, e la tessera
dice quanti lavori ne arrivano. **Il colore sta solo nel disegno** (`DISEGNI`,
`disegnoSettore()`), chiesto così: coi pulsanti colorati erano otto macchie, e l'ocra di
«manca qualcosa» si perdeva. Un settore creato in Impostazioni parte neutro finché non se ne
sceglie il disegno (`Disegno`, arrivato senza alzare versioni). I tracciati sono di Lucide,
dentro il file: nessuna libreria.

**Il + accanto a una lavorazione spuntata ne aggiunge un'altra uguale**
(`aggiungiUguale()`): due concimi diversi sullo stesso prato, due fitofarmaci, dodici
lauri e tre aceri. È un'operazione in più dello stesso tipo e settore, vuota, con la
sua riga nel conto, accanto alla prima. Il + sta nel settore e sulla riga del lavoro, e c'è **solo dove c'è
qualcosa da distinguere** — un prodotto, una quantità, un «cosa» (`haDettaglio()`):
due tagli prato nella stessa visita sarebbero la stessa cosa detta due volte. Era
nato per le piante, col bottone «+ Un'altra pianta»; adesso è lo stesso per tutte.

**I settori non sono legati fra loro.** Per un giorno una lavorazione in due
settori è stata una sola, spuntata in tutti e due: la piantumazione delle aiuole
compariva anche nella siepe, e creava solo confusione. Le aiuole e la siepe sono
lavori diversi, con le loro piante e le loro quantità: ogni operazione ricorda il
settore dove è nata (`Settore`, e `SettoreNome` che viaggia nel rapportino come
`settore` e in ufficio si legge accanto all'operazione). Le operazioni registrate
prima valgono nel primo settore che contiene il loro tipo (`settoreDiOperazione()`).
L'ultima tessera è la **ricerca**, che guarda in tutti i settori senza badare ad accenti e
maiuscole: una riga per lavorazione e settore, col settore accanto. Un tipo che non sta
in nessun settore finisce in **«Altre»**, in fondo: un tipo creato ieri si deve
trovare lo stesso. Aprendo una visita già fatta i settori restano chiusi: quello che si
è fatto è già tutto in cima.

**Un settore `Libero` ha righe scritte a mano** — cosa, quanti, unità — per i lavori
dove le voci cambiano ogni volta: l'irrigazione (un'elettrovalvola, sei
irrigatori, quaranta metri di tubo), che i pezzi li fa anche scegliere dal catalogo
(sotto, *L'impianto di irrigazione*). Sono operazioni senza tipo con `Settore`, e
partono nel conto come voci col loro nome e la loro quantità, senza prezzo. Una
riga vuota al salvataggio si lascia cadere; una con la quantità e senza «cosa» ferma
il salvataggio.

**Gli insiemi non ci sono più**, né nella visita né nel rilievo. «Aiuola» o «Siepe
nuova» accendevano un gruppo di operazioni in un colpo, ed erano lo stesso elenco del
settore Aiuole o Siepe scritto una seconda volta. Adesso i settori fanno tutti e due
i lavori: nella visita raggruppano le lavorazioni, nel rilievo sono la lavorazione
che si misura. Quelli già creati su un telefono restano negli archivi, nascosti
dalla visita e da nessuna parte nel rilievo: si possono cancellare.

I campi che l'utente compila usano `oninput`, non `onchange`: con `onchange` il
modello resta indietro fino al blur. E non si ridisegna l'elenco mentre si
scrive — si aggiorna solo quello che cambia, o il campo sparisce da sotto le dita.

**Il prossimo intervento non si scrive più qui.** Era un campo in fondo alla
visita, e adesso è una **prenotazione**: viaggia col suo documento e finisce sulla
lavagna dell'ufficio. Scriverlo in tutti e due i posti voleva dire due posti dove
cercarlo e due da tenere allineati. In fondo alla visita resta una scorciatoia che
apre la prenotazione **col cliente già messo** — è quello che hai davanti, farlo
ricercare sarebbe lavoro inventato — e quello che c'era da ricordare per la
prossima volta si scrive nelle note della prenotazione. La visita **resta aperta sotto**
la prenotazione: chiuderla per aprire l'altra buttava via quello che non era ancora
stato salvato, e riaprendola si ritrovava la versione di prima. È successo davvero,
con le correzioni di un rapportino. Con due pannelli aperti, il tasto indietro
chiude quello sopra.

Le note sono **l'unico campo di testo** della prenotazione, e sono obbligatorie:
un cartellino col solo nome del cliente non dice niente a chi pianifica, e in
giardino non si può più chiedere.

Il promemoria che compare aprendo una visita (`mostraPromemoria`) legge da lì: le
prenotazioni sono il posto dove sta scritto cosa si era detto di fare.

**La pagina Prossimi guarda in due direzioni.** In cima c'è l'agenda che arriva
dall'ufficio — dove si va, con le note di chi c'è stato prima — e sotto quello che
si è prenotato da qui — ma **solo quello ancora da consegnare**. Le prenotazioni
arrivate in ufficio non servivano qui: si guardano sulla lavagna e tornano con
l'agenda. Quelle ferme invece restano, col loro errore accanto, ed è il motivo per
cui la sezione non è sparita del tutto: una prenotazione che non parte deve dirlo
lì dove la si cerca. Vuota, la sezione non ha nemmeno il titolo. `DB.agenda` è una copia di quello che l'ufficio ha deciso,
non un dato nostro: si riscrive intera a ogni scaricamento e non si modifica a mano.
Sta nel DB perché in giardino il campo spesso non c'è, ed è lì che serve; assente
vuol dire «non ancora scaricata», che è un valore buono e non chiede una
migrazione. Un'agenda che non si scarica **non cancella quella di prima**: vecchia
di un giorno è un'informazione, il vuoto no.

## Sul telefono lo schermo è poco

**Non c'è una barra in alto.** Ripeteva il nome della pagina che la barra in basso
già evidenzia, e il suo ＋ faceva quello che fanno le schede «Nuova visita» e
«Nuovo cliente» della home: era spazio tolto alla schermata per dire due volte la
stessa cosa. Le **impostazioni** (la pagina Dati e backup) sono l'ultima voce della
barra in basso, che va in quest'ordine: Home, Prossimi, Registro, Clienti,
Impostazioni. Le voci sono in minuscolo: in maiuscolo cinque non ci
stavano.

Resta un **titoletto**, `#titoletto`, sul fondo chiaro: senza, si perdeva il segno di dove
si è. Dice la pagina in una parola; sulla home non c'è, perché data e saluto fanno già da
testata.

**La home risponde a «dove vado oggi».** C'erano i contatori di clienti, visite e prati, che
non rispondevano a niente. Adesso: «Nuova visita», grande e scuro perché è quello di tutti i
giorni; i lavori di **oggi** dall'agenda (`renderOggi()`), con l'ora; prenota, rilievo,
conferimento, nuovo cliente; le ultime visite, che toccate portano a quella visita nel
registro (`vaiAllaVisita()`). Senza lavori oggi si vede il primo giorno con qualcosa, e c'è
scritto «oggi non **ne comincia** nessuno»: l'agenda dice quando un lavoro parte e non quanto
dura, e dire «libero» sarebbe falso col secondo giorno di un lavoro lungo. Riaprendo l'app il
giorno dopo la home si rifà (`visibilitychange`): su iPhone chiudere sospende soltanto, e
restavano la data e i lavori di ieri.

In **Prossimi** un riquadro per giorno, con l'ora o la mezza giornata a sinistra: dieci schede
uguali con la data piccola in cima non dicevano dove finiva oggi. L'agenda è senza
**tipo di lavoro**, quindi senza disegni, ed è una decisione: chiesto, serve solo a chi pianifica, e
metterlo vorrebbe dire pubblicarlo.

Sopra, resta `#barra-stato`, una fascia scura alta quanto la barra di
stato dell'iPhone: con `black-translucent` l'orologio è bianco, e sullo sfondo
chiaro sparirebbe. Per saperne l'altezza serve `viewport-fit=cover`, che però porta
la pagina fino in fondo allo schermo: per questo barra in basso, pannelli, avvisi
e barra dell'aggiornamento sommano `env(safe-area-inset-bottom)`. Chi aggiunge
qualcosa fissato in basso deve fare lo stesso, o finisce sotto la linea per tornare
alla home.

## Il prato sta sul cliente

C'era una pagina **Report Prati**, con l'elenco dei prati e per ognuno le
percentuali, le barre e il dettaglio delle concimazioni. Non l'ha mai aperta
nessuno: la domanda «quanto ho concimato qui» arriva **guardando un cliente**, non
scorrendo un elenco di prati, e una pagina in più da raggiungere era una pagina
in meno da usare.

Adesso è un riquadro sulla scheda cliente, accanto a quello della siepe — sono la
stessa cosa detta per l'altra pianta. Dentro: la fascia, i metri quadri, **due
barre**, azoto e potassio, con la percentuale e i g/m² fatti sul target, e le
ultime concimazione, semina e arieggiatura.

**Due barre e non una percentuale sola**: il potassio resta indietro rispetto
all'azoto, e un numero unico lo nasconderebbe. Il colore — rosso sotto il 40%,
giallo fino all'80%, verde oltre — è quello che si guarda prima del numero, e le
soglie stanno in `semaforoDa()`, in un posto solo, o le due barre direbbero due
cose diverse.

Il dettaglio riga per riga delle concimazioni non è passato: sotto, nello storico
visite, quelle operazioni ci sono già.

## Le voci da conteggiare

**Visita e conto sono la stessa schermata.** Erano due schermate: per mostrare il
conto, il rapportino ti ripeteva ore e operazioni in sola lettura — le stesse
informazioni due volte, una da compilare e una da rileggere. Chi le separa di
nuovo reintroduce quella copia.

**E il conto non ripete quello che sta sopra.** In fondo alla visita c'è solo
**«Altro»**, una casella e basta — la spiegazione che c'era sotto la si leggeva
una volta e poi era solo da scavalcare: quello che non nasce da ore e operazioni — un noleggio,
uno smaltimento — e che sa solo chi è in giardino. Le righe automatiche
(manodopera, trasferimento, i materiali delle operazioni) non si mostrano più una
per una: erano ore e operazioni dette una seconda volta. Si calcolano lo stesso,
stanno in `contoCorrente` e partono col rapportino come prima; si leggono nel
riepilogo **«Cosa parte per il conto»**, aperto e separato da una riga — chiuso lo
si apriva a ogni visita, ed è l'ultima cosa che si guarda prima di mandare — e si
correggono in ufficio. **«Salva e invia»** è il bottone scuro, nella barra sempre in vista:
è quello di tutti i giorni; «Salva» da solo sta in fondo, e serve a fermarsi a metà.
Dal telefono non si toglie più il trasferimento né si ritocca la manodopera: le
ore si correggono sulla fascia, il resto lo decide chi fattura.

**L'altro si scrive in una casella sola.** Erano tre — «Altra operazione» fra le
operazioni, «Voce non in elenco» e un menù «Aggiungi una voce» nel conto — per dire
la stessa cosa: c'è stato anche questo. Ora c'è solo «+ Altro» (`aggiungiRigaLibera()`):
mentre si scrive suggerisce le voci che ci sono già, e se il testo è il nome di una
voce la riga è quella voce, con la sua unità e il suo prezzo in ufficio; se no è una
riga scritta a mano, che chiede quantità e unità. Le operazioni libere delle visite
di prima restano dove sono, e si possono togliere.

**Sul telefono non ci sono prezzi.** Il listino sta in ufficio, in un posto solo
invece che su due dispositivi che divergono. Il cantiere dice *cosa* è stato
fatto e *quanto* — la cosa che solo lui sa — e quanto vale lo decide chi
fattura. Chi rimette un campo prezzo qui rimette anche il problema di tenerli
allineati. Il totale di chi **paga sul posto** (sotto) non smentisce la regola: è una
copia di sola lettura del listino dell'ufficio, e non si scrive niente.

**L'unica eccezione sono le piante**, e è voluta: il prezzo sta sull'etichetta
del vaso, e in ufficio per saperlo bisognerebbe alzarsi e andare in vivaio. La
piantumazione chiede quindi pianta, numero e prezzo a pezzo, e ne accetta più
d'una (12 lauri, 3 aceri): ogni pianta è **un'operazione sua dello stesso tipo**,
con la sua riga nel conto, così lo schema delle operazioni resta quello di sempre.
Nello **storico delle visite**, invece, le piante sono un'etichetta sola —
«Piantumazione · 15 piante» — che toccata apre l'elenco (`etichetteOperazioni()`):
una siepe di dodici varietà erano dodici etichette, e coprivano il resto della
visita. Cambia solo come si guardano: le operazioni restano una per pianta.
Il tipo si riconosce dall'identificativo `piantumazione` (`ePiantumazione()`), non
da un campo nuovo sul tipo: i tipi stanno già nei DB di chi lavora. Il prezzo
viaggia nel rapportino preso **dall'operazione**, non dalla riga del conto, perché
i conti delle visite di prima portano ancora i loro prezzi storici e quelli non
devono partire come un listino. In ufficio conta come un prezzo scritto a mano: il
listino non lo tocca; se il cantiere lo corregge rimandando il rapportino, segue
il cantiere, finché l'ufficio non lo cambia a mano (`daCantiere`). Per la stessa ragione la
pagina Listino **non le propone** fra le voci viste e non in listino: chiederle lì
faceva credere che ognuna andasse messa in listino, e con «Aggiungi» la voce
prendeva il nome della prima pianta vista.

L'elenco **nasce già compilato**: la manodopera dalle fasce orarie, i materiali
dalle operazioni che hanno una voce collegata. Chi lo apre corregge, non scrive
da zero.

Ogni riga automatica porta una `Chiave` che dice da dove nasce — `manodopera`
oppure l'`OperazioneID`. `costruisciConto()` la usa per riallineare: le quantità
seguono i dati della visita, e le righe aggiunte a mano (senza `Chiave`) restano
dove sono.

Potature, taglio prato e arieggiatura non hanno voce collegata: sono manodopera,
già contata dalle ore. Collegarle vorrebbe dire fatturarle due volte.

**Il trasferimento compare sempre**: c'è a ogni lavoro. Doverlo aggiungere a mano
era il modo migliore per dimenticarlo, e dimenticarlo costa all'azienda.

**Una voce `ACorpo` si conta una volta, non a misura.** Il trattamento
fitosanitario si fattura così: nell'elenco vale 1, mentre prodotto e litri
restano sull'operazione, dove servono al registro dei trattamenti. È la ragione
per cui agronomia e conto sono due elenchi distinti sulla stessa visita: lo
stesso fatto si misura in modi diversi a seconda di chi lo legge.

**«Concime» è una categoria, «Nitrophoska» è quello che hai comprato.** Due
concimi diversi costano diverso, e con la sola voce generica si fatturavano
uguale. Il listino dell'ufficio ha quindi due elenchi: le **voci** e i
**prodotti**. Quando un prodotto ha un prezzo suo quello vince; quando non ce
l'ha, vale ancora la voce — e la pagina Listino dice quali prodotti sono stati
usati senza averne uno, o te ne accorgeresti solo da un totale più basso.

La giunzione è `chiave` sulla riga ↔ `id` sull'operazione: la riga la portava già,
l'operazione no, e mancando quella l'ufficio vedeva «Concime 25 kg» senza sapere
quale. Un prodotto segnato **a corpo** in ufficio vale 1 in elenco: i litri
restano sull'operazione, dove servono al registro dei trattamenti.

**Il nome del prodotto non esce.** La riga porta `prodotto` in un campo suo e
`voce` resta generica: il foglio e la mail stampano `voce`, l'ufficio legge
`voceConProdotto()`. È la stessa divisione di ore e operazioni — l'ufficio vede
tutto, al cliente va il conto — e tiene i nomi commerciali dei diserbi fuori da un
documento che esce.

**Le piante invece escono col loro nome**, «Piante – Lauro»: il cliente vuole
sapere cosa ha in giardino, e non c'è un nome commerciale da tenere in casa. È una
differenza voluta fra piante e fitofarmaci, non una svista da uniformare.

I `Conto` delle visite già registrate **conservano i loro `Prezzo`**: sono il
registro di quello che è stato fatturato prima che il listino passasse in
ufficio, non un listino. Riscriverli cancellerebbe l'unica traccia che ne resta.

**Una riga scritta a mano ha un nome suo** (`RigaID`, e nel rapportino `chiave:
'riga-…'`). Non ce l'aveva: a ogni rapportino corretto l'ufficio non la
riconosceva, la teneva come riga sua e ne aggiungeva una nuova — il verde scritto in
«+ Altro» finiva nel conto due volte, una con la stima e una col peso. Le righe di
prima ricevono il nome al primo salvataggio, e in ufficio quelle già in archivio
senza chiave si riconoscono dalla voce, una volta sola (`costruisciConteggio()`); le
righe aggiunte in ufficio portano `ufficio: true`, e non si scambiano mai per una del
telefono.

## Pagato sul posto

Un cliente che paga subito, **in contanti** — solo quelli: chi vuole bonifico o POS si fa
mandare il conto dall'ufficio — e il conto si faceva a mano, perché sul telefono i prezzi
non ci sono. In fondo alla visita, sotto «Cosa parte per il conto», c'è **«💶 Pagato sul
posto»**: dice il totale **a listino** e chiede quanto si è preso. Ricevuta niente, acconti
niente: si incassa tutto, e chi vuole il dettaglio lo chiede in ufficio.

**Il listino arriva dall'ufficio, in sola lettura.** Lo script lo consegna con la chiave,
come l'anagrafica (`listino` fra i `RISERVATI`, dalla versione 9), e il telefono ne tiene
una copia in `DB.listino` per quando il campo manca: si riscrive intera a ogni
scaricamento e non si modifica (`scaricaListino()`, `leggiListinoUfficio()`). Vecchia di
qualche giorno va bene: conta quello che si scrive come incassato. Assente vuol dire «non
ancora scaricato», senza alzare `VERSIONE_DATI`, e il riquadro chiede la cifra lo stesso.

**Il prezzo di una riga si decide in un posto solo**, `prezzoDellaRiga()` in
`rapportino.js`: le piante dal vaso, poi il prodotto, poi la voce, a corpo vale uno. Lo
usano il totale del telefono (`contoSulPosto()`) e il conteggio dell'ufficio
(`costruisciConteggio()`): due regole avrebbero fatto due totali per lo stesso lavoro. Le
righe senza prezzo si **nominano**, fuori dal totale — un noleggio dimenticato fa incassare
meno.

**Il totale non si scrive da solo nella casella dell'incasso**: è una proposta, e la regola
è quella delle fasce proposte. Si prende con un tocco («Incassati 239,00 €») o si scrive
arrotondato; senza una cifra la visita non si salva. La visita porta `Incasso` (`Importo`,
`Data`), il rapportino `incasso` (`importo`, `data`, `incassoDellaVisita()`), campo arrivato
senza alzare `VERSIONE_RAPPORTINO`. Nello storico la visita dice «pagato sul posto».

**In ufficio il conto si fa lo stesso**, ed è il registro di cosa è stato fatto e a che
prezzo. In arrivo dice «pagato sul posto · 14,00 €»; aperto, dice se torna con l'incasso e
di quanto no (`bloccoIncasso()`), e lascia decidere. Archiviato va **dritto fra i chiusi**
(`stato: 'fatturato'`). Non è chiuso come un conto mandato e pagato, però: il cliente non ne
ha il foglio, quindi si **modifica** ancora dall'archivio, e una correzione dal cantiere — il
verde pesato dopo — si apre come le altre invece di chiedere «Visto» (`incassoDi()`). Se il
telefono toglie l'incasso, il lavoro torna fra i da pagare.

## Il verde pesato in discarica

In giardino il verde si stima a occhio — l'operazione «Scarico verde» o la riga
«Smaltimento verde» in «+ Altro», contano tutte e due —; in discarica lo pesano, e il
certificato dice il peso vero di tutto il cassone. Il **conferimento** è la quadratura:
dalla scheda **«Conferimento verde»** in home si scrivono giorno, kg e numero del
certificato, e il peso si divide sugli scarichi ancora stimati **in proporzione alle
stime** (`ripartisciConferimento()`, in `rapportino.js`). Le stime diventano pesi, lo
scarico è segnato pesato (`Pesato`, `Conferimento`, e la stima che c'era in `Stima`), e
i rapportini **già partiti** ripartono corretti; uno salvato e mai mandato si porta il
peso giusto quando lo mandi. Si scarica tre o quattro volte la settimana e si fattura
cinque o sei giorni dopo: quasi sempre la pesata arriva prima del conto.

**Nel cassone c'è anche verde di nessuno**, ed è la riga **«Altro»**: si stima a occhio
come le altre, entra nella proporzione, e si prende quello che avanza. **I pesi si
arrotondano alla decina**, e i chili che avanzano dall'arrotondamento vanno su Altro e
non su un cliente: un lavoro da 617 kg non è più vero di uno da 620, e al cliente non si
fanno pagare i resti. Altro non va mai sotto zero: se le decine per eccesso superano il
certificato, se ne toglie una a chi è stato arrotondato di più.

Spuntati di partenza ci sono gli scarichi **dall'ultimo conferimento** in poi (la prima
volta, l'ultima settimana), fra quelli degli ultimi sessanta giorni: si toglie la spunta
a quello che è ancora nel cassone. **Quelli di prima dell'ultimo scarico non si vedono**,
se non li si chiede col bottone sotto l'elenco: erano una sfilza in grigio sopra quelli da
pesare, e quasi sempre sono verde già scaricato e fatturato. Il telefono non sa cosa è
fatturato — lo sa l'ufficio — ma sa quando è stato l'ultimo scarico. Giorno e kg del
certificato stanno uno sotto l'altro: affiancati, il peso stava stretto. Un peso scritto a mano su un lavoro resta quello, e
gli altri si dividono il resto. **Un lavoro grosso pesato scarico per scarico** ha già il
suo certificato: sulla visita lo scarico si spunta **«pesato»**, e nei conferimenti non
entra. Uno pesato da un conferimento non si ritocca sulla visita: il registro dice quel
numero, e per cambiarlo **si annulla il conferimento** (le stime tornano, i rapportini
ripartono, il documento riparte con `annullato`). Non si cancella: il certificato c'è stato.

Il conferimento è un **documento suo**, `conferimento` (`costruisciConferimento()`,
`VERSIONE_CONFERIMENTO`), nella cartella `conferimenti/`: l'ufficio ne tiene il **registro**
(pagina Conferimenti, per mese: kg, ai clienti, altro, di quanto si sbagliavano le stime,
e ogni lavoro con stima → peso). Lo script lo conosce dalla versione 7. Nel rapportino il
verde porta `pesato`, e se pesato `conferimento` e `stima`: campi arrivati senza alzare
`VERSIONE_RAPPORTINO`. Sul telefono `DB.conferimenti`, assente vuol dire nessun conferimento,
senza alzare `VERSIONE_DATI`. Il **costo** pagato alla discarica non c'è: per ora non serve.

In ufficio la riga del verde dice **«pesato»** o **«stimato»** (`etichettaVerde()`, tratteggiata
come i prezzi proposti), e **stampare o mandare un conto col verde ancora stimato lo chiede**
(`verdeStimato()`, dentro `stampaConto()`, che la posta chiama prima di partire): avvisa e non
blocca, come l'intestazione mancante. Un rapportino di prima non dice se il verde è pesato, e
non si avvisa di quello che non si sa.

**In arrivo il verde dice a che punto è.** Una correzione che tocca solo il verde è la
pesata arrivata dalla discarica, e dice **«smaltimento verde confermato»** invece di
«corretto · rev 2», che non diceva cosa fosse cambiato e faceva aprire il lavoro per
scoprirlo; se è cambiato anche altro — un'ora, una nota — resta «corretto», col verde
accanto (`soloVerdeCambiato()`, che confronta col rapportino in archivio). Un rapportino
col verde ancora stimato dice **«smaltimento verde da confermare»** (`statoVerde()`).

**La correzione di un conto già pagato non lo riapre.** Prima ricompariva fra gli arrivi e,
aperta, riscriveva un conto chiuso. Adesso si legge in arrivo — «corretto dopo il pagamento»,
col verde che cambia — e si segna **«Visto»** (`revisioneVista` sul file d'archivio, che è
dell'ufficio). Quella di un conto **già mandato** si apre, chiedendolo: le quantità cambiano
sul conto che il cliente ha in mano, e va rimandato.

## Impostazioni sul telefono: le operazioni in tabella

Era un elenco dopo l'altro, tutti aperti. Adesso **«Cerca aggiornamenti» sta in cima**, un bottone
verde senza scheda, e il resto è chiuso nel suo titolo (`<details class="imp">`, una aperta alla
volta): Operazioni e voci del conto, Prodotti, Fasce, File da esportare, e **in fondo chiavi e
backup**, che si toccano una volta l'anno. I dati messi da parte restano fuori dalle schede, a
vista: sono l'unica copia. L'avviso del backup in home apre la sua scheda.

**La tabella** (`renderTabellaOperazioni()`): per ogni settore, operazione, cosa chiede in giardino,
cosa ne arriva nel conto (`arrivaNelConto()`, con le regole di `righeAutomatiche()`). È in ocra
quello che non torna: una quantità che nel conto non arriva, un'unità diversa da quella della voce.
Per un giorno è stata una pagina dell'ufficio, ed era il posto sbagliato: le operazioni si cambiano
sul telefono.

**L'operazione e la sua voce si scrivono insieme** (`openOperazioneArchivio()`). Erano due archivi:
per una «Cassette» si creava la voce in uno e si tornava a completare l'altro. Nel conto arriva
niente (è nelle ore), **una voce sua**, che nasce col nome e l'unità dell'operazione, o **una che
c'è già**, e lì è scritto chi altro la usa. «Sua» non è un campo: è una voce che usa solo lei.
Chiedendo una quantità la voce sua si propone da sé, o la quantità non arriverebbe.

- **Una voce rimasta senza operazione se ne va** (`togliVoceRimastaSola()`), tranne manodopera e
  trasferimento, quelle che il codice cerca per identificativo (le piante, il verde della
  discarica) e quelle già scritte in una visita o in un rilievo.
- **Due voci con lo stesso nome no**: in ufficio sarebbero due prezzi. Una che c'è già e non è di
  nessuna operazione si prende.
- Quelle che non nascono da un'operazione — manodopera, trasferimento, un noleggio — stanno in
  fondo, in **«Voci senza operazione»**.
- Un'operazione nuova nel settore Prato conta per il prato (`Prato`), se non lo si toglie: un
  concime che non entra nell'azoto non se ne accorgerebbe nessuno.

**Un settore con una sola operazione è quella operazione** (`operazioneUnica()`): Piantumazione,
Trattamenti. Era doppio: si apriva «Piantumazione» per trovarci «Piantumazione». Nella visita la
tessera la segna subito e, se c'è da scrivere, porta alla sua riga (`toccaTessera()`); toccata
ancora la toglie se è vuota. In tabella apre l'operazione, e il settore si cambia da lì; nel rilievo
arriva già spuntata. Mettendoci una seconda operazione torna un settore come gli altri. «Altre» no:
il nome non direbbe cosa si segna.

## Due app, un documento

L'app del cantiere (`index.html`) e quella dell'ufficio **non condividono un
database**: il telefono ha le sue visite, l'ufficio il suo archivio. Si scambiano
**documenti**, e il solo formato in comune è il rapportino — `rapportino.js`,
caricato da entrambe, con la sua versione e i suoi test.

Quel documento è **denormalizzato apposta**: l'ufficio non ha l'archivio prodotti
del telefono e non può risolvere un `ConcimeID`, così i nomi viaggiano insieme ai
riferimenti. Un rapportino si deve leggere da solo anche fra due anni, anche se
quel concime nel frattempo è stato cancellato.

`leggiRapportino()` non si fida di niente: un file può essere troncato, non
essere un rapportino, o venire da una versione futura. In quest'ultimo caso si
ferma e lo dice, invece di archiviare un documento monco in silenzio.

I documenti sono quattro, più le modifiche ai clienti (sotto, *L'anagrafica*) e i
conferimenti del verde (sopra, *Il verde pesato in discarica*). Il **rapportino** racconta un lavoro finito;
l'**appuntamento** è una prenotazione fatta dal cantiere, col cliente davanti; il
**rilievo** è il taccuino di un preventivo, preso in giardino prima che il lavoro
esista. Sono cose diverse e in ufficio le guardano tre schermate diverse, quindi
viaggiano separate e finiscono in tre cartelle: `rapportini/`, `appuntamenti/` e
`rilievi/`. Il quarto è l'**agenda**, e va nell'altro verso: la scrive l'ufficio e
la legge il telefono.

**L'agenda porta cinque campi che dicono qualcosa e non uno di più**: giorno,
mezza giornata, ora, cliente, note. Più due che non dicono niente di nessuno — se è
un sopralluogo, e il codice del lavoro — perché il telefono sappia elencarli anche senza
la chiave, e ritrovi via e telefono di ogni appuntamento nel file che arriva con la
chiave (sotto). Non è economia di formato, è la ragione per cui esiste così: è l'unico
documento che si *legge* dall'indirizzo dello script, che è pubblico per chi lo
conosce. Indirizzi, telefoni, stime ore, requisiti e prezzi restano in ufficio, e chi
aggiunge un campo a `costruisciAgenda()` lo pubblica là. L'ora è arrivata dopo,
senza alzare `VERSIONE_AGENDA`: è quella detta al cliente, non dice niente di
riservato, e in giardino è la cosa che serve di più. Un telefono non aggiornato la
ignora, un'agenda vecchia arriva senza — che vuol dire «ora non fissata».

Le note sì, e sono il motivo per cui l'agenda vale la pena: sono la cosa che fa il
giro completo. Il cantiere le scrive prenotando, l'ufficio se le tiene sul
cartellino, e tornano in giardino il giorno del lavoro.

Dieci appuntamenti, da oggi in avanti, e solo quelli già piazzati su una mezza
giornata: un lavoro ancora in colonna non ha un momento suo, e metterlo in agenda
vorrebbe dire prometterlo. Erano sei, e in giardino non bastavano; oltre i dieci la
pianificazione cambia ancora, e una lista lunga sarebbe una lista sbagliata.

**«Da oggi» vuol dire oggi, non il giorno in cui l'agenda è stata scritta.**
L'agenda si scrive salvando la lavagna, e se l'ultimo spostamento era di lunedì il
telefono mostrava giovedì ancora lunedì, con meno di dieci appuntamenti davanti.
Per questo **l'ufficio la rifà all'apertura** quando la sua data `da` non è quella
di oggi (`rinfrescaAgenda()`, una volta al giorno e non a ogni Ricontrolla), e **il
telefono scarta i giorni passati** mostrandola: un'agenda scaricata ieri, senza
campo, resta buona per quello che ha davanti.

Entrambi, in modalità costruzione, si leggono **solo alla loro versione corrente**:
o il documento è di questa versione, o si rifiuta dicendolo. Archiviare un
documento monco senza dirlo a nessuno è il guasto peggiore che possa capitare qui.

Il trasporto sta in `ufficio/`: uno script Apps Script riceve dal telefono e
deposita nella cartella Drive, che sul PC dell'ufficio è una cartella normale. Lo
script instrada per `tipo`: aggiungere un documento nuovo vuol dire aggiungere una
riga a `CARTELLE` **e rifare la distribuzione**, o continua a girare la versione di
prima. Un file, un solo autore — il telefono deposita, l'ufficio legge, e l'agenda
è l'unico file dove i ruoli si scambiano.

**In lettura lo script sa nominare pochi file.** `doGet` prende il nome da
`LEGGIBILI` e da `RISERVATI`, non dalla richiesta: un nome che arriva da chi chiama
farebbe di quel `?documento=` un modo per leggersi la lavagna o le impostazioni. Il
listino, l'anagrafica e i pezzi dell'irrigazione escono, ma solo con la chiave. Le liste sono corte e vanno
tenute così.

## L'app del capo: la pagina Prossimi e nient'altro

Il capo non registra visite, non misura giardini e non ha un'anagrafica: gli serve
sapere dove si va e fissare un lavoro mentre è al telefono con un cliente, senza
passare dall'ufficio a voce. `capo/` è **la pagina Prossimi del telefono da sola**:
l'agenda che arriva dall'ufficio e «＋ Prenota un appuntamento».

**Nessun documento nuovo.** Legge l'agenda e manda appuntamenti dallo stesso script
del telefono, con le stesse regole della coda (solo `status: "ok"`, niente
Content-Type, il servizio che non risponde ferma la fila, un documento respinto no).
L'identificativo comincia con `pren-capo-`, così due telefoni che prenotano nello
stesso istante non scrivono lo stesso file.

**Ogni prenotazione dice chi l'ha fatta, col nome.** Il documento porta
`prenotatoDa`, preso da «Come ti chiami» nelle impostazioni di chi prenota — sul
telefono `NomeMittente`, che c'era già e non serviva a niente; sul capo un campo
suo, che può arrivare anche col link (`&nome=Chiara`). In lavagna il cartellino
dice **«prenotato da Matteo»** (`origineDellaPrenotazione()`, in `rapportino.js`).
Diceva «prenotato dal cantiere» e «dal capo»: un ruolo e non una persona, e a chi
lo leggeva suonava male. Senza nome dice solo «prenotato», e i cartellini entrati
prima perdono il ruolo allo stesso modo (`sistemaLavoro()`): il nome non è mai
stato scritto, e inventarlo sarebbe peggio. Il campo è arrivato senza alzare
`VERSIONE_APPUNTAMENTO`.

**Il cliente si scrive**, con il paese accanto e il telefono sotto: sul telefono del capo non c'è
un'anagrafica, e portarcela vorrebbe dire far viaggiare indirizzi per un indirizzo
pubblico. I suggerimenti sono i nomi già visti in agenda e nelle sue prenotazioni.
L'ufficio lo riconosce dal nome, come fa con le prenotazioni del cantiere.

**L'indirizzo dello script arriva con un link** (`capo/?indirizzo=…&nome=…`): incollarne
uno così lungo sul telefono è il modo migliore di sbagliarne una lettera. Letto,
sparisce dalla barra. Non serve la chiave: l'agenda si legge senza, e i
sopralluoghi coi contatti qui non ci sono.

Sta in `localStorage` e basta — indirizzo, nome, agenda scaricata, coda — perché nessuna
di queste è l'unica copia di un lavoro fatto: una prenotazione resta lì solo finché
non arriva in ufficio. Un salvataggio fallito si dice comunque a chiaro schermo.

**Il suo service worker va prima in rete**, al contrario di quello del telefono:
lì una modifica si vede al secondo avvio e ci sono una barra e un bottone per non
perderla; qui non ci sono, e il capo non deve sapere che esistono versioni. Con la
rete prende la pagina nuova, senza (o dopo quattro secondi di campo debole) apre
quella di prima. Per questo `CACHE` di `capo/sw.js` **non si alza** a ogni
modifica. Il service worker del telefono lascia stare `/capo/`, come lascia stare
`/ufficio/`.

## I sopralluoghi: i contatti solo con la chiave

Il giro è questo: l'ufficio mette un sopralluogo sulla lavagna — spuntando «È un
sopralluogo» compaiono **via e mail**, accanto al telefono che c'è sempre — lo piazza su un giorno, e il
telefono lo trova nella pagina Rilievi; al tocco il rilievo si apre con
l'anagrafica già scritta e il filo col sopralluogo (`SopralluogoID` →
`sopralluogo` nel documento), e torna in ufficio fra i preventivi aperti.

**Via e telefono non viaggiano nell'agenda**, perché l'agenda si legge con
l'indirizzo dello script e basta: era la regola chiesta fin dall'inizio, e un
numero di telefono di un privato è esattamente quello che non deve stare lì.
Viaggiano in `sopralluoghi.json`, che l'ufficio scrive insieme all'agenda dentro
`salvaLavagna()` e che lo script consegna **solo con la chiave**: la proprietà
`CHIAVE_LETTURA` dello script (Impostazioni progetto → Proprietà script), uguale a
quella scritta sul telefono in Impostazioni.

**Se la chiave sullo script non c'è, quel file non esce a nessuno.** Non è un
dettaglio: senza quel controllo uno script senza chiave e un telefono senza chiave
sarebbero «uguali», e il file uscirebbe a chiunque abbia l'indirizzo. L'ufficio non
sa se la chiave è impostata, quindi il file lo scrive sempre — è lo script che
decide, chiuso finché qualcuno non lo apre apposta. La prova del giro carica lo
script con dei servizi Google finti e controlla proprio questo, rompendolo apposta.

La chiave non sta nel codice: il repository è pubblico. La risposta di controllo
dello script dice se c'è («impostata»/«manca»), mai quale sia.

**Senza chiave i sopralluoghi si vedono lo stesso**, dall'agenda, col solo nome, e
la pagina dice che via e telefono arrivano con la chiave: mostrare meno senza
dirlo farebbe credere che l'ufficio non li sappia. **Con la chiave sbagliata**
l'errore si legge sulla pagina, accanto agli ultimi scaricati — non sembra un
elenco vuoto. Come l'agenda, quelli scaricati restano per quando il campo manca
(`DB.sopralluoghi`, assente = non ancora scaricati, nessuna versione alzata).

Solo quelli **piazzati su una mezza giornata**, da oggi in avanti: la regola
dell'agenda, e per la stessa ragione.

**Con la chiave, via e telefono di tutti gli appuntamenti.** In giardino servono
anche per un cliente di sempre — il cancello chiuso, il telefono che non lo ha in
anagrafica — e la regola resta quella: nell'agenda no. Viaggiano nello stesso
`sopralluoghi.json`, in `contatti` (codice, via, paese, telefono: niente mail), per gli
stessi appuntamenti dell'agenda (`lavoriInAgenda()`, in un posto solo), e il telefono
li ritrova per codice sotto ogni appuntamento, col numero da toccare. Vengono dal
lavoro e, dove manca, dall'anagrafica dell'ufficio per nome intero: per questo il file
si riscrive anche salvando l'anagrafica. Senza chiave la pagina dice da dove
arrivano. Campo arrivato senza alzare `VERSIONE_SOPRALLUOGHI` né rifare la
distribuzione dello script: il file è già fra i `RISERVATI`.

**La consegna passa da una coda.** Il rapportino si salva sempre in locale e
parte quando c'è rete: in giardino il campo spesso non c'è, e se l'invio fosse
l'unica strada il lavoro si perderebbe proprio dove si fa. `svuotaCoda()` gira
all'avvio, al ritorno della rete e ogni due minuti mentre l'app è aperta.

**Un documento rifiutato non tiene in ostaggio quelli dietro.** Il servizio che
non risponde ferma la fila — inutile insistere — ma un documento che il servizio
*ha letto e respinto* no: resta in coda col suo errore e gli altri passano. È
successo davvero, con una prenotazione mandata a una distribuzione vecchia dello
script: veniva respinta, e i rapportini dietro non partivano più. Un lavoro fatto
non può restare sul telefono per colpa di un altro documento.

Il banner della coda dice **di che documento** si tratta: chiamare «rapportino»
una prenotazione o un rilievo fermi manda a cercare nel posto sbagliato. I nomi
stanno in `NOMI_DOCUMENTO`, in un posto solo, e un tipo che non c'è dentro si
chiama «rapportino» — quindi chi aggiunge un documento aggiunge anche la sua riga
lì.

E l'errore si legge **accanto al documento che non è partito**, non solo sul banner
in home: chi cerca una prenotazione ferma sta sulla pagina Prossimi, e «da
consegnare» senza un perché non dice cosa fare. Per un po' l'errore è stato solo
in home, e ha fatto perdere mezza giornata a capire cosa fosse rotto.

**Chi è in fila non ha un errore suo, e va detto anche quello.** Quando il servizio
non risponde `svuotaCoda()` fa `break`, così i documenti dietro non vengono nemmeno
provati: il loro `errore` resta vuoto. Mostrare solo l'errore proprio vorrebbe dire
che la prenotazione bloccata dice «da consegnare» e tace — ed è il caso in cui non è
colpa sua. Conta solo quello che le sta **davanti**: la coda si svuota in ordine, e
un documento accodato dopo non la trattiene.

Niente esce dalla coda senza una conferma esplicita. Apps Script risponde 200
anche quando fallisce, con una pagina HTML al posto del JSON — la stessa
trappola del vecchio foglio — e un servizio può rispondere JSON valido che non
conferma nulla. Silenzio non vuol dire consegnato: si accetta solo
`status: "ok"`. E la richiesta va mandata **senza intestazione Content-Type**,
o scatta il controllo preventivo CORS che Apps Script non sa gestire.

## Il rilievo: un preventivo è un conto che si fa prima

**Il rapportino racconta un lavoro finito, il rilievo un lavoro da fare.** Tutti e
due dicono *cosa* e *quanto* e lasciano all'ufficio *quanto vale*: è la stessa
divisione, ed è il motivo per cui su un rilievo **non c'è un prezzo**. Chi ne
rimette uno qui rimette anche il problema di tenere allineati due listini.

**Il rilievo ha un'anagrafica sua**: nome, via, paese, telefono, mail, sempre
modificabili. Un preventivo si fa spesso per chi non è ancora cliente, e farlo
prima aggiungere all'anagrafica del telefono era una schermata in più col cliente
davanti: basta il nome. La ricerca fra i clienti del telefono resta, ma solo per
riempire i campi; quello scritto sul rilievo vince, perché è quello visto stando
lì. Telefono e mail scritti sul rilievo **viaggiano col rilievo** verso l'ufficio,
e in anagrafica entrano da lì («Dal preventivo all'anagrafica»), non dal rilievo
del telefono. Sono arrivati senza alzare `VERSIONE_RILIEVO`.

**Dal giardino partono lavorazioni, non righe di preventivo.** Una lavorazione è
un fatto misurato: «Siepe nuova · 24 m · lauro, fitta, alta 1,8 m · 10 h». Le
righe erano quelle del conto — voce, descrizione, quantità, unità — e sul telefono
si vedeva «Piante» e sotto una casella con scritto di nuovo «Piante»: la
descrizione per il cliente, da scrivere in giardino. Era il posto sbagliato. **Dal
campo partono meno cose ma chiare**; il testo per il cliente, le quantità dei
materiali e i prezzi li fa l'ufficio.

**Nel rilievo si sceglie un settore e si spuntano le sue lavorazioni**, come nella
visita: Aiuole, 18 m², telo, ala, piantumazione. Nel documento è il genere `insieme`
(`GENERI_LAVORAZIONE`), con l'id del settore e le lavorazioni spuntate in
`insieme.componenti` — col loro nome, anche quelle senza voce, che sono manodopera ma
dicono all'ufficio cosa c'è da fare. Gli altri generi restano: una **voce** a misura
(il verde da smaltire), la **manodopera** (solo ore, con un nome), una **libera**
scritta a mano — ed è quella che apre un settore `Libero`, l'irrigazione. Ogni settore
sa come si misura dal suo campo **Unità** in Impostazioni — la siepe a metri, prato e aiuole
a m², vuoto per le potature, che si stimano in ore (`misuraSettore()`; i settori nati
prima del campo valgono quelli di sempre, e il modulo di Impostazioni li mostra così, o
salvarli li farebbe «solo ore»). Spuntata la piantumazione, chiede
**piante e stile** (`stile`): «perenni da sole, stile naturale, toni bianchi», «lauro,
fitta, alta 1,8 m». **Quali piante e quante le decide l'ufficio**, anche per la siepe:
in giardino si vede il posto e si capisce cosa vuole il cliente, alla scrivania si
sceglie la specie, il sesto e il numero. Si contavano in giardino — sesto per la siepe,
numero per l'aiuola — ed era il posto sbagliato: un'aiuola si progetta, non si conta
col cliente davanti. Il campo è arrivato senza alzare `VERSIONE_RILIEVO`; i rilievi
di prima portano pianta e sesto o il numero, e valgono ancora.

**Oltre ai settori, le singole operazioni** (`operazioniPerRilievo()`): un
trattamento, un taglio prato, una potatura chiesti da soli. Prima c'erano solo
settori e voci di listino, e un lavoro di una riga andava travestito da settore.
Un'operazione con una voce diventa una lavorazione `voce` col nome
dell'operazione; senza voce è `manodopera`, col nome già scritto. Nessun genere
nuovo nel documento. Il telefono le esporta con i settori (`operazioni` in
`settori-dal-telefono.json`, senza alzare la versione del file), e l'ufficio le offre
nel «Nuovo rilievo» e nel preventivo (`operazioniConosciute()`; da un file di prima,
le lavorazioni dei settori una volta ciascuna). Nel preventivo un'operazione è la
riga della sua voce col suo nome, o una riga di manodopera a ore.

**Un trattamento non chiede ore.** Si fattura a corpo, e le ore non dicono niente a
chi fa il prezzo: chiederle in giardino era una casella in più da scavalcare. Una
lavorazione la cui voce è a corpo, e un settore fatto solo di quelle (Trattamenti),
non mostrano né misura né ore (`lavorazioneACorpo()`), sul telefono come
nell'ufficio. In ufficio a corpo lo decide il listino (`voceACorpo()`), come per i
rapportini: la riga o il componente valgono 1.

**I settori si definiscono sul telefono** (Impostazioni › Operazioni e voci del conto): li decide
chi lavora. L'ufficio non ne ha un elenco suo: il telefono li manda in
`settori-dal-telefono.json`, nella cartella, e l'ufficio **lo legge a ogni rilettura**
(`settoriConosciuti()`) invece di importarlo — lì non si modificano, e una copia
invecchierebbe senza dirlo. Finché il file non c'è valgono prato, aiuole e siepe di
partenza (`SETTORI_DI_PARTENZA`). Il «Nuovo rilievo» dice da dove vengono e quando
sono stati esportati: un settore creato ieri sul telefono che in ufficio non compare
deve far pensare al file, non a un guasto.

**Il file parte da solo**, quando i settori o le operazioni cambiano
(`preparaSettoriPerUfficio()`): un documento `settori` nella coda dei rapportini, fatto
**al momento di partire** come la copia di sicurezza (`costruisciSettoriDaMandare()`), e
il telefono ricorda cosa ha mandato (`META.settoriMandati`) per non rimandare lo stesso
elenco a ogni giro. Si esportava a mano, e ci si dimenticava: in ufficio le operazioni
restavano quelle di mesi prima, e Drive salvava la seconda copia come «(1)», che
l'ufficio non legge. Lo script lo scrive nella cartella GiardinoApp **col nome deciso da
lui** (`IN_RADICE`), sopra quello di prima, dalla versione 10; quello di prima lo
respinge, e resta in coda col suo errore. «Esporta settori» resta, per un telefono senza
script.

Le lavorazioni spuntate **viaggiano con la lavorazione**: un rilievo si deve leggere
anche se il settore poi cambia. I rilievi fatti con un insieme si leggono come
prima.
I rilievi di prima portano `righe`, e `leggiRilievo()` li legge come lavorazioni —
la manodopera come ore, il resto come voci a misura, e la descrizione scritta allora
resta. Nessuna versione alzata.

**Le mezze giornate escono dalle ore.** C'era un −/+ per contarle a mano, e il
lavoro non diceva quanto costava. Adesso le **ore stanno sulla lavorazione**, e le
mezze giornate sono **la loro somma**, `ORE_MEZZA` per mezza, arrotondata **per
eccesso** (`mezzeDaOre()`): una mezza giornata cominciata è occupata. Il conto sta
in `rapportino.js` e lo fanno tutte e due le app: due idee diverse di quanto dura
una mezza giornata sarebbero peggio di nessuna. In ufficio le ore diventano il
componente manodopera della riga a corpo, e `oreManodopera()` le conta anche lì
dentro; conta la voce `manodopera`, non l'unità: un noleggio a ore non occupa la
lavagna.

Una lavorazione **incompleta ferma il rilievo** e dice cosa manca
(`cosaMancaLavorazione()`): un settore senza niente di spuntato, senza piante e stile,
una manodopera o una riga a mano senza nome — quello che dice *cosa* c'è da fare, e
che in ufficio non si può più chiedere. **Misura e ore no**: erano obbligatorie, e
spesso escono dopo, dalle misure prese col metro o dal disegno; fermare il rilievo in
giardino voleva dire inventarle. In ufficio un componente senza misura resta da
scrivere e lo dice, e un rilievo senza ore lo dice e in lavagna va largo il minimo. Il documento porta `ore` e `mezze` già
calcolate; un rilievo di prima ha solo `mezze`, contate a mano, e valgono ancora.

**Non c'è un «tipo di lavoro».** C'era: quattro tipi da scegliere (manutenzione,
siepi e aiuole, prato in rotoli, irrigazione), presi dai quattro *modi di arrivare
al prezzo* raccontati in `ufficio/PREVENTIVI.md`. Come ragionamento servivano, come
campo no: non cambiavano righe, foglio, mail né accettazione — un'etichetta e un
avviso — ed erano **una scelta sola per lavori che stanno insieme**: un giardino
nuovo è siepe, prato e irrigazione. Neanche la dicitura giustificava il campo: nei
preventivi veri la frase d'apertura è la stessa per tutti.

È rimasto l'unico fatto che contava, in una casella: **«Aspetta il disegno dal
CAD»** (`disegno`), per il rilievo incompleto finché non arriva l'area o lo schema
degli irrigatori. I rilievi mandati prima portano ancora `lavoro`, e
`leggiRilievo()` li legge così: prato in rotoli e irrigazione aspettavano il
disegno. Nessuna versione alzata.

**Le lavorazioni di un settore le decide chi lavora**, da Impostazioni, non una lista
scritta da chi programma. Una lavorazione senza voce è manodopera, ed è già nelle ore.

Le note sono quello che si vede **solo stando lì** — accesso, dove resta il
camion, il rubinetto, la pendenza. Sono anche la cosa che non si può più chiedere
dopo, e quella che l'anagrafica non sa. Nel preventivo stanno **in cima**, sotto il
nome («Dal sopralluogo»): erano in fondo alla pagina, e si leggono prima di scrivere.

In ufficio un rilievo arrivato dal telefono **si legge e non si tocca**: un file, un
solo autore, come `rapportini/`. Dice anche chi non è in anagrafica, perché telefono e mail — quello
che serve per richiamare e mandare il preventivo — stanno solo lì.

**Un rilievo si scrive anche in ufficio** («＋ Nuovo rilievo» in Preventivi,
`salvaRilievoUfficio()`): per chi telefona o passa con le misure su un foglio, e per
provare i preventivi da un PC con una cartella vuota. Le lavorazioni sono quelle del
telefono, e il preventivo ne esce uguale; le regole di cosa manca stanno in
`rapportino.js` (`lavorazioneIncompleta()`) e il telefono le prende da lì, perché
due idee di «completo» farebbero partire dalla scrivania quello che il giardino
avrebbe fermato. I settori sono quelli esportati dal telefono, o prato, aiuole e
siepe di partenza (`SETTORI_DI_PARTENZA`): un ufficio appena collegato non deve
aspettare il telefono per scrivere un rilievo.

Finisce in `rilievi/` accanto a quelli del telefono, con `origine: 'ufficio'`, e
**un file resta di un solo autore**: quello scritto qui l'ufficio lo corregge
(«Modifica il rilievo» dal preventivo) alzando la revisione come fa il telefono,
nello stesso file, così il preventivo si rifà tenendo i prezzi decisi; quello
arrivato dal telefono resta com'è arrivato. Nessuna versione alzata: `origine`
assente vuol dire «dal telefono», che è quello che erano tutti prima.

## Il prezzo che aspetta di essere guardato

**Il margine fra costo e prezzo non è una regola.** Dipende dal lavoro, dal
cliente, dalla stagione, da quanto rischio c'è. Quindi l'app non lo calcola:
propone il **prezzo di listino** e chi firma lo corregge.

Un prezzo proposto resta **segnato** — casella ocra, bordo tratteggiato — finché
non viene toccato o confermato. È la stessa regola della fascia oraria proposta
sul telefono, e per la stessa ragione: un numero precompilato che nessuno ha
guardato è un errore che paga il cliente. Lì blocca il salvataggio della visita,
qui **blocca la stampa**, perché è la stampa che esce di qui.

Il tratteggio non è decorazione: dice la stessa cosa del colore a chi il colore
non lo distingue, come la parola accanto ai cartellini della lavagna. E l'ocra è
l'accento della palette apposta — non verde, non rosso: non è un'approvazione e
non è un errore.

**Un prezzo che il listino non ha non è una proposta: è un buco**, e resta bianco.
Segnarlo direbbe che c'è qualcosa da confermare dove invece non c'è ancora niente.

**Toccare è confermare**, e non si ridisegna la tabella mentre si scrive: la
classe si toglie a mano dall'elemento, come fa il telefono con le fasce. Totale e
avviso si aggiornano da soli — sono le due cose che devono seguire il numero
sotto le dita.

**Una riga può essere a tariffa**: un prezzo per una cosa che forse servirà — il
conferimento a discarica, il costo orario — senza quantità e **fuori dal totale**.
Sui preventivi veri c'è sempre, e sommarla direbbe una cifra che non esiste. Sul
foglio sta sotto il totale, in una tabella sua.

**Sul foglio va la descrizione, non la voce di listino.** «Piante» non dice al
cliente cosa ha comprato; «Fornitura e messa a dimora di lauro 80-100» sì. La
descrizione **la scrive l'ufficio**: nasce dal nome della lavorazione, con la
pianta e la misura, e accanto c'è «dal campo: …» con quello che il giardino ha
misurato.

**Una lavorazione è una riga a corpo.** Al cliente arriva un prezzo solo per la
siepe, come sui preventivi veri; dentro la riga stanno i **componenti**
(`componentiLavorazione()`): le piante scelte in ufficio, i materiali delle
lavorazioni spuntate, le ore. Sono il conto dietro il prezzo, si vedono sotto la
riga in piccolo, si correggono lì, e al cliente non arrivano — come le fasce di un
rapportino. Il prezzo a corpo **proposto è la somma dei componenti** a listino e la
segue finché nessuno l'ha guardato; deciso, resta, e la somma gli sta accanto con
«Usa la somma». Una voce a misura senza ore — il verde da smaltire — resta una riga
a misura col suo prezzo unitario: spesso diventa una tariffa.

**Ogni voce è una scheda** (`vocePreventivo()`), col **bordo più scuro** di quello dei
campi (`--bordo-voce`): col grigio chiaro di prima le schede si confondevano fra loro, e
non si capiva dove finiva una voce. In testa la descrizione per il
cliente, e subito sotto la **riga del prezzo** — quantità, unità, prezzo, importo
(`rigaPrezzoVoce()`) — **sempre lì**, per una voce a corpo come per una a misura. Erano
due impaginazioni: il prezzo in fondo ai componenti per l'una, a destra della
descrizione per l'altra, e voci e componenti avevano lo stesso aspetto, senza stacco.
Per un po' il totale è stato in fondo apposta, «dopo quello che lo compone»: con le
voci chiuse non c'è più niente da scavalcare, e il prezzo sta dove lo si cerca. Le
colonne sono Descrizione, **Ore**, Q.tà, UM, Prezzo, Importo.

**I componenti stanno chiusi, e se ne apre una voce alla volta** (`apriVoce()`), come i
settori sul telefono: con cinque voci aperte la pagina era alta tre schermi. Chiusa, la
voce dice **quanti sono, quanto fanno a listino, le ore, e quanti restano da
completare** — nascondere un buco è il modo migliore per dimenticarlo. Aprire non
ridisegna: i componenti ci sono già, nascosti, e i campi delle altre voci restano dove
sono. Quale voce è aperta sta sul preventivo a schermo (`PREVENTIVO.aperta`) e non nel
documento: non è un dato, e non deve sembrare una modifica da salvare. Un capitolo
appena aggiunto e un impianto appena importato nascono aperti. La tabella resta **una**,
con un `<tbody>` per voce disegnato come scheda: i componenti devono cadere nelle
colonne della voce (sotto, *Cose da sapere*).

**In un settore ogni voce ha le sue ore**, scritte in ufficio (`ore` sul
componente), e **la manodopera in fondo è una somma** (`manodoperaSettore()`): le
**ore di cantiere** — quelle che non stanno in nessuna voce: scaricare, pulire —
più le ore delle voci. Sotto i due numeri c'è scritto cosa sono — «di cantiere» e «in
tutto»: affiancati e senza niente accanto erano due «10» da indovinare. Le ore di
cantiere partono da quelle stimate in giardino e si correggono (`oreCantiere`,
`oreCantiereMano`); la quantità della manodopera non
si scrive, si fa, o la riga direbbe un numero e le voci un altro. **Una voce senza
ore non è un errore**: certe lavorazioni sono questione di minuti, e non contano
fra i componenti senza prezzo. Una lavorazione del settore **senza voce** — il
livellamento — resta fra i componenti per le sue ore (`soloOre`), senza quantità
né prezzo. Le ore scritte qui restano quando il campo rimanda il rilievo. Un
preventivo di prima, con la manodopera in mezzo agli altri, all'apertura la porta
in fondo con le sue ore come ore di cantiere (`preparaRigaSettore()`).

**La misura del campo si corregge sulla voce** (`misuraUfficio`, «misura [ ]» accanto a «dal
campo»): una siepe presa a 26 m che rimisurata è 28. Si eliminava la voce e la si rifaceva,
perdendo prezzi, piante e ore già scritti. La lavorazione resta com'è arrivata — il rilievo
del telefono non si tocca, e «dal campo» dice quello che il campo ha detto — e i conti si
fanno su quella corretta (`lavorazioneDellaRiga()`): i materiali «come la misura», le piante
dal sesto, la scheda di cantiere. Quello ritoccato a mano resta, e la descrizione segue solo
se è ancora quella proposta. Mentre si scrive cambia il dato (`scriviMisuraRiga()`), uscendo
dalla casella la voce si rifà (`rifaiMisuraRiga()`). Resta quando arriva il rilievo corretto,
come i prezzi decisi qui; nelle righe a misura — il verde — è la quantità stessa, che prima
il rilievo corretto riscriveva. Campo arrivato senza alzare `VERSIONE_PREVENTIVO`.

Ogni componente dice **da dove esce la sua quantità** («24 m a sesto 0,4», «come la
misura: 18 m²», «ore stimate in giardino»): fra sei mesi «61» da solo non dice niente. Una
quantità ritoccata o un prezzo deciso in ufficio (`quantitaMano`, `prezzoMano`)
restano quando il campo rimanda il rilievo, come i prezzi delle righe.

**Le piante si scelgono nella riga.** Il componente «Piante» arriva vuoto, con
accanto «da scegliere in ufficio» e sopra, in «dal campo», piante e stile: qui si
scrive quale pianta e quante, e per una siepe il **sesto**, da cui il numero esce da
sé (metri / sesto + 1): «sesto [ ] m fra le piante», perché «sesto» da solo non
dice di cosa. **«+ Un'altra pianta»** ne aggiunge altre — un'aiuola è
lavanda, graminacee e un acero, ognuna col suo prezzo — e la somma fa il prezzo a
corpo. Il bottone sta **sotto l'ultima pianta**, non in fondo alla riga: lì era dopo
telo e manodopera, lontano da quello che si stava scrivendo. Pianta, sesto e piante aggiunte (`piantaMano`, `sestoMano`, `aggiunta`)
restano quando il campo rimanda il rilievo corretto: se la siepe si allunga, il
numero segue il sesto scelto qui.

**Niente ricette: i materiali partono quanto la misura.** 18 m² di aiuola, 18 m² di
telo; 24 m di siepe, 24 m di ala — e l'ufficio corregge. C'erano le ricette nel
listino, quanto telo per metro o m² di ogni insieme: un elenco in più da tenere, per
un numero che a ogni preventivo va guardato comunque. Un settore senza unità non ha
una misura da proporre, e il componente resta da scrivere. Quelle già scritte restano
in `listino.json`, non lette.

**La scheda di cantiere** (`costruisciSchedaCantiere()`) è l'altro foglio che esce
dal preventivo, e va a chi lavora: per ogni lavorazione misura, piante e stile, le piante scelte
col sesto, materiali, le ore di ogni voce, la manodopera, le note del campo. **Non dice
da dove esce una quantità**: «come la misura» e «da scegliere in ufficio» servono a
chi fa il preventivo, non a chi pianta. In fondo i **materiali da ordinare**, sommati fra
le lavorazioni (due aiuole col telo sono un ordine solo), e le note del sopralluogo.
**Niente prezzi**: gira in cantiere, e un prezzo lì sopra finisce dove non deve. Per
la stessa ragione non aspetta i prezzi confermati — si stampa anche da un preventivo
aperto, per ordinare. Con le alternative vale la soluzione scelta, se c'è. Prima di
stamparla **la si guarda a schermo** («Preventivo per il cantiere»,
`apriCantierePreventivo()`), con sopra le **note per il cantiere** (`noteCantiere`):
escono in fondo alla scheda, al cliente no, e si salvano da sole mentre si scrive
(`scriviPreventivo()`, senza rileggere la cartella né ridisegnare, o il campo
sparirebbe da sotto le dita). Per ora si stampa o si salva in PDF; portarla dentro
l'app del telefono vorrebbe un file riservato come `sopralluoghi.json`.

**Un preventivo uscito non si modifica** (`preventivoConsegnato()`: mandato,
consegnato a mano, accettato o rifiutato). Aperto, è **il foglio com'è arrivato al
cliente**, a schermo (`disegnaPreventivoConsegnato()`, le regole di `#foglio` valgono
anche per `.anteprima`), senza un campo: la carta in mano al cliente e il file
devono dire la stessa cosa, e il lavoro entra in lavagna su quello. In cima i
bottoni di quello che resta: **Confermato** (sulla soluzione, se sono più d'una) e
**Declinato** finché aspetta — Confermato anche da rifiutato o scaduto, se il cliente
richiama —, **Ristampa**, **Rimanda per mail**, **Preventivo per il cantiere**,
**Elimina**. L'unica cosa che si scrive sono le note del cantiere. Ristampare e
rimandare non chiedono di riguardare i prezzi: sono quelli già partiti. Un rilievo
corretto che arriva dopo non lo rifà: si rifà solo una bozza. Rimandarlo non toglie
il sì a un accettato; un rifiutato o uno scaduto torna ad aspettare da oggi.

**Per cambiarlo si fa una nuova versione** (`nuovaVersionePreventivo()`): il
cliente chiede meno piante o una soluzione in più, ed eliminare e rifare perdeva
quello che gli era stato mandato — e «cosa gli avevamo scritto la prima volta?»
arriva sempre. La versione uscita si mette da parte **nello stesso file**, in
`versioniPrecedenti`, com'era (senza la storia e senza il rilievo, che resta sul
preventivo), e il preventivo torna bozza con le stesse righe e `numeroVersione`
alzato. Stesso file e stesso id: il filo col rilievo e col lavoro in lavagna resta
quello, e un sì già dato non rimette il lavoro in lavagna — se cambia la durata, si
corregge lì, e la conferma lo dice. Le versioni di prima si rivedono in fondo, ognuna
col suo foglio (`bloccoVersioniPrecedenti()`), e `costruisciPreventivo()` se le porta
dietro con le note del cantiere quando il preventivo si rifà dal rilievo. Campi
arrivati senza alzare `VERSIONE_PREVENTIVO`: senza, è la versione 1.

**Il sì del cliente costa un clic** e porta il lavoro in «Da pianificare» sulla
lavagna, largo le mezze giornate che escono dalle ore del preventivo: lo stesso
numero, misurato una volta sola. Le mezze si rifanno dalle righe e non si leggono
dal rilievo (`mezzePreventivo()`), così le ore corrette in ufficio spostano la
larghezza — e si aggiornano mentre si scrive, come il totale. Contano le righe nel
totale (una tariffa a ore è un «se servirà») e, con le alternative, quelle della
soluzione scelta più le comuni: siepe nuda e siepe con telo non durano uguale.
In colonna e **senza un giorno** — quello lo decide chi
pianifica, e su quella lavagna niente si muove da solo. `visti` vale anche qui:
riaccettarlo non lo mette in lavagna due volte.

**Un rilievo è «da preventivare» finché non esiste un preventivo per quella
revisione**, non perché qualcuno l'abbia spostato: è la stessa regola dei
rapportini in arrivo, e il pallino conta quello. Se dal campo arriva il rilievo
corretto, il preventivo si rifà su quello **tenendo i prezzi già decisi**: le
quantità cambiano, il giudizio no.

I preventivi stanno in `preventivi/<anno>/`, scritti dall'ufficio come l'archivio.
Le **condizioni** in fondo al foglio — validità, caparra, esclusioni — vivono in
`impostazioni.json` accanto all'intestazione: sono di un'azienda vera.

**Un preventivo non è sempre un elenco che si somma.** Tre cose lo dicono, e sono
quelle che i preventivi veri hanno e una lista di righe non sa rappresentare:

- **Le soluzioni alternative.** «Siepe nuda o con telo e porfido»: due varianti
  con due totali, che **si escludono**. Nascono dal **⧉** in cima ai comandi di una voce
  (`alternativaDaVoce()`): la voce si copia subito sotto, in una soluzione nuova, e
  l'originale, se era comune, va nella prima — o il cliente le pagherebbe tutte e due.
  Prima si creavano in fondo alla pagina e poi ogni voce andava assegnata col suo menù:
  tre passaggi lontani dalla voce. Il riquadro «Soluzioni alternative» c'è solo quando ce
  ne sono, per dare i nomi e toglierle; il menù «Solo in…» sulla voce resta, per mettere
  nella stessa variante le altre voci. Un titolo o una tariffa il ⧉ non ce l'hanno. Una riga **senza soluzione è comune** ed
  entra nel totale di tutte — così la parte uguale si scrive una volta sola
  invece di ribatterla in ogni variante e sbagliarne una. Sul foglio ogni
  soluzione ha il suo totale col suo nome, e sopra c'è scritto a parole che sono
  alternative: due totali uno sotto l'altro, senza quella riga, si leggono come
  una somma da fare. Una soluzione **senza righe sue** è il lavoro comune e basta,
  e lo dice invece di stampare l'intestazione di una tabella sopra il vuoto.
  Togliendone una le sue righe **tornano comuni**, non spariscono: perdere lavoro
  per un clic è il modo peggiore di aiutare.
- **Le righe a tariffa**, fuori dal totale (sopra).
- **Le sezioni**: una riga che è solo un titolo, per i preventivi divisi per zona
  del giardino. Non ha niente da sommare, e **non conta come riga senza prezzo**.

**Con due alternative «ha accettato» non basta**: il sì si dà sulla riga della
soluzione, e il preventivo ricorda quale. Senza, il lavoro entrerebbe in lavagna
senza che si sappia cosa si è venduto.

**«Mandato» porta la sua data**, e l'elenco dice **da quanto aspetta** una
risposta: «15/09» da solo obbliga a farsi il conto. Mandato non vuol dire
accettato e nemmeno partito — l'app sa di averlo messo in posta, come il conto in
archivio.

**Dai metri al numero di piante** è la formula del foglio della segretaria:
metri / sesto + 1, arrotondato per difetto (`pianteDaSesto()`). Il **più uno** è la
pianta di testa — 24 m a sesto 0,40 ne vogliono 61, non 60, perché ce n'è una a ogni
estremo. Si scrive il sesto **nella riga della pianta**, che si porta dietro metri e
sesto: fra sei mesi «91 piante» da solo non dice da dove viene. C'era anche un riquadro
«Dai metri alle piante» in fondo alla pagina, tolto perché doppione; il conto fuori da una
voce è tornato fra gli **strumenti** accanto alle frasi, insieme a quello su un'area.

**Accanto a ogni bozza, cosa le manca** (`cosaManca`, `scriviCosaManca()`): nell'elenco
dei preventivi aperti, a destra di ogni bozza, una casella dove si scrive cosa la tiene
ferma — il prezzo delle piante dal vivaio, la misura da riprendere. La pagina è larga e
quello spazio stava vuoto, e aprendo Preventivi si vede a colpo d'occhio cosa manca per
mandarli, senza aprirli uno a uno. Si scrive lì senza aprire il preventivo (il clic nella
casella non apre la scheda) e finisce nel file del preventivo un momento dopo, senza
ridisegnare l'elenco; aperto il preventivo, la stessa nota sta in cima, da svuotare quando
è fatto. **Sul foglio non va**, e un rilievo corretto non la toglie. Solo le bozze: un
rilievo appena arrivato non ha ancora un file dove scriverla, e uno mandato non aspetta più
niente da noi. Campo arrivato senza alzare `VERSIONE_PREVENTIVO`.

**Quattro mucchi: aperti, inviati, confermati, rifiutati.** Il mucchio è lo stato
scritto nel file (`gruppoPreventivo()`), non una cartella: spostare file su Drive
che sincronizza è il modo migliore per ritrovarsene due copie. Fra gli **aperti**
ci sono anche i rilievi appena arrivati — il rilievo compilato «torna in aperti»,
come si era detto — e il pallino conta quelli.

**Scaduto non è rifiutato.** Un preventivo mandato e senza risposta dopo i giorni
di validità (Impostazioni, da tenere uguali a quelli scritti nelle condizioni) sta
fra i rifiutati come «scaduto senza risposta», e si accetta ancora se il cliente
richiama. È **calcolato**, non scritto: cambiare i giorni vale anche per quelli già
mandati. Il «no» del cliente invece si scrive, con la sua data.

**«Manda per mail» come il conto**: prima il PDF del preventivo, poi la posta con
due righe di saluto (sotto, *L'invio non manda niente*); si segna mandato **prima** di aprirla, e
se il segno non riesce la posta non si apre. Stampare non lo segna — l'app non sa
se quel foglio è andato al cliente — e c'è «Consegnato a mano».

**Un preventivo nuovo ha già il trasferimento**, come il conto del telefono: c'è a
ogni lavoro, e doverlo aggiungere era il modo per dimenticarlo. Entra una volta,
quando il preventivo nasce (`rigaTrasferimento()`), come riga dell'ufficio: chi lo
toglie non se lo ritrova riaprendo; senza prezzo in listino è un buco, non una proposta. Nasce
con quantità 1 anche quando il listino ne ha il prezzo: per un po' lì restava senza
quantità, fuori dal totale, sotto la scritta «1 riga senza prezzo».

**Il preventivo si modifica tutto, e un rilievo corretto non lo disfa.** Ogni voce ha a
destra una **maniglia a puntini** sopra la ✕: si trascina su e giù (`iniziaTrascinaVoce()`,
`spostaVoceA()`), e una riga ocra dice dove cadrà, come in lavagna. Erano due frecce ▲ ▼
attorno alla ✕ — tre segni uguali per voce, e cinque clic per spostarne una di cinque posti.
Si prende **la maniglia e non la voce**: dentro ci sono descrizione e prezzi, e prendere il
testo col mouse deve restare prendere il testo. Dalla tastiera la maniglia si sposta con le
frecce (`tastoManiglia()`). L'ordine è quello del foglio che va al cliente, e una voce a
corpo si porta dietro i suoi componenti. **«+ Voce libera»**
(`libera`) è quello che non sta né fra le operazioni né in listino, con l'unità scritta a
mano; **«+ Capitolo a corpo»** è una voce a corpo vuota, da riempire, col prezzo che segue
la somma finché nessuno lo decide. La ✕ di riga e di componente **chiede conferma**: sta fra
le frecce, e un clic che manca il ▲ non deve portarsi via una voce. Una riga appena aggiunta e
ancora vuota si toglie senza domande. Dentro ogni voce a corpo un componente **si toglie** con
la sua ✕ (`togliComponente()`) — tranne la manodopera del settore, che è la somma delle ore —
e **se ne aggiunge** un altro da «+ Aggiungi a questa voce…» (`aggiungiComponente()`): un
materiale di listino, un'operazione (senza voce, in un settore sono ore; fuori, manodopera
col suo nome) o una cosa scritta a mano. Il campo non vede tutto, e il preventivo lo fa
l'ufficio. **Rifacendolo dal rilievo corretto** (`righePreventivo()`) l'ordine resta quello
deciso qui: le righe del campo si rifanno al loro posto, quelle dell'ufficio restano dove sono
— prima finivano tutte in fondo, e un titolo di sezione si staccava dalle righe che
introduceva — e una lavorazione nuova entra dopo l'ultima del campo. Una riga del campo tolta
si ricorda in `tolte` sul preventivo e non torna; si riprende dal menù «+ Aggiungi», fra
«Dal rilievo, tolte». **Per aggiungere c'è un menù solo** (`aggiungiDalListinoPreventivo()`):
erano un menù e quattro bottoni in fila — voce libera, capitolo, titolo, impianto — per dire
la stessa cosa. In cima quello che si scrive a mano, poi quello che si sceglie da un elenco;
l'impianto apre da lì la scelta del file del progetto. Nel menù ci sono anche i **settori**
(`aggiungiSettorePreventivo()`): erano solo nel «Nuovo rilievo», e un'aiuola decisa in ufficio
andava ricomposta operazione per operazione in un capitolo. Scelto il settore se ne **spuntano
le lavorazioni** e si scrive la misura (`scegliLavorazioniSettore()`) — un prato con tutte le sue
lavorazioni dentro voleva dire toglierne sei — e nasce la voce a corpo di un rilievo, con
`lavorazione.ufficio` e **senza `chiave`**: con una chiave, rifacendo il preventivo da un rilievo
corretto sparirebbe come una lavorazione tolta dal campo. Dice «settore:» e non «dal campo:». Un
settore `Libero` diventa un capitolo col suo nome. Un componente tolto si ricorda in `tolti` sulla riga, uno aggiunto porta
`aggiunta` e resta. Tutti campi arrivati senza alzare `VERSIONE_PREVENTIVO`. I componenti dei
capitoli scritti in ufficio vanno fra i **materiali da ordinare**, come quelli dei settori.

**A destra, le frasi per le descrizioni** (`pannelloFrasi()`). Le descrizioni per il cliente
sono frasi lunghe che tornano uguali da un preventivo all'altro — «Formazione di tappeto
erboso con lavorazione del terreno e apporto di terriccio» — e riscriverle ogni volta voleva
dire scriverle ogni volta un po' diverse. Stanno in `frasi-preventivo.json`, nella cartella,
solo dell'ufficio come il listino (illeggibile non si riscrive, ed entra nella copia del
giorno), raccolte per **categoria facoltativa**: chi le vuole per settore le ha, chi le vuole a
blocchi liberi le lascia «Senza categoria». Si clicca nella descrizione di una voce — è la
**voce scelta**, si vede e il pannello la nomina (`FRASE_DOVE`) — e poi sulla frase, che va
**al punto del cursore** o al posto del testo selezionato, con gli spazi giusti (`usaFrase()`;
il clic sulla frase non toglie il fuoco alla descrizione). La categoria del settore della voce
scelta viene prima, aperta. Si aggiungono, si correggono e si tolgono dal pannello, e si
salvano subito; **«Salva la descrizione come frase»** fa di una descrizione scritta bene una
frase, ed è il modo più svelto di riempire il pannello. La descrizione di ogni riga è un campo
che **si allarga col testo**, e sul foglio va a capo dove l'ha messa chi l'ha scritta.

**Le frasi stanno accanto al preventivo a qualsiasi larghezza, o chiuse** (`mostraFrasi()`,
`frasiAVista()`). Sotto i 1400 px il pannello andava sotto il preventivo: in fondo alla
pagina, dopo i bottoni, a duemila pixel dalle descrizioni — cioè su quasi tutti i portatili
non c'era. Si chiude con la ✕ e si riapre da «Frasi e strumenti ›», in alto a destra;
la scelta è di **questo PC** (`localStorage`, come le novità lette), e senza una scelta decide
la larghezza: aperte da 1340 px in su. Aprire e chiudere non ridisegna. Perché ci stiano
accanto la tabella deve potersi stringere: il riepilogo dei componenti va a capo, e il menù
«Nel totale» sta sotto la descrizione, a destra di «dal campo», non nella riga del prezzo.

**Sotto le frasi, gli strumenti** (`pannelloStrumenti()`), nella stessa colonna che si
chiude con la ✕: una **calcolatrice** che legge il conto come si dice — virgola, «x» e «:»,
parentesi, percento — con un suo piccolo parser (`valutaConto()`), non con `eval`: una
casella deve poter fare solo conti; e le **piante dal sesto**, **in fila** (`pianteDaSesto()`,
metri / sesto + 1) e **su un'area** (`pianteInArea()`: in quadro area / sesto², a quinconce
area / (sesto² · √3/2), per eccesso). I conti a margine si facevano col telefono o sul foglio
della segretaria, lontano da dove poi si scrive il numero. Non sono dati del preventivo:
stanno in `STRUMENTI`, in memoria, e restano ai ridisegni — il preventivo si ridisegna a ogni
clic — ma non nel file. Scrivendo si aggiornano solo i risultati (`scriviStrumento()`), o il
campo sparirebbe da sotto le dita. La colonna è `aside.colonna-laterale`, che scorre e resta
a vista; frasi e strumenti sono due riquadri dentro, e ridisegnare le frasi non tocca gli
strumenti.

**Il preventivo si salva da solo**, come il conto. C'era «Salva» in fondo alla pagina, e
passando a un'altra schermata senza premerlo le modifiche sparivano senza che niente lo
dicesse: prezzi decisi in mezz'ora, e riaprendo c'erano quelli di prima. Ogni modifica si
scrive nel file un momento dopo (`guardaPreventivo()`, `salvaPreventivoDaSolo()`), e
uscendo dalla schermata quello che aspettava si scrive subito (`vaiA()`). Le funzioni che
toccano un preventivo sono decine, e la prossima si dimenticherebbe di annunciarlo: non
si chiama da ognuna, **si confronta** il documento con com'era all'ultimo salvataggio
(`improntaPreventivo()`) a ogni tasto, clic e ridisegno. Si scrive il file e basta
(`scriviPreventivo()`, una scrittura alla volta), senza rileggere la cartella né
ridisegnare, o il campo sparirebbe da sotto le dita; l'elenco in memoria segue il file.
**Aprire non è modificare**: un preventivo appena nato da un rilievo, o rifatto da un
rilievo corretto (`daRifare`), non si scrive finché non lo si tocca — il rilievo resta «da
preventivare», perché nessuno ci ha messo mano — e per quello che va bene com'è c'è
«Salva ora». Un salvataggio fallito si legge nella barra, in rosso, con «Riprova», e
riaprendo lo stesso preventivo si ritrova quello scritto, non quello del file. Chiudendo
la finestra con qualcosa da scrivere il browser chiede (vale anche per il conto).

**La barra del preventivo resta in fondo alla finestra** (`barraPreventivo()`): totale,
mezze giornate, prezzi da confermare, righe fuori dal totale, stato del salvataggio, e
sotto i bottoni **in gruppi** — il documento (stampa, mail, scheda di cantiere), la
risposta del cliente (consegnato a mano, sì, no), «Elimina» a parte. Erano otto in fila in
fondo a una pagina alta tre schermi, tutti con lo stesso peso. «Torna all'elenco» è una
strada e non un'azione, e sta in cima («‹ Tutti i preventivi»). La barra non ha campi,
quindi si ridisegna intera a ogni numero che cambia. Sta **fuori** da `.preventivo-righe`,
che ha un overflow: un elemento `sticky` dentro un contenitore che scorre non segue più
la finestra.

**Un preventivo si elimina**, col bottone rosso 🗑 (`eliminaPreventivo()`), per la
prova o il doppione. La conferma dice cosa succede dopo, perché non è sempre lo
stesso: il rilievo del telefono resta in `rilievi/` — non è dell'ufficio — e il
preventivo torna fra gli aperti da rifare; uno scritto in ufficio se ne va con lui, o
tornerebbe a chiederlo; senza rilievo, il file era l'ultima copia. Un lavoro già messo
in lavagna da un sì resta dov'è.

**I dati del cliente si correggono sul preventivo** («✎ Modifica i dati» accanto ai
contatti, `modificaClientePreventivo()`), non sul rilievo: quello del telefono non si
tocca. Quello che l'ufficio scrive sta in `clienteUfficio` e **vince sul rilievo** anche
quando ne arriva uno corretto, come i prezzi decisi qui; il resto segue il campo. Chi è in
anagrafica si corregge anche lì, con una spunta già messa che si può togliere: il numero
giusto serve anche ai conti e all'agenda. Il nome **suggerisce i clienti dell'anagrafica**,
come nel modulo della lavagna: scelto uno, via, paese, telefono e mail arrivano dalla sua
scheda e il preventivo ci si lega (`id`) — il preventivo fatto per «Rossi M.» che in
anagrafica è «Mario Rossi». Un preventivo uscito no — nome e via stanno sul
foglio che il cliente ha in mano. Campo arrivato senza alzare `VERSIONE_PREVENTIVO`.

**Dal preventivo all'anagrafica**: chi non c'è si aggiunge con un clic, a chi c'è
si riempie **solo quello che manca**. Il numero corretto in ufficio non lo riscrive
un rilievo, come non lo riscrive un'importazione. Il riquadro sta in cima, coi
contatti: con un preventivo in mano, la prima cosa che si fa è richiamare.

Quello che manca è in `ufficio/PREVENTIVI.md`.

## L'impianto di irrigazione: il tool conta, l'ufficio prezza

L'impianto si progetta col CAD e col **tool dei settori** (`irrigazione/index.html`):
irrigatori per settore, portate, la distinta degli ugelli. Era un file a parte, fatto
fuori da qui, e il preventivo lo ribatteva a mano — gli ugelli, poi corpi, valvole,
raccordi, tubi — sul foglio della segretaria. È entrato nel repository perché i due
programmi si scambiano un file, e due programmi che lo fanno da posti diversi prima o
poi smettono di capirsi senza che nessuno lo noti. Resta **un file solo, senza
dipendenze**, che si apre anche con un doppio clic: non carica `rapportino.js`, e il
service worker del telefono lo lascia stare come lascia stare `/ufficio/`.
Dall'ufficio si apre con **💧 Irrigazione** nella barra, sotto Conferimenti, **in una scheda
nuova**: andandoci nella stessa l'ufficio si ricaricherebbe, e la cartella collegata va
riaperta a ogni ricarica.

**La mappa: il disegno del CAD, e sopra irrigatori e tubi.** Gli irrigatori si posavano
in CAD, si contavano a mano e si ricopiavano. Adesso si carica il disegno (`caricaMappa()`):
**DXF**, perché è testo e si legge senza una libreria (`leggiDXF()`: linee, polilinee,
archi, spline, blocchi; i testi no, per progettare non servono), o un'immagine. Il DWG si rifiuta dicendolo. Il giardino si
disegna ancora in CAD: qui non si disegnano muri.

- **La scala esce da una linea di cui si sa la misura** (`mpu`, metri per unità): se sul
  livello `SCALA` c'è una linea sola, è il metro e si prende da sé; se no si cliccano i due
  capi, che si agganciano al disegno. Le unità dichiarate nel DXF non si leggono: spesso
  mentono. Senza scala non si posa niente. Il messaggio dice quanto misura il disegno, che
  è il controllo a occhio.
- **Le posizioni sono in unità del disegno, i raggi in metri**: corretta la scala non si
  sposta niente. Caricando il disegno corretto gli irrigatori restano dov'erano, perché si
  tiene l'origine del CAD (`x0`, `y1`).
- **Gli irrigatori diventano righe della tabella** (`mappa: true`, `righeDallaMappa()`),
  rifatte a ogni modifica e non modificabili lì: portate, distinta, regole e preventivo
  leggono le righe come prima. Un secondo conto direbbe prima o poi un altro numero. Le
  righe scritte a mano restano e si sommano, e la mappa lo dice.
- **L'angolo si regola fra il più piccolo e il più grande che il catalogo ha per quel
  modello** (`regolaArco()`), e l'ugello segue: fino a 30° oltre l'arco scritto è ancora lui
  (il Bordeaux da 180° arriva a 210°), poi è quello dopo. La portata è in proporzione fra le
  due voci vicine (`portataAGradi()`). Nei rotori la colonna Arco è la pressione: l'angolo è
  libero, da 40° in su. Una striscia («1,5 x 4,6») è un rettangolo.
- **I colori** sono dell'ugello, del settore, o «quanta acqua cade»: lì la trasparenza viene
  dai mm/h, esponenziale, così due veli sovrapposti si vedono come la loro somma.
- **I tubi** (`tubi`): principale, linea di settore, ala gocciolante. Un punto attaccato a un
  irrigatore lo segue (`irr`), e **collegare è assegnare**: l'irrigatore prende il settore
  della linea. I metri, in pianta, più la scorta se la si scrive, vanno nei materiali
  (`materialiDaiTubi()`) sull'articolo scelto o su quello che il nome dice (`CERCA_TUBO`).
  L'ala tirata occupa il suo settore.
- **Il pozzetto** (`pozzetti`, più d'uno se serve) è un punto fissato: i tubi ci si attaccano
  (`poz`) e lo seguono, anche se lo si mette dopo di loro (`posaPozzetto()`). Dice **dove**,
  non quanti: quanti ne vanno nei materiali lo dice ancora la regola del catalogo, o
  ne uscirebbero due conti.
- **Ridotta la mappa è bassa, a schermo intero prende tutto** (`mappaIntera()`), e la vista
  segue lo spazio e torna com'era. Esc finisce un tubo: a schermo intero lo si blocca
  (`keyboard.lock`), dove il browser lo permette, o uscirebbe a metà di una linea.
- Tutto sta nel file di progetto, in `mappa`, disegno compreso; senza, il progetto non ha
  mappa, e `VERSIONE_PROGETTO` non è cambiata: l'ufficio non la legge. Chiudendo la pagina
  con la mappa da salvare il browser chiede.
- `#mappaMsg` è alto una riga anche vuoto: sparendo, faceva saltare la mappa sotto il mouse
  al primo clic, e l'irrigatore usciva girato storto. Se n'è accorto il giro di prova, che
  usa il mouse vero.

**Le regole dei materiali stanno nel tool**, non in ufficio: sensore pioggia, quale
centralina, quanti metri di tubo si capiscono col progetto sotto mano, ed è lì che si
decide. Nel *Catalogo materiali e regole* ogni articolo ha il codice del fornitore e,
se si conta da solo, una regola — `irrigatore`, `irrigatore <serie>`, `settore`,
`impianto`, con *ogni* e *quanti* («settore;3;1», un pozzetto ogni tre settori,
arrotondato per eccesso) (`materialiProposti()`). Gli ugelli escono dalla distinta, col
codice come ottava colonna del catalogo ugelli, facoltativa: i cataloghi di prima ne
hanno sette. Lo stesso articolo da due regole — il corpo statico per tre serie — è una
riga sola (`chiaveMateriale()`: il codice, o il nome). **Gli ugelli vanno per nome**, nel tool e
in ufficio (`chiaveIrrigazione()`): una serie ha spesso un codice solo, e per codice due ugelli
diversi facevano una riga sola col nome del primo, senza sapere quanti ordinarne di ognuno. I
progetti e i preventivi di prima, per codice, tengono tolti e prezzi (`chiaviDegliUgelli()`,
`rigaIrrigazione()`); la quantità corretta solo se l'ugello con quel codice è uno. Quello che non ha regola si
aggiunge a mano. **I T della linea** si contano con `irrigatore-1`: in ogni settore gli
irrigatori meno uno, perché l'ultimo chiude la linea; `irrigatore-1 <serie>` conta solo
quella serie (il T20 su una linea, il T25 sull'altra). **L'ala gocciolante** è una riga del
catalogo ugelli con **portata 0** (`senzaPortata()`): occupa il suo settore — che vuole la
sua elettrovalvola, `settore` la conta — ma non è un irrigatore né un ugello, e non entra
nella portata: niente distinta, niente corpi, prese o T. Portata zero si accetta solo
scritta come numero, o l'intestazione passerebbe per una voce. Le voci di base che mancano si
aggiungono (`completaCatalogo()`) all'avvio, aprendo un progetto e leggendo il catalogo comune:
l'ala non sparisce. Una quantità
corretta, una proposta tolta, una riga aggiunta stanno in
`statoMateriali` e restano quando cambiano i settori. Nelle caselle niente separatore
delle migliaia (`scrivi()`): «1.200» metri di tubo si rileggevano come 1,2.

**Il catalogo sta nella cartella GiardinoApp** (`catalogo-irrigazione.json`: `tipo`,
`versione`, `aggiornato`, i due cataloghi come testo, `ugelli` e `materiali`, e
`daCompletare`, sotto). Stava solo
nel browser, e con due PC in ufficio erano due cataloghi: un pezzo aggiunto su uno sull'altro
non c'era. Il tool sta sullo stesso sito dell'ufficio e **ritrova la cartella che l'ufficio ha
già collegato** in quel browser (lo stesso magazzino delle maniglie, `giardinoapp-ufficio`);
se non c'è la si sceglie dal tool, e si ricorda come `cartella-irrigazione`, per non cambiare
quella dell'ufficio. In alto un pallino dice dove sta il catalogo (`statoCatalogo()`): comune,
solo nel browser, o un errore. Il **primo PC** che si collega ci mette il suo
(`usaCartellaCatalogo()`); ogni modifica si scrive un momento dopo
(`pianificaScritturaCatalogo()`, una scrittura alla volta), e **tornando sulla finestra** si
rilegge (`rileggiCatalogoComune()`) — non sopra un catalogo che si sta scrivendo e non è ancora
applicato. Un browser che aveva un catalogo **diverso** da quello comune usa il comune, e il suo
si può scaricare: poteva essere l'unica copia di un pezzo aggiunto lì. Un file che c'è e non si
legge **non si sovrascrive**, come in ufficio. Il browser ne tiene una copia per quando la
cartella non c'è, e aperto con un doppio clic il tool resta com'era. Il file entra nella copia
del giorno dell'ufficio.

**Prima di scrivere, il tool guarda se il file è ancora quello letto** (`aggiornato` contro
`CATALOGO_AGGIORNATO`): ci scrivono anche l'ufficio e l'altro PC. Se è cambiato non lo copre
(`catalogoCambiatoSotto()`): prende quello del file e il suo si scarica, con «Scarica le tue
modifiche». Fondere due testi di catalogo riga per riga vorrebbe dire indovinare chi ha ragione.

**I materiali hanno una categoria**, la settima colonna (`Codice;Descrizione;Unità;Per;Ogni;
Quanti;Categoria`): Irrigatori, Tubi, Raccorderia, Pozzetto — centraline, collettori, sensori —,
Misti. Facoltativa: i cataloghi di prima ne hanno sei e si leggono uguali. È come il listino
dell'ufficio raccoglie i pezzi, e come il telefono li fa scegliere. L'elenco sta in
`CATEGORIE_IRRIGAZIONE`, in `rapportino.js`, e **una seconda volta nel tool**, che quel file non
lo carica: una categoria nuova va in tutti e due, e il giro di prova li confronta.

**Aprire un progetto non cambia il catalogo**: entrano solo le voci che mancano, e di quelle che
ci sono si riempie il codice se nel catalogo è vuoto. Prima il progetto rimetteva il catalogo
di allora, e col catalogo comune avrebbe cancellato — anche sull'altro PC — quello aggiunto da
quel giorno.

**Nel tool niente prezzi.** Sarebbe un secondo listino, e due listini divergono.

**«Salva progetto» è anche il documento per l'ufficio**: lo stesso file di sempre, con
in più `tipo: 'progetto-irrigazione'`, `versione`, un `id` che resta fra un salvataggio
e l'altro, i `settori` coi loro irrigatori e i `materiali` (codice, descrizione, unità,
quantità, da dove) — `progettoPerIlPreventivo()`. Un file solo da tenere, invece di un
progetto e un'esportazione che possono non andare d'accordo. Il progetto di prima si
apre ancora nel tool; in ufficio si rifiuta dicendo di risalvarlo
(`leggiProgettoIrrigazione()`), come un documento di un'altra versione.

**In ufficio il progetto è una voce a corpo** («💧 Impianto di irrigazione dal
progetto», `importaProgettoIrrigazione()`, `rigaIrrigazione()`): i materiali sono i
componenti, e in fondo la **manodopera a ore, che si scrive in ufficio** — il progetto
non le sa, e sono anche le mezze giornate in lavagna. Il prezzo di un materiale è il
**prezzo d'acquisto** del listino dell'irrigazione **più il ricarico della riga**
(`preparaRigaIrrigazione()`): il listino del fornitore dice quanto costa, il margine lo
decide chi firma, e il ricarico di partenza in Listino è solo la proposta. Il prezzo a
corpo è la somma, proposta e da confermare come gli altri. Un materiale che il listino
non ha è un buco, e il Listino lo elenca fra «Nei preventivi e non in listino». Si cerca
**per codice**; per nome solo se il progetto il codice non ce l'ha — due articoli con lo
stesso nome e codici diversi sono due prezzi.

**Il ricarico si vede mentre si scrive**: i prezzi dei materiali cambiano nelle loro
caselle (`modificaRicaricoRiga()`), e **senza prezzi d'acquisto lo dice** accanto al campo
(`avvisoRicarico()`) — il listino del fornitore non importato, o prezzi tutti scritti a
mano. Prima cambiava solo la somma, a voce chiusa, e con un listino vuoto niente: sembrava
un campo che non faceva niente.

**Reimportato, il progetto corretto aggiorna la stessa riga** (stesso `id`): le
quantità seguono il progetto, e restano quello che l'ufficio ha deciso — prezzi scritti
a mano, quantità ritoccate, componenti tolti (`tolti`) o aggiunti, ore, descrizione,
ricarico. È la regola del rilievo corretto. Finché il preventivo è una bozza i prezzi
d'acquisto si rileggono dal listino a ogni apertura: un listino del fornitore
aggiornato ieri vale anche per il preventivo della settimana scorsa. Il progetto di un
altro cliente si chiede prima di usarlo: il nome nel tool è scritto a mano.

**Il listino dell'irrigazione è un file suo**, `listino-irrigazione.json` — codice,
descrizione, unità, prezzo d'acquisto, ricarico di partenza —, e non sta in
`listino.json`: sono centinaia di articoli, e il listino viaggia fino al telefono per
chi paga sul posto. Solo dell'ufficio come il listino: illeggibile non si riscrive, ed
entra nella copia del giorno. Si riempie dal **CSV del fornitore**
(Codice;Descrizione;Unità;Prezzo, «1.234,50» compreso, `leggiCsvIrrigazione()`): un
listino nuovo aggiorna i prezzi di quelli che ci sono e aggiunge gli altri.

**Catalogo e listino sono una tabella sola**, in Listino › Irrigazione: codice, descrizione,
unità, **categoria**, prezzo d'acquisto e **prezzo per il cliente** — l'acquisto più il
ricarico, **uno per tutti i pezzi**, che la colonna segue mentre si scrive. In cima i filtri
per categoria, insieme alla ricerca, senza ridisegnare. Sono due file con due autori — il
catalogo del tool, i prezzi dell'ufficio —, ma «per inserire un giunto non serve aprire due
pagine»: un pezzo nuovo si scrive qui, e con una categoria va **anche nel catalogo del
tool**. I pezzi del catalogo entrano nella tabella da soli (`unisciCatalogoIrrigazione()`):
nome, unità e regola da lì; quelli senza prezzo arrivano vuoti, da completare, e **nel listino
non si scrivono** finché non ne hanno uno — tornano dal catalogo. Gli **ugelli ci
sono tutti**, anche senza codice (`ugelliCatalogoIrrigazione()`), come Irrigatori, **per serie e
basta**: modello, colore, arco e gittata servono a chi progetta, e in ufficio e sul telefono
facevano confusione. **Il codice è della serie**: si scrive in Listino una volta e al Salva va su
tutte le sue righe del catalogo (`codiceNelCatalogoUgelli()`), e nel tool una riga col codice vale per le altre
(`codiceUgello()`). Se una serie ha codici diversi resta divisa, una riga
per codice col modello accanto, e chi non ha codice ha la sua: sono prezzi diversi, e non si
indovina. Il resto si cambia nel tool:
sono righe della distinta. Il progetto chiama l'ugello con modello e colore, che per ordinarlo servono, e il
prezzo si trova dai `nomi` della serie (`articoloIrrigazione()`). Si elencavano solo quelli col codice, e il
listino sembrava avere solo i pezzi dell'ultimo preventivo. **Più serie con lo stesso codice sono più righe**
(`gemello`): tenerne una per codice faceva sparire le altre, dal listino e dal telefono. Una serie
che si chiama come un materiale — il corpo e i suoi ugelli — porta «Ugello» davanti: sono due
articoli. Un codice è un prezzo: scritto su uno vale per
tutti (`stessoCodiceIrrigazione()`), e nel file del listino va una volta. Sopra la tabella c'è
scritto quante serie sono arrivate dal catalogo della cartella e di quando. Prezzato senza codice, il prezzo lo segue quando nel
tool il codice arriva. L'**ala gocciolante** (portata zero) non è un ugello: Tubi, a metri. Il
tool sta in un'altra scheda, e tornando sull'ufficio si rilegge il solo catalogo
(`rinfrescaCatalogoIrrigazione()`), non mentre si sta scrivendo nella tabella.

**Il catalogo non si riscrive intero dall'ufficio** (`scriviNelCatalogoIrrigazione()`): al Salva
si rilegge e si cambiano solo le righe toccate qui (`toccato`), per chiave (il codice, o il nome),
e la chiave che una riga aveva quando è stata letta sta in `ORIGINE_IRR`, così un codice
corretto qui corregge la riga giusta. Quello che il tool ci ha scritto nel frattempo — un
ugello, una regola — resta, e le regole dall'ufficio non si toccano, né degli ugelli altro che il codice: un pezzo che il
tool **conta da solo**, tolto qui, resta nel catalogo e perde solo il prezzo. Tolta la
categoria, il pezzo esce dal catalogo e resta un articolo del listino; uno che stava nel
catalogo già senza — i cataloghi di prima — resta. Un catalogo che non si legge non si
riscrive, e uno che non c'è ancora si dice: lo mette il tool, la prima volta che si apre.
Finché il catalogo non è scritto, le righe toccate restano da salvare, e una rilettura della
cartella non le copre.

**Un irrigatore nuovo dall'ufficio** si spunta «da completare nel tool»: non va fra i materiali
ma in `daCompletare`, e il tool **all'apertura lo chiede** (`mostraDaCompletare()`, un
`<dialog>`) — serie, modello, arco, pressione, raggio, portata — e ne fa un ugello; oppure «Non
è un ugello» lo mette fra i materiali sotto Irrigatori (un corpo, un rotore, contati dalle
regole); «Più tardi» lo lascia nel file, e in alto resta il bottone per riprenderlo.

**Dal telefono si scelgono i pezzi** (`sceltaPezzi()`, `scegliPezzo()`): nel settore Irrigazione
della visita, la categoria, il pezzo, quanti; li trova anche la ricerca in cima. Prima c'erano
solo righe a mano, e «giunto 25» in ufficio era da cercare sul listino indovinando quale. La riga
a mano resta, per quello che nel catalogo non c'è. Un pezzo è un'operazione senza tipo come
quelle, con `Pezzo` e `Codice`; nel rapportino viaggia con `pezzo: true` e `codice`, sulla riga e
sull'operazione, senza alzare `VERSIONE_RAPPORTINO`. **Senza quantità ferma il salvataggio**: non
arriverebbe nel conto, e non se ne accorgerebbe nessuno. Nello storico i pezzi sono un'etichetta
sola, come le piante. **Il codice sul telefono non si legge**: in giardino non dice niente, viaggia e
basta. **Gli ugelli lì sono una riga per serie, sempre** (`serieRaccolte()`): anche quando in Listino
la serie è divisa fra più codici, o tornavano modelli e gradi. Raccolta, la riga non ha codice, e il
prezzo solo se è uguale per tutti: se no arriva nel conto senza, e lo decide l'ufficio. In **Irrigatori** gli ugelli hanno una **sottocategoria** (`sotto: 'Ugelli'` nel file dei
pezzi, senza alzare `VERSIONE_PEZZI`), che c'è solo lì: aperta li mostra tutti, senza «Ugello»
davanti, e vanno per serie come in Listino.

**L'elenco lo scrive l'ufficio**, in `pezzi-irrigazione.json` (`aggiornaPezziTelefono()`), a ogni
rilettura della cartella e al Salva del listino, solo se è cambiato: i pezzi del catalogo col
**prezzo per il cliente**, già ricaricato. Il telefono non legge catalogo e listino da sé: dal
prezzo d'acquisto e dal ricarico si leggerebbe il margine, e quelli non escono dalla cartella. Sta
fra i `RISERVATI` dello script (versione 11), e il telefono ne tiene una copia in `DB.pezzi`
(assente = non ancora scaricati, nessuna versione alzata). Se non ci sono, il settore **dice
perché**: la chiave, lo script da ridistribuire. Da un catalogo o un listino non letti non si
scrive: i pezzi in giardino sparirebbero.

**Nel conto il prezzo arriva già ricaricato**, sempre da `prezzoDellaRiga()`, che lo cerca per
codice (`pezzoDellaRiga()`; per nome solo chi il codice non ce l'ha) — così il totale di chi paga
sul posto e il conto dell'ufficio sono lo stesso. **Senza un ricarico scritto il prezzo non c'è**
(`prezzoRicaricatoIrrigazione()`): sarebbe quello d'acquisto, e un conto uscirebbe a prezzo di
costo senza che nessuno l'abbia deciso; chi lo vuole scrive 0. Il codice si legge in ufficio
accanto alla voce, al cliente non va.

**La scheda di cantiere dice cosa va su quale settore** — «Settore 1 · 17,74 l/min:
4 × Hunter Rotator MP2000 Nero 90°» —, sotto i materiali, senza prezzi. Al cliente va
la voce a corpo con la sua descrizione, senza codici né prezzi d'acquisto.

## L'app dell'ufficio

Sta in `ufficio/index.html`, gira su Chrome o Edge su PC, e **non ha un database
suo**: il suo archivio sono file nella stessa cartella di Drive da cui legge i
rapportini. È il motivo per cui la cartella esiste — sta sul PC dell'ufficio, che
ha già il suo backup automatico, e IndexedDB non ci finirebbe dentro. Chi sposta
l'archivio nel browser perde la sola rete di sicurezza che c'è.

```
  GiardinoApp/rapportini/            ← scrive il telefono, l'ufficio legge
  GiardinoApp/archivio/<anno>/…      ← scrive l'ufficio
  GiardinoApp/listino.json           ← i prezzi, solo dell'ufficio
```

**Le pagine non hanno un titolo che ripeta la barra.** Il nome dell'app in cima
alla barra laterale e «Clienti», «Archivio», «Lavagna» in testa alle pagine dicevano
la stessa cosa della voce evidenziata, e rubavano spazio alla schermata. Un titolo
resta solo dove dice qualcosa che la barra non sa: il nome del cliente di un lavoro
aperto, o la schermata per collegare la cartella.

**Tutto il contatto con l'API delle cartelle sta in un punto solo.** `usaCartella()`
prende una maniglia e il resto dell'app non sa da dove arrivi: è il motivo per cui
si può provare senza aprire una finestra di sistema, che un test non saprebbe
toccare. Chi sparge `showDirectoryPicker` nel codice rende quella parte non
verificabile.

**Un rapportino è «in arrivo» perché l'archivio non ne ha una copia a quella
revisione**, non perché qualcuno l'abbia spostato: l'ufficio non scrive in
`rapportini/` nemmeno per segnare che ha finito. Un file, un solo autore.

**La stessa visita corretta riscrive il suo file d'archivio.** Il nome nasce da
data e cliente, e un cliente rinominato sul telefono metterebbe lo stesso lavoro
in archivio due volte — pronto per essere fatturato due volte. Per questo
`archivia()` riusa il nome del file già in archivio, se c'è.

**Il conto si salva da solo.** Ogni modifica nella schermata del lavoro si scrive
in archivio un momento dopo (`pianificaSalvataggio()`), e uscendo dalla schermata
quello che resta si salva subito. Col solo bottone capitava di correggere i prezzi,
passare ad altro e lasciare gli importi di prima, mentre in ufficio si credeva il
conto giusto. Salvare vuol dire archiviare: il lavoro lascia «in arrivo» appena ci
si mette mano, e da lì si ritrova in archivio fra i da pagare. Un salvataggio
fallito si legge accanto ai bottoni, in rosso, oltre che nell'avviso.

**Il listino dell'ufficio è l'unico che c'è.** Dal cantiere arrivano quantità e
niente prezzi. Un prezzo scritto a mano non viene mai risovrascritto dal listino:
sopravvive anche a una correzione rimandata dal cantiere.

**Più voci si possono unire in una, a corpo.** Una siepe nuova porta ore, piante,
pali, telo e pacciamatura, ognuno con la sua riga; a volte al cliente deve arrivare
una voce sola. Nella schermata del lavoro si spuntano le righe e «Unisci» fa un
**gruppo**: un nome da dare, quantità 1, e come prezzo proposto la somma delle
righe, che resta modificabile. Le righe non si buttano: stanno in `componenti`,
così in ufficio si vede di cosa è fatto il gruppo e si può **sciogliere**. Al
cliente, foglio e mail, arriva solo il gruppo.

**Il prezzo del gruppo non si sovrascrive**, come ogni prezzo deciso in ufficio. Se
il cantiere rimanda il rapportino corretto, le righe dentro seguono il rapportino
come tutte le altre (`costruisciConteggio()` le cerca anche lì) ma restano nel
gruppo, e il gruppo tiene nome e prezzo. Se la somma sotto è cambiata rispetto a
quella accettata (`sommaVista`) la schermata lo dice, con la somma nuova e un
bottone per prenderla: la si accetta con un tocco, mai da sola.

**Il listino si modifica a video e si scrive su file col bottone.** Finché resta da
salvare, `LISTINO_DA_SALVARE` impedisce a una rilettura della cartella di
sovrascriverlo: un prezzo appena battuto che sparisce a un Ricontrolla è lavoro
perso in silenzio. Vale la stessa regola del telefono — un salvataggio fallito si
dice a chiaro schermo, non in console.

**Un file illeggibile si vede.** Drive a metà sincronizzazione lascia file
troncati, e nella cartella può finirci dentro qualcosa che non è un rapportino:
`leggiRapportino()`, `leggiLavoro()` e `leggiRilievo()` si fermano, e l'avviso lo
scrive `bloccoIlleggibili()` — in un posto solo, e **su tutte le pagine che leggono
dalla cartella**, non solo su quella da cui si entra: un rilievo troncato lo cerca
chi sta sulla pagina Rilievi. Un rapportino che non si riesce a leggere è lavoro fatto che rischia di non
essere fatturato, e non può stare nascosto in una console.

**Un file dell'ufficio che c'è e non si legge non si riscrive.** È successo che
dal PC del capo «sparissero tutti i dati»: l'app guardava una cartella che non
li aveva. E rileggendo il codice c'era di peggio: una `lavagna.json` illeggibile
(Drive a metà, un file solo in rete) faceva ripartire la lavagna vuota, le
prenotazioni in arrivo ci entravano e `salvaLavagna()` la scriveva sopra quella
vera. Adesso lavagna, anagrafica, listino e impostazioni che esistono e non si
leggono finiscono in `NON_LETTI` (`fileNonLetto()`), e `scriviTesto()` si
rifiuta di toccarli — in un posto solo, così vale anche per il salvataggio che
qualcuno aggiungerà domani. L'agenda non si riscrive da una lavagna non letta:
quella di ieri in giardino vale più di una vuota. Una lavagna di **un'altra
versione** invece riparte vuota come prima: è la regola della modalità costruzione.

**Una cartella dove l'ufficio non ha mai scritto lo dice**, sopra ogni pagina
(`bloccoCartella()`, in `#cartella-allarme`): niente lavagna, anagrafica, listino,
impostazioni, archivio o preventivi (`cartellaDellUfficio()`; rapportini e
prenotazioni non contano, li deposita il telefono). La prima volta va bene; ma è
anche quello che si vede con la cartella sbagliata o con Drive scollegato. Finché
non si preme «È quella giusta: comincio da qui» (`cominciaQui()`) l'app non scrive
niente **da sola** — niente prenotazioni assorbite, niente agenda — o i telefoni
riceverebbero un'agenda vuota.

**In fondo alla barra, il semaforo della cartella** (`segnaCartella()`, `STATO_CARTELLA`):
verde se risponde, giallo mentre legge, rosso se non risponde, e accanto la parola. È
successo davvero: Google Drive per desktop si è fermato, la cartella che mostra sul PC non
rispondeva più, e l'app restava vuota su «Lettura in corso…» senza dire altro. Ogni lettura
passa da `ricarica()`, che a ogni `ATTESA_CARTELLA` chiede a Drive un **segno di vita**
(`segnoDiVita()`: il primo nome dell'elenco della cartella): se risponde la lettura è solo
lenta — la prima del mattino, coi file da scaricare — e resta giallo; se non risponde va
rosso. Lo stesso segno di vita si chiede ogni minuto e tornando sulla finestra
(`sondaCartella()`), così il rosso si vede anche mentre si lavora. Rosso, in cima a ogni
pagina c'è cosa fare (`bloccoSemaforo()`, dentro `bloccoCartella()`): controllare Drive, e
non lavorarci sopra. La domanda rimasta appesa non si butta e non se ne fanno altre: se Drive
riparte e risponde, si torna verdi da soli. Cambiando colore si riscrive solo l'avviso, non la
pagina: si potrebbe star scrivendo un prezzo. Col **mirroring** di Drive per desktop la
cartella sta sul disco del PC e non si ferma con Drive; con lo **streaming** sì: è il
consiglio dato a chi la usa.

**Una copia al giorno** (`copiaDelGiorno()`): alla prima lettura di ogni giorno
lavagna, anagrafica, listino e impostazioni si copiano com'erano in
`copie/<AAAA-MM-GG>/`, e se ne tengono trenta giorni. Drive tiene le versioni, ma
bisogna sapere dove cercarle; qui rimettere la lavagna di ieri vuol dire copiare
un file. Un file non letto non si copia: sarebbe la copia di quello rotto.

## La lavagna non è un calendario

Vive solo in ufficio, sul PC. In alto la settimana spezzata in mezze giornate,
sotto quello che c'è da fare e non ha ancora una data. È la lavagna che si
teneva a matita, non un'agenda: **niente si muove da solo**, nemmeno passando di
settimana.

**La posizione di un lavoro è una data vera** (`giorno` + `mezza`), non un posto
nella griglia. Con un indice dentro la settimana mostrata i cartellini si
sposterebbero da soli cambiando settimana — che è esattamente quello che non deve
succedere.

**Matita e penna sono due stati, non due colori.** `matita` vuol dire previsto e
il cliente non lo sa; `confermato` vuol dire che il cliente sa che arrivate.
Spostare o togliere un confermato chiede conferma: vuol dire che qualcuno deve
telefonare, e non può succedere per un trascinamento distratto.

**Grigio, verde, blu — e la parola accanto.** Grigio previsto, verde confermato,
blu fatto. Il colore da solo non basta: si perde a chi distingue male verde e
grigio, e sulla carta. Ogni cartellino dice anche a parole dove sta.

**`fatto` è un interruttore, non un terzo stato.** Sta sopra matita e confermato,
così togliendo la spunta il lavoro ritrova da sé dov'era, e «confermato» continua
a voler dire che il cliente lo sa. Si mette **a mano**, con la sua casella, e non
arriva dal rapportino anche se l'informazione lì ci sarebbe: su questa lavagna
niente si muove da solo, e un cartellino che diventa blu perché è comparso un file
in una cartella è esattamente quello che quella regola vieta. Chi pianifica sa di
esserci stato prima che il rapportino arrivi, e a volte il rapportino non arriva.

Un lavoro fatto **non si trascina e non cambia penna**: spostare una cosa già
avvenuta non vuol dire niente. Prima si toglie la spunta.

**Un appuntamento si fissa in una settimana, non in un giorno.** Il giorno lo
decide chi pianifica trascinando il cartellino; prometterlo prima vorrebbe dire
spostarlo tre volte. Una settimana si **identifica col lunedì che la apre** — una
data sola, che si ordina da sé e non è ambigua in nessuna convenzione — e si
**legge** sempre nello stesso modo, da `etichettaSettimana()`: «dal 22/06 ·
settimana 26». Quelle funzioni stanno in `rapportino.js` perché le usano tutte e
due le app, e due idee diverse di «quale settimana» sarebbero peggio di nessuna.

**La settimana 1 è quella che contiene il 1° gennaio**, e le settimane partono di
lunedì: è come si contano sul calendario appeso in ufficio. Non è la regola ISO,
che fa partire la settimana 1 dal primo giovedì e ogni tanto tira fuori una
settimana 53 a fine dicembre. Le due coincidono per quasi tutto l'anno e
divergono solo a cavallo di capodanno — ed è lì che i test guardano. Il numero
conta perché è quello che si dice a voce: se il capo o il commercialista dicono
«settimana 40», dev'essere la stessa dell'app.

Anche così, **ogni tanto un anno ha 53 settimane**: 52 settimane da 7 giorni
fanno 364, e il calendario slitta. Non è un difetto della regola, è aritmetica.

Nei moduli si sceglie **un giorno qualunque** e conta la sua settimana: un
calendario lo sanno usare tutti i telefoni, mentre `<input type="week">` su iOS
diventa una casella di testo. Sotto al campo compare la settimana che ne esce, o
si finisce per credere di aver fissato una data.

**L'anno si scrive quando non è quello in corso**: «dal 24/09/2029 · settimana 39».
È successo davvero, un 2029 battuto al posto di 2026: l'etichetta era identica a
quella giusta e il lavoro spariva fra quelli per più avanti senza che niente lo
dicesse.

**Quello che è per più avanti non sta in mezzo ai piedi.** La colonna mostra i
lavori della settimana guardata e di quelle già passate; gli altri restano da
parte, contati, con un bottone per guardarli — nascondere senza dire quanto è il
tipo di aiuto che fa perdere un lavoro. Un lavoro **senza settimana** si vede
sempre: non ha un momento suo, quindi è adesso. Il riferimento è la settimana
mostrata e non l'oggi, così spostandosi avanti con le frecce i lavori di quella
settimana compaiono da soli — e il pallino nella barra conta quello che la
colonna mostra, o uno dei due mente.

**La coda sta sotto la settimana, non accanto.** Era una colonna a sinistra, e i
sei giorni si dividevano quello che restava: stretti, sbordavano. Sotto, i giorni
hanno tutta la larghezza e la coda si legge come una pagina: tre colonne riempite
da sinistra a destra, riga dopo riga, **in ordine di priorità** — chi scade prima,
poi chi non ha settimana. Uno slittato non passa davanti per il fatto di essere
slittato: lo dicono l'avviso e l'etichetta, ma salire in cima falsava la priorità.

**I sopralluoghi e i bloccati hanno una colonna ciascuno**, a destra. Un
sopralluogo (`sopralluogo`, una casella sul lavoro e sulla prenotazione del
telefono) è un'andata a guardare, non un lavoro, e in mezzo agli altri non si
distingueva; un bloccato ha un requisito aperto e non si può ancora fare. Un
sopralluogo bloccato sta **coi bloccati**: anche lui non si può fare, ed è la cosa
da sapere. Un lavoro si rimette in coda lasciandolo su una qualsiasi delle colonne:
dove finisce lo decide il lavoro, non il punto dove lo lasci. Sulla settimana il
sopralluogo si riconosce dalla parola, non dal colore: grigio, verde e blu sono
già degli stati. Il campo è arrivato dopo, senza alzare versioni: chi non ce l'ha
non è un sopralluogo, ed è quello che erano tutti prima.

**Che lavoro è si vede prima di leggere.** Prenotando — dal telefono, dal capo, o
nel modulo dell'ufficio — si spuntano dei **tipi di lavoro**: **Potature** (blu) e
**Prato** (verde), per ora. Sul cartellino sono etichette sotto il nome, in coda e
sulla settimana, e scorrendo la colonna si capisce cosa c'è da fare senza aprire
le note. L'elenco sta in `TIPI_LAVORO`, in `rapportino.js`, perché lo usano tutte e
tre le app: per aggiungerne uno basta una riga. Viaggiano nell'appuntamento come
`tipi` e stanno sul lavoro della lavagna, arrivati senza alzare versioni: senza, un
lavoro non dice che tipo è, ed è quello che erano tutti prima. Nell'agenda non
vanno: non li ha chiesti nessuno, e lì ogni campo in più si pubblica.

**Il colore sta solo sull'etichetta**, mai su tutto il cartellino, e l'etichetta è
**piena** — fondo colorato, scritta bianca, in minuscolo. Verde e blu sono già due
stati della lavagna, «confermato» e «fatto», scritti in maiuscolo su una pastiglia
chiara: due segni diversi per due cose diverse, e la parola c'è sempre.

**Un giorno di pioggia è un segnaposto, non un lavoro.** Accanto a «+ Aggiungi
appuntamento» c'è **«🌧️ Giorno di pioggia»** (`aggiungiPioggia()`): nasce in cima
alla coda, largo un giorno intero, e si trascina sul giorno in cui non si lavora —
sulla lavagna niente si piazza da solo, nemmeno la pioggia. Si allarga e si
stringe come gli altri, ma non ha matita né penna, né spunta né ora: alla pioggia
non si promette niente. È un lavoro con `pioggia: true`, arrivato senza alzare
versioni; il suo aspetto (`cartellinoPioggia()`) non usa né il tratteggio della
matita né il verde e il blu degli stati. In agenda va come gli altri, col nome
«Pioggia» e le note «non si lavora»: in giardino è una cosa da sapere, e non porta
nessun campo nuovo.

**Un'assenza è un segnaposto come la pioggia.** Accanto a «🌧️ Giorno di pioggia» c'è
**«🚫 Assenza»** (`apriModuloAssenza()`): chi non c'è — «Matteo non c'è» —, il perché —
visita medica, ferie — e per quanto, da mezza giornata a una settimana. Nasce in cima
alla coda e si trascina sul giorno; si allarga col + e il −, si corregge con la ✎, e
come la pioggia non ha matita, penna, spunta né ora (`segnaposto()`). È un lavoro con
`assenza: true`, il nome in `cliente` e il perché in `note`, arrivato senza alzare
versioni. **Rosso pallido e pieno** (`cartellinoAssenza()`): non è uno stato, e il rosso
acceso resta degli errori. **In agenda va il nome e non il perché**: l'agenda si legge
senza chiave, e «visita medica» accanto a un nome non deve uscire dall'ufficio.

**Sopra ogni giorno, la probabilità di pioggia** (`caricaMeteo()`): una nuvola con
la percentuale, da Open-Meteo — gratuito, senza chiave — per il paese della sede in
Impostazioni. Chi pianifica un prato per giovedì vuole sapere se giovedì piove, e
aprire un'altra finestra a ogni cartellino è un gesto che non si fa. È **la prima
cosa che l'ufficio chiede in rete**, e come la ricerca degli indirizzi sul telefono
può fallire senza conseguenze: senza rete o senza paese la nuvola non c'è e la
lavagna è quella di sempre. Si chiede **una volta l'ora**, non a ogni mossa, e non
si scrive nella cartella: le previsioni invecchiano in un'ora, e il backup del PC
non deve portarsele dietro. Le coordinate del paese restano in `localStorage`.
Il paese si cerca **senza CAP né provincia, comunque scritta** (`paeseMeteo()`): con la
sola regola del foglio, «(TN)» fra parentesi, un «38015 Lavis TN» non si trovava e la
nuvola spariva senza dire niente. Adesso, se le previsioni non arrivano, la legenda sotto
la lavagna **dice perché** (`METEO_NON_ARRIVATO`): il paese che manca, quello che non si
trova, la rete — o non si sa se è la rete, il paese o un guasto.

**In coda i cartellini stanno chiusi**, sempre, e si aprono con un clic: con la coda
piena erano un muro. Chiusi portano però quello che serve a scegliere — nome, la
prima riga delle note, settimana, da quando aspetta, e per un bloccato cosa manca
— perché si era chiesto apposta che dalla coda si vedesse cosa c'è da fare e
quando è entrato. Sui giorni restano aperti: lì sono pochi, e si guardano interi.

**L'ora è quella detta al cliente**, e si scrive col 🕘 sul cartellino già piazzato:
in coda un lavoro non ha un giorno, quindi non ha un'ora. Ora e mezza giornata non
possono dire due cose diverse: scrivendo le 14:30 il cartellino passa al
pomeriggio, perché è l'ora che si è promessa; trascinandolo all'altra mezza
giornata l'ora si toglie, e si riscrive quando la si sa. Cambiare l'ora di un
confermato chiede conferma, come spostarlo. Dentro la mezza giornata l'ora **non
riordina** i cartellini: l'ordine lì resta di chi pianifica.

**Dentro la mezza giornata l'ordine lo decide chi pianifica, trascinando**: lasciato
sopra un cartellino, il lavoro va prima di quello — una riga ocra lo dice mentre lo
si porta (`prima-qui`) — e nello spazio libero va in fondo (`mettiInOrdine()`).
Prima stavano nell'ordine in cui erano entrati in lavagna, e trascinarne uno nella
stessa mezza giornata non faceva niente. L'ordine è quello dei lavori in
`lavagna.json`: nessun campo nuovo da tenere allineato, e i lavori di prima restano
dove sono. Riordinare un confermato senza cambiare mezza giornata non chiede
conferma: il cliente non lo sa e non deve saperlo. L'agenda dei telefoni lo segue,
dopo l'ora. In coda no: lì l'ordine è la priorità.

**Una mezza giornata sono otto ore di manodopera** — quattro d'orologio in due.
Servono a sapere quante mezze giornate occupa un lavoro lungo, non a dichiarare
piena una giornata: `piuGiorni` è un interruttore che si accende a mano, perché
spalmare un lavoro è una decisione, non un calcolo. La domenica si salta.

**La lavagna si salva a ogni mossa**, senza un bottone: una lavagna che ti chiede
di ricordarti di salvare è una lavagna che perde una settimana di pianificazione.
E con lei si riscrive `agenda.json`, dentro `salvaLavagna()` e non in un bottone a
parte: chi pianifica sposta un cartellino e passa al successivo, e un'agenda da
aggiornare a mano è un'agenda che in giardino dice il giorno sbagliato.

**Il sabato resta a disposizione**: c'è, ma non è una giornata come le altre e il
piede della colonna lo dice.

**Un cartellino ha un campo di testo, non due.** «Cosa c'è da fare» e «cosa
ricordare» erano due caselle per dire la stessa cosa, e una delle due restava
sempre indietro: adesso c'è solo `note`, in tutte e due le app e nel documento
dell'appuntamento. Le note sono anche l'unica cosa che fa il giro completo, quindi
quel campo è il posto dove scrivere le operazioni: da lì partono per l'agenda e
tornano in giardino.

**Il telefono di chi prenota sta subito sotto il cliente**, in «+ Aggiungi appuntamento», nella
prenotazione del telefono e in quella del capo: si prenota per poterlo richiamare, e stava
solo sui sopralluoghi. Sul telefono si riempie da sé con quello della scheda. Viaggia
nell'appuntamento (`cliente.telefono`, arrivato senza alzare `VERSIONE_APPUNTAMENTO`: il file
passa dallo script ma non si legge da lì, e nell'agenda non va), sta sul lavoro e sul
cartellino aperto sotto il paese, da toccare per chiamare (`telefonoCart()`; senza, quello
dell'anagrafica per nome intero). **E finisce nella scheda del cliente**
(`telefonoInScheda()`): chi non c'è entra in anagrafica, a chi non l'ha si scrive, uno
diverso **si chiede** — il numero in anagrafica qualcuno l'ha messo apposta — e lo stesso
scritto con altri spazi no. Senza numero non si crea nessuna scheda: un nome solo, scritto di
fretta, sarebbe un doppione da unire domani. Dal telefono la scheda cambia come ogni modifica
a un cliente (`annunciaCliente()`); le prenotazioni che arrivano in ufficio (quelle del capo,
che un'anagrafica non ce l'ha) creano o riempiono e basta, senza chiedere — un numero diverso
resta sul cartellino — e non scrivono su un'anagrafica non letta o con modifiche non salvate.

**Un lavoro si corregge anche già piazzato**: la ✎ sta su tutti i cartellini, e il
modulo è lo stesso della coda. Un numero sbagliato o una nota in più non sono un
motivo per toglierlo dal suo giorno; giorno, mezza e penna il modulo non li tocca.
**«+ Aggiungi appuntamento»** sta fra la settimana e la coda, col suo modulo: in fondo
alla coda, con la coda piena, per arrivarci si scorrevano tutti i cartellini.

**Dove un lavoro prosegue c'è un cartellino come gli altri**, grande uguale e col
colore del suo stato — grigio, verde, blu, o il velo della pioggia — e «↳ continua da
lun 21/9 mattina» (`seguitoCart()`). Era una riga tratteggiata piccola, e un
pomeriggio già preso sembrava libero; poi una fascia che riempiva la mezza giornata,
ma stava sempre in fondo e un appuntamento dopo non ci si metteva. Adesso sta
nell'ordine della mezza giornata come gli altri — l'ordine dei lavori nel file, che
vale per tutte le mezze dove il lavoro compare — e trascinandolo **gli si cambia solo
il posto lì dentro**: il lavoro intero si sposta dal cartellino da cui parte, o
trascinare il pomeriggio sposterebbe la mattina.

**Quanto è largo un lavoro lo dice chi pianifica**, non la stima ore: `mezze` si
alza e si abbassa di uno con `+` e `−`. Dedurlo dalle ore legava la lavagna a un
numero messo a occhio, e chi pianifica sa cose che la stima non sa. Le ore seguono:
si spalmano sulle mezze giornate occupate e restano un'indicazione per chi guarda
la colonna.

I lavori arrivano da due parti:

- le **prenotazioni** depositate in `appuntamenti/` entrano **da sole** a ogni
  rilettura della cartella. Chi prenota è in giardino col cliente davanti, e
  chiedere all'ufficio di ricopiarle vorrebbe dire perderne una ogni tanto;
- a mano, per le telefonate e per quello che decide l'ufficio.

Ogni lavoro porta **il giorno in cui è entrato** (`inserito`), e il cartellino in
coda lo dice accanto all'origine: guardando la coda la domanda è anche «da quanto
aspetta». Il campo è arrivato dopo, senza alzare versioni: un lavoro che non ce
l'ha vale ancora. Le prenotazioni la recuperano da `creato` sul loro documento in
`appuntamenti/`, a ogni rilettura; i lavori messi a mano prima restano senza, perché
la data non è mai stata scritta da nessuna parte e inventarla sarebbe peggio.

Tutto quello che è già stato guardato finisce in `visti`, così quello che l'ufficio
ha scartato non ricompare al giro dopo. Sul telefono il mese del prossimo intervento
è il valore di una select (`"03"`, non `"marzo"`): passa da `nomeMese()` prima di
andare a schermo.

## L'archivio: prima il gestionale

Un lavoro archiviato **si apre con un clic**, e lì si guarda il conto senza
passare dalla stampa. La schermata mostra anche ore e operazioni, che sul foglio
del cliente non vanno: qui servono, perché sono il perché di quel totale ed è la
domanda che arriva quando qualcuno telefona.

**Un conto da pagare si corregge dall'archivio**, con «Modifica»: si riapre nella
stessa schermata del lavoro in arrivo, e si riscrive lo stesso file. Quello che
l'ufficio decide lì — prezzi, righe aggiunte, gruppi — sopravvive a un rapportino
corretto rimandato dal cantiere, come prima di archiviare; le quantità nate da ore
e operazioni invece seguono il rapportino, e per cambiarle si corregge la visita
sul telefono. Un conto **già pagato non si riapre**: è chiuso davvero. Se il conto
era già passato alla posta, riaprirlo chiede conferma e ricorda di rimandarlo.

**Si può togliere, però.** Non per correggere — per il lavoro che non ci doveva
stare: una prova, un doppione. `eliminaArchiviato()` cancella il file dalla
cartella, e la conferma dice **quale delle due cose succede dopo**, perché sono
diverse: se il rapportino è ancora in `rapportini/` il lavoro torna fra quelli in
arrivo e si riarchivia — è la solita regola, in arrivo perché l'archivio non ne ha
copia — mentre se non c'è più, quel file era l'unica copia rimasta di lavoro fatto
e non torna. Una conferma che dicesse sempre la stessa frase servirebbe a niente.

**L'archivio è due voci della barra: «Da pagare» e «Lavori chiusi».** Si chiamava
«Pagati», ed è stato rinominato: in ufficio quella è la cartella dei lavori finiti,
e «chiusi» è la parola che si usa. Dentro il gestionale è «Chiusi», e il cartellino
del singolo conto continua a dire «pagato», perché è il suo stato. Era una pagina sola
col filtro e, guardando «Tutto», divisa in due parti; il capo l'ha voluto separato
davvero, perché sono due domande diverse — cosa devo ancora incassare, cosa è chiuso
— e due voci dicono subito dove si è. Non c'è più un «Tutto». La pagina resta una
(`STATO_ARCHIVIO` dice quale parte si guarda, `apriArchivio()` ci porta), e la voce
accesa nella barra segue quella parte, anche dentro un lavoro aperto da lì. Il
pallino su «Da pagare» conta i conti aperti. «Vedi conti» porta fra i da pagare di
quel cliente, o fra i suoi pagati se ha pagato tutto: una pagina vuota direbbe che
non c'è niente.

**Fra i da pagare, tre colonne: «Da mandare», «Stampati» e «Mandati»**, larghe quanto
la finestra: nei 1100 px delle altre pagine erano strette. Il capo voleva
vedere quali conti erano già partiti: sono lavori diversi per l'ufficio — scrivere il
conto, consegnare il foglio, sollecitarlo — e mescolati non si capiva quale toccasse.
La colonna la decide `inPosta`, che «Invia al cliente» segna da sé, e poi `stampato`:
**stampare un conto lo segna** da solo (`segnaStampati()`, dentro `stampaConto()`),
perché è l'app che apre la stampa e chi stampa un conto di solito lo consegna. Chrome
non dice se la stampa è stata annullata, quindi sul lavoro c'è **«Non è stato
stampato»** (`nonStampato()`). Mandato vince su stampato, e ristampare un conto già
mandato o pagato non lo sposta. La stampa del PDF per la mail **non** segna stampato
(`perPosta`): il conto lo segna la posta, e annullando la mail resterebbe fra gli
stampati un conto mai uscito su carta. Stampato dalla schermata del lavoro in arrivo,
il lavoro si archivia: stampare il conto vuol dire averlo finito. Per un conto
consegnato a mano c'è **«Segna mandato»** (`segnaMandato()`), che si toglie con lo
stesso bottone sul lavoro aperto. Un mandato dice **da quanti giorni aspetta**: chi
guarda quella colonna sta per alzare il telefono. Raccogliendo per cliente le colonne
non ci sono — lì la domanda è quanto deve quel cliente — e la scheda dice lo stesso se
è stato mandato o stampato. `stampato` è arrivato senza alzare `VERSIONE_LAVORO`.

**Fra i chiusi, il tempo raccoglie** (`chiusiRaccolti()`), per data del lavoro: il **mese
in corso** a vista, i **mesi passati** dell'anno chiusi uno per uno, gli **anni di prima**
raccolti per anno coi loro mesi dentro. Era un elenco solo, e dopo un anno i conti di questo
mese stavano in cima a un muro di schede. Chiusi dicono **quanti lavori**, non quanto — le
somme il capo le ha tolte da qui. Un gruppo aperto resta aperto ridisegnando
(`CHIUSI_APERTI`, a schermo e non nei file); cercando un nome o con «Vedi conti» stanno
tutti aperti, o quello che si cerca resterebbe nascosto.

**A sinistra sta il gestionale**: quanti lavori sono **da pagare** e quanti
**chiusi**, e i due numeri portano all'una o all'altra parte. **Solo quanti, non
quanto**: le somme c'erano — nel gestionale, in testa alle colonne, sui gruppi per
cliente — e il capo le ha volute togliere, perché quella schermata si guarda anche
con qualcuno accanto. L'importo resta su ogni conto, dove serve. Nei file
lo stato resta `da-fatturare` / `fatturato`: sono cambiate le parole a schermo, non
i dati. Resta lì mentre si scorre l'elenco, perché è
la domanda che in ufficio ci si fa per prima e un numero in fondo alla pagina non
risponde a nessuno. Raccogliendo **per cliente**, ogni gruppo dice quanti lavori ha.

**L'invio non manda niente**, come sul telefono prima di lui: `inviaConto()` apre
la posta con destinatario — preso dall'anagrafica, ed è il motivo per cui le mail
stanno lì — oggetto e due righe di saluto. **Al cliente va il PDF e basta**: il conto
scritto anche nel corpo della mail era una seconda copia dello stesso conto, più
brutta e senza logo, e l'hanno voluto togliere. Il browser però non sa allegare un
file — né `mailto:` né Gmail lo accettano da un link, e generare il PDF dentro l'app
vorrebbe una libreria — quindi l'invio è in due tempi: si apre la stampa, dove
«Salva come PDF» ha già il nome pronto, e poi un pannello (`chiediPdfSalvato()`) dice
quale file allegare e apre la posta **al suo clic**: con Gmail è una scheda nuova, e
Chrome blocca le finestre che non nascono da un clic. Il saluto è `letteraConPdf()`,
per conti, conti insieme e preventivi. Annullando lì non si segna niente. Il lavoro si segna *in posta* e non
*inviato*: l'app sa di averlo passato alla posta, non sa se è partito. E si segna
prima di aprirla, o una mail mandata resterebbe senza traccia in archivio.

**Senza la mail del cliente si chiede, prima di tutto il resto** (`mailPerInvio()`):
prima della stampa e prima di segnare niente. Partiva lo stesso col destinatario da
scrivere a mano, e la mail si cercava ogni volta e la volta dopo mancava ancora.
Scritta, finisce **in anagrafica** — chi non c'era ci entra coi dati del lavoro — e
se l'anagrafica non si salva non si va avanti. Annullando non parte niente. Per il
preventivo vale anche la mail arrivata col rilievo.

**Il mittente un link `mailto:` non lo sa dire**: lo decide il programma di posta che
lo apre. Per scegliere da quale indirizzo parte, in Impostazioni si scrivono gli
indirizzi (`IMPOSTAZIONI.mittenti`), e allora la posta si apre nella finestra di
scrittura di **Gmail** su quell'account (`indirizzoPosta()`, `authuser`), in una
scheda sua; con più d'uno si sceglie a ogni invio (`scegliMittente()`), **prima** di
segnare *in posta*, così annullare non lascia un conto segnato e mai uscito. Vale per
conti, conti insieme e preventivi. Vuoto, il `mailto:` di sempre. L'account dev'essere
aperto in quel browser; un alias «invia come» dentro un account solo non si sceglie
così.

**L'IBAN esce sotto il totale**, sul foglio (`ibanScritto()`, a gruppi di
quattro: trenta caratteri attaccati si ricopiano sbagliati). Esce anche senza
intestazione: la carta intestata dice chi è l'azienda, non dove pagarla. Sta in
Impostazioni con l'intestazione, ed è solo del conto: il preventivo ha le condizioni.

**Più lavori, un conto solo.** Due giornate dallo stesso cliente sono due
rapportini e due file in archivio, e restano tali; si spuntano, e «Stampa insieme»
e «Manda insieme» fanno un foglio solo, e una mail sola col suo PDF. Dentro, **un blocco per lavoro**
con la sua data e il suo subtotale, e il totale in fondo: il cliente deve poter
vedere cosa è stato fatto quando, e sommare le voci uguali lo nasconderebbe.
**Lavori di clienti diversi si possono unire**, ma non di nascosto. Si univa solo lo
stesso cliente (stesso `id` o stesso nome intero), e il condominio col suo
amministratore o due fratelli nella stessa casa costringevano a rifare il conto a
mano. Adesso spuntando un cliente diverso compare un avviso, la barra dice «Clienti
diversi» con un menù **«intesta il conto a»**, e stampa e posta restano spente
finché non si sceglie (`intestatarioScelti()`). Il guasto da evitare era mandare a
uno il conto dell'altro **senza accorgersene**, non l'unione. Nel foglio
il blocco di un lavoro di un altro cliente dice **per chi era** («Lavoro del 12/10 ·
per Rossi»), perché chi paga deve sapere per chi sta pagando. Mandando insieme
si segnano *in posta* tutti prima di aprire la posta, e se uno non si riesce a
segnare la posta non si apre: una mail per due lavori di cui l'archivio ne ricorda
uno è il doppione del mese dopo.

`apriPosta()` è l'unico punto che porta fuori dall'app, e sta da solo per lo stesso
motivo per cui ci sta `usaCartella()`: aprire la posta è una cosa che un test non
può fare.

## Il foglio che va al cliente

**Stampa ed esporta PDF sono la stessa cosa.** Nel dialogo di stampa «Salva come
PDF» è una destinazione, quindi basta un bottone e un `@media print`. Una libreria
PDF sarebbe la prima dipendenza a runtime del progetto, per un risultato peggiore
di quello che il browser fa già.

**Non si stampa la schermata, si stampa un foglio a parte.** `#foglio` è invisibile
a schermo ed esiste solo per la carta: stampando la schermata, i campi da compilare
uscirebbero come caselle vuote e la barra di navigazione non avrebbe senso.

**Al cliente va solo il conto.** Ore, fasce e operazioni agronomiche restano in
ufficio: servono a fatturare e al registro dei trattamenti, non a chi paga. Una
riga senza prezzo stampa «da definire» invece di lasciare un buco, come fa il testo
della mail sul telefono, e se il totale è parziale il foglio lo dice.

**I prezzi in listino sono IVA inclusa**, e il totale sul foglio lo scrive. Se un
giorno diventassero al netto non basta cambiare i numeri: va cambiata quella
riga, o il foglio dichiara una cosa e ne mostra un'altra.

**L'intestazione non sta nel codice.** Sono i dati di un'azienda vera: vivono in
`impostazioni.json` nella cartella, si compilano in Impostazioni e il backup del PC
li copre come tutto il resto. Se mancano, la stampa avvisa ma non si rifiuta — la
decisione resta di chi stampa. **Il logo** sta lì con lei (`IMPOSTAZIONI.logo`, un
PNG rimpicciolito a 600 px al caricamento, `caricaLogo()`): il repository è pubblico,
e un file da tipografia gonfierebbe impostazioni.json per niente. Esce **in alto a
sinistra su conti e preventivi**, con l'intestazione a destra: per un po' è stato
solo sul preventivo, e chi l'aveva caricato stampava conti senza vederlo. Si tiene
**già pronto in memoria** (`preparaLogo()`): messo nel foglio un attimo prima di
`window.print()`, un'immagine nuova non è ancora caricata, e la prima stampa dopo
aver aperto l'app usciva senza logo. Dopo aver guardato le impostazioni invece
c'era — per questo sembrava capitare solo ogni tanto.

**Il preventivo stampato ricalca quelli veri**, che il cliente ha sempre visto
così: **logo in alto a sinistra, intestazione a destra**, «Spett.le» a destra come
in una lettera, «Lavis, 5 ottobre 2026» (`localitaAzienda()`, il paese senza CAP né
provincia), la frase d'apertura, e le righe in una **tabella a griglia** con le
colonne nell'ordine dei fogli veri — Descrizione, UM, Q.tà, Costo un., Totale — e il
nome dell'azienda in fondo a destra. Un titolo «Preventivo» in grande non c'era, e non c'è.
Sotto il nome c'era una **riga per la firma**, ed è stata tolta: il preventivo parte per
mail, e non lo firma nessuno.

**Gli importi stanno su una riga**, sul conto come sul preventivo: `white-space: nowrap`
sulle celle numeriche, e un margine a sinistra. Sul conto «467,50» andava a capo col suo «€»
sotto, e prezzo e importo affiancati si leggevano «467,50467,50 €». Il giro di prova lo
misura sul testo, con cifre grosse e un foglio largo quanto la pagina.

**Accanto a ogni «Stampa» c'è «Stampa senza intestazione»**, per la carta
intestata: i dati dell'azienda ci sono già stampati, e ripeterli sopra li
sovrapporrebbe al logo. È un bottone e non una domanda a ogni stampa: si sceglie
guardando il foglio che si ha in mano, e un dialogo in più a ogni conto è un clic
in più per tutti. Senza intestazione l'avviso sull'intestazione mancante non
compare: non serve.

**Chrome non stampa data, titolo e indirizzo dell'app**: li scriveva nel margine
della pagina, in testa e in fondo, e su un conto per un cliente non c'entrano. Per
toglierli `@page` ha margine zero, e il bianco attorno lo rimettono due fasce vuote,
testa e piede di una tabella attorno a tutto il foglio (`mettiNelFoglio()`): in
stampa teste e piedi di tabella si ripetono a ogni pagina, un padding no. Tutto
quello che si stampa passa da lì. La classe è `foglio-pagina` e non `pagina`: quella
è delle schermate dell'app, che stanno nascoste — con quel nome il foglio usciva
bianco.

Il titolo della pagina viene cambiato prima di stampare, perché Chrome lo propone
come nome del file in PDF, e rimesso a posto su `afterprint`: rimetterlo subito
darebbe un file chiamato «GiardinoApp · Ufficio».

## L'anagrafica: una sola, la tiene l'ufficio

Erano due archivi: l'ufficio aveva telefono e mail, il telefono no, e i clienti
nuovi passavano con un file da esportare e importare a mano. Chi lavora le ha
volute uguali, modificabili da tutti e due — e lavorare sullo stesso contatto
nello stesso momento non succede. Le scelte, fatte con chi la usa:

- **L'originale è `clienti.json`**, dell'ufficio: è il file che il backup del PC
  copre, e resta di un solo autore. Il telefono non lo scrive.
- **Il telefono la scarica con la chiave** (`documento=anagrafica`, fra i
  `RISERVATI` dello script, che consegna proprio `clienti.json`): porta telefoni e
  mail di tutti, ed è il file più delicato che esce da lì. Senza chiave il telefono
  tiene i suoi clienti, come prima.
- **Il telefono manda modifiche, non l'anagrafica**: un documento `cliente`
  (`costruisciModificaCliente()`, in `rapportino.js`) coi **soli campi cambiati**,
  nella stessa coda dei rapportini, che lo script deposita in `clienti/`. Così se
  dal telefono si corregge la via e in ufficio il numero, restano giuste tutte e
  due. L'ufficio le applica **da sole** a ogni rilettura (`assorbiModificheClienti()`),
  una volta sola (`applicate`), in ordine di quando sono state fatte.
- **Finché l'ufficio non l'ha applicata**, una modifica resta sul telefono
  (`DB.modificheClienti`) e si rimette sopra a ogni scaricamento
  (`applicaAnagrafica()`): l'anagrafica di ieri non deve cancellare quello appena
  scritto in giardino.
- **Il primo giro**: scaricata l'anagrafica, il telefono manda interi i clienti che
  l'ufficio non ha (`nuovo: true`), e per un cliente che l'ufficio ha già un
  «nuovo» **riempie solo i campi vuoti** — o cancellerebbe i numeri messi in ufficio.
- **Si elimina solo dall'ufficio**, dove si vede se ha conti aperti; il codice
  finisce in `eliminati`. Sul telefono «Elimina» non c'è per un cliente condiviso
  (`Condiviso`); arrivato l'elenco, chi non ha storia sparisce e chi ha visite resta
  con le sue visite (`FuoriAnagrafica`) e non si rimanda più.
- **I doppioni si uniscono in ufficio** (Clienti › «Unisci doppioni»): `forseDoppi()`
  propone lo stesso nome a meno di accenti, maiuscole e ordine, lo stesso telefono
  o la stessa mail; per ogni campo si sceglie cosa tenere, e il codice che sparisce
  finisce in `uniti` (vecchio → nuovo, `codiceUnito()` segue le catene). I conti in
  archivio e i rapportini col codice vecchio ritrovano il cliente
  (`clienteDaCodice()`, `contiDelCliente()`), e il telefono sposta visite,
  prenotazioni e rilievi sul contatto che resta (`spostaSuCliente()`), tenendo prato
  e siepe scritti solo sul doppione. «Sono due persone diverse» si ricorda (`distinti`).

Campi arrivati senza alzare versioni: `Telefono`, `Email`, `Condiviso` sui clienti
del telefono, `uniti`/`eliminati`/`applicate`/`distinti` in `clienti.json`; assenti
vuol dire vuoti. Il documento `cliente` e l'anagrafica condivisa hanno le loro
versioni (`VERSIONE_CLIENTE`, `VERSIONE_ANAGRAFICA`). Lo script va **ridistribuito**:
quello di prima respinge le modifiche, che restano in coda col loro errore.

L'esportazione «anagrafica-dal-telefono.json» e «Importa dal telefono» restano, per
un telefono senza script: arrivano solo i clienti nuovi, come prima.

Chi compare sui rapportini e non in anagrafica si aggiunge con un bottone: il
cantiere l'ha già scritto una volta, e farlo ribattere sarebbe lavoro inventato.

**Una scheda cliente chiusa è solo il nome**, e si apre con un clic: con tutti i
campi aperti l'elenco era un muro di caselle, e chi cerca un cliente scorre i nomi.
Aperta, porta **«Vedi conti»**, che va in archivio con i soli lavori di quel
cliente — il gestionale a sinistra compreso, perché quali conti ha aperti è la
domanda per cui lo si apre. Il filtro resta scritto in cima con una ✕: un archivio che
mostra una parte senza dirlo fa credere che il resto non ci sia. I conti si
trovano per `id` **o per nome intero**: un cliente aggiunto a mano in ufficio ha un
id che i rapportini non conoscono, e il nome a pezzi porterebbe le fatture di
«Rossini» dentro quelle di «Rossi».

**I prodotti seguono la stessa regola.** Concimi, sementi e fitofarmaci vivono sul
telefono — in giardino senza rete devi poter scegliere un concime, e N% e K%
servono al riquadro del prato, non a chi fattura. Il telefono esporta
`prodotti-dal-telefono.json`, l'ufficio importa i nuovi e **tiene i prezzi** di
quelli che ha già. Il verso non si inverte: un prezzo sbagliato perché il telefono
non ha scaricato l'ultimo listino è un errore che paga il cliente, mentre l'agenda
può arrivare vecchia di un giorno senza danni.

## Come arrivano gli aggiornamenti

Il service worker serve la copia in cache e scarica la versione nuova in
sottofondo, quindi **una modifica pubblicata si vede al secondo avvio**, non al
primo. Due trappole ci sono già costate un giro a vuoto:

- GitHub Pages dice al browser di tenersi i file per dieci minuti. Senza
  `cache: 'reload'` all'installazione e `cache: 'no-cache'` sul controllo in
  sottofondo, il service worker si ricachegga la versione vecchia credendo di
  essersi aggiornato.
- Su iPhone chiudere l'app spesso la sospende soltanto: riaprendola riprende la
  stessa pagina, senza ricaricare. Per questo quando arriva una versione nuova
  compare una **barra che resta** con un bottone che ricarica, invece di un
  toast che dice "chiudi e riapri" e sparisce in due secondi.

**Sul telefono la versione si vede, e si può cercare a mano.** Impostazioni dice la
versione installata — il numero di `CACHE`, chiesto al service worker che ha servito
la pagina (`chiediVersione()`), perché la pagina non ha altro modo di saperlo — e
**«Cerca aggiornamenti»** (`cercaAggiornamenti()`) chiede subito se ce n'è una
nuova, aspetta che sia scaricata e ricarica: senza, bisognava chiudere e riaprire
due volte senza sapere quale delle due fosse quella buona. Al primo avvio con una
versione diversa dall'ultima vista (`giardino-versione-vista` in `localStorage`)
un avviso dice **«App aggiornata alla versione …»**: *che* è cambiata, non *cosa*,
per la stessa ragione per cui sul telefono il pannello delle novità non c'è.

Dopo aver pubblicato, controllare sempre l'esito della pubblicazione su GitHub
prima di dire che è in linea: una volta è fallita per un timeout loro e il sito
ha continuato a servire la versione di tre mesi prima.

## La cromia: carta e inchiostro

**L'app non ha un colore suo: ce l'hanno gli stati.** Era tutta verde, e sulla
lavagna il verde di «confermato» finiva sopra un banner verde, una pastiglia verde
e un bottone verde: smetteva di essere un'informazione e diventava arredamento.
Le variabili si chiamano `--inchiostro`, `--ocra`, `--velo`, `--foglio`, e non
`--green-*`, perché un nome che mente costa più di una rinominazione.

L'accento sta nella **metà calda** della ruota apposta, lontano sia dal verde sia
dal blu. Chi un giorno volesse rifare la cromia ha questo vincolo: gli stati della
lavagna vengono prima.

Le due app usano la stessa palette. I verdi rimasti sul telefono — la pastiglia
del prato, quella della siepe — non sono cromia: dicono di che pianta si parla. Lo
stesso vale per i **disegni dei settori** nella visita.

**Lo stile del telefono**: fondo grigio chiaro (`--fondo`), riquadri e pulsanti bianchi col
bordo sottile e senza ombre, scritte scure, un solo bottone scuro per schermata. **Il colore
sta solo nei disegni dei settori** e negli stati; l'ocra dice che manca qualcosa. Scelto fra
quattro disegni di prova, cominciato dalla visita e poi portato su tutta l'app del telefono;
quella del capo e l'ufficio sono di prima.

- **Due famiglie di disegni**: i settori, colorati, in `DISEGNI` (`disegno()`); i segni
  dell'app — barra, bottoni —, in inchiostro, come `<symbol>` in cima alla pagina (`segno()`,
  o `<use href="#s-…">` nel markup). Tutti di Lucide, dentro il file. Nei bottoni e nella
  barra **niente emoji**: ogni telefono le disegna a modo suo. Restano negli avvisi.
- Un elenco è **un riquadro solo con le righe divise** (`.elenco`, `.riga`), non una scheda
  per riga. Il registro no: lì ogni visita ha i suoi bottoni.
- Niente maiuscole piccole, e il grigio più chiaro è `--text-light`: al sole, sotto, non si
  legge.
- Le funzioni sono globali: due con lo stesso nome non danno errore, **vince l'ultima**. È
  successo coi giorni dell'agenda, che uscivano senza data; il giro di prova adesso lo
  controlla.

**Niente corsivo e niente graziati.** I nomi dei clienti erano in Playfair Display,
un graziato ad alto contrasto, e le note dell'agenda in corsivo: tutti e due si
leggevano male, e chi usa l'app lo ha chiesto espressamente. I titoli e i nomi usano
`--font-display`, che è Calibri sul PC dell'ufficio e ricade sul DM Sans del testo
dove Calibri non c'è. Per mettere in evidenza si usa il peso o il colore, non il
corsivo.

## I preventivi

Sono costruiti, e come funzionano sta qui sopra — *Il rilievo* e *Il prezzo che
aspetta di essere guardato*. Il **ragionamento** che c'è dietro sta in
`ufficio/PREVENTIVI.md`: i quattro tipi e quale ha davvero bisogno di un disegno,
perché il CAD non si rifà, dove sta il lavoro vero (il passaggio dai numeri al
preventivo, non la misurazione), cosa dicono i cinque preventivi veri che sono
stati letti, e cosa manca ancora.

Chi ci mette mano legga prima quello, o rifarà un ragionamento già fatto.

## Cosa c'è di nuovo

Le modifiche arrivano senza che nessuno le annunci: il service worker aggiorna
l'app in sottofondo e al secondo avvio la schermata è diversa. Chi ci lavora se ne
accorge inciampandoci, o non se ne accorge affatto — **e una cosa che non si sa
che c'è è una cosa che non si usa.**

In ufficio, all'avvio, un pannello dice cosa è cambiato. Si vede **una volta sola
per versione**, e si riapre dalla versione in fondo alla barra: chiuso e basta,
quello che c'era scritto sparirebbe per sempre.

**Sul telefono non c'è, ed è una decisione, non una dimenticanza.** Il telefono lo
usa la stessa persona che decide le modifiche: annunciargliele vorrebbe dire
raccontargli quello che ha appena chiesto. In ufficio invece ci lavora anche chi le
modifiche non le ha chieste, ed è lì che non saperle costa. Se un giorno il
telefono passasse a qualcun altro, questa ragione cade e il pannello va aggiunto —
la barra dell'aggiornamento che c'è già dice *che* è cambiato qualcosa, mai *cosa*.

**Scrivere una riga in `NOVITA` è parte della modifica**, come alzare il numero di
`CACHE` in `sw.js`. Una voce in cima, la data di oggi, e **cosa si vede di
diverso** — non cosa è cambiato nel codice: chi legge sta per cominciare a
lavorare, non a programmare. Le righe sono poche e corte apposta, e il `**grassetto**`
serve a far trovare quella che interessa senza rileggerle tutte.

`VERSIONE_APP` **è** la novità più recente, non un numero a parte: due numeri da
tenere allineati a mano divergono al primo che si dimentica.

**La prima volta in assoluto se ne mostra una sola**, e lo stesso vale per una
versione che non si riconosce — un salto indietro, una voce tolta. Scaricare
addosso tutta la storia a chi apre l'app non è un annuncio, è un muro. Saltandone
una, al prossimo avvio se ne vedono due: è il caso di chi apre l'app ogni tanto,
ed è il motivo per cui si tiene un elenco invece di un solo testo.

Quali novità sono già state lette sta in `localStorage`, non nella cartella: è una
cosa di **questo PC e di questo browser**, e perderla vuol dire rivedere un
pannello, non perdere lavoro. In navigazione privata semplicemente si rivede.

Il pannello **non si chiude cliccando fuori**: uno che sparisce per un clic
distratto non l'ha letto nessuno. Il bottone è uno solo e sta sotto il testo.

## Richieste in attesa

Quello che è stato chiesto e si farà più avanti sta in `RICHIESTE.md`, con cosa
tocca e cosa resta da decidere. Prima di cominciare qualcosa di nuovo, guardare
lì: può darsi che sia già stato ragionato.

## Cose da sapere prima di metterci mano

- L'interfaccia usa `onclick="funzione()"`, quindi le funzioni devono restare
  globali. È il motivo per cui `index.html` non è diviso in moduli ES: servirebbe
  riscrivere tutti i gestori, senza che si veda nulla di nuovo.
- Gli id finiscono dentro stringhe JavaScript dentro attributi HTML: passarli da
  `perOnclick()`, o un cognome come "Dall'Oglio" rende il bottone inerte.
- I flag sul modello dei dati sono `'Sì'` o stringa vuota, non booleani, e vanno
  letti con `isSi()`: i backup vecchi contengono di tutto.
- I target azoto/potassio non stanno sul cliente ma sulla fascia, e si
  ricalcolano con `applicaFasce()` a ogni caricamento e dopo ogni modifica.
- L'aggancio tipo → voce sta su `TIPI_DEFAULT`, in un posto solo. `VoceID` vuoto
  non è una dimenticanza: potature, taglio prato e arieggiatura sono manodopera,
  già contata dalle ore, e collegarle vorrebbe dire fatturarle due volte.
- Tipi e voci nuovi arrivano anche su un telefono che ha già il suo archivio, ma
  **una volta sola**: si aggiungono a `DEFAULT_ARRIVATI_DOPO`, e
  `aggiungiDefaultArrivatiDopo()` li mette dove mancano e se lo segna in
  `defaultAggiunti`. Chi ne cancella uno apposta non se lo ritrova. È
  un'aggiunta, non una conversione: non alza `VERSIONE_DATI`.
- I tipi di operazione di partenza hanno identificativi parlanti e stabili
  (`concimazione`, `potatura-siepi`…) perché il codice li cerca per
  identificativo e mai per nome: chi rinomina un tipo non deve svuotare il
  riquadro del prato sulla scheda cliente.
- Sulle operazioni il campo è `Quantita` con la sua `Unita`. Si chiamava
  `Dose_kg` e mentiva: i liquidi sono in litri e le piante si contano a numero.
- `saveVisita()` riparte da `{ ...precedente }`. Il modulo della visita non
  conosce tutti i campi — il conto si compila altrove — e ricostruire l'oggetto
  da zero cancella quello che non vede. È già successo.
- Le pagine che sono testo nudo, non schede, devono darsi il margine laterale
  da sole: `#content` non ne ha, e gli importi finiscono oltre il bordo.
- Il pacchetto è dichiarato `"type": "module"`: da riga di comando un
  `require('./rapportino.js')` non esporta niente, senza errori. Per provarlo fuori
  dal browser lo si carica con `vm`, come fa il giro di prova con lo script `.gs`.
- `<input type="number">` **rifiuta la virgola**, e la virgola è come si scrivono
  i decimali qui: «0,4» diventa una casella vuota e il conto non si fa. I campi
  dei numeri sono `type="text" inputmode="decimal"`, e il valore passa da
  `numeroScritto()`. Il listino era già così; il preventivo no, finché un test non
  ha provato a scriverci dentro per davvero.
- Due colonne attaccate di una tabella si leggono come una parola sola: «Q.tàUM»
  in testa e «90n» sotto, perché le celle numeriche non hanno margine a destra.
  Le celle di una tabella **si toccano sempre** — il margine sta dentro — quindi
  una prova che misura i riquadri non vede niente: va misurato il **testo**.
- La regola generale dei campi (`input[type=text]`, a tutta larghezza) sta **sotto**
  quelle che li stringono: a parità di peso vince lei. `input.stretto` era scritta
  così e non valeva da nessuna parte — nel preventivo un «1» stava in una casella
  larga mezzo schermo. Una regola che stringe un campo di testo dice anche il tipo
  (`input[type=text].stretto`).
- Nel preventivo i **componenti** di una riga a corpo sono righe della stessa
  tabella (`tr.componenti`), non una tabella dentro una cella: con una tabella loro
  le colonne non cadevano sotto quelle della riga, e l'occhio non scendeva dritto.
  Per lo stesso motivo le schede delle voci sono `<tbody>` della stessa tabella, non
  riquadri separati. E una prova che **misura** quelle righe deve prima aprire la
  voce: chiuse non occupano niente, e misurano zero senza che niente fallisca.
- Una colonna della lavagna cresce fino al suo contenuto più largo e sborda su
  quella accanto: è già successo con la fila `−/1 mezza/+`, che non andava a capo
  e spingeva le ore sopra il «MATTINA» del giorno dopo. Si vede solo a occhio, per
  questo il giro di prova **misura** lo sbordo su una finestra stretta.
- Lo stesso vale nei pannelli: il margine lo dà `.drawer-body`, non `.drawer`.
  Quello che si vede va lì dentro, o campi e bottoni arrivano a filo dello
  schermo. È già successo al pannello della prenotazione.
