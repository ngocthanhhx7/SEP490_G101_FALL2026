import { DEMO_WORK_AREAS } from '../constants/demo-work-areas.js';

const demoAreaLabels = new Map(DEMO_WORK_AREAS.map(area => [area.code, area.label]));

export async function resolveAreaLabels(connection, rawAreas, session = null) {
  const codes = [...new Set(
    (rawAreas ?? [])
      .filter(value => typeof value === 'string' && value.trim())
      .map(value => value.trim())
  )];
  if (!codes.length) return [];
  let catalogRows = [];
  if (connection?.db) {
    const hasAreas = typeof connection.db.listCollections === 'function'
      ? (await connection.db.listCollections({ name: 'serviceareas' }, { nameOnly: true }).toArray()).length > 0
      : true;
    const areasCol = hasAreas && typeof connection.db.collection === 'function'
      ? connection.db.collection('serviceareas')
      : null;
    if (typeof areasCol?.find === 'function') {
      catalogRows = await areasCol
        .find({ _id: { $in: codes } }, { ...(session ? { session } : {}), projection: { label: 1 }, maxTimeMS: 2000 })
        .toArray();
    }
  }
  const dbLabels = new Map(
    catalogRows
      .filter(row => typeof row?.label === 'string' && row.label.trim())
      .map(row => [String(row._id), row.label.trim()])
  );
  return codes.map(code => dbLabels.get(code) ?? demoAreaLabels.get(code) ?? code);
}
