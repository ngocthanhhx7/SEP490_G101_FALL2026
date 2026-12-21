import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle, Search, SlidersHorizontal, X } from 'lucide-react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { useApiResource } from '../../hooks/useApiResource.js';
import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { useProductCart } from '../../hooks/useProductCart.js';
import { Notice, Button, Dialog, Pagination, Toast } from '../../components/ui/index.js';
import { ProductCard } from '../../components/product/ProductCard.jsx';
import { PRODUCT_FORM_LIMITS } from '../../constants/product-management.js';
import { productMessage } from '../../utils/product-format.js';
import '../../styles/public-catalog-system.css';
import '../../components/product/product-shop.css';
import './product-list.css';

const CATEGORY_FILTERS = [['', 'Tất cả'], ['FOOD', 'Thức ăn'], ['ACCESSORY', 'Phụ kiện']];
const PET_FILTERS = [['', 'Tất cả'], ['DOG', 'Chó'], ['CAT', 'Mèo']];
const SORT_OPTIONS = [
  ['default', 'Mặc định'],
  ['price_asc', 'Giá tăng dần'],
  ['price_desc', 'Giá giảm dần'],
  ['rating_desc', 'Đánh giá cao nhất'],
  ['newest', 'Mới nhất']
];
const PRICE_PRESETS = [
  { id: 'under-100', label: 'Dưới 100k', minPrice: '', maxPrice: '99999' },
  { id: '100-300', label: '100k – 300k', minPrice: '100000', maxPrice: '300000' },
  { id: 'over-300', label: 'Trên 300k', minPrice: '300001', maxPrice: '' }
];

const allowed = (value, options) => (options.some(([code]) => code === value) ? value : '');
const validPrice = value => /^\d{1,9}$/.test(value) && Number(value) <= PRODUCT_FORM_LIMITS.priceMax;

function parsePriceRange(rawMin, rawMax) {
  const minPrice = validPrice(rawMin) ? rawMin : '';
  const maxPrice = validPrice(rawMax) ? rawMax : '';
  if (minPrice && maxPrice && Number(minPrice) > Number(maxPrice)) {
    return { minPrice: '', maxPrice: '' };
  }
  return { minPrice, maxPrice };
}

function ProductCatalogSkeleton() {
  return (
    <div className="pwc-prod-skeleton-grid" role="status" aria-live="polite" aria-label="Đang tải sản phẩm">
      <p className="pwc-visually-hidden">Đang tải sản phẩm…</p>
      {Array.from({ length: 8 }, (_, index) => (
        <div className="pwc-prod-skeleton-card" key={index} aria-hidden="true">
          <div className="pwc-prod-skeleton-media" />
          <div className="pwc-prod-skeleton-line is-short" />
          <div className="pwc-prod-skeleton-line is-title" />
          <div className="pwc-prod-skeleton-line" />
        </div>
      ))}
    </div>
  );
}

