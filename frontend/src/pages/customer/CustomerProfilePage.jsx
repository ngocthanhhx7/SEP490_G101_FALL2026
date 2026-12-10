import { AvatarEditor } from '../../components/common/ProfileAvatar.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, CalendarDays, Crown, Medal } from 'lucide-react';
import VisibilityIcon from '@mui/icons-material/Visibility';
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff';
import { Button, Input, Notice } from '../../components/ui/index.js';
import { Mail, Phone, ShieldCheck } from 'lucide-react';
import { Button, Input, Notice, Select } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { primaryRole, roleLabel } from '../../utils/role-access.js';
import { normalizeNamePart, resolveInitialSplitName, validateStructuredName } from '../../utils/person-name.js';
import { formatVnd } from '../../utils/product-format.js';
import { vietnamDate } from '../../utils/calendar-date.js';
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

function formatBirthDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value ?? '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

function tierLabel(code) {
  return PRODUCT_TIER_LABELS[code] ?? code ?? '';
}

const tierIcons = { MEMBER: Award, SILVER: Medal, GOLD: Crown };

function validateEmergencyContact(contact) {
  const name = typeof contact.name === 'string' ? normalizeNamePart(contact.name) : '';
  const phone = typeof contact.phone === 'string' ? contact.phone.trim() : '';
  const relationship = typeof contact.relationship === 'string' ? contact.relationship.trim() : '';
  const empty = !name && !phone && !relationship;
  const errors = {};
  if (!empty) {
    if (!name) errors.name = 'Nhập tên người liên hệ.';
    else if (name.length < 2 || name.length > 50 || /[^\p{L} ]/u.test(name) || /[\u0000-\u001f\u007f]/u.test(contact.name)) errors.name = 'Tên gồm 2–50 chữ cái và khoảng trắng.';
    if (!/^(?:0\d{9}|\+84\d{9})$/.test(phone)) errors.phone = 'Nhập số điện thoại Việt Nam hợp lệ.';
    if (!relationship) errors.relationship = 'Nhập mối quan hệ.';
    else if (relationship.length > 40 || /[\u0000-\u001f\u007f]/u.test(relationship)) errors.relationship = 'Mối quan hệ không được quá 40 ký tự.';
  }
  return { errors, valid: Object.keys(errors).length === 0, value: empty ? null : { name, phone, relationship } };
}

function formatDiscountPercent(discountBps) {
  if (!Number.isSafeInteger(discountBps) || discountBps < 0) return '0%';
  return `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(discountBps / 100)}%`;
}

