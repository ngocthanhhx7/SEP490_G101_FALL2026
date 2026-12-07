import { Check } from 'lucide-react';
import './registration-stepper.css';

/**
 * Progress indicator for a multi-phase form. Completed steps the caller allows
 * become buttons; the current step carries aria-current="step".
 */
export function RegistrationStepper({ steps, current, label, canSelect = () => false, onSelect, disabled = false }) {
  const currentStep = steps[current];
  return <nav className="registration-stepper" aria-label={label}>
    <ol className="registration-stepper__list">
      {steps.map((step, index) => {
        const state = index < current ? 'is-done' : index === current ? 'is-current' : '';
        const marker = index < current
          ? <Check size={16} strokeWidth={3} aria-hidden="true" />
          : <span aria-hidden="true">{index + 1}</span>;
        const text = <span className="registration-stepper__label">{step}</span>;
        const selectable = index !== current && canSelect(index);
        return <li key={step} className={`registration-stepper__item ${state}`.trim()} aria-current={index === current ? 'step' : undefined}>
          {selectable
            ? <button type="button" className="registration-stepper__target" disabled={disabled}
              aria-label={`${index < current ? 'Quay lại' : 'Chuyển tới'} bước ${index + 1}: ${step}`} onClick={() => onSelect?.(index)}>
              <span className="registration-stepper__marker">{marker}</span>{text}
            </button>
            : <span className="registration-stepper__target">
              <span className="registration-stepper__marker">{marker}</span>
              <span className="pwc-visually-hidden">{`Bước ${index + 1}${index < current ? ', đã xong' : ''}: `}</span>{text}
            </span>}
        </li>;
      })}
    </ol>
    <p className="registration-stepper__caption" aria-hidden="true">
      Bước {current + 1}/{steps.length} · {currentStep}
    </p>
  </nav>;
}
