import { Game } from './game/game';
import { migrateStorage } from './ui/migrate';

try {
  migrateStorage(localStorage);
} catch {
  // Storage may be unavailable (private mode); there is nothing to carry over then.
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas);
if (new URLSearchParams(location.search).has('debug')) (window as unknown as { machSlapper: Game }).machSlapper = game;
game.init().catch((err: unknown) => {
  console.error(err);
  const text = document.getElementById('loading-text');
  if (text) text.textContent = 'Could not start. This game needs WebGL 2.';
});
