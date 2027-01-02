import { bikeById } from '../bike/catalog';
import type { Action, Input } from '../input/input';
import type { LevelDef } from '../world/levels';
import { $, el } from './dom';
import type { GaragePanel } from './garagePanel';
import { drawGlyphs, glyph, prompts } from './glyphs';
import { padDiagram } from './padDiagram';
import { formatDelta, formatTime, loadRecord, medalFor } from './records';
import { type Settings, VIEWS, saveSettings, speedIn } from './settings';

export interface FinishData {
  level: LevelDef;
  time: number;
  previousBest: number | null;
  crashes: number;
  topSpeed: number;
  splits: number[];
  bestSplits: number[];
}

export interface PauseData {
  level: LevelDef;
  time: number;
  speed: number;
  crashes: number;
  /** 0..1 of the trail covered. */
  progress: number;
}

type Screen = 'loading' | 'menu' | 'pause' | 'finish' | 'none';
export type Page = 'ride' | 'garage' | 'controls' | 'settings';
const PAGES: Page[] = ['ride', 'garage', 'controls', 'settings'];

const SETTINGS: { title: string; blurb: string; value: (s: Settings) => string; next: (s: Settings) => void }[] = [
  { title: 'Speed units', blurb: 'Jump lengths are always in feet.', value: (s) => (s.units === 'mph' ? 'mph' : 'km/h'), next: (s) => (s.units = s.units === 'mph' ? 'kmh' : 'mph') },
  { title: 'Air help', blurb: 'Steadies the bike in the air and softens hard landings.', value: (s) => (s.airHelp ? 'On' : 'Off'), next: (s) => (s.airHelp = !s.airHelp) },
  { title: 'Pumping help', blurb: 'Pumps rollers for you when you are not using the stick.', value: (s) => (s.pumpHelp ? 'On' : 'Off'), next: (s) => (s.pumpHelp = !s.pumpHelp) },
  { title: 'Steering help', blurb: 'A gentle nudge towards the trail. You still steer.', value: (s) => (s.steerHelp ? 'On' : 'Off'), next: (s) => (s.steerHelp = !s.steerHelp) },
  { title: 'Camera view', blurb: 'Press Y while riding to change it.', value: (s) => VIEWS[s.view], next: (s) => (s.view = (s.view + 1) % VIEWS.length) },
];

export class Ui {
  private screen: Screen = 'loading';
  page: Page = 'ride';
  private level = 0;
  private toastTimer = 0;
  private focused: HTMLElement | null = null;
  private trails: { button: HTMLButtonElement; meta: HTMLElement; info: string }[] = [];
  private time = $('hud-time');
  private speed = $('hud-speed');
  private toastEl = $('hud-toast');
  private settingValues: { el: HTMLElement; read: () => string }[] = [];

  onLevelFocus: (index: number) => void = () => undefined;
  onLevelStart: (index: number) => void = () => undefined;
  onPage: (p: Page) => void = () => undefined;
  onAction: (act: 'resume' | 'restart' | 'menu' | 'next' | 'replay') => void = () => undefined;
  onNavigate: () => void = () => undefined;
  onSettings: () => void = () => undefined;

  constructor(
    private levels: LevelDef[],
    private garage: GaragePanel,
    private settings: Settings,
  ) {
    drawGlyphs();
    $('pad-host').innerHTML = padDiagram();
    this.buildSettings($('settings-grid'));
    this.buildSettings($('pause-settings'));
    prompts($('hud-prompts'), [[['b'], 'Get back on'], [['y'], 'View'], [['menu'], 'Pause']]);
    prompts($('pause-prompts'), [[['ls'], 'Move'], [['a'], 'Choose'], [['b'], 'Resume'], [['view'], 'Restart']]);
    prompts($('fin-prompts'), [[['ls'], 'Move'], [['a'], 'Choose'], [['menu'], 'Leave trail']]);
    document.querySelectorAll<HTMLButtonElement>('.card button').forEach((b) => b.addEventListener('click', () => this.onAction(b.dataset.act as 'resume')));
    document.querySelectorAll<HTMLButtonElement>('#top nav button').forEach((b) => b.addEventListener('click', () => this.openPage(b.dataset.page as Page)));
    $('go').addEventListener('click', () => this.onLevelStart(this.level));
    $('to-garage').addEventListener('click', () => this.openPage('garage'));
    // The mouse takes over from the controller focus ring.
    document.addEventListener('pointermove', (e) => {
      if (e.movementX || e.movementY) this.setFocus(this.screen === 'pause' || this.screen === 'finish' ? ((e.target as HTMLElement).closest?.('.card button') as HTMLElement | null) : null);
    });
    this.refreshSettings();
  }

