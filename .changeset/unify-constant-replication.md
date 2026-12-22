---
"@lisachandra/constant": minor
---

Unify automatic and explicit Studio replication behind one admission seam and shared server/client adapters. Expose `ConstantReplicationServer` and `ConstantReplicationClient` as the primary interfaces (handles remain aliases), document that `canEdit` runs once with the resolved `Constant` facade, and preserve Studio-only, deny-by-default, budget, ownership, and bootstrap retry behavior.
