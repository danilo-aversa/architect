# Recovery after interruption

## Identify the promise

Trace one request through its actual producer, state owner and consumer. Record what identifies the request, what the consumer can observe and what would prove completion. A relative command issued tomorrow may describe a different target. A received snapshot can describe state without acknowledging a command. Keep the existing path, a proposed guarantee and a deliberately weaker control in separate cases.

## Pick the boundary that can disprove it

| Risk | Experiment on an authorized disposable copy | Decisive observation |
| --- | --- | --- |
| The caller missed a reply | Stop the child after the service returns and before the test caller receives the reply. Reopen, vary the clock if relevant and repeat the same arguments. | Compare the stored effect with the second result. Check whether the service accepts a request identity. |
| A saved value is mistaken for a receipt | For the proposal, interrupt before and after commit. In the control, persist only the visible effect. Perform a later edit before retrying. | The same value can accompany a missing receipt. Compare the original reply and current state separately. Try reusing the identity with different inputs. |
| The same final state could come from two histories | Have a child exit immediately before or after the real commit, with no reply. Apply the same intervening actions until both histories have identical visible state and version. | Look up the original key **before** retrying. Record the saved response, the repeat result and the final row separately. A retry can create the first receipt. |
| Another writer can invalidate a choice | Force each writer to obtain the lock first in a separate run. Confirm contention on a second connection. | Check for a rejected stale choice and survival of the later edit. Count observed orders in free races separately. |
| A replacement endpoint reuses a sequence | Delay a reply, replace one endpoint, reuse the number and try both a different and an identical result. Repeat for the other endpoint. | Compare the pending and confirmed identities even when the visible output matches. Deliver a duplicate and a later valid request to check recovery. |
| The authority restarts with a pending decision | Stop it with a proposal open. Give a fresh process only the historical summary. Hold old replies separately. Repeat the number, scene and receiver IDs. Compare reused and fresh publisher identities. | Check idle state, explicit send and old and fresh replies. For a live channel, separately observe arrival, the subscriber callback and what is known about the physical display. |
| Confirmation is delayed | Compare one relative command with a target fixed at preview. Delay by one clock tick, reach the proposed instant and let another client answer or start a session. | Read the saved instant and the open session again. A new session can be lost even when the due time and version looked unchanged. Check the observation and the write in one transaction. |
| Two publishers overlap | Keep both live. Observe natural delivery, then release the same messages in both orders. Close each publisher in a separate run. | Separate a cleared callback, explicit blackout and a returning older scene. Check whether a late close clears a newer selection. |
| A source goes silent without closing | Control the last contact relative to the periodic check. Test either side of the threshold, equality and a packet after expiry but before the next check. Repeat with a rival and with no first contact. | Record the gap, first observed clear and its cause. Compare fresh and earlier addresses after a new choice. Split recovery time into the wait for selection and the wait for the next accepted frame. Label the clock used. |
| The subscriber pauses | Record actual suspension and resume events, interval ticks and callbacks on the same timeline. Compare an active control with a paused page, a queued message and a rival. | Distinguish timer suspension from message delivery. Check the previous and fresh addresses. Measure first accepted contact from resume. Keep a controlled clock separate from browser observations. |

Select only relevant rows. Record the precise stop point and observation surface. A thrown exception, child termination and power loss test different conditions. For a channel, name the actual transport, substituted clock or renderer and untested routes.

## Decide what still holds after a change

Separate the identity of the operation, the evidence that remains and the state now visible. Pick the change that could make the earlier claim misleading.

