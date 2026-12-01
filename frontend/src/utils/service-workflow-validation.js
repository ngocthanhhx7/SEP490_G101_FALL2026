export const WORKFLOW_PHASES = ['CHECK_IN', 'EXECUTION', 'CHECK_OUT'];

export const PHASE_LABELS = {
  CHECK_IN: 'Tiếp nhận',
  EXECUTION: 'Thực hiện',
  CHECK_OUT: 'Bàn giao'
};

export const SCOPE_LABELS = {
  PER_PET: 'Từng thú cưng',
  PER_VISIT: 'Chung cả ca'
};

export const INPUT_TYPE_LABELS = {
  CONFIRMATION: 'Xác nhận',
  PHOTO: 'Ảnh',
  NOTE: 'Ghi chú',
  CHECKLIST: 'Danh sách việc',
  STRUCTURED: 'Dữ liệu có cấu trúc'
};

export const SPECIES_OPTIONS = [
  ['DOG', 'Chó'],
  ['CAT', 'Mèo']
];

export const LOCATION_OPTIONS = [
  ['HOME', 'Tại nhà'],
  ['FACILITY', 'Cơ sở'],
  ['OUTDOOR', 'Ngoài trời'],
  ['SHOP', 'Cửa hàng'],
  ['TRANSPORT', 'Vận chuyển']
];

export const WORKFLOW_LIMITS = {
  maxSteps: 24,
  maxPhotoSlots: 4,
  maxFields: 8,
  maxBytes: 65536
};

const SPECIES_LABEL_MAP = Object.fromEntries(SPECIES_OPTIONS);
const LOCATION_LABEL_MAP = Object.fromEntries(LOCATION_OPTIONS);

export function createBlankStep(phase = 'EXECUTION') {
  return {
    stepId: `step-${globalThis.crypto.randomUUID().slice(0, 8)}`,
    title: '',
    instructions: '',
    phase: WORKFLOW_PHASES.includes(phase) ? phase : 'EXECUTION',
    scope: 'PER_PET',
    inputType: 'CONFIRMATION',
    required: true,
    canSkip: false,
    safetyCritical: false,
    customerVisible: true,
    photoSlots: [],
    fields: [],
    species: [],
    locations: []
  };
}

export function createBlankPhotoSlot() {
  return {
    photoSlotId: `photo-${globalThis.crypto.randomUUID().slice(0, 8)}`,
    title: '',
    instructions: '',
    minPhotos: 1,
    maxPhotos: 1
  };
}

export function createBlankField() {
  return {
    fieldId: `field-${globalThis.crypto.randomUUID().slice(0, 8)}`,
    label: '',
    type: 'TEXT',
    required: true,
    min: 0,
    max: 1000
  };
}

export function isStepSkipAllowed(step) {
  if (!step) return false;
  return (
    step.phase === 'EXECUTION' &&
    !step.safetyCritical &&
    !(step.photoSlots ?? []).some((slot) => Number(slot.minPhotos) > 0)
  );
}

export function getSkipRestrictionReason(step) {
  if (!step) return '';
  if (step.phase !== 'EXECUTION') {
    return 'Bước tiếp nhận và bàn giao là bắt buộc, không thể bỏ qua.';
  }
  if (step.safetyCritical) {
    return 'Bước quan trọng về an toàn không được phép bỏ qua.';
  }
  if ((step.photoSlots ?? []).some((slot) => Number(slot.minPhotos) > 0)) {
    return 'Bước có vị trí ảnh tối thiểu ≥ 1 không được phép bỏ qua.';
  }
  return '';
}

export function formatApplicabilitySummary(species = [], locations = []) {
  const speciesLabel = species.length
    ? species.map((code) => SPECIES_LABEL_MAP[code] ?? code).join(', ')
    : 'Tất cả loài';
  const locationLabel = locations.length
    ? locations.map((code) => LOCATION_LABEL_MAP[code] ?? code).join(', ')
    : 'Tất cả địa điểm';
  return `${speciesLabel} · ${locationLabel}`;
}

