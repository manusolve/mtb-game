# Fall Line

A downhill mountain bike game that runs in the browser. Three.js and TypeScript, with every model, texture and sound generated in code.

## Run it

```
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`. `npm test` runs the physics, track and suspension tests.

## Trails

- **Pinewood Flow**: hand-cut forest singletrack with roots, two rock gardens, drops and a few built jumps.
- **Black Ridge**: an exposed race track with rock steps, blind rolls, stacked drops, off-camber roots and a gap.

## Controls

| | Gamepad | Keyboard |
|---|---|---|
| Steer | Left stick | A D |
| Shift weight | Left stick up / down | I K |
| Pedal | RT | W |
| Brake | LT (X or LB rear, RB front) | S (Shift or X rear) |
| Flick the back end | Right stick sideways | Q E |
| Pump | Right stick up / down | Hold and release Space |
| Bunny hop | Hold A to crouch, release | Hold Space to crouch, release |
| Respawn, restart, pause | Y, Back, Start | R, Backspace, Esc |
| Camera, sound | D-pad up, none | C, M |

## Garage

Five bikes, each with its own geometry, plus forks, shocks, tyres, accessories and a colour for every part. Click a part of the bike to paint it. Builds are saved in the browser.

Setup changes how the bike rides. Head angle, wheelbase and trail set how fast it turns in and how steady it is; travel, spring curve and damping come from the fork and shock; tyres change grip by surface. Forks and shocks are modelled on real products, but the numbers are estimates chosen for feel, not manufacturer data.

## How the physics works

`src/physics/bike.ts` steps a rigid body at 240 Hz on two suspended wheels, with friction-limited tyres and the rider as a separate mass on their legs. Pumping and bunny hops come from that extra mass, not from a scripted boost: a hop is the same leg push as a pump, fired quickly from a full crouch, then the legs fold so the bike comes up. The brake levers stop short of locking a wheel, except the rear lever on its own, which skids. The rider does have balance assistance on the ground and in the air. In a crash the rider becomes a jointed ragdoll and the bike tumbles on its own.

## Development

`?demo` lets the test rider take the run, and `?level=1` starts a trail directly. `?debug` stops the normal loop so scripts can step it through `window.fallLine.debugAdvance(seconds)`.
