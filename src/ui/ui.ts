import type { Input } from '../input/input';
import type { LevelDef } from '../world/levels';

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

function formatDelta(d: number): string {
  return `${d <= 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;
}

export interface LevelRecord {
  best: number;
  splits: number[];
}

export function loadRecord(id: string): LevelRecord | null {
  try {
    const raw = localStorage.getItem(`fallline.record.${id}`);
    if (!raw) return null;
    const r = JSON.parse(raw) as LevelRecord;
    return typeof r.best === 'number' && Array.isArray(r.splits) ? r : null;
  } catch {
    return null;
  }
}

export function saveRecord(id: string, r: LevelRecord): void {
  try {
    localStorage.setItem(`fallline.record.${id}`, JSON.stringify(r));
  } catch {
    // Storage may be unavailable (private mode); records just won't persist.
  }
}

export function medalFor(level: LevelDef, time: number): 'gold' | 'silver' | 'bronze' | null {
  if (time <= level.medals[0]) return 'gold';
  if (time <= level.medals[1]) return 'silver';
  if (time <= level.medals[2]) return 'bronze';
  return null;
}

export interface FinishData {
  level: LevelDef;
  time: number;
  previousBest: number | null;
  crashes: number;
  topSpeed: number;
  splits: number[];
  bestSplits: number[];
  hasNext: boolean;
}

type Screen = 'loading' | 'menu' | 'pause' | 'finish' | 'none';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = className;
  e.textContent = text;
  return e;
}

export class Ui {
  private screen: Screen = 'loading';
  private focus = 0;
  private toastTimer = 0;
  private device = '';
  private trailButtons: HTMLButtonElement[] = [];
  private bestCells: HTMLElement[] = [];
  private dom = {
    loading: $('loading'),
    menu: $('menu'),
    hud: $('hud'),
    pause: $('pause'),
    finish: $('finish'),
    countdown: $('countdown'),
    time: $('hud-time'),
    split: $('hud-split'),
    best: $('hud-best'),
    speed: $('hud-speed'),
    toast: $('hud-toast'),
    desc: $('level-desc'),
  };

  onLevelFocus: (index: number) => void = () => undefined;
  onLevelStart: (index: number) => void = () => undefined;
  onAction: (act: 'resume' | 'restart' | 'menu' | 'next') => void = () => undefined;
  onNavigate: () => void = () => undefined;

  constructor(private levels: LevelDef[]) {
    for (const host of [this.dom.pause, this.dom.finish]) {
      host.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
        b.addEventListener('click', () => this.onAction(b.dataset.act as 'resume'));
        b.addEventListener('mouseenter', () => this.focusButton(this.buttons().indexOf(b)));
      });
    }
    this.setDevice('keyboard');
  }

  /** Fill in the trail list (lengths come from the built tracks). */
  buildMenu(info: { length: number; drop: number }[]): void {
    const host = $('levels');
    host.innerHTML = '';
    this.bestCells = [];
    this.trailButtons = this.levels.map((lv, i) => {
      const b = el('button', 'trail');
      const best = el('span', 'best');
      b.append(
        el('span', `grade ${lv.grade}`),
        el('span', 'name', lv.name),
        best,
        el('span', 'meta', `${lv.difficulty} · ${Math.round(info[i].length)} m · drops ${Math.round(info[i].drop)} m`),
      );
      b.addEventListener('click', () => this.onLevelStart(i));
      b.addEventListener('mouseenter', () => this.setLevelFocus(i));
      host.append(b);
      this.bestCells.push(best);
      return b;
    });
    this.refreshRecords();
  }

  private refreshRecords(): void {
    this.bestCells.forEach((cell, i) => {
      const lv = this.levels[i];
      const rec = loadRecord(lv.id);
      cell.textContent = rec ? formatTime(rec.best) : '';
      const medal = rec ? medalFor(lv, rec.best) : null;
      cell.append(el('small', '', rec ? (medal ?? 'no medal') : `gold ${formatTime(lv.medals[0])}`));
    });
  }

  private setLevelFocus(i: number): void {
    if (this.focus === i && this.trailButtons[i]?.classList.contains('focus')) return;
    this.focus = i;
    this.trailButtons.forEach((b, k) => b.classList.toggle('focus', k === i));
    this.dom.desc.textContent = this.levels[i].description;
    this.onLevelFocus(i);
  }

  /** Show the control list for whichever device was used last. */
  setDevice(device: 'keyboard' | 'gamepad'): void {
    if (device === this.device) return;
    this.device = device;
    const pad = device === 'gamepad';
    $('controls-pad').classList.toggle('hidden', !pad);
    $('controls-keys').classList.toggle('hidden', pad);
    $('controls-device').textContent = pad ? 'Gamepad' : 'Keyboard';
    $('menu-hint').textContent = pad ? 'A to ride' : 'Enter to ride';
  }

  private show(screen: Screen): void {
    this.screen = screen;
    this.dom.loading.classList.toggle('hidden', screen !== 'loading');
    this.dom.menu.classList.toggle('hidden', screen !== 'menu');
    this.dom.pause.classList.toggle('hidden', screen !== 'pause');
    this.dom.finish.classList.toggle('hidden', screen !== 'finish');
  }

  setLoadingText(t: string): void {
    $('loading-text').textContent = t;
  }

  showMenu(focus: number): void {
    this.show('menu');
    this.dom.hud.classList.add('hidden');
    this.countdown(null);
    this.refreshRecords();
    this.focus = -1;
    this.setLevelFocus(focus);
  }

  showRide(level: LevelDef): void {
    this.show('none');
    this.dom.hud.classList.remove('hidden');
    const rec = loadRecord(level.id);
    this.dom.best.textContent = rec ? formatTime(rec.best) : formatTime(level.medals[0]);
    this.dom.best.previousElementSibling!.textContent = rec ? 'Best' : 'Gold';
    this.dom.split.textContent = '';
    this.dom.toast.classList.remove('show');
  }

  private buttons(): HTMLButtonElement[] {
    const host = this.screen === 'pause' ? this.dom.pause : this.dom.finish;
    return [...host.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.classList.contains('hidden'));
  }

  private focusButton(i: number): void {
    const list = this.buttons();
    if (!list.length) return;
    this.focus = (i + list.length) % list.length;
    list.forEach((b, k) => b.classList.toggle('focus', k === this.focus));
  }

  showPause(): void {
    this.show('pause');
    this.focusButton(0);
  }

  hideOverlays(): void {
    this.show('none');
  }

  showFinish(d: FinishData): void {
    this.show('finish');
    const medal = medalFor(d.level, d.time);
    const isBest = d.previousBest === null || d.time < d.previousBest;
    $('fin-title').textContent = d.level.name;
    $('fin-time').textContent = formatTime(d.time);
    const vsBest = d.previousBest === null ? 'First time down' : isBest ? `Personal best, by ${(d.previousBest - d.time).toFixed(2)} s` : `${(d.time - d.previousBest).toFixed(2)} s off your best`;
    const next = medal === 'gold' ? '' : `. ${medal === 'silver' ? 'Gold' : medal === 'bronze' ? 'Silver' : 'Bronze'} is ${formatTime(d.level.medals[medal === 'silver' ? 0 : medal === 'bronze' ? 1 : 2])}`;
    $('fin-medal').textContent = `${medal ? `${medal[0].toUpperCase()}${medal.slice(1)} medal` : 'No medal'}${next}`;
    $('fin-detail').textContent = `${vsBest}. Top speed ${Math.round(d.topSpeed * 3.6)} km/h, ${d.crashes === 0 ? 'no crashes' : d.crashes === 1 ? '1 crash' : `${d.crashes} crashes`}`;
    const table = $('fin-splits');
    table.innerHTML = '';
    d.splits.forEach((t, i) => {
      const tr = document.createElement('tr');
      const ref = d.bestSplits[i];
      const delta = el('td', ref === undefined ? '' : t - ref <= 0 ? 'ahead' : 'behind', ref === undefined ? '' : formatDelta(t - ref));
      tr.append(el('td', '', i === d.splits.length - 1 ? 'Finish' : `Split ${i + 1}`), el('td', '', formatTime(t)), delta);
      table.append(tr);
    });
    this.dom.finish.querySelector<HTMLButtonElement>('[data-act="next"]')!.classList.toggle('hidden', !d.hasNext);
    this.focusButton(0);
  }

  /** Drive menus from keyboard / gamepad. */
  navigate(input: Input): void {
    this.setDevice(input.device);
    const prev = input.take('up') || input.take('left');
    const next = input.take('down') || input.take('right');
    if (this.screen === 'menu') {
      const n = this.trailButtons.length;
      if (prev) this.setLevelFocus((this.focus + n - 1) % n);
      if (next) this.setLevelFocus((this.focus + 1) % n);
      if (prev || next) this.onNavigate();
      if (input.take('confirm')) this.onLevelStart(this.focus);
    } else if (this.screen === 'pause' || this.screen === 'finish') {
      if (prev) this.focusButton(this.focus - 1);
      if (next) this.focusButton(this.focus + 1);
      if (prev || next) this.onNavigate();
      if (input.take('confirm')) this.buttons()[this.focus]?.click();
    }
  }

  countdown(text: string | null): void {
    this.dom.countdown.classList.toggle('hidden', text === null);
    if (text !== null) this.dom.countdown.textContent = text;
  }

  toast(text: string, sub = '', seconds = 1.6): void {
    const t = this.dom.toast;
    t.textContent = text;
    if (sub) t.append(el('small', '', sub));
    t.classList.add('show');
    this.toastTimer = seconds;
  }

  split(time: number, reference: number | undefined): void {
    const s = this.dom.split;
    if (reference === undefined) {
      s.textContent = formatTime(time);
      s.className = '';
    } else {
      s.textContent = formatDelta(time - reference);
      s.className = time - reference <= 0 ? 'ahead' : 'behind';
    }
  }

  hud(dt: number, time: number, speed: number): void {
    this.dom.time.textContent = formatTime(time);
    this.dom.speed.textContent = String(Math.round(speed * 3.6));
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.dom.toast.classList.remove('show');
    }
  }
}
