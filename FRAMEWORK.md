# Whats Left of Earth: framework

How the game is put together, so the next update can start here instead of re-reading 4,000 lines.
What changed and when: [CHANGELOG.md](CHANGELOG.md) (also in the game: ARCHIVE › PATCH NOTES).

## The shape of it

| File | What it is |
|---|---|
| `index.html` | The whole game: rules, 3D client, lobby, music, networking, patch notes. One file, no build step. |
| `server.mjs` | The online server (plain Node, no dependencies). Serves `index.html`, runs every online match, keeps accounts. |
| `check.mjs` | The pre-ship check: loads the rules and runs bot matches on every map, then checks the patch notes. |
| `changelog.mjs` | Writes `CHANGELOG.md` from `PATCHES` + git history and prints the next commit message. |
| `auto-sync.sh` | Run on every save: check → changelog → commit → push to GitHub → `update-bloom.sh`. |
| `stamp-build.mjs` | Stamps `const BUILD` in index.html with a content hash; run by `auto-sync.sh` before each commit. |
| `update-client.sh` | For other devices that keep their own copy: pulls the newest build (git, else from the server). `--install` runs it every 3 min. |
| `update-bloom.sh` | Uploads the game to the Bloom Host server through the panel API and restarts it. |
| `launcher/Launcher.java` → `server.jar` | Bloom only runs Java: this downloads Node.js and starts `server.mjs`. |
| `three.min.js` | three.js 0.180 (also loaded from `../three.min.js` inside Game Vibes). |
| `icon.svg`, `package.json` | Game Vibes icon; minimal package file for the host. |
| `make-deploy.sh`, `upload-to-bloom.sh` | Manual fallbacks: build `deploy.zip`, upload over SFTP. |
| `data/` (gitignored) | Server-side accounts (`accounts.json`, scrypt hashes) and `devkey.txt`. Never committed or uploaded by sync. |

The game lives in `~/Games/vibes/ashfall` (the folder name stays `ashfall` so saves keep) and is played from
Game Vibes, or in any browser from the server. It follows the Game Vibes rules: Esc/P pause, Q quits from pause,
colours only from `PALETTE`, `random()` from the frame, three.js from `../three.min.js`.

## index.html, top to bottom

1. **CSS and HTML**: the lobby (`#title` with the 7 tabs and their `.pane`s), HUD, results, pause, touch controls.
   `#home` is the home screen over the lobby (`showHome`/`hideHome`, panorama strips from `drawPanorama()`, scrolled by
   `homeTick`); any key or click goes in, the name in the top bar (`#brand`) or Backspace on Play comes back. The logo (`logoSvg()`, a plain script right after `#boot`) is on the boot screen; `icon.svg` is the same drawing.
