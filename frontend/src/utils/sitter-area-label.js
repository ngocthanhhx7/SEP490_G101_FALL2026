const legacyLabels = Object.freeze({
  CITY_HANOI: 'Hà Nội',
  DISTRICT_HAI_BA_TRUNG: 'Khu vực Hai Bà Trưng',
  DISTRICT_HOAN_KIEM: 'Khu vực Hoàn Kiếm',
  DISTRICT_BA_DINH: 'Khu vực Ba Đình',
  DISTRICT_DONG_DA: 'Khu vực Đống Đa',
  DISTRICT_TAY_HO: 'Khu vực Tây Hồ',
  DISTRICT_CAU_GIAY: 'Khu vực Cầu Giấy',
  DISTRICT_THANH_XUAN: 'Khu vực Thanh Xuân',
  DISTRICT_HOANG_MAI: 'Khu vực Hoàng Mai',
  DISTRICT_LONG_BIEN: 'Khu vực Long Biên',
  DISTRICT_HA_DONG: 'Khu vực Hà Đông',
  DISTRICT_NAM_TU_LIEM: 'Khu vực Nam Từ Liêm',
  DISTRICT_BAC_TU_LIEM: 'Khu vực Bắc Từ Liêm',
  DISTRICT_GIA_LAM: 'Khu vực Gia Lâm',
  DISTRICT_DONG_ANH: 'Khu vực Đông Anh',
  DISTRICT_THANH_TRI: 'Khu vực Thanh Trì',
  DISTRICT_HOAI_DUC: 'Khu vực Hoài Đức',
  DISTRICT_SOC_SON: 'Khu vực Sóc Sơn',
  DISTRICT_THANH_OAI: 'Khu vực Thanh Oai',
  DISTRICT_DAN_PHUONG: 'Khu vực Đan Phượng',
  DISTRICT_THACH_THAT: 'Khu vực Thạch Thất',
  DISTRICT_SON_TAY: 'Khu vực Sơn Tây'
});

const areaCodePattern = /^(?:COMMUNE|WARD|PROVINCE|DISTRICT|CITY)_/i;

export function profileAreaLabels(values) {
  return values.map(value => areaCodePattern.test(value?.trim())
    ? sitterAreaLabel({ areaCode: value.trim() }) : value);
}

export function sitterAreaLabel({ areaLabel, areaCode }) {
  const label = areaLabel?.trim();
  if (label && label !== areaCode && !areaCodePattern.test(label)) return label;
  return (Object.hasOwn(legacyLabels, areaCode) && legacyLabels[areaCode]) || 'Chưa rõ khu vực';
}

export function managementAreaLabel(code, label, archivedAreas) {
  if (label) return sitterAreaLabel({ areaCode: code, areaLabel: label });
  const archived = archivedAreas?.find(area => area.code === code);
  const name = sitterAreaLabel({ areaCode: code, areaLabel: archived?.label });
  return archived ? `${name} (đã ngừng nhận việc)` : name;
}
