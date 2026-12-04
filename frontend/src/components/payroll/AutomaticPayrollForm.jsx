import { createPayrollDraftApi } from '../../services/payroll-draft-api.js';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { PayrollBreakdown, money } from './PayrollDetails.jsx';
const monthlyContractRequired = 'Cần xác minh hợp đồng trả lương hằng tháng trước khi lập bảng lương.';
const amounts=[['unpaidMinutes','Phút nghỉ không lương đã đối chiếu'],['overtimeVnd','Làm thêm / ban đêm theo bảng công (VND)'],['employeeInsuranceVnd','Phần bảo hiểm NLĐ theo hồ sơ đóng (VND)'],['incomeTaxVnd','Thuế TNCN theo hồ sơ thuế (VND)'],['otherLawfulDeductionsVnd','Khấu trừ hợp pháp khác (VND)']];
export function AutomaticPayrollForm({ onSaved, request: suppliedRequest }) {
  const { getCsrfToken }=useSession(), request=useMemo(()=>suppliedRequest??createApiClient({getCsrfToken}),[suppliedRequest,getCsrfToken]);
  const api=useMemo(()=>createPayrollDraftApi(request),[request]);
  const load=useCallback(({ signal })=>api.employees({ signal }),[api]),employees=useApiResource(load);
  const [draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[pending,setPending]=useState(false);
  const [target,setTarget]=useState(''),[violation,setViolation]=useState(''),[confirmedAdvances,setConfirmedAdvances]=useState(false);
  const operation=useRef(null),lock=useRef(false);
  async function preview(event){
    event.preventDefault();if(lock.current||pending)return;const data=new window.FormData(event.currentTarget),input={employeeId:data.get('employeeId'),periodStart:data.get('periodStart'),periodEnd:data.get('periodEnd'),dueAt:data.get('dueAt'),
      ...Object.fromEntries(amounts.map(([key])=>[key,Number(data.get(key))])),attendanceReference:data.get('attendanceReference'),statutoryReference:data.get('statutoryReference'),deductionConsentReference:data.get('deductionConsentReference'),
      attendanceConfirmed:data.get('attendanceConfirmed')==='on',statutoryConfirmed:data.get('statutoryConfirmed')==='on'};
    setTarget('');setViolation('');setConfirmedAdvances(false);
    lock.current=true;setBusy(true);setDraft(null);setNotice('');
    try{const result=await api.preview(input);setDraft({...result.data,input});}
    catch(error){setNotice(error.code === 'PAYROLL_CONTRACT_CYCLE_REVIEW_REQUIRED' ? monthlyContractRequired
      : `Chưa lập được bản nháp (${error.code}). Kỳ công phải kết thúc; kỳ lẻ hoặc nghỉ không lương của hợp đồng tự đăng ký lịch cần đối soát nâng cao.`);}finally{lock.current=false;setBusy(false);}
  }
  async function review(){
    if(lock.current||pending||!draft)return;
    const input={...draft.input,kpiTargetMinutes:Number(target||0),kpiReviewed:violation!=='',seriousViolationConfirmed:violation==='yes',advancesReviewed:confirmedAdvances};
    lock.current=true;setBusy(true);setNotice('');
    try{const result=await api.preview(input);setDraft({...result.data,input});}
    catch(error){setDraft(null);setNotice(error.code==='ADVANCE_RECONCILIATION_REQUIRED'?'Khoản ứng vượt số có thể đối trừ hoặc thiếu căn cứ. Dùng đối soát nâng cao theo thỏa thuận.':'Chưa xác nhận được bản nháp. Kiểm tra thông tin và tạo lại bản nháp.');}
    finally{lock.current=false;setBusy(false);}
  }
  async function save(){
    if(lock.current||(!operation.current&&draft?.reviewRequired))return;if(!operation.current&&draft)operation.current={body:{input:draft.input,sourceHash:draft.sourceHash},key:'payroll:'+globalThis.crypto.randomUUID()};if(!operation.current)return;
    lock.current=true;setBusy(true);setNotice('');
    try{await api.prepare(operation.current.body,operation.current.key);
      operation.current=null;setPending(false);setDraft(null);setNotice('Đã lập phiếu chờ duyệt từ nguồn đã kiểm tra.');onSaved?.();}
    catch(error){const unknown=!error.status||error.status>=500||error.code==='INVALID_RESPONSE';setPending(unknown);if(!unknown){operation.current=null;setDraft(null);}
      if (error.code === 'PAYROLL_CONTRACT_CYCLE_REVIEW_REQUIRED') setNotice(monthlyContractRequired);
      else setNotice(unknown?'Chưa xác nhận được. Chỉ gửi lại cùng yêu cầu, không lập phiếu mới.':`Chưa lưu (${error.code}). Xem lại nguồn và tạo bản nháp mới.`);
    }finally{lock.current=false;setBusy(false);}
  }
  return <section className="automatic-payroll"><h2>Lập phiếu từ hợp đồng và dữ liệu công</h2>
    <p>Hệ thống lấy lương cơ bản, phụ cấp từ hợp đồng và hoa hồng từ ca hoàn tất. Hợp đồng chỉ ghi giờ tối thiểu vẫn lập được lương đủ tháng; lịch cụ thể do nhân viên tự đăng ký. Nghỉ phép/lễ có lương và thời gian chưa được bố trí ca không tự bị trừ lương.</p>
    {notice&&<p role="status">{notice}</p>}{pending&&<button type="button" disabled={busy} onClick={save}>Kiểm tra lại cùng yêu cầu phiếu lương</button>}
    {employees.status==='loading'&&<p>Đang tải nhân viên có hợp đồng…</p>}{['error','forbidden'].includes(employees.status)&&<p role="alert">Chưa tải được danh sách nhân viên. <button type="button" onClick={employees.retry}>Tải lại nhân viên</button></p>}
    <form onSubmit={preview} onChange={()=>{if(!pending)setDraft(null);}}><fieldset className="payroll-form" disabled={busy||pending}><legend>Chọn kỳ và đối chiếu ngoại lệ</legend>
      <label className="payroll-field"><span>Nhân viên</span><select aria-label="Nhân viên" name="employeeId" required defaultValue=""><option value="">Chọn nhân viên</option>{employees.data?.items?.map(row=><option key={row.id} value={row.id} disabled={!row.automaticReady}>{row.displayName} · {row.payCycle === 'WEEKLY' ? 'Cần xác minh hợp đồng trả lương tháng' : row.employeeCode??(row.automaticReady?'Hợp đồng giờ tối thiểu':'Hợp đồng cũ cần đối soát')}</option>)}</select></label>
      {[['periodStart','Từ ngày'],['periodEnd','Đến trước ngày'],['dueAt','Ngày trả theo thỏa thuận']].map(([key,label])=><label key={key} className="payroll-field"><span>{label}</span><input required name={key} type="date"/></label>)}
      {amounts.map(([key,label])=><label key={key} className="payroll-field"><span>{label}</span><input required name={key} type="number" min="0" step="1" placeholder="Nhập sau khi đối chiếu, kể cả 0"/></label>)}
      {[['attendanceReference','Căn cứ bảng công đã chốt'],['statutoryReference','Căn cứ thuế, bảo hiểm và làm thêm'],['deductionConsentReference','Căn cứ khấu trừ / xác nhận không phát sinh']].map(([key,label])=><label key={key} className="payroll-field"><span>{label}</span><input required name={key} maxLength={70}/></label>)}
      <label className="payroll-check"><input required name="attendanceConfirmed" type="checkbox"/>Đã đối chiếu công; chỉ nhập nghỉ không lương có căn cứ, không dùng số ca dịch vụ thay công làm việc.</label>
      <label className="payroll-check"><input required name="statutoryConfirmed" type="checkbox"/>Đã xác minh nghĩa vụ thuế, bảo hiểm, làm thêm/ban đêm và khấu trừ; số 0 chỉ dùng khi có căn cứ.</label>
      <button type="submit">Tạo bản nháp và xem cách tính</button></fieldset></form>
    {draft&&<section><h3>Kiểm tra trước khi lập phiếu</h3>{draft.scheduleBasis==='MONTHLY_MINIMUM_COMMITMENT'?<p>Lương đủ tháng theo hợp đồng tối thiểu {draft.minimumWeeklyMinutes/60} giờ/tuần · {draft.serviceCredits} ca hoàn tất. Lịch tự đăng ký không thay thế bảng công.</p>:<p>Công chuẩn tháng: {draft.scheduledMonthMinutes/60} giờ · Công theo lịch kỳ này: {draft.plannedPeriodMinutes/60} giờ · Công trả lương: {draft.paidPeriodMinutes/60} giờ · {draft.serviceCredits} ca hoàn tất.</p>}
      {draft.kpiReview&&<section className="payroll-source-review"><h4>Đối chiếu KPI tháng</h4>
        <p>Phút chăm sóc: {draft.kpiReview.completedMinutes} · Đúng giờ: {draft.kpiReview.onTimeBps/100}% · Báo cáo: {draft.kpiReview.reportBps/100}%</p>
        {draft.kpiReview.required&&<><label className="payroll-field"><span>Mục tiêu phút chăm sóc tháng đã duyệt</span><input type="number" min="1" max={draft.scheduledMonthMinutes} step="1" value={target} disabled={busy||pending} onChange={e=>setTarget(e.target.value)}/></label>
          <label className="payroll-field"><span>Kết luận vi phạm nghiêm trọng trong tháng</span><select value={violation} disabled={busy||pending} onChange={e=>setViolation(e.target.value)}><option value="">Chọn kết quả đã xác minh</option><option value="no">Không có</option><option value="yes">Có vi phạm nghiêm trọng đã kết luận</option></select></label></>}
        {!draft.kpiReview.required&&draft.kpiReview.targetMinutes>0&&<p>Mục tiêu đã xác nhận: {draft.kpiReview.targetMinutes} phút.</p>}
      </section>}
      {draft.advanceReview&&<section className="payroll-source-review"><h4>Đối chiếu khoản tạm ứng đã chi</h4>
        {!draft.advanceReview.items.length&&<p>Không có khoản ứng đến hạn.</p>}
        {draft.advanceReview.items.map(row=><article key={row.id} className="payroll-statement">
          <p>{row.agreementReference||'Khoản ứng cũ cần xác minh thỏa thuận'} · Tháng đối trừ: {row.settlementPeriod}</p>
          <dl className="payroll-breakdown"><div><dt>Đã chi</dt><dd>{money(row.amountVnd)}</dd></div><div><dt>Đã phân bổ vào phiếu chưa hủy</dt><dd>{money(row.allocatedVnd)}</dd></div><div><dt>Còn phải đối trừ</dt><dd>{money(row.remainingVnd)}</dd></div></dl>
        </article>)}
        {draft.advanceReview.required&&<label className="payroll-check"><input type="checkbox" checked={confirmedAdvances} disabled={busy||pending||draft.advanceReview.items.some(row=>row.remainingVnd>0&&!row.agreementReference)} onChange={e=>setConfirmedAdvances(e.target.checked)}/>Đã kiểm tra thỏa thuận và đồng ý đưa toàn bộ khoản đến hạn còn lại vào bản nháp này.</label>}
      </section>}
      {draft.reviewRequired&&<><p role="alert">Bản nháp chưa hoàn tất đối chiếu; chưa được lập phiếu.</p><button type="button" disabled={busy||pending||(draft.kpiReview?.required&&(!Number.isSafeInteger(Number(target))||Number(target)<1||Number(target)>draft.scheduledMonthMinutes||!violation))||(draft.advanceReview?.required&&!confirmedAdvances)} onClick={review}>Cập nhật bản nháp sau đối chiếu</button></>}
      <PayrollBreakdown breakdown={draft.breakdown} payableLabel="Dự kiến thực nhận" />
      <p>Hẹn trả theo hợp đồng: {draft.contract.paySchedule??'Đối chiếu bản ký'}.</p>{draft.warnings.map(warning=><p key={warning}>{warning}</p>)}
      {draft.calendar.length>0&&<details><summary>Xem lịch công chuẩn</summary><ul>{draft.calendar.filter(row=>row.inPeriod).map(row=><li key={row.date}>{row.date}: {row.minutes/60} giờ theo hợp đồng</li>)}</ul></details>}
      <button type="button" disabled={busy||pending||draft.reviewRequired} onClick={save}>Lập phiếu chờ duyệt từ bản này</button></section>}
  </section>;
}
