---
name: verify
description: Build, launch, and drive the Night Terrors browser FPS to verify changes end-to-end (dev server + headless Playwright).
---

# Verifying this game

Single-page Three.js game; everything lives in `src/main.ts`.

## Build & launch

- `npm run build` — tsc type-check + Vite build (baseline validation).
- `npm run dev &` — serves at **http://localhost:5173/night-terrors/** (note the base path; `/` 302-redirects there).

## Drive it headless

Global Playwright is installed (homebrew). In an `.mjs` script:

```js
import { chromium } from "/opt/homebrew/lib/node_modules/playwright/index.mjs";
```

(`NODE_PATH` does not work for ESM imports; use the absolute path.)

- Load **`?stats=1`**: shows the FPS/draw-call overlay (`.stats-overlay`) *and* exposes the game instance as **`window.game`** — TS `private` fields are accessible at runtime, so `page.evaluate` can read `game.enemies`, `game.walls`, `game.currentWorld`, call `game.equipWeapon("rocket")`, `game.spawnEnemy()`, set `game.yaw/pitch`, teleport `game.camera.position`, etc.
- Start the game with `page.click("button.primary-button")`. Clicking the canvas fires the current weapon while playing.
- To reach the wave-4 city transition through the real code path: set `game.wave = 3; game.clearEnemies(); game.nextWaveQueued = true; game.nextWaveAt = 0.01;` and wait ~3 s.
- Player spawns inside the central cave; teleport the camera (e.g. `(0, terrain+1.65, 26)`) before scenery screenshots.

## Gotchas

- Headless Chromium logs `WrongDocumentError ... pointer lock` pageerrors on start/restart — expected (pointer lock is unavailable headless), not a game bug.
- The stats overlay's FPS reading is wrong in frames adjacent to `page.screenshot()`/`page.evaluate()` stalls (can show 2–5 fps); trust readings taken during undisturbed play.
- Perf baseline after the instancing rework (desktop, 1280×720): forest ~90–230 draw calls / ~335k tris; city ~175–235 calls / ~13k tris; 60 fps throughout, including 40+ enemies + grenade spam (~430 calls worst case).

## What to sweep

Startup → enter → shoot each weapon (pickups sit at the five cabins) → kill an enemy (corpse collapses ~0.4 s, then despawns) → rocket/grenade leave fading scorch decals → wave 4 city transition → die → restart rebuilds the forest (persistent shared assets must survive `clearWorld`). Watch `consoleErrors` throughout.
