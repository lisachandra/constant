# @lisachandra/constant

## 0.4.0

### Minor Changes

- [`503633f`](https://github.com/lisachandra/constant/commit/503633ff47adab9322b1ca575a19f81203373f58) Thanks [@lisachandra](https://github.com/lisachandra)! - Support an explicit persisted key, and add `deriveConstantSourceKey` for opaque keys.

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

- [`dad33f7`](https://github.com/lisachandra/constant/commit/dad33f7afd2d97a5653a17fb6765de0da1438df5) Thanks [@lisachandra](https://github.com/lisachandra)! - Expose `installTuningOperands`, `readTuningOperands`, and `TuningOperand` for release tooling that extracts default literals without interpreting authored expressions.

    The per-module-instance pool installs once before protected declarations load. Reads reject missing installation or groups. Games and independently compiled packages must resolve the same constant runtime instance; this API does not decode, encrypt, select scope, or authorize data. Recoverable client tuning remains a reading-cost measure, never a secrecy boundary. Readable development builds need not install a pool.

- [`dad33f7`](https://github.com/lisachandra/constant/commit/dad33f7afd2d97a5653a17fb6765de0da1438df5) Thanks [@lisachandra](https://github.com/lisachandra)! - Restrict constant editors and replication to Studio and deny client registration and editing unless explicitly authorized.

    Applications using client-authored groups must configure `canRegister` as well as `canEdit`. Registrations are validated before authorization and store construction, mirrored groups have one player owner, duplicate bootstrap retries cannot replace a group, and player removal releases ownership. Incoming definitions and values have structural, text, numeric, count, and per-player request limits. Approved updates persist and broadcast server-derived values and defaults rather than the incoming payload.

    Outside Studio, replication and editor entry points are no-ops; importing the editor no longer installs a production remote listener. These controls protect the authoring transport and are independent of property mangling or recoverable tuning-value encoding.
