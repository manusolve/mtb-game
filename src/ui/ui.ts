import { bikeById } from '../bike/catalog';
import type { Action, Input } from '../input/input';
import type { LevelDef } from '../world/levels';
import { $, el } from './dom';
import type { GaragePanel } from './garagePanel';
import { formatDelta, formatTime, loadRecord, medalFor } from './records';

export interface FinishData {
  level: LevelDef;
  time: number;
  previousBest: number | null;
  crashes: number;
  topSpeed: number;
  splits: number[];
  bestSplits: number[];
}

type Screen = 'loading' | 'menu' | 'pause' | 'finish' | 'none';
export type Page = 'ride' | 'garage' | 'controls';
const PAGES: Page[] = ['ride', 'garage', 'controls'];

export class Ui {
  private screen: Screen = 'loading';
  page: Page = 'ride';
  private level = 0;
  private toastTimer = 0;
  private device = '';
  private focused: HTMLElement | null = null;
  private trails: { button: HTMLButtonElement; meta: HTMLElement; info: string }[] = [];
  private time = $('hud-time');
  private speed = $('hud-speed');
  private toastEl = $('hud-toast');

  onLevelFocus: (index: number) => void = () => undefined;
  onLevelStart: (index: number) => void = () => undefined;
  onPage: (p: Page) => void = () => undefined;
  onAction: (act: 'resume' | 'restart' | 'menu' | 'next') => void = () => undefined;
  onNavigate: () => void = () => undefined;

  constructor(
    private levels: LevelDef[],
    private garage: GaragePanel,
  ) {
    document.querySelectorAll<HTMLButtonElement>('.card button').forEach((b) => b.addEventListener('click', () => this.onAction(b.dataset.act as 'resume')));
    document.querySelectorAll<HTMLButtonElement>('#top nav button').forEach((b) => b.addEventListener('click', () => this.openPage(b.dataset.page as Page)));
    $('go').addEventListener('click', () => this.onLevelStart(this.level));
    $('to-garage').addEventListener('click', () => this.openPage('garage'));
    // The mouse takes over from the keyboard focus ring.
    document.addEventListener('pointermove', (e) => {
      if (e.movementX || e.movementY) this.setFocus(this.screen === 'pause' || this.screen === 'finish' ? ((e.target as HTMLElement).closest?.('.card button') as HTMLElement | null) : null);
    });
    this.setDevice('keyboard');
  }

  buildMenu(info: { length: number; drop: number }[]): void {
    const host = $('levels');
    host.innerHTML = '';
    this.trails = this.levels.map((lv, i) => {
      const button = el('button', 'trail');
      const name = el('span', 'name');
      name.append(el('span', `grade${lv.grade === 'double' ? ' double' : ''}`), lv.name);
      const meta = el('div', 'meta');
      button.append(name, meta);
      button.addEventListener('click', () => this.setLevel(i));
      button.addEventListener('dblclick', () => this.onLevelStart(i));
      host.append(button);
      return { button, meta, info: `${Math.round(info[i].length)} m long, ${Math.round(info[i].drop)} m down` };
    });
  }

  private setLevel(i: number): void {
    this.level = i;
    this.trails.forEach((t, k) => t.button.classList.toggle('focus', k === i));
    $('level-desc').textContent = this.levels[i].description;
    this.onLevelFocus(i);
  }

  openPage(p: Page): void {
    this.page = p;
    for (const x of PAGES) $(`page-${x}`).classList.toggle('hidden', x !== p);
    document.querySelectorAll<HTMLButtonElement>('#top nav button').forEach((b) => b.classList.toggle('on', b.dataset.page === p));
    $('menu').classList.toggle('garage', p === 'garage');
    $('menu').classList.toggle('controls', p === 'controls');
    $('spec').classList.toggle('hidden', p !== 'garage');
    this.setFocus(null);
    if (p === 'garage') this.garage.open(this.garage.tab);
    if (p === 'ride') $('to-garage').textContent = `On the ${bikeById(this.garage.build.bike).name}. Change bike`;
    this.onPage(p);
  }

