import { APPLICATION_DOCUMENT_LABELS } from '../../constants/application-documents.js';
import { EmploymentContractEditor } from '../../components/payroll/EmploymentContractEditor.jsx';
import { useCallback, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, Notice, Select, Toast } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { sitterApplicationAdminApi } from '../../services/sitter-application-api.js';
import { StateLabel } from './SitterApplicationsPage.jsx';
import { ApplicationDocumentDialog } from './ApplicationDocumentDialog.jsx';
import { formatVietnamDate, formatVietnamDateTime, vietnamDateTime } from '../../utils/calendar-date.js';
import { formatPhone } from '../../utils/product-format.js';
import './sitter-applications.css';

const reviewChecks = [
  ['validIdentity', 'Giấy tờ định danh hợp lệ'], ['adult', 'Đủ 18 tuổi'],
  ['portrait', 'Có ảnh chân dung'], ['petExperience', 'Có kinh nghiệm với thú cưng']
];
const SERVICE_CATALOG_LABELS = {
  'pet-bathing': 'Tắm và vệ sinh thú cưng',
  'hair-trimming': 'Cắt tỉa lông',
  'nail-trimming': 'Cắt móng',
  'ear-eye-cleaning': 'Vệ sinh tai/mắt',
  'coat-brushing': 'Chải lông, gỡ rối',
  'pet-boarding': 'Nhà nghỉ thú cưng',
  'home-care': 'Chăm sóc tại gia',
  'home-visit': 'Chăm sóc tại gia',
  'dog-walking': 'Dắt chó đi dạo',
  'pet-massage': 'Massage thư giãn',
  'pet-transport': 'Đưa đón thú cưng',
  'post-operative-care': 'Chăm sóc sau phẫu thuật',
  'basic-health-check': 'Kiểm tra sức khỏe cơ bản',
  'basic-training': 'Huấn luyện hành vi cơ bản',
  'vet-escort': 'Đưa đón khám thú y'
};
function requestedServiceLabel(value) {
  if (typeof value !== 'string') return value ?? '';
  const trimmed = value.trim();
  const normalized = trimmed.toLowerCase().replace(/_/g, '-');
  return SERVICE_CATALOG_LABELS[trimmed] ?? SERVICE_CATALOG_LABELS[normalized] ?? trimmed;
}
const checklistRequired = 'Xác nhận đủ bốn mục kiểm tra hồ sơ.';
const interviewRequired = 'Ghi thời gian gọi và chọn kết quả Đạt để duyệt hồ sơ.';
const ASSESSMENT_SAVED_MESSAGE = 'Thay đổi của bạn đã được lưu.';

function AssessmentFields({ values, showInterview, disabled, onChange }) {
  return <fieldset className="sitter-app-assessment" disabled={disabled}>
    <legend>Kiểm tra hồ sơ</legend>
    <div className="sitter-app-assessment__checks">{reviewChecks.map(([key, label]) => <label key={key}>
      <input type="checkbox" checked={values.checklist[key]}
        onChange={event => onChange({ checklist: { ...values.checklist, [key]: event.target.checked } })} />
      {label}
    </label>)}</div>
    {showInterview && <div className="sitter-app-assessment__interview">
      <label className="sitter-app-admin__search">Thời gian gọi (giờ Việt Nam)
        <input type="datetime-local" value={values.callAt} onChange={event => onChange({ callAt: event.target.value })} />
      </label>
      <Select label="Kết quả phỏng vấn" value={values.outcome} onChange={event => onChange({ outcome: event.target.value })}>
          <option value="">Chọn kết quả</option>
          <option value="PASSED">Đạt</option>
          <option value="NOT_PASSED">Không đạt</option>
          <option value="UNREACHABLE">Không liên lạc được</option>
      </Select>
      <label className="sitter-app-admin__search" htmlFor="sitter-interview-note">
        <span>Ghi chú</span>
        <textarea id="sitter-interview-note" rows="3" maxLength="2000" value={values.interviewNote}
          onChange={event => onChange({ interviewNote: event.target.value })} />
      </label>
    </div>}
  </fieldset>;
}

