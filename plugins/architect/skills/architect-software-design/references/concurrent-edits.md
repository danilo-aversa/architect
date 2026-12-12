# Concurrent contract edits

Use this when an authorized editor needs to reconcile a stale or uncertain write. Keep the parent entity ID, revision, item ID, name, original values and the intended change. A name locates an item. The ID determines whether it is still the same item.

1. To compare several operations or check a dependency within a small contract, read `get_architecture_entity` once with `{"id":"<parent UUID>","field":"model","bodyOffset":0}`. Follow any continuation at the same revision. For one known item, use `field:"operations"` **with** `itemName:"borrow"`. The selectors `operations`, `fields` and `states` require `itemName`. They cannot list a collection. If named reads are unavailable, use `model`.
2. On conflict, read the current entity revision. If the name disappeared or returned a different ID, locate the original ID in the current complete model. A search hit can suggest the new name. Recheck identity before deciding.
3. Compare the earlier item, the proposal and current values. Keep a conflicting proposal separate from the current decision. A change to another property can alter the meaning of yours.

| Current evidence | Next action |
| --- | --- |
| The same ID already has the intended value | Verify the relevant dependencies. Record what you observed without assuming who made the change. Avoid a duplicate write. |
| Only an independent sibling changed | Preserve it. Apply the smallest still-valid change at the current parent revision if authorized. |
| The target property, a related input or a provider changed | Reconcile the behavior with the owner. Check the consumer and the failure case before applying a revised choice. |
| The target was renamed, removed or replaced | Check the original ID and new purpose. A replacement with the same label needs its own decision. |

For a client supporting `patch.modelItem`, send just the stable item ID and the intended properties. A full `patch.model` replaces the collection. When that is the only supported form, merge into a complete, current read. Updating the revision on an old payload can erase a peer's work. A further conflict requires a new comparison.

In a disposable copy, test one independent change and one overlap from the same starting revision. Read the resulting item and the sibling by ID. Include one consumer whose dependency can change while its own item stays identical. Keep unsafe full replacement confined to a disposable negative control.
