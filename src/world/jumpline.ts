import { type Feature, type TrackBuilder, gap, rollers, table } from './track';

/** Extra steepness on the lips, which is what sends the rider up rather than along, and landings to match (degrees). */
const KICK = 13;
const LANDING = 21;
/** The jump line is built taller than the rest. Much taller and the climb up the face eats the speed that makes the air. */
const BIG = 1.1;
/** Long enough decks that arriving fast still finds the landing rather than the flat beyond it. */
const LONG = 1.5;

/** A big tabletop: steep curved lip, wide knuckle and a long landing that forgives a trundle or flat out. */
export const booter = (H: number, deck: number, lip: number): Feature => table(H * BIG, lip + KICK, deck * LONG, LANDING, 12, 30);
const booterGap = (H: number, open: number, lip: number): Feature => gap(H * BIG, lip + KICK - 5, open, H * BIG, LANDING, 12, 30);

/** A straight just long enough for its features, `space` apart: about a second's roll from landing to lip. */
export function run(b: TrackBuilder, space: number, ...feats: Feature[]): void {
  let at = space / 2;
  const placed = feats.map((f): [number, Feature] => {
    const here: [number, Feature] = [at, f];
    at += f.len + space;
    return here;
  });
  b.straight(at, placed);
}

/** The jumps themselves, shared with the trail centre, which has its own way to end them. Corners are wide enough to hold jump speed. */
export function layJumpLine(b: TrackBuilder, finale = true): void {
  const R = 27;
  // Warm up: two friendly ones to find the speed.
  run(b, 17, booter(1.8, 5.5, 18.5), booter(2.0, 8.5, 19));
  b.turn(65, R, 1);
  run(b, 16, booter(2.3, 7, 22), booter(2.5, 7.5, 22));
  b.checkpoint();
  b.turn(-115, R, 1);
  run(b, 12, booterGap(2, 2.6, 20), booter(2.6, 8, 22.5));
  b.turn(105, R, 1);
  b.checkpoint();
  // Rhythm section: double up or pump it.
  b.forest(0.8);
  run(b, 10, rollers(5, 12, 0.6));
  b.turn(-100, R, 1);
  run(b, 12, booter(2.7, 8.5, 23), booter(2.8, 8.5, 23));
  // The trail centre's hill runs out here: any more and the line has to loop back over itself.
  if (!finale) return;
  b.turn(90, R, 1);
  b.checkpoint();
  b.forest(0.35);
  run(b, 12, booterGap(2.1, 2.9, 20), booter(2.8, 9, 23));
  b.turn(-45, 30, 1);
  b.checkpoint();
  // The big one, then a last lap of honour.
  b.width(2.4);
  run(b, 14, booter(3.3, 10, 24), booter(2.5, 7.5, 21));
}
