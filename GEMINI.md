# Agent instructions (Antigravity, Claude, Codex, ...)

Read `README.md` section **2. Developer handoff** before changing anything. It has the owner's vision, the architecture map, the testing workflow and the pitfalls that already cost hours.

Rules:
- Keep the vision: Spicetify-Dynamic dark cover-tinted UI, no neon, no emojis, minimal text; concert/music-video grade visuals that are genre-accurate and never repetitive; Spicy-Lyrics-grade sync; DJ mode separate and beat-matched; smooth (>= 120 fps on the owner's RTX 3050 Ti / 144 Hz).
- Test every change in the running Electron app (`KINETA_DEBUG_PORT=9222`, `node tools/cdp.mjs eval|shot`) and measure fps before saying it works.
- New visuals go through the gene system (`show/breeder.js` + `show/shaders.js` + `show/show.js` uniforms + `WORLD_GENES`), so the engine can breed them for every song. Do not hand-author per-song scenes.
- Do not download copyrighted mainstream audio from the internet; sources are local files, Audius, the community catalog and Live mode.
- Do not commit secrets. Supabase URL/anon key are entered by the user in the app and stored locally only.
- Keep `_legacy_v1/` untouched (reference).
- DJ mode = a genre *show* (archetype + performer moves + handoff on genre switch); Automix = smooth end-to-end playback. Keep them separate.
- When you stop (limit reached or done), append what you changed, what you verified and what is left to README "Handoff log" so the next agent can continue.
- No AI slop: no neon or coloured glow (unless the song is about it), no bloom haze, no light-saber beams, no crossfade-only transitions. Run new visuals/presets through `slopCritic` + `SLOP_NAME` and the art-direction bible in `ai/vocab.js`.
- The Groq key is user-entered (AI panel) and stored only in IndexedDB; never write it to code, docs or logs.
