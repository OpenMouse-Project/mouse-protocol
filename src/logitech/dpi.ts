export function snapDpi(options: readonly number[], requested: number, current?: number): number {
  if (options.length === 0) return requested;
  const sorted = [...options].sort((a, b) => a - b);
  const nearest = sorted.reduce((best, option) => (Math.abs(option - requested) < Math.abs(best - requested) ? option : best));
  if (current === undefined || nearest !== current || requested === current) return nearest;
  const next = requested > current ? sorted.find((option) => option > current) : [...sorted].reverse().find((option) => option < current);
  return next ?? nearest;
}
