import { X } from 'lucide-react';
import { Button, Dialog } from '../../ui/index.js';
import {
  LOCATION_OPTIONS,
  SORT_OPTIONS,
  SPECIES_OPTIONS
} from './service-catalog-helpers.js';

export function DesktopFilterSidebar({
  species,
  location,
  hasFilters,
  onSpeciesChange,
  onLocationChange,
  onReset
}) {
  return (
    <aside className="pwc-svc-sidebar" aria-label="Bộ lọc dịch vụ">
      <div className="pwc-svc-sidebar__head">
        <h2>Bộ lọc</h2>
        {hasFilters && (
          <button
            type="button"
            className="pwc-svc-reset-btn"
            onClick={onReset}
          >
            Đặt lại
          </button>
        )}
      </div>

      <fieldset className="pwc-svc-filter-group">
        <legend>Thú cưng</legend>
        <div className="pwc-svc-radio-list">
          {SPECIES_OPTIONS.map((option) => (
            <label
              key={option.value}
              className={
                species === option.value
                  ? 'pwc-svc-radio-item is-selected'
                  : 'pwc-svc-radio-item'
              }
            >
              <input
                type="radio"
                name="svc-desktop-species"
                value={option.value}
                checked={species === option.value}
                onChange={() => onSpeciesChange(option.value)}
              />
              <span>{option.shortLabel}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="pwc-svc-filter-group">
        <legend>Địa điểm</legend>
        <div className="pwc-svc-radio-list">
          {LOCATION_OPTIONS.map((option) => (
            <label
              key={option.value}
              className={
                location === option.value
                  ? 'pwc-svc-radio-item is-selected'
                  : 'pwc-svc-radio-item'
              }
            >
              <input
                type="radio"
                name="svc-desktop-location"
                value={option.value}
                checked={location === option.value}
                onChange={() => onLocationChange(option.value)}
              />
              <span>{option.shortLabel}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </aside>
  );
}

export function MobileFilterSheet({
  open,
  onClose,
  species,
  category,
  location,
  sort,
  categories = [],
  showSort = true,
  hasFilters = false,
  resultCount = 0,
  onSpeciesChange,
  onCategoryChange,
  onLocationChange,
  onSortChange,
  onReset
}) {
  const categoryOptions = ['ALL', ...categories];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Bộ lọc"
      closeLabel="Đóng"
      className="pwc-svc-sheet pwc-svc-filter-sheet"
      footer={
        <div className="pwc-svc-sheet__footer-actions">
          {hasFilters && (
            <Button variant="secondary" onClick={onReset}>
              Xóa bộ lọc
            </Button>
          )}
          <Button className="pwc-svc-sheet__apply" onClick={onClose}>
            Xem kết quả ({resultCount})
          </Button>
        </div>
      }
    >
      <div className="pwc-svc-sheet__handle" aria-hidden="true" />
      <div className="pwc-svc-sheet__sections">
        <fieldset className="pwc-svc-sheet__group">
          <legend>Đối tượng</legend>
          <div className="pwc-svc-pill-grid">
            {SPECIES_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={
                  species === option.value
                    ? 'pwc-svc-pill-option is-selected'
                    : 'pwc-svc-pill-option'
                }
              >
                <input
                  type="radio"
                  name="svc-mobile-species"
                  value={option.value}
                  checked={species === option.value}
                  onChange={() => onSpeciesChange(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {categories.length > 0 && (
          <fieldset className="pwc-svc-sheet__group">
            <legend>Nhóm dịch vụ</legend>
            <div className="pwc-svc-pill-grid">
              {categoryOptions.map((value) => {
                const label = value === 'ALL' ? 'Tất cả nhóm' : value;
                return (
                  <label
                    key={value}
                    className={
                      category === value
                        ? 'pwc-svc-pill-option is-selected'
                        : 'pwc-svc-pill-option'
                    }
                  >
                    <input
                      type="radio"
                      name="svc-mobile-category"
                      value={value}
                      checked={category === value}
                      onChange={() => onCategoryChange(value)}
                    />
                    <span>{label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        <fieldset className="pwc-svc-sheet__group">
          <legend>Địa điểm</legend>
          <div className="pwc-svc-pill-grid">
            {LOCATION_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={
                  location === option.value
                    ? 'pwc-svc-pill-option is-selected'
                    : 'pwc-svc-pill-option'
                }
              >
                <input
                  type="radio"
                  name="svc-mobile-location"
                  value={option.value}
                  checked={location === option.value}
                  onChange={() => onLocationChange(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {showSort && (
          <fieldset className="pwc-svc-sheet__group">
            <legend>Sắp xếp</legend>
            <div className="pwc-svc-pill-grid">
              {SORT_OPTIONS.map((option) => (
                <label
                  key={option.value}
                  className={
                    sort === option.value
                      ? 'pwc-svc-pill-option is-selected'
                      : 'pwc-svc-pill-option'
                  }
                >
                  <input
                    type="radio"
                    name="svc-mobile-sort"
                    value={option.value}
                    checked={sort === option.value}
                    onChange={() => onSortChange(option.value)}
                  />
                  <span>{option.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </div>
    </Dialog>
  );
}

export function AppliedFilterChips({ items = [], onRemove, onReset }) {
  if (!items.length) return null;

  return (
    <div className="pwc-svc-applied" aria-label="Bộ lọc đang áp dụng">
      <div className="pwc-svc-applied__list">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            className="pwc-svc-applied__chip"
            aria-label={`Bỏ lọc ${item.label}`}
            onClick={() => onRemove(item.key)}
          >
            <span>{item.label}</span>
            <X size={14} aria-hidden="true" />
          </button>
        ))}
        <button
          type="button"
          className="pwc-svc-applied__clear"
          onClick={onReset}
        >
          Xóa bộ lọc
        </button>
      </div>
    </div>
  );
}
