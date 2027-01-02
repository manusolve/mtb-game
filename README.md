# Mach Slapper

A downhill mountain bike game that runs in the browser. Three.js and TypeScript, with every model, texture and sound generated in code.

## Run it

```
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`. `npm test` runs the physics, track and suspension tests.

## Trails

- **Meadow Mile** (green): wide and gentle, long bends and soft rollers.
- **Foxglove Trail** (blue): smooth and quicker, berms, small tabletops, one little drop.
- **Bluebell Run** (red): fast flow with berms, rollers, friendly jumps and two small drops.
- **Skyline Jump Line** (red jump line): steep-lipped tabletops and gaps built for height, joined by wide berms.
- **Pinewood Flow** (black diamond): forest singletrack with roots, two rock gardens, drops and built jumps.
- **Black Ridge** (double black diamond): an exposed race track with rock steps, blind rolls, stacked drops, off-camber roots and a gap.
- **Red Mesa** (double black diamond), **Widowmaker** and **Vulture's Drop** (triple black diamond): red canyon ridges with cliffs either side, big drops, steep rolls and chasm gaps.
- **Trail Centre**: one hill with five trails (green to black diamond) in their own lanes, each with four checkpoints. A run started from the top of a trail is timed and its best kept. A tarmac road runs down the side; stop in the bottom clearing, or press B there, for the truck back to the top.

## Moves, crashes and replay

- **Flips:** in the air, push the left stick fully back for a backflip or forward for a frontflip and hold it. Keep holding with enough air for a second. Landing short throws you.
- **Weight:** hang back on steep ground. Neutral or forward with a handful of front brake and you go over the bars.
- **Whips and spins:** a short push of the right stick in the air whips the bike. Keep it fully over and it spins: 180, 360 and on. Let go and it comes round to the nearest half turn. Landing sideways throws you.
- **Backwards:** land a 180 and you roll tail first. Steering is reversed, slow to answer and wobbles with speed; a hard flick swings the bike back round.
- **Damage report:** after a crash, a list of what got hurt.
- **Replay:** "Watch replay" on the pause or finish screen plays the last 90 seconds. A plays and pauses, the left stick scrubs and sets speed, Y changes camera, the right stick orbits, B goes back.

## Controls

The game is designed around an Xbox controller. The keyboard works as a fallback.

| | Gamepad | Keyboard |
|---|---|---|
| Steer | Left stick | A D |
| Lean forward / back | Left stick up / down | I K |
| Sprint | RT | W |
| Brake | LT (X or LB rear, RB front) | S (Shift or X rear) |
| Whip, spin | Right stick: push right and the rear goes left | Q E |
| Pump | Right stick up / down | Hold and release Space |
| Bunny hop | Hold A to crouch, release | Hold Space to crouch, release |
| Get back on | B | R |
| Change view | Y | C |
| Restart, pause | View, Menu | Backspace, Esc |
| Menus | LB / RB pages, LT / RT garage sections, A choose, B back | Q / E, Z / X, Enter |
| Sound | none | M |

## Settings

Speed in km/h or mph, air help, pumping help, steering help and camera view (chase, close, high, helmet, side). They are on the Settings page and the pause screen. Jump lengths are shown in feet; everything else is metric.

## Garage

Five bikes, each with its own geometry, plus forks, shocks, tyres, accessories and a colour for every part. Click a part of the bike, or choose it from the list, to paint it; picking a colour returns you to the part. Builds are saved in the browser.

Setup changes how the bike rides. Head angle, wheelbase and trail set how fast it turns in and how steady it is; travel, spring curve and damping come from the fork and shock; tyres change grip by surface. Forks and shocks are modelled on real products, but the numbers are estimates chosen for feel, not manufacturer data.

## How the physics works

`src/physics/bike.ts` steps a rigid body at 240 Hz on two suspended wheels, with friction-limited tyres and the rider as a separate mass on their legs. Pumping and bunny hops come from that extra mass, not from a scripted boost: a hop is the same leg push as a pump, fired quickly from a full crouch, then the legs fold so the bike comes up. The brake levers stop short of locking a wheel, except the rear lever on its own, which skids. Tyres have more side grip than real ones, and suspension returns slowly after a jump so the bike does not spring back up. The rider does have balance assistance on the ground and in the air. In a crash the rider becomes a jointed ragdoll and the bike tumbles on its own.

## Development

`?demo` lets the test rider take the run, and `?level=1` starts a trail directly. `?debug` stops the normal loop so scripts can step it through `window.machSlapper.debugAdvance(seconds)`.