2. **The Game Vibes frame**: `PALETTE`, `saved` (localStorage), `sound`/`noise`, `state`, the loop (`frame`, fixed 120 Hz `update`, `draw`).
3. **`// SIM-BEGIN` … `// SIM-END`: the rules.** Pure JS with no DOM or three.js. Returns
   `SIM = { POWERS, WEAPONS, MAPS, MODES, MASTERY, Match, cleanKit, randomKit, moveBody, … }`.
   **`server.mjs` and `check.mjs` read this exact block out of `index.html` and run it**, so there is one copy of the
   rules: change a rule here and both the client and the server pick it up (the server on restart).
   - `POWERS`: 26 powers (Elements side, Technology side implants, developer-only `STRING`/`DEVASTATOR`).
     Each has 4 abilities made with `A(key, name, kind, cd, desc, opts)` or a passive `P(...)`.
     Kinds: bolt, beam, cone, nova, zone, wall, dash, leap, blink, buff, grapple, turret, passive. `R` = ultimate.
     `beats` = counters (1.25× / 0.8×); `zapsTech` = 1.25× on implants.
   - `WEAPONS`: developer weapons (SHAPESHIFTER, CYBERBLADE).
     A drawn Cyber Blade (`bladeOut`) takes LMB (`slash`, fills `p.charge`) and RMB (`discharge`; at 100 it becomes `storm`).
   - Breakable cover: `mapMaker` marks loose boxes `brk`; `smash` puts them in `match.broken` (snapshot `br`), the client
     hides them in `syncBroken`. They return each round, or after 30 s in the arena.
   - `MAPS`: built with `mapMaker({ name, modes, size, sky, blurb, spawns, point | hills, floors?, build({ b, stairsX, stairsZ, walls }), logs, decor })`.
     `b(x, z, w, d, h, y, material)` adds a box. `floors` (optional) are where there is ground; off them is a fall.
     Optional `abyss` (a PALETTE colour for a glowing drop), `indoor` (no skyline).
   - `MODES`: siege (5v5, rounds), duel (1v1, rounds), ffa (arena, moving hill, respawns).
     Two respawning modes nobody wins by score (`match.open`): **world** (the Open World: one map as a district, raiders
     on team `R` who keep to their patch and attack people within `aggro`; people only hurt people inside `match.ring`,
     the map's first hill or point) and **story** (offline: a chapter from `STORY`, see below).
   - `ROUTES` (tech: THE ARC, earth: THE FIRST CITY) and `STORY`: the chapters, in order within each `route`. Each has `map`, `start` (where your side spawns), `allies` (`[name, power]`), and
     `stages` of `kind` reach (`at`, `r`), clear (`foes`, `from`), hold (`at`, `r`, `time`, `foes` who respawn while you
     hold), boss (`boss: { name, power, hp }` × health). `say` lines play as radio when a stage starts. `nextStage` swaps the
     foes over; the last stage finishing is `finish('A')`. Snapshots carry `obj: [stage, progress, foes left, chapter]`
     (story) and `ring` (world). `check.mjs` checks every spot stands on open ground and plays every chapter through.
   - `class Match`: the authoritative fight. `add`, `fillBots`, `step(dt)`, `snapshot()`, `botThink`, events via `emit`.
     Persistent (online) rooms roll into a new match and rotate to the next map of their mode.
4. **Client data**: ability skins, `SHOP_CATS` + `ITEMS` (everything Chrome buys), `questsFor` (5 per power),
   daily `CONTRACTS`, `LORE` (world, secret, timeline, powers, people, logs L1–L69), `MILESTONES`, **`PATCHES`** (the patch notes; `VERSION` = top entry).
5. **The profile**: `loadProfile`, `saveProfile`, account sync (`pushProgress`, three-way `mergeProgress`,
   `adoptProgress`). Synced keys are `PROGRESS_KEYS`; anything new that should follow the account must be added
   there **and** given a merge rule in `mergeProgress`.
6. **3D**: textures and `MAT` materials, `buildMap` (+ `decor` kinds, + `detailMap`: seeded, instanced, visual-only
   rubble/trims/rebar/girders/litter/cables), the rooftop showroom, avatars (`makeAvatar`, `dressAvatar`, pets),
   particles, spell visuals. Gear models: `buildCyberBlade`, `buildNecklace` (Shapeshifter), `buildGear` (one implant
   look per tech power, living hands per element); animated bits push a `fx(t)` into `av.fx`, run by `poseAvatar`.
   Pets animate through `g.userData.anim(t, moving)`.
   **No flicker rule**: two faces must never share a plane. Avatar outfit layers use `layered(mat, n)` (polygon
   offset; a higher `n` draws on top), map boxes grow by the smallest step that clears every face already placed.
7. **A match on screen**: `V` view state, input (pointer lock, touch), client prediction (`PRED`, `reconcile`),
   `drawMatch`, camera, `onEvent` (what each sim event looks and sounds like, rewards, quest/contract ticks),
   `matchOver` (results and Chrome), the HUD, lore pickup (`checkLogs`).
8. **Music**: a small synth + sequencer, one track per menu (`TRACKS`), crossfaded by `musicWant`.
9. **Online**: `NET`, `netConnect`, `netMessage`. `DEFAULT_SERVER` is the public Bloom address.
10. **The lobby**: `LOBBY` state, `setTab`, one `renderX` per tab (play, loadout, quests, shop, locker, archive,
    controls), `act()` handles every `data-act` button, keyboard focus movement.
11. **`build()`** (runs once), `draw()`, the rooftop camera, and the frame loop.

## Online

- WebSocket JSON messages. Client → server: `hello`, `register`/`login`/`auth`/`save`/`redeem`/`logout`, `queue`,
  `cancel`, `leave`, `quick {mode}`, `create {mode, isPublic, bots, map}`, `join {code}`, `in` (inputs with
  seq/edges/yaw/aim), `kit`, `ping`.
  Server → client: `welcome`, `lobby`, `queued`, `match`, `s` (snapshot, 20/s), `end`, `account`, `saved`,
  `conflict`, `auth`, `err`, `pong`.
- The server runs matches at 60 Hz. Clients predict their own movement and reconcile; others are interpolated ~110 ms behind.
- Accounts: `data/accounts.json`; progress is stored as an opaque blob with a revision, so new progress fields
  need no server change. The name RAMENNOODLES needs the developer key; developer accounts get developer content online.
- Env: `PORT`/`SERVER_PORT` (default 8420), `PUBLIC_ADDR`, `DEV=1`, `DEV_ACCOUNTS`, `DEV_KEY`, `DATA_DIR`.
  On Bloom, `host.json` (written by `update-bloom.sh`) sets the port 3262 and public address `76.164.197.228:3262`.

## Shipping an update

1. Edit. For anything bigger than a line, work on a copy and put it back in one go: every save of a watched file
   (`index.html`, `server.mjs`, `server.jar`, `icon.svg`, `package.json`, `check.mjs`) ships it to GitHub
   **and restarts the live server**.
2. **Add a `PATCHES` entry at the top** (new version, date, title, player-facing notes). Bump the patch number for
   fixes, the minor number for features.
3. `node check.mjs` must pass (rules load, bots play every map in every mode, patch notes read).
4. Save. `auto-sync.sh` waits 20 s, checks, runs `changelog.mjs` (rewrites `CHANGELOG.md`, adds a line to its update
   log), commits as `vX.Y.Z: title` (or `vX.Y.Z follow-up: files` if that version already shipped), pushes, and runs
   `update-bloom.sh`. Log: `~/.local/state/whats-left-of-earth/sync.log`; a failure sends a desktop notification and ships nothing.
5. Testing: `#practice=siege|duel|ffa` in the URL jumps into a practice match;
   `omarchy agent look page index.html --keys "3"` screenshots a lobby tab and reports console errors.

## Adding things

- **A power**: add it to `POWERS` in the SIM block (path, group, color, beats, niche, 4 abilities). Quests,
  shop skins and the loadout pick it up on their own. Bots use ability 0 and whatever fits.
- **A map**: add a `mapMaker({...})` to `MAPS` with spawns, a `point` (siege) or `hills` (ffa), and lore `logs`
  `[id, x, y, z]`; add the log text to `LORE.logs`. Check spawns and logs aren't inside boxes, and `node check.mjs`.
  New materials go in `makeMaterials()`, new skies in `SKIES`, new decor kinds in `decor()`.
- **A shop item**: `I(cat, id, name, price, colour, extra)` in `ITEMS`. Wearables also need drawing in `dressAvatar`;
  banners, titles, kill/win effects with existing patterns work as data alone.
- **A lobby feature**: render it in that tab's `renderX`, give buttons `data-act`, handle them in `act()`.
- **A story chapter**: add it to `STORY` with its `route` (order within a route matters: a route's first chapter opens the world, its last is that route's ending, which opens Siege/Duel/Arena and gives `ENDING_TITLE[route]`). Chapter ids must be unique and never change (saves keep them).
  Keep the dates in October 2100 and the people consistent with `LORE`. Run `node check.mjs`: it rejects spots inside
  boxes or off the floor. `#practice=story&chapter=N` opens one; `#practice=world&map=KEY` walks a district alone.
- **The gate**: `profile.story` (`route` the side picked, `done` chapter ids, `ended` routes finished, `complete`) follows the account. `storyDone()` shows the player
  fights in PLAY, `worldOpen()` the Open World. Saves from before 0.10.0 that had played a match start `complete`.
  The gate is client-side; the server does not enforce it. Lore logs only show and count in `world`.
- **Saved progress**: add to the profile in `loadProfile`; if it should follow the account, add it to `PROGRESS_KEYS`
  and `mergeProgress`, and default it in `restoreGuest`.

## Lore, in brief

The dates below are the owner's canon; keep new lore consistent with them and with `LORE`.

- **2030–2040** corporations against governments; the corporations win. 2039 the black stone falls.
- **2047–2049** the corporations invent the Cyber Blade to counter elementals (then only a theory) and keep implant users in
  check. Mira Sol is made to forge it (2048). Like an implant, it turns the holder's biochemical energy into electricity
  and magnetism, and it drains ordinary people, so it is boxed up in Foundry Nine. An elemental's reserves are far greater
  but not unlimited: Vael can use its full potential, and being drained by it is what kills him. It was hidden the
  night he died, and nobody knows who has it now.
- **2045–2060** implants turn the old world into the cyber society (the Lattice, run by HALCYON from 2050). The
  corporations, unsatisfied, begin to clash.
- **2058** Vael Orren (he) is born, the first natural elemental. **21 April 2075** he fights all eleven corporations alone with
  the Cyber Blade and loses. He is confirmed dead, of neural and physiological exhaustion, and buried at the Starwell. He
  permanently destroyed seven of the eleven Sovereign implants, which weakened the corporations enough for the crews to have a
  chance. The corporations learn elementals can exist, but the crews keep them busy.
- Vael always thought he was special, and the crews of 2076, 2077 and 2078 have the same mindset (Cato Reyes, Lux Amadi, Ilse
  Marrow). 
- **The Tenfold** (no Cyber Blade): from **2077** Imani Holt, who stole the Devastator, the most powerful implant ever created,
  recruits Quake (Bo Tarrant), String (Odile Fenn), Storm (Juno Pike), Ice (Tove Lund), Root (Seren Adair), Fire (Ines Orren),
  Phantom (Rin Oda), Chameleon (Felix Bright) and Nanite (Sami Abbas). Perfect unity and balance, then the split (2085) that
  makes the Elements and Technology.
- **2076–2078** the biggest corporate conflicts. **By the end of 2079** all of them have collapsed; the Burning
  (the Cinder Protocol, HALCYON unstopped) is the last nine days of that year.
- **2080 on** people scatter and rebuild in new places; some stay to scavenge the burning cities. The generation born in
  2080 is the one fighting as Elements or Technology in **2100**.

The spine under it: the stone is one thing. A splinter is the blade, the heart is HALCYON's core, its dust is in every
implant and so in the ash, so both sides draw on the same source. The four notes are its question ("can you keep them
safe?"). On the ninth night the Tenfold cut HALCYON off from people but left implants running.
`LORE.secret` opens once every log is found. Left open on purpose: who has the blade, where Imani Holt is, where
the 19,204 ship passengers are, and who is calling.

## Live updates

Every copy of the game knows its `BUILD` (stamped by `stamp-build.mjs`). The server reads the build of the index.html
it was started with and serves it at `/build.json` (CORS open) and in every `lobby`/`welcome` message. Copies poll
`/build.json` every 2 minutes; when the server's build differs (and its version isn't older), the lobby shows
UPDATE READY. `/build.json` carries every patch (`patches`) and a hash of each client file (`files`), so the toast
lists everything the copy missed ("4 updates · v0.5.5 → v0.5.9", UPDATE ALL); the lobby message only carries the
newest build and makes the copy fetch the full list. Played from the server's address, UPDATE just reloads.
A copy kept on a device reloads if its files already have the new build; otherwise it downloads the server's page
(the newest build holds every update) into localStorage (`omarchy-game:ashfall:catchup`) and reloads, and the
CATCH-UP block at the top of the module hands over to it on every launch until the files catch up, then drops it.
`update-client.sh` brings the files themselves up to date: every file whose hash differs from the server's list
(index.html, icon.svg, three.min.js), not just the page. An unstamped copy (`BUILD = ''`) never asks.
Flow: save here → auto-sync stamps, commits, pushes to GitHub, uploads to Bloom and restarts it → every running copy
sees the new build within 2 minutes.

## World art (0.8.0)

- **Skies**: each map's `sky` names an entry in `SKIES` (fog, zenith, sun tint, `air`, orb, stars, clouds, `land`). `paintSky` paints it once as a dithered pixel canvas on a dome that follows the camera; `stepAir` drifts ash, snow or spores past.
- **Ground**: a map's `ground` names the material of its floor (default `ground`).
- **Textures** are drawn on a 2–4 px grid and magnified with `NearestFilter`. Use `PALE` for things that must stay pale in light themes.
- **Contact shadows and neon signs** are added by `detailMap` from the map's boxes; nothing to place by hand.
- **PIXELS** (`applyPixels`) lowers the render resolution only; the HUD stays sharp.
- **New clothes** go in `ITEMS`, with their shapes in `dressMore`. `back: true` on a cape means it has its own shape instead of cloth.
- `index.html#practice=ffa&map=FROST` opens a practice match on one map.
- **Maps are moments**: every entry in `MAPS` has a `year` and `era` (shown while loading; the Archive sorts by year), plus `city` (`burning`, `lit`, `dead`, `none`), `grow`, `litter`, `neon` and `ground`. In `build`, `prop(...)` places scenery without collision and `solid(...)` places it with collision. Models live in `PROPS`; `buildProps(map)` draws them instanced.
- **The timeline's backdrops**: each `LORE.timeline` row ends in a place key: a map, or one of `PLACES` (client only: scenes nobody plays, made with `placeDef`, or a map put to another year with `another`). `stageStep` fades and calls `buildMap(key, true)`, which leaves out logs and objectives; `CAMS`/`cam` frame the shot. Every year from 2030 to 2100 has a row: keep it that way. `LORE.chapters` holds the index each chapter starts at.
- **Greenery**: each map's `grow` sets how much grows there, by its year. `detailMap`, `skyline` and `overgrowRoof` hang instanced `MAT.ivy` sheets (cut out, swaying by `WIND`) and `MAT.bush`. The home screen's vines are drawn in `drawPanorama`.

- **Music**: `TRACKS` holds each opening theme; `SONGS` adds the sections that follow it (one chord per bar, melody in `line`).
- `VARY` gives each section lists of patterns that change every bar, and `turn`, the melody the theme returns with on alternate passes. `musicBus` is the stereo, ducking and echo for each playing track.
