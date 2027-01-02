/** The Xbox controller on the Controls page: the pad in the middle, a labelled card for every control. */

interface Callout {
  side: 'left' | 'right' | 'top';
  y: number;
  /** Point on the controller the line runs to. */
  to: [number, number];
  name: string;
  does: string;
  colour?: string;
}

const CARD_W = 292;

const CALLOUTS: Callout[] = [
  { side: 'left', y: 60, to: [486, 132], name: 'LT', does: 'Brake' },
  { side: 'left', y: 142, to: [470, 180], name: 'LB', does: 'Rear brake only (skid)' },
  { side: 'left', y: 224, to: [452, 262], name: 'Left stick', does: 'Steer. Up / down: lean fwd / back' },
  { side: 'left', y: 306, to: [554, 262], name: 'View', does: 'Restart run' },
  { side: 'left', y: 388, to: [512, 338], name: 'D-pad', does: 'Move in menus' },
  { side: 'right', y: 60, to: [714, 132], name: 'RT', does: 'Sprint' },
  { side: 'right', y: 130, to: [730, 180], name: 'RB', does: 'Front brake only' },
  { side: 'right', y: 200, to: [740, 232], name: 'Y', does: 'Change view', colour: '#f2c230' },
  { side: 'right', y: 270, to: [772, 262], name: 'B', does: 'Get back on. Back in menus', colour: '#e5483c' },
  { side: 'right', y: 340, to: [740, 292], name: 'A', does: 'Hold to crouch, let go to hop', colour: '#62c443' },
  { side: 'right', y: 410, to: [694, 272], name: 'X', does: 'Rear brake only (skid)', colour: '#3d93e8' },
  { side: 'right', y: 480, to: [690, 362], name: 'Right stick', does: 'Whip / spin ← →, pump ↓ ↑' },
  { side: 'top', y: 14, to: [638, 252], name: 'Menu', does: 'Pause' },
];

function card(c: Callout): string {
  const x = c.side === 'left' ? 16 : c.side === 'right' ? 1200 - 16 - CARD_W : 600 - CARD_W / 2;
  const line =
    c.side === 'left'
      ? `M${x + CARD_W} ${c.y + 29}H${x + CARD_W + 36}L${c.to[0]} ${c.to[1]}`
      : c.side === 'right'
        ? `M${x} ${c.y + 29}H${x - 36}L${c.to[0]} ${c.to[1]}`
        : `M${c.to[0]} ${c.y + 58}V${c.to[1] - 10}`;
  return `<path class="lead" d="${line}"/><circle class="dot" cx="${c.to[0]}" cy="${c.side === 'top' ? c.to[1] - 10 : c.to[1]}" r="3.5"/>
    <rect class="tile" x="${x}" y="${c.y}" width="${CARD_W}" height="58" rx="10"/>
    <text class="name" x="${x + 16}" y="${c.y + 24}"${c.colour ? ` style="fill:${c.colour}"` : ''}>${c.name}</text>
    <text class="does" x="${x + 16}" y="${c.y + 45}">${c.does}</text>`;
}

const stick = (x: number, y: number, label: string): string => `
  <circle cx="${x}" cy="${y}" r="40" fill="#0d0e10"/><circle cx="${x}" cy="${y}" r="37" fill="none" stroke="#4b5058" stroke-width="2"/>
  <circle cx="${x}" cy="${y + 2}" r="29" fill="#0a0b0c"/><circle cx="${x}" cy="${y}" r="28" fill="url(#cap)" stroke="#50555d"/>
  <circle cx="${x}" cy="${y}" r="18" fill="none" stroke="#63676f" stroke-width="1.5" stroke-dasharray="2 3"/>
  <text class="mark" x="${x}" y="${y + 5}">${label}</text>`;

const face = (x: number, y: number, letter: string, colour: string): string => `
  <circle cx="${x}" cy="${y + 2}" r="18" fill="#08090a"/><circle cx="${x}" cy="${y}" r="17.5" fill="url(#cap)" stroke="${colour}" stroke-width="1.5"/>
  <text class="face" x="${x}" y="${y + 6.5}" style="fill:${colour}">${letter}</text>`;

export function padDiagram(): string {
  return `<svg id="pad" viewBox="0 0 1200 552" role="img" aria-label="Xbox controller with what each button does">
  <defs>
    <linearGradient id="shell" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3b4048"/><stop offset="0.45" stop-color="#262a30"/><stop offset="1" stop-color="#14161a"/></linearGradient>
    <radialGradient id="cap" cx="0.4" cy="0.32" r="0.75"><stop offset="0" stop-color="#454a52"/><stop offset="1" stop-color="#17191d"/></radialGradient>
    <linearGradient id="trig" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#50565f"/><stop offset="1" stop-color="#1b1e22"/></linearGradient>
  </defs>
  <ellipse cx="600" cy="505" rx="230" ry="16" fill="#000" opacity="0.4"/>
  <path fill="url(#trig)" stroke="#6a7079" d="M462 178C458 138 470 108 492 108C512 108 522 134 520 172Z"/>
  <path fill="url(#trig)" stroke="#6a7079" d="M738 178C742 138 730 108 708 108C688 108 678 134 680 172Z"/>
  <path fill="url(#trig)" stroke="#767c85" d="M438 204C448 176 500 164 550 178L547 194C510 186 470 190 438 204Z"/>
  <path fill="url(#trig)" stroke="#767c85" d="M762 204C752 176 700 164 650 178L653 194C690 186 730 190 762 204Z"/>
  <path fill="url(#shell)" stroke="#747a83" stroke-width="2" d="M445 198C480 180 520 182 552 188L648 188C680 182 720 180 755 198C790 214 812 262 828 332C846 412 858 478 826 496C796 512 768 478 738 438C714 408 692 398 662 398L538 398C508 398 486 408 462 438C432 478 404 512 374 496C342 478 354 412 372 332C388 262 410 214 445 198Z"/>
  <path fill="none" stroke="#fff" stroke-opacity="0.1" stroke-width="2" d="M448 204C482 188 520 190 552 195L648 195C680 190 718 188 752 204"/>
  <circle cx="600" cy="214" r="19" fill="url(#cap)" stroke="#8b919a"/><path d="M591 207q9 4 18 14M609 207q-9 4-18 14" stroke="#e8e8e8" stroke-width="2.4" fill="none"/>
  ${stick(466, 262, 'L')}
  ${stick(668, 340, 'R')}
  <circle cx="532" cy="338" r="39" fill="#0d0e10"/>
  <path fill="url(#cap)" stroke="#636973" d="M522 308h20v20h20v20h-20v20h-20v-20h-20v-20h20z"/>
  <circle cx="562" cy="262" r="11" fill="url(#cap)" stroke="#8b919a"/><circle cx="638" cy="262" r="11" fill="url(#cap)" stroke="#8b919a"/>
  <path d="M557 259h7v7h-7zM560 257h7v7" stroke="#d8dade" fill="none"/><path d="M633 258h10M633 262h10M633 266h10" stroke="#d8dade" stroke-width="1.4"/>
  ${face(734, 232, 'Y', '#f2c230')}
  ${face(764, 262, 'B', '#e5483c')}
  ${face(734, 292, 'A', '#62c443')}
  ${face(704, 262, 'X', '#3d93e8')}
  ${CALLOUTS.map(card).join('')}
</svg>`;
}
