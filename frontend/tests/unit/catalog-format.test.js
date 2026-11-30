import {
  buildAppliedFilters,
  extractCatalogCategories,
  filterAndSortServices,
  normalizeSearchText
} from '../../src/components/public/service-catalog/service-catalog-helpers.js';
import {
  formatCatalogPrice,
  formatCatalogPriceParts,
  formatPolicyDate
} from '../../src/utils/catalog-format.js';

describe('catalog price formatting', () => {
  test('formatCatalogPriceParts returns separate VND amount and preserved unit', () => {
    expect(
      formatCatalogPriceParts({ amountVnd: 55000, currency: 'VND', unitLabel: 'lần' })
    ).toEqual({
      amount: expect.stringMatching(/^55\.000\s*₫$/),
      unitLabel: 'lần'
    });
    expect(
      formatCatalogPriceParts({ amountVnd: 80000, currency: 'VND', unitLabel: ' 30 phút ' })
    ).toEqual({
      amount: expect.stringMatching(/^80\.000\s*₫$/),
      unitLabel: '30 phút'
    });
    expect(
      formatCatalogPriceParts({ amountVnd: 0, currency: 'VND', unitLabel: 'lượt' })
    ).toEqual({
      amount: expect.stringMatching(/^0\s*₫$/),
      unitLabel: 'lượt'
    });
  });

  test('formatCatalogPriceParts and formatCatalogPrice reject incomplete or invalid price records', () => {
    expect(formatCatalogPriceParts(null)).toBeNull();
    expect(formatCatalogPriceParts({ amountVnd: -1000, currency: 'VND', unitLabel: 'lần' })).toBeNull();
    expect(formatCatalogPriceParts({ amountVnd: 50000.5, currency: 'VND', unitLabel: 'lần' })).toBeNull();
    expect(formatCatalogPriceParts({ amountVnd: 50000, currency: 'USD', unitLabel: 'lần' })).toBeNull();
    expect(formatCatalogPriceParts({ amountVnd: 50000, currency: 'VND', unitLabel: '   ' })).toBeNull();
    expect(formatCatalogPrice({ amountVnd: 150000, currency: 'VND', unitLabel: 'lần' })).toMatch(
      /^150\.000\s*₫ \/ lần$/
    );
    expect(formatCatalogPrice(null)).toBeNull();
  });

  test('formatPolicyDate handles ISO timestamps and invalid strings', () => {
    expect(formatPolicyDate('2026-10-01T00:00:00.000Z')).toMatch(/2026/);
    expect(formatPolicyDate('not-a-date')).toBeNull();
  });
});

describe('service catalog search, filters and sorting', () => {
  const sample = [
    {
      id: 's1',
      name: 'Dắt chó đi dạo',
      description: 'Dạo bộ công viên 30 phút.',
      species: ['DOG'],
      details: { category: 'Vận động', locations: ['OUTDOOR'] },
      price: { amountVnd: 80000, currency: 'VND', unitLabel: '30 phút' }
    },
    {
      id: 's2',
      name: 'Cắt móng',
      description: 'Cắt móng gọn gàng cho bé.',
      species: ['DOG', 'CAT'],
      details: { category: 'Vệ sinh', locations: ['FACILITY', 'HOME'] },
      price: { amountVnd: 55000, currency: 'VND', unitLabel: 'lần' }
    },
    {
      id: 's3',
      name: 'Đưa thú cưng đến lịch hẹn thú y',
      description: 'Hỗ trợ đưa đón theo yêu cầu.',
      species: ['DOG', 'CAT'],
      details: {},
      price: null
    }
  ];

  test('normalizeSearchText folds Vietnamese diacritics including đ and Đ', () => {
    expect(normalizeSearchText('Đưa đón thú cưng')).toBe('dua don thu cung');
    expect(normalizeSearchText('Cắt tỉa lông')).toBe('cat tia long');
  });

  test('extractCatalogCategories returns sorted unique non-empty categories', () => {
    expect(extractCatalogCategories(sample)).toEqual(['Vận động', 'Vệ sinh']);
  });

  test('filterAndSortServices filters across query, species, category, location and handles unpublished price sort', () => {
    expect(
      filterAndSortServices(sample, {
        query: 'dua thu',
        species: 'CAT',
        category: 'ALL',
        location: 'ALL',
        sort: 'DEFAULT'
      }).map((item) => item.id)
    ).toEqual(['s3']);

    expect(
      filterAndSortServices(sample, {
        query: '',
        species: 'ALL',
        category: 'Vệ sinh',
        location: 'FACILITY',
        sort: 'DEFAULT'
      }).map((item) => item.id)
    ).toEqual(['s2']);

    expect(
      filterAndSortServices(sample, {
        query: '',
        species: 'ALL',
        category: 'ALL',
        location: 'ALL',
        sort: 'PRICE_ASC'
      }).map((item) => item.id)
    ).toEqual(['s2', 's1', 's3']);

    expect(
      filterAndSortServices(sample, {
        query: '',
        species: 'ALL',
        category: 'ALL',
        location: 'ALL',
        sort: 'PRICE_DESC'
      }).map((item) => item.id)
    ).toEqual(['s1', 's2', 's3']);

    expect(
      filterAndSortServices(sample, {
        query: '',
        species: 'ALL',
        category: 'ALL',
        location: 'ALL',
        sort: 'NAME'
      }).map((item) => item.id)
    ).toEqual(['s2', 's1', 's3']);
  });

  test('buildAppliedFilters builds human-readable chips for active filters only', () => {
    expect(
      buildAppliedFilters({
        query: '',
        species: 'ALL',
        category: 'ALL',
        location: 'ALL',
        sort: 'DEFAULT'
      })
    ).toEqual([]);

    expect(
      buildAppliedFilters({
        query: 'cắt',
        species: 'CAT',
        category: 'Vệ sinh',
        location: 'HOME',
        sort: 'PRICE_ASC'
      })
    ).toEqual([
      { key: 'q', label: 'Từ khóa: “cắt”' },
      { key: 'species', label: 'Thú cưng: Mèo' },
      { key: 'category', label: 'Nhóm: Vệ sinh' },
      { key: 'location', label: 'Địa điểm: Tại nhà' },
      { key: 'sort', label: 'Sắp xếp: Giá cơ bản tăng dần' }
    ]);
  });
});
