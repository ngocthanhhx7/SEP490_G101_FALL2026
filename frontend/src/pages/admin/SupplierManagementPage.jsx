import { useCallback, useEffect, useRef, useState } from 'react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { Button, Dialog, Notice, Pagination, Toast } from '../../components/ui/index.js';
import { ProductPicker } from '../../components/product/ProductPicker.jsx';
import {
  SUPPLIER_FORM_LIMITS, SUPPLIER_MANAGEMENT_TEXT as TEXT, SUPPLIER_PHONE_INPUT_MAX_LENGTH, SUPPLIER_STATUS_LABELS, SUPPLIER_TABS
} from '../../constants/supplier-management.js';
import { PRODUCT_PAGE_SIZE } from '../../constants/product-management.js';
import { isUncertainOutcome, productErrorText, productMessage } from '../../utils/product-format.js';
import {
  formatSupplierPhone, parseSupplierEmailInput, parseSupplierPhoneInput, stripSupplierInvisibleChars, validateSupplierForm
} from '../../utils/supplier-validation.js';
import '../../components/product/product-shop.css';
import './product-management.css';
import './supplier-management.css';

const LIMIT_OF = { name: SUPPLIER_FORM_LIMITS.nameMax, contactName: SUPPLIER_FORM_LIMITS.contactNameMax };
const NARROW_LAYOUT_QUERY = '(max-width: 74.999rem)';

// The text for a field the API or the form rejected. MSG125 is shown once, under the phone number, for both fields.
function reasonText(field, reason) {
  if (reason === 'CONTACT_REQUIRED') return field === 'phone' ? productMessage('MSG125') : undefined;
  if (field === 'phone') return TEXT.invalidPhone;
  if (field === 'email') return productMessage('MSG02');
  if (field === 'productIds') return reason === 'TOO_MANY' ? TEXT.tooManyProducts : TEXT.productNotFound;
  if (field === 'name' && reason === 'DUPLICATE') return productMessage('MSG116');
  if (reason === 'TOO_LONG') return `Tối đa ${LIMIT_OF[field]} ký tự.`;
  if (reason === 'INVALID') return TEXT.invalidControlChars;
  return productMessage('MSG01');
}

function failureText(error) {
  if (error?.code === 'CSRF_NOT_READY') return 'Chưa xác minh lại phiên đăng nhập. Hãy thử lại ở thông báo phía trên trước khi lưu.';
  if (error?.code === 'FORBIDDEN') return TEXT.noPermission;
  if (error?.code === 'RESOURCE_NOT_FOUND') return TEXT.notFound;
  if (error?.code === 'PRODUCT_NOT_FOUND') return TEXT.productNotFound;
  if (error?.code === 'SUPPLIER_STATE_CONFLICT') return TEXT.stateConflict;
  return productErrorText(error);
}

function Field({ id, label, error, children }) {
  return <div className="pwc-pm-field">
    <label className="pwc-shop-label" htmlFor={id}>{label}</label>
    {children}
    {error && <p className="pwc-pm-field-error" id={`${id}-error`}>{error}</p>}
  </div>;
}

const initialValues = (supplier) => ({
  name: supplier?.name ?? '', contactName: supplier?.contactName ?? '', phone: supplier?.phone ? formatSupplierPhone(supplier.phone) : '',
  email: supplier?.email ?? '', products: supplier?.products ?? []
});
const sameProducts = (a, b) => a.length === b.length && a.every((product, index) => product.id === b[index].id);

