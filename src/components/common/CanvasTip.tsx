import { Lightbulb, X } from "lucide-react";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { useT } from "../../i18n/useT";

/**
 * One-line discoverability hint shown over an empty-ish canvas until the
 * person dismisses it. The welcome tour explains the layout, but nothing
 * afterwards tells a new user what the drawing can actually do; this points
 * at the three analyses that are hardest to stumble onto (search/name, NMR
 * prediction and the 3D view).
 *
 * The dismissed flag is persisted separately from the tour flag, so
 * replaying the tour doesn't bring the tip back, and existing users still
 * see it once after upgrading.
 */
export function CanvasTip() {
  const t = useT();
  const dismissed = useMoleculeStore((s) => s.canvasTipDismissed);
  const dismiss = useMoleculeStore((s) => s.dismissCanvasTip);

  if (dismissed) return null;

  return (
    <div className="canvas-tip" role="note">
      <Lightbulb size={15} className="canvas-tip__icon" aria-hidden="true" />
      <span className="canvas-tip__text">{t("canvasTip.try")}</span>
      <button
        type="button"
        className="canvas-tip__dismiss"
        onClick={dismiss}
        aria-label={t("canvasTip.dismiss")}
        title={t("canvasTip.dismiss")}
      >
        <X size={14} />
      </button>
    </div>
  );
}
