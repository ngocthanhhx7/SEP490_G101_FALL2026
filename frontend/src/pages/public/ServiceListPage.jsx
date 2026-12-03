import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigationType, useSearchParams } from 'react-router-dom';
import { SlidersHorizontal } from 'lucide-react';
import { Pagination } from '../../components/ui/index.js';
import {
  AppliedFilterChips,
  BookingMethodSelector,
  CategoryChips,
  DesktopFilterSidebar,
  DesktopServiceCard,
  LOCATION_OPTIONS,
  MobileFilterSheet,
  MobileServiceCard,
  SORT_OPTIONS,
  SPECIES_OPTIONS,
  ServiceSearch,
  buildAppliedFilters,
  extractCatalogCategories,
  filterAndSortServices
} from '../../components/public/service-catalog/index.js';
import '../../components/public/service-catalog/service-catalog-components.css';
import { useApiResource } from '../../hooks/useApiResource.js';
import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { loadPublicCatalog } from '../../services/public-catalog-api.js';
import { apiErrorFeedback } from '../../utils/api-error-feedback.js';
import './service-catalog.css';

const DESKTOP_PAGE_SIZE = 12;
const MOBILE_PAGE_STEP = 6;

const validSpecies = new Set(SPECIES_OPTIONS.map((item) => item.value));
const validLocations = new Set(LOCATION_OPTIONS.map((item) => item.value));
const validSorts = new Set(SORT_OPTIONS.map((item) => item.value));

function parsePositiveInt(value, fallback) {
  if (!/^[1-9]\d{0,4}$/.test(value ?? '')) return fallback;
  return Number(value);
}

function ServiceCatalogSkeleton({ compact }) {
  const count = compact ? 4 : 6;
  return (
    <section
      className={compact ? 'pwc-svc-mobile-list' : 'pwc-svc-grid'}
      role="status"
      aria-live="polite"
      aria-label="Đang tải danh mục dịch vụ"
    >
      <p className="pwc-visually-hidden">Đang tải thông tin dịch vụ…</p>
      {Array.from({ length: count }, (_, index) =>
        compact ? (
          <div className="pwc-svc-skeleton pwc-svc-skeleton--mobile" key={index} aria-hidden="true">
            <div className="pwc-svc-skeleton__thumb" />
            <div className="pwc-svc-skeleton__lines">
              <div className="pwc-svc-skeleton__bar pwc-svc-skeleton__bar--short" />
              <div className="pwc-svc-skeleton__bar pwc-svc-skeleton__bar--title" />
              <div className="pwc-svc-skeleton__bar" />
            </div>
          </div>
        ) : (
          <div className="pwc-svc-skeleton pwc-svc-skeleton--desktop" key={index} aria-hidden="true">
            <div className="pwc-svc-skeleton__media" />
            <div className="pwc-svc-skeleton__body">
              <div className="pwc-svc-skeleton__bar pwc-svc-skeleton__bar--title" />
              <div className="pwc-svc-skeleton__bar pwc-svc-skeleton__bar--short" />
              <div className="pwc-svc-skeleton__bar" />
            </div>
          </div>
        )
      )}
    </section>
  );
}

