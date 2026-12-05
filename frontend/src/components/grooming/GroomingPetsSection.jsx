import { Link } from 'react-router-dom';
import { useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { GroomingChip } from './GroomingChip.jsx';
import { NO_PETS } from '../../constants/grooming-messages.js';
import { petKindLabel } from '../../utils/grooming-booking.js';

// Unlike UC-25, shop grooming keeps several pets in the same appointment.
function GroomingPetDropdown({ pets, picked, onTogglePet, disabled }) {
  const id = useId();
  const root = useRef(null), trigger = useRef(null), menu = useRef(null);
  const [open, setOpen] = useState(false);
  const selected = pets.filter(pet => picked[pet.id]);
  const expanded = open && !disabled && pets.length > 0;
  const choices = () => Array.from(menu.current?.querySelectorAll('[role="option"]') ?? []);
  useEffect(() => {
    if (!expanded) return;
    const rows = Array.from(menu.current?.querySelectorAll('[role="option"]') ?? []);
    (rows.find(row => row.getAttribute('aria-selected') === 'true') ?? rows[0])?.focus();
    function outside(event) {
      if (!root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [expanded]);
  function close(restoreFocus = false) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus();
  }
  function keys(event) {
    if (event.key === 'Escape' && expanded) {
      event.preventDefault(); close(true); return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || disabled || !pets.length) return;
    event.preventDefault();
    if (!expanded) { setOpen(true); return; }
    const rows = choices();
    if (!rows.length) return;
    const current = rows.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
      : event.key === 'ArrowDown' ? (current + 1) % rows.length : (current <= 0 ? rows.length - 1 : current - 1);
    rows[next].focus();
  }
  const label = selected.length === 1 ? `${selected[0].name} · ${petKindLabel(selected[0])}`
    : selected.length > 1 ? `Đã chọn ${selected.length} thú cưng` : 'Chọn thú cưng';
  return <div className="grooming-pet-dropdown" ref={root} onKeyDown={keys}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
    <span className="grooming-pet-dropdown__label" id={id + '-label'}>Thú cưng <span className="grooming-required" aria-hidden="true">*</span></span>
    <div className="grooming-pet-dropdown__anchor">
      <button type="button" ref={trigger} className="grooming-pet-dropdown__trigger" disabled={disabled || !pets.length}
        aria-labelledby={id + '-label ' + id + '-value'} aria-haspopup="listbox" aria-expanded={expanded}
        aria-controls={expanded ? id + '-options' : undefined} onClick={() => setOpen(current => !current)}>
        <span id={id + '-value'} className="grooming-pet-dropdown__value">{label}</span>
        <span className="grooming-pet-dropdown__action" aria-hidden="true">{expanded ? 'Đóng' : selected.length ? 'Thay đổi' : 'Chọn'}</span>
      </button>
      {expanded && <div className="grooming-pet-dropdown__menu" role="listbox" aria-multiselectable="true"
        ref={menu} id={id + '-options'} aria-labelledby={id + '-label'}>
        {pets.map(pet => <button key={pet.id} type="button" role="option" aria-selected={Boolean(picked[pet.id])} tabIndex={-1}
          className="grooming-pet-dropdown__option" onClick={() => onTogglePet(pet)}>
          <span>{pet.name} · {petKindLabel(pet)}</span>
          {picked[pet.id] && <Check size={19} aria-hidden="true" />}
        </button>)}
      </div>}
    </div>
  </div>;
}

// Step 1: the pets to bring and, for each chosen pet, the shop services it gets.
export function GroomingPetsSection({ pets, options, picked, onTogglePet, onToggleService, disabled = false }) {
  return <section className="grooming-card" aria-labelledby="grooming-pets">
    <h2 id="grooming-pets">1. Thú cưng và dịch vụ</h2>
    <p>Chọn thú cưng mang đến và dịch vụ cho từng thú.</p>
    {!pets.length && <p role="status" className="grooming-empty">{NO_PETS} <Link to="/account/pets">Thêm thú cưng</Link></p>}
    {pets.length > 0 && <GroomingPetDropdown pets={pets} picked={picked} onTogglePet={onTogglePet} disabled={disabled} />}
    {pets.filter(pet => picked[pet.id]).map(pet => {
      const choice = picked[pet.id];
      const services = options.services.filter(row => row.species.includes(pet.species));
      return <article key={pet.id} className="grooming-pet is-picked">
        <div className="grooming-pet-head">
          <strong>{pet.name}</strong><span>{petKindLabel(pet)}</span>
        </div>
        <div className="grooming-chips" role="group" aria-label={`Dịch vụ cho ${pet.name}`}>
          {services.map(row => <GroomingChip key={row.id} checked={choice.serviceIds.includes(row.id)} disabled={!row.bookable}
            onChange={() => onToggleService(pet.id, row.id)}>{row.name}{row.bookable ? '' : ' · tạm ngưng'}</GroomingChip>)}
        </div>
      </article>;
    })}
  </section>;
}
