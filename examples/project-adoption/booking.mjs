/** One shared room and time slot. All callers use the same in-memory owner. */
export function createBookingDesk() {
  let slot = { version: 0, holder: null }
  const receipts = new Map()

  function submit({ requestId, action, actor, expectedVersion }) {
    if (![requestId, actor].every(x => typeof x === "string" && x.trim()) ||
        !["reserve", "cancel"].includes(action) ||
        !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return { outcome: "invalid" }
    }
    const fingerprint = JSON.stringify([action, actor, expectedVersion])
    const prior = receipts.get(requestId)
    if (prior) {
      return prior.fingerprint === fingerprint ? { ...prior.result } : { outcome: "id-reused" }
    }

    let outcome
    if (expectedVersion !== slot.version) outcome = "stale"
    else if (action === "reserve" && slot.holder !== null) outcome = "occupied"
    else if (action === "cancel" && slot.holder !== actor) outcome = "not-holder"
    else {
      slot = { version: slot.version + 1, holder: action === "reserve" ? actor : null }
      outcome = "saved"
    }
    const result = { outcome, version: slot.version }
    receipts.set(requestId, { fingerprint, result })
    return { ...result }
  }

  return { submit, read: () => ({ ...slot }) }
}