function ServiceCatalogState({ resource }) {
  if (resource.status === 'loading') return null;

  if (resource.status === 'pending') {
    return (
      <div className="pwc-svc-state" role="status">
        <h3>Thông tin đang được xác nhận</h3>
        <p>Danh mục dịch vụ đang được cập nhật, vui lòng thử lại sau ít phút.</p>
        <div className="pwc-svc-state__actions">
          <button type="button" className="pwc-svc-cta pwc-svc-cta--secondary" onClick={resource.retry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  if (resource.status === 'forbidden') {
    return (
      <div className="pwc-svc-state" role="alert">
        <h3>Chưa thể truy cập danh mục</h3>
        <p>Bạn chưa thể xem thông tin này. Vui lòng thử lại.</p>
        <div className="pwc-svc-state__actions">
          <button type="button" className="pwc-svc-cta pwc-svc-cta--secondary" onClick={resource.retry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  if (resource.status === 'error') {
    return (
      <div className="pwc-svc-state" role="alert">
        <h3>Chưa tải được danh mục dịch vụ</h3>
        <p>
          {apiErrorFeedback(
            {
              code: resource.code,
              status: resource.httpStatus,
              retryAfterSeconds: resource.retryAfterSeconds
            },
            'Chưa tải được thông tin. Vui lòng kiểm tra kết nối rồi thử lại.'
          )}
        </p>
        <div className="pwc-svc-state__actions">
          <button type="button" className="pwc-svc-cta pwc-svc-cta--primary" onClick={resource.retry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pwc-svc-state" role="status">
      <h3>Chưa có dịch vụ được công bố</h3>
      <p>Danh mục sẽ hiển thị tại đây khi có dịch vụ công khai.</p>
      <div className="pwc-svc-state__actions">
        <Link className="pwc-svc-cta pwc-svc-cta--secondary" to="/">
          Về trang chủ
        </Link>
        <Link className="pwc-svc-cta pwc-svc-cta--primary" to="/contact">
          Liên hệ PawWorld
        </Link>
      </div>
    </div>
  );
}

export function ServiceListPage({ loadCatalog = loadPublicCatalog }) {
  const compact = usePhoneApp();
  const catalog = useApiResource(loadCatalog);
  const locationState = useLocation();
  const navigationType = useNavigationType();
  const [params, setParams] = useSearchParams();
  const sortId = useId();

  const query = (params.get('q') ?? '').slice(0, 120);
  const rawSpecies = params.get('species') ?? 'ALL';
  const species = validSpecies.has(rawSpecies) ? rawSpecies : 'ALL';
  const category = (params.get('category') ?? 'ALL').slice(0, 80) || 'ALL';
  const rawLocation = params.get('location') ?? 'ALL';
  const location = validLocations.has(rawLocation) ? rawLocation : 'ALL';
  const rawSort = params.get('sort') ?? 'DEFAULT';
  const sort = validSorts.has(rawSort) ? rawSort : 'DEFAULT';
  const page = parsePositiveInt(params.get('page'), 1);
  const shown = Math.max(MOBILE_PAGE_STEP, parsePositiveInt(params.get('shown'), MOBILE_PAGE_STEP));

  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [methodSelection, setMethodSelection] = useState(null);
  const previousPage = useRef(null);
  const currentUrl = locationState.pathname + locationState.search;
  const restoredScrollRef = useRef(false);

  useEffect(() => {
    if (catalog.status !== 'success' || restoredScrollRef.current) return;
    const shouldRestore =
      navigationType === 'POP' || Boolean(locationState.state?.restoreServiceScroll);
    if (!shouldRestore) return;
    try {
      const key = 'pwc:svc:scroll:' + currentUrl;
      const saved = window.sessionStorage?.getItem(key);
      if (saved && /^\d{1,6}$/.test(saved)) {
        const restore = () => {
          restoredScrollRef.current = true;
          try {
            window.sessionStorage?.removeItem(key);
          } catch {
            /* Storage restrictions must not prevent restoring the position. */
          }
          window.scrollTo(0, Number(saved));
        };
        if (window.requestAnimationFrame) {
          const frame = window.requestAnimationFrame(restore);
          return () => window.cancelAnimationFrame(frame);
        }
        restore();
      }
      restoredScrollRef.current = true;
    } catch {
      /* Ignore storage access restrictions. */
    }
  }, [catalog.status, currentUrl, locationState.state?.restoreServiceScroll, navigationType]);

  const recordScrollPosition = () => {
    try {
      const y = Math.max(0, Math.round(window.scrollY || 0));
      window.sessionStorage?.setItem('pwc:svc:scroll:' + currentUrl, String(y));
    } catch {
      /* Ignore storage access restrictions. */
    }
  };

  const updateParams = (updates, resetPaging = true) => {
    setParams(
      (previous) => {
        const next = new globalThis.URLSearchParams(previous);
        const apply = (key, value, defaultValue) => {
          if (value === undefined) return;
          if (!value || value === defaultValue) next.delete(key);
          else next.set(key, String(value));
        };
        apply('q', updates.q, '');
        apply('species', updates.species, 'ALL');
        apply('category', updates.category, 'ALL');
        apply('location', updates.location, 'ALL');
        apply('sort', updates.sort, 'DEFAULT');
        if (resetPaging) {
          next.delete('page');
          next.delete('shown');
        } else {
          if (updates.page !== undefined) {
            if (updates.page <= 1) next.delete('page');
            else next.set('page', String(updates.page));
          }
          if (updates.shown !== undefined) {
            if (updates.shown <= MOBILE_PAGE_STEP) next.delete('shown');
            else next.set('shown', String(updates.shown));
          }
        }
        return next;
      },
      { replace: true }
    );
  };

  const resetFilters = () => {
    updateParams({ q: '', species: 'ALL', category: 'ALL', location: 'ALL', sort: 'DEFAULT' }, true);
  };

  const removeFilter = (key) => {
    if (key === 'q') updateParams({ q: '' }, true);
    if (key === 'species') updateParams({ species: 'ALL' }, true);
    if (key === 'category') updateParams({ category: 'ALL' }, true);
    if (key === 'location') updateParams({ location: 'ALL' }, true);
    if (key === 'sort') updateParams({ sort: 'DEFAULT' }, true);
  };

  const services = useMemo(() => catalog.data?.services || [], [catalog.data?.services]);
  const categories = useMemo(() => extractCatalogCategories(services), [services]);
  const effectiveCategory =
    catalog.status === 'success' && category !== 'ALL' && !categories.includes(category)
      ? 'ALL'
      : category;

  const filtered = useMemo(
    () =>
      filterAndSortServices(services, {
        query,
        species,
        category: effectiveCategory,
        location,
        sort
      }),
    [services, query, species, effectiveCategory, location, sort]
  );

  const appliedFilters = useMemo(
    () =>
      buildAppliedFilters({
        query,
        species,
        category: effectiveCategory,
        location,
        sort
      }),
    [query, species, effectiveCategory, location, sort]
  );

  const hasFilters = appliedFilters.length > 0;
  const activeSheetFilterCount = [
    species !== 'ALL',
    effectiveCategory !== 'ALL',
    location !== 'ALL',
    sort !== 'DEFAULT'
  ].filter(Boolean).length;

  const totalPages = Math.max(1, Math.ceil(filtered.length / DESKTOP_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const desktopSlice = filtered.slice(
    (safePage - 1) * DESKTOP_PAGE_SIZE,
    safePage * DESKTOP_PAGE_SIZE
  );
  const mobileSlice = filtered.slice(0, shown);
  const remainingMobile = Math.max(0, filtered.length - mobileSlice.length);

  const linkState = { mobileBack: currentUrl };

  const openMethodSelector = (service, actions) => {
    setMethodSelection({ service, actions });
  };

  const isCatalogReady = catalog.status === 'success';
  const isCatalogAvailable = Boolean(catalog.data?.available);
  const hasPublishedServices = isCatalogReady && isCatalogAvailable && services.length > 0;

  useLayoutEffect(() => {
    if (compact || !isCatalogReady || !isCatalogAvailable) {
      previousPage.current = null;
      return;
    }
    const previous = previousPage.current;
    previousPage.current = safePage;
    // Only scroll for a different rendered page, not the initial load or a
    // redundant click on the current page. Back navigation can restore its position.
    if (previous !== null && previous !== safePage) window.scrollTo(0, 0);
  }, [compact, isCatalogReady, isCatalogAvailable, safePage]);

  const renderResultsArea = () => {
    if (catalog.status === 'loading') {
      return <ServiceCatalogSkeleton compact={compact} />;
    }
    if (!isCatalogReady) {
      return <ServiceCatalogState resource={catalog} />;
    }
    if (!isCatalogAvailable) {
      return (
        <div className="pwc-svc-state" role="status">
          <h3>Danh mục đang được cập nhật</h3>
          <p>Vui lòng quay lại sau để xem các dịch vụ hiện hành.</p>
          <div className="pwc-svc-state__actions">
            <Link className="pwc-svc-cta pwc-svc-cta--secondary" to="/">
              Về trang chủ
            </Link>
            <Link className="pwc-svc-cta pwc-svc-cta--primary" to="/contact">
              Liên hệ PawWorld
            </Link>
          </div>
        </div>
      );
    }
    if (services.length === 0) {
      return <ServiceCatalogState resource={catalog} />;
    }
    if (filtered.length === 0) {
      return (
        <div className="pwc-svc-state" role="status">
          <h3>Không tìm thấy dịch vụ phù hợp</h3>
          <p>Hãy thử đổi từ khóa tìm kiếm hoặc xóa bớt bộ lọc đang áp dụng.</p>
          {hasFilters && (
            <div className="pwc-svc-state__actions">
              <button
                type="button"
                className="pwc-svc-cta pwc-svc-cta--primary"
                onClick={resetFilters}
              >
                Xóa bộ lọc
              </button>
            </div>
          )}
        </div>
      );
    }

    if (compact) {
      return (
        <>
          <div className="pwc-svc-mobile-list">
            {mobileSlice.map((service) => (
              <MobileServiceCard
                key={service.id}
                service={service}
                linkState={linkState}
                onNavigate={recordScrollPosition}
                activeMethodServiceId={methodSelection?.service?.id}
                onOpenMethods={openMethodSelector}
              />
            ))}
          </div>
          {remainingMobile > 0 && (
            <div className="pwc-svc-load-more-wrap">
              <button
                type="button"
                className="pwc-svc-load-more"
                onClick={() => updateParams({ shown: shown + MOBILE_PAGE_STEP }, false)}
              >
                Xem thêm dịch vụ (còn {remainingMobile})
              </button>
            </div>
          )}
        </>
      );
    }

    return (
      <>
        <div className="pwc-svc-grid">
          {desktopSlice.map((service) => (
            <DesktopServiceCard
              key={service.id}
              service={service}
              linkState={linkState}
              onNavigate={recordScrollPosition}
              activeMethodServiceId={methodSelection?.service?.id}
              onOpenMethods={openMethodSelector}
            />
          ))}
        </div>
        <Pagination
          page={safePage}
          limit={DESKTOP_PAGE_SIZE}
          total={filtered.length}
          itemLabel="dịch vụ"
          onPageChange={(nextPage) => updateParams({ page: nextPage }, false)}
        />
      </>
    );
  };

  return (
    <div
      className={
        compact
          ? 'pwc-svc-page pwc-svc-page--mobile'
          : 'pwc-svc-page pwc-svc-page--desktop'
      }
    >
      <div className={compact ? undefined : 'pwc-svc-container'}>
        {!compact && (
          <nav className="pwc-svc-breadcrumb" aria-label="Đường dẫn">
            <Link to="/">Trang chủ</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Dịch vụ</span>
          </nav>
        )}

        <header className={compact ? undefined : 'pwc-svc-hero'}>
          <h1 id="pwc-service-list-title" data-duplicate-title>
            Dịch vụ chăm sóc thú cưng
          </h1>
          <p className={compact ? 'pwc-svc-mobile-lead' : 'pwc-svc-lead'}>
            {compact
              ? 'Tìm dịch vụ phù hợp với thú cưng của bạn.'
              : 'Tìm dịch vụ phù hợp với nhu cầu chăm sóc của bé. Giá hiển thị là giá cơ bản theo đơn vị của từng dịch vụ.'}
          </p>
        </header>

        {compact ? (
          <>
            <div className="pwc-svc-mobile-bar">
              <ServiceSearch
                value={query}
                compact
                placeholder="Tìm dịch vụ..."
                onChange={(val) => updateParams({ q: val }, true)}
                onClear={() => updateParams({ q: '' }, true)}
              />
              <button
                type="button"
                className={
                  activeSheetFilterCount > 0
                    ? 'pwc-svc-filter-trigger has-active'
                    : 'pwc-svc-filter-trigger'
                }
                aria-label={
                  activeSheetFilterCount > 0
                    ? `Bộ lọc (${activeSheetFilterCount})`
                    : 'Bộ lọc'
                }
                onClick={() => setFilterSheetOpen(true)}
              >
                <SlidersHorizontal size={18} aria-hidden="true" />
                {activeSheetFilterCount > 0 && (
                  <span className="pwc-svc-filter-badge" aria-hidden="true">
                    {activeSheetFilterCount}
                  </span>
                )}
              </button>
            </div>

            {categories.length > 0 && (
              <CategoryChips
                categories={categories}
                selected={effectiveCategory}
                onSelect={(val) => updateParams({ category: val }, true)}
              />
            )}

            {hasPublishedServices && (
              <div className="pwc-svc-toolbar pwc-svc-toolbar--mobile">
                <p className="pwc-svc-count" role="status">
                  {filtered.length} dịch vụ
                </p>
                <div className="pwc-svc-sort pwc-svc-sort--mobile">
                  <label htmlFor={sortId}>Sắp xếp</label>
                  <select
                    id={sortId}
                    value={sort}
                    onChange={(event) => updateParams({ sort: event.target.value }, true)}
                  >
                    {SORT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <AppliedFilterChips
              items={appliedFilters}
              onRemove={removeFilter}
              onReset={resetFilters}
            />

            {renderResultsArea()}

            <MobileFilterSheet
              open={filterSheetOpen}
              onClose={() => setFilterSheetOpen(false)}
              species={species}
              category={effectiveCategory}
              location={location}
              sort={sort}
              categories={categories}
              showSort={hasPublishedServices}
              hasFilters={hasFilters}
              resultCount={filtered.length}
              onSpeciesChange={(val) => updateParams({ species: val }, true)}
              onCategoryChange={(val) => updateParams({ category: val }, true)}
              onLocationChange={(val) => updateParams({ location: val }, true)}
              onSortChange={(val) => updateParams({ sort: val }, true)}
              onReset={resetFilters}
            />
          </>
        ) : (
          <>
            <div className="pwc-svc-discovery">
              <ServiceSearch
                value={query}
                placeholder="Tìm dịch vụ cho thú cưng..."
                onChange={(val) => updateParams({ q: val }, true)}
                onClear={() => updateParams({ q: '' }, true)}
              />
              {categories.length > 0 && (
                <CategoryChips
                  categories={categories}
                  selected={effectiveCategory}
                  onSelect={(val) => updateParams({ category: val }, true)}
                />
              )}
            </div>

            <div className="pwc-svc-workspace">
              <DesktopFilterSidebar
                species={species}
                location={location}
                hasFilters={hasFilters}
                onSpeciesChange={(val) => updateParams({ species: val }, true)}
                onLocationChange={(val) => updateParams({ location: val }, true)}
                onReset={resetFilters}
              />

              <div className="pwc-svc-results">
                {hasPublishedServices && (
                  <div className="pwc-svc-toolbar">
                    <p className="pwc-svc-count" role="status">
                      {filtered.length} dịch vụ
                    </p>
                    <div className="pwc-svc-sort">
                      <label htmlFor={sortId}>Sắp xếp</label>
                      <select
                        id={sortId}
                        value={sort}
                        onChange={(event) => updateParams({ sort: event.target.value }, true)}
                      >
                        {SORT_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <AppliedFilterChips
                  items={appliedFilters}
                  onRemove={removeFilter}
                  onReset={resetFilters}
                />

                {renderResultsArea()}
              </div>
            </div>
          </>
        )}

        <section
          className={compact ? 'pwc-svc-help pwc-svc-help--mobile' : 'pwc-svc-help'}
          aria-labelledby="pwc-svc-help-title"
        >
          <div className="pwc-svc-help__copy">
            <h2 id="pwc-svc-help-title">Bạn cần tìm dịch vụ phù hợp?</h2>
            <p>
              Kiểm tra khu vực phục vụ hoặc gửi lời nhắn để được hỗ trợ về nhu cầu của bé.
            </p>
          </div>
          <div className="pwc-svc-help__actions">
            <Link className="pwc-svc-help__btn pwc-svc-help__btn--secondary" to="/service-areas">
              Khu vực phục vụ
            </Link>
            <Link className="pwc-svc-help__btn pwc-svc-help__btn--primary" to="/contact">
              Liên hệ PawWorld
            </Link>
          </div>
        </section>

        {isCatalogAvailable && (
          <p className="pwc-svc-credits">
            <a href="/assets/services/credits.html">Nguồn ảnh dịch vụ</a>
          </p>
        )}
      </div>

      <BookingMethodSelector
        open={Boolean(methodSelection)}
        service={methodSelection?.service}
        actions={methodSelection?.actions}
        compact={compact}
        linkState={linkState}
        onNavigate={recordScrollPosition}
        onClose={() => setMethodSelection(null)}
      />
    </div>
  );
}
