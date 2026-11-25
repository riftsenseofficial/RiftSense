import { useId, useState, type ReactNode } from "react";

export function BuildSection({ title, className, children }: { title: string; className: string; children: ReactNode }) {
  const contentId = useId();
  const [expanded, setExpanded] = useState(true);

  return <section className={className} aria-label={title}>
    <h2 className="build-section-heading">
      <button type="button" className="build-section-toggle" aria-expanded={expanded} aria-controls={contentId}
        onClick={() => setExpanded(!expanded)}>{title}<span className="build-switch-track" aria-hidden="true" /></button>
    </h2>
    <div id={contentId} hidden={!expanded}>{children}</div>
  </section>;
}
