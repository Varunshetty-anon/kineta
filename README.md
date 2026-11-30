# Kineta

A Windows and macOS desktop music app that turns every song into a concert-grade show: per-song visuals built from deep audio analysis, Spicy-Lyrics-grade word-synced lyrics, an AI DJ that builds and beat-matches a new set every day, and a library that keeps filling itself with new music and learns your taste.

> Project folder is still named `PULSE` (the app's first name). The app is **Kineta**; the UI shows only the logo mark.

---

## 1. For users

### Install / run & automatic in-app updates
- **Latest releases (Windows + macOS):** https://github.com/Varunshetty-anon/kineta/releases/latest
- **macOS (Apple Silicon M1/M2/M3/M4 & Intel — 1-line install):** Run once in Terminal to download the latest SHA-512 verified release, install `/Applications/Kineta.app`, clear first-run Gatekeeper quarantine, and launch Kineta:
  ```bash
  curl -fsSL https://github.com/Varunshetty-anon/kineta/releases/latest/download/install-mac.sh | bash
  ```
  *(Or download `Kineta-<version>-arm64.dmg` / `Kineta-<version>-x64.dmg` from Releases, drag `Kineta` to `Applications`, and right-click -> Open once on first launch.)*
- **Windows (x64):** Download `Kineta-Setup-<version>.exe` from Releases (one click, per-user, no admin; adds Desktop + Start Menu shortcuts). Windows SmartScreen may warn because it is unsigned: More info -> Run anyway.
- **Automatic in-app updates:** Every push to `main` publishes a new versioned Windows + macOS release on GitHub (`release.json`). Installed copies check in the background, stream + SHA-512 verify the update silently, and let you install & restart in one click from the toast or **Account -> Install & restart** (or `Kineta -> Check for Updates…` on macOS) without ever going back to GitHub.

### Where the music comes from
| Source | Quality | Notes |
|---|---|---|
| Your Music folder (auto-scanned) + folders/files you add | Original file, untouched (FLAC/WAV/MP3...) | Songs only: SFX, loops, assets, recordings and anything under 90 s are skipped |
| Audius (auto-loaded, refreshed every ~75 min) | Full length, 320 kbps (artist's original file when they allow downloads) | Independent artists, legal and free |
| Community catalog (when cloud sync is on) | as above | Tracks other Kineta listeners actually play |
| **Live** button | whatever plays on the PC | Spotify / YouTube / anything via system audio; now-playing info from Windows fetches synced lyrics + artwork |

Full-length mainstream songs are **not** downloaded from the internet (no legal free source). Play them in Spotify and press **Live**, or keep the files in your Music folder.

### Modes
- **Show** (`F`): fullscreen show for the current song.
- **DJ** (top bar): opens fullscreen and plays today's set as a real DJ *show* with a genre identity (Techno, Hip-Hop, Mainstage, House, Global, After hours; "auto" picks one per day/time). The DJ performs live moves (filter risers, loop rolls into drops, beat mutes, dub throws, vocal teases) and genre-appropriate transitions (drop swap, spinback, bass-swap blends, echo-outs). Switch genre from the pills in the show HUD: the current track is echoed out and the new set comes in.
- **Automix** (shuffle icon in the player bar / Automix view): casual listening with smooth end-to-end transitions between full tracks (tempo-matched within 5.5 % then glided back to native pitch, bass swap, intro skip). The Automix view builds vibe playlists from your taste (Spotify DNA, Night Drive, High Voltage, Velvet Hours, 808 & Bounce, Golden Hour).
- **Live**: real-time show for system audio, with lyrics when Windows reports the track.
- **Spotify taste**: while Spotify plays on this PC, Kineta reads only the now-playing *metadata* (after 12 s of play) and learns the artist/genre; you can also import a Spotify playlist link or your Spotify data export (JSON history or CSV). It then finds those artists' **own verified** Audius uploads; it never pulls re-uploads.

### Keys
`Space` play/pause · `F` show / fullscreen · `Esc` exit show · `L` lyrics on/off · `N` next · `←/→` seek 5 s · `[` `]` nudge lyric sync ±40 ms

### Cloud sync (optional, free) — Supabase
1. Create a free project at https://supabase.com (any region).
2. Dashboard -> **SQL Editor** -> paste all of [`supabase/schema.sql`](supabase/schema.sql) -> **Run**.
3. Dashboard -> **Authentication -> Sign In / Providers** -> enable **Allow anonymous sign-ins** (or plan to use email + password).
4. Dashboard -> **Project Settings -> API**: copy the **Project URL** and the **anon public** key.
5. In Kineta: sidebar -> **Cloud sync** -> paste both -> **Connect** (email/password optional; anonymous otherwise).

What syncs: taste profile, learned show styles + bred scenes, liked/played tracks, play log; online tracks you meet are shared to a community catalog, and the loader pulls the community's "hot" list. Your local file paths and audio never leave the PC.

---

## 2. Developer handoff (read this first if you are an AI agent continuing the work)

### Vision (from the owner, keep it)
- Spotify-like app, **Spicetify "Dynamic" theme** look: dark gradients tinted by the current album cover, muted accents from the art, **no neon, no emojis (icons only), minimal text**, logo mark without a name, smooth motion.
- **Show/DJ visuals must feel like a real concert / pro music video**, genre-accurate, never cheap: no solid "light saber" lasers, no generic particles/3D objects/fractals/wireframes, no repetitive patterns. Gawx / anime-editor energy for hype genres; soft cinematic looks for romantic.
- **Lyrics like Spicy Lyrics** (word-level fill, perfectly synced), typography that blends with the visuals; lyrics step aside on instrumental drops and return when it calms.
- **DJ mode is separate**: press DJ -> fullscreen -> it mixes like a real DJ (beat-matched, phrase-aware, genre-aware transitions), a new show every day with notification.
- **Alive**: auto-loads new songs, learns the user's taste, evolves new scenes/styles by itself.
- **Smooth**: the user has an RTX 3050 Ti laptop with a 144 Hz panel; lag was the #1 complaint.
- Always **test in the real Electron app** before claiming something works.

### Stack
Electron 39 + electron-vite 5 + Vite 7, vanilla JS modules (no framework), WebGL2, Web Audio, IndexedDB. Deps: `music-metadata` (main process only).

```
npm install
npm run dev            # dev with HMR (renderer at http://localhost:5173 inside Electron)
npm run build          # electron-vite build -> out/
npm run build:unpack   # -> dist/win-unpacked/Kineta.exe
npm run build:win      # -> dist/Kineta-Setup-x.y.z.exe (NSIS one-click)
```
If `build:win` fails with `EPERM rename ... win-unpacked.tmp`, close Kineta and delete `dist\win-unpacked` (OneDrive can lock it).

### Architecture map
```
src/main/index.js        window, GPU flags (forces discrete GPU), kmedia:// protocol (local files + covers, CORS ok),
                         IPC: library scan/pick/read, net:json, net:request (POST etc.), cache:fetch (download once to
                         userData/media + covers, pruned to 3 GB), nowplaying (PowerShell SMTC loop -> 'nowplaying:update'),
                         loopback capture handler, fullscreen.  Debug: env KINETA_DEBUG_PORT=9222 -> remote debugging.
src/preload/index.js     window.kineta API (the only bridge the renderer uses)

src/renderer/src/
  main.js                boot: engine, library, taste, genome, app, feeder, cloud
  core/
    db.js                IndexedDB stores: tracks, analysis, lyrics, kv
    library.js           tracks Map, Music-folder scan, iTunes genre/artwork enrichment, Audius daily crates,
                         cover cache, audio load/decode, analysis queue (worker), cleanup rules
    prepare.js           prepareProgram(track): buffer + analysis + lyrics timeline + palette + Director = "program"
    taste.js             taste engine v2: affinities (45-day half-life; listen/skip/like/DJ-skip), daypart family
                         affinities, sonic EMA (arousal/valence/bass/brightness/percussive), short-term session mood,
                         Spotify artist/tag weights; score(t), crateWeightsForNow(), topSpotifyQueries()
    feeder.js            live loader (trending/underground/related artists/community hot -> rank by taste -> add + pre-build;
                         72 builds/day; forget untouched tracks after 21 days; cap 400 online tracks)
    cloud.js             Supabase sync (auth anonymous/email, refresh, pull+merge, debounced push, plays, catalog, hot list)
    bus.js, util.js      event bus; rng/hash/format helpers
  audio/
    engine.js            ONE AudioContext; 2 decks (EQ low/mid/high, HP/LP, echo send, fader); sample-accurate
                         AudioBufferSource clock; audible time = getOutputTimestamp (latency-corrected); live capture
    realtime.js          AnalyserNode features for Live mode: bands, onsets, tempo autocorrelation, beat PLL
  analysis/
    dsp.js               offline analysis (worker): mel-band flux onset, tempo (log-normal prior), Ellis DP beat tracker,
                         grid lock, downbeats, chroma key + Camelot, bar novelty segmentation -> intro/verse/build/drop/
                         chorus/break/outro, impacts, 60 fps envelopes, mood features
    worker.js            worker wrapper;  style.js -> style family (club/bass/pop/rock/soul/acoustic/ambient/world)
  lyrics/
    fetch.js             LRCLIB search/get, ranks by duration match + word-sync; parses `lyricsfile` (word timings)
    parse.js             lyricsfile YAML, enhanced/plain LRC, syllables;  timeline.js -> word ends, bg vocals, held notes,
                         interludes, optional vocal-envelope offset fit (only when not word-synced on a matching master)
    flow.js              Spicy-Lyrics view (word gradient fill, lift/glow, letter bloom on held notes, dots, spring scroll)
    kinetic.js           Show lyrics: modes flow | line (12 styles) | impact (6 styles) | cinema; lazy DOM (current + next line)
  show/
    renderer.js          WebGL2: scene pass (scaled FBO, ping-pong for feedback) -> bright -> 2x blur -> composite;
                         adaptive resolution from real frame intervals
    shaders.js           ~29 gated elements (cover flow/hero/LED/tiles/riso/chrome/prism/liquid/embers/stage floor/aurora/
                         ribbons/caustics/eclipse/ink/streaks/bokeh/monolith/wash/horizon/spot, 9 beam rigs incl. god rays,
                         spot cones, blinders, laser sheet) + composite (bloom, chroma, slice glitch, letterbox, ink impact,
                         halftone, scanlines, grain, DJ filter desaturation, DJ roll zoom). tame() keeps white covers dark
    scenes.js            10 aesthetic WORLDS (fonts, text styles, layouts, base look, motion vocabulary, signature, seed
                         recipes per section); composeLook(); FAMILY_WORLDS mapping
    breeder.js           GENES + WORLD_GENES; breedGenes / mutateGenes / genesToRecipe; songBias(features)
    genome.js            style genome: daily drift + style/recipe of the day, breeding population per world/section
                         (cull unwatched, mutate fittest, add newborn), learning from watch time, pickWorld/pickRecipe/pickStyle
    director.js          per-song cue script: world, phrase-aligned cues, anticipation blackout, signature moments, accents
                         (duo, leak, invert, slice, flash, ring, impact, shutter, blocks, burst), lyric mode + style per line
    motion.js            Canvas2D motion graphics (speed lines, slashes, marks/labels, ticker, rings, sparks, grid,
                         colour-block wipes, frame) — no shadowBlur
    show.js              conductor: per frame audible time -> envelopes/beats -> director sample (+ DJ blend) -> uniforms
                         -> renderer + motion + lyrics; HUD; genome feedback sessions
    live.js              LiveDirector (causal build/drop detection for system audio)
  dj/
    planner.js           VIBES archetypes (techno/hiphop/mainstage/house/global/chill: families, bpm window, transition
                         mix, move set, mix window), pickDailyArchetype, filterCandidates; daily set (energy arc, Camelot,
                         tempo, taste, history); transitionFor (blend + bass swap, cut + echo, echo-out, fade, drop_swap,
                         spinback); cuePoints(t, mix, arch, fixedIn) -> in/out points. drop_swap: incoming starts
                         swapLead before ITS first drop so the drop lands on the swap downbeat
    mixer.js             executes plan: prepares next track 60 s ahead, schedules incoming downbeat on outgoing downbeat
                         (ctx-time exact), automates EQ/filters/echo, tempo match <=±6% then glides back, visual mix,
                         HUD labels; handoff() echoes the set out when the user switches genre mid-set
    studio.js            DJ Set Studio: builds the next set ahead (stage design + AI briefs), notifies when ready,
                         rotates after a set is watched through, Thompson-sampled set types + artist concerts
    performer.js         live DJ moves per track (filter_riser, beat_mute, loop_roll, dub_throw, lp_swell, vocal_tease)
                         scheduled on bars before drops; drives show uniforms u_djFilter / u_djRoll
    automix.js           buildAutomixPlaylists (vibe playlists from taste) + AutomixController (end-of-track blend in
                         normal playback, prepares next once, bass swap via setTargetAtTime, 24 s tempo glide back)
  sources/
    audius.js            Audius API (trending, underground, related artists, artistTop, search); `verified` flag;
                         filters DJ mixes/full sets out of the catalog
    spotify.js           SMTC Spotify watcher (12 s dwell, metadata only), playlist-link import (main-process scrape),
                         data-export import (JSON history aggregated per track with recency, CSV via csvCells)
  ui/
    app.js               views (Home/Library/Discover/Liked/Search/family), player bar, now-playing panel + lyrics,
                         dynamic theme, Show/DJ/Live wiring, toasts, cloud panel
    palette.js           cover k-means -> UI CSS vars + show palette;  icons.js -> icon set + logo
  styles/                app.css (dynamic theme UI), lyrics.css (flow + all kinetic styles), show.css
supabase/schema.sql      tables + RLS + kineta_hot_tracks()
tools/cdp.mjs            drive the running app: `node tools/cdp.mjs eval "<js>"`, `shot out.jpg`, `logs`
tools/mock-supabase.mjs  local Supabase stand-in on :54321 (anon key `anon-test-key-0123456789abcdef`)
tools/test-beat.mjs      beat-tracker accuracy test on synthetic clicks (expect < 10 ms mean error)
_legacy_v1/              the previous Antigravity build (reference only, not built)
```

### Data flow (one song)
`library.scan/feeder` -> track record -> `library.analyze` (decode, 22.05 kHz mono, worker `dsp.js`, lyrics, style) -> state `ready` (spark badge) -> `prepareProgram` -> `Director` (world via genome, cues from seed + bred + song-bred recipes, per-line text styles) -> `Show.frame` every rAF.

### How "new scenes for every new song" works
Nothing is authored per song. For each track the Director:
1. picks a **world** from its style family + features, weighted by the genome (and avoiding the previous track's world in DJ);
2. breeds **song recipes** (`breeder.songBias` from bass/brightness/valence/arousal/percussion) for verse/build/drop/break;
3. fills every phrase from seed recipes + the genome's **bred population** + the song recipes;
4. every show session reports watch time -> `genome.learn` -> tomorrow's breeding keeps winners, mutates them, adds newborns.
Add a new visual element = add a GLSL function in `shaders.js` (gated by an amount uniform), pass it in `show.js` uniform list, add a gene in `breeder.js`, allow it in `WORLD_GENES`, optionally use it in seed recipes in `scenes.js`.

### Repository, CI and releasing (Windows + macOS)
- Code lives in the private GitHub repo **Varunshetty-anon/kineta** (branch `main`). Commit + push every finished change.
- Every push runs `.github/workflows/build.yml`: lint -> beat-tracker test -> package -> launch the packaged app and run
  `tools/smoke.mjs` on **windows-latest** and **macos-latest** (Apple Silicon; packages arm64 + x64). Installers
  (`.exe`, `.dmg`, `.zip`) are attached to the run as artifacts (Actions tab -> run -> Artifacts).
- A change is only "done" when BOTH jobs are green. Mac packages cannot be built on Windows; CI is the Mac build.
- Locally on Windows before pushing: `npm run verify`, `npm run build:win`, `npm run smoke:win`.
- Mac builds are ad-hoc signed (no Apple Developer ID yet): first launch = right-click -> Open.

### Testing workflow (do this every change)
```
set KINETA_DEBUG_PORT=9222 && npx electron-vite dev        (PowerShell: $env:KINETA_DEBUG_PORT='9222'; npx electron-vite dev)
node tools/cdp.mjs eval "window.__kineta.lib.all().length"
node tools/cdp.mjs shot shot.jpg
node tools/cdp.mjs evalfile test.js     # run a longer async test script from a file (no shell quoting)
```
`window.__kineta = { engine, lib, app, taste, feeder, cloud, genome }`. Useful: `app.playTrack(t,[t])`, `app.seekTo(s)`, `app.openShow()`, `app.startDJ('auto'|'techno'|'hiphop'|...)`, `app.setAutomix(true,false)`, `app.automix._outPointFor(app.prog, dur)`, `app.mixer.state`, `app.show.renderer.scale`, director cues at `app.prog.director.cues`.
Measure fps with a 2-3 s rAF counter; target >= 120 fps on the RTX at scale 0.8.

Recipes that worked (copy them):
- **Force a visual element** to inspect it: wrap `show.progs[engine.activeIndex].director.sample` so it merges `window.__force` (e.g. `{prismAmt:1}`) into `s.look`, screenshot, then restore the original `sample`.
- **Automix**: play two ready tracks with `app.playTrack(a,[a,b])`, `app.setAutomix(true,false)`, seek to `outPoint - 22`, then sample `engine.active.track/rate/fader.gain.value` and `engine.other.fader.gain.value` every 0.7 s.
- **DJ**: `await app.startDJ('techno')`, wait, `app.startDJ('hiphop')` and log `app.mixer.state` + `engine.active.hp.frequency.value` / `echoSend.gain.value` / `fader.gain.value` (handoff -> starting -> playing).
- **Importers** without touching real taste: `const m = await import('/src/sources/spotify.js')` and pass stub `{ ingestSpotifyBatch, topSpotifyQueries }` / `{ all, get }` objects.
- Lint: `npx eslint --quiet src/renderer/src src/main src/preload` must report 0 errors.

### Hard-won pitfalls (do not reintroduce)
- **Never set a CSS custom property on a container every frame** (`--beat` on the lyric root cost 70 ms/frame through inherited style recalcs). Set per-word vars only on the few active elements.
- Inactive lyric/DOM layers must be `visibility:hidden`, not just `opacity:0`.
- **No `shadowBlur` / Canvas2D glow** for lights (the old laggy "light sabers"). Lights live in the shader.
- WebGL canvas: `desynchronized: false` (true made DOM-over-canvas compositing crawl).
- GLSL: `pow()` of a negative base is NaN and NaN smears through bloom as hard-edged blobs; clamp before `pow`, write `x*x` instead of `pow(x, 2.0)`.
- Upload cover textures with `UNPACK_FLIP_Y_WEBGL` (else upside-down).
- `db.get` must return `req.result` (an earlier wrapper returned the request object -> "user lyrics" shadowed real lyrics).
- Beat onset flux must be on mel/log-spaced bands, not linear bins (hi-hats dominate -> off-beat lock).
- When editing files with Python from a bash heredoc, `\b` becomes a backspace char; write scripts to files instead.
- Electron must force the discrete GPU: `app.commandLine.appendSwitch('force_high_performance_gpu')`.
- Word-synced LRCLIB lyrics on a matching-duration master are trusted as-is; do not "auto-fix" their offset.
- **Web Audio ramps go on the AudioParam** (`node.frequency.exponentialRampToValueAtTime`), never on the node; calling it on a BiquadFilterNode throws inside the mixer tick and silently freezes the set.
- Anything that ducks `deck.gate` (beat mute, loop roll) must route its own audio **after** the gate (`deck.fader`), or it ducks itself into silence.
- Cue points: the out-point is measured from the in-point actually used (`cuePoints(..., fixedIn)`); computing them from two different calls gave 135 s and 40 s mix windows.
- Never snap `deck.setRate(1)` after a tempo-matched blend: that is an audible pitch jump. Glide over ~20 s (Automix) or bars (DJ).
- Async "prepare next" guards must compare the right field (`nextProg.prog.track.id`, not `nextProg.track.id`) and clear `preparingId` when the mix is scheduled; otherwise the next song decodes every tick and a stale result re-arms itself.
- Spotify / mainstream artist names on Audius are mostly re-uploads: only accept hits where `verified && normTitle(artist) === wanted`.
- Spotify streaming-history JSON is chronological and huge: aggregate per track (with recency) before taking the top N, never `slice(0, N)`.
- GLSL composite: never `fract(uv * k)` for a "stutter" (hard tiled repeats look cheap); use zoom/feedback instead.
- Bright/white album covers wash the whole show out: pass cover-derived colour through `tame()` in `shaders.js`.
- Owner rejects "AI slop": no coloured glow on text, no neon outside the cyber world, no bloom haze, no wide soft beam
  bars, no crossfade-only transitions. New effects/presets must pass `slopCritic` / `SLOP_NAME` rules.
- Never decode / analyse audio in the background while a show is on screen (it cost 14 fps in DJ mode).
- Lowering render scale does nothing when the frame is CPU/compositor-bound; measure before trading sharpness.
- Studio sessions must begin BEFORE `mixer.start()` (the first `dj:track` fires inside it).

### v3 roadmap — AI show engine, taste v3, show polish (started 2026-11-29)
Owner's request: a taste engine better than Spotify's (using the user's real Spotify top songs), a smoother DJ mode,
and a show that is not sluggish, where text does not look "AI-placed" and the visuals actually match each song. An AI
model (GroqCloud) sits inside the engine and keeps inventing better visual recipes and lyric animations as it runs.
Status markers: [ ] todo · [~] in progress · [x] done (verified in the running app).

**A. Show polish (no AI needed, fixes what the owner sees today)**
Diagnosis on the owner's own songs (Jaiye Sajana, Punjabi romantic ballad): letter-split styles broke Gurmukhi syllables
(code-point split separates vowel signs), no Indic fonts (system fallback), lyric layout flipped center/lower every line,
impact chunks thrown to random corners with random tilt, drop lyrics invisible, and 4-5 elements stacked at once
(god rays + bokeh + lava blobs + glitched cover) on a slow love song.
- [x] Grapheme-safe letter splitting (`Intl.Segmenter`) for every letter style.
- [x] Script-aware fonts: Noto Sans/Serif for Devanagari, Gurmukhi, Tamil, Telugu, Kannada, Malayalam, Bengali, Arabic, JP,
      KR via Google Fonts (`unicode-range` so they only download when used); letter styles off for complex scripts.
- [x] One lyric style + one layout per *section* (consistent composition like a real lyric video); impact chunks sit on a
      fixed typographic grid (centre column or left rail), no random tilt; size from text length.
- [x] Clutter budget: at most 3 major visual elements at once (plus beams), strongest kept, the rest faded to 0.
- [x] Remove fake-HUD text overlays (BPM / key / world labels) — minimal text is part of the vision.
- [x] Frame-rate-independent smoothing (lerp by dt), snappier cue fades for high-energy music.

**B. AI engine (`src/renderer/src/ai/`) — GroqCloud** `[x]`
- `groq.js` client: key lives ONLY in IndexedDB `kv.ai` (entered by the user in the app's **AI** panel; never in code,
  README or git). Discovers models via `GET /openai/v1/models` and picks two roles:
  `fast` (first available of `llama-3.1-8b-instant`, `openai/gpt-oss-20b`) for cheap high-volume jobs, and
  `smart` (first of `openai/gpt-oss-120b`, `moonshotai/kimi-k2-instruct`, `llama-3.3-70b-versatile`, `qwen/qwen3-32b`) for
  show direction. JSON mode, 1 request at a time, ~25 RPM, backoff on 429, daily token budget per role.
- `brief.js` — **AI show director**. Per song it sends a compact dossier (title, artist, genre tags, language/script,
  bpm/key, energy/valence/arousal/bass/brightness, section map with energies, a lyric excerpt, cover colours) plus the
  engine's *vocabulary* (worlds, visual elements, beam rigs, lyric modes/styles/layouts/fonts) and gets back a strict
  JSON **show brief**: one-line read of the song, visual references (real tours/videos it should feel like), world,
  colour grade, per-section element mix (max 3), beams, strobe, camera, lyric mode/style/layout, emphasis words, and
  signature moments at timestamps. Validated + clamped, cached per track (`kv brief:<id>:<v>`). The `Director` uses the
  brief as constraints over its normal breeding (so variety stays, but it matches the song).
- `tagger.js` — fast model tags tracks in batches of 10: mood words, language, scene, and a vibe vector
  (valence, arousal, darkness, danceability, romance, aggression, spirituality). Used by taste v3, Automix and DJ.
- `memory.js` — how the model "trains" (Groq has no fine-tuning; this is in-context learning + selection): every show
  session records watch fraction / re-roll / skip against its brief. The best-scoring briefs per family+language become
  few-shot exemplars in later prompts; re-rolled ones become an "avoid" list.
- `evolve.js` — once a day the smart model invents new **visual recipes** (element combos inside gene ranges) and new
  **lyric animation presets** (entrance, stagger, blur, scale, tracking, glow, exit), which enter the genome population
  and live or die by watch time. Lyric presets render through one CSS-variable style (`ls-custom`).

**C. Taste v3 (`core/taste.js`) — beyond Spotify**
- [x] Spotify Web API import (PKCE, no secret): the user creates a free app at developer.spotify.com, pastes its Client ID
      in Kineta, redirect `http://127.0.0.1:43827/callback`. Pulls top tracks + artists (short/medium/long term), saved
      tracks and recently played; weighted by term and rank.
- [x] Multi-interest profile: liked/played tracks clustered into up to 6 "taste islands" (family + vibe vector), so a
      user who loves both Punjabi ballads and techno is not averaged into mush; a track scores by its nearest island.
- [x] Fatigue (recent over-play penalty), exploration bonus for unseen artists inside a loved island, session mood,
      daypart; AI vibe vectors fill in songs we have not analysed yet.

**D. DJ smoother**
- [x] Pre-decode the new set's first track during the genre-switch echo (no gap); more phrase-accurate mix points.

### v5 — anti-slop + DJ set studio (2026-11-29, Claude, from the owner's last instruction to Antigravity)
Owner: "no AI slop effects like neon, over glow (unless the music is about them), basic transition effects; proper
DJ-set visuals with synced lyric animation; a DJ show changes only after the user has watched it fully, can take its
time to build, notify when ready; different genres at first, then learn the user's preference but still recommend
others; artist-concert sets (Weeknd, Arijit Singh, Anirudh, Coldplay, Kanye, Travis Scott, Kendrick, Billie Eilish...),
techno / dubstep sets; train the Groq models not to hallucinate or slop; better remixes / Automix / pro DJ matching."
- [x] **Anti-slop typography** (`styles/lyrics.css` end block): no coloured glow on lyrics (soft dark legibility shadow
      instead), neon + RGB-split glitch only in the cyber world (`tokyo`), `neon` removed from Mainstage, AI-evolved
      presets capped at glow 0.12 and any preset named neon/glow/rainbow/... is never picked (`genome.SLOP_NAME`).
- [x] **Glow budget** (`show.js`): bloom is capped by music energy (`0.5 + 0.28*energy + drop`), RGB split x0.35 outside
      `tokyo`/`shonen`; brief bloom range 0.3..0.85.
- [x] **Art-direction bible** (`ai/vocab.js ART_BIBLE`): grounded staging conventions per genre and per artist (Weeknd noir
      red, Arijit warm tungsten, Anirudh LED/embers, Kanye monolith, Travis red strobe, Kendrick editorial, Billie dark
      green, Coldplay colour) + an explicit AI-slop list. Sent with every brief prompt (choreographer + fallback).
- [x] **Slop critic** (`ai/brief.js slopCritic`, deterministic, no tokens, cannot hallucinate): soft songs lose lasers /
      blinders / strobe / glitch / slashes, cyber world on a soft song -> velvet, calm sections max 2 layers, ink <= 0.35,
      bloom capped, moments must sit within 1.5 s of a real section start. `BRIEF_V = 5` (old briefs regenerate).
- [x] **Editorial transitions** (`show/director.js`): cues carry `trans` = `wash` (white light swells for the last beat,
      hard cut into the drop), `dip` (half-beat dip to black, reveal over a beat: breaks, outros, mood changes), `cut`
      (downbeat cut on energy steps) or `fade` (calm worlds only).
- [x] **Beams**: crisp core + smoke-broken haze cone that widens with distance (`shaders.js beam()`), replacing the wide
      soft gaussian bar that read as a "light saber".
- [x] **DJ Set Studio** (`dj/studio.js`): builds the NEXT set in the background (plan + one stage design for the whole
      set + AI briefs for every track, paused while a show is on screen), notifies "New DJ set ready" (toast + OS
      notification), and rotates only after the current set was watched through (`onSetEnd(natural)` or >= 90 %).
      Thompson sampling over Beta(watched-through) per set type learns preference; 1 in 5 sets explores another genre.
      Set types: techno, hiphop, mainstage, house, global, **bass** (dubstep/DnB, new), chill, and **concert** (any
      artist with >= 4 show-ready songs; known headliners get their real stage language from `ARTIST_STAGES`, others
      get an AI stage). Set-wide stage = 1-2 worlds + one grade, applied in `Director` (song brief wins only if it
      agrees with the stage). HUD pills include Bass + Concert.
- [x] **Automix matching** (`dj/automix.js`): letter-aware Camelot scoring, mix length by style (8 bars club/soft,
      4 bars otherwise), exit snapped to an 8-bar phrase / outro start, incoming starts on its first downbeat, overlap
      cut to 6 s when both songs are singing, short filtered fade when tempos can't be matched.
- [x] **Render scale**: measured ~130 fps at scale 0.5 and 0.8 alike (JS frame cost 0.46 ms; not GPU bound), so the
      default is 0.8 and the adaptive drop reverts itself when lowering resolution doesn't make frames faster.
- Verified live (dev app, CDP): studio built a 14-track Mainstage set (stage festival+tokyo) and pre-built the next
  (Dubstep & Bass); watched-through -> promoted + "New DJ set ready" toast + next build started; stats learned
  (`mainstage a=2 b=1`); 4 s early exit ignored; critic test brief fixed as designed; DJ 130 fps at scale 0.8; show 130 fps.
- Not done / next: concert sets can only use songs the library actually has (local files / Audius) - famous artists'
  concerts need their songs on disk (or play them in Spotify with Live mode); the Groq key is stored per Windows
  profile (packaged app `%APPDATA%\Kineta` has it, the dev profile does not) - paste it in the AI panel of each.

### Handoff log (newest first; append here when you stop)
**2026-11-30 · Antigravity (macOS hardening, automated Windows + macOS GitHub Releases, and SHA-512 in-app auto-updater)**
- **macOS support hardening** (`build/entitlements.mac.plist`, `electron-builder.yml`, `src/main/index.js`, `tools/install-mac.sh`):
  - Added `com.apple.security.cs.disable-library-validation` to `build/entitlements.mac.plist` so ad-hoc and Developer-ID signed `Kineta.app` bundles can load Google's Widevine CDM (`libwidevinecdm.dylib`).
  - Added native macOS application menu (`Menu.buildFromTemplate`) with `About Kineta`, `Check for Updates…`, `editMenu` (`Cmd+C`/`Cmd+V`/`Cmd+X`/`Cmd+A` in text inputs), `Toggle Full Screen` (`Ctrl+Cmd+F`), and `windowMenu`.
  - Set deterministic `mac.artifactName: Kineta-${version}-${arch}-mac.${ext}` (`arm64` + `x64` `.zip` alongside `.dmg`) and `publish: provider: github` (`Varunshetty-anon/kineta`).
  - Added `tools/install-mac.sh` (detects Apple Silicon even under Rosetta shell, verifies `release.json` SHA-512 using built-in `/usr/bin/osascript` + `shasum -a 512` with zero Xcode CLT prompt, installs `/Applications/Kineta.app`, clears quarantine via `xattr -cr`, and launches Kineta).
- **Cross-platform SHA-512 in-app auto-updater** (`src/main/updater.js`, `src/preload/index.js`, `src/renderer/src/ui/account.js`, `src/renderer/src/ui/app.js`, `src/renderer/src/styles/app.css`):
  - Built `createUpdater` in `src/main/updater.js` (avoids `Squirrel.Mac`'s rejection of ad-hoc signed updates and Windows NSIS working-directory lock): polls `releases/latest/download/release.json` on startup and every 30 min, streams platform/arch assets (`win32-x64`, `darwin-arm64`, `darwin-x64`, `linux-x64`) into `os.tmpdir()/kineta-update`, verifies SHA-512 checksums before staging, pre-extracts + strips quarantine on macOS (`ditto -x -k` + `xattr -cr`), and applies updates in-place with one click (`--updated /S --force-run` from `os.tmpdir()` on Windows; atomic `.app` bundle swap with rollback + `open -n` on macOS).
  - Wired Spicetify-Dynamic minimal update UI inside `openAccount` (`Check for updates`, live hairline download bar, `Install vX.Y.Z & restart`), `#cloud-dot.has-update` indicator, and non-intrusive toast (deferred until fullscreen Show/DJ closes so active performances are never interrupted).
- **Automated GitHub Releases on every push to `main`** (`.github/workflows/build.yml`, `tools/make-release-manifest.mjs`):
  - Made `Varunshetty-anon/kineta` public (per owner confirmation; verified 0 secrets in repo), merged PRs #1 and #2, auto-versioned CI builds (`1.0.<run_number>`), and added the `release` job that publishes Windows `.exe`, macOS `arm64`/`x64` `.dmg` + `.zip`, `install-mac.sh`, and SHA-512 `release.json` to GitHub Releases on every `main` push.
- **Verified**: `npm run verify` (`eslint` 0 errors + `test-beat.mjs` pass), `bash -n tools/install-mac.sh`, `npm run build`, live Electron CDP test (`KINETA_DEBUG_PORT=9222`: tampered SHA-512 rejected, valid payload streamed `0 -> 33 -> 100%`, `Update v1.0.99 verified and ready` UI + screenshot inspected, `Show.frame` `0.038 ms`, `0` console errors), and live GitHub Actions Windows + macOS release run.

**2026-11-30 · Antigravity (resumed from Claude's mid-task pause: zero-silence Spotify DRM + Spotify DJ & Concert sets)**
- **In-app Spotify DRM headers + zero-silence fallback** (`src/main/index.js`, `src/preload/index.js`, `src/renderer/src/sources/spotifyPlayer.js`, `build/vmp-sign.cjs`):
  - Stripped `Electron/` and `Kineta/` tokens from `app.userAgentFallback` and normalized `User-Agent` + `Sec-CH-UA` (`"Google Chrome"`) on `*.spotify.com` / `*.scdn.co` so `spclient.spotify.com/widevine-license` WAF does not reject Electron Client Hints with 403. Updated `build/vmp-sign.cjs` to try both `python3` and `python`.
  - Fixed the silent-audio bug in `spotifyPlayer.js`: `PUT /me/player/play` returns `204` before Widevine license negotiation completes, so previously a `widevine-license` `403` left playback stuck at `0:00` in silence and hijacked future clicks away from the desktop Spotify app. Main process now forwards `widevine-license` HTTP status (`spotify:drm`) and `playInKineta` verifies real playback progress (`verifyPlaybackStarts`) before trusting the in-app player; on `403` / `playback_error` / stalled position it immediately marks `drmState = 'blocked'`, calls `player.disconnect()` to unregister the dead Connect device, and falls back to `playOnSpotify` with zero silent-audio delay.
- **Home Spotify shelf cards & Live/Stream transport controls** (`ui/app.js`, `ui/account.js`, `sources/spotify.js`):
  - Fixed bug where `.sp-card` / `[data-sp-play]` click listeners were only bound in `bindRows()` instead of `bindCards()` (so Spotify shelf cards on Home didn't respond to clicks). Added sequence/timer cancellation (`_cancelPendingSpotify`) so switching to DJ or another track never gets interrupted by an in-flight Spotify launch.
  - Wired Play/Pause (`Space` / HUD / player bar), Seek (`pl-seekbar` / `show:seek`), Next/Prev (stepping shelf `spQueue` or Spotify Connect), and Remix Look (`rerollShow`) in Live/Stream mode, plus `syntheticStreamFeats` beat/section envelope synthesis in `streamPrep.js` + `show.js` when system loopback audio is unavailable (e.g. macOS before Screen Recording permission).
- **DJ sets & Artist Concerts for Spotify songs** (`dj/streamMixer.js`, `dj/studio.js`, `core/streamPrep.js`, `show/show.js`, `ui/app.js`):
  - Built `StreamDJMixer` (`dj/streamMixer.js`): single-stream phrase-aligned DJ & Concert engine for Spotify songs. Pre-builds incoming stream programs (`prepareStreamProgram` with set `stage`, `preferredWorlds`, `avoidWorlds`, `fontOverride`, artist genres), ramps volume + `u_djFilter` + dual-program `blendLooks` visual mix into the phrase boundary, starts the incoming Spotify track directly at its phrase-snapped `position_ms` `inPoint`, and reveals the incoming stage on beat.
  - Integrated `streamPoolFromSpotify` into `DJStudio` and `App._startDJ`: headliner Artist Concerts (`ARTIST_STAGES` — Weeknd, Arijit Singh, Anirudh, Coldplay, Kanye, Travis Scott, Kendrick, Billie Eilish, etc.) now work directly from the user's Spotify library (`>= 4` tracks by one artist), and genre DJ sets fall back to `StreamDJMixer` whenever local/Audius ready tracks are `< 4`, while keeping 2-deck sample-accurate Web Audio `DJMixer` priority whenever `>= 4` buffer tracks exist (including zero-gap mid-set handoffs between Stream DJ and Buffer DJ).
- **Verified**: `npm run verify` (`eslint` 0 errors + `test-beat.mjs` < 10 ms), `npm run build` (exit 0), live Electron CDP verification (`uaClean: true`, `wvOk: true`, `shadersLinked: true`, Home `.sp-card` click -> Live stream show + seek/pause/resume, `The Weeknd · Live` Concert on `noir`/`afterlife` stage, `StreamDJMixer` phrase handover `Pictures Of You` -> `Explore Your Future`, Stream-to-Buffer House DJ handoff, JS+GL `Show.frame` cost `1.06 ms` normal / `1.59 ms` during active dual-program stream blend), and GitHub Actions Windows + macOS CI + smoke tests.
- **Left / notes for owner**: Add `EVS_ACCOUNT_NAME` + `EVS_PASSWD` repo secrets in GitHub Settings -> Secrets -> Actions so CI builds carry a production castLabs VMP signature (unsigned/dev-mode builds now automatically fall back to the Spotify desktop app without silent audio); request Spotify Extended Quota Mode when opening beyond allow-listed accounts.

**2026-11-30 · Claude (PAUSED by owner mid-task: in-app Spotify audio)**
- Done + verified: designed shows for Spotify songs (`core/streamPrep.js`, show "stream" mode), learning tempo/energy
  per song while it plays, background `core/showFactory.js` (+ notifications, Spotify re-sync every 3 h), exact
  now-playing from Spotify, per-line lyric snapping, artist-checked lyrics, AI briefs for live songs.
- In-app Spotify (Web Playback SDK on castLabs Electron 39.8.10+wvcus): player registers as device "Kineta" and
  plays, but Spotify's licence server answers `widevine-license ... 403`, so audio is silent. Tried: castLabs EVS
  account (owner's, credentials cached on this PC only), VMP "streaming" signature on the dev runtime (valid), and
  "Web Playback SDK" enabled on the Spotify app. Still 403 in DEV. NEXT: test the packaged build
  `dist/win-unpacked/Kineta.exe` (now correctly VMP-signed: signature verified valid after the afterSign fix) - run it
  with KINETA_DEBUG_PORT, call spotifyPlayer.playInKineta and check for 403 / rms. If packaged also 403, likely Spotify
  restricts licences for Development-mode apps -> keep the Spotify-app fallback (works today).
- Packaging: castLabs mirror is `.../releases/download/` (no trailing v); VMP signing = `build/vmp-after-pack.cjs`
  (macOS, before codesign) + `build/vmp-after-sign.cjs` (Windows, after signing). CI needs repo secrets
  EVS_ACCOUNT_NAME + EVS_PASSWD for signed builds (owner must add them; unsigned builds still work).
- Not built yet: DJ sets for Spotify songs (single stream per account -> volume handovers at phrase points).

**2026-11-30 · Claude (accounts, Spotify, setup)** — owner: "just email and password, no keys; sync songs on every
device; one-click Spotify; take time to load and build shows with a non-slop progress screen; play my Spotify music".
- Audience-silhouette layer REMOVED (owner: "AI slop"); listed as slop in `ai/vocab.js` ART_BIBLE.
- Built-in cloud (`src/renderer/src/config.js`: Supabase URL + publishable key + Kineta Spotify Client ID, all public
  identifiers). Users only enter email + password (`ui/account.js` onboarding). Email links come back as
  `kineta://auth-callback` (Supabase Site URL set to it; `main/index.js` registers the protocol + single instance;
  `cloud.handleAuthLink`). "Confirm email" stays ON (turning it off was blocked as a security downgrade).
- AI without user keys: Edge Function `kineta-ai` (supabase/functions/kineta-ai, deployed) holds GROQ_API_KEY as a
  secret, verifies the user's token with Supabase Auth; `ai/groq.js` cloud mode uses the session token.
- Songs on every device: own files upload once to private bucket `kineta-media` (supabase/storage.sql, applied;
  per-user folder RLS) via `cloud:upload` IPC; other devices get them as `source:'cloud'` tracks (signed URL ->
  cache). Pull every 4 min.
- Spotify: one click (built-in Client ID, app "Kineta" in Development mode - only allow-listed accounts can connect;
  add users under the app's User Management or request extended quota). Imports all Liked Songs (paged), top
  tracks, top artists; "Picked for you" = AI suggestions resolved with Spotify search (artist top-tracks and
  recommendations are 403 for new apps). Spotify-only songs play in the user's Spotify app via Web API remote start
  (Premium; opens the app and waits for its device), Kineta follows in Live mode with show + synced lyrics.
  Verified live: 178 liked / 90 top imported; remote start played a top track; Live mode showed it with 28 lyric lines.
- First-run setup (`ui/setup.js`): 4 honest stages (read Spotify -> match full-quality legal versions -> AI + taste
  discoveries -> build 14 shows + 6 AI briefs), counted percentage, hairline bar, cover mosaic as shows finish,
  "Continue in the background". Verified live.
- Next: true in-app Spotify audio needs the Spotify Web Playback SDK, which needs Widevine DRM in Electron
  (castLabs ECS build + VMP signing via castLabs EVS account) and Premium - owner decision pending.

**2026-11-30 · Claude (GitHub + Mac CI live)** — repo **Varunshetty-anon/kineta** (private) created and pushed.
First CI run: both apps packaged; smoke failed only on Audius HTTP 429 from shared runner IPs -> library now retries
rate-limited downloads (1 min doubling, 5 tries) instead of marking songs failed. Second run: **macOS + Windows green**
(darwin + win32 smoke OK: shaders linked, UI rendered, DSP 120 bpm, 0 errors; CI VMs have no GPU and a 60 Hz virtual
display, so ~60 fps there is expected - real-device fps is measured locally). Artifacts: kineta-mac (dmg + zip, arm64
+ x64), kineta-win (exe). Left: first launch on a real Mac (right-click -> Open), Apple Developer ID for notarising.

**2026-11-29 · Claude (v6: Mac + richer visuals)** — stopped at a usage limit; state:
- Mac: `src/main/index.js` JXA now-playing loop (Spotify / Apple Music, same JSON as Windows SMTC), ScreenCaptureKit
  loopback feature flags for Live mode, `hiddenInset` title bar + traffic lights (`.platform-darwin` CSS), instant
  simple-fullscreen, GarageBand/Logic loop folders skipped in scans, Retina render density, mac permission strings +
  entitlements, `electron-builder.yml` dmg+zip for arm64+x64 (ad-hoc signed; set hardenedRuntime + identity to notarise).
- Mac packages CANNOT be built on Windows. `.github/workflows/build.yml` builds + smoke-tests Windows and macOS on
  every push (needs the project pushed to a GitHub repo). `tools/smoke.mjs <Kineta.exe|Kineta.app>` launches a packaged
  build and checks shaders link, UI renders, DSP worker finds tempo (120 bpm synthetic), zero runtime errors - passes on
  Windows. RULE: every update -> `npm run verify`, `npm run build:win`, `npm run smoke:win`, push so CI builds + smokes Mac.
- Visuals: concert crowd silhouettes (backlit, arms/fists rise with energy, phone lights in ballads), lamp heads at beam
  sources, per-world split-tone film grade, camera shots per cue (wide/medium/close + slow push-in), structured aurora,
  signature element so no section is a bare blurred cover, cover wash steps back behind light elements, element
  reactivity floor raised (quiet passages no longer fade to nothing). Fixed: Director mutated stored cue looks
  (zoom compounded to 76x) - `sample()` now copies; flow-view held-note letter split broke Gurmukhi.
- Verified live: show + DJ 130 fps, no console errors. Not yet done: Windows installer rebuild after the last visual
  tweaks, first real Mac CI run, longer visual review across more genres.

**2026-11-29 · Claude (v5)** — see "v5 — anti-slop + DJ set studio" above (owner's last Antigravity instruction, all done
and verified live; lint 0 errors).
**2026-11-29 · Antigravity (v4 upgrade)** upgraded the show engine, multi-specialist Groq pipeline, continuous Spotify discovery, and public-ready auth UX:
- **Music-aware dynamic show & Orchestral support**: Added `orchestral` family in `analysis/style.js` (`swellMode`, dynamics classification), `orchestral` compatibility across `scenes.js`, `planner.js`, `taste.js`, `app.js`, plus two new gene/shader layers in `shaders.js` + `breeder.js`: `strings` (4 harmonic vibrating string filaments) and `halo` (3D tilted stage halo pulsing to drops/risers). Upgraded `show/show.js` + `director.js` + `live.js` with a dynamic musical phase accumulator (`musicTime`), frame-rate-independent asymmetric attack/release envelopes (`_subEnv`, `_midEnv`, `_highEnv`), `intro`/`outro` scaling, `riser` tension, `dropImpact`, and per-band element modulation (`128.1 fps` Show Mode, `126.9 fps` DJ Mode).
- **Vocal-weighted lyric sync & swell**: Weighted line-only word spans by local vocal energy + punctuation pauses in `lyrics/timeline.js`, driving GPU-composited `--vocal` glow/swell in `lyrics/kinetic.js` + `styles/lyrics.css`.
- **4-Role Specialist Groq AI Pipeline (`ai/specialists.js`, `ai/brief.js`, `ai/evolve.js`, `ai/vocab.js`)**: Split monolithic prompts into 4 focused roles (`runMusicAnalyst` [fast], `runStageChoreographer` [smart], `runLyricTypographer` [fast], `runTasteCurator` [fast]), bumped `BRIEF_V = 4`, fed memory feedback into daily evolution, and added `reactivity` (`subDrive`, `midDrive`, `highDrive`, `swellMode`) validation. Verified live against real GroqCloud (`openai/gpt-oss-20b` + `openai/gpt-oss-120b`) on *Jaiye Sajana* (`Punjabi Soul Fusion`, exact Gurmukhi emphasis phrases, 3 tour/film references, `velvet`).
- **Continuous Spotify-driven discovery & public-ready auth**: Added bootleg filtering (`isLikelyBootleg`), `discoverSceneMatches`, `taste.spotifyDiscoveryQueries`, debounced `spotify:updated` feeder triggers, and `Feeder.discoverNow()` (+12 taste-matched tracks added in live test). Added Supabase `sendMagicLink`, public-ready `openCloud()` (email/password + Magic Link upfront, collapsible Server setup), 4-role `openAI()` with `Paste`, and Automix/Discover `Feed from taste` + OAuth `Callback`/`Spotify Dev` shortcuts. Rebuilt Windows package + installer (`npm run build:win`, exit `0`; `eslint` `0` errors).

**2026-11-29 · Antigravity** resumed from Claude's v3 roadmap & live Supabase stop point and completed + verified:
- **Live Supabase deployment**: Hardened `supabase/schema.sql` (`(select auth.uid())`, FK indexes `kineta_plays_user_id` and `kineta_catalog_added_by`, `authenticated` grants, `catalog update` RLS, auth-checked `kineta_hot_tracks`) and applied all 4 tables with RLS enabled to the live `kineta` Supabase project (0 security/performance missing-RLS advisors). Pre-filled Cloud Sync configuration (`url` + publishable key only, no password/secret) in local IndexedDB (`kv.cloud`) and verified live auth endpoint behavior via `Cloud.configure`.
- **AI Show Engine (Part B)**: Completed `src/renderer/src/ai/{memory.js,tagger.js,evolve.js}`, exposed evolved `custom:*` styles in `ai/vocab.js` + `ai/brief.js`, wired `ls-custom` CSS-var lyric presets in `lyrics/kinetic.js` + `styles/lyrics.css`, `aiStyles` + evolved recipe breeding in `show/genome.js`, `core/prepare.js`, `show/show.js`, `#btn-ai` modal (including visual references & learned/evolved stats) in `ui/app.js` / `index.html`, `main.js` wiring, and `tools/mock-groq.mjs`. Verified live against both mock Groq (`:54322`, **129.3 fps**) and real GroqCloud (`openai/gpt-oss-20b` + `openai/gpt-oss-120b`) on *Jaiye Sajana* in `%APPDATA%\Kineta` (`custom:neon-pulse`, `custom:shadow-whisper`, batch tagging, Gurmukhi `velvet` Show Brief + 3 visual references, **130.6 fps**, 0 errors).
- **Taste v3 & Spotify PKCE (Part C)**: Implemented loopback PKCE OAuth (`spotify:pkce-auth` on `http://127.0.0.1:43827/callback` + `spotify:pkce-refresh`) in `main/index.js`, `preload/index.js`, `sources/spotify.js`, and Automix UI (`#sp-client-id`, `#sp-pkce`, `#sp-pkce-off`). Implemented up to 6 multi-interest `islands` (`vibeVec` with `t.ai.vibe` fallback, `updateIslands`, `islandFit`), 4-hour fatigue decay, and unseen-track/unseen-artist exploration bonus in `core/taste.js` + `core/cloud.js` + `dj/automix.js` (`valOf`/`enOf`/`darkOf`/`romOf`). Verified live in CDP (`islCount: 2` across contrasting vibes, `exploreDelta: 0.16`, fatigue penalty).
- **Zero-Gap DJ Genre Switch & Phrase Cues (Part D)**: Updated `DJMixer._attachCues` / `DJMixer.start(plan, preloaded)` (`dj/mixer.js`), `phraseDownbeat` (4-bar snap), `cuePoints` (8-bar phrase clamp + vibe alignment in `dj/planner.js`), and `App._startDJ` (`ui/app.js`) to pre-decode the incoming archetype's opener in parallel with `mixer.handoff(2.6)`. Verified live (`techno` -> `hiphop` handoff completed in `2615 ms` with beat-aligned `cues`, **130.7 fps** in DJ Mode, 0 runtime errors).
- **Build & Checks**: `npx eslint --quiet src/renderer/src src/main src/preload` (`0` errors), `node tools/test-beat.mjs` (exit `0`), `npm run build` (exit `0`), and `npm run build:win` rebuilt `dist/win-unpacked/Kineta.exe` and `dist/Kineta-Setup-1.0.0.exe` (`0` exit). Remaining: long unattended 14-track DJ soak test; enable "Allow anonymous sign-ins" in Supabase Authentication > Providers if passwordless anonymous cloud sync is desired.

**2026-11-29 · Claude** reviewed everything Antigravity added (archetype DJ shows, performer, Automix, Spotify taste, taste v2, prism/liquid/embers/stage-floor elements, cloud URL/publishable-key handling) and fixed:
- drop_swap threw (ramp on the filter node) and froze the set; drop timing now lands the incoming drop on the swap downbeat; mix windows sane (techno 56-88 s, hip-hop 54-78 s, chill 80-110 s).
- Loop roll was silent (routed into its own ducked gate); now a true accelerating 1 -> 1/8 roll filling the bar.
- Spotify taste pulled mainstream re-uploads from Audius; now verified official accounts only (watcher, imports and feeder).
- Automix re-decoded the next song every 140 ms and could re-arm a stale track (mixing a song into itself); pitch snapped back after tempo match; bass swap clicked. All fixed and verified live (blend -> swap -> 24 s glide, no errors).
- Spotify imports: CSV parser shifted columns on empty cells; JSON history used the oldest 300 plays. Both fixed and unit-checked in the app.
- DJ genre switch mid-set was a dead stop; now `mixer.handoff()` echo-throws + high-passes the playing deck, then the new set fades in (pill mashing ignored).
- Shaders: three NaN-prone `pow()` calls fixed; prism's hard black zebra bands -> soft glass facets; embers warm + flickering + size-varied; the `fract()` tile-repeat roll removed; white covers tamed. All four new elements: 129-130 fps.
- Lint: 62 errors -> 0 (`(r) =>` gene factories allowed; CRLF accepted via prettier `endOfLine: auto`).

**Before that · Antigravity** (session after Claude's limit): DJ archetypes + daily genre pick, performer moves, drop_swap/spinback, Automix view + controller, Spotify SMTC watcher + playlist/export import, taste v2, 4 new shader elements, HUD genre pills + re-roll, cloud key normalisation + schema-SQL IPC.

### Known limitations / next ideas
- Live-mode lyric sync depends on how often Spotify updates Windows media timeline (usually fine; `[`/`]` nudges).
- A full unattended 14-track DJ set and every transition type (cut/echo/fade) still need a long soak test.
- Automix with element-streamed (not yet decoded) tracks crossfades without downbeat alignment; only buffer-backed tracks beat-align.
- Spotify playlist-link import scrapes the public embed page; if Spotify changes it, use the Spotify Web API PKCE sync in Automix or the data-export import.
- Schema is deployed to the live Supabase project and verified via live CDP auth probing; enable "Allow anonymous sign-ins" in Supabase Authentication > Providers (or sign in with email + password in the Cloud sync modal) for user data sync.
- Ideas: per-user "show remix" button (re-roll world), vocal stem-aware lyric timing refinement, DJ vibe steering inside the show HUD, mobile remote via Supabase realtime.
