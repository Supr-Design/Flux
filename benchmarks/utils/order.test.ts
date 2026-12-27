import { expect, test } from 'vitest';
import { trialOrder } from './order';

test('each player gets each position exactly once per block for any seed', () => {
  for (const seed of [0, 123, 20261227]) {
    for (const length of [2, 3, 4, 5]) {
      const players = Array.from({length}, (_, i) => i);
      const rows = players.map(i => trialOrder(players, i + length, seed));
      for (const i of players) {
        expect(rows[i].slice().sort()).toEqual(players);
        expect(rows.map(r => r[i]).sort()).toEqual(players);
      }
    }
  }
});
