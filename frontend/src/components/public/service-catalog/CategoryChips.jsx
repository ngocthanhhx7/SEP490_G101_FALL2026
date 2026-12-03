export function CategoryChips({ categories = [], selected = 'ALL', onSelect }) {
  const items = ['ALL', ...categories];
  if (items.length <= 1) return null;

  return (
    <div className="pwc-svc-chips-wrap">
      <div className="pwc-svc-chips" role="group" aria-label="Nhóm dịch vụ">
        {items.map((value) => {
          const active = selected === value;
          const label = value === 'ALL' ? 'Tất cả' : value;
          return (
            <button
              key={value}
              type="button"
              className={active ? 'pwc-svc-chip is-active' : 'pwc-svc-chip'}
              aria-pressed={active}
              onClick={() => onSelect(value)}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
