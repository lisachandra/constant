---
"@lisachandra/plugin": patch
---

Harden plugin persistence with a closed declared target set, exact-path flushing, runtime payload shape rejection (including `_defaults` collisions), a required reader, and a fresh disk re-read before every flush so unobserved groups are preserved and unreadable files refuse writes with localized diagnostics.
