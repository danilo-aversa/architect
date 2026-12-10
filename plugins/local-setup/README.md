# Architect Local — configurazione privata Windows

Questo archivio contiene le otto Skill canoniche e un binder PowerShell. Non è ancora un plugin collegato al tuo computer.

1. In Architect, apri AI context → Local connection, premi **Copy client configuration**. La configurazione è permanente; puoi autorizzare il progetto anche dopo l'installazione. La configurazione contiene i percorsi, non il token.
2. Estrai questo archivio in una directory scelta da te, apri PowerShell nella cartella estratta ed esegui (sostituisci il percorso):

    .\Bind-ArchitectLocal.ps1 -OutputZip "H:\Architect\Plugins\Architect-Local.zip"

   Il binder legge il JSON appena copiato negli appunti. In alternativa salva il solo JSON di configurazione copiato in un file e usa il parametro -ClientConfigPath. Non fornire il file mcp-local.json: contiene il grant privato.
3. Il binder verifica i percorsi e genera uno ZIP privato con plugin.json, mcp.json e le otto Skill. Il grant resta nella sua directory privata. Tieni il pacchetto nel tuo ambiente locale.
4. Per installare in Codex, usa invece `-OutputMarketplace` per generare una cartella marketplace privata pronta:

    .\Bind-ArchitectLocal.ps1 -OutputMarketplace "H:\Architect\Plugins\Architect-Local-Codex"
    codex plugin marketplace add "H:\Architect\Plugins\Architect-Local-Codex"

   Esegui il comando `codex plugin add` stampato dal binder. In una chat Codex con il plugin appena installato, verifica `project_overview`. Architect deve essere aperto e il grant attivo.
5. Per ChatGPT, segui la procedura separata di Architect Remote.

Per una chat worker, crea una concessione in **AI context → Local connection → Conversation grants** e usa **Copy worker configuration**. Esegui lo stesso binder con `-OutputMarketplace` e una cartella nuova. Registra la cartella e installa il plugin worker col comando stampato dal binder. Ogni grant worker ha un'identità di plugin distinta, così puoi mantenere installato anche Architect Local per la Direzione. Nella chat worker, seleziona il plugin corrispondente e verifica `current_chat`. Dopo un handoff usa il nuovo grant del successore.

Non occorre Node.js per il binder. Il pacchetto non installa o registra automaticamente il plugin in ChatGPT; il supporto effettivo del client e l'attivazione vanno verificati separatamente.
