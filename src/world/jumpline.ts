import { type Feature, type TrackBuilder, gap, rollers, table } from './track';

/** A big, mellow tabletop: long-radius lip, wide knuckle and a landing that catches anything from a trundle to flat out. */
export const booter = (H: number, deck: number, lip: number): Feature => table(H, lip, deck, 13, 12, 30);
const booterGap = (H: number, open: number, lip: number): Feature => gap(H, lip, open, H, 12, 12, 30);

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
  run(b, 11, booter(1.8, 5.5, 18.5), booter(2.1, 6.5, 20));
  b.turn(65, R, 1);
  run(b, 12, booter(2.3, 7, 22), booter(2.5, 7.5, 22));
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
