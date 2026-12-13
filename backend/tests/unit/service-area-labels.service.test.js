import { describe, expect, jest, test } from '@jest/globals';
import { resolveAreaLabels } from '../../src/services/service-area-labels.service.js';

function createMockConnection({ hasCollection = true, rows = [] } = {}) {
  const toArray = jest.fn().mockResolvedValue(rows);
  const find = jest.fn().mockReturnValue({ toArray });
  const listToArray = jest.fn().mockResolvedValue(hasCollection ? [{ name: 'serviceareas' }] : []);
  const listCollections = jest.fn().mockReturnValue({ toArray: listToArray });
  const collection = jest.fn().mockReturnValue({ find });
  return {
    connection: { db: { listCollections, collection } },
    spies: { listCollections, collection, find, toArray }
  };
}

describe('resolveAreaLabels', () => {
  test('resolves known area codes from serviceareas and preserves raw codes when missing', async () => {
    const session = { id: 'tx-session' };
    const { connection, spies } = createMockConnection({
      rows: [{ _id: 'COMMUNE_00256', label: 'Phường Hai Bà Trưng' }]
    });

    const result = await resolveAreaLabels(
      connection,
      ['COMMUNE_00256', 'DISTRICT_BA_DINH', 'COMMUNE_UNKNOWN_999', 'COMMUNE_00256', '  '],
      session
    );

    expect(result).toEqual([
      'Phường Hai Bà Trưng',
      'Khu vực Ba Đình',
      'COMMUNE_UNKNOWN_999'
    ]);
    expect(spies.find).toHaveBeenCalledWith(
      { _id: { $in: ['COMMUNE_00256', 'DISTRICT_BA_DINH', 'COMMUNE_UNKNOWN_999'] } },
      { session, projection: { label: 1 }, maxTimeMS: 2000 }
    );
  });

  test('returns raw codes without throwing when serviceareas collection is absent or connection has no db', async () => {
    const { connection, spies } = createMockConnection({ hasCollection: false });
    await expect(resolveAreaLabels(connection, ['COMMUNE_00256'])).resolves.toEqual(['COMMUNE_00256']);
    expect(spies.find).not.toHaveBeenCalled();

    await expect(resolveAreaLabels(null, ['COMMUNE_00256', 'DISTRICT_HOAN_KIEM'])).resolves.toEqual([
      'COMMUNE_00256',
      'Khu vực Hoàn Kiếm'
    ]);
    await expect(resolveAreaLabels(connection, [])).resolves.toEqual([]);
  });
});
