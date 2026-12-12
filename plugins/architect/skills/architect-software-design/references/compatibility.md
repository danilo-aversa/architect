# Compatibility during a migration

Use this route when a client retries a previous request, when a changed rule affects stored history or when multiple versions might share data.

## Find the first change a user can observe

Pick one action whose state looks correct under both versions. Save the original request identity, inputs, reply and resulting state. Repeat it with a new identity, then retry the original after a later transition and a restart. Check reuse of the same identity with different inputs separately. Limit the exercise to an authorized copy with reproducible data.

In a single-room example the holder asks for the same room again. The old rule answers “occupied”. The new one answers “already held”. Both leave the same person in the room. A retry of an old request must recover its earlier answer even after the holder cancels. Document whether this guarantee applies in the actual product.

## Compare the versions

Keep the schema version, rule used by each request and current business state version distinct. Replay the old sequence under the new rule on a copy. Record the first different result and any subsequent state change. Compare against a replay using the rule captured for each request. Preserve an unknown as a question if the earlier rule cannot be reconstructed.

| Experiment | Check |
| --- | --- |
| Interrupt the change inside its transaction | Inspect schema, marker and rows after reopening. Distinguish an injected exception from a terminated process. |
| Change one saved reply in a synthetic input | Identify the first incompatible request and verify the source copy was preserved. |
| Use an old writer before the first different reply | Look for a new record silently assigned a historical default. Retry it from the new client. |
| Use an old reader after that reply | Compare readability with the actual final state. A write restriction cannot teach an old reader a new rule. |
| Apply a proposed restriction early and late | Include an already open client. Distinguish future writes prevented from past receipts preserved. |

If versions cannot coexist, identify when to stop each client and where a return to the original copy would discard new writes. State which recovery path has been tested. Preserve acknowledged results unless the product explicitly defines corrections.

## Leave a reproducible question

Record cases in a Register with a stable key, action, expected result and evidence. Link the observation and the design decision separately to the next Work Item. Give the successor a case key, a precise unresolved question and the constraint they must preserve. A shortcut for a known request, for example, may skip validation of unrelated history. Compare the returned receipt and the validation coverage before comparing speed.
