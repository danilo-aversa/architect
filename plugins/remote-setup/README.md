# Architect Remote — configurazione privata ChatGPT cloud

Questa distribuzione contiene la libreria completa delle Skill di Architect, il manifest e lo script per generare il plugin con il tuo ID di registrazione MCP. **Non caricare questo archivio di configurazione direttamente come plugin.** Non richiede Codex né un esecutore locale di ChatGPT; Architect e il tunnel-client devono però essere attivi sul computer che ospita i dati.

1. Nella versione corrente di Architect crea/seleziona il progetto. Apri AI context → Remote connection, scegli le informazioni da condividere, lascia disattivate le scritture per la prima prova e abilita il grant remoto. Copia il comando tunnel.
2. Crea un tunnel dedicato in OpenAI Platform (https://platform.openai.com/settings/organization/tunnels); associa il workspace ChatGPT corretto. Installa tunnel-client seguendo https://developers.openai.com/api/docs/guides/secure-mcp-tunnels. In Architect, usa Tunnel manager per indicare il client, l'ID del tunnel e la chiave runtime. Salva la configurazione del trasporto e avvia il tunnel; l'avvio automatico è facoltativo. Le autorizzazioni dei singoli progetti vengono salvate separatamente. Il cambio progetto non richiede un nuovo tunnel, un nuovo plugin o una modifica alla configurazione. La chiave viene cifrata tramite Windows DPAPI: non incollarla in chat, nel pacchetto o in GitHub. In alternativa usa il profilo manuale ufficiale.
3. Sul web, https://chatgpt.com/plugins → + → Add custom MCP server → Tunnel. Seleziona il tunnel di Architect, configura l'autenticazione richiesta e crea la connessione privata. Controlla che project_overview funzioni.
4. Verifica in Plugin Creator la connessione Architect e copia il valore `id` dell'app dal suo file `.app.json` (`asdk_app_...`). L'ID del plugin nell'URL (`plugin_asdk_app_...`) identifica un oggetto diverso. Non usare dati di Workbench, chiavi API o ID del tunnel.
5. Se l'account supporta il caricamento privato di plugin ZIP, dalla directory estratta esegui in PowerShell (sostituisci l'ID e il percorso):

    .\Bind-ArchitectRemote.ps1 -AppId "asdk_app_ID_REALE" -OutputZip "H:\Architect\Plugins\Architect-Remote.zip"

   In alternativa comunica il solo ID tecnico a ChatGPT per produrre il pacchetto; o usa Plugin Creator con il manifest e la cartella skills di questo bundle. L'ID non è un token, ma non pubblicarlo nel repository.
6. Carica lo ZIP finale tramite la funzionalità di upload privato se disponibile. Se non è disponibile, usa il flusso di creazione personale con Plugin Creator. Le opzioni dipendono da account e workspace. Non usare il portale di pubblicazione pubblica per questa configurazione privata.
7. Apri una nuova chat, seleziona Architect Remote e chiedi il nome del progetto corrente con project_overview. Verifica la risposta anche nel pannello AI context. Poi abilita, solo se voluto, la scrittura di un record di prova.

Il binder non apre il tunnel, non registra l'app e non verifica l'autenticazione. Genera uno ZIP con plugin.json, .app.json e skills, senza eseguibili o hook, senza segreti, senza URL inventati e senza AppData. La connessione MCP privata resta configurata separatamente. Riferimenti: https://developers.openai.com/plugins/build/plugins ; https://help.openai.com/it-it/articles/20001256-plugins-in-chatgpt.
