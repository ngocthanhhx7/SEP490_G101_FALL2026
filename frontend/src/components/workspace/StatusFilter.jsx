export function StatusFilter({ items, activeId, onChange, label, disabled = false, useTabRole = false, className = '' }) {
  return (
    <div
      role={useTabRole ? 'tablist' : 'group'}
      aria-label={label}
      className={`pwc-status-filters${className ? ` ${className}` : ''}`}
    >
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            id={item.domId}
            type="button"
            role={useTabRole ? 'tab' : undefined}
            aria-selected={useTabRole ? active : undefined}
            aria-pressed={!useTabRole ? active : undefined}
            disabled={disabled || item.disabled}
            className={`pwc-status-filter${active ? ' is-active' : ''}`}
            onClick={() => onChange(item.id)}
          >
            {item.label}
            {item.count !== undefined && item.count !== null ? ` (${item.count})` : ''}
          </button>
        );
      })}
    </div>
  );
}
