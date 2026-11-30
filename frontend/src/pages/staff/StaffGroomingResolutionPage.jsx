import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GROOMING_PET_STATUS_LABELS, GROOMING_REFUND_STATUS_LABELS, GROOMING_STATUS_LABELS } from '../../constants/grooming-messages.js';
import { bookingMoney } from '../../utils/booking-presentation.js';
import { formatVietnamDateTime } from '../../utils/system-settings-format.js';
import { CounterProfileCorrection } from './CounterProfileCorrection.jsx';
import './day-off-review.css';
import './staff-grooming-resolution.css';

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
  const generation = useRef(0);
  const activeCode = params.get('code') ?? '';
  const selectedRecord = record?.code === activeCode ? record : null;
  const refundKey = selectedRecord ? `${selectedRecord.id}:${selectedRecord.version}` : null;
  const activeRefunds = refundKey && refunds.key === refundKey ? refunds : { status: 'loading', items: [] };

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

  async function search(event) {
    event.preventDefault();
    if (busy) return;
    generation.current++;
    setRecord(null);
    setRefunds({ key: null, status: 'idle', items: [] });
    setSearchStatus('loading');
    setChoices([]);
    setSitterId('');
    setError(''); setSuccess(''); setAction(null);
    setSearchRevision(value => value + 1);
    setParams({ code: code.trim() });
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

  return <main className="day-off-review staff-grooming-resolution">
    <header><h1>Staff xử lý lịch grooming</h1>
      <p>Staff phân công Pet Sitter đủ kỹ năng lúc check-in; nếu không có ai nhận, gọi khách rồi tự hủy từng thú miễn phí. Không đổi giờ và không hoàn tiền tự động.</p>
    </header>
    <form onSubmit={search} className="day-off-review__actions">
      <label>Mã lịch grooming (GR-xxxx)
        <input value={code} onChange={event => setCode(event.target.value)} required pattern="GR-[0-9]{4,}" disabled={busy} />
      </label>
      <div><button type="submit" disabled={busy}>Tìm lịch</button></div>
    </form>
    {searchStatus === 'loading' && <p role="status">Đang tìm lịch grooming…</p>}
    {searchStatus === 'empty' && <p role="status">Không tìm thấy lịch grooming theo mã này.</p>}
    {selectedRecord && searchStatus === 'success' && <section className="day-off-review__detail">
      <h2>{selectedRecord.code} — {GROOMING_STATUS_LABELS[selectedRecord.status] ?? 'Chưa xác định'}</h2>
      {selectedRecord.counterCheckoutId && <CounterProfileCorrection key={selectedRecord.counterCheckoutId}
        receiptId={selectedRecord.counterCheckoutId} refundScope="cả giỏ"
        onCorrected={() => { setSearchRevision(value => value + 1); setRefundRevision(value => value + 1); }} />}
      <p>Ngày hẹn: <time dateTime={selectedRecord.startAt}>{formatVietnamDateTime(selectedRecord.startAt)}</time></p>
      <p>{selectedRecord.paymentRecorded ? 'Đã ghi nhận thanh toán; khoản hoàn sẽ chuyển cho kế toán.'
        : 'Chưa ghi nhận thanh toán.'}</p>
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
      <p>Khoản hoàn chỉ được ghi nhận để kế toán Paw World chuyển tiền bên ngoài PWC (GBR-30), không hoàn tự động.</p>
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
    {error && <p role="alert">{error}</p>}
    {success && <p role="status">{success}</p>}
  </main>;
}
