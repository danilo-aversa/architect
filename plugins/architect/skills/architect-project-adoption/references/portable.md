# Transfer a project and maintain its evidence

Use an isolated demonstration project from the beginning. A portable project can include local notes, authored history, attachments and executable prototype source. Visibility controls for MCP do not redact a package. Excluding reference images alone cannot make private material shareable. Review the intended contents before export. If the origin contains sensitive history, build a clean example from permitted facts and sample data.

1. In desktop use **Export portable project**. Keep the source revision, package digest and reproduction instructions alongside it. Include a safe starting question, expected result and known uncertainty. Keep production records, raw repository files, connection configuration and machine paths out of the example.
2. Import the trusted package with **Import project** in a fresh compatible workspace. Identity collisions may be refused. Avoid replacing a user's existing project. Confirm a meaningful query, stable section and block, typed register result, saved map position, prototype revision and a handoff. A project JSON export and an entire workspace backup serve different purposes.
3. The repository root and grants stay local. Attach an authorized checkout at the pinned revision and scan it. Where available, open **Repository → Index details → Review source links**. Select verified matches and reconnect them to preserve their IDs and history. Recheck the relevant links under the intended grants. An unavailable path may be excluded from the index. On earlier builds, verify each relative path, fingerprint and byte range in the new generation before recreating a reference. Verify the replacement before retiring the previous link in the copy.
4. On an intentional code change, inspect `repository_changes` where available. Track a moved or renamed responsibility using its callers, interface and current source. Never copy old byte offsets into a changed file or rewrite a decision just because code changed. Keep ambiguous matches unresolved, and label remaining historical links.

For a small independent check, start in the imported project without a source attachment. Recover the user-visible consequence from a targeted case and the documented decision. Then verify the mechanism from newly attached evidence. Record which answer required live source access.

## Compare a saved line with an indexed declaration

A positive match can still have `partial=true`. If coverage matters and the connected service supports it, request `search_repository` with `kind="coverage"`, `query="symbols"`, the same path and generation. A syntax error may leave some usable declarations. A missing grammar may allow `tryKind="text"`. With neither a symbol nor a text index, a verified prior range can still provide evidence. Leave absence unproven.

For an unchanged file, read both ranges against the same path, hash and generation. A saved line can include a prefix such as `export ` before the indexed declaration. Identify the declared name in context in each passage. Add its UTF-8 byte offset within that passage to the passage start. Check that the absolute positions agree. A matching name alone could be a call, import or another declaration. If the file changed, locate the responsibility again before linking it.

## Changing responsibilities

1. Pin the baseline revision and the current checkout separately. A repository generation identifies the current scan. A fresh client may need a new generation even for the same checkout. Use `repository_changes` only for the pair of generations still available. When it cannot reproduce an older comparison, use a saved revision summary and verify the current source independently.
2. Follow the actual consumer. An unchanged message name can call a renamed method. A module at the original path can re-export the class and introduce a free function with the old name. For an alias, read the imported name and module specifier, then the call with its actual input. Check one other consumer that might still use the old declaration.
3. Start with a short passage around the binding or call. If the task packet only shows an earlier implementation, request the component’s source relationships. Use the returned path, generation and hash for a bounded `read_source` window. For a long declaration read the part needed for the claim. Check any omitted branch before describing its behavior. Where a text index is unavailable, use a verified range or a syntax search for the import, call or declaration.
4. Distinguish a changed file, a changed responsibility and a changed result. Preserve earlier decisions at their stated revision. Retain a verified source link if a separate consumer still depends on it. Link the new caller and destination, then attach the comparison to their work item. Tell the next worker which role to inspect and what remains uncertain without supplying the answer.

## Check who would break

The caller that demonstrates a feature is only one part of an impact review. Search the former public name without a path filter, then inspect direct clients, test files, adapters and string-based dispatch separately. A tiny result under `src/` can answer a routing question and still miss an incompatible caller.

Check `incompleteCallFiles` even when there are hits and no next page. If supported, use `search_repository` with `kind="coverage"`, `query="calls"` and the affected path. A file with `indexIssue="call-limit"` can contain a real use missing from the result. In an authorized checkout, corroborate with the language service or an exact search of tracked files. Verify the receiver and a current source range. With only shared access, follow existing evidence for the affected file and state what remains unverified.

Run the same direct-client checks on the baseline and the candidate. Keep a failing intermediate case when it teaches the distinction. Check any correction against those unchanged clients and the new behavior. Restoring a callable name can leave a policy change in effect.
