# Mach Slapper development log

A running record of what was asked for, what was done, what was measured and what is still open.
Newest status is at the top; the log below it is in time order. Times are UTC.

**Keeping this current:** add an entry with every change to the game, in the same commit. Say what was
asked, what changed, how it was checked, and anything that failed or is unfinished. `AGENTS.md` tells coding
agents to do the same.

## Status

| Request | State |
|---|---|
| Turning less sluggish | Done |
| More grip | Done |
| Braking without skidding the rear | Done |
| Bunny hops using the pumping physics | Done |
| Better-looking bikes, full-suspension frames like the reference photo | Done |
| Slanted, off-centre lettering on the down tube | Done |
| Xbox controller diagram on the Controls page | Done |
| Test run and screenshots of every feature | Done on the new version: 99 screenshots, 116 scripted checks passing |
| This log | Kept in this file |
| Bars turn with the controller stick | Done |
| Tyres no longer swung outwards when leaning; quicker turn-in | Done, measured |
| Back end control un-inverted | Done |
| Full-sprint pedalling, shallower pumping crouch, more realistic rider | Done |
| Bridge off Pinewood, wider corners, new Bluebell flow trail | Done |
| Denser foliage, fuller Black Ridge | Done |
| Settings: km/h or mph, air, pumping and steering help; jumps in feet | Done |
| Controller-first grid UI, button icons, full-page pause, new pad diagram | Done |
| Views on Y, get back on with B | Done |
| Colour picking jumps to the swatches and back to the part | Done |
| More accurate jump measurement | Done, tested |
| Steering turns further and feels controllable | Done, measured; needs a person with a controller |
| Near-real visuals for rider and bikes | Much improved, but not photo-real: everything is still generated in code |
| No spring-back after landing | Done, tested |
| Green, blue and red jump line trails | Done: six trails |
| Rename to Mach Slapper | Done; the GitHub repository and folder are still `mtb-game` |
| Trail centre | Done: playable, with truck uplift |
| Multiplayer | Cancelled for now; never wired up, its dependency is removed |
| Ragdoll joints bend the right way; body does not pass through the bike | Done, tested |
| Whips past 80 degrees, 180s and 360s; backwards riding | Done, tested; needs a person with a controller |
| Over the bars on steep ground; lean with the left stick | Done, tested |
| Damage report after a crash | Done |
| Replay | Done |
| Flips; jump line with more air; bigger jumps everywhere | Done, tested by script |
| Centre trails never cross or climb; checkpoints; hubs, birches, flowers; tarmac road; small signs; truck always there | Done |
| Three canyon trails; grouped trail menu; softer steering | Done; steering feel needs a person with a controller |

### Open problems

- Over the bars, spins, backwards riding and the injury thresholds are tuned by scripts only.
- The trail centre takes a few seconds to build on first open. Rocks beside the trails are not solid (only trees),
  and the bike code's `post`, `rock` and `soft` obstacle kinds are still unused.
- The uplift truck is a plain box model.
- The test rider does not lean back or whip.
- Six trails now load up front: about 21 s in software rendering (12 s for three).
- Handling, the assists and the sense of speed still need a person with a real controller. Headless tests used a
  simulated pad.
- At flat-out pace the test rider can still overshoot the last jumps on Pinewood and Black Ridge.
- Best times do not record whether help settings were on.
- The denser scenery has not been timed on a real graphics card.
- In the last sweep of 90 test-rider runs (five bikes, two trails, nine speed limits), 7 ended in a crash. By
  position and impact: three came up short on Black Ridge's gap at the slowest limit, three landed hard past a
  jump at the higher limits, and one was the hardtail landing hard after the blind roll.
- Handling has been judged by measurements and the test rider only. It still needs a person to ride it.
- On very short windows (390 px tall) the trail list overlaps the menu header.
- Frame rate on a real graphics card has not been measured; this machine has none.

## Log

### 2026-12-31, before this session (from git history)

- **22:25 `ba4c918`** First playable version: physics, two trails, renderer and UI.
- **22:34 `68a0d9c`** Trails rebuilt as technical singletrack. New rider, foliage and mountains.
- **23:08 `854c3af`** Garage, five bikes with working suspension, ragdoll crashes and crash camera.

### 23:13 Request: screenshots of every feature, and a test run

