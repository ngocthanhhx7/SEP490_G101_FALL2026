const MAX_GROUPS = 6;
const MAX_EXAMPLES = 3;

const discovery = /\b(?:danh muc dich vu|xem cac dich vu|(?:co|gom|ke|liet ke|cung cap|ho tro) (?:nhung |cac |may |bao nhieu )?dich vu|dich vu (?:gi|nao|ben ban|cho meo|cho cho|tai nha|tai cua hang|tai co so))\b/;
const bookingAction = /\b(?:dat lich|dat hen|cach dat|dat dich vu|dat grooming|dat nguoi cham)\b/;
const filterFollowUp = /^(?:(?:con|vay|the) )?(?:(?:cho )?(?:cho|meo|cun)|(?:tai |o )?(?:nha|cua hang|co so))(?: thi sao| duoc khong| co khong| thi the nao)?$/;

function catalogFilters(message) {
  const cat = /\bmeo\b/.test(message);
  const dog = /\b(?:cho cho|cun|cho va meo)\b/.test(message) || /^(?:(?:con|vay|the) )?cho(?: thi sao| duoc khong| co khong)?$/.test(message);
  const home = /\b(?:tai nha|o nha)\b/.test(message) || (filterFollowUp.test(message) && /\bnha\b/.test(message));
  const facility = /\b(?:tai cua hang|o cua hang|tai co so|o co so)\b/.test(message)
    || (filterFollowUp.test(message) && /\b(?:cua hang|co so)\b/.test(message));
  return {
    species: cat === dog ? null : cat ? 'CAT' : 'DOG',
    location: home === facility ? null : home ? 'HOME' : 'FACILITY'
  };
}

export function asksForServiceCatalog(message, previousTopic) {
  if (previousTopic === 'services' && filterFollowUp.test(message)) return true;
  return !bookingAction.test(message) && discovery.test(message);
}

export async function answerServiceCatalog(readCatalog, message) {
  const reply = {
    topic: 'services',
    title: 'Dịch vụ chăm sóc tại PawWorld',
    details: [],
    actions: [{ href: '/services', label: 'Xem danh mục dịch vụ' }]
  };
  let catalog;
  try {
    catalog = await readCatalog?.();
  } catch {
    return { ...reply, text: 'Pô chưa tải được danh mục lúc này. Bạn có thể thử lại hoặc mở trang Dịch vụ.' };
  }
  if (!catalog?.available) {
    return { ...reply, text: 'Pô chưa có danh sách dịch vụ đang công bố để giới thiệu lúc này.' };
  }
  const { species, location } = catalogFilters(message);
  const services = catalog.services.filter(service => (!species || service.species.includes(species))
    && (!location || service.details?.locations?.includes(location)));
  if (!services.length) {
    return { ...reply, text: 'Pô chưa thấy dịch vụ đang công bố phù hợp với lựa chọn này. Bạn có thể xem danh mục để chọn lại.' };
  }
  const groups = new Map();
  for (const { name, details } of services) {
    const category = details?.category || 'Dịch vụ khác';
    const names = groups.get(category) ?? [];
    if (!groups.has(category)) groups.set(category, names);
    if (names.length < MAX_EXAMPLES && !names.includes(name)) names.push(name);
  }
  const list = Array.from(groups, ([label, names]) => ({ label, names })).slice(0, MAX_GROUPS);
  const pet = species === 'CAT' ? ' cho mèo' : species === 'DOG' ? ' cho chó' : '';
  const place = location === 'HOME' ? ' tại nhà' : location === 'FACILITY' ? ' tại cơ sở' : '';
  const text = 'Đây là những dịch vụ PawWorld đang công bố' + pet + place + '.';
  const shown = list.reduce((total, group) => total + group.names.length, 0);
  const note = shown < services.length ? 'Pô liệt kê một số dịch vụ theo nhóm. Bạn có thể mở danh mục để xem đầy đủ.' : undefined;
  return { ...reply, text, serviceGroups: list, note };
}
