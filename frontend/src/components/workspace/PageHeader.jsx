export function PageHeader({ id, title, description, actions, className = '' }) {
  return (
    <header className={`workspace-page-heading${className ? ` ${className}` : ''}`}>
      <div>
        <h1 id={id}>{title}</h1>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="workspace-heading-actions">{actions}</div> : null}
    </header>
  );
}
