// Rounds factor points to one decimal so that they add up exactly to the shown total.
// Each factor is rounded down, then the missing tenths go to the factors with the largest
// remainders (largest-remainder method). The total and the ranking are not changed.
// If the factors cannot reach the total (inputs out of step), each factor is rounded on its own.
const EPSILON = 1e-9;

export function roundBreakdownToTotal(points, total, maximums = []) {
  const tenths = points.map(value => (Number.isFinite(value) ? value * 10 : NaN));
  const target = Number.isFinite(total) ? Math.round(total * 10) : NaN;
  const independent = () => tenths.map(value => (Number.isFinite(value) ? Math.round(value) / 10 : value));
  if (!Number.isFinite(target) || tenths.some(value => !Number.isFinite(value))) return independent();
  const floors = tenths.map(value => Math.floor(value + EPSILON));
  let missing = target - floors.reduce((sum, value) => sum + value, 0);
  if (missing < 0 || missing > floors.length) return independent();
  const caps = tenths.map((_, index) => (Number.isFinite(maximums[index]) ? Math.round(maximums[index] * 10) : Infinity));
  const order = tenths
    .map((value, index) => ({ index, remainder: value - floors[index] }))
    .filter(({ index }) => floors[index] + 1 <= caps[index])
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  if (order.length < missing) return independent();
  for (const { index } of order) {
    if (missing === 0) break;
    floors[index] += 1;
    missing -= 1;
  }
  return floors.map(value => value / 10);
}
