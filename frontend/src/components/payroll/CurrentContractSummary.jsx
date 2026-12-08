import { EmploymentContractPrint } from './EmploymentContractPrint.jsx';
import { storedPayrollAmount } from './PayrollDetails.jsx';
import { formatDayOffDate } from '../../utils/day-off-date.js';
import { vietnamDate } from '../../utils/calendar-date.js';

const TYPE_LABEL = { FULL_TIME: 'Toàn thời gian', PART_TIME: 'Bán thời gian' };

function contractStatus(contract, today) {
  if (contract.superseded) return 'Đã bị thay thế';
  if (contract.endsOn && contract.endsOn < today) return 'Đã kết thúc';
  if (contract.effectiveOn > today) return `Đã ký, hiệu lực từ ${formatDayOffDate(contract.effectiveOn)}`;
  return 'Đang hiệu lực';
}

/**
 * Read-only view of the latest recorded contract (UC-21), shown before the Admin drafts a replacement.
 * The full signed text is shown only when the contract was signed through the system; contracts recorded
 * before that workflow show their recorded terms and say that no signed copy is stored.
 */
export function CurrentContractSummary({ contract, today = vietnamDate() }) {
  const document = contract.document;
  const rows = [
    ['Số hợp đồng', contract.contractReference || 'Chưa có số'],
    ['Trạng thái', contractStatus(contract, today)],
    ['Loại hợp đồng', TYPE_LABEL[contract.employmentType] ?? '—'],
    ['Hiệu lực từ', formatDayOffDate(contract.effectiveOn)],
    ['Đến hết ngày', contract.endsOn ? formatDayOffDate(contract.endsOn) : 'Không xác định thời hạn'],
    ['Ngày hai bên ký', contract.signedOn ? formatDayOffDate(contract.signedOn) : '—'],
    ['Lương gross/tháng', storedPayrollAmount(contract.monthlyBaseVnd)],
    ['Phụ cấp/tháng', storedPayrollAmount(contract.monthlyAllowanceVnd)],
    ['Giờ làm tối thiểu', Number.isSafeInteger(contract.weeklyMinutes) ? `${contract.weeklyMinutes / 60} giờ/tuần` : '—'],
    ['Vùng lương, địa bàn', [contract.workplaceRegion ? `Vùng ${contract.workplaceRegion}` : null, contract.workplaceReference].filter(Boolean).join(' · ') || '—'],
    ['Nơi cất bản gốc', document?.archiveReference || 'Chưa ghi nhận']
  ];
  return <section className="current-contract-summary" aria-labelledby="current-contract-heading">
    <h3 id="current-contract-heading">Hợp đồng hiện tại (phiên bản {contract.version})</h3>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {document
      ? <details><summary>Xem toàn văn hợp đồng đã ký</summary><EmploymentContractPrint document={document} /></details>
      : <p>Hợp đồng này được ghi nhận trước khi có quy trình ký trên hệ thống, nên chưa có toàn văn bản ký lưu trong hệ thống. Đối chiếu bản giấy khi cần.</p>}
  </section>;
}