// Create and edit share one form. The backend owns the name check, the contact rule and the status.
function SupplierForm({ supplier, api, productApi, onSaved, onStopped, onResumed, onReload, onRefresh, onClose,
  onDirtyChange, focusToken, sessionRevalidation, sessionRecoveryKey }) {
  const creating = !supplier;
  const sessionUnavailable = sessionRevalidation === 'checking' || sessionRevalidation === 'error';
  const [values, setValues] = useState(() => initialValues(supplier));
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const lock = useRef(false);
  const panelRef = useRef(null);
  const nameInputRef = useRef(null);
  const start = initialValues(supplier);
  const dirty = values.name !== start.name || values.contactName !== start.contactName || values.phone !== start.phone
    || values.email !== start.email || !sameProducts(values.products, start.products);
  const change = (field) => (event) => setValues((current) => ({ ...current, [field]: event.target.value }));
  const errorOf = (field) => (errors[field] ? reasonText(field, errors[field]) : undefined);
  const errorIdOf = (field) => {
    if (errorOf(field)) return `supplier-${field}-error`;
    if (field === 'email' && errors.email === 'CONTACT_REQUIRED' && errorOf('phone')) return 'supplier-phone-error';
    return undefined;
  };
  const invalidProps = (field) => {
    if (!errors[field]) return {};
    const describedBy = errorIdOf(field);
    return describedBy ? { 'aria-invalid': true, 'aria-describedby': describedBy } : { 'aria-invalid': true };
  };

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => {
    onDirtyChange?.(false);
  }, [onDirtyChange]);

  useEffect(() => {
    if (!focusToken) return;
    const isNarrow = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia(NARROW_LAYOUT_QUERY).matches;
    if (!isNarrow) return;
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    nameInputRef.current?.focus?.({ preventScroll: true });
  }, [focusToken]);

  // Runs one call at a time; resolves to nothing, putting the reason on the form when the call fails.
  async function run(operation, done) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setFailure(null); setConfirmStop(false);
    try {
      done(await operation());
    } catch (error) {
      if (error?.code === 'VALIDATION_FAILED' && error.fields) setErrors(error.fields);
      else if (error?.code === 'SUPPLIER_NAME_TAKEN') setErrors({ name: 'DUPLICATE' });
      else if (error?.code === 'VERSION_CONFLICT') setFailure({ text: TEXT.versionConflict, reload: true });
      else if (error?.code === 'SUPPLIER_STATE_CONFLICT') setFailure({ text: TEXT.stateConflict, reload: true });
      else {
        setFailure({ text: failureText(error) });
        // The answer may have been lost: show what the backend now holds.
        if (isUncertainOutcome(error)) onRefresh();
      }
    } finally { lock.current = false; setBusy(false); }
  }

  function submit(event) {
    event.preventDefault();
    if (lock.current || sessionUnavailable) return;
    const found = validateSupplierForm(values);
    setErrors(found); setFailure(null);
    if (Object.keys(found).length > 0) return;
    const fields = {
      name: stripSupplierInvisibleChars(values.name),
      contactName: stripSupplierInvisibleChars(values.contactName),
      phone: parseSupplierPhoneInput(values.phone).value,
      email: parseSupplierEmailInput(values.email).value,
      productIds: values.products.map((product) => product.id)
    };
    run(() => (creating ? api.createSupplier(fields) : api.updateSupplier(supplier.id, { version: supplier.version, ...fields })),
      (saved) => onSaved(saved, { created: creating }));
  }

  return <aside ref={panelRef} className="pwc-shop-panel pwc-pm-form pwc-sm-form" aria-label={creating ? 'Thêm nhà cung cấp' : 'Sửa nhà cung cấp'}>
    <div className="pwc-pm-form-header">
      <h2>{creating ? 'Thêm nhà cung cấp' : 'Sửa nhà cung cấp'}</h2>
      <Button variant="ghost" onClick={onClose}>Đóng</Button>
    </div>
    <form onSubmit={submit} noValidate>
      <Field id="supplier-name" label="Tên nhà cung cấp" error={errorOf('name')}>
        <input ref={nameInputRef} id="supplier-name" className="pwc-shop-field" value={values.name} maxLength={SUPPLIER_FORM_LIMITS.nameMax} autoComplete="off"
          onChange={change('name')} {...invalidProps('name')} />
      </Field>
      <Field id="supplier-contactName" label="Người liên hệ" error={errorOf('contactName')}>
        <input id="supplier-contactName" className="pwc-shop-field" value={values.contactName} maxLength={SUPPLIER_FORM_LIMITS.contactNameMax}
          autoComplete="off" onChange={change('contactName')} {...invalidProps('contactName')} />
      </Field>
      <Field id="supplier-phone" label="Số điện thoại" error={errorOf('phone')}>
        <input id="supplier-phone" className="pwc-shop-field" inputMode="tel" autoComplete="off" value={values.phone}
          maxLength={SUPPLIER_PHONE_INPUT_MAX_LENGTH} onChange={change('phone')} {...invalidProps('phone')} />
      </Field>
      <Field id="supplier-email" label="Email" error={errorOf('email')}>
        <input id="supplier-email" className="pwc-shop-field" type="email" autoComplete="off" value={values.email}
          maxLength={SUPPLIER_FORM_LIMITS.emailMax} onChange={change('email')} {...invalidProps('email')} />
      </Field>
      <div className="pwc-pm-field">
        <span className="pwc-shop-label">Sản phẩm cung cấp</span>
        <ProductPicker productApi={productApi} selected={values.products} max={SUPPLIER_FORM_LIMITS.productsMax}
          disabled={busy || sessionUnavailable} refreshKey={sessionRecoveryKey}
          onChange={(products) => setValues((current) => ({ ...current, products }))} />
        {errors.productIds && <p className="pwc-pm-field-error">{errorOf('productIds')}</p>}
      </div>
      {failure && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{failure.text}
        {failure.reload && <> <button type="button" className="pwc-shop-link-button" onClick={onReload}>Tải lại</button></>}</p>}
      <button type="submit" className="pwc-shop-primary-button" disabled={busy || sessionUnavailable}>{creating ? 'Lưu nhà cung cấp' : 'Lưu thay đổi'}</button>
    </form>
    {!creating && supplier.status === 'ACTIVE' && <>
      <button type="button" className="pwc-shop-outline-button pwc-pm-status" disabled={busy || dirty || sessionUnavailable} onClick={() => setConfirmStop(true)}>Ngừng hợp tác</button>
      {dirty && <p className="pwc-shop-hint">{TEXT.saveFirst}</p>}
    </>}
    {!creating && supplier.status === 'STOPPED' && <>
      <button type="button" className="pwc-shop-outline-button pwc-pm-status" disabled={busy || dirty || sessionUnavailable}
        onClick={() => run(() => api.resumeSupplier(supplier.id, supplier.version), onResumed)}>Hợp tác lại</button>
      {dirty && <p className="pwc-shop-hint">{TEXT.saveFirst}</p>}
    </>}
    {confirmStop && <Dialog open onClose={() => setConfirmStop(false)} title="Ngừng hợp tác" intent="destructive"
      description={productMessage('MSG118', { supplier: supplier.name })}
      footer={<>
        <Button variant="secondary" onClick={() => setConfirmStop(false)}>Không ngừng</Button>
        <Button variant="danger" onClick={() => run(() => api.stopSupplier(supplier.id, supplier.version), onStopped)}>Ngừng hợp tác</Button>
      </>} />}
  </aside>;
}

