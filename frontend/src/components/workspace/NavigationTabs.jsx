export function NavigationTabs({ items, activeId, onChange, label, className = '' }) {
  return (
    <div role="tablist" aria-label={label} className={`pwc-nav-tabs${className ? ` ${className}` : ''}`}>
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            id={item.domId}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={item.controls}
            disabled={item.disabled}
            className={`pwc-nav-tab${active ? ' is-active' : ''}`}
            onClick={() => onChange(item.id)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
