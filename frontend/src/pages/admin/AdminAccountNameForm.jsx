import { useRef, useState } from 'react';
import { Button, Input } from '../../components/ui/index.js';
import { correctUserName } from '../../services/user-admin-api.js';
import { normalizeNamePart } from '../../utils/person-name.js';
import { isSingleRole } from '../../utils/role-access.js';

const NAME_CORRECTION_ROLES = ['PET_SITTER', 'STAFF', 'SALE_STAFF'];
const INVALID_FULL_NAME = 'Họ tên phải có từ 2 đến 50 chữ cái và khoảng trắng.';

export function AdminAccountNameForm({ user, request, disabled, onEdit, onSaved, onReload }) {
  const currentName = user.fullName || user.displayName;
  const [draft, setDraft] = useState(currentName);
  const [fieldError, setFieldError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [mustReload, setMustReload] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const editable = isSingleRole(user.roles) && NAME_CORRECTION_ROLES.includes(user.roles[0]);
  if (!editable) return <Input label="Họ tên" value={currentName} readOnly />;

  async function submit(event) {
    event.preventDefault();
    if (disabled || mustReload || savingRef.current) return;
    const fullName = normalizeNamePart(draft);
    const length = [...fullName].length;
    if (length < 2 || length > 50 || /[^\p{L} ]/u.test(draft.normalize('NFC'))) {
      setFieldError(INVALID_FULL_NAME);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setFieldError('');
    setSaveError('');
    try {
      await correctUserName(request, user, fullName);
      onSaved();
    } catch (error) {
      if (error?.code === 'MSG12') setFieldError(INVALID_FULL_NAME);
      else if (error?.status === 409 || !error?.status) {
        setMustReload(true);
        setSaveError(error?.status === 409
          ? 'Tài khoản đã thay đổi. Vui lòng tải lại thông tin trước khi lưu.'
          : 'Chưa xác nhận được kết quả lưu. Vui lòng tải lại thông tin.');
      } else if (error?.status === 403) setSaveError('Bạn không có quyền sửa họ tên tài khoản này.');
      else setSaveError('Không thể lưu họ tên. Vui lòng thử lại.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <form className="admin-account-name-form" noValidate onSubmit={submit}>
    <Input label="Họ tên" value={draft} required readOnly={saving || disabled || mustReload}
      error={fieldError} autoComplete="name" onChange={event => {
        setDraft(event.target.value);
        setFieldError('');
        setSaveError('');
        onEdit();
      }} />
    {saveError && <p role="alert" className="pwc-field-error">{saveError}</p>}
    {mustReload
      ? <Button type="button" variant="secondary" onClick={onReload}>Tải lại thông tin</Button>
      : <Button type="submit" variant="secondary" disabled={saving || disabled}>Lưu họ tên</Button>}
  </form>;
}