// Supplier Management for Admin. The backend owns the rules; this page only asks for them and shows its answer.
export function SupplierManagementPage({ api, productApi, sessionRevalidation = 'idle' }) {
  const [tab, setTab] = useState('ACTIVE');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState(null);
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState(null);
  const [toast, setToast] = useState(null);
  const [formDirty, setFormDirty] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);
  const [lastCounts, setLastCounts] = useState(null);
  const [sessionRecoveryKey, setSessionRecoveryKey] = useState(0);
  const formRevisionRef = useRef(0);
  const previousRevalidation = useRef(sessionRevalidation);

  const load = useCallback(async ({ signal }) => {
    const result = await api.listSuppliers({ status: tab, page, limit: PRODUCT_PAGE_SIZE }, { signal });
    return { ...result, meta: { ...result.meta, tab } };
  }, [api, tab, page]);
  const resource = useApiResource(load, { keepPreviousData: true });
  const refreshing = Boolean(resource.refreshing);
  const switchingTab = Boolean(resource.meta?.tab && resource.meta.tab !== tab);
  const showLoadingNotice = resource.status === 'loading' || switchingTab;
  const sameTabRefreshing = Boolean(refreshing && !switchingTab);
  const suppliers = resource.data ?? [];
  const pageMeta = resource.meta?.page;
  const counts = resource.meta?.counts ?? lastCounts;
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (resource.meta?.counts) setLastCounts(resource.meta.counts);
  }, [resource.meta?.counts]);

  useEffect(() => {
    if (previousRevalidation.current !== 'idle' && sessionRevalidation === 'idle') {
      resource.retry();
      setSessionRecoveryKey((value) => value + 1);
    }
    previousRevalidation.current = sessionRevalidation;
  }, [sessionRevalidation, resource.retry]);

  useEffect(() => {
    if (refreshing || switchingTab || resource.status !== 'empty' || !pageMeta || pageMeta.page !== page) return;
    if (page > 1 && pageMeta.total > 0) {
      const lastPage = Math.max(1, Math.ceil(pageMeta.total / pageMeta.limit));
      if (lastPage < page) setPage(lastPage);
    }
  }, [resource.status, refreshing, switchingTab, pageMeta, page]);

  async function open(id) {
    setOpening(true); setNotice(null);
    try {
      const loaded = await api.readSupplier(id);
      const revision = ++formRevisionRef.current;
      setFormDirty(false);
      setEditing({ supplier: loaded, revision, focusToken: revision });
    } catch (error) {
      setNotice({ kind: 'error', text: failureText(error) });
      if (error?.code === 'RESOURCE_NOT_FOUND') resource.retry();
    } finally { setOpening(false); }
  }

  function runAction(action) {
    setPendingAction(null);
    if (action.type === 'open') {
      if (opening || refreshing) return;
      open(action.id);
      return;
    }
    setFormDirty(false);
    if (action.type === 'create') {
      const revision = ++formRevisionRef.current;
      setEditing({ supplier: null, revision, focusToken: revision });
      setNotice(null);
    } else if (action.type === 'close') {
      setEditing(null);
    }
  }

  function guardUnsaved(action) {
    if (editing && formDirty) {
      setPendingAction(action);
      return;
    }
    runAction(action);
  }

  function onRowClick(event, id) {
    if (opening || refreshing) return;
    if (typeof event.target?.closest === 'function' && event.target.closest('button, a, input, select, textarea')) return;
    if (typeof window !== 'undefined' && window.getSelection?.()?.toString()) return;
    guardUnsaved({ type: 'open', id });
  }

  function finishMutation(supplier, toastText) {
    const revision = ++formRevisionRef.current;
    setFormDirty(false);
    setEditing({ supplier, revision, focusToken: 0 });
    setNotice(null);
    setToast((previous) => ({ id: (previous?.id ?? 0) + 1, text: toastText }));
    resource.retry();
  }

  const saved = (supplier) => finishMutation(supplier, productMessage('MSG117', { name: supplier.name }));
  const stopped = (supplier) => finishMutation(supplier, TEXT.stopped.replace('{name}', supplier.name));
  const resumed = (supplier) => finishMutation(supplier, TEXT.resumed.replace('{name}', supplier.name));

  async function reload() {
    try {
      const loaded = await api.readSupplier(editing.supplier.id);
      const revision = ++formRevisionRef.current;
      setFormDirty(false);
      setEditing({ supplier: loaded, revision, focusToken: 0 });
      setNotice(null);
      resource.retry();
    } catch (error) {
      setNotice({ kind: 'error', text: failureText(error) });
    }
  }

  const listBusy = opening || sameTabRefreshing || showLoadingNotice;

  return <section className="pwc-shop pwc-sm-page" aria-labelledby="supplier-management-title">
    <div className="pwc-pm-header">
      <div>
        <h1 id="supplier-management-title">Nhà cung cấp</h1>
        <p className="pwc-shop-lead">Thêm, sửa và ngừng hợp tác với các nhà cung cấp hàng cho cửa hàng.</p>
      </div>
      <button type="button" className="pwc-shop-primary-button pwc-pm-add" onClick={() => guardUnsaved({ type: 'create' })}>+ Thêm nhà cung cấp</button>
    </div>
    <div className="pwc-shop-chip-row" role="group" aria-label="Lọc nhà cung cấp theo trạng thái hợp tác">
      {SUPPLIER_TABS.map(([key, label]) => <button key={key} type="button" className="pwc-shop-chip" aria-pressed={tab === key}
        onClick={() => { setTab(key); setPage(1); setNotice(null); }}>{label}{counts ? ` (${counts[key]})` : ''}</button>)}
    </div>
    {notice && <p className={`pwc-shop-alert pwc-shop-alert--${notice.kind}`} style={{ marginTop: '1rem' }}
      role={notice.kind === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
    <Toast key={toast?.id ?? 0} message={toast?.text ?? ''} onClose={dismissToast} />
    <div className={`pwc-shop-split pwc-sm-split${editing ? ' has-editor' : ''}`}>
      <div className={`pwc-sm-list-region${sameTabRefreshing ? ' is-refreshing' : ''}`} aria-busy={showLoadingNotice || sameTabRefreshing}>
        {sameTabRefreshing && <p className="pwc-sm-refreshing" role="status">
          <span className="pwc-sm-spinner" aria-hidden="true" />
          {TEXT.refreshing}
        </p>}
        {showLoadingNotice && <Notice state="loading" title="Đang tải nhà cung cấp…" />}
        {!showLoadingNotice && resource.status === 'forbidden' && <Notice state="forbidden" title={TEXT.noPermission} />}
        {!showLoadingNotice && resource.status === 'error' && <Notice state="error" title={TEXT.loadFailed}
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>} />}
        {!showLoadingNotice && resource.status === 'empty' && <Notice state="empty" title={TEXT.empty} />}
        {!showLoadingNotice && resource.status === 'success' && <div className="pwc-shop-panel pwc-shop-table-wrap pwc-sm-table-wrap">
          <table className="pwc-shop-table pwc-sm-table" role="table">
            <thead role="rowgroup"><tr role="row"><th role="columnheader">Nhà cung cấp</th><th role="columnheader">Số điện thoại / Email</th><th role="columnheader">Sản phẩm</th><th role="columnheader">Trạng thái</th><th role="columnheader"><span className="pwc-visually-hidden">Sửa</span></th></tr></thead>
            <tbody role="rowgroup">{suppliers.map((supplier) => {
              const rowClass = ['pwc-sm-row', supplier.id === editing?.supplier?.id ? 'is-selected' : '', listBusy ? 'is-disabled' : '']
                .filter(Boolean).join(' ');
              return <tr key={supplier.id} role="row" className={rowClass} onClick={(event) => onRowClick(event, supplier.id)}>
                <td role="cell">
                  <strong>{supplier.name}</strong>
                  {supplier.contactName && <><br /><small className="pwc-sm-contact-person">Người liên hệ: {supplier.contactName}</small></>}
                </td>
                <td role="cell">
                  <span className="pwc-sm-contact-label">Liên hệ: </span>
                  {supplier.phone
                    ? <span className="pwc-sm-phone">{formatSupplierPhone(supplier.phone)}</span>
                    : supplier.email
                      ? <span className="pwc-sm-contact-email">{supplier.email}</span>
                      : <span>—</span>}
                </td>
                <td role="cell">{supplier.productCount} sản phẩm</td>
                <td role="cell"><span className={`pwc-shop-status ${supplier.status === 'ACTIVE' ? 'pwc-shop-status--done' : 'pwc-shop-status--muted'}`}>{SUPPLIER_STATUS_LABELS[supplier.status]}</span></td>
                <td role="cell">
                  <button type="button" className="pwc-shop-link-button pwc-sm-edit-button" disabled={listBusy}
                    aria-label={`Sửa nhà cung cấp ${supplier.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!listBusy) guardUnsaved({ type: 'open', id: supplier.id });
                    }}>Sửa</button>
                </td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
        {!showLoadingNotice && (resource.status === 'success' || resource.status === 'empty') && pageMeta && <Pagination {...pageMeta} itemLabel="nhà cung cấp"
          disabled={sameTabRefreshing} onPageChange={(next) => { setPage(next); setNotice(null); }} />}
      </div>
      {editing && <SupplierForm key={editing.supplier ? `${editing.supplier.id}:${editing.supplier.version}:${editing.revision}` : `new:${editing.revision}`} supplier={editing.supplier}
        api={api} productApi={productApi} onSaved={saved} onStopped={stopped} onResumed={resumed} onReload={reload} onRefresh={resource.retry}
        onClose={() => guardUnsaved({ type: 'close' })} onDirtyChange={setFormDirty} focusToken={editing.focusToken}
        sessionRevalidation={sessionRevalidation} sessionRecoveryKey={sessionRecoveryKey} />}
    </div>
    {pendingAction && <Dialog open onClose={() => setPendingAction(null)} title={TEXT.discardTitle}
      description={TEXT.discardDescription} intent="destructive"
      footer={<>
        <Button variant="secondary" onClick={() => setPendingAction(null)}>{TEXT.keepEditing}</Button>
        <Button variant="danger" onClick={() => runAction(pendingAction)}>{TEXT.discardChanges}</Button>
      </>} />}
  </section>;
}
