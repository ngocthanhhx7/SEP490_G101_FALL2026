import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  GROOMING_NO_SHOW_GRACE_MINUTES, GROOMING_PET_STATUS_LABELS, GROOMING_REFUND_STATUS_LABELS,
  GROOMING_STATUS_LABELS, MSG142
} from '../../constants/grooming-messages.js';
import { bookingMoney } from '../../utils/booking-presentation.js';
import { formatVietnamDateTime } from '../../utils/system-settings-format.js';
import { CounterProfileCorrection } from './CounterProfileCorrection.jsx';
import './day-off-review.css';
import './staff-grooming-resolution.css';

const LIST_FILTERS = [
  ['', 'Tất cả'],
  ['BOOKED', GROOMING_STATUS_LABELS.BOOKED],
  ['CHECKED_IN', GROOMING_STATUS_LABELS.CHECKED_IN],
  ['NO_SHOW', GROOMING_STATUS_LABELS.NO_SHOW],
  ['CANCELLED', GROOMING_STATUS_LABELS.CANCELLED],
  ['HANDED_BACK_PAID', GROOMING_STATUS_LABELS.HANDED_BACK_PAID]
];

function canShowNoShow(doc) {
  if (!doc) return false;
  if (typeof doc.canShowNoShowAction === 'boolean') return doc.canShowNoShowAction;
  return doc.status === 'BOOKED' && !doc.checkInAt && !doc.pickedUpAt
    && (doc.pets ?? []).every(pet => ['BOOKED', 'CANCELLED_NO_CHARGE'].includes(pet.status) && !pet.assignedSitterId);
}

function canMarkNoShowNow(doc) {
  if (!canShowNoShow(doc)) return false;
  if (typeof doc.canMarkNoShow === 'boolean') return doc.canMarkNoShow;
  const startMs = Date.parse(doc.startAt ?? '');
  const nowMs = doc.serverNow ? Date.parse(doc.serverNow) : Date.now();
  return Number.isFinite(startMs) && Number.isFinite(nowMs)
    && nowMs >= startMs + GROOMING_NO_SHOW_GRACE_MINUTES * 60000;
}

