import { Game } from './game/game';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas);
if (new URLSearchParams(location.search).has('debug')) (window as unknown as { fallLine: Game }).fallLine = game;
game.init().catch((err: unknown) => {
  console.error(err);
  const text = document.getElementById('loading-text');
  if (text) text.textContent = 'Could not start. This game needs WebGL 2.';
});
