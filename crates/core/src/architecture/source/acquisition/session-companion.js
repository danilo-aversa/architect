// The original app already offers a browser-only storage backend.
// This IndexedDB belongs to the prototype's isolated origin.
const url = new URL(location.href);
if (!url.hash || parameters.has("architect.scenario")) {
  url.hash = ({characters:"#/characters", workspace:"#/adventures", settings:"#/settings", adventure:"#/library/harbour"})[scenario] || "#/library";
}
history.replaceState(null, "", url);
if (parameters.has("architect.theme")) localStorage.setItem("session-companion:theme:v1", theme);

// The split application can display a static loading message while modules
// and stores open. The actual destination must be ready for inspection.
const destination = {
  "#/characters": '.sc-c-shell[aria-busy="false"] .sc-c-heading h1',
  "#/library": ".sc-library .sc-count",
  "#/library/harbour": ".sc-detail-heading h2",
  "#/settings": ".sc-preferences-theme",
  "#/adventures": '.sc-meridian-library[aria-busy="false"]'
}[url.hash];
if (destination) openScreen([], () => document.querySelector(destination)?.getClientRects().length);
const opening = indexedDB.open("session-companion-local", 1);
opening.onupgradeneeded = () => {
  const catalogue = opening.result.createObjectStore("adventures", {keyPath:"id"});
  catalogue.add({schemaVersion:1,id:"harbour",title:"The glass harbour",summary:"A lighthouse keeper has found a map of a forgotten island."});
  catalogue.add({schemaVersion:1,id:"archive",title:"The silent archive",summary:"Investigate the missing letters in the old city library."});
};
opening.onsuccess = () => opening.result.close();