export function StaffGroomingResolutionPage({ api }) {
  const [params, setParams] = useSearchParams();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [record, setRecord] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [action, setAction] = useState(null);
  const [choices, setChoices] = useState([]);
  const [sitterId, setSitterId] = useState('');
  const [reason, setReason] = useState('');
  const [called, setCalled] = useState(false);
  const [pickupState, setPickupState] = useState('');
  const [refunds, setRefunds] = useState({ key: null, status: 'idle', items: [] });
  const [searchStatus, setSearchStatus] = useState('idle');
  const [searchRevision, setSearchRevision] = useState(0);
  const [refundRevision, setRefundRevision] = useState(0);
  const [statusFilter, setStatusFilter] = useState('');
  const [listState, setListState] = useState({ status: 'idle', items: [] });
  const [listRevision, setListRevision] = useState(0);
  const generation = useRef(0);
  const activeCode = params.get('code') ?? '';
  const selectedRecord = record?.code === activeCode ? record : null;
  const refundKey = selectedRecord ? `${selectedRecord.id}:${selectedRecord.version}` : null;
  const activeRefunds = refundKey && refunds.key === refundKey ? refunds : { status: 'loading', items: [] };
  const supportsList = typeof api?.list === 'function';

  useEffect(() => {
    if (!supportsList) return undefined;
    let alive = true;
    setListState(current => ({ status: 'loading', items: current.items }));
    api.list({ status: statusFilter || undefined }).then(result => {
      if (!alive) return;
      setListState({ status: 'success', items: result?.items ?? [] });
    }).catch(() => {
      if (!alive) return;
      setListState({ status: 'error', items: [] });
    });
    return () => { alive = false; };
  }, [api, supportsList, statusFilter, listRevision]);

  useEffect(() => {
    const current = activeCode;
    const token = ++generation.current;
    setRecord(null);
    setRefunds({ key: null, status: 'idle', items: [] });
    if (!current) { setSearchStatus('idle'); return; }
    let alive = true;
    setSearchStatus('loading');
    api.search(current).then(row => {
      if (!alive || token !== generation.current) return;
      setRecord(row);
      setSearchStatus(row ? 'success' : 'empty');
    }).catch(() => {
      if (!alive || token !== generation.current) return;
      setSearchStatus('error');
      setError('Không tải được lịch grooming.');
    });
    return () => { alive = false; };
  }, [api, activeCode, searchRevision]);

  useEffect(() => {
    if (!refundKey) return;
    let active = true;
    setRefunds({ key: refundKey, status: 'loading', items: [] });
    if (typeof api.refunds !== 'function') {
      setRefunds({ key: refundKey, status: 'error', items: [] });
      return () => { active = false; };
    }
    api.refunds(selectedRecord.id).then(result => {
      if (active) setRefunds({ key: refundKey, status: 'success', items: result.items ?? [] });
    }).catch(() => {
      if (active) setRefunds({ key: refundKey, status: 'error', items: [] });
    });
    return () => { active = false; };
  }, [api, refundKey, selectedRecord?.id, refundRevision]);

  function openAppointmentCode(targetCode) {
    if (busy) return;
    generation.current++;
    setCode(targetCode);
    setRecord(null);
    setRefunds({ key: null, status: 'idle', items: [] });
    setSearchStatus('loading');
    setChoices([]);
    setSitterId('');
    setError(''); setSuccess(''); setAction(null);
    setSearchRevision(value => value + 1);
    setParams({ code: targetCode });
  }

  async function search(event) {
    event.preventDefault();
    openAppointmentCode(code.trim());
  }

  async function choose(actionName, pet) {
    if (!selectedRecord || searchStatus !== 'success' || busy) return;
    const token = ++generation.current;
    const currentId = selectedRecord.id;
    setAction({ type: actionName, pet });
    setChoices([]); setSitterId(''); setCalled(false); setReason(''); setPickupState(''); setError(''); setSuccess('');
    if (actionName === 'assign') {
      try {
        const people = await api.candidates(currentId, pet.id);
        if (token === generation.current) setChoices(people);
      } catch {
        if (token === generation.current) { setError('Không tải được danh sách nhân viên grooming phù hợp.'); setChoices([]); }
      }
    }
  }

  async function handleMarkNoShow(target) {
    if (!target || busy || typeof api.markNoShow !== 'function' || !canMarkNoShowNow(target)) return;
    const isDetailTarget = selectedRecord && selectedRecord.id === target.id;
    if (isDetailTarget && activeRefunds.status !== 'success') return;
    const token = generation.current;
    setBusy(true); setError(''); setSuccess(''); setAction(null);
    try {
      const result = await api.markNoShow(target.id, { expectedVersion: target.version });
      if (token !== generation.current) return;
      const refundNote = result?.refundRecordedVnd > 0
        ? ` Khoản hoàn ghi nhận: ${result.refundRecordedVnd.toLocaleString('vi-VN')} VNĐ (kế toán chuyển ngoài hệ thống).`
        : '';
      setSuccess(`${MSG142}${refundNote}`);
      if (supportsList) setListRevision(value => value + 1);
      if (isDetailTarget && typeof api.read === 'function') {
        const updated = await api.read(target.id);
        if (token === generation.current) {
          setRecord(updated);
          setRefundRevision(value => value + 1);
        }
      }
    } catch (failure) {
      if (token !== generation.current) return;
      setError(failure?.code === 'GROOMING_NO_SHOW_TOO_EARLY'
        ? 'Chỉ có thể ghi nhận khách không đến sau 30 phút kể từ đầu khung giờ.'
        : failure?.code === 'GROOMING_ALREADY_NO_SHOW'
          ? 'Lịch hẹn này đã được ghi nhận khách không đến.'
          : failure?.code === 'GROOMING_NO_SHOW_NOT_ELIGIBLE'
            ? 'Chỉ có thể ghi nhận khách không đến khi lịch chưa check-in và chưa đón thú.'
            : failure?.code === 'VERSION_CONFLICT'
              ? 'Lịch đã thay đổi. Tìm lại lịch trước khi thao tác.'
              : failure?.code === 'COUNTER_CHECKOUT_CANCEL_REQUIRED'
                ? 'Lịch này còn giao dịch VietQR tại quầy đang chờ thanh toán. Staff cần hủy hoặc đối soát giao dịch trong màn Đặt dịch vụ tại quầy trước khi xử lý lịch spa.'
                : 'Không ghi nhận được khách không đến. Kiểm tra điều kiện và thử lại.');
    } finally { setBusy(false); }
  }

  async function save() {
    if (!action || busy || !selectedRecord || searchStatus !== 'success' || activeRefunds.status !== 'success') return;
    const id = selectedRecord.id, version = selectedRecord.version, token = generation.current, selectedAction = action;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = selectedAction.type === 'assign'
        ? await api.assign(id, selectedAction.pet.id, sitterId, version)
        : await api.cancel(id, selectedAction.pet.id, {
          customerContacted: called, reason: reason.trim(),
          expectedVersion: version,
          ...(selectedRecord.hasPickup ? { pickupTransportState: pickupState } : {})
        });
      if (token !== generation.current) return;
      setSuccess(selectedAction.type === 'assign'
        ? 'Đã phân công Pet Sitter đủ kỹ năng grooming cho thú được check-in.'
        : `Đã hủy miễn phí cho thú. Khoản hoàn ghi nhận: ${result.refundRecordedVnd.toLocaleString('vi-VN')} VNĐ; kế toán Paw World chuyển khoản ngoài hệ thống.`);
      if (supportsList) setListRevision(value => value + 1);
      const updated = await api.read(id);
      if (token === generation.current) { setRecord(updated); setAction(null); }
    } catch (failure) {
      if (token !== generation.current) return;
      setError(failure?.code === 'VERSION_CONFLICT' ? 'Lịch đã thay đổi. Tìm lại lịch trước khi thao tác.'
        : failure?.code === 'PICKUP_STATUS_REQUIRED' ? 'Cần xác nhận xe đón đã xuất phát hay chưa.'
          : failure?.code === 'COUNTER_CHECKOUT_CANCEL_REQUIRED'
            ? 'Lịch này còn giao dịch VietQR tại quầy đang chờ thanh toán. Staff cần hủy hoặc đối soát giao dịch trong màn Đặt dịch vụ tại quầy trước khi xử lý lịch spa.'
          : failure?.code === 'GROOMING_SITTER_NOT_ELIGIBLE' ? 'Pet Sitter không đủ kỹ năng hoặc không còn rảnh ca.'
            : failure?.code === 'GROOMING_PRICE_REVIEW_REQUIRED' || failure?.code === 'GROOMING_PAYMENT_REVIEW_REQUIRED'
              ? 'Số tiền trong lịch cần kiểm tra trước khi ghi nhận hoàn.'
              : 'Không xử lý được lịch grooming. Kiểm tra điều kiện và thử lại.');
    } finally { setBusy(false); }
  }

  const allExcept = petId => selectedRecord?.pets.every(pet => pet.id === petId || pet.status === 'CANCELLED_NO_CHARGE');
  const detailShowNoShow = selectedRecord && canShowNoShow(selectedRecord) && typeof api?.markNoShow === 'function';
  const detailCanNoShow = detailShowNoShow && canMarkNoShowNow(selectedRecord);

  return <main className="day-off-review staff-grooming-resolution">
    <header><h1>Staff xử lý lịch grooming</h1>
      <p>Staff quản lý lịch spa tại cửa hàng, ghi nhận khách không đến sau 30 phút kể từ đầu khung giờ, phân công Pet Sitter lúc check-in hoặc hủy miễn phí khi thiếu nhân sự.</p>
    </header>
    {error && <p role="alert" className="staff-grooming-resolution__banner staff-grooming-resolution__banner--error">{error}</p>}
    {success && <p role="status" className="staff-grooming-resolution__banner staff-grooming-resolution__banner--success">{success}</p>}
    <form onSubmit={search} className="day-off-review__actions">
      <label>Mã lịch grooming (GR-xxxx)
        <input value={code} onChange={event => setCode(event.target.value)} required pattern="GR-[0-9]{4,}" disabled={busy} />
      </label>
      <div><button type="submit" disabled={busy}>Tìm lịch</button></div>
    </form>
    {supportsList && <section className="staff-grooming-resolution__list" aria-labelledby="staff-grooming-list-heading">
      <div className="staff-grooming-resolution__list-header">
        <h2 id="staff-grooming-list-heading">Danh sách lịch spa</h2>
        <div className="day-off-review__tabs" role="group" aria-label="Lọc trạng thái lịch spa">
          {LIST_FILTERS.map(([value, label]) => (
            <button key={value || 'ALL'} type="button" aria-pressed={statusFilter === value}
              className={statusFilter === value ? 'staff-grooming-resolution__tab--active' : undefined}
              disabled={busy} onClick={() => setStatusFilter(value)}>{label}</button>
          ))}
        </div>
      </div>
      {listState.status === 'loading' && !listState.items.length && <p role="status">Đang tải danh sách lịch spa…</p>}
      {listState.status === 'error' && <p role="alert">Không tải được danh sách lịch spa.
        {' '}<button type="button" onClick={() => setListRevision(value => value + 1)}>Thử lại</button>
      </p>}
      {listState.status === 'success' && !listState.items.length && <p>Chưa có lịch spa phù hợp bộ lọc.</p>}
      {listState.items.length > 0 && <div className="staff-grooming-resolution__table-wrap">
        <table className="staff-grooming-resolution__table" aria-labelledby="staff-grooming-list-heading">
          <thead>
            <tr>
              <th scope="col">Mã lịch</th>
              <th scope="col">Giờ hẹn</th>
              <th scope="col">Khách hàng</th>
              <th scope="col">Thú cưng</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {listState.items.map(item => {
              const showNoShow = canShowNoShow(item) && typeof api?.markNoShow === 'function';
              const allowNoShow = showNoShow && canMarkNoShowNow(item);
              const isSelected = selectedRecord?.id === item.id;
              return <tr key={item.id} className={isSelected ? 'staff-grooming-resolution__row--selected' : undefined}>
                <td data-label="Mã lịch">
                  <strong>{item.code}</strong>
                  {item.hasPickup && <small className="staff-grooming-resolution__meta">
                    {item.pickedUpAt ? 'Đón tận nhà · Đã đón' : 'Đón tận nhà · Chưa đón'}
                  </small>}
                </td>
                <td data-label="Giờ hẹn">
                  <time dateTime={item.startAt}>{formatVietnamDateTime(item.startAt)}</time>
                </td>
                <td data-label="Khách hàng">{item.customerName ?? 'Khách hàng'}</td>
                <td data-label="Thú cưng">{item.pets.map(pet => pet.name).join(', ')}</td>
                <td data-label="Trạng thái">
                  <span className={`staff-grooming-status staff-grooming-status--${item.status}`}>
                    {GROOMING_STATUS_LABELS[item.status] ?? 'Chưa xác định'}
                  </span>
                </td>
                <td data-label="Thao tác">
                  <div className="staff-grooming-resolution__row-actions">
                    <button type="button" disabled={busy} onClick={() => openAppointmentCode(item.code)}>
                      Xem chi tiết
                    </button>
                    {showNoShow && <button
                      type="button"
                      className="staff-grooming-resolution__noshow-btn"
                      disabled={busy || !allowNoShow}
                      title={!allowNoShow ? 'Chỉ ghi nhận từ 30 phút sau đầu khung giờ' : undefined}
                      onClick={() => handleMarkNoShow(item)}>
                      Ghi khách không đến
                    </button>}
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}
    </section>}
    {searchStatus === 'loading' && <p role="status">Đang tìm lịch grooming…</p>}
    {searchStatus === 'empty' && <p role="status">Không tìm thấy lịch grooming theo mã này.</p>}
    {selectedRecord && searchStatus === 'success' && <section className="day-off-review__detail">
      <h2>{selectedRecord.code} — {GROOMING_STATUS_LABELS[selectedRecord.status] ?? 'Chưa xác định'}</h2>
      {selectedRecord.counterCheckoutId && <CounterProfileCorrection key={selectedRecord.counterCheckoutId}
        receiptId={selectedRecord.counterCheckoutId} refundScope="cả giỏ"
        onCorrected={() => { setSearchRevision(value => value + 1); setRefundRevision(value => value + 1); }} />}
      {selectedRecord.customerName && <p>Khách hàng: <strong>{selectedRecord.customerName}</strong></p>}
      <p>Ngày hẹn: <time dateTime={selectedRecord.startAt}>{formatVietnamDateTime(selectedRecord.startAt)}</time></p>
      {selectedRecord.hasPickup && <p>Đưa đón: {selectedRecord.pickedUpAt ? 'Đã đón thú' : 'Đón tận nhà (chưa đón)'}</p>}
      {selectedRecord.noShowAt && <p>Ghi nhận không đến lúc: <time dateTime={selectedRecord.noShowAt}>{formatVietnamDateTime(selectedRecord.noShowAt)}</time></p>}
      <p>{selectedRecord.paymentRecorded ? 'Đã ghi nhận thanh toán; khoản hoàn sẽ chuyển cho kế toán.'
        : 'Chưa ghi nhận thanh toán.'}</p>
      {detailShowNoShow && <div className="staff-grooming-resolution__detail-actions">
        <button
          type="button"
          className="staff-grooming-resolution__noshow-btn"
          disabled={busy || activeRefunds.status !== 'success' || !detailCanNoShow}
          onClick={() => handleMarkNoShow(selectedRecord)}>
          Ghi khách không đến
        </button>
        {!detailCanNoShow && <span className="staff-grooming-resolution__hint">
          Chỉ bật từ 30 phút sau đầu khung giờ.
        </span>}
      </div>}
      <ul>{selectedRecord.pets.map(pet => <li key={pet.id}>
        <strong>{pet.name}</strong> — {GROOMING_PET_STATUS_LABELS[pet.status] ?? 'Chưa xác định'}
        {pet.assignedSitterId && ' — Đã có nhân viên phụ trách'}
        {['BOOKED', 'CHECKED_IN'].includes(pet.status) && !pet.assignedSitterId && <>
          {selectedRecord.status === 'CHECKED_IN' && pet.status === 'CHECKED_IN' &&
            <button type="button" disabled={busy || activeRefunds.status !== 'success'} onClick={() => choose('assign', pet)}>Giao nhân viên</button>}
          <button type="button" disabled={busy || activeRefunds.status !== 'success'} onClick={() => choose('cancel', pet)}>Staff hủy miễn phí</button>
        </>}
      </li>)}</ul>
      <h3 id="staff-grooming-refunds">Các khoản hoàn của lịch grooming này</h3>
      {activeRefunds.status === 'loading' && <p role="status">Đang tải khoản hoàn của {selectedRecord.code}…</p>}
      {activeRefunds.status === 'error' && <p role="alert">Không tải được khoản hoàn của {selectedRecord.code}. Vui lòng thử lại trước khi thao tác.
        {' '}<button type="button" onClick={() => setRefundRevision(value => value + 1)}>Tải lại khoản hoàn</button>
      </p>}
      {activeRefunds.status === 'success' && activeRefunds.items.length ? <table
        className="staff-grooming-resolution__refunds" aria-labelledby="staff-grooming-refunds">
        <thead><tr><th scope="col">Khoản hoàn</th><th scope="col">Số tiền (VNĐ)</th><th scope="col">Trạng thái</th></tr></thead>
        <tbody>{activeRefunds.items.map(item => <tr key={item.id}>
          <td>{item.kind === 'PICKUP' ? 'Phí đón thú' : 'Dịch vụ grooming cho thú'}</td>
          <td>{item.amountVnd.toLocaleString('vi-VN')}</td>
          <td>{GROOMING_REFUND_STATUS_LABELS[item.state] ?? 'Chưa xác định'}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Tổng của lịch này</th>
          <td>{bookingMoney(activeRefunds.items.reduce((total, item) => total + item.amountVnd, 0))}</td><td />
        </tr></tfoot>
      </table> : activeRefunds.status === 'success' && <p>Chưa có khoản hoàn được ghi nhận.</p>}
      <p>Khoản hoàn chỉ được ghi nhận để kế toán Paw World chuyển tiền bên ngoài PWC, không hoàn tự động.</p>
      {action && <div className="day-off-review__actions">
        <h3>{action.type === 'assign' ? 'Phân công grooming tại check-in' : `Hủy miễn phí cho ${action.pet.name}`}</h3>
        {action.type === 'assign'
          ? <label>Chọn Pet Sitter đủ điều kiện
            <select value={sitterId} onChange={event => setSitterId(event.target.value)}>
              <option value="">Chọn người chăm sóc</option>
              {choices.map(candidate => <option key={candidate.sitterId} value={candidate.sitterId}>{candidate.name}</option>)}
            </select>
          </label>
          : <>
            <label><input type="checkbox" checked={called} onChange={event => setCalled(event.target.checked)} />
              Tôi xác nhận đã gọi cho khách hàng (GBR-45)</label>
            <label>Lý do hủy
              <textarea value={reason} maxLength={1000} rows={3} onChange={event => setReason(event.target.value)} />
            </label>
            {selectedRecord.hasPickup && allExcept(action.pet.id) && <label>Trạng thái đón thú (GBR-53)
              <select value={pickupState} onChange={event => setPickupState(event.target.value)}>
                <option value="">Chọn trạng thái đã xác minh</option>
                <option value="NOT_DEPARTED">Chưa xuất phát, chưa đón thú — hoàn phí đón</option>
                <option value="DEPARTED">Đã xuất phát hoặc đã đón — giữ phí đón</option>
              </select>
            </label>}
          </>}
        <div>
          <button type="button" disabled={busy || activeRefunds.status !== 'success' || (action.type === 'assign' ? !sitterId
            : !called || !reason.trim() || selectedRecord.hasPickup && allExcept(action.pet.id) && !pickupState)}
          onClick={save}>Xác nhận {action.type === 'assign' ? 'phân công' : 'hủy thú'}</button>
          <button type="button" onClick={() => setAction(null)}>Đóng</button>
        </div>
      </div>}
    </section>}
  </main>;
}
