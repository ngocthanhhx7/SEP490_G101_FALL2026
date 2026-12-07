import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Notice, Select } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import './service-surcharge-editor.css';

const REQUIRED_MESSAGE = 'Trường này là bắt buộc.';
const SPECIES_LABELS = { DOG: 'Chó', CAT: 'Mèo' };
const localTime = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const money = value => Number.isSafeInteger(value) ? value.toLocaleString('vi-VN') + ' ₫' : '0 ₫';

function isWeightRule(rule) {
  return rule?.exclusiveGroup === 'WEIGHT' || rule?.when?.minWeightKg !== undefined || rule?.when?.maxWeightKg !== undefined;
}

function isTraitRule(rule) {
  return typeof rule?.when?.traitCode === 'string' && rule.when.traitCode.length > 0;
}

function formatWeightRule(rule) {
  const species = SPECIES_LABELS[rule.when?.species] ?? 'Thú cưng';
  const min = rule.when?.minWeightKg;
  const max = rule.when?.maxWeightKg;
  if (min !== undefined && max !== undefined) return `${species} · ${min}–${max} kg`;
  if (min !== undefined) return `${species} · > ${min} kg`;
  if (max !== undefined) return `${species} · ≤ ${max} kg`;
  return species;
}

function formatAmount(rule) {
  const parts = [];
  if (Number(rule.bps) > 0) parts.push(`+${Number(rule.bps) / 100}%`);
  if (Number(rule.flatVnd) > 0) parts.push(`+${money(Number(rule.flatVnd))}`);
  return parts.length ? parts.join(' · ') : '+0%';
}

function parsePercentToBps(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return NaN;
  const bps = Math.round(Number(text) * 100);
  return Number.isSafeInteger(bps) && bps >= 0 && bps <= 20000 ? bps : NaN;
}

function parseFlatVnd(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return 0;
  if (!/^(0|[1-9]\d*)$/.test(text)) return NaN;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 0 ? value : NaN;
}

