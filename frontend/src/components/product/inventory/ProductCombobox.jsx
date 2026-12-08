import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { useApiResource } from '../../../hooks/useApiResource.js';
import { formatStockQuantity } from '../../../utils/stock-format.js';

const SEARCH_DELAY_MS = 250;
const MAX_OPTIONS = 15;

export function ProductCombobox({
  id = 'adjustment-productId',
  productApi,
  selectedProduct,
  onSelect,
  disabled = false,
  invalidProps = {}
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const inputRef = useRef(null);
  const listboxId = useId();

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);

  const load = useCallback(
    ({ signal }) => {
      if (!open || !productApi) return Promise.resolve({ data: [] });
      return productApi.listProducts({ search, limit: MAX_OPTIONS }, { signal });
    },
    [open, productApi, search]
  );
  const resource = useApiResource(load);
  const options = resource.data ?? [];

  useEffect(() => {
    setActiveIndex(0);
  }, [search, options.length, open]);

  useEffect(() => {
    if (!open) return undefined;
    const focusTimer = setTimeout(() => inputRef.current?.focus(), 0);
    function handlePointerDown(event) {
      if (!rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('pointerdown', handlePointerDown, true);
    };
  }, [open]);

  function choose(option) {
    onSelect(option);
    setOpen(false);
    setText('');
    setSearch('');
    triggerRef.current?.focus();
  }

  function handleTriggerKeyDown(event) {
    if (disabled) return;
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpen(true);
    }
  }

  function handleSearchKeyDown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === 'ArrowDown' && options.length > 0) {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % options.length);
    } else if (event.key === 'ArrowUp' && options.length > 0) {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + options.length) % options.length);
    } else if (event.key === 'Enter' && options.length > 0) {
      event.preventDefault();
      const target = options[activeIndex] ?? options[0];
      if (target) choose(target);
    }
  }

  const activeOption = open && options[activeIndex] ? `${listboxId}-opt-${options[activeIndex].id}` : undefined;

  return (
    <div ref={rootRef} className="pwc-inv-combobox">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="pwc-inv-combobox__trigger"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label="Chọn sản phẩm"
        disabled={disabled}
        onClick={() => !disabled && setOpen((value) => !value)}
        onKeyDown={handleTriggerKeyDown}
        {...invalidProps}
      >
        <Search size={16} className="pwc-inv-combobox__icon" aria-hidden="true" />
        <span className={`pwc-inv-combobox__label${selectedProduct ? '' : ' is-placeholder'}`}>
          {selectedProduct ? `${selectedProduct.code} · ${selectedProduct.name}` : 'Tìm và chọn sản phẩm theo tên hoặc mã SKU...'}
        </span>
      </button>

      {open && !disabled && (
        <div className="pwc-inv-combobox__popover">
          <div className="pwc-inv-combobox__search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={inputRef}
              type="search"
              aria-label="Tìm sản phẩm theo tên hoặc mã"
              aria-controls={listboxId}
              aria-activedescendant={activeOption}
              placeholder="Nhập tên hoặc mã SP..."
              maxLength={100}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            {text && (
              <button
                type="button"
                className="pwc-inv-combobox__clear"
                aria-label="Xóa từ khóa sản phẩm"
                onClick={() => {
                  setText('');
                  inputRef.current?.focus();
                }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>

          <div id={listboxId} role="listbox" aria-label="Danh sách sản phẩm" className="pwc-inv-combobox__list">
            {resource.status === 'loading' && <p className="pwc-inv-combobox__state" role="status">Đang tìm sản phẩm…</p>}
            {resource.status === 'error' && (
              <div className="pwc-inv-combobox__state" role="alert">
                <span>Chưa tải được danh sách sản phẩm.</span>
                <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--xs" onClick={resource.retry}>Thử lại</button>
              </div>
            )}
            {resource.status === 'empty' && (
              <p className="pwc-inv-combobox__state" role="status">Không tìm thấy sản phẩm phù hợp.</p>
            )}
            {resource.status === 'success' && options.map((product, index) => {
              const isSelected = selectedProduct?.id === product.id;
              const isHighlighted = index === activeIndex;
              const hasStock = Number.isSafeInteger(product.stockOnHand) && Number.isSafeInteger(product.available);
              return (
                <button
                  key={product.id}
                  id={`${listboxId}-opt-${product.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`pwc-inv-combobox__option${isHighlighted ? ' is-highlighted' : ''}${isSelected ? ' is-selected' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(product)}
                >
                  <span className="pwc-inv-combobox__option-main">
                    <strong>{product.code} · {product.name}</strong>
                    {!product.visible && <span className="pwc-inv-tag pwc-inv-tag--muted">Đang ẩn</span>}
                  </span>
                  {hasStock && (
                    <span className="pwc-inv-combobox__option-meta pwc-numeric">
                      Tồn: {formatStockQuantity(product.stockOnHand)} · Có thể bán: {formatStockQuantity(product.available)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