function dateText(value) {
  return formatVietnamDateTime(value) ?? '—';
}

function ApplicantSummary({ application }) {
  const { contact, documents, age, ageEligible } = application;
  const email = contact?.channel === 'EMAIL' ? contact.value : null;
  const phone = application.phoneNumber || (contact?.channel === 'PHONE' ? contact.value : null);
  const ageText = Number.isInteger(age) ? `${age} tuổi` : ageEligible ? 'Đủ 18 tuổi' : null;
  const birthDate = formatVietnamDate(application.dateOfBirth);
  const idLabel = documents.some(doc => doc.documentType === 'PASSPORT') ? 'Số hộ chiếu'
    : documents.some(doc => doc.documentType === 'IDENTITY_FRONT') ? 'Số CCCD' : 'Số giấy tờ định danh';
  return <>
    <div className="sitter-app-detail__title">
      <div>
        <h2>{application.displayName}</h2>
        <p>Mã hồ sơ <strong>{application.applicationCode || '—'}</strong> · Ngày nộp {dateText(application.createdAt)}</p>
      </div>
      <StateLabel state={application.state} />
    </div>
    <dl className="sitter-app-detail__facts">
      <div><dt>Ngày sinh và tuổi</dt><dd>{[birthDate, ageText].filter(Boolean).join(' · ') || '—'}</dd></div>
      <div><dt>{idLabel}</dt><dd>{application.identityNumber || '—'}</dd></div>
      <div><dt>Số điện thoại</dt><dd>{phone ? formatPhone(phone.replace(/^\+84(?=\d{9}$)/u, '0')) : '—'}</dd></div>
      <div><dt>Email</dt><dd>{email || '—'}</dd></div>
      <div><dt>Hình thức làm việc mong muốn</dt><dd>{({ FULL_TIME: 'Toàn thời gian', PART_TIME: 'Bán thời gian' })[application.employmentType] ?? 'Chưa cung cấp (hồ sơ cũ)'}</dd></div>
      <div><dt>Dịch vụ mong muốn</dt><dd>{application.requestedServices.map(requestedServiceLabel).join(' · ') || '—'}</dd></div>
      <div><dt>Khu vực mong muốn</dt><dd>{(application.workAreaLabels ?? application.workAreas).join(' · ') || '—'}</dd></div>
      <div><dt>Cập nhật gần nhất</dt><dd>{dateText(application.updatedAt)}</dd></div>
      <div className="sitter-app-detail__experience"><dt>Kinh nghiệm</dt><dd>{application.experience}</dd></div>
      {application.decisionReason && <div><dt>Lý do quyết định</dt><dd>{application.decisionReason}</dd></div>}
      {application.reapplyAt && <div><dt>Nộp lại từ</dt><dd>{dateText(application.reapplyAt)}</dd></div>}
      {application.interviewNote && <div><dt>Ghi chú phỏng vấn đã lưu (nội bộ)</dt><dd>{application.interviewNote}</dd></div>}
    </dl>
    {!contact?.value && <p role="status">Không đọc được thông tin liên hệ</p>}
  </>;
}

