import { CustomerPetsPage } from './CustomerPetsPage.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapPin, Pencil, Plus, Archive } from 'lucide-react';
import { Button, Input, Notice, Dialog } from '../../components/ui/index.js';
import { AddressSearch } from '../../components/common/AddressSearch.jsx';
import { VietmapView } from '../../components/common/VietmapView.jsx';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createApiClient } from '../../services/api-client.js';
import { createCustomerCareApi } from '../../services/customer-care-api.js';
import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import { PRODUCT_MESSAGES } from '../../constants/product-messages.js';
import './customer-care.css';

const newAddress = () => ({ label: '', location: '', areaCode: '', coordinates: ['', ''], pointConfirmed: false, privateAccessNotes: '', contactName: '', contactPhone: '' });
const errorMessage = error => ({ VERSION_CONFLICT: 'Thông tin đã thay đổi. Tải lại danh sách trước khi sửa tiếp.',
  ADDRESS_ALREADY_SAVED: 'Địa chỉ này đã được lưu',
  ACTIVE_BOOKING_CONFLICT: 'Không thể xóa hồ sơ đang được dùng trong buổi chăm chưa kết thúc. Vui lòng hoàn tất hoặc hủy lịch trước.',
  CSRF_NOT_READY: 'Phiên bảo mật chưa sẵn sàng. Vui lòng đăng nhập lại.', UNAUTHENTICATED: 'Phiên đăng nhập đã hết hạn.',
  FORBIDDEN: 'Tài khoản không được phép thực hiện yêu cầu này.', VALIDATION_FAILED: 'Kiểm tra các thông tin và vị trí đã nhập.',
  ADDRESS_CONFIRMATION_REQUIRED: 'Cần xác nhận đúng vị trí ghim.' })[error?.code] ?? 'Chưa nhận được kết quả từ máy chủ. Vui lòng thử lại.';

