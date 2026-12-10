import { useState } from 'react';
import { Select } from '../../components/ui/index.js';
import { PET_CARE_LABELS } from '../../utils/customer-pet-profile.js';
import { PetVaccinations } from './PetVaccinations.jsx';

export function PetCareFields({ fields, draft, change, disabled, errors = {} }) {
  return <div className="pet-editor-grid">{fields.map(key => {
    const value = draft.careProfile[key], label = PET_CARE_LABELS[key], error = errors[key];
    const update = next => change({ ...draft, careNeedsConfirmed: false, careProfile: { ...draft.careProfile, [key]: next } });
    return <div className={`pet-care-field ${key === 'vaccination' ? 'pet-care-field--vaccines' : ''}`} key={key}>
      <Select label={label} aria-label={`Tình trạng thông tin: ${label}`} value={value.status} disabled={disabled} onChange={e => { setErrors(current => ({ ...current, [key]: '' })); update({ status: e.target.value, value: '' }); }}>
        {value.status === 'NOT_PROVIDED' && <option value="NOT_PROVIDED" disabled>Chưa cung cấp</option>}
        <option value="UNKNOWN">Tôi chưa biết</option><option value="KNOWN">Tôi có thông tin</option>
      </Select>
      {value.status === 'KNOWN' && (key === 'vaccination'
        ? <>
          <PetVaccinations value={value.value ?? ''} disabled={disabled} onChange={text => update({ ...value, value: text })} />
          {error && (value.value ?? '').length <= 2000 && <p role="alert" className="pwc-field-error">{error}</p>}
        </>
        : <label className="pet-care-note">Chi tiết {label.toLowerCase()}
          <textarea rows={3} required maxLength={2000} aria-invalid={error ? 'true' : undefined} value={value.value ?? ''} disabled={disabled} onChange={e => update({ ...value, value: e.target.value })} />
          {error && <p role="alert" className="pwc-field-error">{error}</p>}
        </label>)}
    </div>;
  })}</div>;
}
