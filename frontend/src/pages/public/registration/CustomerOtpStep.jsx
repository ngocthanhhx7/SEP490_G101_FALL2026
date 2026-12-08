import { Eye, EyeOff } from 'lucide-react';
import { PolicyContextLinks } from '../policies/PolicyLinks.jsx';
import { PolicyLoadStatus } from './CustomerContactStep.jsx';

export function formatTimer(seconds) {
  const safeSeconds = Math.max(0, seconds);
  return `${String(Math.floor(safeSeconds / 60)).padStart(2, '0')}:${String(safeSeconds % 60).padStart(2, '0')}`;
}

/** Phase 3: OTP entry for the chosen channel, then policy consent. */
export function CustomerOtpStep({
  channel, contact, maskedContact, contactVisible, onToggleContact,
  code, onCodeChange, secondsRemaining, resendRemaining, hasChallenge, canResend, onResend,
  agreement, onAgreementChange, policies, errors, busy, fieldRef
}) {
  const contactLabel = channel === 'EMAIL' ? 'Email' : 'Số điện thoại';
  return <div className="registration-phase" data-phase="otp">
    <div className="registration-field">
      <label htmlFor="registration-otp-contact">Mã được gửi tới {contactLabel.toLowerCase()}</label>
      <div className="registration-contact-readonly">
        <input id="registration-otp-contact" type="text" value={contactVisible ? contact : maskedContact ?? ''} readOnly />
        <button type="button" className="registration-contact-visibility" aria-label={contactVisible ? `Ẩn ${contactLabel.toLowerCase()}` : `Hiện ${contactLabel.toLowerCase()}`}
          aria-pressed={contactVisible} onClick={onToggleContact}>
          {contactVisible ? <EyeOff size={19} aria-hidden="true" /> : <Eye size={19} aria-hidden="true" />}
        </button>
      </div>
    </div>

    <section className="registration-otp" aria-labelledby="registration-otp-title">
      <div className="registration-otp-heading">
        <h3 id="registration-otp-title">Mã xác thực OTP (6 chữ số)</h3>
        {hasChallenge && <span className="registration-countdown" aria-label={`Mã còn hiệu lực ${formatTimer(secondsRemaining)}`}>
          <span aria-hidden="true">◷</span> Hiệu lực trong {formatTimer(secondsRemaining)}
        </span>}
      </div>
      <div className="registration-otp-row">
        <input ref={fieldRef('code')} id="registration-code" name="code" type="text" inputMode="numeric"
          autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} disabled={busy}
          placeholder="000000" aria-label="Mã OTP gồm 6 chữ số"
          aria-invalid={Boolean(errors.code)} aria-describedby={errors.code ? 'registration-code-error' : 'registration-code-hint'}
          onChange={event => onCodeChange(event.target.value.replace(/\D/g, '').slice(0, 6))} />
        <button className="registration-send" type="button" aria-busy={busy}
          onClick={onResend} disabled={busy || !canResend || !policies.ready}>
          {busy ? 'Đang gửi…' : hasChallenge && resendRemaining > 0
            ? `Gửi lại sau ${formatTimer(resendRemaining)}` : 'Gửi lại mã OTP'}
        </button>
      </div>
      {errors.code
        ? <span id="registration-code-error" className="registration-field-error">{errors.code}</span>
        : <span id="registration-code-hint" className="registration-hint">
          🔒 Mã OTP dùng một lần, hết hạn sau 5 phút. Tối đa 5 mã mỗi giờ; hãy chờ ít nhất 60 giây giữa các lần gửi.
        </span>}
      {errors.challenge && <span className="registration-field-error" role="alert">{errors.challenge}</span>}
      {hasChallenge && secondsRemaining <= 0 && <span className="registration-hint">Mã đã hết hạn. Bạn có thể yêu cầu mã mới.</span>}
    </section>

    <div className="registration-consent">
      <input ref={fieldRef('agreement')} id="registration-agreement" type="checkbox" checked={agreement} disabled={busy || !policies.ready}
        aria-invalid={Boolean(errors.agreement)} aria-describedby={errors.agreement ? 'registration-agreement-error' : undefined}
        onChange={event => onAgreementChange(event.target.checked)} />
      <label htmlFor="registration-agreement">Tôi đồng ý với các chính sách áp dụng của Paw World Care.</label>
      <PolicyContextLinks context="registration" />
      <PolicyLoadStatus policies={policies} notReadyMessage="Đăng ký sẽ mở khi hai chính sách được phê duyệt và có hiệu lực." />
      {errors.agreement && <span id="registration-agreement-error" className="registration-field-error">{errors.agreement}</span>}
    </div>
  </div>;
}
