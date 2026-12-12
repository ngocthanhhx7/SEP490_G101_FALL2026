import { MSG01 } from '../constants/common-messages.js';
import { vaccinationRows } from './pet-vaccinations.js';

export const PET_CONFIRM_REQUIRED_MESSAGE = 'Vui lòng xác nhận đã kiểm tra thông tin và nhu cầu chăm sóc trước khi lưu hồ sơ.';
export const VACCINATION_DATE_IN_FUTURE_MESSAGE = 'Ngày tiêm không được sau ngày hôm nay.';
export const VACCINATION_DATE_INVALID_MESSAGE = 'Ngày tiêm không hợp lệ.';

const VIETNAM_DATE_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

export function vietnamTodayDate(now = Date.now()) {
  const parts = Object.fromEntries(
    VIETNAM_DATE_PARTS.formatToParts(new Date(now)).map(part => [part.type, part.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function validateVaccinationDate(value, now = Date.now()) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) {
    return VACCINATION_DATE_INVALID_MESSAGE;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    return VACCINATION_DATE_INVALID_MESSAGE;
  }
  if (value > vietnamTodayDate(now)) return VACCINATION_DATE_IN_FUTURE_MESSAGE;
  return '';
}
export const PET_CARE_LABELS = Object.freeze({ feeding: 'Thức ăn, lượng và giờ cho ăn', handling: 'Thói quen, cách tiếp cận và điều cần tránh',
  careRequirements: 'Yêu cầu chăm sóc',
  health: 'Tình trạng sức khỏe', allergies: 'Dị ứng', medication: 'Thuốc và hướng dẫn của bác sĩ thú y',
  vaccination: 'Vaccine và ngày tiêm', emergencyContact: 'Liên hệ khẩn cấp (tên, số điện thoại, quan hệ)',
  veterinaryContact: 'Phòng khám thú y (tên, số điện thoại, địa chỉ)' });
export const PET_CARE_GROUPS = Object.freeze([
  { title: 'Chăm sóc hằng ngày', hint: 'Thức ăn, thói quen và yêu cầu chăm sóc giúp buổi chăm sóc dễ dàng hơn.', fields: ['feeding', 'handling', 'careRequirements'] },
  { title: 'Sức khỏe và lưu ý an toàn', hint: 'Chỉ ghi thông tin bạn biết. Chưa biết không đồng nghĩa với không có dị ứng hoặc rủi ro.', fields: ['health', 'allergies', 'medication', 'vaccination'] },
  { title: 'Liên hệ khi cần hỗ trợ', hint: 'Thông tin riêng tư phục vụ buổi chăm sóc và tình huống khẩn cấp.', fields: ['emergencyContact', 'veterinaryContact'] }
]);
export const PET_VACCINATION_STATUS_LABELS = Object.freeze({
  UNKNOWN: 'Không rõ',
  COMPLETE: 'Đủ mũi',
  NOT_COMPLETE: 'Chưa đủ mũi'
});
export const petVaccinationStatusLabel = value => PET_VACCINATION_STATUS_LABELS[value] ?? PET_VACCINATION_STATUS_LABELS.UNKNOWN;
export function formatVaccinationDate(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : 'Chưa cung cấp';
}
export const petCareStatus = value => value?.status === 'KNOWN' ? value.value : value?.status === 'UNKNOWN' ? 'Chưa biết' : 'Chưa cung cấp';
export function validateCustomerPetFields(draft, { fields = ['name', 'breedCode', 'weightKg', 'ageMonths', 'lastVaccinationDate'], careFields = [], minAgeMonths = 1, now = Date.now() } = {}) {
  const errors = {};
  if (fields.includes('name') && !String(draft?.name ?? '').trim()) errors.name = MSG01;
  if (fields.includes('breedCode') && !String(draft?.breedCode ?? '').trim()) errors.breedCode = MSG01;
  if (fields.includes('weightKg')) {
    const rawWeight = draft?.weightKg;
    if (rawWeight === '' || rawWeight === null || rawWeight === undefined || !String(rawWeight).trim()) {
      errors.weightKg = MSG01;
    } else {
      const weight = Number(rawWeight);
      if (!Number.isFinite(weight) || weight < 0.1 || weight > 150) {
        errors.weightKg = 'Nhập cân nặng từ 0,1 đến 150 kg.';
      }
    }
  }
  if (fields.includes('ageMonths')) {
    const rawAge = draft?.ageMonths;
    if (rawAge !== '' && rawAge !== null && rawAge !== undefined) {
      const age = Number(rawAge);
      if (!Number.isInteger(age) || age < minAgeMonths || age > 600) {
        errors.ageMonths = 'Tuổi ước tính phải ít nhất 1 tháng và không vượt quá 600 tháng.';
      }
    }
  }
  if (fields.includes('lastVaccinationDate')) {
    const dateError = validateVaccinationDate(draft?.lastVaccinationDate, now);
    if (dateError) errors.lastVaccinationDate = dateError;
  }
  for (const key of careFields) {
    const entry = draft?.careProfile?.[key];
    if (entry?.status !== 'KNOWN') continue;
    const text = String(entry.value ?? '');
    if (!text.trim()) errors[key] = MSG01;
    else if (text.length > 2000) {
      errors[key] = key === 'vaccination' ? 'Thông tin vaccine tối đa 2.000 ký tự.' : 'Tối đa 2.000 ký tự.';
    } else if (key === 'vaccination') {
      const rowError = vaccinationRows(text)
        .map(row => validateVaccinationDate(row.date, now))
        .find(Boolean);
      if (rowError) errors[key] = rowError;
    }
  }
  return errors;
}
export function newCustomerPet(row) {
  const careProfile = Object.fromEntries(Object.keys(PET_CARE_LABELS).map(key => [key, { status: 'NOT_PROVIDED', value: '' }]));
  return {
    name: '', species: 'DOG', breedCode: '', weightKg: '', ageMonths: '', sex: 'UNKNOWN',
    vaccinationStatus: 'UNKNOWN', lastVaccinationDate: '', traits: [], ...row,
    ageMonths: row?.ageMonths ?? '',
    vaccinationStatus: row?.vaccinationStatus ?? 'UNKNOWN',
    lastVaccinationDate: row?.lastVaccinationDate ?? '',
    careProfile: { ...careProfile, ...row?.careProfile },
    careNeedsConfirmed: false
  };
}
export function customerPetBody(draft, version) {
  return { name: draft.name.trim(), species: draft.species, breedCode: draft.breedCode, weightKg: Number(draft.weightKg),
    ...(draft.ageMonths !== '' ? { ageMonths: Number(draft.ageMonths) } : {}), sex: draft.sex,
    vaccinationStatus: draft.vaccinationStatus || 'UNKNOWN',
    lastVaccinationDate: draft.lastVaccinationDate ? String(draft.lastVaccinationDate).trim() : null,
    traits: draft.traits, careNeedsConfirmed: draft.careNeedsConfirmed,
    careProfile: Object.fromEntries(Object.keys(PET_CARE_LABELS).map(key => { const field = draft.careProfile[key]; return [key, field.status === 'KNOWN' ? field : { status: field.status }]; })),
    ...(version !== undefined ? { expectedVersion: version } : {}) };
}
