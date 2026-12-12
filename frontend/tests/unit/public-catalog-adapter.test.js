import { normalizePublicCatalog } from '../../src/services/public-catalog-api.js';
import { formatCatalogPrice } from '../../src/utils/catalog-format.js';

const validService = {
  id: 'service-abc',
  name: 'Chăm sóc tại nhà',
  description: 'Mô tả dịch vụ.',
  scope: 'Phạm vi dịch vụ.',
  species: ['DOG', 'CAT'],
  price: { amountVnd: 85000, currency: 'VND', unitLabel: 'mỗi lượt' },
  policy: {
    version: 2,
    title: 'Chính sách hiện hành',
    body: 'Nội dung đã được công bố.',
    effectiveAt: '2026-10-01T00:00:00.000Z'
  }
};

test('DTO danh mục giữ label/required của việc và tương thích phiên bản cũ', () => {
  const normalize = service => normalizePublicCatalog({ available: true, services: [service] }).services[0];
  expect(normalize(validService).tasks).toEqual([]);
  expect(normalize({ ...validService, tasks: [{ taskId: 'service-task-1', label: ' Chải lông ', required: false }] }).tasks)
    .toEqual([{ label: 'Chải lông', required: false }]);
});

test.each([
  {}, [{ label: '', required: true }], [{ label: 'a'.repeat(201), required: true }],
  [{ label: 'Chải lông', required: 'true' }], Array.from({ length: 16 }, () => ({ label: 'Chải lông', required: true }))
].map(tasks => [tasks]))('DTO danh mục từ chối danh sách việc không hợp lệ: %j', tasks => {
  expect(() => normalizePublicCatalog({ available: true, services: [{ ...validService, tasks }] })).toThrow('INVALID_RESPONSE');
});

test('catalog adapter keeps only public service fields and formats server price with its unit', () => {
  const result = normalizePublicCatalog({
    available: true,
    services: [
      { ...validService, adminNote: 'must not be projected to the page' }
    ]
  });
  expect(result.services[0]).not.toHaveProperty('adminNote');
  expect(formatCatalogPrice(result.services[0].price)).toMatch(
    /85\.000.*mỗi lượt/
  );
});

test('catalog adapter rejects missing or invalid prices instead of inventing a price', () => {
  expect(() =>
    normalizePublicCatalog({
      available: true,
      services: [
        { ...validService, price: { amountVnd: 1000, currency: 'VND' } }
      ]
    })
  ).toThrow('INVALID_RESPONSE');
  expect(() =>
    normalizePublicCatalog({
      available: true,
      services: [
        { ...validService, price: { ...validService.price, currency: 'USD' } }
      ]
    })
  ).toThrow('INVALID_RESPONSE');
  expect(() =>
    normalizePublicCatalog({
      available: true,
      services: [{ ...validService, species: ['RABBIT'] }]
    })
  ).toThrow('INVALID_RESPONSE');
});

test('disabled catalog cannot contain publicly visible services', () => {
  expect(() =>
    normalizePublicCatalog({ available: false, services: [validService] })
  ).toThrow('INVALID_RESPONSE');
  expect(normalizePublicCatalog({ available: false, services: [] })).toEqual({
    available: false,
    services: []
  });
});

test('IT-N28: catalog adapter keeps locations and durationMinutes even when a new Admin service has no category', () => {
  const result = normalizePublicCatalog({
    available: true,
    services: [{
      ...validService,
      details: {
        locations: ['HOME'],
        durationMinutes: 45,
        preparation: [],
        exclusions: [],
        faq: []
      }
    }]
  });
  expect(result.services[0].details).toMatchObject({
    locations: ['HOME'],
    durationMinutes: 45
  });
});

test('ST3-35: catalog adapter accepts legacy service with empty locations without crashing', () => {
  const result = normalizePublicCatalog({
    available: true,
    services: [{
      ...validService,
      details: {
        category: 'Chăm sóc',
        locations: [],
        preparation: [],
        exclusions: [],
        faq: []
      }
    }]
  });
  expect(result.services[0].details.locations).toEqual([]);
});

test('catalog adapter preserves valid details.photos and rejects malformed photo payloads', () => {
  const validPhotos = [
    { url: `/api/v1/services/${'a'.repeat(24)}/photos/${'b'.repeat(64)}`, role: 'HERO', alt: 'Ảnh chính', position: '50% 30%' },
    { url: '/assets/services/brand-media/step-check-in.webp', role: 'STEP_CHECK_IN', alt: 'Tiếp nhận', position: '50% 25%' }
  ];
  const result = normalizePublicCatalog({
    available: true,
    services: [{
      ...validService,
      details: {
        category: 'Grooming',
        locations: ['FACILITY'],
        preparation: [],
        exclusions: [],
        faq: [],
        photos: validPhotos
      }
    }]
  });
  expect(result.services[0].details.photos).toEqual(validPhotos);

  expect(() => normalizePublicCatalog({
    available: true,
    services: [{
      ...validService,
      details: {
        preparation: [],
        exclusions: [],
        faq: [],
        photos: [{ url: 'https://evil.example/a.png', role: 'HERO' }]
      }
    }]
  })).toThrow('INVALID_RESPONSE');

  expect(() => normalizePublicCatalog({
    available: true,
    services: [{
      ...validService,
      details: {
        preparation: [],
        exclusions: [],
        faq: [],
        photos: Array.from({ length: 7 }, () => validPhotos[0])
      }
    }]
  })).toThrow('INVALID_RESPONSE');
});
