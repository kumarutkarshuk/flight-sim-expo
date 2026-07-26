# Flight Sim

A small out-the-window flight simulator for Expo (SDK 54), rendering with
`expo-gl` + three.js and flying on a real lift/drag/thrust/gravity model.

## Running

```bash
bun install
bun run start
```

Then open it in Expo Go or a development build. The app is landscape only.
`expo-gl` is bundled with Expo Go, so no custom native build is required.

Fly it on a physical phone if you can. The iOS Simulator has no hardware
OpenGL — it reports `Apple Software Renderer` and rasterises every pixel on the
CPU, so a full-screen 3D view there costs seconds per frame and never paints.
The app detects that renderer and drops to a quarter-resolution drawing buffer
stretched over the screen, which holds 60 fps in the simulator at the cost of a
soft image. On device the scene renders at full native resolution.

## Flying it

You start on runway 36, engine idling.

| Control | What it does |
| --- | --- |
| Throttle (left) | Engine power, 0 to 100% |
| Stick (right) | Pull back for nose up, left/right to bank |
| `< RUD` / `RUD >` | Rudder, and nosewheel steering on the ground |
| `BRAKE` | Wheel brakes |
| `COCKPIT` / `CHASE` | Switch between the eye point and an external view |
| `RUNWAY` / `IN AIR` | Reset onto the threshold, or start airborne at 1500 ft |

Full throttle, keep straight with the rudder, and ease back at about 55 kt. She
stalls around 48 kt, cruises near 120 kt and climbs at roughly 700 fpm.

Land under 700 fpm of sink, wings level and pointed down the runway, and the
touchdown gets graded. Exceed those and you break the aeroplane.

## How it fits together

```
src/sim/       flight model, no framework dependencies
  aircraft.ts    Cessna-172-class constants
  mathx.ts       vector and quaternion helpers
  physics.ts     fixed 120 Hz step, NED frame, quaternion attitude
src/render/
  renderer.ts    expo-gl canvas shim and the NED <-> three.js frame conversion
  scene.ts       sky, farmland, airport, wrapping scenery lattices, cameras
  textures.ts    every texture, generated procedurally at startup
src/components/  HUD and touch controls
app/index.tsx    frame loop tying the three together
```

Translational motion uses genuine aerodynamics, which is what makes stalls,
glides and climb performance behave. Rotation uses a damped rate-command model
scaled by dynamic pressure, so the controls go mushy near the stall, with static
stability, dihedral effect and turn coordination layered on top. Attitude is a
quaternion, so aerobatics do not hit gimbal lock.

The simulation state lives in a ref and never triggers a React render. Smooth
HUD elements are driven by Reanimated shared values written from the frame loop;
the numeric readouts refresh from a 12 Hz snapshot.

## Checks

```bash
bun scripts/flight-check.ts      # performance against real aircraft numbers
bun scripts/frame-check.ts       # NED <-> three.js conversion
bun scripts/scene-check.ts       # headless scene graph and a 3 minute flight
bun scripts/preview-textures.ts  # dump the procedural textures to PNG
```
