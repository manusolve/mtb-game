import { ACCESSORIES, BIKES, type Build, FINISHES, PAINT_GROUPS, type PartId, TYRES, bikeById, defaultBuild, forksFor, shocksFor } from '../bike/catalog';
import { specFor } from '../bike/spec';
import type { GarageView } from '../render/garage';
import { $, el } from './dom';
import { loadBuild, saveBuild } from './records';

const SWATCHES = [
  '#0f1011', '#26282b', '#5a5d61', '#96999c', '#d5d3cc', '#f4f2ec', '#5b3a24', '#8a5a34', '#c08a3a', '#d9b13b', '#e6d25a', '#b5542b',
  '#e0662a', '#c2342a', '#7d1f22', '#b03a63', '#d98aa0', '#6a4a86', '#2c3f78', '#2f6cb0', '#6fa8c9', '#1f6f72', '#2f5a3c', '#7f9a4a',
];

const PART_NAMES = Object.fromEntries(PAINT_GROUPS.flatMap((g) => g.parts.map(([id, name]) => [id, name]))) as Record<PartId, string>;

/** Everything on the left of the garage: bike, suspension, parts and paint. Edits the build in place. */
export class GaragePanel {
  tab: GarageView = 'bike';
  part: PartId = 'frame';
  private body = $('garage-body');
  /** Geometry changed (needs a rebuild), or colours only. */
  onBuild: (rebuild: boolean) => void = () => undefined;
  onTab: (t: GarageView) => void = () => undefined;
  onPush: () => void = () => undefined;

  constructor(public build: Build) {
    document.querySelectorAll<HTMLButtonElement>('#garage-tabs button').forEach((b) => b.addEventListener('click', () => this.open(b.dataset.tab as GarageView)));
    const custom = $<HTMLInputElement>('pal-custom');
    custom.addEventListener('input', () => this.colour(custom.value));
    const host = $('swatches');
    for (const c of SWATCHES) {
      const b = el('button', '');
      b.style.background = c;
      b.dataset.c = c;
      b.title = c;
      b.addEventListener('click', () => this.colour(c));
      host.append(b);
    }
  }

