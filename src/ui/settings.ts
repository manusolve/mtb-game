export interface Settings {
  units: 'kmh' | 'mph';
  airHelp: boolean;
  pumpHelp: boolean;
  steerHelp: boolean;
  /** Index into the camera views. */
  view: number;
}

export const VIEWS = ['Chase', 'Close', 'High', 'Helmet', 'Side'] as const;

const KEY = 'machslapper.settings';

export function defaultSettings(): Settings {
  return { units: 'kmh', airHelp: false, pumpHelp: false, steerHelp: false, view: 0 };
}

export function loadSettings(): Settings {
  const s = defaultSettings();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    if (raw) {
      if (raw.units === 'mph') s.units = 'mph';
      s.airHelp = raw.airHelp === true;
      s.pumpHelp = raw.pumpHelp === true;
      s.steerHelp = raw.steerHelp === true;
      if (Number.isInteger(raw.view) && raw.view! >= 0 && raw.view! < VIEWS.length) s.view = raw.view!;
    }
  } catch {
    // Unreadable storage: start from the defaults.
  }
  return s;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Storage may be unavailable; settings then last for the session.
  }
}

/** Riding speed in the chosen unit, from m/s. */
export function speedIn(units: Settings['units'], v: number): number {
  return Math.round(v * (units === 'mph' ? 2.236936 : 3.6));
}

/** Jump length: the one measurement the game gives in feet. */
export function feet(metres: number): string {
  return `${(metres * 3.28084).toFixed(1)} ft`;
}
