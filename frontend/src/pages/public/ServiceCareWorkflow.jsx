import { useState } from 'react';
import { SERVICE_LOCATION_LABELS } from '../../constants/service-locations.js';
import { PwcServiceIcon } from '../../components/ui/PwcServiceIcon.jsx';

const PHASES = [
  ['CHECK_IN', 'Tiếp nhận', 'phase-checkin'],
  ['EXECUTION', 'Chăm sóc', 'phase-care'],
  ['CHECK_OUT', 'Bàn giao', 'phase-checkout']
];
const LABELS = {
  ...SERVICE_LOCATION_LABELS,
  DOG: 'Chó', CAT: 'Mèo', SHOP: SERVICE_LOCATION_LABELS.FACILITY, TRANSPORT: 'Khi vận chuyển'
};

function isHttpsSource(value) {
  if (!/^https:\/\/[^\s]+$/.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname && !url.username && !url.password);
  } catch {
    return false;
  }
}

function PhaseVisual({ photo, stageNumber, label, iconName }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="pwc-care-phase-visual">
      {photo?.src && !failed ? (
        <img
          src={photo.src}
          alt={photo.alt || label}
          style={photo.position ? { objectPosition: photo.position } : undefined}
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="pwc-care-phase-fallback" aria-hidden="true">
          <PwcServiceIcon name={iconName} size={40} />
        </div>
      )}
      <span className="pwc-care-phase-pill">Bước {stageNumber}</span>
    </div>
  );
}

function Step({ step, stepNumber }) {
  const separator = ' Nguồn: ';
  const [instructions, refs] = step.instructions.split(separator, 2);
  const candidates = refs?.split(' ; ') ?? [];
  const sources = candidates.length && candidates.every(isHttpsSource)
    ? [...new Set(candidates)] : [];
  const applicability = [...step.species, ...step.locations].map(code => LABELS[code]).filter(Boolean);
  return (
    <li className="pwc-care-step-item">
      <details className="pwc-care-step-card">
        <summary>
          <span className="pwc-care-step-title">
            <span className="pwc-care-step-num" aria-hidden="true">{stepNumber}</span>
            <span>{step.title}</span>
          </span>
        </summary>
        <div className="pwc-care-step-body">
          {applicability.length > 0 && (
            <p className="pwc-care-step-tags">{applicability.join(' · ')}</p>
          )}
          <p>{sources.length ? instructions : step.instructions}</p>
          {sources.length > 0 && <ul aria-label="Nguồn tham chiếu">
            {sources.map(source => (
              <li key={source}><a href={source} target="_blank" rel="noopener noreferrer">{new URL(source).hostname}</a></li>
            ))}
          </ul>}
        </div>
      </details>
    </li>
  );
}

export function ServiceCareWorkflow({ workflow, stepPhotos = {} }) {
  return (
    <section className="pwc-detail-section pwc-service-care-workflow" id="care-workflow" tabIndex={-1} aria-labelledby="pwc-service-care-title">
      <div className="pwc-section-heading-row">
        <h2 id="pwc-service-care-title">Quy trình chăm sóc của dịch vụ</h2>
        <span className="pwc-section-sub">Chạm từng mục để xem hướng dẫn chi tiết</span>
      </div>
      <div className="pwc-detail-care-phases">
        {PHASES.map(([phase, label, iconName], phaseIndex) => {
          const steps = workflow.steps.filter(step => step.phase === phase);
          return steps.length > 0 && (
            <article key={phase} className="pwc-care-phase-card">
              <PhaseVisual
                photo={stepPhotos[phase]}
                stageNumber={phaseIndex + 1}
                label={label}
                iconName={iconName}
              />
              <div className="pwc-care-phase-head">
                <span className="pwc-care-phase-icon" aria-hidden="true">
                  <PwcServiceIcon name={iconName} size={22} />
                </span>
                <div>
                  <span className="pwc-care-phase-stage">Bước {phaseIndex + 1} · {steps.length} đầu việc</span>
                  <h3>{label}</h3>
                </div>
              </div>
              <ol>{steps.map((step, index) => <Step key={index} step={step} stepNumber={index + 1} />)}</ol>
            </article>
          );
        })}
      </div>
    </section>
  );
}
