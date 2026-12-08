const labels = {
  SITTER_NOT_ELIGIBLE: 'Tài khoản hoặc trạng thái nhân viên chưa hoạt động',
  SERVICE_CAPABILITY_REQUIRED: 'Chưa có năng lực dịch vụ đã xác minh',
  PET_CAPABILITY_MISMATCH: 'Năng lực chưa đáp ứng thú cưng',
  CONTRACT_REQUIRED: 'Hợp đồng chưa bao phủ ca',
  OUTSIDE_WORKING_HOURS: 'Ngoài lịch làm việc đã đăng ký',
  WORK_AREA_MISMATCH: 'Ngoài khu vực đã đăng ký',
  DAY_ORIGIN_MISSING: 'Chưa khai báo điểm xuất phát trong ngày',
  TRAVEL_REVIEW_REQUIRED: 'Chưa xác minh được tuyến đường',
  TRAVEL_TIME_CONFLICT: 'Không đủ thời gian di chuyển',
  DAY_OFF: 'Đã đăng ký nghỉ',
  SLOT_UNAVAILABLE: 'Trùng lịch đã nhận',
  CONFIRMED_VISIT_CONFLICT: 'Trùng lịch đã nhận',
  CONTRACT_HOURS_EXCEEDED: 'Vượt giờ làm việc cho phép',
  SHIFT_REVIEW_REQUIRED: 'Lịch đã qua hoặc ca vượt 8 giờ',
  NO_ELIGIBLE_SITTER: 'Chưa có người chăm sóc đủ điều kiện nhận ca',
  INSUFFICIENT_DISPATCH_CANDIDATES: 'Chưa đủ 5 người phù hợp để gửi đợt mời tự động',
  DIRECTED_SCHEDULE_REVIEW_REQUIRED: 'Người được khách chỉ định chưa đáp ứng điều kiện ca hiện tại',
  STAFF_REVIEW_REQUIRED: 'Cần điều phối viên kiểm tra và chọn người chăm sóc'
};
export const dispatchReason = code => labels[code] ?? 'Cần kiểm tra điều kiện nhận ca';

const UNAVAILABLE_REASONS = {
  ...labels,
  ROUTE_UNAVAILABLE: 'Chưa xác minh được tuyến đường di chuyển giữa các điểm',
  ROUTING_UNAVAILABLE: 'Dịch vụ định tuyến OSRM hiện chưa phản hồi tuyến đường hợp lệ',
  ROUTING_LIMIT: 'Số điểm tọa độ trong ngày vượt giới hạn truy vấn tuyến đường (tối đa 50)',
  TRAVEL_LEG_TOO_LONG: 'Thời gian di chuyển chặng vượt ngưỡng tối đa 45 phút',
  DAILY_CAPACITY: 'Tổng thời gian bận hoặc phục vụ vượt định mức trong ngày',
  BREAK_REQUIRED: 'Lịch liên tục quá 4 giờ cần tối thiểu 30 phút nghỉ giữa ca',
  OUTSIDE_DAY_BOUNDS: 'Giờ buổi nằm ngoài khoảng thời gian sẵn sàng trong ngày đã khai báo',
  DAY_BOUNDS_INVALID: 'Mốc sẵn sàng trong ngày không nằm trọn trong khung giờ làm việc đã đăng ký',
  SCHEDULE_COMPLEXITY_LIMIT: 'Lịch ngày có hơn 20 khối thời gian nên cần nhân viên rà soát trực tiếp',
  SCHEDULE_DATA_INVALID: 'Dữ liệu khối lịch trong ngày chưa hợp lệ để chèn tự động',
  VISIT_CONFLICT: 'Trùng với khối lịch đã xác nhận trong ngày',
  MATCHING_PROFILE_MISSING: 'Chưa đủ hồ sơ ghép cặp hoạt động hoặc hợp đồng đang hiệu lực để chấm điểm',
  MATCHING_SEARCH_LIMIT: 'Số hồ sơ khu vực vượt giới hạn tìm kiếm 200 ứng viên',
  VISIT_CONTEXT_INCOMPLETE: 'Buổi chăm sóc thiếu tọa độ ghim hoặc thông tin thú cưng để tính tuyến và độ phù hợp',
  STATISTICS_LIMIT: 'Số liệu lịch sử chăm sóc vượt giới hạn truy vấn',
  STATISTICS_INVALID: 'Thiếu dữ liệu thống kê đã đối soát hợp lệ để chấm điểm',
  RANKING_POLICY_UNAVAILABLE: 'Chưa có phiên bản chính sách trọng số xếp hạng đang hiệu lực',
  RANKER_TIMEOUT: 'Bộ chấm điểm quá thời gian phản hồi 3 giây nên chuyển sang danh sách dự phòng theo tải tuần',
  RANKER_UNAVAILABLE: 'Bộ chấm điểm tạm thời không khả dụng nên chuyển sang thứ tự dự phòng',
  RANKER_INVALID_OUTPUT: 'Kết quả trả về từ bộ chấm điểm không khớp tập ứng viên hợp lệ nên dùng thứ tự dự phòng',
  RANKER_NOT_CONFIGURED: 'Môi trường hiện tại chưa bật bộ chấm điểm gợi ý (chế độ chỉ định theo điều kiện và tải tuần)',
  RANKER_SCORES_UNAVAILABLE: 'Bộ xếp hạng chỉ trả thứ tự, chưa trả bảng điểm thành phần chi tiết'
};