export function ProductListPage() {
  const compact = usePhoneApp();
  const { api, enabled } = useProductCart();
  const locationState = useLocation();
  const navigationType = useNavigationType();
  const [added, setAdded] = useState(null);
  const toastSequence = useRef(0);
  const onAdded = useCallback(product => setAdded({ id: ++toastSequence.current, name: product.name }), []);
  const dismissAdded = useCallback(() => setAdded(null), []);
  useEffect(() => { if (!enabled) setAdded(null); }, [enabled]);

  const [params, setParams] = useSearchParams();
  const search = (params.get('q') ?? '').slice(0, 100);
  const category = allowed(params.get('category') ?? '', CATEGORY_FILTERS);
  const petType = allowed(params.get('pet') ?? '', PET_FILTERS);
  const { minPrice, maxPrice } = parsePriceRange(params.get('minPrice'), params.get('maxPrice'));
  const inStockOnly = params.get('inStock') === 'true';
  const minRating = params.get('minRating') === '4' ? '4' : '';
  const sort = allowed(params.get('sort') ?? 'default', SORT_OPTIONS) || 'default';
  const page = /^\d{1,6}$/.test(params.get('page') ?? '') ? Math.max(1, Number(params.get('page'))) : 1;

  const [text, setText] = useState(search);
  const [minInput, setMinInput] = useState(minPrice);
  const [maxInput, setMaxInput] = useState(maxPrice);
  const [priceError, setPriceError] = useState('');
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  const searchId = useId();
  const petSelectId = useId();
  const categorySelectId = useId();
  const sortSelectId = useId();
  const minPriceId = useId();
  const maxPriceId = useId();

  const currentUrl = locationState.pathname + locationState.search;
  const restoredScrollRef = useRef(false);
  const previousPage = useRef(null);

  const update = useCallback((next, resetPage = true) => {
    setParams((current) => {
      const merged = {
        q: current.get('q') ?? '',
        category: current.get('category') ?? '',
        pet: current.get('pet') ?? '',
        minPrice: current.get('minPrice') ?? '',
        maxPrice: current.get('maxPrice') ?? '',
        inStock: current.get('inStock') ?? '',
        minRating: current.get('minRating') ?? '',
        sort: current.get('sort') ?? '',
        page: resetPage ? '' : (current.get('page') ?? ''),
        ...next
      };
      if (merged.sort === 'default') merged.sort = '';
      if (merged.page === '1') merged.page = '';
      return Object.fromEntries(Object.entries(merged).filter(([, value]) => Boolean(value)));
    }, { replace: true });
  }, [setParams]);

  useEffect(() => { setText(search); }, [search]);
  useEffect(() => { setMinInput(minPrice); setMaxInput(maxPrice); setPriceError(''); }, [minPrice, maxPrice]);

  // Debounce search text without clobbering concurrent filter updates.
  useEffect(() => {
    if (text.trim() === search) return undefined;
    const timer = setTimeout(() => setParams((current) => {
      const next = new globalThis.URLSearchParams(current);
      if (text.trim()) next.set('q', text.trim()); else next.delete('q');
      next.delete('page');
      return next;
    }, { replace: true }), 300);
    return () => clearTimeout(timer);
  }, [text, search, setParams]);

  const load = useCallback(({ signal }) => {
    const query = { search, category, petType, page };
    if (minPrice) query.minPrice = minPrice;
    if (maxPrice) query.maxPrice = maxPrice;
    if (inStockOnly) query.inStock = true;
    if (minRating) query.minRating = minRating;
    if (sort !== 'default') query.sort = sort;
    return api.listProducts(query, { signal });
  }, [api, search, category, petType, minPrice, maxPrice, inStockOnly, minRating, sort, page]);

  const resource = useApiResource(load);

  useEffect(() => {
    if (resource.status !== 'success' && resource.status !== 'empty') return;
    if (restoredScrollRef.current) return;
    const shouldRestore = navigationType === 'POP' || Boolean(locationState.state?.restoreProductScroll);
    if (!shouldRestore) return;
    try {
      const key = 'pwc:prod:scroll:' + currentUrl;
      const saved = window.sessionStorage?.getItem(key);
      if (saved && /^\d{1,6}$/.test(saved)) {
        const restore = () => {
          restoredScrollRef.current = true;
          try { window.sessionStorage?.removeItem(key); } catch { /* ignore storage errors */ }
          try { window.scrollTo?.(0, Number(saved)); } catch { /* jsdom */ }
        };
        if (window.requestAnimationFrame) {
          const frame = window.requestAnimationFrame(restore);
          return () => window.cancelAnimationFrame(frame);
        }
        restore();
      }
      restoredScrollRef.current = true;
    } catch { /* ignore storage errors */ }
  }, [resource.status, currentUrl, locationState.state?.restoreProductScroll, navigationType]);

  useLayoutEffect(() => {
    if (compact || resource.status !== 'success') {
      previousPage.current = null;
      return;
    }
    const previous = previousPage.current;
    previousPage.current = page;
    if (previous !== null && previous !== page) {
      try { window.scrollTo?.(0, 0); } catch { /* jsdom */ }
    }
  }, [compact, resource.status, page]);

  const recordScrollPosition = useCallback(() => {
    try {
      const y = Math.max(0, Math.round(window.scrollY || 0));
      window.sessionStorage?.setItem('pwc:prod:scroll:' + currentUrl, String(y));
    } catch { /* ignore storage errors */ }
  }, [currentUrl]);

  const applyPriceRange = (nextMin = minInput, nextMax = maxInput) => {
    const cleanMin = nextMin.trim();
    const cleanMax = nextMax.trim();
    if ((cleanMin && !validPrice(cleanMin)) || (cleanMax && !validPrice(cleanMax))) {
      setPriceError('Nhập giá nguyên từ 0 đến 100.000.000 đồng.');
      return;
    }
    if (cleanMin && cleanMax && Number(cleanMin) > Number(cleanMax)) {
      setPriceError('Giá tối thiểu không được lớn hơn giá tối đa.');
      return;
    }
    setPriceError('');
    update({ minPrice: cleanMin, maxPrice: cleanMax });
  };

  const resetAllFilters = () => {
    setText('');
    setMinInput('');
    setMaxInput('');
    setPriceError('');
    update({
      q: '',
      category: '',
      pet: '',
      minPrice: '',
      maxPrice: '',
      inStock: '',
      minRating: '',
      sort: ''
    });
  };

  const appliedChips = useMemo(() => {
    const chips = [];
    if (search) chips.push({ key: 'q', label: `Từ khóa: “${search}”` });
    if (category) {
      const found = CATEGORY_FILTERS.find(([code]) => code === category);
      chips.push({ key: 'category', label: `Danh mục: ${found?.[1] ?? category}` });
    }
    if (petType) {
      const found = PET_FILTERS.find(([code]) => code === petType);
      chips.push({ key: 'pet', label: `Thú cưng: ${found?.[1] ?? petType}` });
    }
    if (minPrice || maxPrice) {
      const fmt = (v) => `${Number(v).toLocaleString('vi-VN')} đ`;
      const rangeText = minPrice && maxPrice
        ? `${fmt(minPrice)} – ${fmt(maxPrice)}`
        : minPrice
          ? `Từ ${fmt(minPrice)}`
          : `Đến ${fmt(maxPrice)}`;
      chips.push({ key: 'price', label: `Giá: ${rangeText}` });
    }
    if (inStockOnly) chips.push({ key: 'inStock', label: 'Chỉ còn hàng' });
    if (minRating) chips.push({ key: 'minRating', label: 'Từ 4 sao' });
    if (sort !== 'default') {
      const found = SORT_OPTIONS.find(([code]) => code === sort);
      chips.push({ key: 'sort', label: `Sắp xếp: ${found?.[1] ?? sort}` });
    }
    return chips;
  }, [search, category, petType, minPrice, maxPrice, inStockOnly, minRating, sort]);

  const removeChip = (key) => {
    if (key === 'q') { setText(''); update({ q: '' }); }
    else if (key === 'category') update({ category: '' });
    else if (key === 'pet') update({ pet: '' });
    else if (key === 'price') { setMinInput(''); setMaxInput(''); setPriceError(''); update({ minPrice: '', maxPrice: '' }); }
    else if (key === 'inStock') update({ inStock: '' });
    else if (key === 'minRating') update({ minRating: '' });
    else if (key === 'sort') update({ sort: '' });
  };

  const hasFilters = appliedChips.length > 0;
  const activeSheetFilterCount = [
    Boolean(category),
    Boolean(petType),
    Boolean(minPrice || maxPrice),
    inStockOnly,
    Boolean(minRating),
    sort !== 'default'
  ].filter(Boolean).length;

  const totalCount = resource.meta?.page?.total ?? (Array.isArray(resource.data) ? resource.data.length : 0);
  const linkState = { mobileBack: currentUrl };

  const filterControls = (
    <div className="pwc-prod-filter-sections">
      <div className="pwc-prod-filter-group">
        <label htmlFor={petSelectId}>Đối tượng</label>
        <select
          id={petSelectId}
          className="pwc-cat-select"
          value={petType}
          onChange={(event) => update({ pet: event.target.value })}
        >
          {PET_FILTERS.map(([code, label]) => (
            <option key={code || 'all'} value={code}>{code ? label : 'Tất cả thú cưng'}</option>
          ))}
        </select>
      </div>

      <div className="pwc-prod-filter-group">
        <label htmlFor={categorySelectId}>Danh mục</label>
        <select
          id={categorySelectId}
          className="pwc-cat-select"
          value={category}
          onChange={(event) => update({ category: event.target.value })}
        >
          {CATEGORY_FILTERS.map(([code, label]) => (
            <option key={code || 'all'} value={code}>{code ? label : 'Tất cả danh mục'}</option>
          ))}
        </select>
      </div>

      <fieldset className="pwc-prod-filter-group pwc-prod-price-fieldset">
        <legend>Khoảng giá (đ)</legend>
        <div className="pwc-prod-price-inputs">
          <div>
            <label className="pwc-visually-hidden" htmlFor={minPriceId}>Giá tối thiểu</label>
            <input
              id={minPriceId}
              type="text"
              inputMode="numeric"
              placeholder="Từ"
              aria-label="Giá tối thiểu"
              value={minInput}
              onChange={(event) => setMinInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); applyPriceRange(); } }}
            />
          </div>
          <span aria-hidden="true">–</span>
          <div>
            <label className="pwc-visually-hidden" htmlFor={maxPriceId}>Giá tối đa</label>
            <input
              id={maxPriceId}
              type="text"
              inputMode="numeric"
              placeholder="Đến"
              aria-label="Giá tối đa"
              value={maxInput}
              onChange={(event) => setMaxInput(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); applyPriceRange(); } }}
            />
          </div>
        </div>
        {priceError && <p className="pwc-prod-price-error" role="alert">{priceError}</p>}
        <button type="button" className="pwc-prod-price-apply" onClick={() => applyPriceRange()}>
          Áp dụng giá
        </button>
        <div className="pwc-prod-price-presets">
          {PRICE_PRESETS.map((preset) => {
            const active = minPrice === preset.minPrice && maxPrice === preset.maxPrice;
            return (
              <button
                key={preset.id}
                type="button"
                className={active ? 'pwc-prod-preset is-active' : 'pwc-prod-preset'}
                aria-pressed={active}
                onClick={() => {
                  setMinInput(preset.minPrice);
                  setMaxInput(preset.maxPrice);
                  setPriceError('');
                  update({ minPrice: preset.minPrice, maxPrice: preset.maxPrice });
                }}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="pwc-prod-filter-group">
        <span className="pwc-prod-filter-legend">Tình trạng &amp; Đánh giá</span>
        <label className="pwc-prod-check">
          <input
            type="checkbox"
            checked={inStockOnly}
            onChange={(event) => update({ inStock: event.target.checked ? 'true' : '' })}
          />
          <span>Chỉ hiện còn hàng</span>
        </label>
        <label className="pwc-prod-check">
          <input
            type="checkbox"
            checked={minRating === '4'}
            onChange={(event) => update({ minRating: event.target.checked ? '4' : '' })}
          />
          <span>Từ 4 sao trở lên</span>
        </label>
      </div>
    </div>
  );

  return (
    <section className="pwc-cat-surface pwc-shop pwc-product-list-page" aria-labelledby="shop-title">
      <div className="pwc-cat-container">
        <header className="pwc-cat-hero">
          <h1 id="shop-title">Sản phẩm cho thú cưng</h1>
          <p className="pwc-cat-lead">
            Thức ăn và phụ kiện cho chó và mèo. Bạn có thể nhận hàng tại nhà hoặc đến lấy ở cửa hàng.
          </p>
        </header>

        <form className="pwc-prod-form" role="search" onSubmit={(event) => event.preventDefault()}>
          <div className="pwc-prod-discovery">
            <div className="pwc-prod-search-row">
              <div className="pwc-prod-search">
                <label className="pwc-visually-hidden" htmlFor={searchId}>Tìm sản phẩm</label>
                <Search className="pwc-prod-search__icon" aria-hidden="true" size={18} />
                <input
                  id={searchId}
                  className="pwc-prod-search__input"
                  type="search"
                  maxLength={100}
                  value={text}
                  autoComplete="off"
                  aria-label="Tìm sản phẩm theo tên"
                  placeholder="Tìm sản phẩm theo tên..."
                  onChange={(event) => setText(event.target.value)}
                />
                {text && (
                  <button
                    type="button"
                    className="pwc-prod-search__clear"
                    aria-label="Xóa từ khóa"
                    title="Xóa từ khóa"
                    onClick={() => { setText(''); update({ q: '' }); }}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>

              {compact && (
                <button
                  type="button"
                  className={activeSheetFilterCount > 0 ? 'pwc-prod-filter-trigger has-active' : 'pwc-prod-filter-trigger'}
                  aria-label={activeSheetFilterCount > 0 ? `Bộ lọc (${activeSheetFilterCount})` : 'Bộ lọc'}
                  onClick={() => setFilterSheetOpen(true)}
                >
                  <SlidersHorizontal size={18} aria-hidden="true" />
                  {activeSheetFilterCount > 0 && (
                    <span className="pwc-prod-filter-badge" aria-hidden="true">{activeSheetFilterCount}</span>
                  )}
                </button>
              )}
            </div>

            <div className="pwc-prod-chips" role="group" aria-label="Danh mục sản phẩm">
              {CATEGORY_FILTERS.map(([code, label]) => {
                const active = category === code;
                return (
                  <button
                    key={code || 'all'}
                    type="button"
                    className={active ? 'pwc-prod-chip is-active' : 'pwc-prod-chip'}
                    aria-pressed={active}
                    onClick={() => update({ category: code })}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={compact ? 'pwc-prod-workspace is-compact' : 'pwc-prod-workspace'}>
            {!compact && (
              <aside className="pwc-prod-sidebar" aria-label="Bộ lọc sản phẩm">
                <div className="pwc-prod-sidebar__head">
                  <h2>Bộ lọc</h2>
                  {hasFilters && (
                    <button type="button" className="pwc-clear-filters" onClick={resetAllFilters}>
                      Xóa bộ lọc
                    </button>
                  )}
                </div>
                {filterControls}
              </aside>
            )}

            <div className="pwc-prod-results">
              {(resource.status === 'success' || resource.status === 'empty') && (
                <div className="pwc-prod-toolbar">
                  <p className="pwc-prod-count" aria-live="polite">
                    {totalCount.toLocaleString('vi-VN')} sản phẩm
                  </p>
                  <div className="pwc-prod-sort">
                    <label htmlFor={sortSelectId}>Sắp xếp</label>
                    <select
                      id={sortSelectId}
                      className="pwc-cat-select"
                      value={sort}
                      onChange={(event) => update({ sort: event.target.value })}
                    >
                      {SORT_OPTIONS.map(([code, label]) => (
                        <option key={code} value={code}>{label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {appliedChips.length > 0 && (
                <div className="pwc-prod-applied" aria-label="Bộ lọc đang áp dụng">
                  {appliedChips.map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      className="pwc-prod-applied__chip"
                      aria-label={`Bỏ lọc ${chip.label}`}
                      onClick={() => removeChip(chip.key)}
                    >
                      <span>{chip.label}</span>
                      <X size={14} aria-hidden="true" />
                    </button>
                  ))}
                  {compact && (
                    <button type="button" className="pwc-clear-filters" onClick={resetAllFilters}>
                      Xóa bộ lọc
                    </button>
                  )}
                </div>
              )}

              {resource.status === 'loading' && <ProductCatalogSkeleton />}
              {resource.status === 'error' && (
                <Notice
                  state="error"
                  title="Chưa tải được sản phẩm"
                  action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
                >
                  Vui lòng thử lại sau ít phút.
                </Notice>
              )}
              {resource.status === 'empty' && (
                <Notice
                  state="empty"
                  title={productMessage('MSG97')}
                  action={hasFilters ? <Button variant="secondary" onClick={resetAllFilters}>Xóa bộ lọc</Button> : undefined}
                >
                  {hasFilters ? 'Thử thay đổi từ khóa hoặc bỏ bớt bộ lọc đang chọn.' : undefined}
                </Notice>
              )}
              {resource.status === 'success' && (
                <div className="pwc-shop-grid">
                  {resource.data.map((product, index) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      priority={index < 4}
                      linkState={linkState}
                      onNavigate={recordScrollPosition}
                      onAddStart={dismissAdded}
                      onAdded={onAdded}
                    />
                  ))}
                </div>
              )}

              {(resource.status === 'success' || resource.status === 'empty') && resource.meta?.page && (
                <Pagination
                  {...resource.meta.page}
                  itemLabel="sản phẩm"
                  onPageChange={(next) => update({ page: String(next) }, false)}
                />
              )}
            </div>
          </div>

          {compact && (
            <Dialog
              open={filterSheetOpen}
              onClose={() => setFilterSheetOpen(false)}
              title="Bộ lọc sản phẩm"
              closeLabel="Đóng"
              className="pwc-prod-filter-dialog"
              footer={
                <div className="pwc-prod-dialog-actions">
                  {hasFilters && (
                    <Button variant="secondary" onClick={resetAllFilters}>
                      Xóa bộ lọc
                    </Button>
                  )}
                  <Button onClick={() => setFilterSheetOpen(false)}>
                    Xem kết quả ({totalCount})
                  </Button>
                </div>
              }
            >
              {filterControls}
            </Dialog>
          )}
        </form>
      </div>

      {enabled && added && (
        <div className="pwc-product-list-toast">
          <Toast
            key={added.id}
            onClose={dismissAdded}
            message={
              <span className="pwc-product-list-toast__content">
                <CheckCircle size={22} aria-hidden="true" />
                <span>
                  <strong>{productMessage('MSG99')}</strong>
                  <span className="pwc-product-list-toast__name">{added.name}</span>
                  <Button as={Link} to="/customer/cart" variant="secondary" className="pwc-product-list-toast__cart">
                    Xem giỏ hàng
                  </Button>
                </span>
              </span>
            }
          />
        </div>
      )}
    </section>
  );
}
