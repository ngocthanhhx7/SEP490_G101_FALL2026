import './application-identity-choice.css';

export function ApplicationIdentityChoice({ value, onChange }) {
  return <fieldset className="application-identity">
    <legend>Loại giấy tờ đã khai</legend>
    <div className="application-identity__choices">
      {['CCCD', 'PASSPORT'].map(kind => <label key={kind}>
        <input type="radio" id={'sitter-doc-' + kind} name="identityKind" value={kind}
          checked={value === kind} onChange={() => onChange(kind)} />
        {kind === 'CCCD' ? 'CCCD' : 'Hộ chiếu'}
      </label>)}
    </div>
  </fieldset>;
}
