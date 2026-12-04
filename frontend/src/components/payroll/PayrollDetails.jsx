import { CursorPagination } from '../ui/Pagination.jsx';
import { useState } from 'react';
import { PrintDocument } from '../common/PrintDocument.jsx';
import './payroll.css';

export const money = value => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(value);
export const date = value => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' }).format(new Date(value));
export const payrollStatus = value => ({ SUBMITTED: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Từ chối', WITHDRAWN: 'Đã rút', PAID: 'Đã ghi nhận chi trả', PREPARED: 'Chờ duyệt bảng lương', VOIDED: 'Đã hủy phiếu', RECONCILED: 'Đã đối soát theo thỏa thuận' })[value] || value;
const lines = [['baseVnd', 'Lương cơ bản'], ['allowanceVnd', 'Phụ cấp cố định'], ['commissionVnd', 'Hoa hồng'], ['bonusVnd', 'Thưởng KPI'], ['overtimeVnd', 'Làm thêm / ban đêm'], ['grossVnd', 'Tổng gross'], ['employeeInsuranceVnd', 'Bảo hiểm người lao động'], ['incomeTaxVnd', 'Thuế TNCN'], ['otherLawfulDeductionsVnd', 'Khoản khấu trừ hợp lệ'], ['paidAdvanceVnd', 'Đối trừ tạm ứng'], ['payableVnd', 'Thực nhận kỳ này']];

export const storedPayrollAmount = value => Number.isSafeInteger(value) && value >= 0 ? money(value) : 'Chưa có dữ liệu';

export function PayrollBreakdown({ breakdown, payableLabel, strict = false }) {
  return <dl className="payroll-breakdown">
    {lines.map(([key, label]) => <div key={key}>
      <dt>{key === 'payableVnd' ? payableLabel ?? label : label}</dt>
      <dd>{strict ? storedPayrollAmount(breakdown?.[key]) : money(breakdown[key] ?? 0)}</dd>
    </div>)}
  </dl>;
}

export function PayrollStatement({ statement, children, printable = true }) {
  const [printing, setPrinting] = useState(false);
  return <article className="payroll-statement">
    {statement.reference && <p className="payroll-statement__identity">
      <span>Số phiếu: {statement.reference}</span>
      <span>{statement.employeeName} {statement.employeeCode}</span>
    </p>}
    <header><h2>{date(statement.periodStart)} – {date(statement.periodEnd)}</h2><span>{payrollStatus(statement.status)}</span></header>
    <p className="payroll-statement__dates">
      <span>Hạn trả: {date(statement.dueAt)}</span>
      {statement.paidAt && <span>Ghi nhận chi trả: {date(statement.paidAt)}</span>}
    </p>
    {statement.voidReason && <p>Lý do hủy: {statement.voidReason}</p>}
    <PayrollBreakdown breakdown={statement.breakdown} />
    {children}
    {printable && <><button type="button" onClick={() => setPrinting(true)}>Chuẩn bị in phiếu lương</button>
      {printing && <><PrintDocument><h1>BẢNG KÊ TRẢ LƯƠNG</h1><PayrollStatement statement={statement} printable={false}/><p>Người lập / người duyệt: ………………………… Người nhận: …………………………</p><p>Trạng thái ghi nhận trên hệ thống không thay thế chứng từ ngân hàng thực tế.</p></PrintDocument><button type="button" onClick={() => window.print()}>In phiếu / Lưu PDF</button><button type="button" onClick={() => setPrinting(false)}>Đóng bản in phiếu</button></>}
    </>}
  </article>;
}
export function PayrollField({ label, ...props }) {
  return <label className="payroll-field"><span>{label}</span><input required {...props} /></label>;
}
export function PayrollAdjustment({ row, children, statementLabel }) {
  return <article className="payroll-statement"><header><h2>{row.direction === 'SUPPLEMENT' ? 'Chi bổ sung' : 'Chênh lệch cần đối soát'}: {money(row.amountVnd)}</h2><span>{payrollStatus(row.status)}</span></header>
    <p>Phiếu gốc: {statementLabel ?? row.statementId}</p><p>{row.reason}</p>
    {row.decisionReason && <p>Lý do quyết định: {row.decisionReason}</p>}
    {children}
  </article>;
}
export function PayrollLoadState({ state }) {
  return <>{state.loading && <p role="status">Đang tải bảng lương…</p>}{state.error && <div role="alert"><p>Không tải được dữ liệu ({state.error}).</p><button type="button" onClick={state.refresh}>Tải lại</button></div>}{state.message && <p role="status">{state.message}</p>}</>;
}
export function PayrollPager({ label, pages, setPages, nextCursor, busy }) {
  if (pages.length === 1 && !nextCursor) return null;
  return <CursorPagination page={pages.length} label={label} hasNext onFirst={() => setPages(current => current.slice(0, 1))}
 onPrevious={() => setPages(current => current.slice(0, -1))} onNext={() => setPages(current => [...current, nextCursor])}
 previousDisabled={busy || pages.length < 2} nextDisabled={busy || !nextCursor}
 previousLabel={`Trang trước ${label}`} nextLabel={`Trang tiếp ${label}`} />;
}
