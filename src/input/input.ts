import { type Controls, neutralControls } from '../physics/bike';

export type Action = 'pause' | 'reset' | 'restart' | 'camera' | 'mute' | 'confirm' | 'back' | 'up' | 'down' | 'left' | 'right' | 'tabPrev' | 'tabNext' | 'subPrev' | 'subNext';

const KEY_ACTIONS: Record<string, Action> = {
  Escape: 'pause',
  KeyP: 'pause',
  KeyR: 'reset',
  Backspace: 'restart',
  KeyC: 'camera',
  KeyM: 'mute',
  Enter: 'confirm',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  KeyQ: 'tabPrev',
  KeyE: 'tabNext',
  KeyZ: 'subPrev',
  KeyX: 'subNext',
  KeyW: 'up',
  KeyS: 'down',
  KeyA: 'left',
  KeyD: 'right',
};

// Standard gamepad mapping button indices. B is both "back" in menus and "get back on" when riding.
const PAD_ACTIONS: [number, Action][] = [
  [9, 'pause'],
  [1, 'reset'],
  [3, 'camera'],
  [8, 'restart'],
  [0, 'confirm'],
  [1, 'back'],
  [4, 'tabPrev'],
  [5, 'tabNext'],
  [6, 'subPrev'],
  [7, 'subNext'],
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
];

function deadzone(v: number, dz = 0.14): number {
  const a = Math.abs(v);
  if (a < dz) return 0;
  return (Math.sign(v) * (a - dz)) / (1 - dz);
}

/** Fine control about the centre, with full lock still there at the end of the stick. */
export function steerCurve(v: number): number {
  return v * (0.35 + 0.65 * Math.abs(v));
}

function approach(v: number, target: number, rate: number, dt: number): number {
  const d = target - v;
  const step = rate * dt;
  return Math.abs(d) <= step ? target : v + Math.sign(d) * step;
}

/** Merges keyboard and gamepad into bike controls plus edge-triggered menu/game actions. */
export class Input {
  readonly controls: Controls = neutralControls();
  device: 'keyboard' | 'gamepad' = 'keyboard';
  gamepadName = '';
  /** Raw right stick, for turning the bike round in the garage. */
  look = { x: 0, y: 0 };
  private keys = new Set<string>();
  private actions = new Set<Action>();
  private padPrev: boolean[] = [];
  private stickPrev = { x: 0, y: 0 };
  private kSteer = 0;
  private kBrake = 0;
  private kPedal = 0;
  private kFlick = 0;
  private kLean = 0;
  private crouchHeld = false;
  private crouchBlocked = false;
  private pop = 0;