function SurchargeForm({ service, data, request, onSaved, onReload }) {
  const [rules, setRules] = useState(() => (data.policy?.rules ?? []).map(rule => ({ ...rule, when: { ...(rule.when ?? {}) } })));
  const speciesOptions = (data.serviceSpecies?.length ? data.serviceSpecies : ['DOG', 'CAT']);
  const traits = data.traits ?? [];

  const [weightDraft, setWeightDraft] = useState({ species: speciesOptions[0] ?? 'DOG', minKg: '', maxKg: '', percent: '', flatVnd: '' });
  const [weightErrors, setWeightErrors] = useState({});

  const [traitDraft, setTraitDraft] = useState({ traitCode: '', percent: '', flatVnd: '' });
  const [traitErrors, setTraitErrors] = useState({});

  const [effectiveAt, setEffectiveAt] = useState(localTime);
  const [reason, setReason] = useState('');
  const [saveErrors, setSaveErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    setRules((data.policy?.rules ?? []).map(rule => ({ ...rule, when: { ...(rule.when ?? {}) } })));
  }, [data]);

  const weightRules = rules.map((rule, index) => ({ rule, index })).filter(({ rule }) => isWeightRule(rule));
  const traitRules = rules.map((rule, index) => ({ rule, index })).filter(({ rule }) => !isWeightRule(rule) && isTraitRule(rule));
  const otherRules = rules.filter(rule => !isWeightRule(rule) && !isTraitRule(rule));

  function removeRule(index) {
    setRules(previous => previous.filter((_, itemIndex) => itemIndex !== index));
  }

  function addWeightRule() {
    const errors = {};
    const minText = weightDraft.minKg.trim();
    const maxText = weightDraft.maxKg.trim();
    const minKg = minText === '' ? NaN : Number(minText);
    const maxKg = maxText === '' ? null : Number(maxText);
    if (minText === '') errors.minKg = REQUIRED_MESSAGE;
    else if (!Number.isFinite(minKg) || minKg < 0) errors.minKg = 'Nhập cân nặng tối thiểu hợp lệ.';
    if (maxKg !== null && (!Number.isFinite(maxKg) || maxKg <= minKg)) errors.maxKg = 'Cân nặng tối đa phải lớn hơn tối thiểu.';
    const bps = parsePercentToBps(weightDraft.percent);
    const flatVnd = parseFlatVnd(weightDraft.flatVnd);
    if (!Number.isSafeInteger(bps)) errors.percent = 'Nhập phần trăm hợp lệ (0–200, tối đa 2 chữ số thập phân).';
    if (!Number.isSafeInteger(flatVnd)) errors.flatVnd = 'Nhập số tiền VND nguyên không âm.';
    if (!errors.percent && !errors.flatVnd && bps === 0 && flatVnd === 0) {
      errors.percent = 'Nhập phần trăm hoặc số tiền phụ phí lớn hơn 0.';
    }
    if (Object.keys(errors).length) {
      setWeightErrors(errors);
      return;
    }
    setWeightErrors({});
    const species = weightDraft.species;
    const baseCode = `WEIGHT_${species}_${String(minKg).replace('.', '_')}_${maxKg === null ? 'PLUS' : String(maxKg).replace('.', '_')}`.slice(0, 72);
    const existingCodes = new Set(rules.map(rule => rule.code));
    let code = baseCode;
    let suffix = 2;
    while (existingCodes.has(code)) {
      code = `${baseCode}_${suffix++}`.slice(0, 80);
    }
    const rangeText = maxKg === null ? `trên ${minKg} kg` : `${minKg}–${maxKg} kg`;
    const newRule = {
      code,
      label: 'Phụ phí cân nặng',
      explanation: `${SPECIES_LABELS[species] ?? species} ${rangeText}`,
      exclusiveGroup: 'WEIGHT',
      scope: 'PET',
      bps,
      flatVnd,
      when: {
        species,
        minWeightKg: minKg,
        ...(minKg > 0 ? { minWeightExclusive: true } : {}),
        ...(maxKg !== null ? { maxWeightKg: maxKg, maxWeightInclusive: true } : {})
      }
    };
    setRules(previous => [...previous, newRule]);
    setWeightDraft(previous => ({ ...previous, minKg: '', maxKg: '', percent: '', flatVnd: '' }));
  }

  function addTraitRule() {
    const errors = {};
    if (!traitDraft.traitCode) errors.traitCode = REQUIRED_MESSAGE;
    const bps = parsePercentToBps(traitDraft.percent);
    const flatVnd = parseFlatVnd(traitDraft.flatVnd);
    if (!Number.isSafeInteger(bps)) errors.percent = 'Nhập phần trăm hợp lệ (0–200, tối đa 2 chữ số thập phân).';
    if (!Number.isSafeInteger(flatVnd)) errors.flatVnd = 'Nhập số tiền VND nguyên không âm.';
    if (!errors.percent && !errors.flatVnd && bps === 0 && flatVnd === 0) {
      errors.percent = 'Nhập phần trăm hoặc số tiền phụ phí lớn hơn 0.';
    }
    if (Object.keys(errors).length) {
      setTraitErrors(errors);
      return;
    }
    setTraitErrors({});
    const trait = traits.find(item => item.code === traitDraft.traitCode);
    const label = trait?.label ?? traitDraft.traitCode;
    const nextRule = {
      code: traitDraft.traitCode,
      label,
      explanation: `Phụ phí đặc điểm chăm sóc: ${label}.`,
      exclusiveGroup: 'BEHAVIOUR_HEALTH',
      scope: 'PET',
      bps,
      flatVnd,
      when: { traitCode: traitDraft.traitCode }
    };
    setRules(previous => [
      ...previous.filter(rule => rule.when?.traitCode !== traitDraft.traitCode && rule.code !== traitDraft.traitCode),
      nextRule
    ]);
    setTraitDraft({ traitCode: '', percent: '', flatVnd: '' });
  }

  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const errors = {};
    const trimmedReason = reason.trim();
    if (!effectiveAt) errors.effectiveAt = REQUIRED_MESSAGE;
    if (!trimmedReason) errors.reason = REQUIRED_MESSAGE;
    else if (trimmedReason.length < 3 || trimmedReason.length > 500) errors.reason = 'Nhập lý do từ 3 đến 500 ký tự.';
    if (Object.keys(errors).length) {
      setSaveErrors(errors);
      return;
    }
    setSaveErrors({});
    setBusy(true);
    setFeedback('');
    try {
      const result = await request(`/pricing/services/${service.id}/rules`, {
        method: 'POST',
        body: {
          expectedVersion: data.latestVersion,
          effectiveAt: new Date(effectiveAt).toISOString(),
          reason: trimmedReason,
          rules
        }
      });
      if (result.pending) setFeedback('Đang chờ máy chủ xác nhận. Tải lại để kiểm tra.');
      else onSaved();
    } catch (error) {
      if (error.status === 409) setFeedback('Bảng giá phụ phí vừa được thay đổi ở nơi khác hoặc dịch vụ chưa có giá cơ bản. Tải lại để kiểm tra.');
      else if (error.status === 422) setFeedback('Kiểm tra lại các mức phụ phí, đặc điểm thú cưng và lý do thay đổi.');
      else if (error.status === 403 || error.status === 401) setFeedback('Bạn không có quyền cập nhật bảng phụ phí.');
      else setFeedback('Chưa xác nhận được kết quả lưu. Tải lại để kiểm tra trước khi thử tiếp.');
    } finally {
      setBusy(false);
    }
  }

  return <form className="workspace-form surcharge-editor" noValidate onSubmit={save}>
    <p>
      Quản lý phụ phí cho <strong>{service.name}</strong>.
      {data.basePrice ? <> Giá cơ bản hiện tại: <strong>{money(data.basePrice.amountVnd)} / {data.basePrice.unitLabel}</strong>.</>
        : ' Dịch vụ chưa có giá cơ bản — hãy cập nhật giá trước khi lưu bảng phụ phí.'}
    </p>

    <section className="surcharge-section">
      <h3>Phụ phí theo cân nặng</h3>
      {weightRules.length ? <ul className="surcharge-list">
        {weightRules.map(({ rule, index }) => <li key={rule.code + '-' + index}>
          <div className="surcharge-rule-meta">
            <strong>{formatWeightRule(rule)}</strong>
            <small>{formatAmount(rule)}{rule.explanation ? ` · ${rule.explanation}` : ''}</small>
          </div>
          <Button variant="ghost" disabled={busy} onClick={() => removeRule(index)}>Xóa</Button>
        </li>)}
      </ul> : <p className="surcharge-empty">Chưa có phụ phí theo cân nặng.</p>}

      <div className="surcharge-add-grid">
        <Select label="Loài áp dụng" value={weightDraft.species} disabled={busy}
          onChange={e => setWeightDraft(previous => ({ ...previous, species: e.target.value }))}>
          {speciesOptions.map(code => <option key={code} value={code}>{SPECIES_LABELS[code] ?? code}</option>)}
        </Select>
        <Input label="Từ (kg)" type="number" min="0" step="0.5" disabled={busy}
          value={weightDraft.minKg} error={weightErrors.minKg}
          onChange={e => { setWeightDraft(previous => ({ ...previous, minKg: e.target.value })); setWeightErrors(prev => ({ ...prev, minKg: undefined })); }} />
        <Input label="Đến (kg)" type="number" min="0" step="0.5" placeholder="Không giới hạn" disabled={busy}
          value={weightDraft.maxKg} error={weightErrors.maxKg}
          onChange={e => { setWeightDraft(previous => ({ ...previous, maxKg: e.target.value })); setWeightErrors(prev => ({ ...prev, maxKg: undefined })); }} />
        <Input label="Phụ phí cân nặng (%)" type="number" min="0" max="200" step="0.01" placeholder="0" disabled={busy}
          value={weightDraft.percent} error={weightErrors.percent}
          onChange={e => { setWeightDraft(previous => ({ ...previous, percent: e.target.value })); setWeightErrors(prev => ({ ...prev, percent: undefined })); }} />
        <Input label="Phụ phí cân nặng (VND)" inputMode="numeric" placeholder="0" disabled={busy}
          value={weightDraft.flatVnd} error={weightErrors.flatVnd}
          onChange={e => { setWeightDraft(previous => ({ ...previous, flatVnd: e.target.value })); setWeightErrors(prev => ({ ...prev, flatVnd: undefined })); }} />
      </div>
      <div>
        <Button variant="secondary" disabled={busy} onClick={addWeightRule}>Thêm phụ phí cân nặng</Button>
      </div>
    </section>

    <section className="surcharge-section">
      <h3>Phụ phí theo đặc điểm thú cưng</h3>
      {traitRules.length ? <ul className="surcharge-list">
        {traitRules.map(({ rule, index }) => {
          const traitLabel = traits.find(item => item.code === rule.when?.traitCode)?.label ?? rule.label;
          return <li key={rule.code + '-' + index}>
            <div className="surcharge-rule-meta">
              <strong>{traitLabel}</strong>
              <small>{formatAmount(rule)}</small>
            </div>
            <Button variant="ghost" disabled={busy} onClick={() => removeRule(index)}>Xóa</Button>
          </li>;
        })}
      </ul> : <p className="surcharge-empty">Chưa có phụ phí theo đặc điểm thú cưng.</p>}

      <div className="surcharge-add-grid">
        <Select label="Đặc điểm thú cưng" value={traitDraft.traitCode} disabled={busy}
          error={traitErrors.traitCode}
          onChange={e => { setTraitDraft(previous => ({ ...previous, traitCode: e.target.value })); setTraitErrors(prev => ({ ...prev, traitCode: undefined })); }}>
          <option value="">Chọn đặc điểm</option>
          {traits.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
        </Select>
        <Input label="Phụ phí đặc điểm (%)" type="number" min="0" max="200" step="0.01" placeholder="0" disabled={busy}
          value={traitDraft.percent} error={traitErrors.percent}
          onChange={e => { setTraitDraft(previous => ({ ...previous, percent: e.target.value })); setTraitErrors(prev => ({ ...prev, percent: undefined })); }} />
        <Input label="Phụ phí đặc điểm (VND)" inputMode="numeric" placeholder="0" disabled={busy}
          value={traitDraft.flatVnd} error={traitErrors.flatVnd}
          onChange={e => { setTraitDraft(previous => ({ ...previous, flatVnd: e.target.value })); setTraitErrors(prev => ({ ...prev, flatVnd: undefined })); }} />
      </div>
      <div>
        <Button variant="secondary" disabled={busy} onClick={addTraitRule}>Thêm phụ phí đặc điểm</Button>
      </div>
    </section>

    {otherRules.length > 0 && <p className="workspace-muted">Giữ nguyên {otherRules.length} quy tắc phụ phí khác (ví dụ theo giống) trong bảng giá hiện hành.</p>}

    <Input label="Thời điểm hiệu lực" type="datetime-local" required disabled={busy}
      value={effectiveAt} error={saveErrors.effectiveAt}
      onChange={e => { setEffectiveAt(e.target.value); setSaveErrors(prev => ({ ...prev, effectiveAt: undefined })); }} />
    <Input label="Lý do thay đổi" required minLength={3} maxLength={500} disabled={busy}
      value={reason} error={saveErrors.reason}
      onChange={e => { setReason(e.target.value); setSaveErrors(prev => ({ ...prev, reason: undefined })); }} />

    {feedback && <Notice state="error" title="Chưa lưu bảng phụ phí">{feedback}</Notice>}

    <div className="workspace-heading-actions">
      <Button type="submit" loading={busy} disabled={!data.basePrice}>Lưu bảng phụ phí</Button>
      <Button variant="secondary" disabled={busy} onClick={onReload}>Tải lại bảng phụ phí</Button>
    </div>
  </form>;
}

export function ServiceSurchargeEditor({ service, request, onSaved }) {
  const load = useCallback(options => request(`/pricing/services/${service.id}/policy`, options), [request, service.id]);
  const resource = useApiResource(load);
  if (resource.status !== 'success') {
    return <Notice state={resource.status === 'loading' ? 'loading' : 'error'}
      title={resource.status === 'loading' ? 'Đang tải bảng phụ phí' : 'Chưa tải được bảng phụ phí'}
      action={resource.status !== 'loading' ? <Button onClick={resource.retry}>Thử lại</Button> : undefined} />;
  }
  return <SurchargeForm service={service} data={resource.data} request={request} onSaved={onSaved} onReload={resource.retry} />;
}
