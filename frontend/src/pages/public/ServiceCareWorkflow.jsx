import { CheckCheck, ClipboardList, HeartHandshake } from 'lucide-react';
import { SERVICE_LOCATION_LABELS } from '../../constants/service-locations.js';

const PHASES = [
  ['CHECK_IN', 'Tiếp nhận', ClipboardList],
  ['EXECUTION', 'Chăm sóc', HeartHandshake],
  ['CHECK_OUT', 'Bàn giao', CheckCheck]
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

export function ServiceCareWorkflow({ workflow }) {
  return (
    <section className="pwc-detail-section pwc-service-care-workflow" id="care-workflow" tabIndex={-1} aria-labelledby="pwc-service-care-title">
      <h2 id="pwc-service-care-title">Quy trình chăm sóc của dịch vụ</h2>
      <div className="pwc-detail-care-phases">
        {PHASES.map(([phase, label, PhaseIcon], phaseIndex) => {
          const steps = workflow.steps.filter(step => step.phase === phase);
          return steps.length > 0 && (
            <article key={phase} className="pwc-care-phase-card">
              <div className="pwc-care-phase-head">
                <span className="pwc-care-phase-icon" aria-hidden="true">
                  <PhaseIcon size={18} />
                </span>
                <div>
                  <span className="pwc-care-phase-stage">Bước {phaseIndex + 1}</span>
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
