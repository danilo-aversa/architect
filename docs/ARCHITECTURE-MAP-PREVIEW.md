# Architecture Map preview — isolated branch only

This is an unpacked Windows preview, not a production installer. It belongs to feature/architecture-map.

**Do not open the production database or share the production storage locator.** This preview migrates its database to schema 15. The production version may reject a newer schema. Use a fresh storage directory outside the extracted application, or restore a copy of a backup into an independently configured preview workspace.

Extract the artifact into a new directory, e.g. H:\dev\architect-map-preview. Start the extracted Architect.exe with an explicit, new locator outside the executable's directory:

    & 'H:\dev\architect-map-preview\dist\win-unpacked\Architect.exe' '--architect-storage-config=H:\dev\architect-map-preview\MapPreview.storage.json'

Adjust the executable path to match the extracted artifact. At the storage chooser select a new directory that is not your production storage and not the application directory. No tunnel, plugin or production installer changes are needed. Do not select the live Architect Data folder.

The packaged smoke uses a disposable, independently configured SQLite database, real Electron IPC and a real local MCP client. The artifact is uploaded only on successful smoke, not as a GitHub Release.
