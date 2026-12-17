import React, { useEffect } from "react";
import { X } from "lucide-react";

// Small presentational pieces shared by the banking screens (main.jsx) and the
// lending screens (loans.jsx). Nothing here knows about the API or the data model.

export function money(value) {
  return Number(value || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export function dateTime(value) {
  return value ? new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "-";
}

/** A plain YYYY-MM-DD due date, shown without the time-zone shift `new Date("2026-01-08")` would add. */
export function dateOnly(value) {
  return value ? new Date(`${String(value).slice(0, 10)}T00:00:00`).toLocaleDateString("en-US", { dateStyle: "medium" }) : "-";
}

export function statusClass(status) {
  return String(status).toLowerCase().replaceAll(" ", "-");
}

export function PageHead({ title, subtitle, children }) {
  return <div className="page-head"><div><h1>{title}</h1><p className="muted">{subtitle}</p></div>{children}</div>;
}

export function Metric({ label, value, testId }) {
  return <article className="metric" data-testid={testId}><div className="metric-label">{label}</div><div className="metric-value">{value}</div></article>;
}

export function Status({ value }) {
  return <span className={`status ${statusClass(value)}`}>{value}</span>;
}

export function Detail({ label, value }) {
  return <div className="detail-item"><div className="detail-label">{label}</div><div className="detail-value">{value}</div></div>;
}

export function Field({ label, children }) {
  return <div className="field"><label>{label}</label>{children}</div>;
}

export function FormInput({ label, type = "text", value = "", onChange, testId, className = "", required = false }) {
  return <div className={`field ${className}`}><label>{label}{required ? <span className="required-marker">*</span> : null}</label><input type={type} value={value || ""} data-testid={testId} onChange={(e) => onChange(e.target.value)} required={required} /></div>;
}

export function FormSelect({ label, options, value = "", onChange, testId, className = "", required = false }) {
  return <div className={`field ${className}`}><label>{label}{required ? <span className="required-marker">*</span> : null}</label><select value={value || ""} data-testid={testId} onChange={(e) => onChange(e.target.value)} required={required}><option value="">Select</option>{options.map((option) => <option key={option}>{option}</option>)}</select></div>;
}

/**
 * Popup shell for record details. `blocked` is set while a confirmation dialog
 * sits on top, so Escape closes that one first rather than yanking this away
 * from underneath it.
 */
export function DetailDialog({ title, subtitle, status, onClose, blocked, testId, children }) {
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape" && !blocked) onClose();
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, blocked]);

  return (
    <div
      className="modal-backdrop detail-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid={testId}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !blocked) onClose();
      }}
    >
      <div className="modal modal-wide">
        <header className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p className="muted">{subtitle}</p> : null}
          </div>
          <div className="modal-head-actions">
            {status}
            <button type="button" className="icon-button" data-testid="close-detail" aria-label="Close details" onClick={onClose}><X size={18} /></button>
          </div>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