  setDevice(device: 'keyboard' | 'gamepad'): void {
    if (device === this.device) return;
    this.device = device;
    const pad = device === 'gamepad';
    // Both are always shown; the one in use is marked.
    $('controls-pad').classList.toggle('on', pad);
    $('controls-keys').classList.toggle('on', !pad);
  }

  private show(screen: Screen): void {
    this.screen = screen;
    for (const s of ['loading', 'menu', 'pause', 'finish']) $(s).classList.toggle('hidden', s !== screen);
  }

  setLoadingText(t: string): void {
    $('loading-text').textContent = t;
  }

  showMenu(level: number): void {
    this.show('menu');
    $('hud').classList.add('hidden');
    this.countdown(null);
    this.trails.forEach((t, i) => {
      const rec = loadRecord(this.levels[i].id);
      const medal = rec ? medalFor(this.levels[i], rec.best) : null;
      t.meta.textContent = `${t.info}. ${rec ? `Your best ${formatTime(rec.best)}${medal ? `, ${medal}` : ''}` : `Gold is ${formatTime(this.levels[i].medals[0])}`}`;
    });
    this.setLevel(level);
    this.openPage('ride');
  }

  showRide(level: LevelDef): void {
    this.show('none');
    $('hud').classList.remove('hidden', 'crashed');
    $('hud-crash').classList.add('hidden');
    const rec = loadRecord(level.id);
    const best = $('hud-best');
    best.textContent = formatTime(rec ? rec.best : level.medals[0]);
    best.previousElementSibling!.textContent = rec ? 'Best' : 'Gold';
    $('hud-split').textContent = '';
    this.toastEl.classList.remove('show');
  }

  /** Riding readouts give way to one line of help while the crash plays out. */
  crash(on: boolean): void {
    $('hud').classList.toggle('crashed', on);
    const c = $('hud-crash');
    c.classList.toggle('hidden', !on);
    c.textContent = this.device === 'gamepad' ? 'Y to get back on' : 'R to get back on';
  }

  showPause(): void {
    this.show('pause');
    this.setFocus(this.reachable()[0] ?? null);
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
    const nextIdx: 0 | 1 | 2 = medal === 'silver' ? 0 : medal === 'bronze' ? 1 : 2;
    const next = medal === 'gold' ? '' : ` ${['Gold', 'Silver', 'Bronze'][nextIdx]} is ${formatTime(d.level.medals[nextIdx])}.`;
    $('fin-medal').textContent = `${medal ? `${medal[0].toUpperCase()}${medal.slice(1)} medal.` : 'No medal this time.'}${next}`;
    const vs = d.previousBest === null ? 'First time down.' : isBest ? `Your best by ${(d.previousBest - d.time).toFixed(2)} s.` : `${(d.time - d.previousBest).toFixed(2)} s off your best.`;
    $('fin-detail').textContent = `${vs} Top speed ${Math.round(d.topSpeed * 3.6)} km/h, ${d.crashes === 0 ? 'no crashes' : d.crashes === 1 ? 'one crash' : `${d.crashes} crashes`}.`;
    const table = $('fin-splits');
    table.innerHTML = '';
    d.splits.forEach((t, i) => {
      const tr = document.createElement('tr');
      const ref = d.bestSplits[i];
      tr.append(
        el('td', '', i === d.splits.length - 1 ? 'Finish' : `Split ${i + 1}`),
        el('td', '', formatTime(t)),
        el('td', ref === undefined ? '' : t <= ref ? 'ahead' : 'behind', ref === undefined ? '' : formatDelta(t - ref)),
      );
      table.append(tr);
    });
    this.setFocus(this.reachable()[0] ?? null);
  }

  // --- Keyboard and gamepad navigation ------------------------------------------------------

  private setFocus(e: HTMLElement | null): void {
    if (this.focused === e) return;
    this.focused?.classList.remove('focus');
    this.focused = e;
    // Trails use the same class to show which one is chosen.
    if (e && !e.classList.contains('trail')) e.classList.add('focus');
    e?.scrollIntoView({ block: 'nearest' });
    if (this.screen === 'menu' && this.page === 'ride') this.trails.forEach((t, k) => t.button.classList.toggle('focus', k === this.level));
  }

