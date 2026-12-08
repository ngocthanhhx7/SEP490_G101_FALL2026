import { AvatarEditor } from '../../components/common/ProfileAvatar.jsx';
import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, Phone, ShieldCheck } from 'lucide-react';
import { Button, Input, Notice, Select } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { primaryRole, roleLabel } from '../../utils/role-access.js';
import { normalizeNamePart, resolveInitialSplitName, validateStructuredName } from '../../utils/person-name.js';
import { formatVnd } from '../../utils/product-format.js';
import { PRODUCT_TIER_LABELS } from '../../constants/product-labels.js';
import { MSG01 } from '../../constants/common-messages.js';
import { createApiClient } from '../../services/api-client.js';
import { createCustomerProfileAdapter } from '../../services/customer-profile-adapter.js';
import './customer-profile.css';

const MSG03_PHONE = 'Vui lòng nhập số điện thoại hợp lệ (10 số, bắt đầu bằng 0).';
const MSG12_NAME = 'Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.';
const MSG51_SAVED = 'Thay đổi của bạn đã được lưu.';
const EMERGENCY_RELATIONSHIP_OPTIONS = [
  { value: 'SPOUSE', label: 'Vợ/Chồng' },
  { value: 'PARENT', label: 'Bố/Mẹ' },
  { value: 'CHILD', label: 'Con' },
  { value: 'SIBLING', label: 'Anh/Chị/Em' },
  { value: 'FRIEND', label: 'Bạn bè' },
  { value: 'OTHER', label: 'Khác' }
];
const EMERGENCY_RELATIONSHIP_CODES = new Set([...EMERGENCY_RELATIONSHIP_OPTIONS.map(item => item.value), 'FAMILY']);

function validateEmergencyContact(contact) {
  const rawName = typeof contact?.name === 'string' ? contact.name : '';
  const rawPhone = typeof contact?.phone === 'string' ? contact.phone.trim() : '';
  const rawRelationship = typeof contact?.relationship === 'string' ? contact.relationship.trim() : '';
  if (!rawName.trim() && !rawPhone && !rawRelationship) {
    return { valid: true, value: null, errors: {} };
  }
  const errors = {};
  const normalizedName = normalizeNamePart(rawName);
  if (!rawName.trim()) errors.name = MSG01;
  else if (/[\u0000-\u001f\u007f]/.test(rawName) || /[^\p{L} ]/u.test(normalizedName) || normalizedName.length < 2 || normalizedName.length > 50) {
    errors.name = MSG12_NAME;
  }
  if (!rawPhone) errors.phone = MSG01;
  else if (!/^0\d{9}$/.test(rawPhone)) errors.phone = MSG03_PHONE;
  if (!rawRelationship) errors.relationship = MSG01;
  else if (!EMERGENCY_RELATIONSHIP_CODES.has(rawRelationship)) errors.relationship = 'Vui lòng chọn quan hệ hợp lệ.';
  return {
    valid: Object.keys(errors).length === 0,
    value: Object.keys(errors).length === 0 ? { name: normalizedName, phone: rawPhone, relationship: rawRelationship } : null,
    errors
  };
}

function requestMessage(error) {
  if (error?.status === 401) return 'Phiên đã hết hạn. Vui lòng đăng nhập lại rồi tiếp tục.';
  if (error?.status === 403) return 'Tài khoản hiện tại không có quyền xem hồ sơ này.';
  if (error?.status === 404) return 'Không tìm thấy hồ sơ của tài khoản này.';
  if (error?.status === 409) return 'Hồ sơ đã được cập nhật ở nơi khác. Tải lại trước khi lưu tiếp.';
  if (error?.code === 'CSRF_NOT_READY') return 'Phiên bảo mật chưa sẵn sàng. Vui lòng đăng nhập lại.';
  if (error?.code === 'TIMEOUT' || error?.code === 'NETWORK_ERROR') {
    return 'Chưa nhận được xác nhận từ máy chủ. Tải lại hồ sơ để kiểm tra trạng thái trước khi lưu lại.';
  }
  return 'Không thể lưu hồ sơ lúc này. Kiểm tra thông tin rồi thử lại.';
}

function verifiedDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Đã xác minh';
  return `Đã xác minh ${new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium' }).format(date)}`;
}

function formatBirthDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(typeof value === 'string' ? value : '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

function parseBirthDate(value) {
  if (value === '' || value === null) return null;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(value.trim());
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
}

function tierLabel(code) {
  return PRODUCT_TIER_LABELS[code] ?? code ?? '';
}

function formatDiscountPercent(discountBps) {
  if (!Number.isSafeInteger(discountBps) || discountBps < 0) return '0%';
  return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(discountBps / 100)}%`;
}

export function CustomerProfilePage({ apiRequest }) {
  const session = useSession();
  const phone = usePhoneApp();
  const role = primaryRole(session.user) ?? 'CUSTOMER';
  const nameEditable = role === 'CUSTOMER';
  const operational = !['CUSTOMER', 'PET_SITTER'].includes(role);
  const compact = phone && !operational;
  const api = useMemo(() => apiRequest ?? createApiClient({
    getCsrfToken: session.getCsrfToken,
    onUnauthorized: session.invalidate
  }), [apiRequest, session.getCsrfToken, session.invalidate]);
  const profileAdapter = useMemo(() => createCustomerProfileAdapter(api, { role }), [api, role]);
  const loadProfile = useCallback(({ signal }) => profileAdapter.load({ signal }), [profileAdapter]);
  const profile = useApiResource(loadProfile);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [personal, setPersonal] = useState({});
  const [emergencySubmitted, setEmergencySubmitted] = useState(false);
  const [serverEmergencyErrors, setServerEmergencyErrors] = useState({});
  const emailContact = profile.data?.contacts?.find(contact => contact.channel === 'EMAIL');
  const initialSplit = useMemo(() => resolveInitialSplitName(profile.data), [profile.data]);
  const family = personal.familyAndMiddleName ?? initialSplit.familyAndMiddleName;
  const given = personal.givenName ?? initialSplit.givenName;
  const savedEmergency = profile.data?.emergencyContact;
  const emergency = useMemo(() => ({
    name: personal.emergencyContact?.name ?? savedEmergency?.name ?? '',
    phone: personal.emergencyContact?.phone ?? savedEmergency?.phone ?? '',
    relationship: personal.emergencyContact?.relationship ?? savedEmergency?.relationship ?? ''
  }), [personal.emergencyContact, savedEmergency]);
  const emergencyChanged = Object.hasOwn(personal, 'emergencyContact');
  const emergencyValidation = useMemo(() => validateEmergencyContact(emergency), [emergency]);
  const emergencyErrors = emergencySubmitted
    ? { ...emergencyValidation.errors, ...serverEmergencyErrors }
    : serverEmergencyErrors;
  const relationshipOptions = useMemo(() => (
    emergency.relationship === 'FAMILY'
      ? [...EMERGENCY_RELATIONSHIP_OPTIONS, { value: 'FAMILY', label: 'Người thân' }]
      : EMERGENCY_RELATIONSHIP_OPTIONS
  ), [emergency.relationship]);
  const hasPersonalDraft = Object.keys(personal).length > 0;
  const namesChanged = Object.hasOwn(personal, 'familyAndMiddleName') || Object.hasOwn(personal, 'givenName');
  const nameValidation = useMemo(
    () => validateStructuredName({ familyAndMiddleName: family, givenName: given }, { maxTotal: 50, lettersOnly: true }),
    [family, given]
  );
  const canSave = Boolean(hasPersonalDraft && (!namesChanged || nameValidation.valid));
  const [savePending, setSavePending] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [savePendingNotice, setSavePendingNotice] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (profile.status !== 'success' || savePending || !canSave) return;
    if (role === 'CUSTOMER' && emergencyChanged) {
      setEmergencySubmitted(true);
      if (!emergencyValidation.valid) {
        setSaveError('');
        return;
      }
    }
    setSavePending(true);
    setSaveError('');
    setServerEmergencyErrors({});
    setSavePendingNotice(false);
    setSaved(false);
    try {
      const rawBirthDate = personal.birthDate;
      const birthDate = Object.hasOwn(personal, 'birthDate') ? parseBirthDate(rawBirthDate) : undefined;
      if (rawBirthDate && !birthDate) {
        setSaveError('Ngày sinh phải có định dạng DD/MM/YYYY.');
        return;
      }
      const { emergencyContact: _draftEmergency, ...restPersonal } = personal;
      const fields = {
        ...restPersonal,
        ...(Object.hasOwn(personal, 'birthDate') && { birthDate }),
        ...(namesChanged && {
          familyAndMiddleName: nameValidation.familyAndMiddleName,
          givenName: nameValidation.givenName
        }),
        ...(role === 'CUSTOMER' && emergencyChanged && {
          emergencyContact: emergencyValidation.value
        })
      };
      const result = await profileAdapter.update({ ...fields, expectedVersion: profile.data.version });
      if (result.pending) {
        setSavePendingNotice(true);
        profile.retry();
      } else {
        setSaved(true);
        setPersonal({});
        setEmergencySubmitted(false);
        setServerEmergencyErrors({});
        profile.retry();
        session.updateDisplayName(result.data);
      }
    } catch (error) {
      const fe = error?.fieldErrors ?? {};
      const nextEmergencyErrors = {};
      if (fe['emergencyContact.name'] === 'MSG01') nextEmergencyErrors.name = MSG01;
      else if (fe['emergencyContact.name'] === 'MSG12') nextEmergencyErrors.name = MSG12_NAME;
      if (fe['emergencyContact.phone'] === 'MSG01') nextEmergencyErrors.phone = MSG01;
      else if (fe['emergencyContact.phone'] === 'MSG03') nextEmergencyErrors.phone = MSG03_PHONE;
      if (fe['emergencyContact.relationship'] === 'MSG01') nextEmergencyErrors.relationship = MSG01;
      else if (fe['emergencyContact.relationship']) nextEmergencyErrors.relationship = 'Vui lòng chọn quan hệ hợp lệ.';
      if (Object.keys(nextEmergencyErrors).length > 0) {
        setServerEmergencyErrors(nextEmergencyErrors);
        setEmergencySubmitted(true);
      } else {
        setSaveError(requestMessage(error));
      }
      if (error?.status === 401) session.invalidate();
    } finally {
      setSavePending(false);
    }
  }

  function editPersonal(key, value) {
    setPersonal(previous => ({ ...previous, [key]: value }));
    setSaved(false);
    setSaveError('');
  }

  function editEmergency(field, value) {
    setPersonal(previous => ({
      ...previous,
      emergencyContact: {
        name: previous.emergencyContact?.name ?? savedEmergency?.name ?? '',
        phone: previous.emergencyContact?.phone ?? savedEmergency?.phone ?? '',
        relationship: previous.emergencyContact?.relationship ?? savedEmergency?.relationship ?? '',
        [field]: value
      }
    }));
    setServerEmergencyErrors(previous => (previous[field] ? { ...previous, [field]: '' } : previous));
    setSaved(false);
    setSaveError('');
  }

  return <section className="customer-profile" aria-labelledby="customer-profile-title">
    {operational && <Link className="customer-profile-back" to="/account">← Tài khoản</Link>}
    <div className="customer-profile-heading">
      <h1 id="customer-profile-title" className={compact ? 'workspace-sr-only' : undefined}>Thông tin cá nhân</h1>
      {!compact && <p>Quản lý thông tin cá nhân của bạn.</p>}
    </div>

    {saved && <Notice state="success" title="Đã lưu thay đổi">
      {MSG51_SAVED}
    </Notice>}
    {profile.status === 'loading' && <div className="customer-profile-loading" role="status" aria-label="Đang tải hồ sơ">
      <span /><span /><span />
    </div>}
    {profile.status === 'pending' && <Notice state="pending" title="Đang chờ máy chủ xác nhận">
      Hồ sơ chưa có phản hồi hoàn tất. Bạn có thể tải lại để kiểm tra.
      <Button variant="secondary" onClick={profile.retry}>Tải lại hồ sơ</Button>
    </Notice>}
    {profile.status === 'forbidden' && <Notice state="forbidden" title="Không có quyền xem hồ sơ">
      Tài khoản hiện tại cần quyền truy cập hồ sơ cá nhân.
    </Notice>}
    {profile.status === 'error' && <Notice state="error" title="Không tải được hồ sơ"
      action={<Button variant="secondary" onClick={profile.retry}>Thử lại</Button>}>
      {requestMessage({ code: profile.code })}
    </Notice>}
    {profile.status === 'empty' && <Notice state="empty" title="Chưa có hồ sơ cá nhân">
      Hãy tải lại hoặc liên hệ hỗ trợ nếu thông tin vẫn chưa hiện.
    </Notice>}

    {profile.status === 'success' && <div className="customer-profile-grid">
      <section className="customer-profile-card" aria-labelledby="customer-profile-title">
        {operational && <p className="customer-profile-hint">Vai trò: <strong>{roleLabel(role)}</strong></p>}
        <AvatarEditor personal fallback={profile.data.displayName?.trim().split(/\s+/).slice(-2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase('vi') || 'PW'} onSaved={profile.retry} onBusyChange={setAvatarBusy} />
        <form className="customer-profile-form" data-structured="true" onSubmit={submit}>
          {nameEditable ? <>
            {!profile.data.givenName && profile.data.displayName && (
              <p className="customer-profile-hint">Tên hiển thị hiện tại: <strong>{profile.data.displayName}</strong></p>
            )}
            <Input label="Họ và tên đệm" value={family} onChange={event => editPersonal('familyAndMiddleName', event.target.value)}
              autoComplete="family-name" maxLength={50} error={namesChanged ? nameValidation.errors.familyAndMiddleName : ''} />
            <Input label="Tên" value={given} onChange={event => editPersonal('givenName', event.target.value)}
              autoComplete="given-name" maxLength={50} error={namesChanged ? nameValidation.errors.givenName : ''} />
          </> : <Input label="Họ tên" value={profile.data.displayName ?? ''} readOnly
            hint="Liên hệ Quản trị viên để sửa họ tên." />}
          <Input label="Ngày sinh" type="text" inputMode="numeric" placeholder="DD/MM/YYYY" value={Object.hasOwn(personal, 'birthDate') ? personal.birthDate ?? '' : formatBirthDate(profile.data.birthDate)}
            onChange={event => editPersonal('birthDate', event.target.value || null)} autoComplete="bday" />
          <label className="pwc-field">Giới tính
            <select className="pwc-control" value={Object.hasOwn(personal, 'gender') ? personal.gender ?? '' : profile.data.gender ?? ''}
              onChange={event => editPersonal('gender', event.target.value || null)}>
              <option value="">Chưa cung cấp</option><option value="MALE">Nam</option><option value="FEMALE">Nữ</option>
              <option value="OTHER">Khác</option><option value="UNDISCLOSED">Không muốn chia sẻ</option>
            </select>
          </label>
          <p className="customer-profile-hint">Ngày sinh và giới tính không bắt buộc.</p>
          {role === 'CUSTOMER' && <fieldset className="customer-profile-emergency">
            <legend>Người liên hệ khẩn cấp</legend>
            <p className="customer-profile-hint">Không bắt buộc. Nếu điền một trong ba mục, bạn cần điền đủ cả ba mục.</p>
            <div className="customer-profile-emergency-grid">
              <Input label="Họ tên người liên hệ" value={emergency.name} maxLength={50}
                onChange={event => editEmergency('name', event.target.value)}
                error={emergencyErrors.name} />
              <Input label="Số điện thoại" type="tel" inputMode="numeric" placeholder="0xxxxxxxxx" maxLength={10}
                value={emergency.phone} onChange={event => editEmergency('phone', event.target.value)}
                error={emergencyErrors.phone} />
              <Select label="Quan hệ với bạn" value={emergency.relationship}
                onChange={event => editEmergency('relationship', event.target.value)}
                error={emergencyErrors.relationship}>
                <option value="">Chọn quan hệ</option>
                {relationshipOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </div>
          </fieldset>}
          <Button type="submit" loading={savePending} loadingLabel="Đang lưu…"
            disabled={avatarBusy || !canSave}>
            Lưu thay đổi
          </Button>
        </form>
        {saveError && <Notice state="error" title="Chưa xác nhận thay đổi"
          action={<Button variant="secondary" onClick={() => { setSaveError(''); profile.retry(); }}>Tải lại hồ sơ</Button>}>
          {saveError}
        </Notice>}
        {savePendingNotice && <Notice state="pending" title="Đang đối chiếu thay đổi">
          Máy chủ đã nhận yêu cầu xử lý. Tải lại hồ sơ để xem kết quả đã lưu.
          <Button variant="secondary" onClick={profile.retry}>Đối chiếu hồ sơ</Button>
        </Notice>}
      </section>

      {role === 'CUSTOMER' && <section className="customer-profile-card" aria-labelledby="profile-tier-title">
        <div className="customer-profile-card-heading">
          <h2 id="profile-tier-title">Hạng thành viên</h2>
        </div>
        {profile.data.tier && Array.isArray(profile.data.tier.tiers) && profile.data.tier.tiers.length > 0 ? <>
          <div className="customer-profile-tier-current">
            <strong>{tierLabel(profile.data.tier.code)} · giảm {formatDiscountPercent(profile.data.tier.discountBps)}</strong>
            {profile.data.tier.discountBlocked && <p className="customer-profile-tier-blocked">Tạm thời chưa được giảm theo hạng</p>}
          </div>
          <ul className="customer-profile-tiers">
            {profile.data.tier.tiers.map(item => <li key={item.code} data-tier-code={item.code}
              aria-current={item.code === profile.data.tier.code ? 'true' : undefined}>
              <span>
                <strong>{tierLabel(item.code)}</strong>
                <small>Từ {formatVnd(item.minSpendVnd)}</small>
              </span>
              <b>Giảm {formatDiscountPercent(item.discountBps)}</b>
            </li>)}
          </ul>
          <p className="customer-profile-hint">Hạng được cập nhật mỗi đêm theo số tiền bạn đã thanh toán trong 12 tháng gần nhất.</p>
        </> : <p className="customer-profile-hint">Chưa có thông tin hạng thành viên.</p>}
      </section>}

      {compact && <section className="customer-profile-card customer-profile-mobile-email" aria-labelledby="profile-email-title">
        <div className="customer-profile-card-heading">
          <h2 id="profile-email-title">Email</h2>
        </div>
        {emailContact ? <>
          <div className="customer-profile-mobile-email__value">
            <strong>{emailContact.maskedValue}</strong>
            <span>Đã xác minh</span>
          </div>
          <div className="customer-profile-mobile-email__actions">
            <Link className="pwc-button pwc-button--secondary" to="/account/settings">Thay đổi</Link>
          </div>
        </> : <p className="customer-profile-hint">Chưa có email đã xác minh.</p>}
      </section>}

      {!compact && <section className="customer-profile-card" aria-labelledby="profile-contacts-title">
        <div className="customer-profile-card-heading">
          <h2 id="profile-contacts-title">Thông tin liên hệ</h2>
        </div>
        {profile.data.contacts?.length ? <ul className="customer-profile-contacts">
          {profile.data.contacts.map((contact, index) => <li key={`${contact.channel}-${index}`}>
            <span className="customer-profile-contact-icon" aria-hidden="true">{contact.channel === 'EMAIL' ? <Mail size={18} /> : <Phone size={18} />}</span>
            <span><strong>{contact.channel === 'EMAIL' ? 'Email' : 'Điện thoại'}</strong>
              <small>{verifiedDate(contact.verifiedAt)}</small></span>
            <b>{contact.maskedValue}</b>
          </li>)}
        </ul> : <Notice state="empty" title="Chưa có kênh liên hệ đã xác minh">
          Thông tin liên hệ sẽ hiển thị sau khi được xác minh.
        </Notice>}
        <Link className="customer-profile-contact-link" to="/account/settings">Quản lý liên hệ</Link>
        <p className="customer-profile-private-note"><ShieldCheck size={18} aria-hidden="true" />Liên hệ được che để bảo vệ tài khoản. Thay đổi cần xác minh bằng OTP.</p>
      </section>}
    </div>}
  </section>;
}
