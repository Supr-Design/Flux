import { createPlayer } from './createPlayer';
import { autoInitFluxPlayers } from './autoInit';

const Flux = {
  createPlayer,
  autoInitFluxPlayers
};

if (typeof window !== 'undefined') {
  (window as any).Flux = Flux;
}

export { createPlayer, autoInitFluxPlayers, Flux };
