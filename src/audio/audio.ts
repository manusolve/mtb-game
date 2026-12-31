import type { BikeSim } from '../physics/bike';

/** All sound is synthesised with WebAudio: wind, tyre roar, skids, freehub, impacts and UI beeps. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private wind!: GainNode;
  private tyre!: GainNode;
  private tyreFilter!: BiquadFilterNode;
  private skid!: GainNode;
  private hub!: GainNode;
  private hubSrc!: AudioBufferSourceNode;
  private noise!: AudioBuffer;
  muted = false;

  /** Must be called from a user gesture. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    const loop = (filterType: BiquadFilterType, freq: number, q: number): [GainNode, BiquadFilterNode] => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      src.playbackRate.value = 0.8 + Math.random() * 0.4;
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      return [g, f];
    };
    [this.wind] = loop('bandpass', 520, 0.4);
    [this.tyre, this.tyreFilter] = loop('lowpass', 300, 0.7);
    [this.skid] = loop('bandpass', 1500, 1.6);

    // Freehub: one second of evenly spaced clicks, played faster as the wheel spins faster.
    const clicks = 24;
    const hubBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const h = hubBuf.getChannelData(0);
    for (let c = 0; c < clicks; c++) {
      const start = Math.floor((c / clicks) * ctx.sampleRate);
      for (let i = 0; i < 90; i++) h[start + i] = (Math.random() * 2 - 1) * Math.exp(-i / 14);
    }
    this.hubSrc = ctx.createBufferSource();
    this.hubSrc.buffer = hubBuf;
    this.hubSrc.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2500;
    this.hub = ctx.createGain();
    this.hub.gain.value = 0;
    this.hubSrc.connect(hp).connect(this.hub).connect(this.master);
    this.hubSrc.start();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.03);
    return this.muted;
  }

  /** Continuous sounds follow the simulation; pass `active = false` to fade them out. */
  update(sim: BikeSim, active: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const v = active ? sim.speed : 0;
    const grounded = active && !sim.crashed ? Math.min(1, sim.loadFactor) : 0;
    const set = (p: AudioParam, value: number): void => {
      p.setTargetAtTime(value, t, 0.05);
    };
    set(this.wind.gain, Math.min(0.5, v * v * 0.0011));
    const rough = sim.rear.surface?.kind === 'rock' || sim.rear.surface?.kind === 'loose' ? 1.5 : 1;
    set(this.tyre.gain, Math.min(0.55, v * 0.022 * rough) * grounded);
    set(this.tyreFilter.frequency, 180 + v * 55 * rough);
    const slide = Math.max(sim.rear.slide, sim.front.slide);
    set(this.skid.gain, active && !sim.crashed ? Math.min(0.5, slide * 0.07) : 0);
    const coasting = active && !sim.crashed && !sim.pedalling && Math.abs(sim.rear.spin) > 3;
    set(this.hub.gain, coasting ? 0.07 : 0);
    set(this.hubSrc.playbackRate, Math.max(0.2, Math.abs(sim.rear.spin) / 14));
  }

  private burst(dur: number, gain: number, freq: number, type: BiquadFilterType = 'lowpass'): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + dur);
  }

  private tone(freq: number, endFreq: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /** Tyres and suspension taking a hit; `impact` is the landing speed into the ground (m/s). */
  land(impact: number): void {
    if (!this.ctx) return;
    const k = Math.min(1, impact / 7);
    this.tone(95, 38, 0.2, 0.25 + 0.5 * k);
    this.burst(0.16, 0.12 + 0.4 * k, 700);
  }

  crash(): void {
    if (!this.ctx) return;
    this.tone(120, 30, 0.35, 0.8);
    this.burst(0.5, 0.7, 1200);
    this.burst(0.25, 0.4, 3500, 'bandpass');
  }

  beep(high = false): void {
    if (!this.ctx) return;
    this.tone(high ? 1320 : 660, high ? 1320 : 660, high ? 0.5 : 0.16, 0.22, 'square');
  }

  chime(good: boolean): void {
    if (!this.ctx) return;
    const notes = good ? [784, 988, 1319] : [659, 587];
    notes.forEach((f, i) => this.tone(f, f, 0.22, 0.16, 'triangle', i * 0.09));
  }

  click(): void {
    if (!this.ctx) return;
    this.tone(880, 880, 0.05, 0.08, 'triangle');
  }
}
