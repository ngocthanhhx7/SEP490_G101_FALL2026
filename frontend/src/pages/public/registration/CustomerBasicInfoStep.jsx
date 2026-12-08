import { formatBirthDateTyping } from '../../../utils/birth-date.js';

export const GENDER_OPTIONS = Object.freeze([
  ['MALE', 'Nam'],
  ['FEMALE', 'Nữ'],
  ['OTHER', 'Khác'],
  ['UNDISCLOSED', 'Không muốn chia sẻ']
]);

function describedBy(errorId, hintId, hasError) {
  return hasError ? errorId : hintId;
}

/** Phase 1: structured name, birth date and gender. */
export function CustomerBasicInfoStep({ values, errors, busy, fieldRef, onChange }) {
  const nameErrorId = errors.fullName ? 'registration-name-error' : undefined;
  return <div className="registration-phase" data-phase="basic">
    <div className="registration-name-group">
      <div className="registration-name-row">
        <div className="registration-field">
          <label htmlFor="registration-family-name">Họ và tên đệm</label>
          <input ref={fieldRef('familyAndMiddleName')} id="registration-family-name" name="familyAndMiddleName" autoComplete="family-name" required
            value={values.familyAndMiddleName} maxLength={50} placeholder="Nguyễn Văn" disabled={busy}
            aria-invalid={Boolean(errors.familyAndMiddleName || errors.fullName)}
            aria-describedby={errors.familyAndMiddleName ? 'registration-family-name-error' : nameErrorId}
            onChange={event => onChange('familyAndMiddleName', event.target.value)} />
          {errors.familyAndMiddleName && <span id="registration-family-name-error" className="registration-field-error">{errors.familyAndMiddleName}</span>}
        </div>
        <div className="registration-field">
          <label htmlFor="registration-given-name">Tên</label>
          <input ref={fieldRef('givenName')} id="registration-given-name" name="givenName" autoComplete="given-name" required
            value={values.givenName} maxLength={50} placeholder="An" disabled={busy}
            aria-invalid={Boolean(errors.givenName || errors.fullName)}
            aria-describedby={errors.givenName ? 'registration-given-name-error' : nameErrorId}
            onChange={event => onChange('givenName', event.target.value)} />
          {errors.givenName && <span id="registration-given-name-error" className="registration-field-error">{errors.givenName}</span>}
        </div>
      </div>
      {errors.fullName && <span id="registration-name-error" className="registration-field-error">{errors.fullName}</span>}
    </div>

    <div className="registration-name-row registration-profile-row">
      <div className="registration-field">
        <label htmlFor="registration-birth-date">Ngày sinh</label>
        <input ref={fieldRef('birthDate')} id="registration-birth-date" name="birthDate" type="text" inputMode="numeric" autoComplete="bday"
          required maxLength={10} placeholder="DD/MM/YYYY" value={values.birthDate} disabled={busy}
          aria-invalid={Boolean(errors.birthDate)}
          aria-describedby={describedBy('registration-birth-date-error', 'registration-birth-date-hint', errors.birthDate)}
          onChange={event => onChange('birthDate', formatBirthDateTyping(event.target.value))} />
        {errors.birthDate
          ? <span id="registration-birth-date-error" className="registration-field-error">{errors.birthDate}</span>
          : <span id="registration-birth-date-hint" className="registration-hint">Ví dụ: 05/09/1995</span>}
      </div>
      <div className="registration-field">
        <label htmlFor="registration-gender">Giới tính</label>
        <select ref={fieldRef('gender')} id="registration-gender" name="gender" required value={values.gender} disabled={busy}
          aria-invalid={Boolean(errors.gender)} aria-describedby={errors.gender ? 'registration-gender-error' : undefined}
          onChange={event => onChange('gender', event.target.value)}>
          <option value="">Chọn giới tính</option>
          {GENDER_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {errors.gender && <span id="registration-gender-error" className="registration-field-error">{errors.gender}</span>}
      </div>
    </div>
  </div>;
}
