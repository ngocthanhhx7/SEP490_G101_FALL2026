import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useSession } from '../../contexts/SessionContext.jsx';
import { otpFeedback } from '../../utils/otp-feedback.js';
import { apiErrorFeedback } from '../../utils/api-error-feedback.js';
import { useRegistrationPolicies } from '../../contexts/PublicPolicyContext.jsx';
import { customerRegistrationApi, normalizeRegistrationContact, normalizeSignUpPhone } from '../../services/customer-registration-api.js';
import { CONTACT_ALREADY_LINKED, REGISTRATION_FIELD_MESSAGES as FIELD_MESSAGES } from '../../constants/registration-messages.js';
import { validateStructuredName } from '../../utils/person-name.js';
import { parseBirthDateInput } from '../../utils/birth-date.js';
import { RegistrationStepper } from './registration/RegistrationStepper.jsx';
import { CustomerBasicInfoStep, GENDER_OPTIONS } from './registration/CustomerBasicInfoStep.jsx';
import { CustomerContactStep } from './registration/CustomerContactStep.jsx';
import { CustomerOtpStep } from './registration/CustomerOtpStep.jsx';
import './customer-registration.css';

const OTP_LIFETIME_SECONDS = 300;
const RESEND_SECONDS = 60;
const MSG12_FULL_NAME = FIELD_MESSAGES.MSG12;
const CONTROL_OR_NON_LETTER = /[\u0000-\u001f\u007f]|[^\p{L} ]/u;
const PHASES = ['basic', 'contact', 'otp'];
const STEP_LABELS = ['Thông tin cơ bản', 'Liên hệ', 'Xác thực'];
const GENDER_VALUES = GENDER_OPTIONS.map(([value]) => value);
const PHASE_FIRST_FIELD = { basic: 'familyAndMiddleName', contact: 'email', otp: 'code' };
const FIELD_PHASE = {
  familyAndMiddleName: 'basic', fullName: 'basic', givenName: 'basic', birthDate: 'basic', gender: 'basic',
  email: 'contact', phone: 'contact', code: 'otp', agreement: 'otp'
};
const FIELD_ORDER = Object.keys(FIELD_PHASE);
const PHASE_COPY = {
  basic: { title: 'Thông tin cơ bản', intro: 'Cho PawWorld biết bạn là ai. Bạn sẽ đăng nhập bằng mã OTP, không cần mật khẩu.' },
  contact: { title: 'Thông tin liên hệ', intro: 'Nhập cả email và số điện thoại, rồi chọn kênh nhận mã OTP.' },
};

const CONTACT_FIELDS = { EMAIL: 'email', PHONE: 'phone' };

function normalizeSignUpContact(channel, value) {
  return channel === 'PHONE' ? normalizeSignUpPhone(value) : normalizeRegistrationContact('EMAIL', value);
}

/** The server's field error codes (error.fieldErrors) as the text shown under each field. */
function serverFieldErrors(error) {
  const fieldErrors = error?.fieldErrors && typeof error.fieldErrors === 'object' ? error.fieldErrors : {};
  const next = {};
  for (const [field, code] of Object.entries(fieldErrors)) {
    if (Object.hasOwn(FIELD_PHASE, field) && Object.hasOwn(FIELD_MESSAGES, code)) next[field] = FIELD_MESSAGES[code];
  }
  return next;
}

