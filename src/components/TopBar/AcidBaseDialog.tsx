import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { useT } from "../../i18n/useT";
import {
  analyzeAcidBase,
  evaluateAcidBase,
  protonationStateAt,
  type EvaluatedAcidBaseSite,
} from "../../engine/acidBase";
import { moleculeToSvg } from "../../io/structureSvg";

interface AcidBaseDialogProps {
  onClose: () => void;
}

const PH_PRESETS = [
  { id: "stomach", value: 1.5 },
  { id: "blood", value: 7.4 },
  { id: "ammonia", value: 11.5 },
] as const;

function formatCharge(value: number): string {
  if (Math.abs(value) < 0.005) return "0.00";
  const sign = value > 0 ? "+" : "−";
  return `${sign}${Math.abs(value).toFixed(2)}`;
}

function chargeTone(value: number): string {
  if (value > 0.05) return "positive";
  if (value < -0.05) return "negative";
  return "neutral";
}

/**
 * Acid–base / pH explorer: a pH slider over the drawing's recognised
 * ionizable groups, showing each group's protonation state and the
 * molecule's average net charge.
 *
 * The site perception and Henderson–Hasselbalch arithmetic live in
 * engine/acidBase.ts; this dialog only chooses a pH, formats the fractions,
 * and lets a row select the atom it describes on the canvas. Results are
 * read-only: the drawing is never rewritten to match the predicted state.
 */
