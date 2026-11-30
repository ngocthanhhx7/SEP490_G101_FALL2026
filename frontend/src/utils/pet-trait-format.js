export function petTraitLabel(code, catalog) {
  return catalog?.find(trait => trait.code === code)?.label || 'Đặc điểm chưa có nhãn';
}
