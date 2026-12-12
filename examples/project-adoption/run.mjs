import assert from "node:assert/strict"
import { randomUUID as uid } from "node:crypto"
import { mkdir, mkdtemp, copyFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { createBookingDesk } from "./booking.mjs"
import client from "../../apps/desktop/core-client.cjs"

const [executable, parent] = process.argv.slice(2)
if (!executable || !parent) throw Error("Provide the Architect Core executable and an output directory")
const output = resolve(parent)
await mkdir(output, { recursive: true })
const root = await mkdtemp(join(output, "booking-"))
const source = join(root, "source")
await mkdir(source)
await copyFile(new URL("./booking.mjs", import.meta.url), join(source, "booking.mjs"))
const core = new client.CoreClient(resolve(executable), join(root, "study.sqlite"))
const restored = new client.CoreClient(resolve(executable), join(root, "reopened.sqlite"))
const path = join(root, "room-booking.sqlite")
const name = "Room booking · Prototype study"
const title = "What does a retried reservation prove?"

try {
  const { id: projectId } = await core.call("project.create", { name, root: source })
  const call = (operation, args = {}) => core.call(operation, { projectId, ...args })
  const note = (kind, title, summary, body, provenance) =>
    call("note.save", { id: uid(), kind, title, summary, body, provenance, visibility: "AI" })

  const requirement = await note("Requirement", "Single occupancy",
    "Two clients can see the same free slot. Only one reservation may succeed.",
    "This example has one room and one time slot. A client can cancel its own reservation. A retried command must never reacquire a released room.", "Declared")
  const decision = await note("Decision", "Keep receipts separate from current state",
    "Use a stable command ID for retries and a slot version for competing changes.",
    "The prototype chooses a single in-memory owner to serialize writes. Recompute the screen from a fresh read after replay. A cached receipt describes an earlier command. Persistence, authenticated identity and cross-process locking remain open.", "Declared")

  const free = { id: uid(), name: "Available" }
  const held = { id: uid(), name: "Reserved" }
  const design = await call("architecture.save", {
    id: uid(), name: "Room slot", kind: "State machine", status: "Planned",
    description: "Only accepted transitions advance the current version.",
    model: {
      states: [free, held], initialState: free.id,
      transitions: [
        { id: uid(), from: free.id, to: held.id, trigger: "reserve", guard: "New command and exact version" },
        { id: uid(), from: held.id, to: free.id, trigger: "cancel", guard: "New command, holder and exact version" }
      ]
    }
  })
  const desk = createBookingDesk()
  const reserve = { requestId: "first", actor: "A", action: "reserve", expectedVersion: 0 }
  const saved = desk.submit(reserve)
  assert.deepEqual(saved, { outcome: "saved", version: 1 })
  const conflict = desk.submit({ ...reserve, actor: "B", requestId: "second" })
  assert.equal(conflict.outcome, "stale")
  assert.equal(desk.submit({ ...reserve, action: "cancel", requestId: "third", expectedVersion: 1 }).version, 2)
  const replay = desk.submit(reserve)
  assert.deepEqual(replay, saved)
  assert.deepEqual(desk.read(), { holder: null, version: 2 })
  const observation = await note("Note", "Replay after cancellation",
    "The repeated reservation returns the original success at version 1. The room remains free at version 2.",
    "Simulated two clients in one process. B submitted a command from version zero after A booked. The desk rejected it as stale. A then cancelled. Replaying A's original request did not change occupancy.", "Observed")

  const prototype = await call("architecture.save", {
    id: uid(), name: "In-memory booking desk", kind: "Component", status: "Implemented",
    description: "Reference example for one process only. The consumer reads the current slot after receiving a receipt.", model: {}
  })
  const edge = (from, targetKind, target, relation, rationale) =>
    call("architecture.edge.create", { id: uid(), fromId: from.id, targetKind, targetId: target.id, relation, rationale })
  await edge(prototype, "entity", design, "implements", "Two successful transitions in the single-process example.")
  await edge(design, "note", requirement, "requires", "Only one holder per slot.")
  await edge(prototype, "note", observation, "documents", "The receipt and the current version can differ.")
  await edge(design, "note", decision, "justified-by", "Retries must preserve the newer state.")

  await call("repository.scan")
  let status
  const stop = Date.now() + 15000
  do {
    status = await call("repository.status")
    if (status.status === "ready") break
    if (status.status !== "scanning" || Date.now() >= stop) throw Error("Booking example scan failed or timed out")
    await wait(50)
  } while (true)
  const hit = await call("repository.semantic.search", {
    generation: status.generation, kind: "symbols", matchMode: "exact", query: "createBookingDesk", limit: 3
  })
  const fact = hit.items.find(item => item.name === "createBookingDesk" && item.path === "booking.mjs")
  assert.ok(fact, "Missing example declaration")
  const { startByte, endByte } = fact.declarationRange
  const anchor = await call("architecture.edge.create", {
    id: uid(), fromId: prototype.id, targetKind: "source", relation: "evidence",
    rationale: "Command validation, receipts and version checks.",
    source: { path: fact.path, hash: fact.hash, generation: hit.generation, startByte, endByte }
  })
  assert.equal((await call("architecture.source.inspect", { id: anchor.id })).state, "verified")

  const documentId = uid()
  await call("document.save", { id: documentId, title: "Booking and recovery", summary: title })
  const section = await call("document.section.save", {
    documentId, id: uid(), title,
    body: "A reserves from version 0. B receives a stale result. A cancels and then retries the original command. Show the current availability after the replay. Never infer occupancy from the old success alone.",
    blockEdits: [{
      op: "put", id: uid(), kind: "diagram", title: "Commands and state", summary: "Replay is a read of an existing receipt.",
      payload: { source: "stateDiagram-v2\n[*] --> Available\nAvailable --> Reserved: reserve\nReserved --> Available: cancel\nAvailable --> Available: replay first receipt" }
    }]
  })
  await edge(prototype, "section", section, "documents", "Follow the two clients through the conflict.")
  const work = await call("work.save", {
    id: uid(), requestId: uid(), title: "Recover across a restart", owner: "Example designer", area: "Recovery",
    status: "Open", priority: "Normal", objective: "Extend the replay example to a durable store without double booking.",
    nextAction: "Decide which slot version and receipt must commit together. Simulate a crash after the write and before the reply.",
    links: [decision.id, observation.id, section.id].join(" | ")
  })
  await edge(prototype, "work", work, "relates-to", "The example retains results only while the process lives.")
  await call("project.package.export", { path, includeAssets: false })

  const imported = await restored.call("project.package.import", { path })
  assert.equal(imported.project.id, projectId)
  assert.equal(imported.project.root, null)
  assert.equal(imported.counts.content_block_versions, 1)
  const task = await restored.call("work.get", { projectId, id: work.id })
  assert.ok(task.links.includes(observation.id))
  const result = await restored.call("note.get", { projectId, id: observation.id })
  assert.equal(result.summary, observation.summary)
  console.log("Portable study saved and reopened", path)
} finally {
  restored.stop()
  core.stop()
}
