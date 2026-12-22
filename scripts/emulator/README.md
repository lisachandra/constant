# Emulator tooling fixtures

`reflection.json` is a copy of
[Anime-Vanguards/r-engine](https://github.com/Anime-Vanguards/r-engine)'s
`data/reflection.json` at the release pinned as `r-engine` in `mise.toml`
(currently `v0.33.0`, commit `1e5353026a72c20e77aa9be1b266e0161ee65684`).

The emulator staging pipeline regenerates `@rbxts/react`'s `tags.lua`
from it, because `ReflectionService:GetClasses()` is not emulated under
r-engine. When bumping the r-engine pin, re-copy the file from the new
upstream release so the generated class table matches the emulated engine.
Upstream license: GPL-2.0-or-later (the file is a generated API dump;
consumed as data, no source is vendored into this repo).