export function CustomerProfilePage({ apiRequest, renderContactSettings }) {
  const session = useSession();
  const phone = usePhoneApp();
  const role = primaryRole(session.user) ?? 'CUSTOMER';
  const customer = role === 'CUSTOMER';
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
  const phoneContact = profile.data?.contacts?.find(contact => contact.channel === 'PHONE');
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
  const emergencyContact = personal.emergencyContact ?? profile.data?.emergencyContact ?? { name: '', phone: '', relationship: '' };
  const emergencyValidation = validateEmergencyContact(emergencyContact);
  const emergencyChanged = Object.hasOwn(personal, 'emergencyContact');
  const canSave = Boolean(hasPersonalDraft && (!namesChanged || nameValidation.valid)
    && (!customer || !emergencyChanged || emergencyValidation.valid));
  const [savePending, setSavePending] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [savePendingNotice, setSavePendingNotice] = useState(false);
  const [saved, setSaved] = useState(false);
  const [revealedContacts, setRevealedContacts] = useState({});
  const [revealPending, setRevealPending] = useState('');
  const [revealError, setRevealError] = useState({});
  const birthDateInput = useRef(null);
  const birthDateValue = Object.hasOwn(personal, 'birthDate') ? personal.birthDate ?? '' : profile.data?.birthDate ?? '';
  const birthDateError = birthDateValue && birthDateValue > vietnamDate() ? 'Ngày sinh không thể là ngày trong tương lai.' : '';
  const CurrentTierIcon = tierIcons[profile.data?.tier?.code] ?? Award;

  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(false), 5000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  async function submit(event) {
    event.preventDefault();
    if (profile.status !== 'success' || savePending || !canSave) return;
    if (personal.birthDate && personal.birthDate > vietnamDate()) return;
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
      const fields = {
        ...personal,
        ...(namesChanged && {
          familyAndMiddleName: nameValidation.familyAndMiddleName,
          givenName: nameValidation.givenName
        }),
        ...(role === 'CUSTOMER' && emergencyChanged && {
          emergencyContact: emergencyValidation.value
        })
      };
      if (emergencyChanged) fields.emergencyContact = emergencyValidation.value;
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

  function cancelDraft() {
    setPersonal({});
    setSaveError('');
    setSavePendingNotice(false);
    setSaved(false);
  }

  async function toggleContact(channel, contact) {
    if (revealedContacts[channel]?.maskedValue === contact.maskedValue) {
      setRevealedContacts(previous => ({ ...previous, [channel]: null }));
      return;
    }
    setRevealPending(channel);
    setRevealError(previous => ({ ...previous, [channel]: '' }));
    try {
      const result = await profileAdapter.revealContact(channel);
      if (result.data?.channel !== channel || typeof result.data.value !== 'string') throw new Error('Invalid contact response');
      setRevealedContacts(previous => ({ ...previous, [channel]: { maskedValue: contact.maskedValue, value: result.data.value } }));
    } catch {
      setRevealError(previous => ({ ...previous, [channel]: 'Không thể hiện liên hệ lúc này. Hãy thử lại.' }));
    } finally {
      setRevealPending('');
    }
  }

  function contactField(label, channel, contact) {
    const shown = Boolean(contact && revealedContacts[channel]?.maskedValue === contact.maskedValue);
    return <div className="pwc-field" key={channel}>
      <span className="pwc-label">{label}</span>
      <span className="pwc-control customer-profile-readonly">
        <span>{shown ? revealedContacts[channel].value : contact?.maskedValue ?? 'Chưa cập nhật'}</span>
        {contact && <button type="button" aria-label={`${shown ? 'Ẩn' : 'Hiện'} ${label.toLocaleLowerCase('vi-VN')}`}
          aria-pressed={shown} disabled={revealPending === channel} onClick={() => toggleContact(channel, contact)}>
          {shown ? <VisibilityOffIcon fontSize="small" aria-hidden="true" /> : <VisibilityIcon fontSize="small" aria-hidden="true" />}
        </button>}
      </span>
      {revealError[channel] && <span className="pwc-field-error" role="alert">{revealError[channel]}</span>}
    </div>;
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
      <section className="customer-profile-card" aria-labelledby="customer-personal-title">
        <h2 id="customer-personal-title">Thông tin cá nhân</h2>
        {operational && <p className="customer-profile-hint">Vai trò: <strong>{roleLabel(role)}</strong></p>}
        <AvatarEditor personal fallback={profile.data.displayName?.trim().split(/\s+/).slice(-2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase('vi') || 'PW'} onSaved={profile.retry} onBusyChange={setAvatarBusy} />
        <form className="customer-profile-form" data-structured="true" onSubmit={submit}>
{customer ? (
  <>
    {!profile.data.givenName && profile.data.displayName && (
      <p className="customer-profile-hint">
        Tên hiển thị hiện tại: <strong>{profile.data.displayName}</strong>
      </p>
    )}
    <Input
      label="Họ và tên đệm"
      value={family}
      onChange={event => editPersonal('familyAndMiddleName', event.target.value)}
      autoComplete="family-name"
      maxLength={50}
      error={namesChanged ? nameValidation.errors.familyAndMiddleName : ''}
    />
    <Input
      label="Tên"
      value={given}
      onChange={event => editPersonal('givenName', event.target.value)}
      autoComplete="given-name"
      maxLength={50}
      error={namesChanged ? nameValidation.errors.givenName : ''}
    />

    <fieldset className="customer-profile-emergency">
      <legend>Liên hệ khẩn cấp</legend>
      <div className="customer-profile-emergency__fields">
        <Input
          label="Họ tên"
          value={emergency.name}
          maxLength={50}
          onChange={event => editEmergency('name', event.target.value)}
          error={emergencyErrors.name}
        />
        <Input
          label="Số điện thoại"
          type="tel"
          autoComplete="tel"
          value={emergency.phone}
          maxLength={13}
          onChange={event => editEmergency('phone', event.target.value)}
          error={emergencyErrors.phone}
        />
        <Input
          label="Mối quan hệ"
          value={emergency.relationship}
          maxLength={40}
          onChange={event => editEmergency('relationship', event.target.value)}
          error={emergencyErrors.relationship}
        />
      </div>
      <p className="customer-profile-hint">
        Thông tin này chỉ dùng để liên hệ khi Paw World Care không thể liên lạc với bạn trong lúc cung cấp dịch vụ.
      </p>
    </fieldset>
  </>
) : (
  <>
    <Input
      label="Họ tên"
      value={profile.data.displayName ?? ''}
      readOnly
      hint="Liên hệ Quản trị viên để sửa họ tên."
    />
    {contactField('Email', 'EMAIL', emailContact)}
    {contactField('Số điện thoại', 'PHONE', phoneContact)}

    <div className="pwc-field customer-profile-birth-date">
      <span className="pwc-label">Ngày sinh</span>
      <div className="customer-profile-birth-date__control">
        <span>{formatBirthDate(birthDateValue) || 'DD/MM/YYYY'}</span>
        <button
          className="customer-profile-birth-date__picker"
          type="button"
          aria-label="Chọn ngày sinh từ lịch"
          aria-describedby={birthDateError ? 'customer-birth-date-error' : undefined}
          onClick={() => birthDateInput.current?.showPicker()}
        >
          <CalendarDays size={18} aria-hidden="true" />
        </button>
        <input
          ref={birthDateInput}
          className="customer-profile-birth-date__native"
          type="date"
          aria-label="Ngày sinh"
          tabIndex={-1}
          value={birthDateValue}
          aria-invalid={Boolean(birthDateError)}
          aria-describedby={birthDateError ? 'customer-birth-date-error' : undefined}
          onChange={event => editPersonal('birthDate', event.target.value || null)}
          autoComplete="bday"
        />
      </div>
      {birthDateError && (
        <p className="pwc-field-error" id="customer-birth-date-error">{birthDateError}</p>
      )}
    </div>

    <label className="pwc-field">
      Giới tính
      <select
        className="pwc-control"
        value={Object.hasOwn(personal, 'gender') ? personal.gender ?? '' : profile.data.gender ?? ''}
        onChange={event => editPersonal('gender', event.target.value || null)}
      >
        <option value="">Chưa cung cấp</option>
        <option value="MALE">Nam</option>
        <option value="FEMALE">Nữ</option>
        <option value="OTHER">Khác</option>
        <option value="UNDISCLOSED">Không muốn chia sẻ</option>
      </select>
    </label>
    <p className="customer-profile-hint">Ngày sinh và giới tính không bắt buộc.</p>
  </>
)}

<div className="customer-profile-actions">
  <Button
    type="submit"
    loading={savePending}
    loadingLabel="Đang lưu…"
    disabled={avatarBusy || !canSave}
  >
    Lưu thay đổi
  </Button>
  {customer && (
    <Button
      type="button"
      variant="ghost"
      onClick={cancelDraft}
      disabled={avatarBusy || savePending || !hasPersonalDraft}
    >
      Hủy
    </Button>
  )}
</div>
            <select className="pwc-control" value={Object.hasOwn(personal, 'gender') ? personal.gender ?? '' : profile.data.gender ?? ''}
              onChange={event => editPersonal('gender', event.target.value || null)}>
              <option value="">Chưa cung cấp</option><option value="MALE">Nam</option><option value="FEMALE">Nữ</option>
              <option value="OTHER">Khác</option><option value="UNDISCLOSED">Không muốn chia sẻ</option>
            </select>
          </label>}
          {!customer && <p className="customer-profile-hint">Ngày sinh và giới tính không bắt buộc.</p>}
          <div className="customer-profile-actions">
            <Button type="submit" loading={savePending} loadingLabel="Đang lưu…" disabled={avatarBusy || !canSave}>Lưu thay đổi</Button>
            {customer && <Button type="button" variant="ghost" onClick={cancelDraft} disabled={avatarBusy || savePending || !hasPersonalDraft}>Hủy</Button>}
          </div>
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

      {renderContactSettings && <section className="customer-profile-card customer-profile-contact-card" aria-labelledby="customer-contact-security-title">
        <div className="customer-profile-card-heading"><h2 id="customer-contact-security-title">Liên hệ &amp; bảo mật</h2></div>
        <div className="customer-profile-contact-values">
          {contactField('Email', 'EMAIL', emailContact)}
          {contactField('Số điện thoại', 'PHONE', phoneContact)}
        </div>
        {renderContactSettings(() => { setRevealedContacts({}); profile.retry(); })}
      </section>}

      {role === 'CUSTOMER' && <section className="customer-profile-card" aria-labelledby="profile-tier-title">
        <div className="customer-profile-card-heading">
          <h2 id="profile-tier-title">Hạng thành viên</h2>
        </div>
        {profile.data.tier && Array.isArray(profile.data.tier.tiers) && profile.data.tier.tiers.length > 0 ? <>
          <div className="customer-profile-tier-current">
            <strong><CurrentTierIcon data-tier-icon={profile.data.tier.code} size={18} aria-hidden="true" />{tierLabel(profile.data.tier.code)} · giảm {formatDiscountPercent(profile.data.tier.discountBps)}</strong>
            {profile.data.tier.discountBlocked && <p className="customer-profile-tier-blocked">Tạm thời chưa được giảm theo hạng</p>}
          </div>
          <ul className="customer-profile-tiers">
            {profile.data.tier.tiers.map(item => {
              const Icon = tierIcons[item.code] ?? Award;
              return <li key={item.code} data-tier-code={item.code}
                aria-current={item.code === profile.data.tier.code ? 'true' : undefined}>
                <span>
                  <strong><Icon data-tier-icon={item.code} size={16} aria-hidden="true" />{tierLabel(item.code)}</strong>
                  <small>Từ {formatVnd(item.minSpendVnd)}</small>
                </span>
                <b>Giảm {formatDiscountPercent(item.discountBps)}</b>
              </li>;
            })}
          </ul>
          <p className="customer-profile-hint">Hạng được cập nhật mỗi đêm theo số tiền bạn đã thanh toán trong 12 tháng gần nhất.</p>
        </> : <p className="customer-profile-hint">Chưa có thông tin hạng thành viên.</p>}
      </section>}

    </div>}
  </section>;
}
