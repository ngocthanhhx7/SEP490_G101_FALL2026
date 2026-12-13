export function SegmentedControl({ options, value, onChange, label, className = '' }) {
  return (
    <div role="group" aria-label={label} className={`pwc-segmented${className ? ` ${className}` : ''}`}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          disabled={option.disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