function messageForError(error) {
  if (!error || typeof error.code !== 'string') return 'Không thể hoàn tất đăng ký. Vui lòng thử lại.';
  if (error.code === 'SMS_UNAVAILABLE') return 'SMS hiện không khả dụng. Bạn có thể đăng ký bằng email.';
  if (error.code === 'PROVIDER_UNAVAILABLE') return 'Không thể gửi mã xác thực lúc này. Vui lòng thử lại sau vài phút.';
  const otpMessage = otpFeedback(error);
  if (otpMessage) return otpMessage;
  if (error.code === 'OTP_RATE_LIMITED' || error.code === 'RATE_LIMITED') {
    const wait = Number.isSafeInteger(error.retryAfterSeconds) ? ` Thử lại sau ${error.retryAfterSeconds} giây.` : '';
    return `Bạn đã yêu cầu mã quá nhanh.${wait}`;
  }
  if (error.code === 'CONTACT_ALREADY_LINKED') return 'Email hoặc số điện thoại này đã được đăng ký. Vui lòng đăng nhập bằng OTP.';
  if (error.code === 'CONTACT_UNAVAILABLE') {
    return 'Thông tin liên hệ này không thể dùng để đăng ký. Hãy đăng nhập bằng OTP nếu bạn đã có tài khoản.';
  }
  if (error.code === 'POLICY_NOT_AVAILABLE') {
    return 'Chính sách đã thay đổi. Vui lòng tải lại trang, đọc và xác nhận lại điều khoản hiện hành.';
  }
  if (error.code === 'FORBIDDEN') return 'Yêu cầu này không được phép. Hãy tải lại trang và thử lại.';
  if (error.code === 'NETWORK_ERROR' || error.code === 'TIMEOUT') {
    return 'Không nhận được xác nhận từ máy chủ. Đừng gửi lại liên tục; hãy kiểm tra phiên hoặc bắt đầu lại bằng OTP.';
  }
  if (error.code === 'REGISTRATION_NOT_COMPLETED' || error.code === 'REGISTRATION_UNAVAILABLE') {
    return 'Luồng đăng ký chưa sẵn sàng. Chưa có tài khoản hoặc phiên đăng nhập nào được xác nhận.';
  }
  return apiErrorFeedback(error, 'Không thể hoàn tất đăng ký lúc này. Vui lòng thử lại sau.');
}

function errorNotice(error, title) {
  const forbidden = error?.code === 'FORBIDDEN';
  return { state: forbidden ? 'forbidden' : 'error', title: forbidden ? 'Không thể tiếp tục' : title, message: messageForError(error) };
}

export function CustomerRegistrationSuccess({ displayName, intent = 'CUSTOMER' }) {
  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function' && !window.navigator?.userAgent?.includes('jsdom')) {
      window.scrollTo(0, 0);
    }
  }, []);
  return <section className="customer-registration" aria-labelledby="registration-success-title">
    <div className="registration-card registration-card--success">
      <p className="registration-eyebrow">PawWorld · {intent === 'PET_SITTER' ? 'Ứng tuyển Pet Sitter' : 'Khách hàng'}</p>
      <h1 id="registration-success-title">Đăng ký thành công!</h1>
      <p className="registration-intro">Chào mừng {displayName} đến với Paw World Care! Tài khoản của bạn đã sẵn sàng.</p>
      <Link className="registration-submit" to="/">Vào trang khách hàng <span aria-hidden="true">→</span></Link>
    </div>
  </section>;
}

