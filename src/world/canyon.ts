/**
 * Desert canyon trails, in the manner of a freeride contest: a spine of red rock with cliffs either
 * side, big drops, steep rolls and gaps over nothing. The trail jogs only a little, to stay on the spine.
 */
import { type Feature, type Track, TrackBuilder, dip, drop, gap, roll, rollers, steps, table } from './track';

const CHASM = 16;

function spine(seed: number, slope: number, halfWidth: number): TrackBuilder {
  const b = new TrackBuilder({
    terrain: { seed, slope, bigAmp: 0.9, bigLen: 150, detailAmp: 0.3, valley: 0, canyon: 30 },
    halfWidth,
    blendWidth: 5.5,
    chatter: 0.014,
  });
  return b.forest(0).surface('hardpack');
}

/** A kink and straight again, always back towards the middle of the spine. */
function jog(b: TrackBuilder, angle = 24, len = 12): TrackBuilder {
  const side = b.pose().x > 0 ? -1 : 1;
  return b.turn(side * angle, 20, 0.6).straight(len).turn(-side * angle, 20, 0.6);
}

/** Features in a row with room between to gather it up again. */
function line(b: TrackBuilder, ...feats: Feature[]): TrackBuilder {
  let at = 10;
  const placed = feats.map((f): [number, Feature] => {
    const here: [number, Feature] = [at, f];
    at += f.len + 20;
    return here;
  });
  return b.straight(at - 6, placed);
}

/** Double black: the introduction. Real drops and one honest canyon gap, with room to think. */
export function redMesa(): Track {
  const b = spine(211, 0.25, 1.4);
  b.straight(50);
  line(b, drop(1.1, 11, true), table(1.1, 22, 4, 24));
  jog(b).checkpoint();
  line(b, roll(1.6, 14, 38));
  jog(b, 30, 16);
  line(b, drop(1.4, 12, true), drop(1.6, 13, true));
  jog(b).checkpoint();
  b.chasm(14, gap(0.9, 22, 2.8, 0.7, 27), CHASM);
  jog(b);
  line(b, rollers(3, 11, 0.5), table(1.3, 24, 5, 26));
  jog(b, 30, 14).checkpoint();
  b.surface('loose');
  line(b, steps(4, 0.34, 4.5), drop(1.5, 13, true));
  jog(b);
  b.surface('hardpack');
  line(b, dip(0.6, 14), table(1.5, 25, 5, 27));
  jog(b).checkpoint();
  line(b, drop(1.8, 14, true));
  b.width(2).straight(70);
  return b.build();
}

/** Triple black: a knife ridge. Two gaps, and drops that keep growing. */
export function widowmaker(): Track {
  const b = spine(227, 0.29, 1.05);
  b.straight(44);
  line(b, drop(1.6, 12, true));
  b.surface('rock').rough(0.06).straight(30).rough(0).surface('hardpack');
  jog(b, 30).checkpoint();
  b.width(1.3).chasm(16, gap(1, 23, 3.4, 0.8, 28), CHASM);
  b.width(1.05);
  jog(b);
  line(b, roll(2.4, 16, 43), steps(4, 0.4, 4.5));
  jog(b).checkpoint();
  line(b, drop(1.9, 14, true), drop(2.2, 15, true));
  jog(b, 30, 16);
  b.surface('loose');
  line(b, table(1.6, 26, 5, 28));
  b.surface('hardpack');
  jog(b).checkpoint();
  b.width(1.3).chasm(16, gap(1.2, 24, 4, 1, 29), CHASM);
  b.width(1);
  jog(b);
  line(b, drop(2.4, 16, true), roll(2, 14, 42));
  jog(b).checkpoint();
  line(b, table(1.9, 27, 6, 29));
  b.width(2).straight(70);
  return b.build();
}

/** Triple black: the big one. */
export function vulture(): Track {
  const b = spine(241, 0.31, 1.15);
  b.straight(40);
  line(b, roll(2.6, 17, 45));
  jog(b, 30);
  line(b, drop(2.4, 16, true));
  jog(b).checkpoint();
  b.width(1.5).chasm(18, gap(1.2, 25, 4, 1, 26), CHASM);
  b.straight(24);
  line(b, table(1.8, 27, 6, 29));
  jog(b).checkpoint();
  b.width(0.85).surface('rock').rough(0.08).straight(36).rough(0).surface('hardpack');
  b.width(1.15);
  line(b, drop(1.8, 14, true), drop(2.2, 15, true), drop(2.6, 17, true));
  jog(b, 30, 16).checkpoint();
  b.width(1.5).chasm(18, gap(1.2, 25, 4, 1, 27), CHASM);
  b.width(1.15);
  jog(b);
  line(b, steps(5, 0.42, 4.5), roll(2.4, 16, 44));
  jog(b).checkpoint();
  line(b, drop(2.4, 18, true), table(2, 28, 6, 30));
  b.width(2).straight(70);
  return b.build();
}