export const unavailableReasonLabel = code => UNAVAILABLE_REASONS[code] ?? 'Không đủ dữ liệu xác minh để tính điểm';

export const RANKING_STATUS_LABELS = Object.freeze({
  SCORED: 'Đã tính điểm',
  PARTIAL: 'Tính điểm một phần',
  UNAVAILABLE: 'Chưa tính được điểm',
  FALLBACK: 'Chế độ dự phòng',
  NOT_EVALUATED: 'Chưa chấm điểm'
});

export const CONFIDENCE_LABELS = Object.freeze({
  ESTABLISHED: 'Đủ dữ liệu lịch sử',
  LIMITED_HISTORY: 'Ít dữ liệu lịch sử'
});

export const MODE_LABELS = Object.freeze({
  AUTOMATIC: 'Tự động',
  MANUAL: 'Chỉ định thủ công',
  REPLACEMENT: 'Đề xuất người thay thế'
});

export const ACTION_LABELS = Object.freeze({
  DIRECT_ASSIGN: 'Giao buổi trực tiếp',
  INVITE: 'Gửi lời mời',
  PROPOSE_REPLACEMENT: 'Đề xuất đổi người cho khách'
});

export const EMPLOYMENT_LABELS = Object.freeze({
  FULL_TIME: 'Toàn thời gian',
  PART_TIME: 'Bán thời gian'
});

export const FACTOR_METADATA = Object.freeze({
  fit: {
    key: 'fit',
    label: 'Phù hợp dịch vụ & thú cưng',
    shortLabel: 'Phù hợp dịch vụ',
    formula: '((20 × min(1, lượt cùng dịch vụ & loài / 20) + 10 × min(1, lượt chăm thú cưng ít quen nhất / 5)) / 30) × trọng số'
  },
  travel: {
    key: 'travel',
    label: 'Di chuyển bổ sung',
    shortLabel: 'Di chuyển',
    formula: 'max(0, 1 − phút di chuyển & đệm tăng thêm / 60) × trọng số'
  },
  quality: {
    key: 'quality',
    label: 'Chất lượng đánh giá',
    shortLabel: 'Chất lượng',
    formula: '((điểm làm mượt (45 + tổng sao) / (10 + số lượt đánh giá) − 1) / 4) × trọng số'
  },
  reliability: {
    key: 'reliability',
    label: 'Độ tin cậy vận hành',
    shortLabel: 'Độ tin cậy',
    formula: '(0,6 × (19 + hoàn thành) / (20 + hoàn thành + lỗi) + 0,4 × (9 + đúng giờ) / (10 + đúng giờ + trễ)) × trọng số'
  },
  workload: {
    key: 'workload',
    label: 'Khối lượng công việc',
    shortLabel: 'Khối lượng việc',
    formula: 'max(0, 1 − tổng phút bận trong ngày sau chèn / 480) × trọng số'
  }
});

const scoreFormatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const decimalFormatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

export function formatScore(value) {
  if (value === null || value === undefined || value === '') return 'Chưa tính được';
  const numeric = Number(value);
  return Number.isFinite(numeric) ? scoreFormatter.format(numeric) : 'Chưa tính được';
}

export function formatDecimal(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? decimalFormatter.format(numeric) : '—';
}

export function employmentLabel(item) {
  return EMPLOYMENT_LABELS[item?.employmentType] ?? 'Hợp đồng cần kiểm tra';
}

export function dispatchActionLabel(item, hasRequestedSitter = false) {
  if (item?.eligibility?.action && ACTION_LABELS[item.eligibility.action]) {
    return ACTION_LABELS[item.eligibility.action];
  }
  if (hasRequestedSitter && item?.eligibility?.mode === 'REPLACEMENT' && !item?.canAssignDirectly && item?.eligibility?.action !== 'INVITE') {
    return ACTION_LABELS.PROPOSE_REPLACEMENT;
  }
  return item?.canAssignDirectly ? ACTION_LABELS.DIRECT_ASSIGN : ACTION_LABELS.INVITE;
}

