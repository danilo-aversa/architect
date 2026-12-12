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
// Only observed, same-origin paths participate. Changes live for this page
// only, so switching scenarios or taking a new capture resets the examples.
if (responses.size) {
  const localFetch = window.fetch.bind(window);
  for (const [path, rows] of responses) {
    for (const row of rows) {
      if (/\/(users|people|members|customers)$/.test(path)) {
        row.email = row.name.toLowerCase().replaceAll(" ", ".") + "@example.test";
        row.role = row.id === 1 ? "Editor" : "Viewer";
      }
      if (/\/(products|catalog|items)$/.test(path)) {
        row.name = row.title = row.id === 1 ? "Graphite notebook" : "Linen folder";
        row.price = row.id === 1 ? 12.50 : 8;
        row.stock = row.id === 1 ? 24 : 5;
      }
    }
  }
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const path = url.pathname.replace(/\/$/, "");
    const slash = path.lastIndexOf("/");
    const parent = path.slice(0, slash);
    const collection = responses.has(parent) && (!responses.has(path) || /^\d+$/.test(path.slice(slash + 1))) ? parent : path;
    if (url.protocol !== location.protocol || url.host !== location.host || !responses.has(collection)) {
      return localFetch(input, options);
    }
    const fail = (status, error) => Response.json({error}, {status});
    if (scenario === "unavailable") return fail(503, "Demo service temporarily unavailable");
    const rows = responses.get(collection);
    const key = collection === path ? null : path.slice(slash + 1);
    const index = key === null ? -1 : rows.findIndex(row => String(row.id) === key);
    const method = (options?.method || input.method || "GET").toUpperCase();
    if (key !== null && index < 0) return fail(404, "Record not found");
    if (method === "GET") return Response.json(key === null ? rows : rows[index]);
    if (key !== null && method === "DELETE") {
      rows.splice(index, 1);
      return new Response(null, {status:204});
    }
    if (key === null ? method !== "POST" : !["PATCH", "PUT"].includes(method)) {
      return fail(405, "Unsupported demo operation");
    }
    let body;
    try {
      body = await new Request(input, options).json();
    } catch { return fail(400, "Expected a JSON record"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "Expected a JSON record");
    if (method === "POST") {
      const id = rows.reduce((max, row) => Math.max(max, row.id), 0) + 1;
      rows.push({...body, id});
      return Response.json(rows.at(-1), {status:201});
    }
    rows[index] = {...(method === "PATCH" ? rows[index] : {}), ...body, id:rows[index].id};
    return Response.json(rows[index]);
  };
}

function openScreen(label, ready) {
  if (!label) return;
  const steps = Array.isArray(label) ? [...label] : [label];
  const end = performance.now() + 4500;
  document.documentElement.setAttribute("data-architect-navigating", "");
  function select() {
    const control = steps.length && [...document.querySelectorAll("button:not(:disabled)")].find(b =>
      (b.getAttribute("aria-label") || b.textContent.trim()) === steps[0] && b.getClientRects().length);
    if (control) {
      control.click();
      steps.shift();
    }
    if (!steps.length && (!ready || ready())) document.documentElement.removeAttribute("data-architect-navigating");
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
