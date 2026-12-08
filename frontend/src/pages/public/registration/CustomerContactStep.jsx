import { Link } from 'react-router-dom';
import { Mail, Phone } from 'lucide-react';

const CHANNELS = Object.freeze([
  { value: 'EMAIL', label: 'Email', field: 'email', Icon: Mail },
  { value: 'PHONE', label: 'Số điện thoại', field: 'phone', Icon: Phone }
]);

function ContactError({ id, field, message }) {
  return <span id={id} className="registration-field-error" role="alert">
    {message === 'CONTACT_ALREADY_LINKED'
      ? <>{field === 'email' ? 'Email này đã được tài khoản khác sử dụng.' : 'Số điện thoại này đã được tài khoản khác sử dụng.'}{' '}<Link to="/sign-in">Đăng nhập</Link></>
      : message}
  </span>;
}

export function PolicyLoadStatus({ policies, notReadyMessage }) {
  if (policies.ready) return null;
  return <p className="registration-policy-status" role="status">
    {policies.status === 'loading'
      ? 'Đang tải các chính sách áp dụng…'
      : policies.status === 'error'
        ? <>Chưa tải được chính sách. <button type="button" onClick={policies.retry}>Thử lại</button></>
        : notReadyMessage}
  </p>;
}

/** Phase 2: both contacts plus the channel that receives the registration OTP. */
export function CustomerContactStep({ values, channel, errors, busy, policies, fieldRef, onChange, onChannelChange }) {
  const other = CHANNELS.find(item => item.value !== channel);
  return <div className="registration-phase" data-phase="contact">
    <div className="registration-name-row registration-contact-row">
      <div className="registration-field">
        <label htmlFor="registration-email">Email</label>
        <input ref={fieldRef('email')} id="registration-email" name="email" type="email" autoComplete="email" required
          value={values.email} placeholder="hello@pawworld.com" disabled={busy} maxLength={254}
          aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'registration-email-error' : undefined}
          onChange={event => onChange('email', event.target.value)} />
        {errors.email && <ContactError id="registration-email-error" field="email" message={errors.email} />}
      </div>
      <div className="registration-field">
        <label htmlFor="registration-phone">Số điện thoại</label>
        <input ref={fieldRef('phone')} id="registration-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" required
          value={values.phone} placeholder="0912 345 678" disabled={busy} maxLength={20}
          aria-invalid={Boolean(errors.phone)}
          aria-describedby={errors.phone ? 'registration-phone-error' : 'registration-phone-hint'}
          onChange={event => onChange('phone', event.target.value)} />
        {errors.phone
          ? <ContactError id="registration-phone-error" field="phone" message={errors.phone} />
          : <span id="registration-phone-hint" className="registration-hint">Số di động 10 số, đầu 03, 05, 07, 08 hoặc 09. Ví dụ: 0912 345 678.</span>}
      </div>
    </div>

    <fieldset className="registration-otp-channel" aria-describedby="registration-otp-channel-note">
      <legend>Nhận mã OTP qua</legend>
      <div className="registration-otp-channel__options">
        {CHANNELS.map(({ value, label, Icon }) => <label key={value} className={channel === value ? 'is-selected' : undefined}>
          <input type="radio" name="otpChannel" value={value} checked={channel === value} disabled={busy}
            onChange={() => onChannelChange(value)} />
          <Icon size={17} aria-hidden="true" /><span>{label}</span>
        </label>)}
      </div>
      <p id="registration-otp-channel-note" className="registration-hint registration-otp-channel__note">
        {other.label} vẫn được lưu và sẽ được xác minh vào lần đầu bạn đăng nhập bằng {other.label.toLowerCase()}.
      </p>
    </fieldset>

    <PolicyLoadStatus policies={policies} notReadyMessage="Chưa thể gửi mã: chính sách đăng ký hiện chưa có hiệu lực. Vui lòng quay lại sau." />
  </div>;
}
