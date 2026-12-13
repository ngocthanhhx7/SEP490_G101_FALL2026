const TONE_CLASS = {
  success: 'pwc-badge--success',
  warning: 'pwc-badge--warning',
  danger: 'pwc-badge--danger',
  info: 'pwc-badge--info',
  purple: 'pwc-badge--purple',
  neutral: ''
};

export function StatusBadge({ tone = 'neutral', className = '', children }) {
  const toneClass = TONE_CLASS[tone] || '';
  return (
    <span className={`pwc-badge${toneClass ? ` ${toneClass}` : ''}${className ? ` ${className}` : ''}`}>
      {children}
    </span>
  );
}