- Cloned the repo. All 47 tests passed and the production build succeeded.
- Wrote throwaway capture scripts outside the repo. They run the real game in headless Chrome through its
  `?debug` stepping hook. There is no GPU on this machine, so each frame takes about 16 seconds to draw.
- The built-in test rider finished both trails on the Anvil with no crashes:

  | Trail | Time | Top speed | Medal |
  |---|---|---|---|
  | Pinewood Flow | 1:45.63 | 43 km/h | Bronze |
  | Black Ridge | 2:06.27 | 44 km/h | None |

- 49 screenshots taken: 24 on Pinewood Flow, 25 on Black Ridge. They cover the countdown, trail features,
  splits and finish screens.
- 53 scripted checks passed and none failed, including saved bests, split deltas, Ride again and a clean
  browser console. These show the game works. They say nothing about how it feels to ride.
- The menu, tricks, crash and garage scripts were written but stopped before producing any screenshots,
  because the next request was about to change how those things look and behave.

### 23:29 Request: handling is bad, bikes are ugly, add an Xbox controller diagram

Reported: sluggish turning, poor grip, braking skids the rear wheel, unresponsive. Measured before changing
anything, on the Anvil unless noted:

| Complaint | Measured | Cause |
|---|---|---|
| Braking skids the rear | Rear wheel locked 96-98% of the time under normal braking | Brake force ignored available grip |
| Sluggish turning | 0.40-0.42 s to lean 30 degrees | Roll control heavily overdamped, slow steering ramp |
| Poor grip | Rider leaned up to 43 degrees on every surface | More lean than loose ground could hold, so the bike slid wide |

Took reference renders of all five bikes. Faults seen: arched top tubes, noodle-like down tubes, murky lighting.

### 23:31 Request: bunny hops, using the same physics as pumping

A hop already existed (hold and release Space or A) but barely worked: after a half-second crouch the rear
wheel rose 2-3 cm on the four full-suspension bikes and 8-9 cm on the hardtail.

### 23:33 Handling and hop rework (`src/physics/bike.ts` and others)

- **Braking:** levers now stop short of locking a wheel and ease off in corners. Pulling only the rear brake
  fully still skids on purpose. The rider also moves further back under braking.
- **Steering:** faster input ramps, quicker bars and a much less damped lean. Gamepad stick curve is less soft.
- **Grip:** higher grip on all surfaces, and the rider now leans only as far as the ground and its banking allow.
- **Hops:** a quick release from a crouch fires the same legs used for pumping, then folds them so the bike
  comes up. A slow release is still a pump. There is no scripted upward boost. A short nose-up effort lifts the
  front first.
- The test rider now uses the bike's own turning limit instead of a fixed number.

| Anvil | Before | After |
|---|---|---|
| Rear lock-up in normal braking | 96-98% | 0% |
| Time to lean 30 degrees, hardpack | 0.40-0.42 s | 0.25-0.26 s |
| Time to lean 30 degrees, roots | 0.40 s | 0.33-0.35 s |
| Stop from 47 km/h on a 20% slope | 19.5 m | 18.1 m |
| Rear wheel height, 0.6 s crouch | about 3 cm | 34 cm |
| Rear wheel height, 0.3 s crouch | not measured | 61 cm |

Tried and changed along the way:

- The first version spun out in slow full-lock turns and crashed on a hard left-right flick at 47 km/h.
  Fixed by leaning on less of the grip and softening the lean response.
- Hops first peaked at 94-101 cm on the Sprig and Gatepost. Leg power was cut.
- The Gatepost could be tipped over in the air by a wheel leaving the ground mid-lean, and once ended up with
  invalid (NaN) physics values. The rider can now stop a roll in the air, and being upside down counts as a crash.
- Added tests for wheel lock-up, quick changes of lean and hop height. One existing test (the short bike turns
  faster) was changed to measure at 0.16 s instead of 0.35 s, because both bikes now reach full lean by then.

### 23:36 Request: full-suspension frames should look like the reference photo

The photo shows a raw aluminium downhill bike. Traits to copy: straight tubes, a gusset at the head tube, a low
top-tube joint with a stub seat mast above it, a large rocker plate driving an upright coil shock, a dark boxy
swingarm, a gold fork, and chunky tyres with sidewall lettering.

