import { useId } from 'react';
import { PrintDocument } from '../common/PrintDocument.jsx';
import { PayrollBreakdown, payrollStatus, storedPayrollAmount } from './PayrollDetails.jsx';
import { formatVietnamDate } from '../../utils/calendar-date.js';

const showDate = value => formatVietnamDate(value) ?? 'Chưa có dữ liệu';
// Payroll stores a half-open period [start, end). The final covered calendar
// day is the day immediately before the exclusive end instant.
export function sitterPayPeriodLabel(start, end) {
  const startDate = formatVietnamDate(start);
  const endTime = typeof end === 'string' ? Date.parse(end) : NaN;
  const startTime = typeof start === 'string' ? Date.parse(start) : NaN;
  if (!startDate || !Number.isFinite(endTime) || !(endTime > startTime)) return null;
  return startDate + ' – ' + formatVietnamDate(new Date(endTime - 1).toISOString());
}
const payableLabel = status => status === 'PAID' ? 'Thực nhận kỳ này' :
  status === 'VOIDED' ? 'Số tiền trên phiếu đã hủy' :
    status === 'APPROVED' ? 'Số tiền chờ chi trả' :
      status === 'PREPARED' ? 'Dự kiến thực nhận' : 'Số tiền trên phiếu';

function StatementSummary({ statement }) {
  return <>
    <p className="payroll-statement__identity">
      <span>Số phiếu: {statement.reference || 'Chưa có số phiếu'}</span>
      {statement.employeeName && <span>{statement.employeeName} {statement.employeeCode}</span>}
    </p>
    <header><h3>{sitterPayPeriodLabel(statement.periodStart, statement.periodEnd) ?? 'Chưa có dữ liệu kỳ lương'}</h3>
      <span className="sitter-pay-status" data-status={statement.status}>{['PREPARED', 'APPROVED', 'PAID', 'VOIDED'].includes(statement.status) ? payrollStatus(statement.status) : 'Chưa xác định'}</span>
    </header>
    <p className="payroll-statement__dates"><span>Hạn trả: {showDate(statement.dueAt)}</span>
      {statement.status === 'PAID' && <span>Ghi nhận chi trả: {showDate(statement.paidAt)}</span>}
    </p>
    {statement.voidReason && <p>Lý do hủy: {statement.voidReason}</p>}
  </>;
}

export function SitterPayStatement({ statement, expanded, printing, onToggle, onPreparePrint, onClosePrint }) {
  const panelId = useId();
  const label = payableLabel(statement.status);
  return <article className="payroll-statement sitter-pay-statement">
    <StatementSummary statement={statement} />
    <div className="sitter-pay-statement__total"><span>{label}</span>
      <strong>{storedPayrollAmount(statement.breakdown?.payableVnd)}</strong>
    </div>
    <button className="sitter-pay-statement__toggle" type="button" aria-expanded={expanded}
      aria-controls={panelId} onClick={onToggle}>{expanded ? 'Thu gọn chi tiết' : 'Xem chi tiết'}</button>
    <div id={panelId} hidden={!expanded}>
      {expanded && <>
        <PayrollBreakdown breakdown={statement.breakdown} payableLabel={label} strict />
        <p className="sitter-pay-note">Nếu có sai lệch trên phiếu lương, vui lòng liên hệ Admin để được kiểm tra và điều chỉnh.</p>
        {!printing && <button type="button" onClick={onPreparePrint}>Chuẩn bị in phiếu lương</button>}
        {printing && <>
          <div className="sitter-print-actions">
            <p role="status">Đã chuẩn bị bản in của phiếu này. Chỉ phiếu đang chọn được in hoặc lưu PDF.</p>
            <button type="button" onClick={() => window.print()}>In phiếu / Lưu PDF</button>
            <button type="button" onClick={onClosePrint}>Đóng bản in phiếu</button>
          </div>
          <PrintDocument>
            <h1>BẢNG KÊ TRẢ LƯƠNG</h1>
            <StatementSummary statement={statement} />
            <PayrollBreakdown breakdown={statement.breakdown} payableLabel={label} strict />
            <p>Người lập / người duyệt: ………………………… Người nhận: …………………………</p>
            <p>Trạng thái ghi nhận trên hệ thống không thay thế chứng từ ngân hàng thực tế.</p>
          </PrintDocument>
        </>}
      </>}
    </div>
  </article>;
}
