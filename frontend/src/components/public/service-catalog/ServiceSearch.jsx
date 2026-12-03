import { useId } from 'react';
import { Search, X } from 'lucide-react';

export function ServiceSearch({
  value = '',
  onChange,
  onClear,
  placeholder = 'Tìm dịch vụ cho thú cưng...',
  compact = false
}) {
  const inputId = useId();
  return (
    <form
      className={compact ? 'pwc-svc-search pwc-svc-search--compact' : 'pwc-svc-search'}
      role="search"
      onSubmit={(event) => event.preventDefault()}
    >
      <label className="pwc-visually-hidden" htmlFor={inputId}>
        Tìm dịch vụ
      </label>
      <Search className="pwc-svc-search__icon" size={18} aria-hidden="true" />
      <input
        id={inputId}
        className="pwc-svc-search__input"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label="Tìm dịch vụ"
        maxLength={120}
        autoComplete="off"
        placeholder={placeholder}
      />
      {value && (
        <button
          type="button"
          className="pwc-svc-search__clear"
          aria-label="Xóa từ khóa"
          title="Xóa từ khóa"
          onClick={onClear}
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </form>
  );
}
