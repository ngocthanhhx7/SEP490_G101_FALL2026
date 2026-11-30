export const SPECIES_LABELS = { DOG: 'Chó', CAT: 'Mèo' };
export const LOCATION_LABELS = { FACILITY: 'Tại cơ sở', HOME: 'Tại gia', OUTDOOR: 'Ngoài trời' };

export const SPECIES_OPTIONS = [
  { value: 'ALL', label: 'Tất cả thú cưng', shortLabel: 'Tất cả' },
  { value: 'DOG', label: 'Chó', shortLabel: 'Chó' },
  { value: 'CAT', label: 'Mèo', shortLabel: 'Mèo' }
];

export const LOCATION_OPTIONS = [
  { value: 'ALL', label: 'Tất cả địa điểm', shortLabel: 'Tất cả' },
  { value: 'FACILITY', label: 'Tại cơ sở', shortLabel: 'Tại cơ sở' },
  { value: 'HOME', label: 'Tại gia', shortLabel: 'Tại gia' },
  { value: 'OUTDOOR', label: 'Ngoài trời', shortLabel: 'Ngoài trời' }
];

export const SORT_OPTIONS = [
  { value: 'DEFAULT', label: 'Mặc định' },
  { value: 'PRICE_ASC', label: 'Giá cơ bản tăng dần' },
  { value: 'PRICE_DESC', label: 'Giá cơ bản giảm dần' },
  { value: 'NAME', label: 'Tên dịch vụ A–Z' }
];

export const BOOKING_METHOD_COPY = {
  SHOP: {
    title: 'Tại cửa hàng',
    description: 'Chọn khung giờ còn trống và đưa bé đến cơ sở PawWorld.'
  },
  HOME: {
    title: 'Tại nhà',
    description: 'Nhân viên đến chăm sóc trực tiếp tại địa chỉ của bạn.'
  }
};

export function normalizeSearchText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLocaleLowerCase('vi');
}

export function formatSpeciesSummary(species) {
  if (!Array.isArray(species) || species.length === 0) return '';
  return species.map((item) => SPECIES_LABELS[item] || item).join(', ');
}

export function formatLocationsSummary(locations) {
  if (!Array.isArray(locations) || locations.length === 0) return '';
  return locations.map((value) => LOCATION_LABELS[value] || value).join(' · ');
}

export function serviceDetailPath(serviceId) {
  return '/services/' + encodeURIComponent(serviceId);
}

export function extractCatalogCategories(services) {
  return [...new Set(services.map((s) => s.details?.category).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'vi')
  );
}

export function filterAndSortServices(services, { query, species, category, location, sort }) {
  const term = normalizeSearchText(query.trim());
  const matches = services.filter((service) => {
    const matchesText =
      !term ||
      normalizeSearchText(
        [
          service.name,
          service.description,
          service.scope,
          service.details?.category,
          ...(service.species || [])
        ]
          .filter(Boolean)
          .join(' ')
      ).includes(term);
    const matchesSpecies = species === 'ALL' || service.species?.includes(species);
    const matchesCategory = category === 'ALL' || service.details?.category === category;
    const matchesLocation = location === 'ALL' || service.details?.locations?.includes(location);
    return matchesText && matchesSpecies && matchesCategory && matchesLocation;
  });

  if (sort === 'PRICE_ASC') {
    matches.sort((a, b) => (a.price?.amountVnd ?? Number.MAX_SAFE_INTEGER) - (b.price?.amountVnd ?? Number.MAX_SAFE_INTEGER));
  }
  if (sort === 'PRICE_DESC') {
    matches.sort((a, b) => (b.price?.amountVnd ?? -1) - (a.price?.amountVnd ?? -1));
  }
  if (sort === 'NAME') {
    matches.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }
  return matches;
}

export function buildAppliedFilters({ query, species, category, location, sort }) {
  const items = [];
  if (query.trim()) items.push({ key: 'q', label: `Từ khóa: “${query.trim()}”` });
  if (species !== 'ALL') {
    const found = SPECIES_OPTIONS.find((item) => item.value === species);
    items.push({ key: 'species', label: `Thú cưng: ${found ? found.shortLabel : species}` });
  }
  if (category !== 'ALL') items.push({ key: 'category', label: `Nhóm: ${category}` });
  if (location !== 'ALL') {
    const found = LOCATION_OPTIONS.find((item) => item.value === location);
    items.push({ key: 'location', label: `Địa điểm: ${found ? found.shortLabel : location}` });
  }
  if (sort !== 'DEFAULT') {
    const found = SORT_OPTIONS.find((item) => item.value === sort);
    items.push({ key: 'sort', label: `Sắp xếp: ${found ? found.label : sort}` });
  }
  return items;
}
