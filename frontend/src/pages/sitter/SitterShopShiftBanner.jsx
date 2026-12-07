import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createGroomingSitterApi } from '../../services/grooming-sitter-api.js';
import { formatVietnamDateShort } from '../../utils/grooming-staff-format.js';
import './sitter-grooming-work.css';

export function SitterShopShiftBanner({ api: suppliedApi = null }) {
  const { user, getCsrfToken } = useSession();
  const api = useMemo(
    () => suppliedApi ?? (user?.roles?.includes('PET_SITTER') && typeof globalThis.fetch === 'function'
      ? createGroomingSitterApi(createApiClient({ getCsrfToken }))
      : null),
    [suppliedApi, user?.roles, getCsrfToken]
  );
  const [work, setWork] = useState(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!api || typeof api.listWork !== 'function') return undefined;
    let alive = true;
    api.listWork().then(data => {
      if (!alive) return;
      if (data) {
        setWork(data);
        setUnavailable(false);
      }
    }).catch(() => {
      if (alive) setUnavailable(true);
    });
    return () => { alive = false; };
  }, [api]);

  if (!work || unavailable) return null;

  const shifts = work.shifts ?? [];
  const totalPets = work.totalAssignedPets ?? 0;
  if (!shifts.length && !totalPets) {
    return <section className="sitter-shop-shift-banner sitter-shop-shift-banner--empty" aria-label="Ca ở cửa hàng">
      <div className="sitter-shop-shift-banner__body">
        <h2>Ca ở cửa hàng</h2>
        <p>Không có ca ở cửa hàng</p>
      </div>
    </section>;
  }

  return <section className="sitter-shop-shift-banner" aria-label="Ca tại cửa hàng hôm nay">
    <div className="sitter-shop-shift-banner__body">
      <h2>Ca tại cửa hàng hôm nay ({formatVietnamDateShort(work.date)})</h2>
      {shifts.length > 0
        ? shifts.map(shift => (
          <p key={`${shift.startLocalTime}-${shift.endLocalTime}`}>
            Ca {shift.startLocalTime}–{shift.endLocalTime} · <strong>{shift.assignedPetCount} bé được giao</strong>
          </p>
        ))
        : <p><strong>{totalPets} bé được giao</strong> tại cửa hàng</p>}
    </div>
    <Link className="sitter-shop-shift-banner__link" to="/sitter/grooming-work">
      Mở công việc spa
    </Link>
  </section>;
}
