---
"@lisachandra/constant-protocol": minor
"@lisachandra/constant": minor
---

Deepen `@lisachandra/constant-protocol` into the shared wire module for payload types, serialization, bounded validation, event discovery, and `ConstantTransport` publish/subscribe adapters (memory, BindableEvent, and client/server RemoteEvent). Runtime replication, editor registration handling, and the plugin coordinator now consume those adapters while preserving existing event names and placement. `@lisachandra/constant` and `@lisachandra/plugin` keep compatibility re-exports and aliases; the local bridge, replication-validation, and plugin transport implementations were removed.