| Change | Comparison to run | Question to preserve |
| --- | --- | --- |
| A result expires | Compare an expired ID, an unused ID and a retained retry after another edit. Try the original inputs and then the same ID with an updated precondition and a different action. Include the old writer. | A stale retry may fail even when a changed request can reuse the ID. If the design keeps a marker, what does the old reader show, how long is the key reserved and what remains stored? |
| Content changes under a retained ID | Keep the request, input fingerprint and business version fixed. Correct one result field. Separately reorder the JSON properties and try an edit followed by restoration. | Compare the fields the decision actually uses in a single read view. Document the typed representation and its limits. A digest can disclose guesses and cannot reveal an edit undone between reads. |
| A member disappears | Compare the intended set with the connected set after one confirmation. Rejoin using a new session. Deliver the old reply, an old disconnect and a current reply. | Is a destination temporarily absent or explicitly removed? Check the named outcomes, numerator and denominator against the agreed rule. |
| A verified history changes | Keep count and last ID stable. Change one earlier result to break replay. Separately change a valid input while preserving replay. Interleave a second writer between comparison and retrieval. | Does the answer refer to one consistent read view? A changed digest may still describe a valid history. Restoring the same content can hide intervening events. |

When comparing history, name the rules and inputs covered by the baseline. Verify the baseline independently. A digest over every row still reads every row. Count that work before proposing a performance improvement. Keep any write path's validation explicit.

For a report, decide whether all answers must describe one moment. Compare independent reads, a bounded group in one read transaction and a check against an earlier reference. Hold the ordered requests constant. First verify identical results on unchanged data. Then commit a change after the first check and ask for the same key again. Distinguish an earlier snapshot, mixed observations and a stopped comparison. Measure setup separately from per-request work.

When membership changes, record the old result before applying the new set. Compare cancellation, confirmation and a reconnect during the choice. Deliver a late answer from the previous send. Check both historical and current counts. The new count alone can hide a rewritten history.

For an interrupted list, preserve order and repeated requests. Compare the first position you could no longer verify with the first earlier answer that changed on a fresh read. Count historical records visited as well as duplicate answers. A valid restart may cost less than checking every remaining item. Compare the same set after swapping one member for another without changing the count.

When pages cross a process boundary, compare a frozen result with a reference checked once per group. Include a repeated inquiry across the gap, a correction near the beginning and an unrelated append. Count setup, work after the pause and transferred bytes separately. Check whether the snapshot discloses results the operator has yet to request.

For a change of operator, test a reconnect that leaves the summary unchanged. Ask which live facts the summary omits, whether an old confirmation can still act, and who can cancel the successor's choice. Compare a fresh decision with automatically replaying the old intent.

## Identify the authoritative history

For an uncertain submission, check where the caller retains the key and exact input before the first send. Distinguish an absent record on a successful read from a failed lookup, an inaccessible archive or an identity conflict. Keep a changed precondition separate from a repeat of the old command.

If backups or copies matter, compare an independent store using the same key with a copy made before the operation. The copy may retain the store ID. Let both reach the same visible state, then compare their receipts before another write. Identify the evidence that would select the authoritative history. Leave the choice open if the system cannot establish it.

For a deliberate restore, test one ticket from before the copy, one from after it and one unsubmitted command that still fits the item. State which history owns each receipt and what a new action requires. Test the behavior of another writer that kept the previous copy open.

Compare an unsent request with the same request committed after the backup. If both copies look identical, try an independent journal. Interrupt once after claiming the request and once after committing the change. Restore just the application, then both stores together. Count repeated effects across histories and valid actions left waiting separately. State which evidence must survive and who may resolve a disagreement.

Compare two distinct requests for the same item on both open copies. Check who may accept a return. If the design selects one writer, run a transfer before, during and after a write. Observe contention separately from the inventory comparison after commit. Switch away and back, then try the old choice. An equal visible balance may hide different versions or histories. Record which callers participate and which commits survive a lost reply.

## Check what the reader already received

After one page, inspect the actual data sent to the reader. Count positions displayed, retained on the device and still held by the service. Put a repeated key across two pages and a different key only on the next page. Withdraw access to each in separate trials. Compare earlier disclosures, subsequent deliveries and a fresh lookup. Restore permission after an intervening change to distinguish historical answers from current ones. State when the permission decision was made and whether a change before delivery was tested.

## Recover the evidence in a new conversation

Use the live assignment and the linked observation, design and open question. Read the specified case keys with their scope and outcome. Verify the proposed transition and the weaker control in source. Explain which result the control cannot distinguish. End with the smallest unresolved experiment and the invariant it must preserve. Keep an evidence review separate from executing that experiment.
