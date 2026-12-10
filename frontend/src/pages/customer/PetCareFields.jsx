import { useState } from 'react';
import { Select } from '../../components/ui/index.js';
import { PET_CARE_LABELS } from '../../utils/customer-pet-profile.js';
import { PetVaccinations } from './PetVaccinations.jsx';

export function PetCareFields({ fields, draft, change, disabled }) {
  const [errors, setErrors] = useState({});
  return <div className="pet-editor-grid">{fields.map(key => {
    const value = draft.careProfile[key], label = PET_CARE_LABELS[key];
    const update = next => {
      if (next.value?.trim()) setErrors(current => ({ ...current, [key]: '' }));
      change({ ...draft, careNeedsConfirmed: false, careProfile: { ...draft.careProfile, [key]: next } });
    };
    return <div className={`pet-care-field ${key === 'vaccination' ? 'pet-care-field--vaccines' : ''}`} key={key}>
      <Select label={label} aria-label={`Tình trạng thông tin: ${label}`} value={value.status} disabled={disabled} onChange={e => { setErrors(current => ({ ...current, [key]: '' })); update({ status: e.target.value, value: '' }); }}>
        {value.status === 'NOT_PROVIDED' && <option value="NOT_PROVIDED" disabled>Chưa cung cấp</option>}
        <option value="UNKNOWN">Tôi chưa biết</option><option value="KNOWN">Tôi có thông tin</option>
      </Select>
      {value.status === 'KNOWN' && (key === 'vaccination'
        ? <PetVaccinations value={value.value ?? ''} disabled={disabled} onChange={text => update({ ...value, value: text })} />
        : <label className="pet-care-note">Chi tiết {label.toLowerCase()}<textarea rows={3} required maxLength={2000} value={value.value ?? ''} disabled={disabled}
          onInvalid={event => { event.preventDefault(); setErrors(current => ({ ...current, [key]: 'Vui lòng nhập thông tin.' })); }}
          onChange={e => update({ ...value, value: e.target.value })} /><p className="pet-care-input-error" role={errors[key] ? 'alert' : undefined} aria-hidden={!errors[key]}>{errors[key] || '\u00a0'}</p></label>)}
    </div>;
  })}</div>;
}
