import { isMailbox } from '../../utils/mailbox.js';
import { PrintDocument } from '../common/PrintDocument.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createEmploymentDocumentApi } from '../../services/employment-document-api.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { EmploymentContractPrint } from './EmploymentContractPrint.jsx';
import { CurrentContractSummary } from './CurrentContractSummary.jsx';
import { formatDayOffDate, parseDayOffDate } from '../../utils/day-off-date.js';
import { vietnamDate } from '../../utils/calendar-date.js';
import './employment-contract.css';
const fields = [['employerName','Tên pháp lý bên Paw World Care'],['registrationNumber','Mã đăng ký/MST bên sử dụng lao động'],['employerAddress','Địa chỉ đăng ký'],['employerPhone','Điện thoại bên sử dụng lao động'],['employerEmail','Email bên sử dụng lao động (nếu không có, ghi Không có)'],['representativeName','Người đại diện ký'],['representativeTitle','Chức danh đại diện'],['authorityBasis','Căn cứ thẩm quyền / ủy quyền'],['employeeName','Họ tên người lao động'],['employeePhone','Điện thoại người lao động'],['employeeEmail','Email người lao động (nếu không có, ghi Không có)'],['nationality','Quốc tịch (mẫu cho công dân Việt Nam)'],['dateOfBirth','Ngày sinh','date'],['gender','Giới tính'],['residence','Nơi cư trú'],['identityNumber','Số căn cước/hộ chiếu'],['identityIssuedOn','Ngày cấp giấy tờ','date'],['identityIssuedBy','Nơi cấp'],['jobTitle','Chức danh công việc'],['duties','Nhiệm vụ và phạm vi chăm sóc'],['workplace','Địa điểm/phạm vi làm việc cụ thể'],['workplaceReference','Phường/xã và căn cứ xác định vùng lương'],['signingPlace','Địa điểm ký'],['plannedSigningOn','Ngày ký ghi trên bản in','date'],['effectiveOn','Ngày bắt đầu hiệu lực','date'],['monthlyBaseVnd','Lương gross theo công việc/tháng (VND)','number'],['monthlyAllowanceVnd','Phụ cấp cố định/tháng (VND)','number'],['payMethod','Hình thức trả lương'],['paySchedule','Ngày trả lương định kỳ','textblock'],['salaryReview','Chế độ xét nâng lương'],['restRules','Quy định đăng ký lịch, nghỉ giữa giờ và nghỉ hằng tuần'],['protection','Trang bị bảo hộ và an toàn'],['insurance','Nội dung bảo hiểm theo đối tượng'],['training','Đào tạo và nâng cao kỹ năng']];
const genders = ['Nam', 'Nữ', 'Khác'];
const lockedFields = new Set(['employerPhone','employerEmail','employeeName','employeePhone','employeeEmail','nationality','gender','dateOfBirth','residence','identityNumber','jobTitle','duties','workplace','plannedSigningOn']);
const displayDates = new Set(['plannedSigningOn','identityIssuedOn','dateOfBirth']);
function endAfterMonths(start, count) {
  const [year, month, day] = start.split('-').map(Number);
  if (!year || !month || !day || !Number.isInteger(count) || count < 1 || count > 36) return null;
  const first = new Date(Date.UTC(year, month - 1 + count, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, lastDay));
  return first.toISOString().slice(0, 10);
}
function monthsForTerm(start, end) {
  if (!start || !end) return '';
  const count = (Number(end.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(end.slice(5, 7)) - Number(start.slice(5, 7));
  return endAfterMonths(start, count) === end ? String(count) : '';
}
function contractGender(value) {
  return typeof value === 'string' && value.length <= 30
    ? genders.find(gender => gender.toLowerCase() === value.normalize('NFC').trim().toLowerCase()) ?? '' : '';
}
function contractErrorText(reason) {
  return ({
    REQUIRED_TEXT: 'Trường này là bắt buộc.',
    REQUIRED: 'Trường này là bắt buộc.',
    WHOLE_NUMBER: 'Chọn giá trị hợp lệ hoặc nhập số nguyên trong giới hạn.',
    INVALID: 'Chọn một giá trị hợp lệ.',
    INVALID_TEL: 'Nhập số di động hoặc số cố định Việt Nam, bắt đầu bằng 0 hoặc +84.',
    INVALID_EMAIL: 'Nhập email hợp lệ hoặc ghi “Không có”.',
    INVALID_GENDER: 'Chọn Nam, Nữ hoặc Khác theo giấy tờ; không nhập văn bản tự do.',
    CALENDAR_DATE: 'Nhập ngày có thực theo lịch.',
    SIGN_BEFORE_EFFECTIVE: 'Ngày ký phải bằng hoặc trước ngày bắt đầu hiệu lực.',
    ADULT_REQUIRED: 'Mẫu này chỉ áp dụng cho người từ đủ 18 tuổi.',
    IDENTITY_DATE: 'Ngày cấp phải sau ngày sinh và không ở tương lai.',
    EFFECTIVE_DATE: 'Ngày hiệu lực phải từ 01/01/2026.',
    IDENTITY_NUMBER: 'Nhập 8–20 chữ/số theo giấy tờ, không có khoảng trắng bên trong.',
    FIXED_TERM_RANGE: 'Thời hạn hợp đồng phải từ 1 đến 36 tháng.',
    INDEFINITE_NO_END: 'Hợp đồng không xác định thời hạn không có ngày kết thúc.',
    BELOW_MINIMUM_WAGE: 'Lương thấp hơn ngưỡng tối thiểu theo vùng và thời giờ làm việc đã chọn.',
    POLICY_MISMATCH: 'Lương cơ bản hằng tháng phải khớp chính sách lương đã duyệt cho loại hợp đồng này.',
    SIGNING_DATE: 'Ngày ký thực tế phải khớp bản in, từ ngày chốt nội dung đến ngày hiệu lực và không ở tương lai.',
    REQUIRED_SIGNATURES: 'Chỉ xác nhận sau khi đối chiếu chữ ký của cả hai bên.',
    ARCHIVE_REQUIRED: 'Nhập vị trí lưu bản gốc, tối đa 160 ký tự.',
    UNEXPECTED_FIELDS: 'Biểu mẫu chứa trường không được hỗ trợ. Tải lại trang sau khi giữ lại thông tin cần thiết.'
  })[reason] ?? 'Kiểm tra lại thông tin mục này.';
}

function validateContractDraft(form, months, kind) {
  const data = new window.FormData(form);
  const errors = {};
  const terms = {};
  const monthsControl = form.elements.namedItem('termMonths');
  const rawMonths = String(months ?? '').trim();
  if (monthsControl?.validity?.badInput) {
    errors.endsOn = 'FIXED_TERM_RANGE';
  } else if (!rawMonths) {
    errors.endsOn = 'REQUIRED';
  } else if (!/^\d+$/.test(rawMonths) || Number(rawMonths) < 1 || Number(rawMonths) > 36) {
    errors.endsOn = 'FIXED_TERM_RANGE';
  }
  for (const [key, , type = 'text'] of fields) {
    const raw = data.get(key);
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) {
      errors[key] = 'REQUIRED';
      continue;
    }
    if (key.endsWith('Phone') && !/^(?:0|\+84)(?:[35789]\d{8}|2\d{9})$/.test(trimmed.replace(/[ .-]/g, ''))) errors[key] = 'INVALID_TEL';
    if (key.endsWith('Email') && trimmed !== 'Không có' && !isMailbox(trimmed)) errors[key] = 'INVALID_EMAIL';
    if (key === 'gender') {
      const normalized = contractGender(trimmed);
      if (!normalized) errors.gender = 'INVALID_GENDER';
      else terms.gender = normalized;
      continue;
    }
    if (displayDates.has(key)) {
      const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : parseDayOffDate(trimmed);
      if (!parsed) errors[key] = 'CALENDAR_DATE';
      else terms[key] = parsed;
      continue;
    }
    if (type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) errors[key] = 'CALENDAR_DATE';
      else terms[key] = trimmed;
      continue;
    }
    if (type === 'number') {
      const min = key === 'monthlyAllowanceVnd' ? 0 : 1;
      if (!/^\d+$/.test(trimmed) || Number(trimmed) < min || Number(trimmed) > 1000000000) errors[key] = 'WHOLE_NUMBER';
      else terms[key] = Number(trimmed);
      continue;
    }
    terms[key] = raw;
  }
  const today = vietnamDate();
  const adultLimit = String(Number(today.slice(0, 4)) - 18) + today.slice(4);
  if (terms.dateOfBirth && (terms.dateOfBirth < '1900-01-01' || terms.dateOfBirth > adultLimit)) errors.dateOfBirth = 'ADULT_REQUIRED';
  const rawRegion = String(data.get('workplaceRegion') ?? '').trim();
  if (!rawRegion) errors.workplaceRegion = 'REQUIRED';
  else if (!/^[1-4]$/.test(rawRegion)) errors.workplaceRegion = 'WHOLE_NUMBER';
  else terms.workplaceRegion = Number(rawRegion);
  terms.employmentType = kind;
  terms.termType = 'FIXED';
  if (!errors.endsOn && !errors.effectiveOn) {
    terms.endsOn = endAfterMonths(terms.effectiveOn, Number(rawMonths));
    if (!terms.endsOn) errors.endsOn = 'FIXED_TERM_RANGE';
  }
  return { errors, terms };
}
// Shared by the onboarding contract (application in INTERVIEW) and replacement contracts of approved pet sitters (UC-21).
// A replacement response carries `subject` (editable, version, workAreas…) which overrides the application fields.
export function EmploymentContractEditor({ application, api: suppliedApi, onVerified, onRecorded, heading = 'Hợp đồng lao động trước khi hoàn tất duyệt',
  prefillNote = 'Thông tin đã có được điền từ hồ sơ ứng viên và tài khoản Admin.', versionField = 'applicationVersion', activatedLabel = 'Đã gắn vào hồ sơ nhân viên', editableFields = [] }) {
  // Fields normally locked to verified sources that this caller lets the Admin change (replacement contracts).
  const unlocked = new Set(editableFields);
  // Optional: callers that supply `api` (payroll replacement contracts) may render outside the session provider.
  const { getCsrfToken } = useSession({ optional: true });
  const api = useMemo(() => suppliedApi ?? createEmploymentDocumentApi(createApiClient({ getCsrfToken })), [suppliedApi,getCsrfToken]);
  const load = useCallback(async ({ signal }) => ({ data: await api.get(application.id, signal) }), [api,application.id]);
  const resource = useApiResource(load), [editing,setEditing] = useState(false), [notice,setNotice] = useState(''), [busy,setBusy] = useState(false), [pending,setPending] = useState(false);
  const [kind,setKind] = useState(application.employmentType ?? 'FULL_TIME'), [months,setMonths] = useState(''), operation=useRef(null), lock=useRef(false);
  const [fieldErrors,setFieldErrors] = useState({});
  const feedback = useRef(null);
  useEffect(() => { if (notice) feedback.current?.focus(); }, [notice,fieldErrors]);
  const current=resource.data?.current, blocked=busy||pending;
  const subject = { ...application, ...(resource.data?.subject ?? {}) };
  // MSG86 (UC-21): name the pet sitter and the start date of the current contract.
  const errorText = reason => reason === 'AFTER_CURRENT_CONTRACT' && resource.data?.latestContract
    ? `${subject.displayName || 'Người chăm sóc'} đã có hợp đồng từ ngày ${formatDayOffDate(resource.data.latestContract.effectiveOn)}. Hợp đồng mới phải bắt đầu sau ngày đó.`
    : contractErrorText(reason);
  const canEdit = typeof subject.editable === 'boolean' ? subject.editable : subject.state === 'INTERVIEW';
  const payPolicy = resource.data?.payPolicy;
  const policyBaseVnd = payPolicy
    ? (payPolicy.ready ? (kind === 'FULL_TIME' ? payPolicy.fullTimeMonthlyBaseVnd : payPolicy.partTimeMonthlyBaseVnd) : null)
    : (kind === 'FULL_TIME' ? 10000000 : 3000000);
  const invalidUnsignedGender = current && ['DRAFT','ISSUED'].includes(current.state) && !contractGender(current.terms.gender);
  useEffect(() => { onVerified?.(['SIGNED','ACTIVATED'].includes(current?.state)); }, [current?.state, onVerified]);
  async function execute(work, successNotice = 'Đã lưu trạng thái hợp đồng.') {
    if(lock.current || work&&pending)return;
    if(work)operation.current={work,key:'contract:'+globalThis.crypto.randomUUID(),successNotice};
    if(!operation.current)return;lock.current=true;setBusy(true);setNotice('');setFieldErrors({});
    try {const saved=await operation.current.work(operation.current.key);const doneNotice=operation.current.successNotice;operation.current=null;setPending(false);setEditing(false);setNotice(doneNotice);resource.retry();onVerified?.(saved.state==='SIGNED'||saved.state==='ACTIVATED');if(saved.state==='ACTIVATED')onRecorded?.(saved);}
    catch(error){setFieldErrors(error.fields??{});const unknown=!error.status||error.status>=500||error.code==='INVALID_RESPONSE';setPending(unknown);if(!unknown)operation.current=null;setNotice(unknown?'Chưa nhận được xác nhận. Gửi lại đúng yêu cầu cũ để kiểm tra.':error.code==='VERSION_CONFLICT'?'Hợp đồng vừa được cập nhật ở nơi khác. Đã tải lại bản mới nhất bên dưới; kiểm tra rồi sửa lại nếu cần.':error.code==='CONTRACT_IDENTITY_MISMATCH'?'Số giấy tờ phải trùng với hồ sơ ứng tuyển đã thẩm định.':error.code==='PAYROLL_POLICY_REQUIRED'?'Chưa có chính sách lương đã duyệt cho loại hợp đồng này.':Object.keys(error.fields??{}).length?'Chưa lưu được. Sửa các mục được đánh dấu bên dưới; thông tin bạn đã nhập vẫn được giữ.':error.code==='CONTRACT_SPECIAL_REVIEW_REQUIRED'?'Mẫu này dành cho người lao động Việt Nam thành niên. Hồ sơ khác cần rà soát hợp đồng riêng.':`Chưa lưu được (${error.code}). Kiểm tra thông tin và tải lại trạng thái.`);if(!unknown&&error.code==='VERSION_CONFLICT'){setEditing(false);resource.retry();}}
    finally{lock.current=false;setBusy(false);}
  }
  const defaults={plannedSigningOn:vietnamDate(),workplace:(Array.isArray(subject.workAreas)?subject.workAreas:[]).filter(area=>typeof area==='string'&&area.trim()).join(', '),paySchedule:'Ngày 15 hàng tháng',employeeName:subject.displayName,employeeEmail:subject.contact?.channel==='EMAIL'?subject.contact.value:'',employeePhone:subject.contact?.channel==='PHONE'?subject.contact.value:'',nationality:'Việt Nam',jobTitle:'Nhân viên chăm sóc thú cưng',duties:'Chăm sóc, cho ăn, vệ sinh, dắt đi dạo theo kế hoạch được giao; báo cáo chăm sóc và sự cố; không thực hiện chuyên môn thú y ngoài điều kiện hành nghề.',monthlyBaseVnd:policyBaseVnd??'',monthlyAllowanceVnd:0,payMethod:'Chuyển khoản vào tài khoản do người lao động đăng ký; bên sử dụng lao động chịu phí mở tài khoản và chuyển lương theo luật.',restRules:'Người lao động tự đăng ký lịch trên hệ thống sau khi ký hợp đồng và được duyệt; bố trí nghỉ giữa giờ, nghỉ hằng tuần và giới hạn giờ làm theo pháp luật. Thay đổi lịch phải bảo đảm ca đã nhận và các điều kiện an toàn.',salaryReview:'Xem xét hằng năm và khi thay đổi công việc, bằng thỏa thuận; bảo đảm không thấp hơn mức lương tối thiểu áp dụng.',insurance:'Thực hiện BHXH, BHYT, BHTN theo đối tượng, tiền lương làm căn cứ và mức đóng theo pháp luật tại thời điểm phát sinh; thông báo riêng phần đóng của mỗi bên, không mặc nhiên miễn đóng do làm bán thời gian.',protection:'Cấp miễn phí dụng cụ bảo hộ phù hợp, hướng dẫn phòng cắn/cào, vệ sinh và xử lý sự cố trước khi giao việc.',training:'Hướng dẫn nghiệp vụ và an toàn trước khi làm việc, bồi dưỡng định kỳ; đào tạo có cam kết chi phí phải có thỏa thuận riêng hợp pháp.'};
  const initialValue = key => current?.terms[key] ?? (key === 'workplace' && defaults.workplace ? defaults.workplace : key === 'plannedSigningOn' || (key === 'paySchedule' && !unlocked.has(key)) ? defaults[key] : resource.data?.prefill?.terms?.[key] ?? defaults[key]);
  // A replacement suggests the term of the current contract, else of the previous signed contract (1-36 months).
  const suggestedMonths = () => {
    const latest = resource.data?.latestContract, previous = resource.data?.prefill?.previousTerm;
    return (latest && monthsForTerm(latest.effectiveOn, latest.endsOn)) || (previous && monthsForTerm(previous.effectiveOn, previous.endsOn)) || '';
  };
  const registeredAreas = Array.isArray(subject.workAreas) ? subject.workAreas.filter(area => typeof area === 'string' && area.trim()) : [];
  return <>{resource.data?.latestContract&&<CurrentContractSummary contract={resource.data.latestContract}/>}<section className="employment-contract-editor"><h3>{heading}</h3>
    <p>Mã hồ sơ, số hợp đồng, mã nhân viên và phiên bản do hệ thống tạo. Kiểm tra các giá trị mặc định và thông tin nguồn trước khi chốt bản in.</p>
    {notice&&<p ref={Object.keys(fieldErrors).length?undefined:feedback} tabIndex={-1} role="status">{notice}</p>}
    {Object.keys(fieldErrors).length>0&&<div ref={feedback} tabIndex={-1} role="alert" className="contract-validation-summary"><strong>Cần kiểm tra thông tin hợp đồng</strong><ul>{Object.entries(fieldErrors).map(([key,reason])=><li key={key}><a href={'#contract-'+key} onClick={event=>{const control=event.currentTarget.ownerDocument.getElementById('contract-'+key);if(control){event.preventDefault();control.focus();}}}>{fields.find(([name])=>name===key)?.[1]??({workplaceRegion:'Vùng lương nơi hoạt động',endsOn:'Thời hạn (tháng)',signedOn:'Ngày hai bên đã ký',archiveReference:'Vị trí lưu bản gốc',bothPartiesSigned:'Xác nhận chữ ký'}[key]??'Thông tin hợp đồng')}</a>: {errorText(reason)}</li>)}</ul></div>}{pending&&<button type="button" disabled={busy} onClick={()=>execute()}>Kiểm tra lại cùng yêu cầu hợp đồng</button>}
    {resource.status==='loading'&&<p>Đang đọc hợp đồng…</p>}{['error','forbidden'].includes(resource.status)&&<p role="alert">Không đọc được hợp đồng. <button type="button" onClick={resource.retry}>Tải lại hợp đồng</button></p>}
    {current&&<p>Số {current.reference} · {current.employeeCode} · {({DRAFT:'Bản nháp',ISSUED:'Đã chốt bản in, chờ ký',SIGNED:'Đã xác minh hai bên ký',ACTIVATED:activatedLabel})[current.state]}</p>}
    {current?.replacesReference&&<p>Thay thế hợp đồng số {current.replacesReference} kể từ ngày hiệu lực của hợp đồng này.</p>}
    {resource.data?.recordedContract && current?.terms.effectiveOn !== resource.data.recordedContract.effectiveOn && <p role="status">
      Ngày hiệu lực đã điều chỉnh trên hệ thống: {resource.data.recordedContract.effectiveOn} (phiên bản {resource.data.recordedContract.version}).
      Nội dung bản đã ký bên dưới được giữ nguyên để đối chiếu lịch sử.
    </p>}
    {invalidUnsignedGender&&<p role="alert">Giới tính trong bản này không hợp lệ. Tạo bản sửa hợp đồng và chọn lại theo giấy tờ trước khi chốt, in hoặc xác nhận ký.</p>}
    {resource.data && !editing && canEdit && !['SIGNED','ACTIVATED'].includes(current?.state)&&<button type="button" disabled={blocked} onClick={()=>{setKind(current?.terms.employmentType??subject.employmentType??'FULL_TIME');setMonths(current?monthsForTerm(current.terms.effectiveOn,current.terms.endsOn):suggestedMonths());setFieldErrors({});setNotice('');setEditing(true);}}> {current?'Tạo bản sửa hợp đồng':'Soạn hợp đồng'}</button>}
    {editing&&<form noValidate onSubmit={event=>{event.preventDefault();const { errors, terms } = validateContractDraft(event.currentTarget, months, kind);if (Object.keys(errors).length) { setFieldErrors(errors); setNotice('Chưa lưu được. Sửa các mục được đánh dấu bên dưới; thông tin bạn đã nhập vẫn được giữ.'); return; }const body={[versionField]:subject.version,expectedRevision:current?.revision??0,terms};execute(key=>api.save(application.id,body,key),'Đã lưu thay đổi.');}}>
      <fieldset disabled={blocked}><legend>Thông tin để lập bản ký</legend><p>{prefillNote} Kiểm tra lại trước khi chốt; tên người đại diện và liên hệ Admin chỉ là gợi ý, cần đúng người và bên ký hợp đồng.</p>{resource.data?.prefill?.warnings?.map(warning=><p role="status" key={warning}>{warning}</p>)}<label>Hình thức làm việc<select value={kind} onChange={event=>setKind(event.target.value)}><option value="FULL_TIME">Toàn thời gian</option><option value="PART_TIME">Bán thời gian</option></select></label>
      <label>Thời hạn (tháng)<input id="contract-endsOn" name="termMonths" aria-label="Thời hạn (tháng)" type="number" step="any" aria-invalid={!!fieldErrors.endsOn} aria-describedby={fieldErrors.endsOn?'contract-error-endsOn':undefined} value={months} onChange={event=>setMonths(event.target.value)} />{fieldErrors.endsOn&&<small id="contract-error-endsOn" className="contract-field-error">{errorText(fieldErrors.endsOn)}</small>}</label>
      {fields.map(([key,label,type='text'])=>{const value=key==='gender'?contractGender(current?.terms.gender??resource.data?.prefill?.terms?.gender):key==='monthlyBaseVnd'?policyBaseVnd??'':key==='workplaceReference'?(current?.terms.workplaceReference??(registeredAreas.length===1?registeredAreas[0]:registeredAreas.length?'':initialValue(key)??'')):initialValue(key)??'';
        return <label key={key+(key==='monthlyBaseVnd'?kind:'')}>{label}{key==='workplaceReference'&&registeredAreas.length>1?<select id={'contract-'+key} aria-label={label} aria-invalid={!!fieldErrors[key]} aria-describedby={fieldErrors[key]?'contract-error-'+key:undefined} name={key} defaultValue={registeredAreas.includes(value)?value:''}><option value="">Chọn xã/phường đã đăng ký</option>{registeredAreas.map(area=><option key={area} value={area}>{area}</option>)}</select>:key==='gender'&&!value?<select id={'contract-'+key} aria-label={label} aria-invalid={!!fieldErrors[key]} aria-describedby={fieldErrors[key]?'contract-error-'+key:undefined} name={key} defaultValue=""><option value="">Chọn theo giấy tờ</option>{genders.map(gender=><option key={gender} value={gender}>{gender}</option>)}</select>:key==='residence'&&!value?<input id={'contract-'+key} aria-label={label} aria-invalid={!!fieldErrors[key]} aria-describedby={fieldErrors[key]?'contract-error-'+key:undefined} name={key} maxLength={2000} defaultValue="" />:lockedFields.has(key)&&!unlocked.has(key)?<><output id={'contract-'+key} className="contract-readonly-value" tabIndex={-1} aria-label={label} aria-invalid={!!fieldErrors[key]}>{displayDates.has(key)?formatDayOffDate(value)==='—'?value:formatDayOffDate(value):value||'Chưa có thông tin'}</output><input type="hidden" name={key} value={displayDates.has(key)&&formatDayOffDate(value)!=="—"?formatDayOffDate(value):value}/></>:type==='textblock'?<textarea id={'contract-'+key} aria-label={label} aria-invalid={!!fieldErrors[key]} aria-describedby={fieldErrors[key]?'contract-error-'+key:undefined} name={key} maxLength={2000} readOnly={!unlocked.has(key)} defaultValue={value}/>:<input id={'contract-'+key} aria-label={label} aria-invalid={!!fieldErrors[key]} aria-describedby={fieldErrors[key]?'contract-error-'+key:undefined} name={key} type={type} readOnly={key==='monthlyBaseVnd'} maxLength={2000} step={type==='number'?'any':undefined} defaultValue={type==='date'?value:displayDates.has(key)&&formatDayOffDate(value)!=='—'?formatDayOffDate(value):value}/>} {key==='monthlyBaseVnd'&&<small className="contract-field-hint">Lấy theo chính sách lương đã duyệt cho loại hợp đồng, không nhập tay. Muốn đổi mức lương, cập nhật chính sách lương rồi soạn lại hợp đồng.</small>} {fieldErrors[key]&&<small id={'contract-error-'+key} className="contract-field-error">{errorText(fieldErrors[key])}</small>}</label>})}
      {policyBaseVnd === null && <p role="alert">Chưa có chính sách lương đã duyệt cho loại hợp đồng này.</p>}
      <p>Ngày kết thúc được tính từ ngày hiệu lực theo số tháng đã nhập.</p>
      <label>Vùng lương nơi hoạt động<select id="contract-workplaceRegion" aria-label="Vùng lương nơi hoạt động" aria-invalid={!!fieldErrors.workplaceRegion} aria-describedby={fieldErrors.workplaceRegion?'contract-error-workplaceRegion':undefined} name="workplaceRegion" defaultValue={current?.terms.workplaceRegion??resource.data?.prefill?.terms?.workplaceRegion??''}><option value="">Chọn vùng theo phường/xã thực tế</option>{[1,2,3,4].map(value=><option key={value} value={value}>Vùng {value}</option>)}</select>{fieldErrors.workplaceRegion&&<small id="contract-error-workplaceRegion" className="contract-field-error">{errorText(fieldErrors.workplaceRegion)}</small>}</label>
      <p>Tối thiểu {kind==='FULL_TIME'?40:20} giờ/tuần. Pet sitter tự đăng ký ngày và khung giờ sau khi ký hợp đồng, được duyệt; không ấn định lịch cụ thể trong hợp đồng.</p>
      <button type="submit">Lưu bản nháp hợp đồng</button><button type="button" onClick={()=>setEditing(false)}>Hủy sửa</button></fieldset></form>}
    {current?.archiveReference && <p>Hồ sơ bản gốc đã đối chiếu: {current.archiveReference}</p>}
    {current&&!editing&&<><EmploymentContractPrint document={current}/><PrintDocument><EmploymentContractPrint document={current}/></PrintDocument>
      {current.state==='DRAFT'&&<button type="button" disabled={blocked||invalidUnsignedGender} onClick={()=>{const body={action:'ISSUE',termsHash:current.termsHash};execute(key=>api.decide(application.id,current.id,body,key));}}>Chốt nội dung bản in để ký</button>}
      {['DRAFT','ISSUED','SIGNED','ACTIVATED'].includes(current.state)&&<button type="button" className="contract-print-button" disabled={blocked||invalidUnsignedGender} onClick={()=>window.print()}>{current.state==='DRAFT'?'In bản nháp / Lưu PDF':'In hợp đồng / Lưu PDF'}</button>}
      {current.state==='ISSUED'&&<form noValidate onSubmit={event=>{event.preventDefault();if(invalidUnsignedGender)return;const data=new window.FormData(event.currentTarget),signedOn=String(data.get('signedOn')??'').trim(),archiveReference=String(data.get('archiveReference')??'').trim(),bothPartiesSigned=data.get('bothPartiesSigned')==='on',errors={};if(!signedOn)errors.signedOn='REQUIRED';if(!archiveReference)errors.archiveReference='REQUIRED';if(!bothPartiesSigned)errors.bothPartiesSigned='REQUIRED_SIGNATURES';if(Object.keys(errors).length){setFieldErrors(errors);setNotice('Chưa lưu được. Sửa các mục được đánh dấu bên dưới; thông tin bạn đã nhập vẫn được giữ.');return;}const body={action:'SIGN',termsHash:current.termsHash,signedOn,archiveReference,bothPartiesSigned};execute(key=>api.decide(application.id,current.id,body,key));}}><fieldset disabled={blocked||invalidUnsignedGender}><legend>Xác minh bản giấy đã ký</legend><label>Ngày hai bên đã ký<input id="contract-signedOn" aria-label="Ngày hai bên đã ký" aria-invalid={!!fieldErrors.signedOn} aria-describedby={fieldErrors.signedOn?'contract-error-signedOn':undefined} type="date" name="signedOn"/>{fieldErrors.signedOn&&<small id="contract-error-signedOn" className="contract-field-error">{errorText(fieldErrors.signedOn)}</small>}</label><label>Vị trí lưu bản gốc / hồ sơ ký<input id="contract-archiveReference" aria-label="Vị trí lưu bản gốc / hồ sơ ký" aria-invalid={!!fieldErrors.archiveReference} aria-describedby={fieldErrors.archiveReference?'contract-error-archiveReference':undefined} name="archiveReference" maxLength={160}/>{fieldErrors.archiveReference&&<small id="contract-error-archiveReference" className="contract-field-error">{errorText(fieldErrors.archiveReference)}</small>}</label><label className="contract-check"><input id="contract-bothPartiesSigned" aria-invalid={!!fieldErrors.bothPartiesSigned} aria-describedby={fieldErrors.bothPartiesSigned?'contract-error-bothPartiesSigned':undefined} type="checkbox" name="bothPartiesSigned"/>Tôi đã đối chiếu đúng số, phiên bản và nội dung; cả hai bên đã ký, mỗi bên giữ một bản.</label>{fieldErrors.bothPartiesSigned&&<small id="contract-error-bothPartiesSigned" className="contract-field-error">{errorText(fieldErrors.bothPartiesSigned)}</small>}<button type="submit">Xác nhận hợp đồng hai bên đã ký</button></fieldset></form>}
    </>}
  </section></>;
}
