export function matchesContentRange(value: string | null | undefined, start: number, end: number) {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(value?.trim() ?? '');
  return m && Number(m[1]) === start && Number(m[2]) === end &&
    (m[3] === '*' || (Number.isSafeInteger(Number(m[3])) && Number(m[3]) > end));
}
