/** Timing a run down a trail centre trail: checkpoints in order, then the foot of the trail. */
export interface RunEvent {
  type: 'start' | 'checkpoint' | 'finish';
  trail: number;
  /** 1-based checkpoint just passed. */
  index: number;
  time: number;
}

/** How far down a trail you can join it and still be timed (m). */
const START = 60;
/** The run ends this far short of the trail's end, before it opens into the clearing (m). */
const FINISH = 20;

export class TrailRun {
  /** Trail being ridden, -1 for none yet. */
  trail = -1;
  progress = 0;
  /** Checkpoints passed, or behind the rider when they joined part way down. */
  next = 0;
  timed = false;
  time = 0;
  splits: number[] = [];

  clear(): void {
    this.trail = -1;
    this.progress = this.next = this.time = 0;
    this.timed = false;
    this.splits = [];
  }

  /** The rider is on `trail`, `s` metres down it. */
  move(trail: number, s: number, length: number, checkpoints: number[]): RunEvent | null {
    const joined = trail !== this.trail;
    // Back at the head of the trail already on is another go.
    const again = !joined && s < START && this.progress > s + 40;
    if (joined || again) {
      this.trail = trail;
      this.progress = s;
      this.time = 0;
      this.splits = [];
      this.next = checkpoints.filter((c) => c <= s).length;
      this.timed = s < START;
      return { type: 'start', trail, index: 0, time: 0 };
    }
    // A cut across country that skips ground does not count.
    if (s - this.progress > 40) this.timed = false;
    this.progress = s;
    if (this.next < checkpoints.length && s >= checkpoints[this.next]) {
      this.next++;
      if (this.timed) this.splits.push(this.time);
      return { type: 'checkpoint', trail, index: this.next, time: this.time };
    }
    if (this.timed && s >= length - FINISH) {
      this.timed = false;
      this.splits.push(this.time);
      return { type: 'finish', trail, index: checkpoints.length, time: this.time };
    }
    return null;
  }

  /** Where getting back on puts the rider. */
  respawnAt(checkpoints: number[]): number {
    const cp = this.next > 0 ? checkpoints[this.next - 1] + 2 : 0;
    return Math.max(cp, this.progress - 60, 0);
  }
}
