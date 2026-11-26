---
"@lisachandra/constant": minor
---

Support an explicit persisted key, and add `deriveConstantSourceKey` for opaque keys.

`Constant` used to recover its persisted key solely from the call stack
(`debug.info(3, "s")`). That is a chunk identity, not a file identity, so any build step
that merges modules into one chunk — a bundler inlining `require` targets, for example —
made every merged module report the enclosing chunk. All of them then shared one persisted
group: overrides were silently dropped, and modules that declared the same name (such as
`MS_PER_SECOND`) could trip the duplicate-definition error at boot.

The constructor now accepts an optional key, so build tooling can inject one where the stack
can no longer supply it. `deriveConstantSourceKey` turns a source path into a short opaque
key, so the emitted bundle carries no readable module map. It is deterministic per salt,
which lets the persisted file and the runtime agree; changing the salt changes every key, so
a stale persisted file fails to match rather than binding to the wrong group.

Both paths are covered by tests in `@lisachandra/test-constant`.
