import { useState } from 'react';
import { PrintDocument } from '../common/PrintDocument.jsx';
import { PayrollBreakdown, payrollStatus } from './PayrollDetails.jsx';
import { formatVietnamDate } from '../../utils/calendar-date.js';

export function adminPayrollPeriodLabel(row) {
  const start = formatVietnamDate(row.periodStart), end = Date.parse(row.periodEnd);
  return start && Number.isFinite(end) && end > Date.parse(row.periodStart)
    ? start + ' – ' + formatVietnamDate(new Date(end - 1).toISOString()) : 'Chưa có dữ liệu';
}
const payableLabel = status => status === 'PAID' ? 'Thực nhận kỳ này' :
  status === 'APPROVED' ? 'Số tiền chờ chi trả' :
    status === 'VOIDED' ? 'Số tiền trên phiếu đã hủy' : status === 'PREPARED' ? 'Dự kiến thực nhận' : 'Số tiền trên phiếu';
function StatementSnapshot({ statement }) {
  return <>
    <p className="payroll-statement__identity"><span>Số phiếu: {statement.reference || 'Chưa có số phiếu'}</span><span>{statement.employeeName ?? 'Chưa có tên'} · {statement.employeeCode ?? 'Chưa có mã'}</span></p>
    <header><h3>{adminPayrollPeriodLabel(statement)}</h3><span>{payrollStatus(statement.status)}{statement.simulatedDemo ? ' · Dữ liệu mô phỏng đồ án' : ''}</span></header>
    <p className="payroll-statement__dates"><span>Hạn trả: {formatVietnamDate(statement.dueAt) ?? 'Chưa có dữ liệu'}</span>
      {statement.status === 'PAID' && <span>Ghi nhận chi trả: {formatVietnamDate(statement.paidAt) ?? 'Chưa có dữ liệu'}</span>}</p>
    {statement.voidReason && <p>Lý do hủy: {statement.voidReason}</p>}
    <PayrollBreakdown breakdown={statement.breakdown} payableLabel={payableLabel(statement.status)} strict />
  </>;
}
export function AdminPayStatement({ statement, children }) {
  const [printing, setPrinting] = useState(false);
  return <article className="payroll-statement">
    <StatementSnapshot statement={statement}/>
    {children}
    {!printing && <button type="button" onClick={()=>setPrinting(true)}>Chuẩn bị in phiếu lương</button>}
    {printing && <><PrintDocument><h1>BẢNG KÊ TRẢ LƯƠNG</h1><StatementSnapshot statement={statement}/>
      <p>Người lập / người duyệt: ………………………… Người nhận: …………………………</p>
      <p>Trạng thái ghi nhận trên hệ thống không thay thế chứng từ ngân hàng thực tế.</p></PrintDocument>
      <button type="button" onClick={()=>window.print()}>In phiếu / Lưu PDF</button>
      <button type="button" onClick={()=>setPrinting(false)}>Đóng bản in phiếu</button></>}
  </article>;
}
