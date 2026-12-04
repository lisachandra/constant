---
"@lisachandra/constant": minor
---

Restrict constant editors and replication to Studio and deny client registration and editing unless explicitly authorized.

Applications using client-authored groups must configure `canRegister` as well as `canEdit`. Registrations are validated before authorization and store construction, mirrored groups have one player owner, duplicate bootstrap retries cannot replace a group, and player removal releases ownership. Incoming definitions and values have structural, text, numeric, count, and per-player request limits. Approved updates persist and broadcast server-derived values and defaults rather than the incoming payload.

Outside Studio, replication and editor entry points are no-ops; importing the editor no longer installs a production remote listener. These controls protect the authoring transport and are independent of property mangling or recoverable tuning-value encoding.
