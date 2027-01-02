const OLD = 'fallline.';
const NEW = 'machslapper.';

/** Carries times, builds and settings over from when the game was called Fall Line. */
export function migrateStorage(store: Storage): void {
  const old = Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => !!k?.startsWith(OLD));
  for (const k of old) {
    const key = NEW + k.slice(OLD.length);
    if (store.getItem(key) === null) store.setItem(key, store.getItem(k)!);
    store.removeItem(k);
  }
}
