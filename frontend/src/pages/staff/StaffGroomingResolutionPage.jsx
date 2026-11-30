import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import './day-off-review.css';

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
  const [refunds, setRefunds] = useState([]);

  useEffect(() => {
    const current = params.get('code');
    if (!current) return;
    let alive = true;
    api.search(current).then(row => { if (alive) setRecord(row); })
      .catch(() => { if (alive) setError('Không tải được lịch grooming.'); });
    return () => { alive = false; };
  }, [api, params]);
  useEffect(() => {
    if (!record?.id || typeof api.refunds !== 'function') return;
    let active = true;
    api.refunds(record.id).then(result => {
      if (active) setRefunds(result.items ?? []);
    }).catch(() => { if (active) setRefunds([]); });
    return () => { active = false; };
  }, [api, record?.id, record?.version]);

  async function search(event) {
    event.preventDefault();
    setError(''); setSuccess(''); setAction(null);
    setParams({ code: code.trim() });
  }

  async function choose(actionName, pet) {
    setAction({ type: actionName, pet });
    setSitterId(''); setCalled(false); setReason(''); setPickupState(''); setError(''); setSuccess('');
    if (actionName === 'assign') {
      try { setChoices(await api.candidates(record.id, pet.id)); }
      catch { setError('Không tải được danh sách nhân viên grooming phù hợp.'); setChoices([]); }
    }
  }

  async function save() {
    if (!action || busy) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const result = action.type === 'assign'
        ? await api.assign(record.id, action.pet.id, sitterId, record.version)
        : await api.cancel(record.id, action.pet.id, {
          customerContacted: called, reason: reason.trim(),
          expectedVersion: record.version,
          ...(record.hasPickup ? { pickupTransportState: pickupState } : {})
        });
      setSuccess(action.type === 'assign'
        ? 'Đã phân công Pet Sitter đủ kỹ năng grooming cho thú được check-in.'
        : `Đã hủy miễn phí cho thú. Khoản hoàn ghi nhận: ${result.refundRecordedVnd.toLocaleString('vi-VN')} VNĐ; kế toán Paw World chuyển khoản ngoài hệ thống.`);
      setRecord(await api.read(record.id));
      setAction(null);
    } catch (failure) {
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
  const allExcept = petId => record?.pets.every(pet => pet.id === petId || pet.status === 'CANCELLED_NO_CHARGE');

  return <main className="day-off-review">
    <header><h1>Staff xử lý lịch grooming</h1>
      <p>GBR-40/45: Staff phân công Pet Sitter đủ kỹ năng lúc check-in; nếu không có ai nhận, gọi khách rồi tự hủy từng thú miễn phí. Không đổi giờ và không hoàn tiền tự động.</p>
    </header>
    <form onSubmit={search} className="day-off-review__actions">
      <label>Mã lịch grooming (GR-xxxx)
        <input value={code} onChange={event => setCode(event.target.value)} required pattern="GR-[0-9]{4,}" />
      </label>
      <div><button type="submit">Tìm lịch</button></div>
    </form>
    {record && <section className="day-off-review__detail">
      <h2>{record.code} — {record.status}</h2>
      <p>Ngày hẹn: {new Date(record.startAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}</p>
      <p>{record.paymentRecorded ? 'Đã ghi nhận thanh toán; khoản hoàn sẽ chuyển cho kế toán.'
        : 'Chưa ghi nhận thanh toán.'}</p>
      <ul>{record.pets.map(pet => <li key={pet.id}>
        <strong>{pet.name}</strong> — {pet.status}
        {pet.assignedSitterId && ' — Đã có nhân viên phụ trách'}
        {['BOOKED', 'CHECKED_IN'].includes(pet.status) && !pet.assignedSitterId && <>
          {record.status === 'CHECKED_IN' && pet.status === 'CHECKED_IN' &&
            <button type="button" onClick={() => choose('assign', pet)}>Giao nhân viên</button>}
          <button type="button" onClick={() => choose('cancel', pet)}>Staff hủy miễn phí</button>
        </>}
      </li>)}</ul>
      <h3>Các khoản hoàn đã ghi nhận tại PWC</h3>
      {refunds.length ? <table>
        <thead><tr><th>Khoản hoàn</th><th>Số tiền (VNĐ)</th><th>Trạng thái</th></tr></thead>
        <tbody>{refunds.map(item => <tr key={item.id}>
          <td>{item.kind === 'PICKUP' ? 'Phí đón thú' : 'Dịch vụ grooming cho thú'}</td>
          <td>{item.amountVnd.toLocaleString('vi-VN')}</td><td>{item.state}</td>
        </tr>)}</tbody>
      </table> : <p>Chưa có khoản hoàn được ghi nhận.</p>}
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
            {record.hasPickup && allExcept(action.pet.id) && <label>Trạng thái đón thú (GBR-53)
              <select value={pickupState} onChange={event => setPickupState(event.target.value)}>
                <option value="">Chọn trạng thái đã xác minh</option>
                <option value="NOT_DEPARTED">Chưa xuất phát, chưa đón thú — hoàn phí đón</option>
                <option value="DEPARTED">Đã xuất phát hoặc đã đón — giữ phí đón</option>
              </select>
            </label>}
          </>}
        <div>
          <button type="button" disabled={busy || (action.type === 'assign' ? !sitterId
            : !called || !reason.trim() || record.hasPickup && allExcept(action.pet.id) && !pickupState)}
          onClick={save}>Xác nhận {action.type === 'assign' ? 'phân công' : 'hủy thú'}</button>
          <button type="button" onClick={() => setAction(null)}>Đóng</button>
        </div>
      </div>}
    </section>}
    {error && <p role="alert">{error}</p>}
    {success && <p role="status">{success}</p>}
  </main>;
}