export function formatFactorInputs(key, inputs) {
  if (!inputs) return [];
  const winExp = inputs.windows?.experienceDays ?? 180;
  const winRel = inputs.windows?.reliabilityDays ?? 90;
  switch (key) {
    case 'fit': {
      const petCounts = Array.isArray(inputs.petHistoryCounts) && inputs.petHistoryCounts.length
        ? inputs.petHistoryCounts.join(', ')
        : String(inputs.minPetHistoryCount ?? 0);
      return [
        `Lượt hoàn thành cùng dịch vụ và loài (${winExp} ngày): ${inputs.similarVisits ?? 0}`,
        `Lượt từng chăm các thú cưng trong buổi: [${petCounts}] (nhỏ nhất: ${inputs.minPetHistoryCount ?? 0})`
      ];
    }
    case 'travel':
      return [
        `Thời gian di chuyển và đệm tăng thêm: ${inputs.extraTravelMinutes ?? 0} phút`,
        'Tính từ tuyến đường xác minh (không dùng khoảng cách đường chim bay)'
      ];
    case 'quality': {
      if ((inputs.ratingCount ?? 0) === 0) {
        return [
          'Số lượt đánh giá công khai (180 ngày): 0 lượt (chưa hiển thị sao công khai)',
          'Công thức nội bộ dùng prior làm mượt 4,5 / 10 lượt giả định để người mới không bị phạt 0 điểm; prior không phải rating công khai.'
        ];
      }
      const avg = inputs.publicRating !== null && inputs.publicRating !== undefined
        ? `${formatDecimal(inputs.publicRating)} sao`
        : '—';
      return [
        `Đánh giá trung bình (${winExp} ngày): ${avg} từ ${inputs.ratingCount} lượt đã xác minh`,
        `Tổng điểm sao: ${formatDecimal(inputs.ratingSum ?? 0)}`
      ];
    }
    case 'reliability':
      return [
        `Trong ${winRel} ngày: ${inputs.completed ?? 0} buổi hoàn thành · ${inputs.faults ?? 0} lỗi do sitter`,
        `Đúng giờ: ${inputs.onTime ?? 0} · Trễ: ${inputs.late ?? 0}`
      ];
    case 'workload':
      return [
        `Tổng phút bận trong ngày sau khi chèn buổi: ${inputs.busyMinutes ?? 0} / 480 phút`,
        'Bao gồm thời gian phục vụ, di chuyển, đệm, chờ và nghỉ theo lịch trong ngày'
      ];
    default:
      return [];
  }
}

export function simulateWeightedScores(candidates, customWeights) {
  const keys = Object.keys(FACTOR_METADATA);
  const totalWeight = keys.reduce((sum, key) => sum + (Number(customWeights?.[key]) || 0), 0);
  const validTotal = Math.abs(totalWeight - 100) < 1e-6 && keys.every(key => Number.isFinite(Number(customWeights?.[key])) && Number(customWeights[key]) >= 0);
  const scoredRows = [];
  for (const item of candidates ?? []) {
    const ranking = item.ranking;
    if (ranking?.status !== 'SCORED' || !Array.isArray(ranking.breakdown) || ranking.breakdown.length !== keys.length) {
      scoredRows.push({
        sitterId: item.sitterId,
        displayName: item.displayName,
        status: ranking?.status ?? 'NOT_EVALUATED',
        unavailableReason: ranking?.unavailableReason ?? null,
        originalScore: ranking?.score ?? null,
        originalRank: ranking?.rank ?? null,
        simulatedScore: null,
        simulatedRank: null
      });
      continue;
    }
    const raw = validTotal
      ? ranking.breakdown.reduce((sum, factor) => {
        const w = Number(customWeights[factor.key]) || 0;
        const norm = Number(factor.normalized);
        return sum + (Number.isFinite(norm) ? norm * w : 0);
      }, 0)
      : null;
    scoredRows.push({
      sitterId: item.sitterId,
      displayName: item.displayName,
      status: 'SCORED',
      unavailableReason: null,
      originalScore: ranking.score,
      originalRank: ranking.rank,
      rawSimulated: raw,
      simulatedScore: raw !== null ? Math.round(raw * 10) / 10 : null,
      simulatedRank: null
    });
  }
  if (validTotal) {
    const rankable = scoredRows
      .filter(row => row.simulatedScore !== null)
      .sort((a, b) => (b.rawSimulated - a.rawSimulated) || (a.originalRank ?? 999) - (b.originalRank ?? 999));
    let prevRaw = null;
    let prevRank = 1;
    rankable.forEach((row, index) => {
      const rank = prevRaw !== null && Math.abs(row.rawSimulated - prevRaw) < 1e-9 ? prevRank : index + 1;
      prevRaw = row.rawSimulated;
      prevRank = rank;
      row.simulatedRank = rank;
    });
    scoredRows.sort((a, b) => {
      if (a.simulatedRank !== null && b.simulatedRank !== null) {
        return a.simulatedRank - b.simulatedRank || (a.originalRank ?? 999) - (b.originalRank ?? 999);
      }
      if (a.simulatedRank !== null) return -1;
      if (b.simulatedRank !== null) return 1;
      return 0;
    });
  }
  return { totalWeight, validTotal, items: scoredRows };
}

export function formatSafeTime(formatter, value, fallback = '') {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : formatter.format(date);
}