  private reachable(): HTMLElement[] {
    const root = $(this.screen === 'none' ? 'menu' : this.screen);
    return [...root.querySelectorAll<HTMLElement>('button')].filter((b) => b.offsetParent !== null);
  }

  /** Move to the nearest button in a direction. */
  private move(dir: Action): void {
    const list = this.reachable();
    const from = this.focused && list.includes(this.focused) ? this.focused : null;
    if (!from) {
      const first = this.page === 'ride' && this.screen === 'menu' ? this.trails[this.level].button : (list.find((b) => b.closest('#garage-body')) ?? list[0]);
      this.setFocus(first);
      if (!(this.page === 'ride' && this.screen === 'menu')) return;
    }
    const a = this.focused!.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best: HTMLElement | null = null;
    let score = Infinity;
    for (const b of list) {
      if (b === this.focused) continue;
      const r = b.getBoundingClientRect();
      // Compare edges, so wide rows and small swatches mix sensibly.
      const dx = dir === 'left' ? a.left - r.right : dir === 'right' ? r.left - a.right : 0;
      const dy = dir === 'up' ? a.top - r.bottom : dir === 'down' ? r.top - a.bottom : 0;
      const along = dir === 'left' || dir === 'right' ? dx : dy;
      if (along < -4) continue;
      const off = dir === 'left' || dir === 'right' ? Math.max(0, r.top - ay, ay - r.bottom) : Math.max(0, r.left - ax, ax - r.right);
      const s = along + off * 3;
      if (s < score) {
        score = s;
        best = b;
      }
    }
    if (best) {
      const i = this.trails.findIndex((t) => t.button === best);
      if (i >= 0) this.setLevel(i);
      this.setFocus(best);
    }
  }

  navigate(input: Input): void {
    this.setDevice(input.device);
    const typing = document.activeElement instanceof HTMLInputElement && document.activeElement.type !== 'color';
    for (const d of ['up', 'down', 'left', 'right'] as const) {
      if (input.take(d) && !typing) {
        this.move(d);
        this.onNavigate();
      }
    }
    const confirm = input.take('confirm');
    if (this.screen === 'menu') {
      const turn = (input.take('tabNext') ? 1 : 0) - (input.take('tabPrev') ? 1 : 0);
      if (turn && !typing) {
        if (this.page === 'garage') this.garage.cycle(turn);
        else this.openPage(PAGES[(PAGES.indexOf(this.page) + turn + PAGES.length) % PAGES.length]);
        this.setFocus(null);
        this.onNavigate();
      }
      if ((input.take('back') || input.take('pause')) && this.page !== 'ride') this.openPage('ride');
      if (confirm && typing) (document.activeElement as HTMLElement).blur();
      else if (confirm) {
        if (this.page === 'ride' && (!this.focused || this.focused.classList.contains('trail'))) this.onLevelStart(this.level);
        else this.press();
      }
    } else if (confirm) this.press();
  }

  /** Activate the focused button; panels redraw on change, so find its replacement afterwards. */
  private press(): void {
    const f = this.focused;
    if (!f) return;
    const at = this.reachable().indexOf(f);
    f.click();
    if (!f.isConnected) {
      this.focused = null;
      this.setFocus(this.reachable()[at] ?? null);
    }
  }

  // --- Riding ----------------------------------------------------------------------------

  countdown(text: string | null): void {
    const c = $('countdown');
    c.classList.toggle('hidden', text === null);
    if (text !== null) c.textContent = text;
  }

  toast(text: string, sub = '', seconds = 1.6): void {
    this.toastEl.textContent = text;
    if (sub) this.toastEl.append(el('small', '', sub));
    this.toastEl.classList.add('show');
    this.toastTimer = seconds;
  }

  split(time: number, reference: number | undefined): void {
    const s = $('hud-split');
    s.textContent = reference === undefined ? formatTime(time) : formatDelta(time - reference);
    s.className = reference === undefined ? '' : time <= reference ? 'ahead' : 'behind';
  }

  hud(dt: number, time: number, speed: number): void {
    this.time.textContent = formatTime(time);
    this.speed.textContent = String(Math.round(speed * 3.6));
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
  }
}
