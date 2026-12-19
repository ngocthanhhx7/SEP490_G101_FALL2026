import { DEFAULT_WEIGHTS } from '../../src/services/sitter-matching/scoring.service.js';

// Coordinates are indices in a synthetic grid. Never send them to a provider.
const points = Array.from({ length: 8 }, (_, i) => [i, 0]);
const skills = ['dog', 'cat'];
function matrix([a], [b]) {
  return a === b ? 0 : 3 + 2 * Math.abs(a - b) + (a > b ? 2 : 0);
}

export function createDay(dayIndex = 0) {
  let seed = (0x93de15 + dayIndex * 104729) >>> 0;
  function draw(n) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  }
  const date = new Date(Date.UTC(2030, 0, 1 + dayIndex));
  const localDate = date.toISOString().slice(0, 10);
  const at = minute => date.getTime() + (minute - 420) * 60000;
  const candidates = Array.from({ length: 8 }, (_, i) => {
    const completed = i ? 5 + draw(40) : 0;
    const late = Math.min(completed, draw(4));
    const ratingCount = Math.floor(completed / 2);
    return {
      sitterId: 'S' + i,
      skills: i < 6 ? [...skills] : [skills[i % 2]],
      profile: {
        windows: [{ weekday: date.getUTCDay(), startMinute: 420, endMinute: 1140 }],
        starts: [{ localDate, point: points[i], availableFrom: at(420), availableUntil: at(1140) }]
      },
      blocks: [{ _id: 'lunch', kind: 'BREAK', point: points[i], startAt: at(720), endAt: at(765) }],
      historyCounts: [Math.min(completed, draw(6))],
      stats: {
        completed, late, onTime: completed - late, faults: i ? draw(3) : 0,
        similarVisits: Math.min(completed, draw(25)), ratingCount,
        ratingSum: 4 * ratingCount + draw(ratingCount + 1)
      }
    };
  });
  const requests = Array.from({ length: 24 }, (_, i) => {
    const start = at(i === 0 ? 510 : 480 + draw(36) * 15);
    const duration = draw(10);
    return {
      slot: { localDate, start, end: start + (duration < 3 ? 30 : duration < 8 ? 60 : 90) * 60000 },
      address: { point: { coordinates: points[draw(points.length)] } },
      skill: skills[draw(2)]
    };
  });
  // Draw all potential responses before ranking so changing policy cannot shift the RNG.
  const responses = requests.map(() => Object.fromEntries(candidates.map(({ sitterId }) => [
    sitterId, { delay: draw(100) < 55 ? 1 + draw(600) : null, cancel: draw(100) < 6 }
  ])));
  return {
    requests, responses, candidates, localDate, region: 'grid', demandVersion: 'synthetic-1',
    points, skills, matrix, matrixVersion: 'grid-1', asOf: at(-2880), weights: DEFAULT_WEIGHTS
  };
}
