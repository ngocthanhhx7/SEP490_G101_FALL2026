const PURPLE = '#35104F';
const ACCENT = '#8053A6';
const ORANGE = '#FF9600';
const SUN = '#FFD23F';
const LAVENDER = '#F1E9FA';
const MINT = '#E3F5EC';
const MINT_INK = '#1F7A4D';
const ROSE = '#FBECEF';
const ROSE_INK = '#9A2E47';

function PawAccent({ cx = 19, cy = 7, r = 2.6, fill = ORANGE }) {
  return (
    <g fill={fill}>
      <circle cx={cx} cy={cy} r={r} />
      <circle cx={cx - 3.1} cy={cy - 1.6} r={r * 0.45} />
      <circle cx={cx - 0.8} cy={cy - 3.3} r={r * 0.45} />
      <circle cx={cx + 2} cy={cy - 2.6} r={r * 0.45} />
    </g>
  );
}

const ICONS = {
  'pet-bathing': () => (
    <>
      <rect x="3" y="13" width="18" height="6.5" rx="3" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M5 13v-2a3 3 0 0 1 3-3h2" stroke={PURPLE} strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="13" cy="6.5" r="2" fill={SUN} />
      <circle cx="17.5" cy="9" r="1.5" fill={ORANGE} />
      <circle cx="9.5" cy="9.5" r="1.3" fill={ACCENT} />
      <path d="M7 19.5v1.5M17 19.5v1.5" stroke={PURPLE} strokeWidth="1.75" strokeLinecap="round" />
    </>
  ),
  'hair-trimming': () => (
    <>
      <circle cx="6.5" cy="17.5" r="2.75" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <circle cx="17.5" cy="17.5" r="2.75" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M8.5 15.2 17 4.5M15.5 15.2 7 4.5" stroke={PURPLE} strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="10.8" r="1.8" fill={ORANGE} />
    </>
  ),
  'nail-trimming': () => (
    <>
      <rect x="4" y="4" width="16" height="16" rx="5" fill={LAVENDER} />
      <path d="M9 18V9.5a3 3 0 0 1 6 0V18" fill="#ffffff" stroke={PURPLE} strokeWidth="1.75" />
      <path d="M9 12.5h6" stroke={ORANGE} strokeWidth="1.9" strokeLinecap="round" />
      <path d="M12 6.5v2" stroke={ACCENT} strokeWidth="1.75" strokeLinecap="round" />
    </>
  ),
  'ear-eye-cleaning': () => (
    <>
      <path d="M12 3.5c3.5 4.2 5.5 7.4 5.5 10.2a5.5 5.5 0 1 1-11 0c0-2.8 2-6 5.5-10.2Z" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M10.2 14.5a2 2 0 0 0 2 2" stroke={ORANGE} strokeWidth="1.9" strokeLinecap="round" />
      <circle cx="17.5" cy="6.5" r="2.2" fill={SUN} />
    </>
  ),
  'coat-brushing': () => (
    <>
      <rect x="5" y="4" width="14" height="8" rx="3" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M8 7v2M11 7v2M14 7v2M17 7v2" stroke={ORANGE} strokeWidth="1.75" strokeLinecap="round" />
      <path d="M12 12v8.5" stroke={PURPLE} strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="12" cy="18.5" r="1.6" fill={SUN} />
    </>
  ),
  'pet-boarding': () => (
    <>
      <path d="M4 11.5 12 4.5l8 7V19a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7.5Z" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" strokeLinejoin="round" />
      <ellipse cx="12" cy="16" rx="3.2" ry="2.4" fill={ORANGE} />
      <circle cx="9.6" cy="12.5" r="1" fill={ORANGE} />
      <circle cx="12" cy="11.8" r="1" fill={ORANGE} />
      <circle cx="14.4" cy="12.5" r="1" fill={ORANGE} />
    </>
  ),
  'home-care': () => (
    <>
      <path d="M4 11.5 12 4.5l8 7V19a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7.5Z" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" strokeLinejoin="round" />
      <path d="M12 17.5s-3.3-2-3.3-4.2a1.9 1.9 0 0 1 3.3-1.2 1.9 1.9 0 0 1 3.3 1.2c0 2.2-3.3 4.2-3.3 4.2Z" fill={ORANGE} />
    </>
  ),
  'dog-walking': () => (
    <>
      <circle cx="12" cy="12" r="9" fill={LAVENDER} />
      <ellipse cx="12" cy="14.5" rx="3.5" ry="2.7" fill={PURPLE} />
      <circle cx="8.5" cy="10.4" r="1.35" fill={ORANGE} />
      <circle cx="11.8" cy="9" r="1.35" fill={ORANGE} />
      <circle cx="15.3" cy="10.4" r="1.35" fill={ORANGE} />
      <path d="M6 19.5c3.5-1.5 8.5-1.5 12 0" stroke={ACCENT} strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
  'pet-massage': () => (
    <>
      <circle cx="12" cy="12" r="9" fill={LAVENDER} />
      <path d="M7.5 13.5c1.5-2 3.2-2 4.5 0s3 2 4.5 0" stroke={PURPLE} strokeWidth="1.9" strokeLinecap="round" />
      <path d="M8.5 9.2c1-1.3 2.1-1.3 3 0M13.5 9.2c1-1.3 2.1-1.3 3 0" stroke={ORANGE} strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="16.8" r="1.5" fill={SUN} />
    </>
  ),
  'pet-transport': () => (
    <>
      <rect x="2.5" y="7" width="13.5" height="9" rx="2.5" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M16 10h3.3l2.2 2.7V16H16v-6Z" fill={SUN} stroke={PURPLE} strokeWidth="1.75" strokeLinejoin="round" />
      <circle cx="7" cy="17.5" r="2" fill={ORANGE} stroke={PURPLE} strokeWidth="1.5" />
      <circle cx="17.5" cy="17.5" r="2" fill={ORANGE} stroke={PURPLE} strokeWidth="1.5" />
    </>
  ),
  'post-operative-care': () => (
    <>
      <rect x="4" y="4" width="16" height="16" rx="5" fill={MINT} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M12 8.2v7.6M8.2 12h7.6" stroke={MINT_INK} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="18" cy="6" r="2.2" fill={ORANGE} />
    </>
  ),
  'basic-health-check': () => (
    <>
      <path d="M7 5v5a4 4 0 0 0 8 0V5" stroke={PURPLE} strokeWidth="1.8" strokeLinecap="round" />
      <path d="M11 14v2.5a3.5 3.5 0 0 0 7 0V13" stroke={PURPLE} strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="18" cy="11.5" r="2.2" fill={ORANGE} />
    </>
  ),
  'basic-training': () => (
    <>
      <circle cx="12" cy="11.5" r="7.5" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="m12 7 1.4 2.8 3.1.4-2.2 2.2.5 3.1L12 14l-2.8 1.5.5-3.1-2.2-2.2 3.1-.4L12 7Z" fill={SUN} stroke={ORANGE} strokeWidth="1.3" strokeLinejoin="round" />
    </>
  ),
  'vet-escort': () => (
    <>
      <rect x="4" y="8" width="16" height="11.5" rx="3" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" stroke={PURPLE} strokeWidth="1.75" />
      <path d="M12 11.2v5M9.5 13.7h5" stroke={ORANGE} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  'phase-checkin': () => (
    <>
      <rect x="4.5" y="4" width="14.5" height="17" rx="3" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <rect x="8.5" y="2.5" width="6.5" height="3" rx="1.2" fill={SUN} stroke={PURPLE} strokeWidth="1.4" />
      <path d="M8 10.5h7M8 14.2h4.5" stroke={PURPLE} strokeWidth="1.75" strokeLinecap="round" />
      <PawAccent cx={17.5} cy={17} r={2.3} />
    </>
  ),
  'phase-care': () => (
    <>
      <path d="M12 20.2s-7.5-4.6-7.5-9.8A4.4 4.4 0 0 1 12 7.5a4.4 4.4 0 0 1 7.5 2.9c0 5.2-7.5 9.8-7.5 9.8Z" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" strokeLinejoin="round" />
      <ellipse cx="12" cy="14" rx="2.5" ry="1.9" fill={ORANGE} />
      <circle cx="9.8" cy="11" r="0.9" fill={ORANGE} />
      <circle cx="12" cy="10.4" r="0.9" fill={ORANGE} />
      <circle cx="14.2" cy="11" r="0.9" fill={ORANGE} />
    </>
  ),
  'phase-checkout': () => (
    <>
      <circle cx="12" cy="12" r="8.8" fill={MINT} stroke={PURPLE} strokeWidth="1.75" />
      <path d="m8.2 12.2 2.6 2.6 5.2-5.4" stroke={MINT_INK} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="18.5" cy="5.5" r="2.2" fill={SUN} />
    </>
  ),
  'scope-included': () => (
    <>
      <rect x="3" y="3" width="18" height="18" rx="6" fill={MINT} />
      <path d="m8 12.2 2.8 2.8 5.4-5.6" stroke={MINT_INK} strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  'scope-prep': () => (
    <>
      <rect x="4.5" y="7" width="15" height="13.5" rx="3.2" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M8.5 7V5.5a3.5 3.5 0 0 1 7 0V7" stroke={PURPLE} strokeWidth="1.75" />
      <circle cx="12" cy="13.5" r="2.5" fill={ORANGE} />
    </>
  ),
  'scope-excluded': () => (
    <>
      <circle cx="12" cy="12" r="8.5" fill={ROSE} stroke={ROSE_INK} strokeWidth="1.75" />
      <path d="m8.5 8.5 7 7" stroke={ROSE_INK} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  'safety-guard': () => (
    <>
      <path d="M12 3.2 19 6v5.8c0 4.4-3 7.8-7 9-4-1.2-7-4.6-7-9V6l7-2.8Z" fill={SUN} stroke={PURPLE} strokeWidth="1.75" strokeLinejoin="round" />
      <path d="M12 8.5v4.2" stroke={PURPLE} strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="15.5" r="1.2" fill={PURPLE} />
    </>
  ),
  'dog-sm': () => (
    <>
      <circle cx="12" cy="12" r="9" fill={LAVENDER} />
      <path d="M8 10c-.6-1.5-2-1.8-2.4-.6-.4 1.1.3 2.5 1.4 3.2v4.4h10v-4.4c1.1-.7 1.8-2.1 1.4-3.2-.4-1.2-1.8-.9-2.4.6H8Z" fill="#ffffff" stroke={PURPLE} strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="10.2" cy="12.5" r="0.9" fill={PURPLE} />
      <circle cx="13.8" cy="12.5" r="0.9" fill={PURPLE} />
      <ellipse cx="12" cy="14.5" rx="1.2" ry="0.9" fill={ORANGE} />
    </>
  ),
  'dog-md': () => (
    <>
      <circle cx="12" cy="12" r="9.5" fill="#FDEFD2" />
      <path d="M7 9.2c-.8-2-2.4-2.2-2.8-.6-.4 1.5.5 3.3 1.8 4.1V18h12v-5.3c1.3-.8 2.2-2.6 1.8-4.1-.4-1.6-2-1.4-2.8.6H7Z" fill="#ffffff" stroke={PURPLE} strokeWidth="1.7" strokeLinejoin="round" />
      <circle cx="9.8" cy="12.4" r="1" fill={PURPLE} />
      <circle cx="14.2" cy="12.4" r="1" fill={PURPLE} />
      <ellipse cx="12" cy="14.8" rx="1.4" ry="1" fill={ORANGE} />
    </>
  ),
  'dog-lg': () => (
    <>
      <rect x="2.5" y="2.5" width="19" height="19" rx="6" fill={LAVENDER} />
      <path d="M6.5 8.8c-1-2.2-2.5-2.2-3-.4-.4 1.6.7 3.6 2 4.4V18.5h13V12.8c1.3-.8 2.4-2.8 2-4.4-.5-1.8-2-1.8-3 .4h-11Z" fill={SUN} stroke={PURPLE} strokeWidth="1.7" strokeLinejoin="round" />
      <circle cx="9.6" cy="12.4" r="1.05" fill={PURPLE} />
      <circle cx="14.4" cy="12.4" r="1.05" fill={PURPLE} />
      <ellipse cx="12" cy="15" rx="1.5" ry="1" fill={PURPLE} />
    </>
  ),
  'cat-sm': () => (
    <>
      <circle cx="12" cy="12" r="9" fill="#FCEEF5" />
      <path d="M7.5 17V9l2.5 2.3h4L16.5 9v8h-9Z" fill="#ffffff" stroke={PURPLE} strokeWidth="1.65" strokeLinejoin="round" />
      <circle cx="10.3" cy="13.5" r="0.85" fill={PURPLE} />
      <circle cx="13.7" cy="13.5" r="0.85" fill={PURPLE} />
      <circle cx="12" cy="15.1" r="0.85" fill={ORANGE} />
    </>
  ),
  'tier-member': () => (
    <>
      <circle cx="12" cy="10" r="6" fill={LAVENDER} stroke={ACCENT} strokeWidth="1.75" />
      <path d="m9 15-1.5 6 4.5-2.2L16.5 21 15 15" fill="#E4D7F5" stroke={ACCENT} strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="12" cy="10" r="2.2" fill={ACCENT} />
    </>
  ),
  'tier-silver': () => (
    <>
      <circle cx="12" cy="10" r="6" fill="#EEF2F7" stroke="#53657B" strokeWidth="1.75" />
      <path d="m9 15-1.5 6 4.5-2.2L16.5 21 15 15" fill="#D5DEE9" stroke="#53657B" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="m12 7.2 1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3 1-2Z" fill="#7D90A7" />
    </>
  ),
  'tier-gold': () => (
    <>
      <circle cx="12" cy="10" r="6" fill="#FFF3C7" stroke="#A66500" strokeWidth="1.75" />
      <path d="m9 15-1.5 6 4.5-2.2L16.5 21 15 15" fill={SUN} stroke="#A66500" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="m12 7 1.1 2.2 2.4.4-1.7 1.7.4 2.4-2.2-1.1-2.2 1.1.4-2.4-1.7-1.7 2.4-.4L12 7Z" fill={ORANGE} />
    </>
  ),
  'surcharge-weight': () => (
    <>
      <path d="M5 18.5 7 9.5h10l2 9H5Z" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" strokeLinejoin="round" />
      <circle cx="12" cy="6.5" r="2.5" fill={SUN} stroke={PURPLE} strokeWidth="1.6" />
      <path d="M12 14v-2.2" stroke={ORANGE} strokeWidth="1.9" strokeLinecap="round" />
    </>
  ),
  'surcharge-coat': () => (
    <>
      <circle cx="12" cy="12" r="8.5" fill={LAVENDER} />
      <path d="m12 4.5 1.8 4.4 4.7.5-3.5 3.1 1 4.7-4-2.4-4 2.4 1-4.7-3.5-3.1 4.7-.5L12 4.5Z" fill={SUN} stroke={ORANGE} strokeWidth="1.5" strokeLinejoin="round" />
    </>
  ),
  'surcharge-health': () => (
    <>
      <path d="M12 20s-7-4.5-7-9.5A4.2 4.2 0 0 1 12 7.7a4.2 4.2 0 0 1 7 2.8C19 15.5 12 20 12 20Z" fill="#FCEEF5" stroke={PURPLE} strokeWidth="1.75" />
      <path d="M8.5 12.2h2l1.2-2.2 1.6 4 1.2-1.8h1.8" stroke={ORANGE} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  'combo-badge': () => (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="4" fill="#FFF3C7" stroke={PURPLE} strokeWidth="1.75" />
      <circle cx="9.2" cy="9.5" r="1.4" fill={ORANGE} />
      <circle cx="14.8" cy="14.5" r="1.4" fill={ORANGE} />
      <path d="M15 9 9 15" stroke={PURPLE} strokeWidth="1.9" strokeLinecap="round" />
    </>
  ),
  'pickup-route': () => (
    <>
      <rect x="3" y="8" width="12.5" height="8" rx="2.2" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.7" />
      <path d="M15.5 10.5H19l2 2.3V16h-5.5v-5.5Z" fill={SUN} stroke={PURPLE} strokeWidth="1.7" strokeLinejoin="round" />
      <circle cx="7" cy="17.2" r="1.8" fill={ORANGE} stroke={PURPLE} strokeWidth="1.4" />
      <circle cx="17.2" cy="17.2" r="1.8" fill={ORANGE} stroke={PURPLE} strokeWidth="1.4" />
    </>
  ),
  'booking-pet-time': () => (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3.5" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M8 3.5v3M16 3.5v3M4 9.5h16" stroke={PURPLE} strokeWidth="1.75" strokeLinecap="round" />
      <ellipse cx="12" cy="15.5" rx="2.5" ry="1.8" fill={ORANGE} />
      <circle cx="9.8" cy="12.8" r="0.9" fill={ORANGE} />
      <circle cx="12" cy="12.1" r="0.9" fill={ORANGE} />
      <circle cx="14.2" cy="12.8" r="0.9" fill={ORANGE} />
    </>
  ),
  'booking-quote': () => (
    <>
      <path d="M6 4h12v16.5l-2.2-1.5-1.9 1.5-1.9-1.5-1.9 1.5-1.9-1.5L6 20.5V4Z" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" strokeLinejoin="round" />
      <path d="M9.5 9h5M9.5 12.5h5" stroke={PURPLE} strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="17.5" cy="7" r="2.6" fill={SUN} stroke={ORANGE} strokeWidth="1.3" />
    </>
  ),
  'booking-track': () => (
    <>
      <circle cx="12" cy="12" r="8.5" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M12 7.5V12l3 2" stroke={ORANGE} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  'booking-report': () => (
    <>
      <rect x="3.5" y="6.5" width="17" height="13" rx="3" fill={LAVENDER} stroke={PURPLE} strokeWidth="1.75" />
      <path d="M8.5 6.5 9.8 4.2h4.4l1.3 2.3" fill={SUN} stroke={PURPLE} strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx="12" cy="13" r="3" fill="#ffffff" stroke={ORANGE} strokeWidth="1.8" />
    </>
  ),
  'default-paw': () => (
    <>
      <ellipse cx="12" cy="15" rx="4.2" ry="3.2" fill={ORANGE} />
      <circle cx="7.4" cy="10.2" r="1.6" fill={ORANGE} />
      <circle cx="10.5" cy="8.2" r="1.6" fill={ORANGE} />
      <circle cx="14" cy="8.2" r="1.6" fill={ORANGE} />
      <circle cx="17" cy="10.2" r="1.6" fill={ORANGE} />
    </>
  )
};

export function PwcServiceIcon({ name, size = 24, className = '' }) {
  const renderGlyph = ICONS[name] ?? ICONS['default-paw'];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={'pwc-brand-svg' + (className ? ' ' + className : '')}
      aria-hidden="true"
    >
      {renderGlyph()}
    </svg>
  );
}
