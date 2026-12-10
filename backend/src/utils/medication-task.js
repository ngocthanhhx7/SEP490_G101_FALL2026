// LI-03: thông tin thuốc chỉ là ghi chú, không phải việc thực hiện.
export function isMedicationTask(label) {
  const normalizedLabel = label.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ');
  return /\b(?:(?:cho|bom|dut|tron|nho|boi|tiem|u[o]ng|dung|cap|phat)\b.{0,50}\bthuoc|thuoc\s+(?:uong|tiem|boi|nho)|(?:administer|give|inject|apply)\b.{0,50}\b(?:medicine|medication|insulin|pills?))\b/u.test(normalizedLabel);
}
