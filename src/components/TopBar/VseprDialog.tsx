import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { useT } from "../../i18n/useT";
import {
  analyzeVsepr,
  type VseprCenter,
} from "../../engine/vsepr";
import { moleculeToSvg } from "../../io/structureSvg";
import { useMoleculeScope } from "../../hooks/useMoleculeScope";
import { MoleculeScopePicker } from "../common/MoleculeScopePicker";
import { StructurePreview } from "../common/StructurePreview";
import type { BondOrder } from "../../types/chemistry";

interface VseprDialogProps {
  onClose: () => void;
}

const BOND_ORDER_SYMBOL: Record<BondOrder, string> = {
  1: "–",
  2: "=",
  3: "≡",
};

function formatAngle(value: number): string {
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}°`;
}

function drawnAngleText(center: VseprCenter): string {
  const angles = center.drawnAngles;
  if (!angles) return "—";
  return angles.min === angles.max
    ? formatAngle(angles.min)
    : `${formatAngle(angles.min)}–${formatAngle(angles.max)}`;
}

/**
 * The VSEPR panel: one row per main-group atom that has enough electron
 * domains to have a shape, with the standard teaching readout — steric
 * number, lone pairs, electron-domain geometry, molecular geometry,
 * hybridization, ideal vs. drawn angle, and bond polarity.
 *
 * The chemistry lives in engine/vsepr.ts so it can be tested without a
 * dialog. This component is only the readout: choosing a central atom,
 * formatting the values, and letting a row select that atom on the canvas
 * so the student can see which one is being described.
 *
 * It is deliberately a dialog rather than another popover: the atom list and
 * the detail grid are both long, and this is a topic a student works through
 * atom by atom rather than glances at.
 */
export function VseprDialog({ onClose }: VseprDialogProps) {
  const t = useT();
  const setSelected = useMoleculeStore((s) => s.setSelected);
  const { scopes, scope, index: scopeIndex, choose: chooseScope } = useMoleculeScope();
  const molecule = scope?.molecule ?? null;

  const analysis = useMemo(
    () => (molecule ? analyzeVsepr(molecule) : { status: "empty" as const }),
    [molecule],
  );
  const centers = analysis.status === "ok" ? analysis.centers : [];

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showLonePairs, setShowLonePairs] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Stable 1-based drawing order — the same "C1, N2" convention the stereo
  // section uses. It is not an IUPAC locant and isn't presented as one.
  const atomIndex = useMemo(() => {
    const map = new Map<string, number>();
    Object.keys(molecule?.atoms ?? {}).forEach((id, i) => map.set(id, i + 1));
    return map;
  }, [molecule]);

  // The most substituted center is the one a student is most likely to be
  // asking about; the list is sorted the same way so it is always first.
  // Sorting on every render is cheaper than memoizing a small list and
  // keeps the "centers" derivation from creating a needless dependency.
  const ordered = [...centers].sort(
    (a, b) =>
      b.bondingDomains - a.bondingDomains ||
      b.stericNumber - a.stericNumber ||
      (atomIndex.get(a.atomId) ?? 0) - (atomIndex.get(b.atomId) ?? 0),
  );

  const active = ordered.find((c) => c.atomId === selectedId) ?? ordered[0] ?? null;
  const activeAtomId = active?.atomId ?? null;
  const canShowLonePairs = !!active && active.lonePairs > 0;
  const showActiveLonePairs = showLonePairs && canShowLonePairs;
  // Regenerating the depictor output here (rather than in a memo) is cheap
  // for dialog-sized structures and keeps the ring in step with the active
  // centre without an awkward dependency on a value derived from a sort.
  const previewSvg = molecule
    ? moleculeToSvg(molecule, {
        highlightAtomId: activeAtomId,
        lonePairs:
          showActiveLonePairs && active
            ? { atomId: active.atomId, pairs: active.lonePairs }
            : null,
      })
    : null;

  const choose = (center: VseprCenter) => {
    setSelectedId(center.atomId);
    setSelected(new Set([center.atomId]));
  };

  return createPortal(
    <div className="paste-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="paste-dialog vsepr-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("vsepr.title")}
      >
        <div className="paste-dialog__header">
          <h2>{t("vsepr.title")}</h2>
          <button type="button" className="paste-dialog__close" onClick={onClose} aria-label={t("shortcuts.close")}>
            <X size={18} />
          </button>
        </div>

        <div className="paste-dialog__body vsepr-body">
          <p className="vsepr-intro">{t("vsepr.intro")}</p>

          <MoleculeScopePicker scopes={scopes} activeIndex={scopeIndex} onChoose={chooseScope} />

          {analysis.status === "empty" && <p className="vsepr-empty">{t("vsepr.empty")}</p>}
          {analysis.status === "unavailable" && (
            <p className="vsepr-empty">{t("vsepr.unavailable")}</p>
          )}

          {analysis.status === "ok" && active ? (
            <div className="vsepr-layout">
              <div className="vsepr-preview-col">
                <div className="vsepr-preview-toolbar">
                  <span className="vsepr-section__title">{t("vsepr.lonePairs")}</span>
                  <button
                    type="button"
                    className={`vsepr-lonepair-toggle${showActiveLonePairs ? " vsepr-lonepair-toggle--active" : ""}`}
                    aria-pressed={showActiveLonePairs}
                    disabled={!canShowLonePairs}
                    title={canShowLonePairs ? t("vsepr.showLonePairs") : t("vsepr.noLonePairs")}
                    onClick={() => setShowLonePairs((shown) => !shown)}
                  >
                    {t("vsepr.showLonePairs")}
                  </button>
                </div>
                <StructurePreview
                  title={t("vsepr.previewCaption")}
                  alt={
                    showActiveLonePairs
                      ? t("vsepr.previewAltLonePairs")
                      : t("vsepr.previewAlt")
                  }
                  svg={previewSvg}
                  unavailable={t("vsepr.previewUnavailable")}
                />
              </div>

              <div className="vsepr-side-col">
                <div className="vsepr-atoms" role="tablist" aria-label={t("vsepr.atomsHeading")}>
                  {ordered.map((center) => {
                    const tag = `${center.element}${atomIndex.get(center.atomId) ?? ""}`;
                    return (
                      <button
                        key={center.atomId}
                        type="button"
                        role="tab"
                        aria-selected={center.atomId === active.atomId}
                        className={`vsepr-atom${center.atomId === active.atomId ? " vsepr-atom--active" : ""}`}
                        onClick={() => choose(center)}
                      >
                        <span className="vsepr-atom__tag">{tag}</span>
                        <span className="vsepr-atom__shape">
                          {t(`vsepr.geometry.${center.molecularGeometry}`)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <VseprDetails center={active} tag={`${active.element}${atomIndex.get(active.atomId) ?? ""}`} />
              </div>
            </div>
          ) : (
            molecule && (
              <StructurePreview
                title={t("vsepr.previewCaption")}
                alt={t("vsepr.previewAlt")}
                svg={previewSvg}
                unavailable={t("vsepr.previewUnavailable")}
              />
            )
          )}
        </div>

        <div className="paste-dialog__footer">
          <button type="button" className="paste-dialog__cancel" onClick={onClose}>
            {t("vsepr.close")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function VseprDetails({ center, tag }: { center: VseprCenter; tag: string }) {
  const t = useT();

  return (
    <div className="vsepr-details">
      <div className="vsepr-details__head">
        <span className="vsepr-details__tag">{tag}</span>
        <div className="vsepr-details__title">
          <strong>{t(`vsepr.geometry.${center.molecularGeometry}`)}</strong>
          <span className="vsepr-details__notation">
            {center.notation}
            {center.charge !== 0 && ` · ${center.charge > 0 ? "+" : ""}${center.charge}`}
          </span>
        </div>
      </div>

      <div className="vsepr-grid">
        <Stat label={t("vsepr.stericNumber")} value={String(center.stericNumber)} />
        <Stat label={t("vsepr.lonePairs")} value={String(center.lonePairs)} />
        <Stat label={t("vsepr.hybridization")} value={center.hybridization} />
        <Stat
          label={t("vsepr.electronGeometry")}
          value={t(`vsepr.geometry.${center.electronGeometry}`)}
        />
        <Stat label={t("vsepr.idealAngle")} value={center.idealAngle} />
        <Stat label={t("vsepr.drawnAngle")} value={drawnAngleText(center)} />
        <Stat
          label={t("vsepr.dipole")}
          value={t(center.dipole === "polar" ? "vsepr.dipolePolar" : "vsepr.dipoleNonpolar")}
          tone={center.dipole === "polar" ? "warn" : "ok"}
        />
      </div>

      {center.implicitHydrogens > 0 && (
        <p className="vsepr-note">
          {t("vsepr.implicitH", { count: center.implicitHydrogens })}
        </p>
      )}

      <div className="vsepr-section">
        <span className="vsepr-section__title">{t("vsepr.bondPolarity")}</span>
        {center.bonds.length === 0 ? (
          <p className="vsepr-note">{t("vsepr.noBonds")}</p>
        ) : (
          <div className="vsepr-bonds">
            {center.bonds.map((bond) => (
              <div className="vsepr-bond" key={bond.atomId + bond.order}>
                <span className="vsepr-bond__pair">
                  {center.element}
                  {BOND_ORDER_SYMBOL[bond.order]}
                  {bond.element}
                </span>
                <span className="vsepr-bond__delta">
                  {t("vsepr.deltaEN", { value: bond.delta.toFixed(2) })}
                </span>
                <span className={`vsepr-polarity vsepr-polarity--${bond.polarity}`}>
                  {t(`vsepr.polarity.${bond.polarity}`)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="vsepr-caveat">{t("vsepr.caveat")}</p>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "ok" | "warn";
}) {
  return (
    <div className="vsepr-stat">
      <span className="vsepr-stat__label">{label}</span>
      <span className={`vsepr-stat__value${tone ? ` vsepr-stat__value--${tone}` : ""}`}>{value}</span>
    </div>
  );
}