  private buildSettings(host: HTMLElement): void {
    for (const s of SETTINGS) {
      const b = el('button', '');
      const value = el('span', 'v');
      b.append(el('span', 't', s.title), value, el('span', 'b', s.blurb));
      b.addEventListener('click', () => {
        s.next(this.settings);
        saveSettings(this.settings);
        this.refreshSettings();
        this.onSettings();
      });
      host.append(b);
      this.settingValues.push({ el: value, read: () => s.value(this.settings) });
    }
  }

  refreshSettings(): void {
    for (const v of this.settingValues) v.el.textContent = v.read();
    $('hud-unit').textContent = this.settings.units === 'mph' ? 'mph' : 'km/h';
  }

  buildMenu(info: { length: number; drop: number }[]): void {
    const host = $('levels');
    host.innerHTML = '';
    const columns = new Map<string, HTMLElement>();
    // Free riding first, then the races from the easiest up.
    for (const name of ['Free ride', 'Green and blue', 'Red', 'Black', 'Canyon']) {
      const column = el('section', 'group');
      column.append(el('h2', '', name));
      columns.set(name, column);
      host.append(column);
    }
    this.trails = this.levels.map((lv, i) => {
      const button = el('button', 'trail');
      const meta = el('div', 'meta');
      button.append(el('span', `grade ${lv.grade}`), el('span', 'name', lv.name), meta);
      button.addEventListener('click', () => this.setLevel(i));
      button.addEventListener('dblclick', () => this.onLevelStart(i));
      columns.get(lv.group)!.append(button);
      return { button, meta, info: info[i] ? `${lv.difficulty}. ${Math.round(info[i].length)} m, ${Math.round(info[i].drop)} m down` : `Five trails, no clock needed` };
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
    for (const x of ['garage', 'controls', 'settings']) $('menu').classList.toggle(x, p === x);
    $('spec').classList.toggle('hidden', p !== 'garage');
    this.setFocus(null);
    if (p === 'garage') this.garage.open(this.garage.tab);
    if (p === 'ride') $('to-garage').textContent = `On the ${bikeById(this.garage.build.bike).name}. Change bike`;
    this.focusFirst();
    const pages: [['lb', 'rb'], string] = [['lb', 'rb'], 'Page'];
    const move: [['ls'], string] = [['ls'], 'Move'];
    const back: [['b'], string] = [['b'], 'Back'];
    prompts(
      $('menu-prompts'),
      p === 'ride'
        ? [pages, [['ls'], 'Pick trail'], [['a'], 'Start']]
        : p === 'garage'
          ? [pages, [['lt', 'rt'], 'Section'], move, [['a'], 'Choose'], [['rs'], 'Turn bike'], back]
          : p === 'settings'
            ? [pages, move, [['a'], 'Change'], back]
            : [pages, back],
    );
    this.onPage(p);
  }

  /** So that A does something straight away on pages full of choices. */
  private focusFirst(): void {
    if (this.page === 'garage') this.setFocus($('garage-body').querySelector('button'));
    else if (this.page === 'settings') this.setFocus($('settings-grid').querySelector('button'));
  }

  private show(screen: Screen): void {
    this.screen = screen;
    for (const s of ['loading', 'menu', 'pause', 'finish']) $(s).classList.toggle('hidden', s !== screen);
    // Full-page screens stand on their own; the riding readouts would show through them.
    $('hud').style.visibility = screen === 'none' ? '' : 'hidden';
    $('countdown').style.visibility = screen === 'none' ? '' : 'hidden';
  }

  setLoadingText(t: string): void {
    $('loading-text').textContent = t;
  }

  loading(t: string): void {
    this.setLoadingText(t);
    this.show('loading');
  }

  /** The crash report; null takes it away. */
  damage(list: { part: string; harm: string; level: number }[] | null): void {
    const box = $('damage');
    box.classList.toggle('hidden', !list);
    if (!list) return;
    const key = JSON.stringify(list);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    const rows = list.length ? list.map((x) => el('li', `level${x.level}`, `${x.part}: ${x.harm}`)) : [el('li', '', 'Shaken, nothing broken')];
    $('damage-list').replaceChildren(...rows);
  }

  /** Riding readouts mean nothing from the back of a truck. */
  uplift(on: boolean): void {
    $('hud').classList.toggle('uplift', on);
  }

  /** A trail centre only shows the clock while a trail is being timed. */
  timing(on: boolean): void {
    $('hud').classList.toggle('free', !on);
  }

  showReplay(on: boolean): void {
    if (on) this.show('none');
    $('replay').classList.toggle('hidden', !on);
    $('hud').style.visibility = on ? 'hidden' : '';
  }

  replay(t: number, end: number, rate: number, view: string): void {
    ($('replay-bar').firstElementChild as HTMLElement).style.width = `${(100 * t) / (end || 1)}%`;
    $('replay-info').textContent = `${formatTime(t)} / ${formatTime(end)}. ${rate ? `${rate}× speed` : 'Paused'}. ${view} camera`;
  }

  /** Back from a replay to the results already on screen. */
  showFinishAgain(): void {
    this.show('finish');
    this.setFocus(this.reachable()[0] ?? null);
  }

  showMenu(level: number): void {
    this.show('menu');
    $('hud').classList.add('hidden');
    this.countdown(null);
    this.trails.forEach((t, i) => {
      const rec = loadRecord(this.levels[i].id);
      const medal = rec ? medalFor(this.levels[i], rec.best) : null;
      t.meta.textContent = this.levels[i].centre ? t.info : `${t.info}. ${rec ? `Your best ${formatTime(rec.best)}${medal ? `, ${medal}` : ''}` : `Gold is ${formatTime(this.levels[i].medals[0])}`}`;
    });
    this.setLevel(level);
    this.openPage('ride');
  }

  showRide(level: LevelDef): void {
    this.show('none');
    $('hud').classList.remove('hidden', 'crashed', 'uplift');
    // No clock to show when free riding.
    $('hud').classList.toggle('free', !!level.centre);
    $('replay').classList.add('hidden');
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
    $('hud-crash').classList.toggle('hidden', !on);
  }

  showPause(d: PauseData): void {
    this.show('pause');
    $('pause-trail').textContent = d.level.name;
    $('pause-stats').replaceChildren(
      ...[
        ['Time', formatTime(d.time)],
        ['Trail done', `${Math.round(Math.max(0, Math.min(1, d.progress)) * 100)}%`],
        ['Top speed', `${speedIn(this.settings.units, d.speed)} ${this.settings.units === 'mph' ? 'mph' : 'km/h'}`],
        ['Crashes', String(d.crashes)],
      ].map(([label, value]) => {
        const box = el('div', '', value);
        box.prepend(el('small', '', label));
        return box;
      }),
    );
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
    const unit = this.settings.units === 'mph' ? 'mph' : 'km/h';
    $('fin-detail').textContent = `${vs} Top speed ${speedIn(this.settings.units, d.topSpeed)} ${unit}, ${d.crashes === 0 ? 'no crashes' : d.crashes === 1 ? 'one crash' : `${d.crashes} crashes`}.`;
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

  // --- Gamepad and keyboard navigation ------------------------------------------------------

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
      const riding = this.page === 'ride' && this.screen === 'menu';
      const first = riding ? this.trails[this.level].button : (list.find((b) => b.closest('#garage-body, #settings-grid')) ?? list[0]);
      this.setFocus(first ?? null);
      if (!riding) return;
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
    const typing = document.activeElement instanceof HTMLInputElement && document.activeElement.type !== 'color';
    for (const d of ['up', 'down', 'left', 'right'] as const) {
      if (input.take(d) && !typing) {
        this.move(d);
        this.onNavigate();
      }
    }
    const confirm = input.take('confirm');
    const turn = (input.take('tabNext') ? 1 : 0) - (input.take('tabPrev') ? 1 : 0);
    const sub = (input.take('subNext') ? 1 : 0) - (input.take('subPrev') ? 1 : 0);
    if (this.screen === 'menu') {
      if (turn && !typing) {
        this.openPage(PAGES[(PAGES.indexOf(this.page) + turn + PAGES.length) % PAGES.length]);
        this.onNavigate();
      }
      if (sub && !typing && this.page === 'garage') {
        this.setFocus(null);
        this.garage.cycle(sub);
        this.focusFirst();
        this.onNavigate();
      }
      if ((input.take('back') || input.take('pause')) && this.page !== 'ride') {
        if (this.focused?.closest('#swatches')) this.focusPart();
        else this.openPage('ride');
      }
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
    const choosingPart = f.classList.contains('paint');
    const choosingColour = !!f.closest('#swatches');
    f.click();
    // Painting is a round trip: pick a part, land on its colour, pick one, and come back to the part.
    if (choosingPart) this.setFocus($('swatches').querySelector('button.on') ?? $('swatches').querySelector('button'));
    else if (choosingColour) this.focusPart();
    if (!f.isConnected) {
      this.focused = null;
      this.setFocus(this.reachable()[at] ?? null);
    }
  }

  private focusPart(): void {
    this.setFocus($('garage-body').querySelector(`[data-part="${this.garage.part}"]`));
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

  /** Names the camera view just chosen. */
  view(name: string): void {
    this.toast(`${name} view`, '', 1);
    this.toastEl.prepend(glyph('y'), ' ');
  }

  split(time: number, reference: number | undefined): void {
    const s = $('hud-split');
    s.textContent = reference === undefined ? formatTime(time) : formatDelta(time - reference);
    s.className = reference === undefined ? '' : time <= reference ? 'ahead' : 'behind';
  }

  hud(dt: number, time: number, speed: number): void {
    this.time.textContent = formatTime(time);
    this.speed.textContent = String(speedIn(this.settings.units, speed));
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
  }
}