export function AcidBaseDialog({ onClose }: AcidBaseDialogProps) {
  const t = useT();
  const molecule = useMoleculeStore((s) => s.molecule);
  const setSelected = useMoleculeStore((s) => s.setSelected);
  const [pH, setPH] = useState(7.4);

  const analysis = useMemo(() => analyzeAcidBase(molecule), [molecule]);
  const state = useMemo(
    () => (analysis.status === "ok" ? evaluateAcidBase(analysis, pH) : null),
    [analysis, pH],
  );
  const previewSvg = useMemo(
    () => (state ? moleculeToSvg(protonationStateAt(molecule, state)) : null),
    [molecule, state],
  );
  // A zwitterion is the teaching headline for amino acids: one group has
  // lost a proton while another has gained one, so the molecule is neutral
  // overall but carries both charges.
  const isZwitterion =
    !!state &&
    state.sites.some((site) => site.type === "acid" && site.dominant === "deprotonated") &&
    state.sites.some((site) => site.type === "base" && site.dominant === "protonated");

  // Stable 1-based drawing order, the same "O3, N7" convention used by the
  // stereo and VSEPR panels. Not an IUPAC locant.
  const atomIndex = useMemo(() => {
    const map = new Map<string, number>();
    Object.keys(molecule.atoms).forEach((id, i) => map.set(id, i + 1));
    return map;
  }, [molecule]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const selectSite = (site: EvaluatedAcidBaseSite) => {
    setSelected(new Set([site.atomId]));
  };

  return createPortal(
    <div className="paste-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="paste-dialog acidbase-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("acidBase.title")}
      >
        <div className="paste-dialog__header">
          <h2>{t("acidBase.title")}</h2>
          <button type="button" className="paste-dialog__close" onClick={onClose} aria-label={t("shortcuts.close")}>
            <X size={18} />
          </button>
        </div>

        <div className="paste-dialog__body acidbase-body">
          <p className="acidbase-intro">{t("acidBase.intro")}</p>

          {analysis.status === "empty" && <p className="acidbase-empty">{t("acidBase.empty")}</p>}

          {analysis.status === "ok" && state && (
            <>
              <div className="acidbase-ph">
                <div className="acidbase-ph__row">
                  <span className="acidbase-ph__label">{t("acidBase.pH")}</span>
                  <strong className="acidbase-ph__value">{pH.toFixed(1)}</strong>
                </div>
                <input
                  className="acidbase-slider"
                  type="range"
                  min={0}
                  max={14}
                  step={0.1}
                  value={pH}
                  aria-label={t("acidBase.pH")}
                  onChange={(e) => setPH(Number(e.target.value))}
                />
                <div className="acidbase-presets" aria-label={t("acidBase.presets")}>
                  <span className="acidbase-presets__label">{t("acidBase.presets")}</span>
                  {PH_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`acidbase-preset${Math.abs(pH - preset.value) < 0.05 ? " acidbase-preset--active" : ""}`}
                      onClick={() => setPH(preset.value)}
                    >
                      {t(`acidBase.preset.${preset.id}`)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="acidbase-summary">
                <div className="acidbase-charge">
                  <span className="acidbase-charge__label">{t("acidBase.netCharge")}</span>
                  <strong className={`acidbase-charge__value acidbase-charge__value--${chargeTone(state.netCharge)}`}>
                    {formatCharge(state.netCharge)}
                  </strong>
                </div>
                {state.fixedCharge !== 0 && (
                  <div className="acidbase-fixed">
                    <span className="acidbase-fixed__label">{t("acidBase.fixedCharge")}</span>
                    <span className="acidbase-fixed__value">{formatCharge(state.fixedCharge)}</span>
                  </div>
                )}
              </div>

              <div className="acidbase-preview">
                <div className="acidbase-preview__head">
                  <span className="acidbase-preview__title">
                    {t("acidBase.previewCaption", { pH: pH.toFixed(1) })}
                  </span>
                  {isZwitterion && (
                    <span className="acidbase-preview__badge">{t("acidBase.zwitterion")}</span>
                  )}
                </div>
                {previewSvg ? (
                  <div
                    className="acidbase-preview__canvas"
                    role="img"
                    aria-label={t("acidBase.previewAlt", { pH: pH.toFixed(1) })}
                    dangerouslySetInnerHTML={{ __html: previewSvg }}
                  />
                ) : (
                  <p className="acidbase-preview__note">{t("acidBase.previewUnavailable")}</p>
                )}
              </div>

              {state.sites.length === 0 ? (
                <div className="acidbase-empty">
                  <p>{t("acidBase.noSites")}</p>
                  <p className="acidbase-note">{t("acidBase.noSitesHint")}</p>
                </div>
              ) : (
                <div className="acidbase-sites">
                  <span className="acidbase-section-title">{t("acidBase.sitesHeading")}</span>
                  {state.sites.map((site) => {
                    const chargedFraction =
                      site.type === "acid" ? site.fractionDeprotonated : site.fractionProtonated;
                    const percent = Math.round(chargedFraction * 100);
                    const tag = `${molecule.atoms[site.atomId]?.element ?? "?"}${atomIndex.get(site.atomId) ?? ""}`;
                    return (
                      <button
                        key={site.id}
                        type="button"
                        className={`acidbase-site acidbase-site--${site.type}`}
                        title={t("acidBase.siteHint", { atom: tag })}
                        onClick={() => selectSite(site)}
                      >
                        <span className="acidbase-site__tag">{tag}</span>
                        <span className="acidbase-site__body">
                          <span className="acidbase-site__top">
                            <span className="acidbase-site__kind">{t(`acidBase.kind.${site.kind}`)}</span>
                            <span className="acidbase-site__pka">
                              {t("acidBase.pKa", { value: site.pKa.toFixed(1) })}
                            </span>
                          </span>
                          <span className="acidbase-site__bar">
                            <span
                              className="acidbase-site__bar-fill"
                              style={{ width: `${Math.min(100, Math.max(0, chargedFraction * 100))}%` }}
                            />
                          </span>
                          <span className="acidbase-site__bottom">
                            <span>
                              {site.type === "acid"
                                ? t("acidBase.percentDeprotonated", { value: percent })
                                : t("acidBase.percentProtonated", { value: percent })}
                            </span>
                            <span className="acidbase-site__form">
                              {site.type === "acid"
                                ? site.dominant === "deprotonated" ? "A⁻" : "HA"
                                : site.dominant === "protonated" ? "BH⁺" : "B"}
                            </span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <p className="acidbase-caveat">{t("acidBase.caveat")}</p>
            </>
          )}
        </div>

        <div className="paste-dialog__footer">
          <button type="button" className="paste-dialog__cancel" onClick={onClose}>
            {t("acidBase.close")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
