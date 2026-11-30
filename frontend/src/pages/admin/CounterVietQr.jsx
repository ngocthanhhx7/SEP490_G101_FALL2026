import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { counterBookingCurrency } from '../../utils/counter-booking.js';

const secondsLeft = (expiresAt, now) => Math.max(0, Math.ceil((expiresAt - now) / 1000));
const formatTime = seconds => [Math.floor(seconds / 60), seconds % 60]
  .map(part => String(part).padStart(2, '0')).join(':');

export function CounterVietQr({ payment }) {
  const { qrCode, checkoutUrl, totalVnd } = payment;
  const expiry = payment.expiresAt ? Date.parse(payment.expiresAt) : NaN;
  const [now, setNow] = useState(Date.now);
  const [image, setImage] = useState(null);
  const remaining = Number.isFinite(expiry) ? secondsLeft(expiry, now) : null;
  const expired = remaining === 0;
  const safeUrl = /^https:\/\/pay\.payos\.vn\/web\//u.test(checkoutUrl ?? '') ? checkoutUrl : null;

  useEffect(() => {
    if (!Number.isFinite(expiry) || expired) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiry, expired]);

  useEffect(() => {
    if (!qrCode || expired) return undefined;
    let active = true;
    QRCode.toDataURL(qrCode, { errorCorrectionLevel: 'M', width: 288, margin: 4 })
      .then(src => { if (active) setImage({ qrCode, src }); })
      .catch(() => { if (active) setImage(null); });
    return () => { active = false; };
  }, [qrCode, expired]);

  if (expired) return <p className="cb-feedback cb-checkout-feedback">
    Mã VietQR đã hết hạn. Kiểm tra thanh toán để cập nhật trạng thái.
  </p>;
  if (!qrCode && !safeUrl) return null;

  return <section className="cb-vietqr-panel" aria-label="Thanh toán VietQR">
    {Number.isSafeInteger(totalVnd) && <strong>{counterBookingCurrency(totalVnd)}</strong>}
    {remaining !== null && <div>Còn lại <span role="timer">{formatTime(remaining)}</span></div>}
    {qrCode && image?.qrCode === qrCode && <img src={image.src} alt="Mã VietQR thanh toán tại quầy" />}
    {safeUrl && <a className="cb-vietqr-link" href={safeUrl} target="_blank" rel="noopener noreferrer">
      Mở trang thanh toán VietQR
    </a>}
  </section>;
}
