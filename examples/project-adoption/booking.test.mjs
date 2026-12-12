import test from "node:test"
import assert from "node:assert/strict"
import { createBookingDesk } from "./booking.mjs"

const reservation = { requestId: "r1", actor: "A", action: "reserve", expectedVersion: 0 }

test("only one of two clients can book from the same observation", () => {
  const desk = createBookingDesk()
  assert.deepEqual(desk.submit(reservation), { outcome: "saved", version: 1 })
  const other = { ...reservation, actor: "B", requestId: "r2" }
  assert.deepEqual(desk.submit(other), { outcome: "stale", version: 1 })
  assert.equal(desk.submit({ ...other, requestId: "r3", expectedVersion: 1 }).outcome, "occupied")
  assert.equal(desk.submit({ ...other, requestId: "r4", expectedVersion: 1, action: "cancel" }).outcome, "not-holder")
  assert.deepEqual(desk.read(), { holder: "A", version: 1 })
})

test("replaying a receipt after cancellation never restores the old state", () => {
  const desk = createBookingDesk()
  const first = desk.submit(reservation)
  first.version = 100
  desk.read().holder = "B"
  assert.equal(desk.submit({ ...reservation, actor: "B" }).outcome, "id-reused")
  const cancel = { requestId: "r2", action: "cancel", actor: "A", expectedVersion: 1 }
  assert.deepEqual(desk.submit(cancel), { outcome: "saved", version: 2 })
  assert.deepEqual(desk.submit(reservation), { outcome: "saved", version: 1 })
  assert.deepEqual(desk.read(), { holder: null, version: 2 })
})

test("an invalid command does not consume an ID, a rejected valid command does", () => {
  const desk = createBookingDesk()
  assert.equal(desk.submit({ ...reservation, actor: "" }).outcome, "invalid")
  assert.equal(desk.submit(reservation).outcome, "saved")
  const rejected = { ...reservation, requestId: "r2" }
  assert.equal(desk.submit(rejected).outcome, "stale")
  assert.equal(desk.submit({ ...rejected, expectedVersion: 1 }).outcome, "id-reused")
  assert.deepEqual(desk.read(), { holder: "A", version: 1 })
})