function AddressForm({ draft, change, catalog, api, disabled, submitted, selectionState, onSelectionState }) {
  const generation = useRef(0);
  const [mapPending, setMapPending] = useState(false);
  const [mapError, setMapError] = useState('');
  useEffect(() => () => { generation.current++; }, []);
  const selectAddress = item => {
    generation.current++;
    setMapPending(false);
    setMapError(item.commune ? '' : 'Chưa xác định được xã/phường. Hãy tìm hoặc chọn lại địa chỉ.');
    change(previous => ({ ...previous, location: item.label, coordinates: item.coordinates,
      commune: item.commune ?? '', areaCode: item.areaCode ?? '', pointConfirmed: false, coverageRejected: false }));
  };
  const selectPoint = async coordinates => {
    const ticket = ++generation.current;
    onSelectionState('pending');
    setMapPending(true);
    setMapError('');
    change(previous => ({ ...previous, coordinates, location: '', commune: '', areaCode: '', pointConfirmed: false, coverageRejected: false }));
    try {
      const result = await api.reverseAddress(coordinates);
      if (ticket !== generation.current) return;
      selectAddress(result.data); onSelectionState('resolved');
    } catch {
      if (ticket === generation.current) {
        setMapPending(false);
        setMapError('Chưa xác định được địa chỉ từ vị trí ghim. Hãy tìm hoặc chọn lại địa chỉ.');
        onSelectionState('failed');
      }
    }
  };
  const unserved = draft.coverageRejected || (submitted && draft.commune && !draft.areaCode);
  return <>
    <div className="customer-care__wide"><AddressSearch search={api.searchAddress} resolve={api.resolveAddress} disabled={disabled}
      selectionGeneration={generation} onSelectionPending={state => {
        onSelectionState(state);
        if (state === 'pending') {
          setMapPending(false);
          setMapError('');
          change(previous => ({ ...previous, pointConfirmed: false }));
        }
      }} onSelect={selectAddress} />
      <VietmapView coordinates={draft.coordinates.every(value => value !== '' && Number.isFinite(Number(value))) ? draft.coordinates.map(Number) : null}
        onSelect={selectPoint} disabled={disabled} />
    </div>
    <Input label="Tên gợi nhớ" value={draft.label} required maxLength={100} error={submitted && !draft.label.trim() ? 'Vui lòng nhập tên gợi nhớ.' : ''} disabled={disabled} onChange={e => change({ ...draft, label: e.target.value })} />
    <Input label="Khu vực phục vụ" value={draft.commune || catalog.workAreas.find(row => row.code === draft.areaCode)?.label || ''} readOnly placeholder="Xã/phường của địa chỉ đã chọn" error={submitted && !draft.areaCode && !draft.commune ? 'Vui lòng tìm và chọn địa chỉ trên bản đồ.' : ''} />
    <div className="customer-care__phone"><Input label="Số điện thoại" type="tel" required value={draft.contactPhone} maxLength={20} autoComplete="tel" pattern="\s*(0[35789][0-9]{8}|\+84[35789][0-9]{8})\s*"
      error={submitted ? !draft.contactPhone.trim() ? 'Vui lòng nhập số điện thoại.' : !/^(?:0|\+84)[35789]\d{8}$/.test(draft.contactPhone.trim()) ? 'Nhập số di động đầu 03, 05, 07, 08, 09 (10 chữ số) hoặc dạng +84 tương ứng.' : '' : ''}
      disabled={disabled} onChange={e => change({ ...draft, contactPhone: e.target.value })} /></div>
    <Input label="Tên người liên hệ" required value={draft.contactName} maxLength={100} autoComplete="name" error={submitted && !draft.contactName.trim() ? 'Vui lòng nhập tên người liên hệ.' : ''} disabled={disabled} onChange={e => change({ ...draft, contactName: e.target.value })} />
    <Input label="Địa chỉ đầy đủ (số nhà, đường, phường/xã, thành phố)" className="customer-care__location" value={draft.location} readOnly maxLength={500} error={unserved ? PRODUCT_MESSAGES.MSG18 : mapError || (submitted && !draft.location ? 'Vui lòng tìm và chọn địa chỉ trên bản đồ.' : '')} />
    <Input label="Ghi chú ra vào riêng (tầng, căn hộ, cách liên hệ)" value={draft.privateAccessNotes} maxLength={1000} disabled={disabled} onChange={e => change({ ...draft, privateAccessNotes: e.target.value })} />
    {mapPending && <p className="customer-care__wide" role="status">Đang xác định địa chỉ và xã/phường…</p>}
    <label className="customer-care__check customer-care__wide"><input type="checkbox" required checked={draft.pointConfirmed} disabled={disabled || selectionState !== 'resolved' || !draft.areaCode || !draft.location}
      onChange={e => change({ ...draft, pointConfirmed: e.target.checked })} />Tôi xác nhận địa chỉ, khu vực và vị trí ghim chính xác.</label>
  </>;
}

