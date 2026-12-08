import { useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { useT } from "../../i18n/useT";
import { validateMechanismArrows } from "../../engine/mechanismArrows";

interface MechanismCheckDialogProps {
  onClose: () => void;
}

/**
 * Read-only report of the curved/fishhook arrows in the drawing.
 *
 * The chemistry is in engine/mechanismArrows.ts, which infers what each arrow
 * end points at from geometry. This component only presents the findings and
 * lets a row select its arrow on the canvas. It deliberately offers no "fix"
 * action: an electron push is the student's hypothesis, so the checker
 * explains what looks inconsistent instead of rewriting the drawing.
 */
export function MechanismCheckDialog({ onClose }: MechanismCheckDialogProps) {
  const t = useT();
  const molecule = useMoleculeStore((s) => s.molecule);
  const annotations = useMoleculeStore((s) => s.annotations);
  const setSelectedAnnotationIds = useMoleculeStore((s) => s.setSelectedAnnotationIds);

  const result = useMemo(
    () => validateMechanismArrows(molecule, annotations),
    [molecule, annotations],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const arrowIndex = useMemo(() => {
    const map = new Map<string, number>();
    result.arrows.forEach((arrow, i) => map.set(arrow.id, i + 1));
    return map;
  }, [result.arrows]);

  const choose = (arrowId: string) => {
    setSelectedAnnotationIds(new Set([arrowId]));
  };

  const warnings = result.issues.filter((issue) => issue.severity === "warning");

  return createPortal(
    <div className="paste-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="paste-dialog mechanism-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("mechanism.title")}
      >
        <div className="paste-dialog__header">
          <h2>{t("mechanism.title")}</h2>
          <button type="button" className="paste-dialog__close" onClick={onClose} aria-label={t("shortcuts.close")}>
            <X size={18} />
          </button>
        </div>

        <div className="paste-dialog__body mechanism-body">
          <p className="mechanism-intro">{t("mechanism.intro")}</p>

          {result.arrowCount === 0 && <p className="mechanism-empty">{t("mechanism.noArrows")}</p>}

          {result.arrowCount > 0 && result.issues.length === 0 && (
            <p className="mechanism-clear">
              <CheckCircle2 size={18} aria-hidden="true" />
              {t("mechanism.allClear", { count: result.arrowCount })}
            </p>
          )}

          {result.issues.length > 0 && (
            <>
              <p className="mechanism-summary">
                {t("mechanism.issueCount", {
                  count: result.issues.length,
                  arrows: result.arrowCount,
                  warnings: warnings.length,
                })}
              </p>
              <ul className="mechanism-issues">
                {result.issues.map((issue) => {
                  const Icon = issue.severity === "warning" ? AlertTriangle : Info;
                  const text = t(issue.messageKey, issue.params);
                  return (
                    <li key={issue.id} className={`mechanism-issue mechanism-issue--${issue.severity}`}>
                      <span className="mechanism-issue__icon" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      <div className="mechanism-issue__text">
                        <span className="mechanism-issue__arrow">
                          {t("mechanism.arrowLabel", { index: arrowIndex.get(issue.arrowId) ?? "?" })}
                        </span>
                        <span>{text}</span>
                      </div>
                      <button
                        type="button"
                        className="mechanism-issue__select"
                        onClick={() => choose(issue.arrowId)}
                      >
                        {t("mechanism.selectArrow")}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          <p className="mechanism-caveat">{t("mechanism.caveat")}</p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
