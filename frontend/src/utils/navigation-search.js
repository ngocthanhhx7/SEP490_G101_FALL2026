function normalizePath(value) {
  if (typeof value !== 'string' || !value.trim()) return '/';
  const cleaned = value.split(/[?#]/)[0].trim();
  if (!cleaned || cleaned === '/') return '/';
  return cleaned.replace(/\/+$/, '') || '/';
}

export function normalizeSearchText(value) {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/[đĐ]/gu, 'd')
    .toLocaleLowerCase('en')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function isValidNavigationItem(item) {
  return Boolean(
    item
    && typeof item.label === 'string'
    && item.label.trim().length > 0
    && typeof item.to === 'string'
    && item.to.trim().length > 0
  );
}

export function isNavigationItemActive(item, pathname) {
  if (!isValidNavigationItem(item)) return false;
  const currentPath = normalizePath(pathname);
  const targetPath = normalizePath(item.to);
  if (item.end !== false) return currentPath === targetPath;
  return currentPath === targetPath || currentPath.startsWith(`${targetPath}/`);
}

export function matchesNavigationItem(item, rawQuery) {
  if (!isValidNavigationItem(item)) return false;
  const query = normalizeSearchText(rawQuery);
  if (!query) return true;
  const keywords = Array.isArray(item.keywords) ? item.keywords : [];
  const haystack = [item.label, item.group, item.to, ...keywords]
    .map(normalizeSearchText)
    .filter(Boolean)
    .join(' ');
  if (haystack.includes(query)) return true;
  const tokens = query.split(' ').filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => haystack.includes(token));
}

export function filterNavigationItems(items, rawQuery) {
  if (!Array.isArray(items)) return [];
  const valid = items.filter(isValidNavigationItem);
  const query = normalizeSearchText(rawQuery);
  if (!query) return valid;
  return valid.filter((item) => matchesNavigationItem(item, query));
}

export function groupNavigationItems(items) {
  const valid = Array.isArray(items) ? items.filter(isValidNavigationItem) : [];
  const standaloneItems = [];
  const groups = [];
  const groupIndexById = new Map();

  for (const item of valid) {
    if (item.standalone === true) {
      standaloneItems.push(item);
      continue;
    }
    const label = typeof item.group === 'string' && item.group.trim() ? item.group.trim() : 'Điều hướng';
    const id = typeof item.groupId === 'string' && item.groupId.trim() ? item.groupId.trim() : label;
    if (!groupIndexById.has(id)) {
      groupIndexById.set(id, groups.length);
      groups.push({
        id,
        label,
        icon: item.groupIcon || null,
        items: [],
      });
    }
    const targetGroup = groups[groupIndexById.get(id)];
    if (!targetGroup.icon && item.groupIcon) targetGroup.icon = item.groupIcon;
    targetGroup.items.push(item);
  }

  return { standaloneItems, groups };
}

export function findActiveGroupId(groups, pathname) {
  if (!Array.isArray(groups)) return null;
  const match = groups.find((group) =>
    Array.isArray(group?.items) && group.items.some((item) => isNavigationItemActive(item, pathname))
  );
  return match?.id ?? null;
}
