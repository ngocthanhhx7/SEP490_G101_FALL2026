const RULES = [
  {
    match: /(cắt móng|nail|móng)/iu,
    key: 'NAIL',
    title: 'Lưu ý cắt móng',
    careRequirementsLabel: 'Thói quen khi cắt móng & mức độ hợp tác',
    careRequirementsPlaceholder: 'Ví dụ: Bé hay rụt chân sau, sợ tiếng bấm móng, cần vuốt ve nhẹ trước khi làm...',
    behaviorPlaceholder: 'Bé hiền, nhạy cảm ở bàn chân sau hoặc dễ giật mình khi giữ lâu...',
    showFeeding: false,
    showMedicine: true,
    suggestions: ['Báo cho khách nếu phát hiện móng mọc ngược hoặc trầy da', 'Cho bé nghỉ ngắn 1-2 phút giữa hai bàn chân nếu căng thẳng']
  },
  {
    match: /(tắm|cắt tỉa|grooming|làm đẹp|vệ sinh tai|vệ sinh lông|spa)/iu,
    key: 'GROOMING',
    title: 'Lưu ý chăm sóc lông và da',
    careRequirementsLabel: 'Tình trạng lông, da & kiểu chăm sóc trong phạm vi dịch vụ',
    careRequirementsPlaceholder: 'Ví dụ: Da vùng bụng dễ kích ứng, lông dễ rối ở nách và tai, tránh sấy quá nóng...',
    behaviorPlaceholder: 'Bé sợ máy sấy hoặc tiếng nước chảy mạnh...',
    showFeeding: false,
    showMedicine: true,
    suggestions: ['Sấy gió ấm dịu cho vùng đầu và tai', 'Chải gỡ nhẹ nhàng vùng lông dễ rối']
  },
  {
    match: /(dạo|đi dạo|walk|vận chuyển|thú y|vet)/iu,
    key: 'OUTDOOR',
    title: 'Lưu ý đi dạo & di chuyển ngoài trời',
    careRequirementsLabel: 'Dây dắt, điểm đón/bàn giao & phản ứng với môi trường',
    careRequirementsPlaceholder: 'Ví dụ: Luôn dùng dây yếm chữ H, tránh khu vực nhiều chó lạ hoặc nắng gắt...',
    behaviorPlaceholder: 'Bé hay kéo dây khi gặp chó mèo khác hoặc giật mình với tiếng còi xe...',
    showFeeding: false,
    showMedicine: true,
    suggestions: ['Mang theo nước uống sạch và khăn lau chân khi về', 'Giữ khoảng cách an toàn khi qua khu vực đông xe hoặc nhiều thú cưng khác']
  },
  {
    match: /(lưu trú|boarding|huấn luyện|training)/iu,
    key: 'FACILITY',
    title: 'Lưu ý chăm sóc tại trung tâm',
    careRequirementsLabel: 'Thói quen sinh hoạt, đồ dùng mang theo & lịch nghỉ ngơi',
    careRequirementsPlaceholder: 'Ví dụ: Bé quen ngủ với khăn riêng mang theo, cần không gian yên tĩnh buổi trưa...',
    behaviorPlaceholder: 'Thích chơi bóng nhẹ, ngại ở chung sát với chó lớn...',
    showFeeding: true,
    showMedicine: true,
    suggestions: ['Giữ đúng khẩu phần và đồ chơi riêng đã gửi tại quầy', 'Cập nhật ảnh bé ăn uống và nghỉ ngơi trong ngày']
  }
];

const DEFAULT_HOME_PROMPT = {
  key: 'HOME_CARE',
  title: 'Lưu ý chăm sóc tại nhà',
  careRequirementsLabel: 'Thói quen sinh hoạt & dặn dò riêng cho buổi này',
  careRequirementsPlaceholder: 'Ví dụ: Đặt bát nước ở góc bếp, bé thích chơi nhẹ trước khi ăn, đóng kín cổng sau khi xong...',
  behaviorPlaceholder: 'Bé thân thiện, hay trốn dưới gầm bàn khi mới gặp người lạ...',
  showFeeding: true,
  showMedicine: true,
  suggestions: ['Đóng kỹ cửa và cổng sau khi hoàn tất buổi chăm sóc', 'Thay nước uống sạch trong bát của bé']
};

export function resolveServiceCarePrompts(serviceName = '', location = 'HOME') {
  const name = typeof serviceName === 'string' ? serviceName : '';
  const matched = RULES.find(rule => rule.match.test(name));
  const base = matched ?? (location === 'OUTDOOR' ? RULES[2] : location === 'FACILITY' ? RULES[3] : DEFAULT_HOME_PROMPT);
  const accessField = location === 'FACILITY'
    ? {
      show: false,
      label: 'Ghi chú bàn giao tại cửa hàng (tuỳ chọn)',
      placeholder: 'Ví dụ: Người nhà sẽ đưa đón bé tại quầy lễ tân...'
    }
    : location === 'OUTDOOR'
      ? {
        show: true,
        label: 'Hướng dẫn đón bé & bàn giao (tuỳ chọn)',
        placeholder: 'Ví dụ: Đón bé tại sảnh toà B, bấm chuông căn hộ 502...'
      }
      : {
        show: true,
        label: 'Ghi chú vào nhà / tiếp cận địa điểm (tuỳ chọn)',
        placeholder: 'Ví dụ: Liên hệ trước 10 phút qua SĐT, chìa khoá gửi lễ tân...'
      };

  return {
    ...base,
    accessField,
    scopeDisclaimer: 'Dặn dò riêng chỉ phục vụ người chăm sóc chuẩn bị chu đáo hơn trong phạm vi dịch vụ đã chọn — không thay đổi công việc bắt buộc của quy trình, không tạo nhiệm vụ tự ý dùng thuốc và không phát sinh phụ phí ngoài báo giá.'
  };
}

export function buildCareInstructionsSignature({
  petId = '',
  petVersion = 0,
  serviceId = '',
  location = '',
  pets = [],
  tasks = [],
  homeAccessNote = ''
} = {}) {
  return JSON.stringify({
    petId: String(petId),
    petVersion: Number(petVersion) || 0,
    serviceId: String(serviceId),
    location: String(location),
    pets: pets.map(pet => ({
      petId: String(pet.petId),
      feeding: String(pet.feeding ?? '').trim(),
      medicine: String(pet.medicine ?? '').trim(),
      behavior: String(pet.behavior ?? '').trim(),
      careRequirements: String(pet.careRequirements ?? '').trim()
    })),
    tasks: tasks.filter(t => !t.locked).map(t => String(t.label ?? '').trim()),
    homeAccessNote: String(homeAccessNote ?? '').trim()
  });
}

export function summarizeCareDraft({ pets = [], tasks = [], homeAccessNote = '' } = {}) {
  const parts = [];
  for (const pet of pets) {
    if (pet.feeding?.trim()) parts.push(`Cho ăn: ${pet.feeding.trim()}`);
    if (pet.medicine?.trim()) parts.push(`Thuốc (tham khảo): ${pet.medicine.trim()}`);
    if (pet.behavior?.trim()) parts.push(`Hành vi: ${pet.behavior.trim()}`);
    if (pet.careRequirements?.trim()) parts.push(`Dặn dò riêng: ${pet.careRequirements.trim()}`);
  }
  const customTasks = tasks.filter(t => !t.locked && t.label?.trim()).map(t => t.label.trim());
  if (customTasks.length) parts.push(`Lưu ý bổ sung: ${customTasks.join(' · ')}`);
  if (homeAccessNote?.trim()) parts.push('Có ghi chú tiếp cận địa điểm');
  return parts;
}