### 23:38 Hardtail falls: finding the cause

Ran the Gatepost and Sprig down both trails at ten speed limits each (40 runs), undoing one change at a time:

| Change undone | Failed runs out of 40 |
|---|---|
| None | 8 |
| Stiffer tyre side response | 3 |
| Further-back braking position | 5 |
| Quicker bars | 6 |
| Quicker lean | 8 |
| Leaning on banked ground | 10 |

The stiffer tyre response is the main cause.

The version before the rework failed 7 of the same 40 runs, so undoing the stiffer tyre response leaves the
bikes steadier than they were.

### 23:39 Request: this log

Created `DEVLOG.md`, and `AGENTS.md` so that future agent sessions keep it updated.

### 23:41 Hardtail fix

Put the tyre side response back to its original stiffness and kept everything else. All tests pass. In a sweep of
all five bikes on both trails at four speed limits (40 runs), two failed, both on the Gatepost.

### 23:42 Request: screenshot of slanted lettering on the Anvil

The name was placed for a curved tube, so it sat at an angle and ran off the edge. It is now upright bold type,
centred on the down tube and lined up with it.

### 23:43 New frames (`src/render/bikeModel.ts`, `linkage.ts`, `shapes.ts`)

- All four full-suspension bikes: straight box-section tubes, head gusset with a cut-out, low top-tube joint with
  a stub seat mast, machined block at the bottom bracket, boxier swingarms.
- The Anvil now follows the reference photo: raw metal frame, dark swingarm, gold fork and upright orange coil.
  Saved Anvil builds keep their own colours; "Back to factory colours" applies the new ones.
- Tyres are darker with yellow sidewall lettering, rims are deeper, the front mudguard sits close to the tyre, and
  the garage is brighter.
- The first Anvil linkage passed the tests but was nearly in line, so the rocker flipped downwards. Found by
  looking at the render. Moved the pivots, then checked the rocker angle through the whole travel.

### 23:46 Xbox controller diagram

Drawn as an inline SVG on the Controls page with every button labelled. The keyboard list sits beside it and the
device in use is underlined. On narrow screens the two stack and scroll.

### 23:47 Checks

- 61 tests pass (47 before, 14 added) and the production build succeeds.
- Started recapturing every feature on the new version, and a separate code review of the changes.

### 23:49 Code review findings, both fixed

- **Full brake in a corner spun the bike** (up to 1.7 rad out of line, also in the old version). Braking and
  cornering each spent grip without regard to the other. Braking now uses only what cornering leaves, the rider
  keeps weight on the rear wheel, and an accidental slide is caught. Now at most 0.14 rad.
- **Pressing A or Space to resume or respawn also made the bike hop.** The button is now ignored until released.

### 23:50 Request: make the Anvil look like the photo

Took the key points from the photo using the wheelbase as the scale, and compared renders side by side. Lower
rocker, thicker dark swingarm, thicker spring, higher head tube, steeper down tube, silver cranks, purple
calipers, gold chain, bigger tyre knobs. The dual-crown bikes' bars rose 2.5 cm as a result. The Anvil's number
plate is off by default. Known differences from the photo: the head gusset is plainer, there are no rim graphics,
and it carries its own name. Design work stopped here on request.

### 23:54 Request: perfect the physics

Stress-tested with 90 trail runs and 120 runs of random key-mashing, up to 30 s each.

| | Before this step | After |
|---|---|---|
| Key-mashing crashes | 7 of 120 | 0 of 120 |
| Trail runs ending in a crash | 8 of 90 | 7 of 90 |
| Invalid physics values | 0 | 0 |

- **Landings:** the rider now spots the landing and matches the bike to the slope. Before, the bike followed the
  arc of the jump and could hit flat ground 30 degrees nose-down.
- **Absorbing:** legs reach for the ground before touchdown, and a hit counts as a crash only when suspension and
  legs cannot take it. All bikes ride out a 2 m drop to flat; the Anvil, Magpie and Drover take 2.5 m. All crash
  at 4 m.
- **Kicks from rocks:** the rider can stop unwanted pitch and yaw faster, which ended the hardtail's nose-overs.
- The first version of the landing change raised trail crashes to 10 of 90; the leg absorption brought it to 7.

Final numbers:

