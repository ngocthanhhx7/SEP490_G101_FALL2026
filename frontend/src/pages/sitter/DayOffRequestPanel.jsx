import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Notice } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { formatDayOffDate, parseDayOffDate } from '../../utils/day-off-date.js';
import { DayOffDateInput } from './DayOffDateInput.jsx';
import './day-off-request.css';

const SERVICE_TIME_ZONE = 'Asia/Ho_Chi_Minh';

export function getServiceCalendarDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SERVICE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function makeIdempotencyKey() {
  if (typeof globalThis.crypto?.randomUUID !== 'function') {
    throw new Error('Secure idempotency key generation is unavailable');
  }
  return globalThis.crypto.randomUUID();
}

function safeErrorText(error) {
  if (error?.code === 'CONTRACT_REQUIRED') return 'Cần có hợp đồng đang hiệu lực và đã xác minh để gửi đơn nghỉ.';
  if (error?.code === 'STAFF_REVIEW_REQUIRED') return 'Có quá nhiều ca bị ảnh hưởng. Vui lòng liên hệ nhân viên để kiểm tra trước.';
  if (error?.code === 'VERSION_CONFLICT') return 'Lịch đã thay đổi. Tải lại dữ liệu trước khi gửi yêu cầu mới.';
  if (error?.code === 'INVALID_STATE') return 'Khoảng ngày này đã có một yêu cầu đang xử lý.';
  if (error?.code === 'WITHDRAWAL_REQUIRED') return 'Có buổi chăm sóc hoặc lịch tại cửa hàng sắp bắt đầu trong vòng 12 giờ hoặc đã check-in. Hãy rút ca chăm sóc hoặc nhờ nhân viên xử lý lịch tại cửa hàng trước khi gửi đơn.';
  if (error?.code === 'VALIDATION_FAILED') return 'Thông tin đơn không hợp lệ. Kiểm tra ngày và lý do nghỉ.';
  if (error?.status === 403) return 'Tài khoản hiện không có quyền gửi yêu cầu ngày nghỉ.';
  return 'Không thể gửi yêu cầu lúc này. Hãy kiểm tra thông tin và thử lại.';
}

function requestStateLabel(state) {
  if (state === 'PENDING') return 'Chờ nhân viên duyệt';
  if (state === 'APPROVED') return 'Đã duyệt';
  if (state === 'REJECTED') return 'Bị từ chối';
  if (state === 'WITHDRAWN') return 'Đã rút đơn';
  return 'Đang được xử lý';
}

function isAcknowledgementUncertain(error) {
  return !error?.status || error.status >= 500 || error.code === 'TIMEOUT' || error.code === 'NETWORK_ERROR';
}

