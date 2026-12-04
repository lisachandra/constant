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
can no longer supply it. Assign stable opaque literals and migrate both current values and
`_defaults` without rotating IDs across releases. `deriveConstantSourceKey` is a deterministic,
noncryptographic helper; using it at runtime does not remove its source-path argument from the
bundle. Derive in authoring tooling and embed only the result if the path must not ship.

`configureConstant` accepts a fourth options argument with `requireExplicitKeys`. When enabled,
construction rejects missing/empty keys, groups absent from the configured registry, and duplicate
claims in the current runtime scope. Include empty registry entries for groups without overrides.
The default remains compatible: absent groups use authored defaults, so a changed key does not
fail closed unless strict configuration is enabled.

Maintained tests cover explicit keys and strict-key rejection/override preservation. They compile;
runtime verification still requires a working Studio test runner.