| Bike | Lean 30 degrees, hardpack | Stop from 47 km/h, 20% slope | Hop, 0.08 s dab | Hop, 0.3 s crouch |
|---|---|---|---|---|
| Anvil | 0.25 s | 18.1 m | 4 cm | 61 cm |
| Magpie | 0.23 s | 19.6 m | 8 cm | 68 cm |
| Drover | 0.23 s | 18.9 m | 10 cm | 72 cm |
| Sprig | 0.21 s | 20.0 m | 14 cm | 79 cm |
| Gatepost | 0.23 s | 18.3 m | 22 cm | 87 cm |

A crouch held past about half a second gives a lower hop (34-55 cm), because the suspension has settled.
82 tests pass and the production build succeeds.

### 00:28 (1 January 2027) Full recapture and test run

- 99 screenshots of the menus, controls, both trails, tricks, first person, crashes and the garage.
- 116 scripted checks pass in the real game, including all five bikes finishing both trails without a crash.
  The Anvil took 1:44.18 on Pinewood Flow and 2:04.33 on Black Ridge.
- Bunny hops confirmed in the game from Space, A and the right stick: 57-58 cm from a 0.3 s crouch. Resuming
  with Space or A no longer hops.
- The first pass had nine failed checks. All were mistakes in the capture scripts (wrong key for the page, no
  plate on the new Anvil, a jump taken too slowly, a key pressed before the first frame). Corrected and rerun.
- The images showed that brightening the garage had made its text hard to read. Darkened behind the panel and
  retook the garage shots.

### 10:48 Request: controller steering, handling, rider, trails, settings and controller-first UI

Asked: bars not turning on the stick; bike pivoting about the rider and pushing tyres out; sluggish steering;
inverted back end; full-sprint pedalling; rider sinking too far when pumping and legs looking long; denser
foliage; no bridge on the easier trail; a better Black Ridge; a red/blue flow trail; faster feel with wider
corners but the same drops; jumps in feet; settings for units and three kinds of help; button icons, grid
layout, better pad diagram, full-page pause, views on Y, one get-back-on button. Screenshots at the end.

- **Bars:** at speed the real bar angle is about 3 degrees. The drawn bars and hands now follow the stick.
- **Tyres:** lean torque rolled the bike about its centre of mass. It now pivots about the tyres, with a gentler
  lean controller. On turn-in at 7 m/s the rear wheel moved 38 cm outwards before and under 8 cm now, and a
  20 degree heading change takes 0.06 s instead of 0.37 s.
- **Speed:** more pedal power, less drag, closer and wider camera, more blur and wind.
- **Trails:** wider radii on both old trails (features unchanged), bridge removed from Pinewood, Bluebell Run
  added. Medal times retuned with the test rider.
- **Get back on** is B only. A no longer does it. Y changes view. D-pad up no longer does anything while riding.
- **Checks:** 98 tests pass and the build succeeds. Drove the built game in headless Chrome with a simulated
  Xbox pad and took screenshots; no console errors.
- **Fixed from the screenshots:** settings styling leaked onto the top tabs, the HUD showed through the pause
  screen, the speed blur was too strong, and the side view sat behind the course tape.

### 2027-01-01 Request: colour picking, jumps, steering, visuals, rebound, three trails

Asked: jump to the colour box after choosing a part and back afterwards; more accurate jump measurement; more
controllable steering; player and bikes overhauled to look almost real; no rebound after landing; trails at
green, blue, red, black diamond, double black diamond, plus a red jump line.

- **Painting:** A on a part focuses its current swatch; A on a swatch (or B) returns to the part.
- **Jumps:** were measured from 0.12 s after take-off, at the centre of mass. Now from the back wheel's last
  contact to its position at touchdown.
- **Steering:** side grip raised by 1.6, faster roll, larger drawn bar angle. Full braking gives up 40% of the
  turn; without that the bikes spun (up to 0.89 rad out of line).
- **Rebound:** after more than 0.3 s in the air, suspension and legs return slowly for 0.9 s. Applying it to every
  small hop made the hardtail nose over on Pinewood's steps.
- **Rider:** trunk, arms and legs are now continuous skins re-fitted each frame, replacing separate segments with
  ball joints. New hands, shoes, knee pads, fabric and skin surfaces.