/** UC-79 Pet Sitter screen; the production route injects its session-scoped API. */
export function DayOffRequestPanel({ api, now = new Date(), idempotencyKeyFactory = makeIdempotencyKey }) {
  if (typeof api?.load !== 'function' || typeof api?.submitDayOffRequest !== 'function') {
    throw new TypeError('DayOffRequestPanel requires load and submitDayOffRequest adapters');
  }

  const resource = useApiResource(api.load);
  const today = getServiceCalendarDate(now);
  const [dates, setDates] = useState(() => ({
    startDate: formatDayOffDate(today), endDate: formatDayOffDate(today)
  }));
  const startIso = parseDayOffDate(dates.startDate);
  const endIso = parseDayOffDate(dates.endDate);
  const [reason, setReason] = useState('');
  const [affected, setAffected] = useState({ status: 'loading', visits: [], grooming: [], withdrawalRequired: false });
  const [fieldErrors, setFieldErrors] = useState({});
  const [submission, setSubmission] = useState({ status: 'idle' });
  const [withdrawal, setWithdrawal] = useState(null);
  const withdrawCommand = useRef(null);
  const operation = useRef(null);
  const formRef = useRef(null);
  const loading = submission.status === 'submitting';
  const awaitingAcknowledgement = submission.status === 'awaiting-acknowledgement';
  const freezeForm = loading || awaitingAcknowledgement || Boolean(withdrawal?.busy || withdrawal?.uncertain);
  useEffect(() => {
    if (!startIso || !endIso || startIso < today || endIso < startIso) {
      setAffected({ status: 'invalid', visits: [], grooming: [], withdrawalRequired: false });
      return;
    }
    if (typeof api.previewAffectedVisits !== 'function') {
      setAffected({ status: 'success', visits: [], grooming: [], withdrawalRequired: false });
      return;
    }
    const controller = new AbortController();
    setAffected({ status: 'loading', visits: [], grooming: [], withdrawalRequired: false });
    api.previewAffectedVisits({ startDate: startIso, endDate: endIso, signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setAffected({ status: 'success', visits: result.visits ?? [],
        grooming: result.grooming ?? [],
        withdrawalRequired: result.withdrawalRequired === true });
    }).catch(() => {
      if (!controller.signal.aborted) setAffected({ status: 'error', visits: [], grooming: [], withdrawalRequired: false });
    });
    return () => controller.abort();
  }, [api, startIso, endIso, today]);

  function changeDate(field, value) {
    setDates(current => ({ ...current, [field]: value }));
    setFieldErrors(current => ({ ...current, [field]: undefined }));
    if (submission.status === 'error') {
      setSubmission({ status: 'idle' });
      operation.current = null;
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (loading || withdrawal?.busy || withdrawal?.uncertain) return;
    if (resource.status === 'loading' || resource.status === 'pending' || resource.status === 'forbidden') return;
    const errors = {};
    if (!startIso) errors.startDate = 'Nhập ngày hợp lệ theo định dạng dd/mm/yyyy.';
    else if (startIso < today) errors.startDate = 'Ngày bắt đầu không được ở trong quá khứ theo giờ Việt Nam.';
    if (!endIso) errors.endDate = 'Nhập ngày hợp lệ theo định dạng dd/mm/yyyy.';
    else if (startIso && endIso < today) errors.endDate = 'Ngày kết thúc không được ở trong quá khứ theo giờ Việt Nam.';
    if (startIso && endIso && endIso < startIso) {
      errors.endDate = 'Ngày kết thúc phải cùng ngày hoặc sau ngày bắt đầu.';
    }
    if (!reason.trim() || reason.trim().length > 1000) errors.reason = 'Vui lòng nhập lý do nghỉ từ 1 đến 1000 ký tự.';
    const availabilityVersion = resource.data?.expectedVersion;
    if (!Number.isSafeInteger(availabilityVersion) || availabilityVersion < 0) {
      setSubmission({ status: 'error', message: 'Chưa tải được phiên bản lịch hợp lệ. Hãy tải lại lịch.' });
      return;
    }
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setSubmission({ status: 'idle' });
      return;
    }
    if (affected.status !== 'success' || affected.withdrawalRequired) {
      setSubmission({ status: 'error', message: affected.withdrawalRequired
        ? safeErrorText({ code: 'WITHDRAWAL_REQUIRED' })
        : 'Chưa tải được các buổi chăm sóc bị ảnh hưởng. Vui lòng kiểm tra lại.' });
      return;
    }

    const payload = { startDate: startIso, endDate: endIso, reason: reason.trim(), expectedVersion: availabilityVersion };
    const signature = JSON.stringify(payload);
    if (!operation.current || operation.current.signature !== signature) {
      try {
        const idempotencyKey = idempotencyKeyFactory();
        if (typeof idempotencyKey !== 'string' || idempotencyKey.length === 0) throw new Error('Invalid idempotency key');
        operation.current = { signature, idempotencyKey };
      } catch {
        setSubmission({ status: 'error', message: 'Không thể tạo mã an toàn cho yêu cầu. Hãy tải lại trang và thử lại.' });
        return;
      }
    }
    setFieldErrors({});
    setSubmission({ status: 'submitting' });

    try {
      const result = await api.submitDayOffRequest({
        ...payload,
        idempotencyKey: operation.current.idempotencyKey
      });
      if (result?.pending === true) {
        setSubmission({ status: 'awaiting-acknowledgement' });
        return;
      }
      if (!result?.request || result.request.state !== 'PENDING' || typeof result.request.id !== 'string') {
        setSubmission({ status: 'awaiting-acknowledgement' });
        return;
      }
      operation.current = null;
      setSubmission({ status: 'accepted', result });
      resource.retry();
    } catch (error) {
      if (error?.status === 403) {
        operation.current = null;
        setSubmission({ status: 'forbidden' });
      } else if (isAcknowledgementUncertain(error)) {
        setSubmission({ status: 'awaiting-acknowledgement', error });
      } else {
        operation.current = null;
        setSubmission({ status: 'error', message: safeErrorText(error), code: error?.code });
      }
    }
  }

  const savedRequests = Array.isArray(resource.data?.requests) ? resource.data.requests : [];
  const confirmedRequest = submission.status === 'accepted' ? submission.result.request : null;
  const requests = confirmedRequest && !savedRequests.some(request => request.id === confirmedRequest.id)
    ? [...savedRequests, confirmedRequest]
    : savedRequests;

  async function withdraw(request) {
    if (withdrawal?.busy || loading || awaitingAcknowledgement || typeof api.withdraw !== 'function') return;
    if (!withdrawCommand.current) {
      if (!Number.isSafeInteger(request.version) || request.state !== 'PENDING') return;
      try {
        withdrawCommand.current = { id: request.id, version: request.version, key: makeIdempotencyKey() };
      } catch {
        setWithdrawal({ id: request.id, message: 'Không thể tạo mã an toàn cho thao tác rút đơn. Vui lòng tải lại trang.' });
        return;
      }
    }
    const command = withdrawCommand.current;
    if (request.id !== command.id) return;
    setWithdrawal({ id: command.id, busy: true });
    try {
      const result = await api.withdraw(command.id, command.version, command.key);
      if (result?.pending || result?.id !== command.id || result.state !== 'WITHDRAWN') {
        setWithdrawal({ id: command.id, uncertain: true, message: 'Chưa xác nhận được kết quả rút đơn. Hãy kiểm tra lại cùng yêu cầu.' });
        return;
      }
      withdrawCommand.current = null;
      setSubmission({ status: 'idle' });
      setWithdrawal({ id: command.id, confirmed: true, message: 'Đã rút đơn nghỉ. Các ca đã nhận không thay đổi.' });
      resource.retry();
    } catch (error) {
      if (isAcknowledgementUncertain(error)) {
        setWithdrawal({ id: command.id, uncertain: true, message: 'Chưa xác nhận được kết quả rút đơn. Hãy kiểm tra lại cùng yêu cầu.' });
      } else {
        withdrawCommand.current = null;
        setWithdrawal({ id: command.id, message: error?.code === 'WITHDRAWAL_REQUIRED'
          ? 'Có ca sắp bắt đầu hoặc đã check-in. Hãy liên hệ nhân viên để xử lý đơn nghỉ.'
          : 'Không rút được đơn. Vui lòng tải lại và kiểm tra trạng thái.' });
        resource.retry();
      }
    }
  }

  if (resource.status === 'loading') {
    return <section className="day-off-request" aria-labelledby="day-off-title">
      <h1 id="day-off-title">Ngày nghỉ của tôi</h1>
      <Notice state="loading" title="Đang tải lịch nghỉ"><p>Đang lấy lịch và các yêu cầu gần đây.</p></Notice>
    </section>;
  }
  if (resource.status === 'pending') {
    return <section className="day-off-request" aria-labelledby="day-off-title">
      <h1 id="day-off-title">Ngày nghỉ của tôi</h1>
      <Notice state="pending" title="Đang chờ xác nhận lịch"><p>Máy chủ chưa xác nhận dữ liệu lịch. Yêu cầu chưa được xem là đã gửi.</p>
        <Button variant="secondary" onClick={resource.retry}>Thử tải lại</Button></Notice>
    </section>;
  }
  if (resource.status === 'forbidden' || submission.status === 'forbidden') {
    return <section className="day-off-request" aria-labelledby="day-off-title">
      <h1 id="day-off-title">Ngày nghỉ của tôi</h1>
      <Notice state="forbidden" title="Không có quyền truy cập"><p>Chỉ Pet Sitter được quản lý yêu cầu ngày nghỉ của chính mình.</p></Notice>
    </section>;
  }
  if (resource.status === 'error') {
    return <section className="day-off-request" aria-labelledby="day-off-title">
      <h1 id="day-off-title">Ngày nghỉ của tôi</h1>
      <Notice state="error" title="Không tải được lịch"><p>Dữ liệu lịch chưa sẵn sàng. Hãy thử tải lại.</p>
        <Button variant="secondary" onClick={resource.retry}>Thử tải lại</Button></Notice>
    </section>;
  }

  const retrySameCommand = () => {
    formRef.current?.requestSubmit();
  };
  const submissionNotice = submission.status === 'awaiting-acknowledgement'
    ? <Notice state="pending" title="Đang xác nhận yêu cầu">
      <p>Chưa có xác nhận từ máy chủ. Nếu gửi lại, hệ thống sẽ kiểm tra cùng một yêu cầu.</p>
      <Button variant="secondary" onClick={retrySameCommand}>Kiểm tra lại cùng yêu cầu</Button>
    </Notice>
    : submission.status === 'accepted'
      ? <div className="day-off-request__accepted" aria-live="polite">
        <Notice state="success" title="Yêu cầu đã gửi đến nhân viên">
          <p>Yêu cầu đang chờ nhân viên duyệt. Lịch hiện có được giữ nguyên cho đến khi có quyết định.</p>
        </Notice>
        {(submission.result.conflicts?.count > 0 || submission.result.grooming?.count > 0) && <Notice state="warning" title="Có công việc trong những ngày nghỉ">
          <p>{submission.result.conflicts?.count ?? 0}{submission.result.conflicts?.hasMore ? '+' : ''} buổi chăm sóc và {submission.result.grooming?.count ?? 0} lịch tại cửa hàng cần nhân viên xử lý. Thông tin khách hàng không hiển thị ở đây.</p>
        </Notice>}
      </div>
      : submission.status === 'error'
        ? <Notice state="error" title="Chưa gửi được yêu cầu"><p>{submission.message || safeErrorText({ code: submission.code })}</p>
          {submission.code === 'VERSION_CONFLICT' && <Button variant="secondary" onClick={resource.retry}>Tải lại lịch</Button>}
        </Notice>
        : null;

  return <section className="day-off-request" aria-labelledby="day-off-title">
    <header className="day-off-request__header">
      <p className="day-off-request__eyebrow">Lịch làm việc</p>
      <h1 id="day-off-title">Ngày nghỉ của tôi</h1>
      <p>Chọn ngày theo lịch Việt Nam. Yêu cầu sẽ chờ nhân viên duyệt và không tự thay đổi lịch đã xác nhận.</p>
    </header>

    {submissionNotice}

    <section className="day-off-request__history" aria-labelledby="day-off-history-title">
      <h2 id="day-off-history-title">Yêu cầu gần đây</h2>
      {withdrawal?.message && <p role={withdrawal.confirmed ? 'status' : 'alert'}>{withdrawal.message}</p>}
      {requests.length === 0
        ? <Notice state="empty" title="Chưa có yêu cầu ngày nghỉ"><p>Bạn có thể gửi yêu cầu cho ngày sắp tới bên dưới.</p></Notice>
        : <div className="day-off-request__history-table"><table>
          <thead><tr><th>Ngày nghỉ</th><th>Lý do</th><th>Gửi lúc</th><th>Trạng thái</th><th>Ghi chú nhân viên</th><th>Thao tác</th></tr></thead>
          <tbody>{requests.map(request => <tr key={request.id}>
            <td data-label="Ngày nghỉ"><strong>{request.startDate === request.endDate ? formatDayOffDate(request.startDate)
              : `${formatDayOffDate(request.startDate)} đến ${formatDayOffDate(request.endDate)}`}</strong></td>
            <td data-label="Lý do">{request.reason ?? '—'}</td>
            <td data-label="Gửi lúc">{request.sentAt ? new Date(request.sentAt).toLocaleString('vi-VN', { timeZone: SERVICE_TIME_ZONE }) : '—'}</td>
            <td data-label="Trạng thái">{requestStateLabel(withdrawal?.confirmed && withdrawal.id === request.id ? 'WITHDRAWN' : request.state)}</td>
            <td data-label="Ghi chú">{request.staffNote || '—'}</td>
            <td data-label="Thao tác">{typeof api.withdraw === 'function' && request.state === 'PENDING' && Number.isSafeInteger(request.version) &&
              !(withdrawal?.confirmed && withdrawal.id === request.id) && <Button type="button" variant="secondary"
              disabled={loading || awaitingAcknowledgement || withdrawal?.busy || (withdrawal?.uncertain && withdrawal.id !== request.id)}
              onClick={() => withdraw(request)}>{withdrawal?.uncertain && withdrawal.id === request.id ? 'Kiểm tra lại rút đơn' : 'Rút đơn'}</Button>}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>

    <form ref={formRef} className="day-off-request__form" onSubmit={submit} noValidate>
      <h2>Gửi yêu cầu ngày nghỉ</h2>
      <p className="day-off-request__hint">Nhập ngày theo định dạng dd/mm/yyyy. Khoảng ngày tính cả ngày bắt đầu và ngày kết thúc.</p>
      <div className="day-off-request__dates">
        <DayOffDateInput label="Ngày bắt đầu" name="startDate" value={dates.startDate} min={today}
          onChange={value => changeDate('startDate', value)} error={fieldErrors.startDate}
          disabled={freezeForm || !Number.isSafeInteger(resource.data?.expectedVersion)} />
        <DayOffDateInput label="Ngày kết thúc" name="endDate" value={dates.endDate} min={today}
          onChange={value => changeDate('endDate', value)} error={fieldErrors.endDate}
          disabled={freezeForm || !Number.isSafeInteger(resource.data?.expectedVersion)} />
      </div>
      <label className="day-off-request__reason">Lý do nghỉ (bắt buộc)
        <textarea name="reason" rows={3} maxLength={1000} required value={reason} disabled={freezeForm}
          onChange={event => { setReason(event.target.value); setFieldErrors(current => ({ ...current, reason: undefined })); }} />
        {fieldErrors.reason && <span role="alert">{fieldErrors.reason}</span>}
      </label>
      <section className="day-off-request__affected" aria-label="Các buổi trong những ngày này">
        <h3>Các buổi trong những ngày này</h3>
        {affected.status === 'invalid' && <p>Nhập khoảng ngày hợp lệ theo định dạng dd/mm/yyyy để xem lịch bị ảnh hưởng.</p>}
        {affected.status === 'loading' && <p>Đang kiểm tra lịch chăm sóc và lịch tại cửa hàng…</p>}
        {affected.status === 'error' && <p role="alert">Không tải được lịch chăm sóc và lịch tại cửa hàng. Vui lòng chọn lại ngày hoặc tải lại trang.</p>}
        {affected.status === 'success' && affected.visits.length === 0 && affected.grooming.length === 0 &&
          <p>Không có buổi chăm sóc hay lịch tại cửa hàng bị ảnh hưởng.</p>}
        {affected.status === 'success' && affected.visits.length > 0 && <ul>
          {affected.visits.map(visit => <li key={visit.id}>
            Chăm sóc: {visit.serviceName} — {new Date(visit.startAt).toLocaleString('vi-VN', { timeZone: SERVICE_TIME_ZONE })}
            {' '}<Link className="pwc-action-link" to={`/sitter/visits/${visit.id}`}>Xem buổi / rút ca</Link>
          </li>)}
        </ul>}
        {affected.status === 'success' && affected.grooming.length > 0 && <ul>
          {affected.grooming.map(appointment => <li key={appointment.id}>
            Tại cửa hàng {appointment.code} — {new Date(appointment.startAt).toLocaleString('vi-VN', { timeZone: SERVICE_TIME_ZONE })}
            {': '}{appointment.pets.map(pet => pet.name).join(', ')}
            {appointment.checkedIn && ' (đã check-in)'}
          </li>)}
        </ul>}
        {affected.withdrawalRequired && <p role="alert">Có buổi chăm sóc hoặc lịch tại cửa hàng bắt đầu trong chưa đầy 12 giờ hoặc đã check-in.
          Vui lòng rút ca chăm sóc; với lịch tại cửa hàng, hãy liên hệ nhân viên để phân công người khác hoặc hủy miễn phí trước khi xin nghỉ.</p>}
      </section>
      <Button type="submit" loading={loading} loadingLabel="Đang gửi yêu cầu…"
        disabled={freezeForm || !['success', 'invalid'].includes(affected.status) || affected.withdrawalRequired ||
          !Number.isSafeInteger(resource.data?.expectedVersion)}>
        Gửi yêu cầu ngày nghỉ
      </Button>
    </form>
  </section>;
}
