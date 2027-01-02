import { type Build, sanitiseBuild } from '../bike/catalog';
import type { LevelDef } from '../world/levels';

export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(2)}`;
}

export function formatDelta(d: number): string {
  return `${d <= 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}`;
}

export interface LevelRecord {
  best: number;
  splits: number[];
}

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable (private mode); nothing persists then.
  }
}

export function loadRecord(id: string): LevelRecord | null {
  const r = read(`machslapper.record.${id}`) as LevelRecord | null;
  return r && typeof r.best === 'number' && Array.isArray(r.splits) ? r : null;
}

export function saveRecord(id: string, r: LevelRecord): void {
  write(`machslapper.record.${id}`, r);
}

export function loadBuild(bike: string): Build {
  return sanitiseBuild(bike, read(`machslapper.build.${bike}`));
}

export function saveBuild(b: Build): void {
  write(`machslapper.build.${b.bike}`, b);
  write('machslapper.bike', b.bike);
}

export function loadBikeId(): string {
  const id = read('machslapper.bike');
  return typeof id === 'string' ? id : 'anvil';
}

export function medalFor(level: LevelDef, time: number): 'gold' | 'silver' | 'bronze' | null {
  if (time <= level.medals[0]) return 'gold';
  if (time <= level.medals[1]) return 'silver';
  if (time <= level.medals[2]) return 'bronze';
  return null;
}
