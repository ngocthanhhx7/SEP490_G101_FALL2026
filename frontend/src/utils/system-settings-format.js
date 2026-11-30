const EPSILON_SCALE = 16;

function sameNumber(left, right) {
  return Math.abs(left - right) <= Number.EPSILON * Math.max(1, left, right) * EPSILON_SCALE;
}

/** Formats a Date into the YYYY-MM-DDTHH:mm string expected by datetime-local inputs. */
export function formatLocalDateTimeInput(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** Formats an ISO timestamp for Vietnam operational display. */
export function formatVietnamDateTime(value) {
  if (!value) return 'Chưa xác định';
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Chưa xác định';
  return date.toLocaleString('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

/** Formats an integer VND amount using Vietnamese thousand separators. */
export function formatVnd(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return `${num.toLocaleString('vi-VN')} VND`;
}

/** Normalizes pickup distance tiers for controlled form editing. */
export function normalizePickupTiers(tiers) {
  if (!Array.isArray(tiers) || tiers.length === 0) {
    return [{ fromKm: '0', toKm: '', feeVnd: '' }];
  }
  return tiers.map(tier => ({
    fromKm: tier?.fromKm !== undefined && tier?.fromKm !== null ? String(tier.fromKm) : '',
    toKm: tier?.toKm !== undefined && tier?.toKm !== null ? String(tier.toKm) : '',
    feeVnd: tier?.feeVnd !== undefined && tier?.feeVnd !== null ? String(tier.feeVnd) : ''
  }));
}

/** Updates a pickup tier field and keeps adjacent boundaries synchronized. */
export function updatePickupTierField(tiers, index, field, value) {
  return tiers.map((tier, rowIndex) => {
    if (rowIndex === index) {
      if (field === 'fromKm' && index === 0) return { ...tier, fromKm: '0' };
      return { ...tier, [field]: value };
    }
    if (field === 'toKm' && rowIndex === index + 1) {
      return { ...tier, fromKm: value };
    }
    return tier;
  });
}

/** Removes a tier row and stitches neighboring boundaries to keep continuity. */
export function removePickupTierRow(tiers, index) {
  if (!Array.isArray(tiers) || tiers.length <= 1) return tiers;
  const next = tiers.filter((_, rowIndex) => rowIndex !== index).map(tier => ({ ...tier }));
  if (next.length === 0) return [{ fromKm: '0', toKm: '', feeVnd: '' }];
  next[0].fromKm = '0';
  if (index > 0 && index < next.length) {
    next[index].fromKm = next[index - 1].toKm;
  }
  return next;
}

/** Appends a new empty pickup tier starting from the last tier's upper bound. */
export function appendPickupTierRow(tiers) {
  const lastTo = tiers.at(-1)?.toKm ?? '';
  return [
    ...tiers,
    {
      fromKm: String(lastTo).trim() === '' ? '' : String(lastTo),
      toKm: '',
      feeVnd: ''
    }
  ];
}

/** Validates pickup distance tiers and returns row-level and summary feedback. */
export function validatePickupTiers(tiers) {
  if (!Array.isArray(tiers) || tiers.length === 0) {
    return {
      valid: false,
      maxKm: null,
      message: 'Cần ít nhất 1 bậc khoảng cách đón thú.',
      rowErrors: {}
    };
  }
  if (tiers.length > 100) {
    return {
      valid: false,
      maxKm: null,
      message: 'Tối đa 100 bậc khoảng cách.',
      rowErrors: {}
    };
  }

  const rowErrors = {};
  let firstMessage = '';
  let previousTo = 0;
  let lastValidTo = null;

  const setErr = (rowIndex, field, message) => {
    rowErrors[rowIndex] = { ...rowErrors[rowIndex], [field]: message };
    if (!firstMessage) firstMessage = message;
  };

  tiers.forEach((tier, index) => {
    const label = `Bậc ${index + 1}`;
    const rawFrom = String(tier?.fromKm ?? '').trim();
    const rawTo = String(tier?.toKm ?? '').trim();
    const rawFee = String(tier?.feeVnd ?? '').trim();

    const fromKm = rawFrom === '' ? NaN : Number(rawFrom);
    const toKm = rawTo === '' ? NaN : Number(rawTo);
    const feeVnd = rawFee === '' ? NaN : Number(rawFee);

    if (!Number.isFinite(fromKm) || fromKm < 0) {
      setErr(index, 'fromKm', `${label}: điểm bắt đầu (km) phải là số không âm.`);
    } else if (index === 0 && fromKm !== 0) {
      setErr(index, 'fromKm', `${label}: khoảng cách bắt đầu phải từ 0 km.`);
    } else if (index > 0 && Number.isFinite(previousTo) && !sameNumber(fromKm, previousTo)) {
      setErr(index, 'fromKm', `${label}: "Từ (km)" phải nối liền với mốc ${previousTo} km của bậc trước.`);
    }

    if (!Number.isFinite(toKm) || toKm <= 0) {
      setErr(index, 'toKm', `${label}: "Đến (km)" phải lớn hơn 0.`);
    } else if (Number.isFinite(fromKm) && toKm <= fromKm) {
      setErr(index, 'toKm', `${label}: "Đến (km)" phải lớn hơn "Từ (km)".`);
    }

    if (!Number.isSafeInteger(feeVnd) || feeVnd < 0) {
      setErr(index, 'feeVnd', `${label}: phí đón phải là số nguyên VND không âm.`);
    }

    previousTo = toKm;
    if (Number.isFinite(toKm) && toKm > 0) {
      lastValidTo = toKm;
    }
  });

  const valid = Object.keys(rowErrors).length === 0 && lastValidTo !== null;
  return {
    valid,
    maxKm: lastValidTo,
    message: valid ? 'Các bậc khoảng cách hợp lệ.' : (firstMessage || 'Kiểm tra lại các bậc khoảng cách.'),
    rowErrors
  };
}

/** Validates faulty product report window input (integer 1..365 days). */
export function validateFaultyDaysInput(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    return { valid: false, error: 'Vui lòng nhập số nguyên lớn hơn 0.' };
  }
  const days = Number(trimmed);
  if (!Number.isSafeInteger(days) || days < 1) {
    return { valid: false, error: 'Vui lòng nhập số nguyên lớn hơn 0.' };
  }
  if (days > 365) {
    return { valid: false, error: 'Vui lòng nhập số nguyên từ 1 đến 365.' };
  }
  return { valid: true, days, error: '' };
}

/** Merges catalog visibility, faulty-days, and pickup fee revisions newest-first. */
export function mergeSettingsHistory({
  catalogHistory = [],
  faultyDaysHistory = [],
  pickupVersions = []
} = {}) {
  const items = [];

  for (const row of catalogHistory) {
    if (!row || !Number.isSafeInteger(row.version) || row.version < 1) continue;
    items.push({
      id: `catalog-${row.version}`,
      category: 'catalog',
      categoryLabel: 'Hiển thị dịch vụ',
      version: row.version,
      title: row.enabled ? 'Đã bật danh mục' : 'Đã tắt danh mục',
      summary: row.enabled
        ? 'Cho phép hiển thị danh mục và nhận booking mới'
        : 'Ẩn danh mục và chặn booking mới',
      reason: row.reason,
      effectiveAt: row.effectiveAt,
      recordedAt: row.recordedAt ?? row.effectiveAt,
      changedBy: row.changedBy
    });
  }

  for (const row of faultyDaysHistory) {
    if (!row || !Number.isSafeInteger(row.version) || row.version < 1) continue;
    items.push({
      id: `faulty-days-${row.version}`,
      category: 'faulty-days',
      categoryLabel: 'Báo sản phẩm lỗi',
      version: row.version,
      title: `Thời hạn báo lỗi: ${row.days} ngày`,
      summary: `Áp dụng ${row.days} ngày kể từ ngày giao hàng hoặc nhận tại cửa hàng`,
      reason: row.reason,
      effectiveAt: row.effectiveAt,
      recordedAt: row.recordedAt ?? row.effectiveAt,
      changedBy: row.changedBy
    });
  }

  for (const row of pickupVersions) {
    if (!row || !Number.isSafeInteger(row.version) || row.version < 1) continue;
    const tierText = Array.isArray(row.tiers)
      ? row.tiers.map(tier => `${tier.fromKm}–${tier.toKm} km: ${formatVnd(tier.feeVnd)}`).join(' · ')
      : '';
    items.push({
      id: `pickup-${row.version}`,
      category: 'pickup',
      categoryLabel: 'Phí đón thú',
      version: row.version,
      title: `Phí đón thú (tối đa ${row.maxKm} km)`,
      summary: tierText,
      reason: row.reason,
      effectiveAt: row.effectiveAt,
      recordedAt: row.recordedAt ?? row.effectiveAt,
      changedBy: row.changedBy
    });
  }

  return items.sort((left, right) => {
    const rightTime = Date.parse(right.recordedAt || right.effectiveAt) || 0;
    const leftTime = Date.parse(left.recordedAt || left.effectiveAt) || 0;
    if (rightTime !== leftTime) return rightTime - leftTime;
    return (right.version ?? 0) - (left.version ?? 0);
  });
}

/** Maps API and network errors into actionable Vietnamese system-settings messages. */
export function mapSystemSettingsError(error) {
  if (error?.status === 401) return 'Phiên làm việc đã hết hạn. Đăng nhập lại rồi thử tiếp.';
  if (error?.status === 403) return 'Chỉ quản trị viên được thay đổi cấu hình.';
  if (error?.status === 409) {
    if (error?.reasonCode === 'EFFECTIVE_TIME_CONFLICT') {
      return 'Đã tồn tại phiên bản cho thời điểm hiệu lực này. Vui lòng chọn thời điểm khác.';
    }
    return 'Cấu hình vừa được thay đổi ở nơi khác. Tải lại trước khi tiếp tục.';
  }
  if (error?.status === 422) {
    return error?.fieldErrors?.days || 'Kiểm tra lại trạng thái, thời điểm hiệu lực và lý do.';
  }
  if (error?.status === 503 || error?.code === 'SYSTEM_SETTING_STORAGE_NOT_READY') {
    return 'Kho lưu trữ cấu hình chưa sẵn sàng cho loại thiết lập này. Vui lòng liên hệ người vận hành.';
  }
  if (error?.code === 'TIMEOUT' || error?.code === 'NETWORK_ERROR') {
    return 'Chưa nhận được xác nhận. Tải lại để kiểm tra trạng thái.';
  }
  return 'Không thể hoàn tất yêu cầu. Hãy tải lại và thử lại sau.';
}
