/** Label + control + hint/error. Pass the control as children; `id` ties the label to it. */
export default function FormField({ id, label, hint, error, children, wide = false }) {
  return (
    <div className={`adm-field${wide ? ' adm-field-wide' : ''}${error ? ' adm-field-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? <p className="adm-field-msg">{error}</p> : hint ? <p className="adm-field-hint">{hint}</p> : null}
    </div>
  );
}