export function SitterApplicationReviewPage({ api = sitterApplicationAdminApi, applicationId: suppliedId }) {
  const params = useParams();
  const applicationId = suppliedId ?? params.applicationId;
  const load = useCallback(({ signal }) => api.get({ applicationId, signal }), [api, applicationId]);
  const resource = useApiResource(load);
  const [verifiedContract, setVerifiedContract] = useState(null);
  const [assessmentDraft, setAssessmentDraft] = useState(null);
  const assessmentAttempt = useRef(null);
  const [reason, setReason] = useState('');
  const [sitterStatusReason, setSitterStatusReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [toastMessage, setToastMessage] = useState('');
  const [document, setDocument] = useState(null);

  const application = resource.data;
  const savedAssessment = application?.assessment;
  const version = application?.version;
  const contractScope = `${applicationId}:${version}`;
  const onContractVerified = useCallback(verified => setVerifiedContract(verified ? contractScope : null), [contractScope]);
  const contractVerified = verifiedContract === contractScope;
  const assessmentVersion = savedAssessment?.version ?? 0;
  const assessmentScope = `${contractScope}:${assessmentVersion}`;
  const savedFields = {
    checklist: Object.fromEntries(reviewChecks.map(([key]) => [key, savedAssessment?.checklist?.[key] === true])),
    callAt: savedAssessment?.callAt ? vietnamDateTime(new Date(savedAssessment.callAt)) : '',
    outcome: savedAssessment?.outcome ?? '',
    interviewNote: application?.interviewNote ?? ''
  };
  const assessment = assessmentDraft?.scope === assessmentScope ? assessmentDraft.values : savedFields;
  const updatedChecks = reviewChecks.some(([key]) => assessment.checklist[key] !== savedFields.checklist[key]);
  const noteUpdated = application?.state === 'INTERVIEW' && assessment.interviewNote !== savedFields.interviewNote;
  const assessmentDirty = updatedChecks || assessment.callAt !== savedFields.callAt || assessment.outcome !== savedFields.outcome || noteUpdated;
  const checksComplete = Object.values(savedFields.checklist).every(Boolean);
  const interviewPassed = Boolean(savedAssessment?.callAt) && Date.parse(savedAssessment.callAt) <= Date.now() && savedFields.outcome === 'PASSED';
  const assessmentEditable = ['UNDER_REVIEW', 'INTERVIEW'].includes(application?.state);

  function updateAssessment(changes) {
    setAssessmentDraft({ scope: assessmentScope, values: { ...assessment, ...changes } });
  }

  async function saveAssessment() {
    if (busy || !assessmentDirty) return;
    if (assessment.outcome && !(Date.parse(assessment.callAt + ':00+07:00') <= Date.now())) {
      setNotice({ state: 'error', message: 'Nhập thời gian đã gọi trước khi ghi kết quả. Nếu mới hẹn gọi, hãy để trống kết quả phỏng vấn.' });
      return;
    }
    const payload = { applicationId, expectedVersion: version, expectedAssessmentVersion: assessmentVersion,
      checklist: assessment.checklist, callAt: assessment.callAt ? `${assessment.callAt}:00+07:00` : null,
      outcome: assessment.outcome || null,
      ...(application?.state === 'INTERVIEW' ? { interviewNote: assessment.interviewNote.trim() || null } : {}) };
    const fingerprint = JSON.stringify(payload);
    if (assessmentAttempt.current?.fingerprint !== fingerprint) {
      assessmentAttempt.current = { fingerprint, key: globalThis.crypto.randomUUID() };
    }
    setBusy(true); setNotice(null); setToastMessage('');
    try {
      await api.saveAssessment({ ...payload, idempotencyKey: assessmentAttempt.current.key });
      assessmentAttempt.current = null;
      setAssessmentDraft(null);
      setToastMessage(ASSESSMENT_SAVED_MESSAGE);
      resource.retry();
    } catch (error) {
      setNotice({ state: error?.status === 403 ? 'forbidden' : 'error', message: error?.code === 'VERSION_CONFLICT'
        ? 'Thẩm định đã thay đổi. Tải lại hồ sơ trước khi lưu.'
        : error?.status === 422 ? 'Kiểm tra lại thời gian gọi, kết quả phỏng vấn và ghi chú.'
          : 'Chưa xác nhận được kết quả lưu thẩm định. Vui lòng thử lại.' });
    } finally { setBusy(false); }
  }

  async function startReview(interview = false) {
    setBusy(true); setNotice(null);
    try {
      await (interview === true ? api.startInterview : api.startReview)({ applicationId, expectedVersion: resource.data.version });
      setNotice({ state: 'success', message: interview === true
        ? 'Đã chuyển hồ sơ sang phỏng vấn. Bạn có thể theo dõi kết quả email thông báo bên dưới.'
        : 'Đã bắt đầu thẩm định hồ sơ. Bạn có thể theo dõi kết quả email thông báo bên dưới.' });
      resource.retry();
    } catch (error) {
      setNotice({ state: error?.status === 403 ? 'forbidden' : 'error', message: error?.code === 'CSRF_NOT_READY'
        ? 'Bảo vệ phiên thao tác Admin chưa được kết nối.' : error?.code === 'APPLICATION_CHECKLIST_REQUIRED'
          ? checklistRequired : 'Không thể bắt đầu thẩm định. Tải lại hồ sơ để kiểm tra phiên bản.' });
    } finally { setBusy(false); }
  }

  async function decide(action) {
    if (reason.trim().length < 3) {
      setNotice({ state: 'error', message: action === 'REJECT' ? 'Nhập lý do từ chối, tối thiểu 3 ký tự.' : 'Nhập lý do duyệt, tối thiểu 3 ký tự.' });
      return;
    }
    setBusy(true); setNotice(null);
    try {
      const result = await api.decide({ applicationId, action, reason: reason.trim(),
        interviewNote: assessment.interviewNote.trim(), expectedVersion: resource.data.version });
      setNotice({ state: result.data?.state === 'REJECTED' ? 'pending' : 'success',
        message: result.data?.state === 'REJECTED'
          ? `Đã từ chối hồ sơ. Ứng viên có thể xem lý do và thời hạn nộp lại từ ${dateText(result.data.reapplyAt)} trong hồ sơ của mình. Kết quả email thông báo được hiển thị bên dưới.`
          : 'Đơn ứng tuyển đã được duyệt. Tài khoản người chăm sóc đã sẵn sàng và email chào mừng đã được gửi.' });
      resource.retry();
    } catch (error) {
      const message = error?.code === 'CSRF_NOT_READY' ? 'Bảo vệ phiên thao tác Admin chưa được kết nối.'
        : error?.code === 'SIGNED_CONTRACT_REQUIRED' ? 'Cần soạn, chốt bản in và xác minh hợp đồng đã được hai bên ký trước khi duyệt.'
        : error?.code === 'APPLICATION_CHECKLIST_REQUIRED' ? checklistRequired
        : error?.code === 'APPLICATION_INTERVIEW_REQUIRED' ? interviewRequired
        : error?.code === 'APPLICATION_STAGE_REQUIRED' ? 'Cần hoàn tất bước thẩm định và chuyển sang phỏng vấn trước khi quyết định.'
        : error?.code === 'VERSION_CONFLICT' ? 'Hồ sơ đã được cập nhật. Hãy tải lại trước khi quyết định.'
          : 'Không thể lưu quyết định. Hãy kiểm tra hồ sơ và thử lại.';
      setNotice({ state: error?.status === 403 ? 'forbidden' : 'error', message });
    } finally { setBusy(false); }
  }

  async function changeSitterStatus(action) {
    if (sitterStatusReason.trim().length < 3) {
      setNotice({ state: 'error', message: 'Nhập lý do trạng thái, tối thiểu 3 ký tự.' });
      return;
    }
    setBusy(true); setNotice(null);
    try {
      const result = await api.changeSitterStatus({ applicationId, action,
        reason: sitterStatusReason.trim(), expectedVersion: resource.data.sitterStatus.version });
      setNotice({ state: 'success', message: result.data?.status === 'SUSPENDED'
        ? 'Đã tạm ngưng Sitter. Quyền đọc lịch sử và phiên đăng nhập được giữ nguyên.'
        : 'Đã khôi phục trạng thái Sitter. Lý do thao tác đã được ghi audit.' });
      resource.retry();
    } catch (error) {
      const message = error?.code === 'CSRF_NOT_READY' ? 'Bảo vệ phiên thao tác Admin chưa được kết nối.'
        : error?.code === 'VERSION_CONFLICT' ? 'Trạng thái đã được cập nhật. Hãy tải lại trước khi thử lại.'
          : 'Không thể cập nhật trạng thái Sitter. Hãy kiểm tra hồ sơ và thử lại.';
      setNotice({ state: error?.status === 403 ? 'forbidden' : 'error', message });
    } finally { setBusy(false); }
  }

  return <main className="sitter-app-admin" aria-labelledby="sitter-review-title">
    <Toast message={toastMessage} onClose={() => setToastMessage('')} />
    <header className="sitter-app-admin__header"><div>
      <h1 id="sitter-review-title">Chi tiết hồ sơ ứng tuyển</h1>
    </div>
      <Link className="pwc-button pwc-button--secondary" to="/admin/sitter-applications">Danh sách hồ sơ ứng tuyển</Link>
    </header>
    {notice && <Notice state={notice.state} title="Kết quả thao tác"><p>{notice.message}</p></Notice>}
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải hồ sơ"><p>Đang tải thông tin được phân quyền.</p></Notice>}
    {resource.status === 'pending' && <Notice state="pending" title="Đang chờ máy chủ"><p>Chưa nhận được hồ sơ hoàn chỉnh.</p></Notice>}
    {resource.status === 'forbidden' && <Notice state="forbidden" title="Không có quyền"><p>Chỉ Admin được mở chi tiết hồ sơ.</p></Notice>}
    {resource.status === 'error' && <Notice state="error" title="Không thể tải hồ sơ"><p>Hồ sơ không tồn tại hoặc chưa thể truy cập.</p>
      <Button variant="secondary" onClick={resource.retry}>Thử lại</Button></Notice>}
    {resource.status === 'success' && <>
      <ol className="sitter-app-progress" aria-label="Tiến trình xét duyệt">
        {[['PENDING', 'Tiếp nhận'], ['UNDER_REVIEW', 'Thẩm định'], ['INTERVIEW', 'Phỏng vấn'],
          [resource.data.state === 'REJECTED' ? 'REJECTED' : 'APPROVED', 'Quyết định']].map(([state, label]) => {
            const event = resource.data.timeline?.find(row => row.state === state);
            return <li key={state} aria-current={resource.data.state === state ? 'step' : undefined}>
              <strong>{label}</strong><small>{event ? dateText(event.occurredAt) : 'Chưa ghi nhận'}</small></li>;
          })}
      </ol>
      <section className="sitter-app-detail" aria-label="Thông tin hồ sơ">
        <ApplicantSummary application={application} />
        <section aria-labelledby="sitter-app-documents-title">
          <h3 id="sitter-app-documents-title">Tài liệu riêng tư ({resource.data.documents.length})</h3>
          {resource.data.documents.length ? <ul className="sitter-app-detail__documents">{resource.data.documents.map(document => <li key={document.documentId}>
            <Button variant="secondary" onClick={() => setDocument(document)}>Xem {APPLICATION_DOCUMENT_LABELS[document.documentType] ?? 'tài liệu bổ sung'}</Button>
          </li>)}</ul> : <p>Chưa có tài liệu.</p>}
        </section>
        {['INTERVIEW','APPROVED'].includes(resource.data.state) && <EmploymentContractEditor application={resource.data} onVerified={onContractVerified} />}
        {!assessmentEditable && savedAssessment && <AssessmentFields values={savedFields} showInterview disabled />}
        {['PENDING', 'UNDER_REVIEW', 'INTERVIEW'].includes(resource.data.state) && <section className="sitter-app-review-form" aria-label="Ghi nhận thẩm định">
          <p>Chỉ duyệt khi đã hoàn tất thẩm định và có hợp đồng đã ký. Hình thức làm việc trong hồ sơ là nguyện vọng; hợp đồng, ca làm và quyền nhận việc được quản lý riêng.</p>
          {resource.data.state === 'PENDING' && <Button variant="secondary" disabled={busy} onClick={startReview}>Bắt đầu thẩm định</Button>}
          {assessmentEditable && <>
            <AssessmentFields values={assessment} showInterview={resource.data.state === 'INTERVIEW'} disabled={busy} onChange={updateAssessment} />
            <Button variant="secondary" disabled={busy || !assessmentDirty} onClick={saveAssessment}>Lưu thẩm định</Button>
            {assessmentDirty && <p>Lưu thẩm định để các thay đổi có hiệu lực.</p>}
            {!checksComplete && <p>{checklistRequired}</p>}
          </>}
          {resource.data.state === 'UNDER_REVIEW' && <Button variant="secondary" disabled={busy || !checksComplete || assessmentDirty}
            onClick={() => startReview(true)}>Chuyển sang phỏng vấn</Button>}
          {resource.data.state !== 'INTERVIEW' && <Notice state="pending" title="Hoàn tất từng bước xét duyệt">Bắt đầu thẩm định, kiểm tra giấy tờ rồi chuyển hồ sơ sang phỏng vấn. Chỉ quyết định sau khi đã đến bước phỏng vấn. Mỗi lần chuyển trạng thái đều tạo email thông báo cho ứng viên.</Notice>}
          {resource.data.state === 'INTERVIEW' && <>
          <label className="sitter-app-admin__search" htmlFor="sitter-decision-reason">
            <span>Lý do quyết định</span>
            <textarea id="sitter-decision-reason" rows="3" maxLength="1000" value={reason}
              onChange={event => setReason(event.target.value)} />
          </label>
          {!contractVerified && <p>Hoàn tất xác minh hợp đồng đã ký ở phần trên để bật quyết định duyệt.</p>}
          {!interviewPassed && <p>{interviewRequired}</p>}
          <div className="sitter-app-review-form__actions">
            <Button loading={busy} disabled={!contractVerified || !checksComplete || !interviewPassed || assessmentDirty}
              onClick={() => decide('APPROVE')}>Duyệt và cấp quyền Pet Sitter</Button>
            <Button variant="danger" loading={busy} onClick={() => decide('REJECT')}>Từ chối hồ sơ</Button>
          </div>
          </>}
        </section>}
        <section className="sitter-app-email-status" aria-label="Email cập nhật hồ sơ"><h3>Email thông báo</h3>
          <Button variant="secondary" onClick={resource.retry}>Cập nhật kết quả email</Button>
          {resource.data.emailNotifications?.length ? <ul>{resource.data.emailNotifications.map(mail => <li key={mail.version}>
            <StateLabel state={mail.state} /><span>{({ PENDING: 'Đang chờ gửi', SENDING: 'Đang gửi', ACCEPTED: 'SMTP đã tiếp nhận', FAILED: 'Gửi thất bại', UNKNOWN: 'Cần kiểm tra kết quả gửi', SKIPPED: 'Chưa có email đã xác minh để gửi' })[mail.deliveryState]}</span>
          </li>)}</ul> : <p>Chưa có bản ghi email cho hồ sơ này. Hệ thống sẽ thông báo từ lần cập nhật tiếp theo.</p>}
          <p className="sitter-app-private-note">SMTP tiếp nhận chưa đồng nghĩa người nhận đã đọc hoặc thư đã tới inbox.</p>
        </section>
        {resource.data.state === 'APPROVED' && resource.data.sitterStatus && <section className="sitter-app-review-form" aria-label="Trạng thái Sitter">
          <h3>Trạng thái tài khoản Sitter</h3>
          <p>Hiện tại: <strong>{resource.data.sitterStatus.status === 'SUSPENDED' ? 'Tạm ngưng' : 'Đang hoạt động'}</strong></p>
          {resource.data.sitterStatus.reason && <p>Lý do gần nhất: {resource.data.sitterStatus.reason}</p>}
          <label className="sitter-app-admin__search" htmlFor="sitter-status-reason">
            <span>Lý do thay đổi trạng thái</span>
            <textarea id="sitter-status-reason" rows="3" maxLength="1000" value={sitterStatusReason}
              onChange={event => setSitterStatusReason(event.target.value)} />
          </label>

          <div className="sitter-app-review-form__actions">
            {resource.data.sitterStatus.status === 'ACTIVE'
              ? <Button variant="danger" loading={busy} onClick={() => changeSitterStatus('SUSPEND')}>Tạm ngưng Sitter</Button>
              : <Button loading={busy} onClick={() => changeSitterStatus('REINSTATE')}>Khôi phục Sitter</Button>}
          </div>
        </section>}
      </section>
    </>}
    {document && <ApplicationDocumentDialog api={api} applicationId={applicationId} document={document} onClose={() => setDocument(null)} />}
  </main>;
}
