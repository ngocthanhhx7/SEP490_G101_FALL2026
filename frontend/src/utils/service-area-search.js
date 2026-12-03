// Preserve Vietnamese accents: "á" is not "a", "à", "ả", "ã" or "ạ".
// NFC allows visually identical composed/decomposed Unicode input to match.
function normalizeSearchText(value) {
  return (value ?? '').normalize('NFC').toLocaleLowerCase('vi').trim();
}

export function filterServiceAreas(areas, search) {
  const terms = normalizeSearchText(search).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return areas;

  // All entered terms must be present literally in the area name. The order
  // may differ, but we do not strip accents or guess misspelled characters.
  return areas.filter(area => {
    const name = normalizeSearchText(area.name);
    return terms.every(term => name.includes(term));
  });
}