export function formatWorkflowTimestamp(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

function getUtf8ByteLength(value) {
  const json = JSON.stringify(value ?? {});
  if (typeof globalThis.TextEncoder === 'function') {
    return new globalThis.TextEncoder().encode(json).length;
  }
  return json.length;
}

export function validateWorkflowDraft(
  definition,
  {
    supportedSpecies = ['DOG', 'CAT'],
    supportedLocations = ['HOME', 'FACILITY', 'OUTDOOR', 'SHOP', 'TRANSPORT']
  } = {}
) {
  const stepIssuesById = {};
  const globalErrors = [];
  const publishWarnings = [];

  const title = typeof definition?.title === 'string' ? definition.title : '';
  const steps = Array.isArray(definition?.steps) ? definition.steps : [];
  const byteSize = getUtf8ByteLength(definition);

  if (title.trim().length < 2 || title.length > 120) {
    globalErrors.push('Tên quy trình cần từ 2 đến 120 ký tự.');
  }
  if (steps.length > WORKFLOW_LIMITS.maxSteps) {
    globalErrors.push(`Quy trình tối đa ${WORKFLOW_LIMITS.maxSteps} bước.`);
  }
  if (byteSize > WORKFLOW_LIMITS.maxBytes) {
    globalErrors.push('Dung lượng dữ liệu quy trình vượt giới hạn 64 KiB.');
  }
  if (steps.length === 0) {
    publishWarnings.push('Quy trình cần ít nhất 1 bước trước khi áp dụng cho lịch đặt mới.');
  }

  let highestPhaseIndex = -1;
  const seenStepIds = new Set();

  steps.forEach((step, index) => {
    const issues = [];
    const stepKey = step?.stepId || `index-${index}`;

    if (!step?.stepId || seenStepIds.has(step.stepId)) {
      issues.push('Mã bước bị trùng hoặc không hợp lệ.');
    } else {
      seenStepIds.add(step.stepId);
    }

    const stepTitle = typeof step?.title === 'string' ? step.title : '';
    if (stepTitle.trim().length < 1 || stepTitle.length > 120) {
      issues.push('Tên bước không được để trống (tối đa 120 ký tự).');
    }

    const instructions = typeof step?.instructions === 'string' ? step.instructions : '';
    if (instructions.length > 2000) {
      issues.push('Hướng dẫn thực hiện tối đa 2.000 ký tự.');
    }

    const phaseIndex = WORKFLOW_PHASES.indexOf(step?.phase);
    if (phaseIndex < 0) {
      issues.push('Giai đoạn bước không hợp lệ.');
    } else {
      if (phaseIndex < highestPhaseIndex) {
        issues.push(
          `Thứ tự giai đoạn không hợp lệ: bước ${PHASE_LABELS[step.phase]} không thể đứng sau bước ${PHASE_LABELS[WORKFLOW_PHASES[highestPhaseIndex]]}.`
        );
      } else {
        highestPhaseIndex = phaseIndex;
      }
    }

    if (step?.safetyCritical && !step?.required) {
      issues.push('Bước quan trọng về an toàn phải được đánh dấu Bắt buộc.');
    }
    if (step?.canSkip && (step?.safetyCritical || step?.phase !== 'EXECUTION')) {
      issues.push('Không được phép bỏ qua bước an toàn hoặc bước Tiếp nhận/Bàn giao.');
    }

    const photoSlots = Array.isArray(step?.photoSlots) ? step.photoSlots : [];
    const fields = Array.isArray(step?.fields) ? step.fields : [];

    if (photoSlots.length > WORKFLOW_LIMITS.maxPhotoSlots) {
      issues.push(`Mỗi bước tối đa ${WORKFLOW_LIMITS.maxPhotoSlots} vị trí ảnh.`);
    }
    if (step?.canSkip && photoSlots.some((slot) => Number(slot?.minPhotos) > 0)) {
      issues.push('Bước cho phép bỏ qua không thể có vị trí ảnh với số ảnh tối thiểu ≥ 1.');
    }
    if (step?.inputType === 'PHOTO' && !photoSlots.some((slot) => Number(slot?.minPhotos) > 0)) {
      issues.push('Bước loại Ảnh cần ít nhất 1 vị trí ảnh có số ảnh tối thiểu ≥ 1 khi áp dụng.');
    }

    photoSlots.forEach((slot, slotIdx) => {
      const slotTitle = typeof slot?.title === 'string' ? slot.title : '';
      if (slotTitle.trim().length < 1 || slotTitle.length > 120) {
        issues.push(`Vị trí ảnh ${slotIdx + 1}: tên vị trí không được để trống.`);
      }
      const minPhotos = Number(slot?.minPhotos);
      const maxPhotos = Number(slot?.maxPhotos);
      if (
        !Number.isInteger(minPhotos) ||
        minPhotos < 0 ||
        minPhotos > 3 ||
        !Number.isInteger(maxPhotos) ||
        maxPhotos < 1 ||
        maxPhotos > 3
      ) {
        issues.push(`Vị trí ảnh ${slotIdx + 1}: số ảnh tối thiểu (0–3) và tối đa (1–3) phải hợp lệ.`);
      } else if (minPhotos > maxPhotos) {
        issues.push(`Vị trí ảnh ${slotIdx + 1}: số ảnh tối thiểu không được vượt quá số ảnh tối đa.`);
      }
    });

    if (fields.length > WORKFLOW_LIMITS.maxFields) {
      issues.push(`Mỗi bước tối đa ${WORKFLOW_LIMITS.maxFields} trường dữ liệu.`);
    }
    if (['CHECKLIST', 'STRUCTURED'].includes(step?.inputType) && fields.length === 0) {
      issues.push('Bước Danh sách việc / Dữ liệu có cấu trúc cần ít nhất 1 trường khi áp dụng.');
    }

    fields.forEach((field, fieldIdx) => {
      const label = typeof field?.label === 'string' ? field.label : '';
      if (label.trim().length < 1 || label.length > 120) {
        issues.push(`Trường ${fieldIdx + 1}: nhãn trường không được để trống.`);
      }
      if (field?.type === 'NUMBER') {
        const min = Number(field?.min);
        const max = Number(field?.max);
        if (!Number.isFinite(min) || !Number.isFinite(max) || Math.abs(min) > 1e6 || Math.abs(max) > 1e6) {
          issues.push(`Trường ${fieldIdx + 1}: giới hạn số phải nằm trong khoảng ±1.000.000.`);
        } else if (min > max) {
          issues.push(`Trường ${fieldIdx + 1}: giá trị nhỏ nhất không được lớn hơn giá trị lớn nhất.`);
        }
      }
    });

    if (issues.length) {
      stepIssuesById[stepKey] = issues;
    }
  });

  if (steps.length > 0) {
    const missingPairs = [];
    for (const sp of supportedSpecies) {
      for (const loc of supportedLocations) {
        const applicable = steps.filter(
          (step) =>
            (!step?.species?.length || step.species.includes(sp)) &&
            (!step?.locations?.length || step.locations.includes(loc))
        );
        const missingPhases = WORKFLOW_PHASES.filter(
          (phase) => !applicable.some((step) => step.phase === phase && step.required)
        );
        if (missingPhases.length) {
          missingPairs.push(
            `${SPECIES_LABEL_MAP[sp] ?? sp} / ${LOCATION_LABEL_MAP[loc] ?? loc} thiếu bước bắt buộc ở ${missingPhases
              .map((ph) => PHASE_LABELS[ph])
              .join(', ')}`
          );
        }
      }
    }
    if (missingPairs.length) {
      const preview = missingPairs.slice(0, 2).join('; ');
      const extra = missingPairs.length > 2 ? ` (+${missingPairs.length - 2} nhánh khác)` : '';
      publishWarnings.push(`Khi áp dụng, cần có bước bắt buộc ở cả 3 giai đoạn cho mọi loài và địa điểm: ${preview}${extra}.`);
    }
  }

  const totalIssueCount =
    globalErrors.length +
    publishWarnings.length +
    Object.values(stepIssuesById).reduce((sum, list) => sum + list.length, 0);

  return {
    stepIssuesById,
    globalErrors,
    publishWarnings,
    totalIssueCount,
    byteSize
  };
}
