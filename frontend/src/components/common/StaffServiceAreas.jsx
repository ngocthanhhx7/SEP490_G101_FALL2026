import { useEffect, useId, useRef, useState } from 'react';
import './staff-service-areas.css';

const MAX_VISIBLE_AREAS = 2;
const identity = value => value;

export function StaffServiceAreas({ areas = [], areaName = identity, emptyLabel = 'Chưa đăng ký' }) {
  const [expanded, setExpanded] = useState(false);
  const [tooltipPos, setTooltipPos] = useState(null);
  const tooltipId = useId();
  const triggerRef = useRef(null);
  const labels = Array.isArray(areas) ? areas.map(areaName).filter(Boolean) : [];

  useEffect(() => {
    if (!tooltipPos) return undefined;
    const close = () => setTooltipPos(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [tooltipPos]);

  if (labels.length === 0) return emptyLabel;
  if (labels.length <= MAX_VISIBLE_AREAS) return labels.join(', ');

  const visible = labels.slice(0, MAX_VISIBLE_AREAS).join(', ');
  const hiddenCount = labels.length - MAX_VISIBLE_AREAS;
  const fullList = labels.join(', ');

  function openTooltip() {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setTooltipPos({ fallback: true });
      return;
    }
    const maxWidth = 280;
    const viewportWidth = window.innerWidth || 1440;
    const viewportHeight = window.innerHeight || 900;
    const left = Math.max(12, Math.min(rect.left, viewportWidth - maxWidth - 12));
    const placeAbove = viewportHeight - rect.bottom < 120 && rect.top > 120;
    setTooltipPos(placeAbove
      ? { left, bottom: viewportHeight - rect.top + 6 }
      : { left, top: rect.bottom + 6 });
  }

  if (expanded) {
    return (
      <div className="staff-sitter-areas staff-sitter-areas--expanded">
        <span>{fullList}</span>
        <button
          type="button"
          className="staff-sitter-areas__more"
          aria-expanded="true"
          onClick={() => setExpanded(false)}
        >
          Thu gọn
        </button>
      </div>
    );
  }

  const tooltipStyle = tooltipPos && !tooltipPos.fallback
    ? {
      position: 'fixed',
      left: `${tooltipPos.left}px`,
      ...(tooltipPos.top !== undefined
        ? { top: `${tooltipPos.top}px`, bottom: 'auto' }
        : { bottom: `${tooltipPos.bottom}px`, top: 'auto' })
    }
    : undefined;

  return (
    <div
      className="staff-sitter-areas"
      title={fullList}
      onMouseEnter={openTooltip}
      onMouseLeave={() => setTooltipPos(null)}
    >
      <span className="staff-sitter-areas__summary">{visible}</span>
      <span className="staff-sitter-areas__trigger">
        <button
          ref={triggerRef}
          type="button"
          className="staff-sitter-areas__more"
          title={fullList}
          aria-expanded="false"
          aria-describedby={tooltipPos ? tooltipId : undefined}
          onFocus={openTooltip}
          onBlur={() => setTooltipPos(null)}
          onKeyDown={event => { if (event.key === 'Escape') setTooltipPos(null); }}
          onClick={() => { setTooltipPos(null); setExpanded(true); }}
        >
          +{hiddenCount} khu vực
        </button>
        {tooltipPos && (
          <span id={tooltipId} role="tooltip" className="staff-sitter-areas__tooltip" style={tooltipStyle}>
            {fullList}
          </span>
        )}
      </span>
    </div>
  );
}
