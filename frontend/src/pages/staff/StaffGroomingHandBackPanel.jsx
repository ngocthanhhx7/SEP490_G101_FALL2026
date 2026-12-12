import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { GROOMING_PET_STATUS_LABELS, MSG01, MSG32, msg139, msg209, MSG140, MSG161, msg161, msg175 } from '../../constants/grooming-messages.js';
import { formatStaffVnd, formatVietnamShortDateTime, formatVietnamTime } from '../../utils/grooming-staff-format.js';
import { PaymentReceiptModal } from '../../components/common/PaymentReceiptModal.jsx';

function parseVndDigits(raw) {
  const cleaned = String(raw ?? '').replace(/[^\d]/g, '');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isSafeInteger(num) ? num : 0;
}

function secondsLeft(expiresAt, now) {
  return Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

function formatCountdown(seconds) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map(part => String(part).padStart(2, '0'))
    .join(':');
}

function GroomingVietQrBox({
  intent, expectedBillAmountVnd, expectedTipVnd, paymentDisabled,
  onRetry, onSwitchCash, onRefresh, onCancel, now, busy, cancelling, isDebtPayment = false
}) {
  const [qrImage, setQrImage] = useState(null);
  const expiry = intent?.expiresAt ? Date.parse(intent.expiresAt) : NaN;
  const remaining = Number.isFinite(expiry) ? secondsLeft(expiry, now) : null;
  const expired = remaining === 0;
  const intentTipVnd = intent?.tipVnd ?? 0;
  const expectedTotalVnd = expectedBillAmountVnd + expectedTipVnd;
  const isStale = intent?.state === 'PENDING' && (
    intent.billAmountVnd !== expectedBillAmountVnd
    || intentTipVnd !== expectedTipVnd
  );
  const safeUrl = /^https:\/\/pay\.payos\.vn\/web\//u.test(intent?.checkoutUrl ?? '')
    ? intent.checkoutUrl
    : null;

  useEffect(() => {
    if (!intent?.qrCode || intent.linkState === 'CREATING' || expired || isStale || intent?.state !== 'PENDING') return undefined;
    let active = true;
    QRCode.toDataURL(intent.qrCode, { errorCorrectionLevel: 'M', width: 240, margin: 3 })
      .then(src => { if (active) setQrImage({ code: intent.qrCode, src }); })
      .catch(() => { if (active) setQrImage(null); });
    return () => { active = false; };
  }, [intent?.qrCode, intent?.linkState, expired, isStale, intent?.state]);

  if (!intent || intent.state === 'CANCELLED') return null;

  if (intent.state === 'FAILED') {
    return <div className="staff-grooming__vietqr-error" role="alert">
      <p>{MSG32}</p>
      <div className="staff-grooming__inline-actions">
        <button type="button" className="staff-grooming__primary-btn" disabled={busy || paymentDisabled} onClick={onRetry}>
          Thử tạo lại mã VietQR
        </button>
        <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={onSwitchCash}>
          Đổi sang tiền mặt
        </button>
      </div>
    </div>;
  }

  if (intent.state === 'PAID') {
    const amountText = formatStaffVnd(intent.amountVnd);
    return <p className="staff-grooming__pill staff-grooming__pill--ok">
      {isDebtPayment ? msg209(amountText) : msg139(amountText)}
    </p>;
  }

  const cancelButton = intent.state === 'PENDING' && <button
    type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={onCancel}>
    {cancelling ? 'Đang huỷ mã VietQR…' : 'Huỷ mã VietQR'}
  </button>;

  if (intent.state === 'PENDING' && intent.linkState === 'CREATING') {
    return <div className="staff-grooming__vietqr-box" aria-label="Đang tạo mã VietQR">
      <p role="status">Đang tạo mã…</p>
      <div className="staff-grooming__inline-actions">
        <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={onRefresh}>
          Kiểm tra thanh toán
        </button>
        {cancelButton}
      </div>
    </div>;
  }

  if (isStale) {
    return <div className="staff-grooming__vietqr-box" aria-label="Cần tạo lại mã VietQR">
      <p className="staff-grooming__unpaid-warning" role="status">
        Số tiền hoặc tiền tip đã thay đổi so với mã VietQR trước đó ({formatStaffVnd(intent.amountVnd)}).
        Không dùng mã cũ — bấm tạo lại mã mới cho số tiền{' '}
        <strong>
          {formatStaffVnd(expectedTotalVnd)}
          {expectedTipVnd > 0 ? ` (gồm tip ${formatStaffVnd(expectedTipVnd)})` : ''}
        </strong>.
      </p>
      <div className="staff-grooming__inline-actions">
        <button type="button" className="staff-grooming__primary-btn" disabled={busy || paymentDisabled} onClick={onRetry}>
          Tạo lại mã mới ({formatStaffVnd(expectedTotalVnd)})
        </button>
        <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={onSwitchCash}>
          Đổi sang tiền mặt
        </button>
        {cancelButton}
      </div>
    </div>;
  }

  return <div className="staff-grooming__vietqr-box" aria-label="Mã VietQR thanh toán">
    <div className="staff-grooming__vietqr-head">
      <strong>
        Số tiền thanh toán: {formatStaffVnd(intent.amountVnd)}
        {intentTipVnd > 0 ? ` (gồm tip ${formatStaffVnd(intentTipVnd)})` : ''}
      </strong>
      {remaining !== null && !expired && (
        <span className="staff-grooming-resolution__meta">Hết hạn sau {formatCountdown(remaining)}</span>
      )}
    </div>
    {expired
      ? <p className="staff-grooming-resolution__hint">Mã VietQR đã hết hạn. Bấm kiểm tra hoặc tạo lại mã mới.</p>
      : qrImage?.code === intent.qrCode && (
        <img className="staff-grooming__vietqr-img" src={qrImage.src} alt="Mã VietQR thanh toán spa" />
      )}
    {safeUrl && !expired && (
      <a className="staff-grooming__vietqr-link" href={safeUrl} target="_blank" rel="noopener noreferrer">
        Mở trang thanh toán VietQR
      </a>
    )}
    <div className="staff-grooming__inline-actions">
      <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={onRefresh}>
        Kiểm tra thanh toán
      </button>
      <button type="button" className="staff-grooming__secondary-btn" disabled={busy || paymentDisabled} onClick={onRetry}>
        Tạo lại mã mới
      </button>
      <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={onSwitchCash}>
        Đổi sang tiền mặt
      </button>
      {cancelButton}
    </div>
  </div>;
}

