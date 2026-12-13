export function Button({ as: Component = 'button', children, variant = 'primary', loading = false,
  loadingLabel = 'Đang xử lý…', disabled = false, type = 'button', className = '', ...props }) {
  const safeVariant = ['primary', 'secondary', 'ghost', 'danger', 'accent'].includes(variant) ? variant : 'primary';
  const inactive = disabled || loading;
  const activation = Component === 'button' ? { type, disabled: inactive }
    : inactive ? { 'aria-disabled': true, tabIndex: -1, onClick: event => event.preventDefault() } : {};
  return <Component {...props} {...activation} className={`pwc-button pwc-button--${safeVariant} ${className}`}
    aria-busy={loading || undefined}>
    {loading ? loadingLabel : children}
  </Component>;
}
