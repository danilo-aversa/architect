# Recovery after interruption

## Identify the promise

Trace one request through its actual producer, state owner and consumer. Record what identifies the request, what the consumer can observe and what would prove completion. A relative command issued tomorrow may describe a different target. A received snapshot can describe state without acknowledging a command. Keep the existing path, a proposed guarantee and a deliberately weaker control in separate cases.

## Pick the boundary that can disprove it

| Risk | Experiment on an authorized disposable copy | Decisive observation |
| --- | --- | --- |
| The caller missed a reply | Stop the child after the service returns and before the test caller receives the reply. Reopen, vary the clock if relevant and repeat the same arguments. | Compare the stored effect with the second result. Check whether the service accepts a request identity. |
| A saved value is mistaken for a receipt | For the proposal, interrupt before and after commit. In the control, persist only the visible effect. Perform a later edit before retrying. | The same value can accompany a missing receipt. Compare the original reply and current state separately. Try reusing the identity with different inputs. |
| Another writer can invalidate a choice | Force each writer to obtain the lock first in a separate run. Confirm contention on a second connection. | Check for a rejected stale choice and survival of the later edit. Count observed orders in free races separately. |
| A replacement endpoint reuses a sequence | Delay a reply, replace one endpoint, reuse the number and try both a different and an identical result. Repeat for the other endpoint. | Compare the pending and confirmed identities even when the visible output matches. Deliver a duplicate and a later valid request to check recovery. |

Select only relevant rows. Record the precise stop point and observation surface. A thrown exception, child termination and power loss test different conditions. For a channel, name the actual transport, substituted clock or renderer and untested routes.

## Recover the evidence in a new conversation

Use the live assignment and the linked observation, design and open question. Read the specified case keys with their scope and outcome. Verify the proposed transition and the weaker control in source. Explain which result the control cannot distinguish. End with the smallest unresolved experiment and the invariant it must preserve. Keep an evidence review separate from executing that experiment.
