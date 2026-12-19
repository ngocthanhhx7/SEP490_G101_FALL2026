import { expect, test } from '@jest/globals';
import { createDay } from '../../scripts/m2/fixture.js';
import { simulateDay, batch, variants } from '../../scripts/m2/simulation.js';

test('automatic first round includes exact ties at position five, never a rounded near-tie', () => {
  const rows = [90, 89, 88, 80, 79, 79, 78.999].map(rawScore => ({ rawScore }));
  expect(batch(rows)).toEqual(rows.slice(0, 6));
  expect(batch(rows.slice(0, 2))).toHaveLength(2);
  expect(batch([])).toEqual([]);
});

test('nonresponse and cancellation leave no occupancy and do not affect always-accept control', async () => {
  const day = createDay();
  day.requests = Array(3).fill(day.requests[0]);
  for (const [i, responses] of day.responses.slice(0, 3).entries()) {
    for (const item of Object.values(responses)) {
      item.delay = i ? 1 : null;
      item.cancel = i === 1;
    }
  }
  const group = await simulateDay(day, 'group', 'PWC');
  expect(group.metrics).toMatchObject({ assigned: 1, noResponse: 1, cancelled: 1 });
  expect(group.events.map(e => e.top1)).toEqual(Array(3).fill(group.events[0].top1));
  const control = await simulateDay(day, 'top1', 'PWC');
  expect(control.metrics).toMatchObject({ assigned: 3, noResponse: 0, cancelled: 0 });
  expect(new Set(control.events.map(e => e.outcome)).size).toBe(3);
});

test('all variants replay identical inputs, preserve hard constraints and conserve requests', async () => {
  function createShortDay() {
    const copy = createDay(7);
    return { ...copy, requests: copy.requests.slice(0, 4) };
  }
  const day = createShortDay();
  const before = JSON.stringify(day);
  const memo = new Map();
  for (const version of variants) {
    const { metrics: m, loads } = await simulateDay(day, 'group', version, memo);
    expect(m.assigned + m.cancelled + m.noResponse + m.noCandidates).toBe(4);
    expect(m.assigned).toBe(loads.reduce((a, b) => a + b));
    expect(m.eligible).toBeGreaterThan(0);
    expect(m.missing + m.violations).toBe(0);
  }
  const baseline = await simulateDay(day, 'group', 'PWC');
  const shadow = await simulateDay(createShortDay(), 'group', 'Shadow');
  const warm = await simulateDay(day, 'group', 'Survey32', memo);
  const cold = await simulateDay(createShortDay(), 'group', 'Survey32');
  expect(warm.events).toEqual(cold.events);
  expect(shadow.events).toEqual(baseline.events);
  expect(JSON.stringify(day)).toBe(before);
}, 30000);

test('missing probe-only routes preserve the entire PWC order', async () => {
  const day = createDay();
  day.requests = day.requests.slice(0, 1);
  day.points = [[100, 0]];
  const matrix = day.matrix;
  day.matrix = (a, b) => a[0] === 100 || b[0] === 100 ? null : matrix(a, b);
  const off = await simulateDay(day, 'group', 'PWC');
  const on = await simulateDay(day, 'group', 'Survey32');
  expect(on.metrics.missing).toBeGreaterThan(0);
  expect(on.events).toEqual(off.events);
});
