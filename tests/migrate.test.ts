import { expect, it } from 'vitest';
import { migrateStorage } from '../src/ui/migrate';

it('moves saves from the old game name without overwriting newer ones', () => {
  const m = new Map([['fallline.bike', '"anvil"'], ['fallline.settings', 'old'], ['machslapper.settings', 'new'], ['other', 'x']]);
  migrateStorage({
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  });
  expect(Object.fromEntries(m)).toEqual({ 'machslapper.bike': '"anvil"', 'machslapper.settings': 'new', other: 'x' });
});
