---
"@lisachandra/plugin": patch
---

Deepen the Studio plugin persistence pipeline into `createConstantPluginPersistence`, owning debounce scheduling, scope flushing, transport subscription, hydration, and localized write-error recovery. Move Studio widget construction behind a separate UI adapter and plugin lifecycle/status state into a headless-tested controller; remove the old service/coordinator modules and `./coordinator` subpath.
