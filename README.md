# Emberpass
A multiplayer motorcycle exploration game for the browser (Three.js, WebGL2, Node WebSocket server).

## Run it
Needs Node 20 or newer.

    npm install
    npm run build
    npm start            # open http://localhost:8787

Friends on the same Wi-Fi: give them `http://<your-computer's-IP>:8787`, then the room code.
While developing: `npm run dev` (page on :5173, server on :8787).

## Tests
    npm test             # physics model and a real multi-client server test

## Environment variables (see .env.example)
| Name | Where | Meaning |
|---|---|---|
| PORT | server | Listen port, default 8787 |
| MAX_ROOM_SIZE | server | Upper limit per room, at most 16 |
| ALLOWED_ORIGINS | server | Comma separated web origins allowed to connect |
| VITE_SERVER_URL | build | `wss://...` address, only if page and server are hosted apart |

## Deploy
One service (simplest): push this folder to GitHub, create a Node web service (Render, Railway, Fly.io),
build command `npm install && npm run build`, start command `npm start`. These hosts provide HTTPS.

Split: host `dist/` on any static host after `VITE_SERVER_URL=wss://your-server npm run build`, and run
`npm start` on the server host. GitHub Pages can serve the page but cannot run the server.
Free server tiers may sleep when idle, and rooms live in memory, so a restart ends them.

## Controls
W/S or arrows: gas/brake. A/D: steer. G: get off or on (then W/S walk, Shift run). F: full screen. Space: drift. X: wheelie. C: camera (first person, chase, close, cinematic). P: photo. H: horn.
R: back to road. U: HUD. M: map. Enter: chat. Esc: menu. Advanced mode adds J/K brakes, Q/E gears, Shift clutch.
Gamepad sticks and triggers work. All keys and touch buttons can be changed in Settings.

## Code layout
`server/` rooms and validation. `src/world/` terrain, scenery, sky, post effects. `src/bike/` specs, physics, motorcycle and rider models.
`src/game/` input, network, audio, wildlife, settings. `src/ui/` menus and map.

## What is implemented, and what is not
Rendering: cascaded shadow maps, image-based lighting from the procedural sky, PBR materials, ray-marched
clouds and height fog, screen-space ambient occlusion and light shafts (both own shaders), bloom, SMAA/MSAA,
optional depth of field (photo mode) and speed blur, wind-blown vegetation, wet roads with puddles.

Not implemented: WebGPU, screen-space or planar reflections (water and wet roads reflect the sky only),
soft contact-hardening shadows, texture compression/streaming (all textures are generated), tunnels,
fish, squirrels, decals beyond stripes, unlockable cosmetics, gamepad remapping, skinned (single-mesh) riders.

Two maps: Alpine Escape and Himalayan Pass (same landmark layout in the valley, different route, terrain and look).
Simplifications: bikes and riders are generated in code. For photographic quality, supply licensed .glb models. All models and sounds are made in code, so they are stylised,
not photographic or recorded; engine and nature audio are synthesised. Sky colours are an art-directed
approximation, not physical scattering. Each client simulates its own bike; the server rejects impossible
jumps but is not a full server-side physics authority, and riders do not collide with each other.
Weather also affects animals only in a basic way. Animals are roughly, not exactly, consistent between players.

## Assets and licences
No third-party art or audio. Libraries: three (MIT), ws (MIT), vite (MIT).
