// Exercise both private descriptors on synthetic records. No cloud registration or user workspace.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { openPrototypeMcp } from "./prototype-mcp-client.mjs";
import coreApi from "../apps/desktop/core-client.cjs";
import access from "../apps/desktop/local-access.cjs";

if (!process.argv[2] || !process.argv[3]) throw Error("Pass the Core binary directory and an existing scratch directory");
const exe = name => resolve(process.argv[2], name + (process.platform === "win32" ? ".exe" : ""));
const data = await mkdtemp(join(resolve(process.argv[3]), "architect-plugin-"));
const core = new coreApi.CoreClient(exe("architect-core"), join(data, "example.sqlite"));
const profiles = [], clients = [];
try {
  const { id: projectId } = await core.call("project.create", { name: "Booking example" });
  async function connect(mode, write) {
    const profile = new access.LocalAccess(core, data, exe("architect-mcp"), () => {}, () => {}, mode);
    profiles.push(profile);
    await profile.enable(projectId, write, { remoteAcknowledged: mode === "remote" });
    const client = openPrototypeMcp(exe("architect-mcp"), profile.path);
    clients.push(client);
    await client.start();
    assert.equal((await client.call("project_overview", {})).projectId, projectId);
    return client;
  }
  const local = await connect("local", true), remote = await connect("remote", false);
  const id = randomUUID();
  const note = { id, title: "Booking receipt", kind: "Note", provenance: "Declared",
    summary: "Room 0017", body: "Caffè ☕ — booked.\n" + "History. ".repeat(450) };
  const created = await local.call("create_knowledge", note);
  assert.equal(created.saved, true);
  const revision = created.revision;
  for (const [mode, client] of [["local", local], ["remote", remote]]) {
    let calls = 0, bytes = 0;
    async function read(name, args) {
      const result = await client.raw(name, args);
      assert.notEqual(result.isError, true);
      const text = result.content[0].text;
      calls++;
      bytes += Buffer.byteLength(text);
      return JSON.parse(text);
    }
    // Same question and available inputs for both routes. Session setup is excluded.
    const hit = (await read("search_knowledge", { query: note.title, limit: 1 })).items[0];
    assert.equal(hit.id, id);
    const meta = await read("get_knowledge", { id: hit.id, revision: hit.revision });
    assert.equal(meta.summary, note.summary);
    const baseline = { calls, bytes };
    calls = bytes = 0;
    const direct = await read("get_knowledge", { id, revision, field: "summary" });
    assert.equal(direct.value, meta.summary);
    assert.equal(direct.nextOffset, null);
    assert.ok(bytes < baseline.bytes);
    console.log(mode, "summary, MCP text only", { baseline, direct: { calls, bytes } });
    let body = "", bodyOffset = 0;
    do {
      const page = await read("get_knowledge", { id, revision, bodyOffset, budgetBytes: 1200 });
      body += page.body;
      assert.ok(page.nextOffset === null || page.nextOffset > bodyOffset);
      bodyOffset = page.nextOffset;
    } while (bodyOffset !== null);
    assert.equal(body, note.body);
  }
  const edit = { id, revision, patch: { summary: "Released" } };
  assert.equal((await remote.raw("update_knowledge", edit)).isError, true);
  const saved = await local.call("update_knowledge", edit);
  assert.equal(saved.saved, true);
  assert.equal((await local.raw("update_knowledge", { ...edit, patch: { summary: "Stale" } })).isError, true);
  const current = await remote.call("get_knowledge", { id, field: "summary" });
  assert.equal(current.value, edit.patch.summary);
  assert.equal(current.revision, saved.revision);
  console.log("PASS UTF-8 windows, independent grants, stale write rejected and current value recovered");
} finally {
  await Promise.all(clients.map(client => client.close()));
  for (const profile of profiles) profile.disable();
  core.stop();
  await rm(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
