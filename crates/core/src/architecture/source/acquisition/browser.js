const parameters = new URLSearchParams(location.search);
const scenario = parameters.get("architect.scenario") || "populated";
const empty = scenario === "empty";
const theme = parameters.get("architect.theme") === "light" ? "light" : "dark";

// The local copy is deliberately editable. No network or host credential is
// necessary to change the response, its shape, or the selected scenario.
const records = [
  {id: 1, title: "Plan the release", name: "Alex Morgan", completed: true, status: "Done"},
  {id: 2, title: "Review the prototype", name: "Sam Lee", completed: false, status: "Open"}
];
const responses = new Map(endpoints.map(path => [path, empty ? [] : structuredClone(records)]));
if (responses.size) {
  const localFetch = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !responses.has(url.pathname)) return localFetch(input, options);
    const method = options?.method || input.method || "GET";
    if (method !== "GET") return new Response(null, {status: 405});
    return Response.json(responses.get(url.pathname));
  };
}

function openScreen(label) {
  if (!label) return;
  const steps = Array.isArray(label) ? [...label] : [label];
  const end = performance.now() + 4500;
  document.documentElement.setAttribute("data-architect-navigating", "");
  function select() {
    const control = [...document.querySelectorAll("button:not(:disabled)")].find(b =>
      (b.getAttribute("aria-label") || b.textContent.trim()) === steps[0] && b.getClientRects().length);
    if (control) {
      control.click();
      steps.shift();
    }
    if (!steps.length) document.documentElement.removeAttribute("data-architect-navigating");
    else if (performance.now() < end) requestAnimationFrame(select);
  }
  requestAnimationFrame(select);
}

// A list row or repeated control needs an instance in addition to its source
// anchor. Leave ambiguous duplicates for the picker to report.
const mark = node => {
  if (node.nodeType !== 1) return;
  if (node.matches('[data-architect-id]') && !node.hasAttribute("data-architect-instance")) {
    const key = node.id || node.getAttribute("data-key") || node.getAttribute("aria-label") || node.getAttribute("title");
    if (key && key.length <= 120) node.setAttribute("data-architect-instance", key);
  }
};
new MutationObserver(records => {
  for (const record of records) for (const node of record.addedNodes) {
    mark(node);
    node.querySelectorAll?.("[data-architect-id]").forEach(mark);
  }
}).observe(document, {childList:true, subtree:true});
