import { useRef, useState } from 'react';
import { Button, Dialog, Input, Notice, Select } from '../../components/ui/index.js';

const REQUIRED_MESSAGE = 'Trường này là bắt buộc.';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_INVALID_CHAR = /[^\p{L} ]/u;

function normalizePhoneInput(raw) {
  const compact = raw.trim().replace(/[ ()-]/g, '');
  if (/^0\d{9}$/.test(compact)) return `+84${compact.slice(1)}`;
  return compact;
}

export function CreateStaffAccountDialog({ request, onClose, onCreated }) {
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState('');
  const [errors, setErrors] = useState({});
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  const clearError = key => setErrors(previous => (previous[key] ? { ...previous, [key]: undefined } : previous));

  async function submit(event) {
    event.preventDefault();
    if (inFlight.current || busy) return;

    const next = {};
    const trimmedName = fullName.trim().replace(/\s+/g, ' ');
    if (!trimmedName) next.fullName = REQUIRED_MESSAGE;
    else if (NAME_INVALID_CHAR.test(trimmedName.normalize('NFC')) || [...trimmedName].length < 2 || [...trimmedName].length > 50) {
      next.fullName = 'Họ và tên gồm 2 đến 50 chữ cái và khoảng trắng.';
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail) next.email = REQUIRED_MESSAGE;
    else if (!EMAIL_PATTERN.test(trimmedEmail)) next.email = 'Email chưa đúng định dạng.';

    const trimmedPhone = phone.trim();
    if (!trimmedPhone) next.phone = REQUIRED_MESSAGE;
    else if (!/^\+[1-9]\d{7,14}$/.test(normalizePhoneInput(trimmedPhone))) {
      next.phone = 'Nhập số điện thoại Việt Nam hợp lệ, ví dụ 0912345678.';
    }

    if (!role) next.role = REQUIRED_MESSAGE;

    if (Object.keys(next).length) {
      setErrors(next);
      return;
    }

    setErrors({});
    setFeedback('');
    inFlight.current = true;
    setBusy(true);
    try {
      const response = await request('/users/staff', {
        method: 'POST',
        body: {
          fullName: trimmedName,
          email: trimmedEmail,
          phone: trimmedPhone,
          role
        }
      });
      if (response.pending) {
        setFeedback('Yêu cầu đang được xử lý. Hãy tải lại danh sách để kiểm tra trước khi gửi lại.');
        return;
      }
      onCreated(response.data);
    } catch (error) {
      if (error?.code === 'CONTACT_ALREADY_LINKED') {
        const fieldErrors = error?.fieldErrors;
        if (fieldErrors && (fieldErrors.email || fieldErrors.phone)) {
          setErrors({
            ...(fieldErrors.email ? { email: fieldErrors.email } : {}),
            ...(fieldErrors.phone ? { phone: fieldErrors.phone } : {})
          });
        } else {
          setFeedback('Email hoặc số điện thoại này đã được tài khoản khác sử dụng.');
        }
      } else if (error?.code === 'MSG12') {
        setErrors({ fullName: 'Họ và tên gồm 2 đến 50 chữ cái và khoảng trắng.' });
      } else if (error?.status === 401 || error?.status === 403) {
        setFeedback('Phiên quản trị không còn hợp lệ hoặc bạn không có quyền tạo tài khoản.');
      } else if (error?.status === 422) {
        setFeedback('Thông tin chưa hợp lệ. Kiểm tra họ tên, email, số điện thoại và vai trò.');
      } else {
        setFeedback('Chưa nhận được xác nhận từ máy chủ. Tải lại danh sách để kiểm tra trước khi thử lại.');
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={() => { if (!busy) onClose(); }}
      dismissible={!busy}
      title="Tạo tài khoản nhân viên"
      description="Tạo tài khoản Nhân viên hoặc Nhân viên bán hàng."
      footer={
        <>
          <Button variant="secondary" disabled={busy} onClick={onClose}>Hủy</Button>
          <Button form="admin-create-staff-form" type="submit" loading={busy} loadingLabel="Đang tạo…">
            Tạo tài khoản
          </Button>
        </>
      }
    >
      <form id="admin-create-staff-form" className="admin-decision-form" noValidate onSubmit={submit}>
        <Input
          label="Họ và tên"
          required
          minLength={2}
          maxLength={50}
          disabled={busy}
          value={fullName}
          error={errors.fullName}
          onChange={event => { setFullName(event.target.value); clearError('fullName'); }}
          autoComplete="off"
        />
        <Input
          label="Email"
          type="email"
          required
          disabled={busy}
          value={email}
          error={errors.email}
          onChange={event => { setEmail(event.target.value); clearError('email'); }}
          placeholder="staff@pawworld.vn"
          autoComplete="off"
        />
        <Input
          label="Số điện thoại"
          type="tel"
          required
          disabled={busy}
          value={phone}
          error={errors.phone}
          onChange={event => { setPhone(event.target.value); clearError('phone'); }}
          placeholder="0912345678"
          autoComplete="off"
        />
        <Select
          label="Vai trò"
          required
          disabled={busy}
          value={role}
          error={errors.role}
          onChange={event => { setRole(event.target.value); clearError('role'); }}
        >
          <option value="">Chọn vai trò</option>
          <option value="STAFF">Nhân viên</option>
          <option value="SALE_STAFF">Nhân viên bán hàng</option>
        </Select>
        <p className="admin-muted">
          Cả email và số điện thoại được tạo ở trạng thái chưa xác nhận và sẽ tự xác nhận ở lần đầu nhân viên đăng nhập bằng mã OTP gửi tới liên hệ đó.
        </p>
        {feedback && <Notice state="error" title="Chưa tạo được tài khoản">{feedback}</Notice>}
      </form>
    </Dialog>
  );
}
