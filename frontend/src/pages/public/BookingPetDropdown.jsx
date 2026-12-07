import { useEffect, useId, useRef, useState } from 'react';
import { Check } from 'lucide-react';

export const bookingPetLabel = pet => `${pet.name} · ${pet.species === 'DOG' ? 'Chó' : pet.species === 'CAT' ? 'Mèo' : pet.species} · ${pet.weightKg} kg`;

// This field is single-select. Incompatible pets remain readable but cannot be selected.
export function BookingPetDropdown({ pets, species, value, onChange, disabled, error }) {
  const id = useId();
  const root = useRef(null), trigger = useRef(null), menu = useRef(null);
  const [open, setOpen] = useState(false);
  const selected = pets.find(pet => (pet.id || pet._id) === value && species.includes(pet.species));
  const expanded = open && !disabled && pets.length > 0;
  const options = () => Array.from(menu.current?.querySelectorAll('[role="option"]:not(:disabled)') ?? []);
  useEffect(() => {
    if (!expanded) return;
    const choices = Array.from(menu.current?.querySelectorAll('[role="option"]:not(:disabled)') ?? []);
    (choices.find(choice => choice.getAttribute('aria-selected') === 'true') ?? choices[0])?.focus();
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
      event.preventDefault();
      close(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || disabled || !pets.length) return;
    event.preventDefault();
    if (!expanded) { setOpen(true); return; }
    const choices = options();
    if (!choices.length) return;
    const index = choices.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % choices.length : (index <= 0 ? choices.length - 1 : index - 1);
    choices[next].focus();
  }
  return <div className="booking-pet-dropdown" ref={root} onKeyDown={keys}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
    <span className="booking-pet-dropdown__label" id={id + '-label'}>Thú cưng <span aria-hidden="true">*</span></span>
    <div className="booking-pet-dropdown__anchor">
    <button type="button" ref={trigger} className="booking-pet-dropdown__trigger"
      aria-labelledby={id + '-label ' + id + '-value'} aria-haspopup="listbox" aria-expanded={expanded}
      aria-controls={expanded ? id + '-options' : undefined} aria-invalid={Boolean(error)}
      aria-describedby={[id + '-help', error && 'booking-pet-error'].filter(Boolean).join(' ')}
      disabled={disabled || !pets.length} onClick={() => setOpen(current => !current)}>
      <span id={id + '-value'} className="booking-pet-dropdown__value">{selected ? bookingPetLabel(selected) : 'Chọn thú cưng'}</span>
      <span className="booking-pet-dropdown__action" aria-hidden="true">{expanded ? 'Đóng' : selected ? 'Thay đổi' : 'Chọn'}</span>
    </button>
    {expanded && <div className="booking-pet-dropdown__menu" role="listbox" ref={menu} id={id + '-options'} aria-labelledby={id + '-label'}>
      {pets.map(pet => {
        const petId = pet.id || pet._id, unavailable = !species.includes(pet.species), checked = petId === value && !unavailable;
        return <button key={petId} type="button" role="option" aria-selected={checked} disabled={unavailable} tabIndex={-1}
          className="booking-pet-dropdown__option" onClick={() => { if (!unavailable) { if (!checked) onChange(pet); close(true); } }}>
          <span>{bookingPetLabel(pet)}{unavailable && <small>Không dùng được cho dịch vụ này: loài thú cưng không phù hợp.</small>}</span>
          {checked && <Check size={19} aria-hidden="true" />}
        </button>;
      })}
    </div>}
    </div>
    <p className="booking-pet-dropdown__help" id={id + '-help'}>Mỗi lịch đặt cho một thú cưng. Muốn đặt cho bé khác, bạn tạo thêm một lịch.</p>
  </div>;
}
