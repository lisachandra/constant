---
"@lisachandra/constant": minor
---

Remove the unused `ConstantStore.setSourcePath` mutator. A store's `scope`, `persistPath`, and `sourcePath` are fixed at construction, matching the identities used by registration, replication ownership, and editor caches. Re-keying a store is not supported by this setter; callers needing a different identity must construct a new store.
