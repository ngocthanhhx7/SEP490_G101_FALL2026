import { pathToFileURL } from 'node:url';
import { createDay } from './fixture.js';
import { simulateDay, variants } from './simulation.js';

const sum = values => values.reduce((a, b) => a + b, 0);
const round = value => Number(value.toFixed(4));
const percentile = (sorted, fraction) => sorted[Math.ceil(sorted.length * fraction) - 1];

// Paired nonparametric bootstrap. Resample whole days, including feedback from earlier choices.
function interval(deltas) {
  const mean = round(sum(deltas) / deltas.length);
  if (deltas.length === 1) return { mean, ci95: null };
  let seed = 149;
  const samples = Array.from({ length: 1000 }, () => {
    let total = 0;
    for (let i = 0; i < deltas.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      total += deltas[Math.floor(seed / 2 ** 32 * deltas.length)];
    }
    return total / deltas.length;
  }).sort((a, b) => a - b);
  return { mean, ci95: [0.025, 0.975].map(p => round(percentile(samples, p))) };
}

function changed(a, b, field) {
  return a.events.filter((event, i) => event[field] !== b.events[i][field]).length;
}

function summarize(rows, reference) {
  const totals = Object.fromEntries(Object.keys(rows[0].metrics)
    .map(key => [key, sum(rows.map(day => day.metrics[key]))]));
  const deltas = Object.fromEntries(['assigned', 'broken', 'serviceMinutes', 'extraMinutes']
    .map(key => [key, interval(rows.map((day, i) => day.metrics[key] - reference[i].metrics[key]))]));
  const changes = Object.fromEntries(['top1', 'topK', 'outcome']
    .map(key => [key, sum(rows.map((day, i) => changed(day, reference[i], key)))]));
  const loadHistogram = {};
  for (const n of rows.flatMap(day => day.loads)) loadHistogram[n] = (loadHistogram[n] ?? 0) + 1;
  return {
    ...totals, loadHistogram,
    travelPerAssigned: totals.assigned ? round(totals.travelMinutes / totals.assigned) : null,
    extraPerAssigned: totals.assigned ? round(totals.extraMinutes / totals.assigned) : null,
    missingRate: totals.eligible ? round(totals.missing / totals.eligible) : null,
    changedVsPWC: changes, pairedDailyDeltaVsPWC: deltas
  };
}

function latency(rows) {
  const times = rows.flatMap(row => row.latencies).sort((a, b) => a - b);
  return { p50: round(percentile(times, 0.5)), p95: round(percentile(times, 0.95)) };
}

async function experiment(days, mode) {
  const runs = Object.fromEntries([...variants, 'Shadow'].map(name => [name, []]));
  for (const day of days) {
    const memo = new Map();
    // Alternate ordering to reduce warm-up bias. Compare identical PWC trajectories.
    for (const name of runs.PWC.length % 2 ? ['Shadow', 'PWC'] : ['PWC', 'Shadow']) {
      runs[name].push(await simulateDay(day, mode, name));
    }
    const off = runs.PWC.at(-1), on = runs.Shadow.at(-1);
    if (JSON.stringify(off.events) !== JSON.stringify(on.events) || on.metrics.missing) {
      throw new Error('Shadow changed the baseline or failed to score a synthetic candidate');
    }
    for (const version of variants.slice(1)) {
      runs[version].push(await simulateDay(day, mode, version, memo));
    }
  }
  const changes = runs.Survey32.map((day, i) => changed(day, runs.Survey32B[i], 'outcome'));
  return {
    requestMs: { off: latency(runs.PWC), surveyShadow: latency(runs.Shadow) },
    alternate32: { changes: sum(changes), rate: round(sum(changes) / sum(days.map(d => d.requests.length))),
      perDay: interval(changes) },
    variants: Object.fromEntries(variants.map(name => [name, summarize(runs[name], runs.PWC)]))
  };
}

export async function simulate(count = 8) {
  if (!Number.isInteger(count) || count < 1 || count > 1000) throw new RangeError('Expected 1–1000 days');
  const days = Array.from({ length: count }, (_, i) => createDay(i));
  return {
    fixture: 'grid-1', days: count, requests: sum(days.map(day => day.requests.length)),
    providerCalls: 0, group: await experiment(days, 'group'), top1: await experiment(days, 'top1')
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await simulate(Number(process.argv[2] ?? 8)), null, 2));
}