export function StaffGroomingHandBackPanel({
  record, api, busy: parentBusy, paymentCancelled = false, onClearCancel, onUpdated, onError
}) {
  const [summary, setSummary] = useState(null);
  const [loadState, setLoadState] = useState('loading');
  const [localBusy, setLocalBusy] = useState(false);
  const [method, setMethod] = useState(() => (paymentCancelled ? 'VIETQR' : 'CASH'));
  const [cancelDismissed, setCancelDismissed] = useState(false);
  const [billAmountText, setBillAmountText] = useState('');
  const [cashGivenText, setCashGivenText] = useState('');
  const [tipText, setTipText] = useState('');
  const [vietQrError, setVietQrError] = useState('');
  const [unpaidOpen, setUnpaidOpen] = useState(false);
  const [unpaidReason, setUnpaidReason] = useState('');
  const [unpaidReasonError, setUnpaidReasonError] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [handBackError, setHandBackError] = useState('');
  const [vietQrPaidNotice, setVietQrPaidNotice] = useState('');
  const [singlePetUnticked, setSinglePetUnticked] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [cancellingQr, setCancellingQr] = useState(false);
  const qrAttemptRef = useRef(0);
  const paymentInFlightRef = useRef(false);
  const closeInFlightRef = useRef(false);
  const summaryInFlightRef = useRef(false);
  const summarySeqRef = useRef(0);
  const pendingIntentRef = useRef(null);
  const notifiedPaidIntentRef = useRef(null);
  const onUpdatedRef = useRef(onUpdated);
  onUpdatedRef.current = onUpdated;
  const methodTouchedRef = useRef(false);

  const busy = parentBusy || localBusy;
  const activePaymentCancelled = Boolean(paymentCancelled && !cancelDismissed);

  const refreshSummary = useCallback(async ({ preserveInputs = false } = {}) => {
    if (!record?.id || typeof api?.handBackSummary !== 'function') return null;
    const seq = summarySeqRef.current + 1;
    summarySeqRef.current = seq;
    summaryInFlightRef.current = true;
    try {
      const data = await api.handBackSummary(record.id);
      if (seq !== summarySeqRef.current) return null;
      setSummary(data);
      setNow(Date.now());
      setLoadState('success');
      if (data?.activeVietQr?.state === 'PENDING') {
        const key = data.activeVietQr.intentId ?? data.activeVietQr.orderCode ?? 'pending';
        pendingIntentRef.current = {
          key,
          isDebt: data.status === 'NOT_PAID' || Boolean(data.handedBackAt)
        };
      } else if (data?.activeVietQr?.state === 'PAID') {
        const paidKey = data.activeVietQr.intentId ?? data.activeVietQr.orderCode ?? `paid:${data.activeVietQr.amountVnd}`;
        if (pendingIntentRef.current && notifiedPaidIntentRef.current !== paidKey) {
          const wasDebt = pendingIntentRef.current.isDebt || data.status === 'NOT_PAID' || Boolean(data.handedBackAt);
          notifiedPaidIntentRef.current = paidKey;
          pendingIntentRef.current = null;
          const amountText = formatStaffVnd(data.activeVietQr.amountVnd);
          const notice = wasDebt ? msg209(amountText) : msg139(amountText);
          setVietQrPaidNotice(notice);
          onUpdatedRef.current?.(notice);
        }
      } else {
        pendingIntentRef.current = null;
      }
      if (!methodTouchedRef.current && (data?.canTakePayment || data?.canTakeTipOnly) && data?.activeVietQr?.state === 'FAILED') {
        setMethod('VIETQR');
      }
      const pendingQr = data?.activeVietQr?.state === 'PENDING' ? data.activeVietQr : null;
      if (!preserveInputs) {
        if (pendingQr) {
          setBillAmountText(String(pendingQr.billAmountVnd ?? data?.payable?.remainingDueVnd ?? 0));
          setTipText(pendingQr.tipVnd > 0 ? String(pendingQr.tipVnd) : '');
        } else {
          if (data?.payable?.remainingDueVnd !== undefined) {
            setBillAmountText(String(data.payable.remainingDueVnd));
          }
        }
      } else if (data?.activeVietQr?.state === 'PAID') {
        if (data?.payable?.remainingDueVnd !== undefined) {
          setBillAmountText(String(data.payable.remainingDueVnd));
        }
        setTipText('');
      }
      return data;
    } catch {
      if (seq === summarySeqRef.current) setLoadState('error');
      return null;
    } finally {
      if (seq === summarySeqRef.current) summaryInFlightRef.current = false;
    }
  }, [api, record?.id]);

  const activeIntent = summary?.activeVietQr;
  const intentExpiry = activeIntent?.expiresAt ? Date.parse(activeIntent.expiresAt) : NaN;
  const locallyExpired = Number.isFinite(intentExpiry) && intentExpiry <= now;
  const serverPendingVietQr = Boolean(summary?.hasPendingVietQr);
  const pendingVietQr = Boolean(serverPendingVietQr && !locallyExpired);
  const activeIntentKey = activeIntent?.intentId ?? activeIntent?.orderCode ?? activeIntent?.expiresAt;
  const isPendingIntent = serverPendingVietQr && activeIntent?.state === 'PENDING';

  useEffect(() => {
    if (activeIntent?.state !== 'PENDING' || !Number.isFinite(intentExpiry) || locallyExpired) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeIntent?.state, intentExpiry, locallyExpired]);

  useEffect(() => {
    if (!isPendingIntent) return undefined;
    let stopped = false;
    let timer;

    if (locallyExpired) {
      let retries = 0;
      async function checkExpiry() {
        const data = await refreshSummary({ preserveInputs: true });
        if (stopped) return;
        if (data?.hasPendingVietQr && retries < 3) {
          retries += 1;
          timer = window.setTimeout(checkExpiry, 3000);
        }
      }
      checkExpiry();
      return () => { stopped = true; window.clearTimeout(timer); };
    }

    const pollIfVisible = () => {
      if (stopped || document.visibilityState === 'hidden' || summaryInFlightRef.current) return;
      refreshSummary({ preserveInputs: true });
    };

    timer = window.setInterval(pollIfVisible, 5000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') pollIfVisible();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeIntentKey, isPendingIntent, intentExpiry, locallyExpired, refreshSummary]);

  useEffect(() => {
    methodTouchedRef.current = false;
    pendingIntentRef.current = null;
    notifiedPaidIntentRef.current = null;
    setMethod('CASH');
    setCancelDismissed(false);
    setCashGivenText('');
    setTipText('');
    setVietQrPaidNotice('');
    setSinglePetUnticked(false);
    setHandBackError('');
  }, [record?.id]);

  useEffect(() => {
    if (activePaymentCancelled && !methodTouchedRef.current) {
      setMethod('VIETQR');
    }
  }, [activePaymentCancelled]);

  useEffect(() => {
    setLoadState('loading');
    setVietQrError('');
    setPaymentError('');
    setVietQrPaidNotice('');
    setUnpaidOpen(false);
    setUnpaidReason('');
    setUnpaidReasonError('');
    refreshSummary();
  }, [refreshSummary, record?.version]);

  if (loadState === 'loading' && !summary) {
    return <section className="staff-grooming__handback" aria-label="Trả thú và thu tiền">
      <p className="staff-grooming-resolution__hint">Đang tải bảng tính trả thú và thu tiền…</p>
    </section>;
  }

  if (loadState === 'error' && !summary) {
    return <section className="staff-grooming__handback" aria-label="Trả thú và thu tiền">
      <p role="alert">Không tải được thông tin trả thú và thu tiền.</p>
      <button type="button" className="staff-grooming__secondary-btn" onClick={() => refreshSummary()}>Thử lại</button>
    </section>;
  }

  if (!summary) return null;

  const payable = summary.payable;
  const isUnpaidDebtView = summary.status === 'NOT_PAID'
    || (Boolean(summary.handedBackAt) && payable.remainingDueVnd > 0);
  const isDebtPayment = isUnpaidDebtView || Boolean(summary.handedBackAt);
  const isClosedPaid = summary.status === 'HANDED_BACK_PAID' && payable.remainingDueVnd === 0;
  const isClosedZero = summary.status === 'CLOSED_NO_CHARGE';
  const isSinglePetAppointment = (summary.pets?.length ?? 0) === 1;
  const singlePet = isSinglePetAppointment ? summary.pets[0] : null;
  const singlePetPreticked = Boolean(singlePet && !singlePet.handedBack && !singlePetUnticked);
  const effectiveAllPetsHandedBack = Boolean(summary.allPetsHandedBack || singlePetPreticked);
  const effectiveCanCompleteHandBack = Boolean(
    summary.canCompleteHandBack
    || (singlePetPreticked && summary.status === 'CHECKED_IN' && summary.allPetsFinished && payable.remainingDueVnd === 0)
  );
  const billAmountVnd = summary.canTakeTipOnly ? 0 : parseVndDigits(billAmountText);
  const canTakeTip = summary.status !== 'HANDED_BACK_PAID' && payable.readyPetCount > 0;
  const tipVnd = canTakeTip ? parseVndDigits(tipText) : 0;
  const totalCollectWithTipVnd = billAmountVnd + tipVnd;
  const validPayment = summary.canTakeTipOnly
    ? tipVnd > 0
    : Number.isSafeInteger(billAmountVnd) && billAmountVnd > 0 && billAmountVnd <= payable.remainingDueVnd;
  const paymentValidationReason = summary.canTakeTipOnly || validPayment
    ? ''
    : billAmountVnd > payable.remainingDueVnd
      ? `Không vượt quá ${formatStaffVnd(payable.remainingDueVnd)}`
      : 'Lịch còn nợ — số tiền thu cho lịch phải lớn hơn 0 (tip đi kèm lần thu này)';
  const paymentDescriptionId = summary.canTakeTipOnly
    ? `grooming-tip-only-hint:${record.id}`
    : !validPayment ? `grooming-payment-validation:${record.id}` : undefined;
  const cashGivenVnd = parseVndDigits(cashGivenText);
  const changeVnd = cashGivenVnd >= totalCollectWithTipVnd ? cashGivenVnd - totalCollectWithTipVnd : null;

  async function handleTogglePetHandedBack(pet) {
    if (busy) return;
    if (isSinglePetAppointment && !pet.handedBack) {
      setHandBackError('');
      setSinglePetUnticked(prev => !prev);
      return;
    }
    if (typeof api?.markPetHandedBack !== 'function') return;
    setLocalBusy(true);
    setPaymentError('');
    setHandBackError('');
    try {
      const nextChecked = !pet.handedBack;
      await api.markPetHandedBack(record.id, pet.id, {
        handedBack: nextChecked,
        expectedVersion: summary.version
      });
      if (isSinglePetAppointment && !nextChecked) setSinglePetUnticked(true);
      await refreshSummary();
      onUpdated?.('');
    } catch (failure) {
      const message = failure?.message || 'Không cập nhật được trạng thái trả thú.';
      setHandBackError(message);
      onError?.(message);
    } finally {
      setLocalBusy(false);
    }
  }

  async function handleCashSubmit(event) {
    event.preventDefault();
    if (busy || paymentInFlightRef.current) return;
    setPaymentError('');
    if (!validPayment) {
      setPaymentError('Số tiền thu phải lớn hơn 0 và không vượt quá số còn phải thu.');
      return;
    }
    if (!cashGivenText.trim()) {
      setPaymentError(MSG01);
      return;
    }
    if (cashGivenVnd < totalCollectWithTipVnd) {
      setPaymentError('Số tiền khách đưa nhỏ hơn tổng số tiền cần thu.');
      return;
    }
    paymentInFlightRef.current = true;
    setLocalBusy(true);
    try {
      const result = await api.recordCashPayment(record.id, {
        expectedVersion: summary.version,
        amountVnd: billAmountVnd,
        cashGivenVnd,
        tipVnd
      });
      setCashGivenText('');
      setTipText('');
      await refreshSummary();
      const amountText = formatStaffVnd(result.amountVnd + result.tipVnd);
      const recordedMessage = result.messageCode === 'MSG209' ? msg209(amountText) : msg139(amountText);
      const changeNote = result.changeVnd > 0 ? ` Tiền thối lại: ${formatStaffVnd(result.changeVnd)}.` : '';
      onUpdated?.(`${recordedMessage}${changeNote}`);
    } catch (failure) {
      setPaymentError(failure?.message || 'Không ghi nhận được thanh toán tiền mặt.');
    } finally {
      paymentInFlightRef.current = false;
      setLocalBusy(false);
    }
  }

  async function handleCreateVietQr() {
    if (busy || paymentInFlightRef.current) return;
    setVietQrError('');
    setPaymentError('');
    setVietQrPaidNotice('');
    if (activePaymentCancelled) {
      setCancelDismissed(true);
      onClearCancel?.();
    }
    if (!validPayment) {
      setPaymentError('Số tiền thu phải lớn hơn 0 và không vượt quá số còn phải thu.');
      return;
    }
    paymentInFlightRef.current = true;
    setLocalBusy(true);
    qrAttemptRef.current += 1;
    const key = `grooming-qr:${record.id}:${summary.version}:${qrAttemptRef.current}:${Date.now()}`;
    try {
      await api.createVietQrPayment(record.id, {
        expectedVersion: summary.version,
        amountVnd: billAmountVnd,
        tipVnd
      }, key);
      await refreshSummary();
    } catch (failure) {
      setVietQrError(failure?.status === 409 && failure.message ? failure.message : MSG32);
      await refreshSummary({ preserveInputs: true });
    } finally {
      paymentInFlightRef.current = false;
      setLocalBusy(false);
    }
  }

  async function handleCancelVietQr() {
    if (busy || paymentInFlightRef.current) return;
    paymentInFlightRef.current = true;
    setLocalBusy(true);
    setCancellingQr(true);
    setPaymentError('');
    setVietQrError('');
    try {
      await api.cancelVietQrPayment(record.id, { expectedVersion: summary.version });
      await refreshSummary({ preserveInputs: true });
    } catch (failure) {
      setPaymentError(failure?.message || MSG32);
    } finally {
      paymentInFlightRef.current = false;
      setCancellingQr(false);
      setLocalBusy(false);
    }
  }

  async function commitPretickedSinglePet(initialVersion) {
    if (!singlePetPreticked || !singlePet) return { ok: true, version: initialVersion };
    if (typeof api?.markPetHandedBack !== 'function') {
      return { ok: false, version: initialVersion };
    }
    try {
      const marked = await api.markPetHandedBack(record.id, singlePet.id, {
        handedBack: true,
        expectedVersion: initialVersion
      });
      if (Number.isSafeInteger(marked?.version)) {
        return { ok: true, version: marked.version };
      }
      const refreshed = await refreshSummary({ preserveInputs: true });
      return {
        ok: true,
        version: Number.isSafeInteger(refreshed?.version) ? refreshed.version : initialVersion + 1
      };
    } catch (failure) {
      const message = failure?.message || 'Không cập nhật được trạng thái trả thú.';
      setHandBackError(message);
      onError?.(message);
      await refreshSummary({ preserveInputs: true });
      return { ok: false, version: initialVersion };
    }
  }

  async function handleCompleteHandBack() {
    if (busy || closeInFlightRef.current || pendingVietQr || !effectiveCanCompleteHandBack) return;
    closeInFlightRef.current = true;
    setLocalBusy(true);
    setPaymentError('');
    setHandBackError('');
    try {
      const marked = await commitPretickedSinglePet(summary.version);
      if (!marked.ok) return;
      await api.completeHandBack(record.id, { expectedVersion: marked.version });
      await refreshSummary();
      onUpdated?.(MSG140);
    } catch (failure) {
      const message = failure?.message || 'Không thể đóng lịch hẹn.';
      setHandBackError(message);
      onError?.(message);
    } finally {
      closeInFlightRef.current = false;
      setLocalBusy(false);
    }
  }

  async function handleConfirmUnpaid(event) {
    event.preventDefault();
    if (busy || closeInFlightRef.current || pendingVietQr || !effectiveAllPetsHandedBack) return;
    const trimmed = unpaidReason.trim();
    if (!trimmed) {
      setUnpaidReasonError(MSG01);
      return;
    }
    setUnpaidReasonError('');
    setHandBackError('');
    closeInFlightRef.current = true;
    setLocalBusy(true);
    try {
      const marked = await commitPretickedSinglePet(summary.version);
      if (!marked.ok) return;
      await api.handBackUnpaid(record.id, {
        reason: trimmed,
        expectedVersion: marked.version
      });
      setUnpaidOpen(false);
      setUnpaidReason('');
      await refreshSummary();
      onUpdated?.(`Đã trả thú và chuyển lịch sang Chưa trả. ${MSG161}`);
    } catch (failure) {
      const message = failure?.message || 'Không ghi nhận được trạng thái Chưa trả.';
      setHandBackError(message);
      onError?.(message);
    } finally {
      closeInFlightRef.current = false;
      setLocalBusy(false);
    }
  }

  async function handleMarkDelivered() {
    if (busy || !summary.canMarkDelivered) return;
    setLocalBusy(true);
    try {
      const result = await api.markDelivered(record.id, { expectedVersion: summary.version });
      await refreshSummary();
      onUpdated?.(msg175(result.petNames));
    } catch (failure) {
      onError?.(failure?.message || 'Không xác nhận được trạng thái đã trả tận nhà.');
    } finally {
      setLocalBusy(false);
    }
  }

  function switchToCash() {
    methodTouchedRef.current = true;
    setMethod('CASH');
    setVietQrError('');
    if (activePaymentCancelled) {
      setCancelDismissed(true);
      onClearCancel?.();
    }
  }

  const reconciliationNotices = Array.isArray(summary.reconciliationPayments) && summary.reconciliationPayments.length > 0
    ? summary.reconciliationPayments
    : (summary.refunds ?? []).filter(item => item.sourceType === 'PAYOS_LATE_PAYMENT');
  const showCancelledReturn = Boolean(activePaymentCancelled && summary.activeVietQr?.state !== 'FAILED');
  const activeVietQrError = vietQrError || (showCancelledReturn ? MSG32 : '');
  const showingPaidQrInBox = Boolean(
    (summary.canTakePayment || summary.canTakeTipOnly)
    && method === 'VIETQR'
    && !showCancelledReturn
    && summary.activeVietQr?.state === 'PAID'
  );

  return <section className="staff-grooming__handback" aria-label="Trả thú và thu tiền">
    <div className="staff-grooming__handback-head">
      <h3>{isUnpaidDebtView ? 'Thu tiền còn nợ' : 'Trả thú và thu tiền'}</h3>
      {summary.createdChannel === 'COUNTER' && (
        <span className="staff-grooming__pill staff-grooming__pill--ok">Đặt tại quầy (đã trả trước)</span>
      )}
    </div>

    {vietQrPaidNotice && !showingPaidQrInBox && (
      <p role="status" className="staff-grooming__pill staff-grooming__pill--ok">{vietQrPaidNotice}</p>
    )}

    {reconciliationNotices.length > 0 && <div className="staff-grooming__unpaid-warning" role="status">
      {reconciliationNotices.map((item, index) => (
        <p key={item.paymentId ?? item.id ?? index}>
          Có tiền VietQR về cho mã cũ: đã ghi hoàn <strong>{formatStaffVnd(item.amountVnd)}</strong>
          {item.providerTransactionReference ? ` (mã giao dịch ${item.providerTransactionReference})` : ''}.
        </p>
      ))}
    </div>}

    <div className="staff-grooming__bill-card">
      <h4>Bảng tính thanh toán</h4>
      <ul className="staff-grooming__bill-lines">
        {summary.pets.map(pet => {
          const isReady = pet.status === 'READY';
          return <li key={pet.id} className={!isReady ? 'staff-grooming__bill-line--excluded' : ''}>
            <div>
              <strong>{pet.name}</strong>
              {' · '}
              <span>{GROOMING_PET_STATUS_LABELS[pet.status] ?? pet.status}</span>
              {pet.services?.length > 0 && <small className="staff-grooming-resolution__meta"> — {pet.services.join(', ')}</small>}
              {isReady && pet.surchargeVnd > 0 && (
                <div className="staff-grooming-resolution__meta">
                  Phụ phí ({pet.surchargeLabel || 'theo bảng giá'}): +{formatStaffVnd(pet.surchargeVnd)}
                  {pet.surchargeReason ? ` — ${pet.surchargeReason}` : ''}
                </div>
              )}
              {!isReady && <div className="staff-grooming-resolution__meta">Không tính tiền cho bé này</div>}
            </div>
            <strong>{isReady ? formatStaffVnd(pet.finalPriceVnd + pet.surchargeVnd) : '0 đ'}</strong>
          </li>;
        })}
      </ul>

      <dl className="staff-grooming__bill-totals">
        <div>
          <dt>Tổng dịch vụ bé sẵn sàng</dt>
          <dd>{formatStaffVnd(payable.serviceSubtotalVnd)}</dd>
        </div>
        {payable.surchargeVnd > 0 && <div>
          <dt>Phụ phí đã đồng ý</dt>
          <dd>+{formatStaffVnd(payable.surchargeVnd)}</dd>
        </div>}
        {payable.tierDiscountVnd > 0 && <div>
          <dt>Ưu đãi hạng thành viên</dt>
          <dd>-{formatStaffVnd(payable.tierDiscountVnd)}</dd>
        </div>}
        {payable.pickupFeeVnd > 0 && <div>
          <dt>Phí đón tận nhà</dt>
          <dd>+{formatStaffVnd(payable.pickupFeeVnd)}</dd>
        </div>}
        {payable.prepaidAppliedVnd > 0 && <div>
          <dt>Đã trả trước tại quầy</dt>
          <dd>-{formatStaffVnd(payable.prepaidAppliedVnd)}</dd>
        </div>}
        {payable.paidVnd > 0 && <div>
          <dt>Đã thu tại cửa hàng</dt>
          <dd>-{formatStaffVnd(payable.paidVnd)}</dd>
        </div>}
        <div className="staff-grooming__bill-due">
          <dt>Còn phải thu</dt>
          <dd>{formatStaffVnd(payable.remainingDueVnd)}</dd>
        </div>
      </dl>

      {payable.readyPetCount === 0 && (
        <p className="staff-grooming-resolution__hint">
          Không có bé nào ở trạng thái Sẵn sàng. Lịch hẹn này không thu thêm tiền.
        </p>
      )}
    </div>

    {(summary.canTakePayment || summary.canTakeTipOnly) && <div className="staff-grooming__pay-card">
      <h4>Thu tiền</h4>
      <div className="staff-grooming__method-tabs" role="tablist" aria-label="Phương thức thanh toán">
        <button
          type="button"
          role="tab"
          aria-selected={method === 'CASH'}
          className={`staff-grooming__method-tab ${method === 'CASH' ? 'staff-grooming__method-tab--active' : ''}`}
          disabled={busy}
          onClick={switchToCash}>
          Tiền mặt
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={method === 'VIETQR'}
          className={`staff-grooming__method-tab ${method === 'VIETQR' ? 'staff-grooming__method-tab--active' : ''}`}
          disabled={busy}
          onClick={() => { methodTouchedRef.current = true; setMethod('VIETQR'); setPaymentError(''); }}>
          VietQR
        </button>
      </div>

      <div className="staff-grooming__pay-fields">
        <label>
          Số tiền thu cho lịch (đ)
          <input
            type="text"
            inputMode="numeric"
            aria-describedby={paymentDescriptionId}
            readOnly={Boolean(summary.canTakeTipOnly)}
            value={summary.canTakeTipOnly ? 0 : billAmountText}
            disabled={busy}
            onChange={event => setBillAmountText(event.target.value)}
          />
        </label>

        {canTakeTip && <label>
          Tip (không bắt buộc, không tính vào nợ)
          <input
            type="text"
            inputMode="numeric"
            aria-describedby={paymentDescriptionId}
            placeholder="0"
            value={tipText}
            disabled={busy}
            onChange={event => setTipText(event.target.value)}
          />
        </label>}
      </div>

      {summary.canTakeTipOnly && <p id={paymentDescriptionId} className="staff-grooming-resolution__hint">
        Lịch đã trả đủ — chỉ thu tip nếu khách muốn. Tip = 0 thì bấm “Trả thú và đóng lịch”.
      </p>}

      {paymentValidationReason && <p id={paymentDescriptionId} className="staff-grooming__field-error">
        {paymentValidationReason}
      </p>}

      {paymentError && <p role="alert" className="staff-grooming__field-error">{paymentError}</p>}

      {method === 'CASH' && <form onSubmit={handleCashSubmit} className="staff-grooming__cash-form">
        <label>
          Khách đưa (đ)
          <input
            type="text"
            inputMode="numeric"
            aria-describedby={paymentDescriptionId}
            placeholder={String(totalCollectWithTipVnd)}
            value={cashGivenText}
            disabled={busy}
            onChange={event => setCashGivenText(event.target.value)}
          />
        </label>
        <div className="staff-grooming__cash-summary">
          <span>Tổng cần thu{tipVnd > 0 ? ' (gồm tip)' : ''}: <strong>{formatStaffVnd(totalCollectWithTipVnd)}</strong></span>
          <span>Tiền thối: <strong>{changeVnd !== null ? formatStaffVnd(changeVnd) : '—'}</strong></span>
        </div>
        <button type="submit" className="staff-grooming__primary-btn" disabled={busy || !validPayment}>
          Xác nhận thu tiền mặt
        </button>
      </form>}

      {method === 'VIETQR' && <div className="staff-grooming__vietqr-section">
        {activeVietQrError && <div className="staff-grooming__vietqr-error" role="alert">
          <p>{activeVietQrError}</p>
          <div className="staff-grooming__inline-actions">
            <button type="button" className="staff-grooming__primary-btn" disabled={busy || !validPayment} onClick={handleCreateVietQr}>
              Thử lại VietQR
            </button>
            <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={switchToCash}>
              Đổi sang tiền mặt
            </button>
          </div>
        </div>}

        {!showCancelledReturn && summary.activeVietQr && summary.activeVietQr.state !== 'CANCELLED'
          ? <GroomingVietQrBox
            intent={summary.activeVietQr}
            expectedBillAmountVnd={billAmountVnd}
            expectedTipVnd={tipVnd}
            paymentDisabled={!validPayment}
            busy={busy}
            now={now}
            cancelling={cancellingQr}
            isDebtPayment={isDebtPayment}
            onCancel={handleCancelVietQr}
            onRetry={handleCreateVietQr}
            onRefresh={() => refreshSummary({ preserveInputs: true })}
            onSwitchCash={switchToCash}
          />
          : !activeVietQrError && <button type="button" className="staff-grooming__primary-btn" disabled={busy || !validPayment} onClick={handleCreateVietQr}>
            Tạo mã VietQR ({formatStaffVnd(totalCollectWithTipVnd)}
            {tipVnd > 0 ? `, gồm tip ${formatStaffVnd(tipVnd)}` : ''})
          </button>}
      </div>}
    </div>}

    {(summary.shopPayments.length > 0 || summary.tips.length > 0) && <div className="staff-grooming__pay-history">
      <h4>Lịch sử thanh toán và tip</h4>
      <ul>
        {summary.shopPayments.map(item => (
          <li key={item.paymentId}>
            {item.method === 'CASH' ? 'Tiền mặt' : 'VietQR'}: <strong>{formatStaffVnd(item.amountVnd)}</strong>
            {item.tipVnd > 0 ? ` · Tip: ${formatStaffVnd(item.tipVnd)}` : ''}
            {item.changeVnd > 0 ? ` · Tiền thối: ${formatStaffVnd(item.changeVnd)}` : ''}
            {item.paidAt ? ` · ${formatVietnamShortDateTime(item.paidAt)}` : ''}
          </li>
        ))}
        {summary.tips.map(tip => (
          <li key={tip.tipId}>
            Tip cho người chăm sóc (không tính vào phiếu lương): {formatStaffVnd(tip.amountVnd)}
          </li>
        ))}
      </ul>
    </div>}

    {!isClosedPaid && !isClosedZero && !isUnpaidDebtView && <div className="staff-grooming__handback-pets">
      <h4>Xác nhận trả từng thú</h4>
      <p className="staff-grooming-resolution__hint">
        Đánh dấu đã trả cho mọi bé trong lịch (kể cả bé bị dừng hoặc bị huỷ) trước khi đóng lịch.
      </p>
      <ul className="staff-grooming__handback-checklist">
        {summary.pets.map(pet => (
          <li key={pet.id}>
            <label className="staff-grooming__checkbox-label">
              <input
                type="checkbox"
                checked={pet.handedBack || (singlePetPreticked && pet.id === singlePet?.id)}
                disabled={busy}
                onChange={() => handleTogglePetHandedBack(pet)}
              />
              <span>
                <strong>Đã trả thú — {pet.name}</strong> ({GROOMING_PET_STATUS_LABELS[pet.status] ?? pet.status})
                {pet.handedBackAt ? ` · lúc ${formatVietnamTime(pet.handedBackAt)}` : ''}
              </span>
            </label>
          </li>
        ))}
      </ul>

      {handBackError && <p role="alert" className="staff-grooming__field-error">{handBackError}</p>}

      <div className="staff-grooming__handback-actions">
        <button
          type="button"
          className="staff-grooming__primary-btn"
          disabled={busy || pendingVietQr || !effectiveCanCompleteHandBack}
          onClick={handleCompleteHandBack}>
          Trả thú và đóng lịch hẹn
        </button>

        {payable.remainingDueVnd > 0 && (
          <button
            type="button"
            className="staff-grooming__secondary-btn"
            disabled={busy || pendingVietQr || !effectiveAllPetsHandedBack}
            onClick={() => { setUnpaidOpen(open => !open); setUnpaidReasonError(''); }}>
            Trả thú, ghi nợ
          </button>
        )}
      </div>

      {pendingVietQr && <p className="staff-grooming-resolution__hint">
        Còn mã VietQR đang chờ. Hãy kiểm tra thanh toán, đổi sang tiền mặt hoặc chờ mã hết hạn trước khi đóng lịch.
      </p>}

      {!effectiveAllPetsHandedBack && (
        <p className="staff-grooming-resolution__hint">
          Cần đánh dấu Đã trả thú cho tất cả các bé trước khi đóng lịch hẹn.
        </p>
      )}

      {unpaidOpen && <form noValidate onSubmit={handleConfirmUnpaid} className="staff-grooming__unpaid-form">
        <p className="staff-grooming__unpaid-warning">{msg161(formatStaffVnd(payable.remainingDueVnd))}</p>
        <label>
          Lý do khách chưa thanh toán (bắt buộc)
          <textarea
            rows={3}
            maxLength={1000}
            value={unpaidReason}
            disabled={busy}
            onChange={event => { setUnpaidReason(event.target.value); setUnpaidReasonError(''); }}
            placeholder="Ghi rõ lý do khách chưa thanh toán đủ…"
          />
        </label>
        {unpaidReasonError && <p role="alert" className="staff-grooming__field-error">{unpaidReasonError}</p>}
        <div className="staff-grooming__inline-actions">
          <button type="submit" className="staff-grooming__primary-btn" disabled={busy || pendingVietQr}>
            Xác nhận trả thú, ghi nợ ({formatStaffVnd(payable.remainingDueVnd)})
          </button>
          <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={() => setUnpaidOpen(false)}>
            Huỷ
          </button>
        </div>
      </form>}
    </div>}

    {summary.pickup && <div className="staff-grooming__delivery-box">
      <div className="staff-grooming__pickup-header">
        <h4>Trả thú tận nhà</h4>
        <span className={`staff-grooming__pill ${summary.pickup.deliveredAt ? 'staff-grooming__pill--ok' : 'staff-grooming__pill--warn'}`}>
          {summary.pickup.deliveredAt ? 'Đã trả về nhà' : 'Chưa giao trả'}
        </span>
      </div>
      {summary.pickup.addressText && <p className="staff-grooming__pickup-address">{summary.pickup.addressText}</p>}
      {summary.pickup.deliveredAt
        ? <p className="staff-grooming-resolution__hint">Đã xác nhận trả về nhà lúc {formatVietnamShortDateTime(summary.pickup.deliveredAt)}.</p>
        : summary.canMarkDelivered && <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={handleMarkDelivered}>
          Đã trả
        </button>}
    </div>}

    <div className="staff-grooming__handback-actions">
      <HandBackReceiptTrigger appointmentId={record?.id} />
    </div>
  </section>;
}

function HandBackReceiptTrigger({ appointmentId }) {
  const [open, setOpen] = useState(false);
  return <>
    <button
      type="button"
      className="staff-grooming__secondary-btn"
      onClick={() => setOpen(true)}>
      Xem &amp; In phiếu thu (80 mm / A4)
    </button>
    <PaymentReceiptModal
      open={open}
      onClose={() => setOpen(false)}
      sourceType="GROOMING"
      sourceId={appointmentId}
      title="Phiếu xác nhận thanh toán tại cửa hàng"
    />
  </>;
}
