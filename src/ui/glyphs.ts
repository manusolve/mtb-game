/** Xbox controller button icons, drawn with CSS so they stay sharp at any size. */
export type Glyph = 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt' | 'ls' | 'rs' | 'dpad' | 'menu' | 'view';

const TEXT: Record<Glyph, string> = { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', ls: 'L', rs: 'R', dpad: '✚', menu: '☰', view: '⧉' };
const NAME: Record<Glyph, string> = { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', ls: 'Left stick', rs: 'Right stick', dpad: 'D-pad', menu: 'Menu', view: 'View' };

export function glyph(g: Glyph): HTMLElement {
  const e = document.createElement('i');
  e.className = `g g-${g}`;
  e.textContent = TEXT[g];
  e.setAttribute('aria-label', NAME[g]);
  return e;
}

/** Fill every `<i data-g="…">` under `root` with its icon. */
export function drawGlyphs(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('i[data-g]').forEach((i) => i.replaceWith(glyph(i.dataset.g as Glyph)));
}

/** A row of "icon does this" hints. */
export function prompts(host: HTMLElement, list: [Glyph[], string][]): void {
  host.replaceChildren(
    ...list.map(([icons, label]) => {
      const s = document.createElement('span');
      s.append(...icons.map(glyph), label);
      return s;
    }),
  );
}