  open(t: GarageView): void {
    this.tab = t;
    document.querySelectorAll<HTMLButtonElement>('#garage-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    $('palette').classList.toggle('hidden', t !== 'paint');
    this.render();
    this.body.scrollTop = 0;
    this.onTab(t);
  }

  cycle(d: number): void {
    const all: GarageView[] = ['bike', 'suspension', 'parts', 'paint'];
    this.open(all[(all.indexOf(this.tab) + d + all.length) % all.length]);
  }

  private commit(rebuild: boolean): void {
    saveBuild(this.build);
    this.onBuild(rebuild);
    this.spec();
  }

  private colour(c: string): void {
    this.build.paint[this.part] = c;
    this.commit(false);
    this.syncPalette();
  }

  /** Called when a part of the 3D bike is clicked. */
  select(part: PartId): void {
    this.part = part;
    if (this.tab !== 'paint') this.open('paint');
    else this.syncPalette();
    this.body.querySelector(`[data-part="${part}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private syncPalette(): void {
    const c = this.build.paint[this.part];
    $('pal-name').textContent = PART_NAMES[this.part];
    $<HTMLInputElement>('pal-custom').value = c;
    document.querySelectorAll<HTMLButtonElement>('#swatches button').forEach((b) => b.classList.toggle('on', b.dataset.c === c));
    this.body.querySelectorAll<HTMLElement>('.paint').forEach((r) => {
      const p = r.dataset.part as PartId;
      r.classList.toggle('on', p === this.part);
      r.querySelector('i')!.style.background = this.build.paint[p];
    });
  }

  private option(on: boolean, title: string, note: string, blurb: string, pick: () => void, small = false): HTMLButtonElement {
    const b = el('button', `opt${on ? ' on' : ''}${small ? ' small' : ''}`);
    b.append(el('span', 't', title), el('span', 'n', note));
    if (blurb) b.append(el('span', 'b', blurb));
    b.addEventListener('click', pick);
    return b;
  }

  private render(): void {
    const host = this.body;
    const keep = host.scrollTop;
    host.innerHTML = '';
    const b = this.build;
    const def = bikeById(b.bike);
    const add = (...n: HTMLElement[]): void => host.append(...n);
    const set = (change: () => void) => (): void => {
      change();
      this.commit(true);
      this.render();
    };
    if (this.tab === 'bike') {
      for (const d of BIKES) {
        add(
          this.option(d.id === b.bike, d.name, d.kind, d.blurb, () => {
            Object.assign(this.build, loadBuild(d.id));
            this.commit(true);
            this.render();
          }),
        );
      }
    } else if (this.tab === 'suspension') {
      add(el('div', 'group', 'Fork'));
      for (const f of forksFor(def)) add(this.option(f.id === b.fork, f.name, `${Math.round(f.travel * 1000)} mm ${f.spring}`, `${f.blurb} Modelled on the ${f.after}.`, set(() => (b.fork = f.id))));
      add(el('div', 'group', 'Shock'));
      const shocks = shocksFor(def);
      if (!shocks.length) {
        const p = el('p', 'body', 'No shock to fit. The Gatepost has a rigid back end.');
        p.style.padding = '0 16px';
        add(p);
      }
      for (const s of shocks) add(this.option(s.id === b.shock, s.name, s.spring, `${s.blurb} Modelled on the ${s.after}.`, set(() => (b.shock = s.id))));
      const push = el('button', 'btn', 'Push down on the bike');
      push.addEventListener('click', () => this.onPush());
      add(push);
    } else if (this.tab === 'parts') {
      add(el('div', 'group', 'Tyres'));
      for (const t of TYRES) add(this.option(t.id === b.tyre, t.name, `${(t.mass * 1000).toFixed(0)} g the pair`, t.blurb, set(() => (b.tyre = t.id))));
      add(el('div', 'group', 'Accessories'));
      for (const a of ACCESSORIES) {
        const on = b.accessories.includes(a.id);
        add(this.option(on, a.name, `${Math.round(a.mass * 1000)} g`, '', set(() => (b.accessories = on ? b.accessories.filter((x) => x !== a.id) : [...b.accessories, a.id])), true));
      }
    } else {
      add(el('div', 'group', 'Frame finish'));
      const chips = el('div', 'chips');
      for (const f of FINISHES) {
        const c = el('button', f.id === b.finish ? 'on' : '', f.name);
        c.addEventListener('click', () => {
          b.finish = f.id;
          this.commit(false);
          this.render();
        });
        chips.append(c);
      }
      add(chips);
      add(el('div', 'group', 'Race number'));
      const field = el('div', 'field');
      const input = el('input', '');
      input.value = b.number;
      input.maxLength = 3;
      input.setAttribute('aria-label', 'Race number');
      const number = (v: string): void => {
        input.value = v;
        b.number = v;
        this.commit(true);
      };
      input.addEventListener('input', () => number(input.value.replace(/[^0-9A-Za-z]/g, '').toUpperCase()));
      // Buttons, so the number can be set from a controller.
      const step = (label: string, d: number): HTMLButtonElement => {
        const s = el('button', 'btn', label);
        s.addEventListener('click', () => number(String((((parseInt(b.number, 10) || 0) + d) % 1000 + 1000) % 1000)));
        return s;
      };
      field.append(step('−10', -10), step('−1', -1), input, step('+1', 1), step('+10', 10));
      add(field);
      for (const g of PAINT_GROUPS) {
        add(el('div', 'group', g.name));
        for (const [id, name] of g.parts) {
          const r = el('button', 'paint');
          r.dataset.part = id;
          r.append(el('i', ''), el('span', '', name));
          r.addEventListener('click', () => {
            this.part = id;
            this.syncPalette();
          });
          add(r);
        }
      }
      const reset = el('button', 'btn', 'Back to factory colours');
      reset.addEventListener('click', () => {
        b.paint = defaultBuild(b.bike).paint;
        this.commit(false);
        this.syncPalette();
      });
      add(reset);
      this.syncPalette();
    }
    host.scrollTop = keep;
    this.spec();
  }

  private spec(): void {
    const s = specFor(this.build);
    const mm = (v: number): string => `${Math.round(v * 1000)} mm`;
    const host = $('spec');
    host.innerHTML = '';
    for (const [label, value] of [
      ['Head angle', `${((s.head * 180) / Math.PI).toFixed(1)}°`],
      ['Wheelbase', mm(s.wheelbase)],
      ['Reach', mm(s.reach)],
      ['Chainstay', mm(bikeById(this.build.bike).chainstay)],
      ['Trail', mm(s.trail)],
      ['Front travel', mm(s.front.travel)],
      ['Rear travel', bikeById(this.build.bike).style === 'hardtail' ? 'None' : mm(s.rear.travel)],
      ['Weight', `${s.mass.toFixed(1)} kg`],
    ]) {
      const d = el('div', '', value);
      d.prepend(el('small', '', label));
      host.append(d);
    }
  }
}