  constructor() {
    window.addEventListener('keydown', (e) => {
      // Leave typing alone.
      if (e.target instanceof HTMLInputElement && e.target.type === 'text' && e.code !== 'Enter' && e.code !== 'Escape') return;
      if (e.repeat) {
        if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
        return;
      }
      this.keys.add(e.code);
      this.device = 'keyboard';
      const a = KEY_ACTIONS[e.code];
      if (a) this.actions.add(a);
      if (e.code === 'Space') this.actions.add('confirm');
      if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Backspace') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** True once for each press of an action since the last call. */
  take(a: Action): boolean {
    return this.actions.delete(a);
  }

  clearActions(): void {
    this.actions.clear();
  }

  /** The crouch button doubles as confirm: ignore it until it has been let go, so a menu press is not a hop. */
  blockCrouch(): void {
    this.crouchBlocked = true;
    this.crouchHeld = false;
    this.pop = 0;
  }

  private pad(): Gamepad | null {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected && p.axes.length >= 4 && p.buttons.length >= 10) return p;
    return null;
  }

  rumble(strength: number, ms: number): void {
    const p = this.pad();
    if (!p || this.device !== 'gamepad') return;
    const act = p.vibrationActuator as (GamepadHapticActuator & { playEffect?: (type: string, params: object) => Promise<unknown> }) | undefined;
    act
      ?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strength), weakMagnitude: Math.min(1, strength * 0.6) })
      ?.catch(() => undefined);
  }

  update(dt: number): void {
    const k = this.keys;
    const c = this.controls;
    const down = (...codes: string[]): boolean => codes.some((x) => k.has(x));

    // Keyboard, with ramps so digital keys behave like progressive levers.
    const steerT = (down('KeyD', 'ArrowRight') ? 1 : 0) - (down('KeyA', 'ArrowLeft') ? 1 : 0);
    this.kSteer = approach(this.kSteer, steerT, steerT === 0 ? 5 : steerT * this.kSteer < 0 ? 7 : 2.8, dt);
    this.kPedal = approach(this.kPedal, down('KeyW', 'ArrowUp') ? 1 : 0, 6, dt);
    this.kBrake = approach(this.kBrake, down('KeyS', 'ArrowDown') ? 1 : 0, down('KeyS', 'ArrowDown') ? 3.5 : 10, dt);
    this.kFlick = approach(this.kFlick, (down('KeyQ', 'KeyJ') ? 1 : 0) - (down('KeyE', 'KeyL') ? 1 : 0), 9, dt);
    this.kLean = approach(this.kLean, (down('KeyI') ? 1 : 0) - (down('KeyK') ? 1 : 0), 7, dt);
    let steer = this.kSteer;
    let pedal = this.kPedal;
    let brakeF = this.kBrake * 0.85;
    let brakeR = Math.max(this.kBrake * 0.7, down('KeyX', 'ShiftLeft', 'ShiftRight') ? 1 : 0);
    let flick = this.kFlick;
    let lean = this.kLean;
    let crouch = down('Space');
    let pumpAxis = 0;

    const p = this.pad();
    this.look.x = this.look.y = 0;
    if (p) {
      this.gamepadName = p.id;
      const b = (i: number): number => p.buttons[i]?.value ?? 0;
      const lx = deadzone(p.axes[0]);
      const ly = deadzone(p.axes[1]);
      const rx = deadzone(p.axes[2]);
      const ry = deadzone(p.axes[3], 0.2);
      this.look.x = rx;
      this.look.y = ry;
      const active = lx !== 0 || ly !== 0 || rx !== 0 || ry !== 0 || p.buttons.some((x) => x.pressed);
      if (active) this.device = 'gamepad';
      if (this.device === 'gamepad') {
        steer = steerCurve(lx);
        lean = -ly;
        // The stick points the bike: push right and the back end goes left.
        flick = -rx;
        pumpAxis = -ry;
        pedal = b(7);
        const lt = b(6);
        brakeF = Math.max(lt * 0.9, b(5));
        brakeR = Math.max(lt * 0.75, b(2), b(4));
        crouch = b(0) > 0.5;
      }
      PAD_ACTIONS.forEach(([i, a], k) => {
        const now = p.buttons[i]?.pressed ?? false;
        if (now && !this.padPrev[k]) this.actions.add(a);
        this.padPrev[k] = now;
      });
      // Left stick doubles as menu navigation.
      const sx = Math.abs(p.axes[0]) > 0.6 ? Math.sign(p.axes[0]) : 0;
      const sy = Math.abs(p.axes[1]) > 0.6 ? Math.sign(p.axes[1]) : 0;
      if (sx !== this.stickPrev.x && sx !== 0) this.actions.add(sx > 0 ? 'right' : 'left');
      if (sy !== this.stickPrev.y && sy !== 0) this.actions.add(sy > 0 ? 'down' : 'up');
      this.stickPrev.x = sx;
      this.stickPrev.y = sy;
    }

    if (!crouch) this.crouchBlocked = false;
    else if (this.crouchBlocked) crouch = false;
    // Pump button: hold to crouch and pre-load, release to drive the legs out.
    if (crouch) this.pop = 0;
    else if (this.crouchHeld) this.pop = 0.34;
    this.crouchHeld = crouch;
    this.pop = Math.max(0, this.pop - dt);
    let pump = pumpAxis;
    if (crouch) pump = -1;
    else if (this.pop > 0) pump = 1;

    c.steer = steer;
    c.pedal = pedal;
    c.brakeFront = brakeF;
    c.brakeRear = brakeR;
    c.flick = flick;
    c.lean = lean;
    c.pump = pump;
  }
}
