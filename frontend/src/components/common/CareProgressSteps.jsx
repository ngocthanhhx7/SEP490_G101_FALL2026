import './care-progress-steps.css';

export function CareProgressSteps({ steps, current, completedCount = current, complete = false }) {
  return <ol className="care-progress-steps" aria-label="Tiến độ chăm sóc">{steps.map((step, index) => {
    const done = complete || index < completedCount;
    const active = !complete && !done && index === current;
    return <li key={step} className={done ? 'is-complete' : active ? 'is-current' : ''} aria-current={active ? 'step' : undefined}>
      <span className="care-progress-steps__marker" aria-hidden="true">{done ? '✓' : index + 1}</span><span>{step}</span>
    </li>;
  })}</ol>;
}
