// The original app already offers a browser-only storage backend.
// This IndexedDB belongs to the prototype's isolated origin.
const url = new URL(location.href);
if (!url.hash || parameters.has("architect.scenario")) {
  url.hash = ({workspace:"#/adventures", settings:"#/settings", library:"#/library"})[scenario] || "#/library";
}
history.replaceState(null, "", url);
const opening = indexedDB.open("session-companion-local", 1);
opening.onupgradeneeded = () => {
  const catalogue = opening.result.createObjectStore("adventures", {keyPath:"id"});
  catalogue.add({schemaVersion:1,id:"harbour",title:"The glass harbour",summary:"A lighthouse keeper has found a map of a forgotten island."});
  catalogue.add({schemaVersion:1,id:"archive",title:"The silent archive",summary:"Investigate the missing letters in the old city library."});
};
opening.onsuccess = () => opening.result.close();
