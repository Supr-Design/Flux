// Shuffle once per block, then rotate so every player occupies every slot.
export function trialOrder<T>(players: T[], round: number, seed: number): T[] {
  const list = [...players];
  let state = (seed + Math.floor(round / list.length) * 0x9e3779b9) >>> 0;
  for (let i = list.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = Math.floor(state / 2 ** 32 * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list.map((_, i) => list[(round + i) % list.length]);
}