function CustomerAddressPage({ api: suppliedApi }) {
  const { getCsrfToken } = useSession();
  const kind = 'addresses';
  const api = useMemo(() => suppliedApi ?? createCustomerCareApi(createApiClient({ getCsrfToken })), [getCsrfToken, suppliedApi]);
  const load = useCallback(({ signal }) => api.load(kind, { signal }), [api, kind]);
  const resource = useApiResource(load);
  const [editor, setEditor] = useState(null), [draft, setDraft] = useState(null), [archive, setArchive] = useState(null);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState('');
  const [selectionState, setSelectionState] = useState('idle');
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(''), 5000);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const attempt = useRef(null), locked = useRef(false);
  const noun = 'địa chỉ';
  const catalog = resource.data;
  const items = catalog?.items ?? [];
  const visible = items;
  function edit(row) {
    setSubmitted(false);
    setEditor({ id: row?.id, version: row?.version }); setError(''); setSaved('');
    setDraft({ ...newAddress(), ...row, pointConfirmed: false });
    setSelectionState('resolved');
  }
  function close() { if (busy || uncertain) return; setEditor(null); setDraft(null); setError(''); }
  function changeDraft(value) { setDraft(value); setError(''); }
  async function execute(operation) {
    if (locked.current || !operation) return;
    locked.current = true;
    setBusy(true); setError('');
    try {
      const result = operation.type === 'archive' ? await api.archive(kind, operation.id, operation.version, operation.key)
        : await api.save(kind, operation.id, operation.body, operation.key);
      if (result.pending) { setUncertain(true); return; }
      attempt.current = null; setUncertain(false); setEditor(null); setDraft(null); setArchive(null);
      setSaved(operation.type === 'archive' ? `Đã xóa ${noun} khỏi danh sách. Lịch sử đặt dịch vụ được giữ nguyên.` : 'Đã lưu thay đổi.'); resource.retry();
    } catch (failure) {
      if (['TIMEOUT', 'NETWORK_ERROR', 'ABORTED'].includes(failure.code) || failure.status >= 500) setUncertain(true);
      else {
        setUncertain(false);
        attempt.current = null;
        if (operation.type === 'save' && failure.status === 422 && failure.code === 'ADDRESS_OUT_OF_SERVICE_AREA') {
          setDraft(previous => ({ ...previous, coverageRejected: true }));
        } else setError(errorMessage(failure));
      }
    } finally { locked.current = false; setBusy(false); }
  }
  function start(operation) {
    if (locked.current || busy || uncertain) return;
    if (!globalThis.crypto?.randomUUID) { setError('Trình duyệt chưa tạo được mã yêu cầu an toàn.'); return; }
    attempt.current = { ...operation, key: globalThis.crypto.randomUUID() }; execute(attempt.current);
  }
  function save(event) {
    event.preventDefault();
    setSubmitted(true);
    if (selectionState !== 'resolved') {
      setError(selectionState === 'pending' ? 'Đang xác định địa chỉ đã chọn. Vui lòng chờ kết quả.' : 'Vui lòng chọn lại địa chỉ để xác định đúng vị trí trước khi lưu.');
      return;
    }
    const fieldsValid = draft.label.trim() && draft.contactName.trim() && draft.contactPhone.trim() && draft.areaCode && draft.location
      && Array.from(event.currentTarget.elements).every(control => control.type === 'checkbox' || control.checkValidity())
      && draft.coordinates.every(value => value !== '' && Number.isFinite(Number(value)));
    if (fieldsValid && !draft.pointConfirmed) {
      setError('Vui lòng tích xác nhận địa chỉ, khu vực và vị trí ghim chính xác trước khi lưu.');
      return;
    }
    if (!event.currentTarget.checkValidity() || !draft.label.trim() || !draft.contactName.trim() || !draft.areaCode || !draft.location || !draft.pointConfirmed || !draft.contactPhone.trim()) {
      setError('Chọn địa chỉ trong khu vực phục vụ, nhập số điện thoại và xác nhận vị trí trước khi lưu.');
      return;
    }
    const body = { label: draft.label, location: draft.location, areaCode: draft.areaCode, coordinates: draft.coordinates.map(Number), pointConfirmed: draft.pointConfirmed, privateAccessNotes: draft.privateAccessNotes, contactName: draft.contactName.trim(), contactPhone: draft.contactPhone.trim() };
    if (editor.id) body.expectedVersion = editor.version;
    start({ type: 'save', id: editor.id, body });
  }
  const addressEditor = editor && draft && catalog && <form className="customer-care__form" noValidate onSubmit={save}>
    <AddressForm draft={draft} change={changeDraft} catalog={catalog} api={api} disabled={busy || uncertain} submitted={submitted} selectionState={selectionState} onSelectionState={setSelectionState} />
    <div className="customer-care__wide customer-care__actions"><Button type="submit" loading={busy} disabled={uncertain || selectionState !== 'resolved' || !catalog.workAreas.length}>Lưu {noun}</Button><Button type="button" variant="secondary" onClick={close} disabled={busy || uncertain}>Hủy</Button></div>
    {error && <Notice className="customer-care__wide customer-care__error" state="error" title={error} />}
    {uncertain && <Notice className="customer-care__wide" state="pending" title="Chưa xác định kết quả lưu"><Button disabled={busy} onClick={() => execute(attempt.current)}>Kiểm tra lại cùng yêu cầu</Button></Notice>}
  </form>;
  return <section className="customer-care">
    <header><h1 data-duplicate-title>Địa chỉ phục vụ</h1>{catalog && visible.length > 0 && !editor && <Button className="customer-care__add" onClick={() => edit()} disabled={busy || uncertain}><Plus size={18} />Thêm {noun}</Button>}</header>
    {saved && <Notice state="success" title={saved} />}
    {resource.status === 'loading' && <Notice state="loading" title={`Đang tải ${noun}`} />}
    {['error', 'forbidden', 'pending'].includes(resource.status) && <Notice state={resource.status} title={`Chưa tải được ${noun}`} action={<Button onClick={resource.retry}>Tải lại</Button>}>{errorMessage({ code: resource.code })}</Notice>}
    {catalog && visible.length === 0 && !editor && <Notice state="empty" title="Chọn nơi chăm sóc bé"
      action={<Button className="customer-care__add" onClick={() => edit()} disabled={busy || uncertain}><Plus size={18} aria-hidden="true" />Thêm {noun}</Button>}>
      Lưu địa chỉ để dùng lại khi đặt dịch vụ tại nhà.
    </Notice>}
    {catalog && !catalog.workAreas.length && <Notice state="warning" title="Chưa có khu vực phục vụ">Chưa thể lưu địa chỉ cho lịch mới. Vui lòng thử lại sau.</Notice>}
    <ul className="customer-care__list">{visible.map(row => {
      const areaLabel = row.areaLabel || catalog.workAreas.find(area => area.code === row.areaCode)?.label || '';
      const notServed = row.served === false;
      const activeBookings = Array.isArray(row.activeBookings) ? row.activeBookings : [];
      const inActiveBooking = row.hasActiveBooking === true || activeBookings.length > 0;
      const bookingCodes = activeBookings
        .map(item => bookingDisplayCode({ id: item?.id, bookingCode: item?.code }))
        .filter(Boolean);
      return <li key={row.id}>
        <div className="customer-care__card-head">
          <h2><MapPin size={18} aria-hidden="true" />{'\u00a0\u00a0'}{row.label}</h2>
          <div className="customer-care__badges">
            {notServed && <span className="customer-care__badge customer-care__badge--unserved">Ngoài khu vực phục vụ</span>}
            {inActiveBooking && <span className="customer-care__badge customer-care__badge--booking">Đang dùng trong lịch đặt</span>}
          </div>
        </div>
        {inActiveBooking && bookingCodes.length > 0 && <p className="customer-care__booking-codes">Mã lịch đặt chưa kết thúc: <strong>{bookingCodes.join(', ')}</strong></p>}
        <p>Địa chỉ: {row.location}</p>
        <p>Khu vực phục vụ: {notServed ? 'Ngoài khu vực phục vụ' : (areaLabel || 'Chưa xác định')}</p>
        <p>Người liên hệ: {row.contactName || 'Chưa cung cấp'}</p>
        <p>Số điện thoại: {row.contactPhone || 'Chưa cung cấp'}</p>
        <p>Ghi chú: {row.privateAccessNotes || 'Không có'}</p>
        <div className="customer-care__actions"><Button variant="secondary" onClick={() => edit(row)} disabled={busy || uncertain}><Pencil size={16} />Sửa hồ sơ</Button>
          <Button variant="ghost" onClick={() => { setArchive(row); setError(''); }} disabled={busy || uncertain || inActiveBooking}><Archive size={16} />Xóa {noun}</Button></div>
        {inActiveBooking && <p className="customer-care__delete-note">Không thể xóa địa chỉ đang dùng trong lịch đặt chưa kết thúc.</p>}
      </li>;
    })}</ul>
    {editor && <Dialog open title={editor.id ? 'Cập nhật địa chỉ' : 'Thêm địa chỉ'} className="customer-care__dialog" onClose={close} dismissible={!busy && !uncertain}>
      {addressEditor}
    </Dialog>}
    <Dialog open={Boolean(archive)} title={archive ? `Xoá ${archive.label}? Thao tác này không thể hoàn tác.` : ''} onClose={() => { if (!busy && !uncertain) setArchive(null); }} dismissible={!busy && !uncertain}>
      <p>Địa chỉ đã xóa sẽ không dùng cho lịch đặt mới; lịch sử các đơn trước đây vẫn được giữ nguyên.</p>
      <Button variant="danger" disabled={busy || uncertain} onClick={() => start({ type: 'archive', id: archive.id, version: archive.version })}>Xác nhận xóa</Button>
      {archive && error && <Notice state="error" title={error} />}
      {archive && uncertain && <Notice state="pending" title="Chưa xác định kết quả"><Button disabled={busy} onClick={() => execute(attempt.current)}>Kiểm tra lại cùng yêu cầu</Button></Notice>}
    </Dialog>
  </section>;
}

// Keep existing route/import contracts while each workspace owns its focused flow.
export function CustomerCarePage(props) { return props.kind === 'addresses' ? <CustomerAddressPage {...props} /> : <CustomerPetsPage {...props} />; }