- **Bikes:** rounder tyres and rims, sidewalls, spoke nipples, valve, rotor bolts, linked chain, rim and fork
  graphics, headset spacers, shifters, pivot bolts, surface grain.
- **Trails:** Meadow Mile (green), Foxglove Trail (blue), Skyline Jump Line. The first jump line crashed the test
  rider above 11 m/s; lips were lowered and landings lengthened, now clean at 9 to 14 m/s on all bikes.
- **Checks:** tests and build pass; screenshots from headless Chrome (software rendering).

### 2027-01-01 Request: rename to Mach Slapper

Asked: change the name all over the project to Mach Slapper (it was Fall Line, package `mtb-game`).

- **Name:** page title, loading screen, menu, README, this log's title, package name (`mach-slapper`), and the
  lettering on tyres, rims, fork and jersey. Fork lettering is smaller so the longer name fits.
- **Scripts:** the `?debug` handle is now `window.machSlapper`.
- **Saves:** storage keys now start with `machslapper.`. Old `fallline.` times, builds and settings are moved
  over on first load, with a test.
- **Checks:** 143 tests and the build pass on the rename alone, in a separate copy, because other physics edits
  were in progress in the working folder. Lettering widths measured in headless Chrome; the game itself was not
  opened to look at it.
- **Found:** on Windows, `npm test` fails to load any test when the shell's path starts with a lowercase `c:`.
  It did this before the rename too. Use `C:`.

### 2027-01-02 Request: finish the trail centre, whips, backwards riding, physics, crashes, replay

Asked: check the trail centre changes and finish them first; cancel multiplayer; ragdoll joints that bend
correctly and do not pass through the bike; more realistic whips, past 80 degrees into 180s and 360s; backwards
riding with inverted, difficult steering; going over the bars on steep ground; lean with the left stick; a damage
report; a replay mode.

- **Found in the merged trail centre work:** `npm run build` failed; nothing in the game or UI used the centre; the
  jump line crossed over itself near the bottom; trails crossing each other met at different heights.
- **Trail centre:** now on the menu, built on first use. One blended terrain, trail arches, free riding, truck
  uplift. The centre's jump line ends two jumps sooner; crossings are graded level.
- **Multiplayer:** `peerjs` removed and the menu text changed. There was no multiplayer code.
- **Physics:** longer rearward weight shift; steep ground with weight forward removes the anti-endo help;
  whip, spin and backwards riding; landing more than 60 degrees out of line crashes.
- **Ragdoll:** knee, elbow, hip, shoulder and neck limits; collision with the wheels and frame.
- **Checks:** build and tests pass, with new tests in `tests/moves.test.ts` and `tests/centre.test.ts`.
  Headless Chrome screenshots of the centre, crash report, replay, a jump and the truck.
- **Failed on the way:** having the test rider lean back on steeps caused new falls, so it was left as it was.
  Hidden pits in the clearings (no ground mesh) were found in screenshots and fixed.

### 2027-01-02 Request: centre redesign, canyon trails, bigger jumps, flips

Asked: no berms on the uplift and make it tarmac; bigger jumps everywhere and more upward airtime on the jump line;
no crossing at the trail centre and a better design; steering less on/off; better trail menu; Old Nick too uphill;
three double/triple black canyon trails; smaller signs; backflips and frontflips; proper checkpoints; better
foliage; keep the truck there all the time.

- **Centre:** each trail has its own lane and only heads downhill (Old Nick climbed 19 m before). Timed runs with
  four checkpoints, hubs at both clearings, birches and wildflowers, tarmac road, roadside boards, parked truck.
- **Jumps:** tables and gaps 1.35x, drops 1.25x; jump line lips 13 degrees steeper, on a steeper hill.
- **Canyon:** Red Mesa, Widowmaker, Vulture's Drop.
- **Handling:** stick response curve, slower keyboard ramp, gentler hands in the sim. Landings take more before a
  crash (13 to 23.5 body weights, from 10.5 to 19.5) so the bigger jumps can be ridden.
- **Checks:** tests and build pass; headless screenshots of menu, hubs, road, checkpoint and canyon. One jump-reading
  test now allows a steeper flight (ratio 0.65, was 0.8).
- **Not checked:** how the steering, flips and airtime feel with a controller. Medal times for the new and enlarged
  trails are estimates from the test rider.
