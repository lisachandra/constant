---
"@lisachandra/constant": minor
---

Automatic replication now authorizes each update at most once: `canEdit` is invoked with the resolved mirrored store and only after the payload's scope, source path, and persist path match that store. It is no longer called a second time without a store, and identity-mismatched requests never invoke it. Callbacks that distinguish the store argument observe a single store-bearing call instead of an extra call with `undefined`.
