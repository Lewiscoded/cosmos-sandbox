# Cosmos Sandbox

**▶ Play it now: https://lewiscoded.github.io/cosmos-sandbox/**

![Black hole close-up](screenshots/02-black-hole.jpg)

More in [screenshots/](screenshots/).

A three.js gravity sandbox: build solar systems with stars, planets, gas giants, moons, comets, black holes, wormholes and asteroid belts, then watch real N-body gravity take over.

## Run it

Double-click `start-game.bat`, or from a terminal:

```
npm install
npm run dev
```

## Features

- **9 creation tools** (keys 1–9): Star, Planet, Gas Giant, Moon, Comet, Black Hole, Wormhole, Asteroid Belt
- **Comets** with ion and dust tails that point away from the nearest star
- **Supernovas**: a star that reaches 8,000 mass explodes and leaves a black hole or a spinning pulsar. You can also hit Detonate
- **Climates**: rocky planets freeze, thrive (🌍 habitable) or scorch depending on starlight. The green ring around a star is its habitable zone
- **Tidal disruption**: get too close to a star or black hole and planets are torn into debris rings
- **Wormholes**: linked gates that teleport anything flying through
- **Missions** (🏆): five challenges with best-time records
- **Saves** (💾): save systems in your browser, or share them with friends as a code
- **Nav map**, **object list**, **fly-to camera** (double-click anything)
- **Gravitational lensing** around black holes
- **Synthesized sound**: ambient music and effects, no audio files
- **3 themes**: Deep Space, Retro Neon, Mission Control (👁 View menu)

## Publishing

Every push to `main` builds the game and publishes it to GitHub Pages automatically (see `.github/workflows/deploy.yml`).

## Where things are

- `index.html`: page layout (top bar, toolbar, panels, modals)
- `src/style.css`: styling and the 3 themes (CSS variables at the top)
- `src/main.js`: the game itself
  - **CONSTANTS**: `G` (gravity), `SN_MASS` (supernova limit), habitable zone range, and `DEFAULTS` for each tool
  - **BODIES**: `createBody` builds what each object looks like
  - **PHYSICS**: `computeAcc`, `step`, `merge`, `disrupt`, `teleport`, `supernova`
  - **SCENES**: `loadPreset`. Add your own starter scenes here!
  - **MAIN LOOP**: `animate`
- `src/challenges.js`: the missions. Copy one to make your own
- `src/audio.js`: sound synthesis
- `src/textures.js`: procedural planet, star and black hole textures
- `src/lensing.js`: the black hole lensing shader
- `src/storage.js`: saves and settings (browser localStorage)