export function CustomerRegistrationPage({ api = customerRegistrationApi, intent = 'CUSTOMER', onVerified, onPhaseChange }) {
  const { refresh } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const policies = useRegistrationPolicies();
  const [basic, setBasic] = useState({ familyAndMiddleName: '', givenName: '', birthDate: '', gender: '' });
  const [contacts, setContacts] = useState({ email: '', phone: '' });
  const [channel, setChannel] = useState('EMAIL');
  const [code, setCode] = useState('');
  const [agreement, setAgreement] = useState(false);
  const [agreementKey, setAgreementKey] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [contactVisible, setContactVisible] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(null);
  const [completed, setCompleted] = useState(null);
  const [phase, setPhase] = useState('basic');
  const [focusRequest, setFocusRequest] = useState(0);
  const fieldRefs = useRef({});
  const pendingFocusRef = useRef(null);
  const refreshedAfterRegisterRef = useRef(false);

  useEffect(() => { onPhaseChange?.(phase); }, [phase, onPhaseChange]);

  useEffect(() => {
    if (!completed || refreshedAfterRegisterRef.current) return;
    if (location.state?.registeredDisplayName !== completed) return;
    refreshedAfterRegisterRef.current = true;
    refresh();
  }, [completed, location.state, refresh]);

  useEffect(() => { setAgreement(false); }, [policies.key]);

  useEffect(() => {
    if (!challenge) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [challenge]);

  // Focus runs after the target phase has rendered its fields.
  useEffect(() => {
    const name = pendingFocusRef.current;
    if (!focusRequest || !name) return;
    pendingFocusRef.current = null;
    fieldRefs.current[name]?.focus();
  }, [focusRequest]);

  const channelContact = channel === 'EMAIL' ? contacts.email : contacts.phone;
  const normalizedChannelContact = normalizeSignUpContact(channel, channelContact);
  const secondaryChannel = channel === 'EMAIL' ? 'PHONE' : 'EMAIL';
  const sameChallenge = Boolean(challenge) && challenge.channel === channel && challenge.contact === normalizedChannelContact;
  const secondsRemaining = sameChallenge ? Math.ceil((challenge.expiresAt - now) / 1000) : 0;
  const resendRemaining = sameChallenge ? Math.ceil((challenge.resendAt - now) / 1000) : 0;
  const canResend = !busy && (!sameChallenge || resendRemaining <= 0);
  const agreementValid = agreement && agreementKey === policies.key;
  const codeComplete = /^\d{6}$/.test(code);
  const currentIndex = PHASES.indexOf(phase);

  const fieldRef = name => element => { fieldRefs.current[name] = element; };

  function requestFocus(name) {
    pendingFocusRef.current = name;
    setFocusRequest(value => value + 1);
  }

  function goToPhase(next) {
    setPhase(next);
    setErrors({});
    setNotice(null);
    requestFocus(PHASE_FIRST_FIELD[next]);
  }

  function showErrors(nextErrors) {
    setErrors(nextErrors);
    setNotice(null);
    const field = FIELD_ORDER.find(name => nextErrors[name]);
    if (!field) return;
    setPhase(FIELD_PHASE[field]);
    requestFocus(field === 'fullName' ? 'familyAndMiddleName' : field);
  }

  function clearFieldError(name) {
    setNotice(null);
    setErrors(previous => {
      if (!previous[name] && !(previous.fullName && (name === 'familyAndMiddleName' || name === 'givenName'))) return previous;
      const next = { ...previous, [name]: undefined };
      if (name === 'familyAndMiddleName' || name === 'givenName') next.fullName = undefined;
      return next;
    });
  }

  function updateBasic(name, value) {
    setBasic(previous => ({ ...previous, [name]: value }));
    clearFieldError(name);
  }

  function updateContact(name, value) {
    setContacts(previous => ({ ...previous, [name]: value }));
    clearFieldError(name);
  }

  function validateBasic() {
    const nameResult = validateStructuredName(
      { familyAndMiddleName: basic.familyAndMiddleName, givenName: basic.givenName },
      { maxTotal: 50, lettersOnly: true }
    );
    const nextErrors = {};
    if (nameResult.errors.familyAndMiddleName) {
      nextErrors.familyAndMiddleName = nameResult.familyAndMiddleName ? MSG12_FULL_NAME : FIELD_MESSAGES.MSG01;
    }
    if (nameResult.errors.givenName) {
      if (!nameResult.givenName) {
        nextErrors.givenName = FIELD_MESSAGES.MSG01;
      } else if (CONTROL_OR_NON_LETTER.test(basic.givenName.normalize('NFC').replace(/[\s ]+/gu, ' ').trim())) {
        nextErrors.givenName = MSG12_FULL_NAME;
      } else {
        nextErrors.fullName = MSG12_FULL_NAME;
      }
    }
    const birth = parseBirthDateInput(basic.birthDate);
    if (birth.error) nextErrors.birthDate = birth.error;
    if (!basic.gender) nextErrors.gender = FIELD_MESSAGES.MSG01;
    else if (!GENDER_VALUES.includes(basic.gender)) nextErrors.gender = FIELD_MESSAGES.GENDER_INVALID;
    return { nextErrors, nameResult, birthDate: birth.value };
  }

  function validateContacts() {
    const email = normalizeSignUpContact('EMAIL', contacts.email);
    const phone = normalizeSignUpContact('PHONE', contacts.phone);
    const nextErrors = {};
    if (!contacts.email.trim()) nextErrors.email = FIELD_MESSAGES.MSG01;
    else if (!email) nextErrors.email = FIELD_MESSAGES.MSG02;
    if (!contacts.phone.trim()) nextErrors.phone = FIELD_MESSAGES.MSG01;
    else if (!phone) nextErrors.phone = FIELD_MESSAGES.MSG03;
    return { nextErrors, email, phone };
  }

  function continueFromBasic(event) {
    event.preventDefault();
    const { nextErrors } = validateBasic();
    if (Object.keys(nextErrors).length) { showErrors(nextErrors); return; }
    goToPhase('contact');
  }

  async function requestOtp() {
    if (busy || !policies.current().ready || !normalizedChannelContact) return;
    if (sameChallenge && resendRemaining > 0) return;
    const field = channel === 'EMAIL' ? 'email' : 'phone';
    setBusy(true);
    setNotice(null);
    try {
      // The other contact is checked too (format and MSG05) before any code is sent.
      const secondaryContact = normalizeSignUpContact(secondaryChannel, secondaryChannel === 'EMAIL' ? contacts.email : contacts.phone);
      const result = await api.requestOtp({
        channel, contact: normalizedChannelContact,
        ...(secondaryContact ? { secondaryContact: { channel: secondaryChannel, contact: secondaryContact } } : {})
      });
      const startedAt = Date.now();
      setChallenge({
        challengeId: result.challengeId,
        channel,
        contact: normalizedChannelContact,
        maskedContact: result.maskedContact,
        expiresAt: startedAt + Math.min(result.expiresInSeconds || OTP_LIFETIME_SECONDS, OTP_LIFETIME_SECONDS) * 1000,
        resendAt: startedAt + Math.max(result.resendAfterSeconds || RESEND_SECONDS, RESEND_SECONDS) * 1000,
      });
      setNow(startedAt);
      setContactVisible(false);
      setCode('');
      setErrors({});
      setPhase('otp');
      requestFocus('code');
      setNotice({ state: 'pending', title: 'Đang chờ xác nhận gửi mã',
        message: 'Yêu cầu đã được tiếp nhận. Trạng thái gửi email/tin nhắn chưa được xác nhận; mã có hiệu lực 5 phút nếu nhà cung cấp tiếp nhận.' });
    } catch (error) {
      const fieldErrors = serverFieldErrors(error);
      if (error?.code === 'CONTACT_ALREADY_LINKED' || error?.code === 'CONTACT_UNAVAILABLE') {
        showErrors(Object.keys(fieldErrors).length ? fieldErrors : { [field]: CONTACT_ALREADY_LINKED });
      } else if (Object.keys(fieldErrors).length) {
        showErrors(fieldErrors);
      } else {
        setNotice(errorNotice(error, 'Chưa gửi được mã'));
      }
    } finally {
      setBusy(false);
    }
  }

  function continueFromContact(event) {
    event.preventDefault();
    if (busy) return;
    const basicCheck = validateBasic();
    const contactCheck = validateContacts();
    const nextErrors = { ...basicCheck.nextErrors, ...contactCheck.nextErrors };
    if (Object.keys(nextErrors).length) { showErrors(nextErrors); return; }
    if (sameChallenge && secondsRemaining > 0) { goToPhase('otp'); return; }
    if (!policies.current().ready) {
      setNotice({ state: 'error', title: 'Chính sách chưa sẵn sàng',
        message: 'Cần Điều khoản và Chính sách quyền riêng tư được phê duyệt, có hiệu lực trước khi gửi mã đăng ký.' });
      return;
    }
    requestOtp();
  }

  async function submitRegistration(event) {
    event.preventDefault();
    if (busy) return;
    const currentPolicies = policies.current();
    if (!currentPolicies.ready) {
      setNotice({ state: 'error', title: 'Chính sách chưa sẵn sàng',
        message: 'Đăng ký sẽ mở khi Điều khoản dịch vụ và Chính sách quyền riêng tư có hiệu lực.' });
      return;
    }
    const basicCheck = validateBasic();
    const contactCheck = validateContacts();
    const nextErrors = { ...basicCheck.nextErrors, ...contactCheck.nextErrors };
    if (!sameChallenge) nextErrors.challenge = 'Hãy yêu cầu mã OTP trước khi đăng ký.';
    if (!code) nextErrors.code = FIELD_MESSAGES.MSG01;
    else if (!/^\d{6}$/.test(code)) nextErrors.code = FIELD_MESSAGES.OTP_FORMAT;
    if (!agreement || agreementKey !== currentPolicies.key) nextErrors.agreement = FIELD_MESSAGES.MSG01;
    if (Object.keys(nextErrors).length) { showErrors(nextErrors); return; }
    if (secondsRemaining <= 0) {
      setNotice({ state: 'error', title: 'Mã OTP đã hết hạn', message: 'Gửi mã mới để tiếp tục xác minh.' });
      return;
    }
    const { nameResult } = basicCheck;
    const registrationProfile = {
      birthDate: basicCheck.birthDate,
      gender: basic.gender,
      secondaryContact: {
        channel: secondaryChannel,
        contact: secondaryChannel === 'EMAIL' ? contactCheck.email : contactCheck.phone,
      },
    };
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.verifyAndRegister({
        challengeId: challenge.challengeId,
        channel,
        contact: normalizedChannelContact,
        code,
        familyAndMiddleName: nameResult.familyAndMiddleName,
        givenName: nameResult.givenName,
        displayName: nameResult.fullName,
        policyVersions: currentPolicies.versions,
        ...registrationProfile,
      });
      const registeredName = result.user?.displayName || nameResult.fullName;
      refreshedAfterRegisterRef.current = false;
      setCompleted(registeredName);
      setPhase('success');
      setChallenge(null);
      setCode('');
      setErrors({});
      navigate(location.pathname + location.search, {
        replace: true,
        state: { ...(location.state && typeof location.state === 'object' ? location.state : {}), registeredDisplayName: registeredName },
      });
      onVerified?.({
        familyAndMiddleName: nameResult.familyAndMiddleName,
        givenName: nameResult.givenName,
        displayName: nameResult.fullName,
        contact: normalizedChannelContact,
        registrationProfile,
        user: result.user
      });
    } catch (error) {
      // Field errors go under their field, on the step that owns it.
      const fieldErrors = serverFieldErrors(error);
      if (Object.keys(fieldErrors).length) {
        showErrors(fieldErrors);
      } else {
        setNotice(errorNotice(error, 'Chưa hoàn tất đăng ký'));
      }
    } finally {
      setBusy(false);
    }
  }

  if (completed) {
    return <CustomerRegistrationSuccess displayName={completed} intent={intent} />;
  }

  const contactNoun = channel === 'EMAIL' ? 'email' : 'số điện thoại';
  const copy = phase === 'otp'
    ? { title: 'Xác thực OTP', intro: `Nhập mã vừa gửi tới ${contactNoun} của bạn và xác nhận chính sách để hoàn tất.` }
    : PHASE_COPY[phase];
  const submitHandler = phase === 'basic' ? continueFromBasic : phase === 'contact' ? continueFromContact : submitRegistration;
  const canComplete = codeComplete && agreementValid && policies.ready;
  const completeHint = !codeComplete && !agreementValid
    ? 'Nhập đủ 6 chữ số mã OTP và đánh dấu đồng ý chính sách để hoàn tất.'
    : !codeComplete ? 'Nhập đủ 6 chữ số mã OTP để hoàn tất.'
      : !agreementValid ? 'Đánh dấu đồng ý chính sách để hoàn tất.'
        : !policies.ready ? 'Đang chờ tải chính sách áp dụng.' : '';
  const submitLabel = busy
    ? (phase === 'contact' ? 'Đang gửi mã…' : 'Đang xử lý…')
    : phase === 'basic' ? 'Tiếp tục'
      : phase === 'contact' ? (sameChallenge && secondsRemaining > 0 ? 'Tiếp tục' : 'Gửi mã OTP')
        : 'Hoàn tất đăng ký';

  return <section className="customer-registration" aria-labelledby="registration-title">
    <div className="registration-card">
      <span className="registration-tape registration-tape--top" aria-hidden="true" />
      <span className="registration-tape registration-tape--bottom" aria-hidden="true" />
      <RegistrationStepper steps={STEP_LABELS} current={currentIndex} label="Các bước đăng ký" disabled={busy}
        canSelect={index => index < currentIndex || (index === 2 && sameChallenge)}
        onSelect={index => goToPhase(PHASES[index])} />
      <header className="registration-header">
        <p className="registration-eyebrow">PawWorld · {intent === 'PET_SITTER' ? 'Ứng tuyển Pet Sitter' : 'Khách hàng'}</p>
        <h2 id="registration-title">{copy.title}</h2>
        <p className="registration-intro">{copy.intro}</p>
      </header>

      <form className="registration-form" noValidate onSubmit={submitHandler}>
        {phase === 'basic' && <CustomerBasicInfoStep values={basic} errors={errors} busy={busy} fieldRef={fieldRef} onChange={updateBasic} />}
        {phase === 'contact' && <CustomerContactStep values={contacts} channel={channel} errors={errors} busy={busy}
          policies={policies} fieldRef={fieldRef} onChange={updateContact}
          onChannelChange={value => { setChannel(value); setNotice(null); }} />}
        {phase === 'otp' && <CustomerOtpStep channel={channel} contact={normalizedChannelContact ?? channelContact}
          maskedContact={challenge?.maskedContact} contactVisible={contactVisible} onToggleContact={() => setContactVisible(value => !value)}
          code={code} onCodeChange={value => { setCode(value); clearFieldError('code'); }}
          secondsRemaining={secondsRemaining} resendRemaining={resendRemaining} hasChallenge={sameChallenge}
          canResend={canResend} onResend={requestOtp}
          agreement={agreement} onAgreementChange={checked => { setAgreement(checked); setAgreementKey(policies.current().key); clearFieldError('agreement'); }}
          policies={policies} errors={errors} busy={busy} fieldRef={fieldRef} />}

        {notice && <div className={`registration-notice registration-notice--${notice.state}`}
          role={notice.state === 'error' || notice.state === 'forbidden' ? 'alert' : 'status'}>
          <strong>{notice.title}</strong><span>{notice.message}</span>
        </div>}

        <div className={`registration-actions${phase === 'basic' ? ' registration-actions--single' : ''}`}>
          {phase === 'contact' && <button className="registration-back" type="button" disabled={busy} onClick={() => goToPhase('basic')}>
            <span aria-hidden="true">←</span> Quay lại
          </button>}
          {phase === 'otp' && <button className="registration-back" type="button" disabled={busy} onClick={() => goToPhase('contact')}>
            Đổi thông tin liên hệ
          </button>}
          <button className="registration-submit" type="submit" aria-busy={busy}
            disabled={busy || (phase === 'contact' && !policies.ready && !(sameChallenge && secondsRemaining > 0))
              || (phase === 'otp' && !canComplete)}
            aria-describedby={phase === 'otp' && completeHint ? 'registration-complete-hint' : undefined}>
            {submitLabel} <span aria-hidden="true">→</span>
          </button>
        </div>
        {phase === 'otp' && completeHint && <p id="registration-complete-hint" className="registration-hint registration-actions-hint">{completeHint}</p>}
      </form>

      <footer className="registration-footer">
        <p>Đã có tài khoản PawWorld? <Link to="/sign-in">Đăng nhập bằng mã OTP</Link></p>
      </footer>
    </div>
  </section>;
}
