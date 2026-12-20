import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, X } from "lucide-react";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { useT } from "../../i18n/useT";
import {
  analyzeAcidBase,
  evaluateAcidBase,
  protonationStateAt,
  type EvaluatedAcidBaseSite,
} from "../../engine/acidBase";
import { moleculeToSvg } from "../../io/structureSvg";
import { useMoleculeScope } from "../../hooks/useMoleculeScope";
import { MoleculeScopePicker } from "../common/MoleculeScopePicker";
import { StructurePreview } from "../common/StructurePreview";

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

/** Two decimals is enough for any pKa a textbook exercise uses, while
 *  keeping the row compact. Whole-ish values stay short ("4.5", "12.35"). */
function formatPKa(value: number): string {
  return String(Number(value.toFixed(2)));
}

interface PKaEditorProps {
  site: EvaluatedAcidBaseSite;
  atomTag: string;
  overridden: boolean;
  onCommit: (value: number | null) => void;
}

/**
 * A small editable pKa field for one ionizable group.
 *
 * The draft is local until blur or Enter, so typing "12.5" is one undo step
 * rather than four. Escape cancels the edit without closing the dialog
 * (the dialog's document-level Escape handler is stopped here).
 */
function PKaEditor({ site, atomTag, overridden, onCommit }: PKaEditorProps) {
  const t = useT();
  const [draft, setDraft] = useState(() => formatPKa(site.pKa));
  const cancelled = useRef(false);

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
      setDraft(formatPKa(site.pKa));
      return;
    }
    const raw = draft.trim().replace(",", ".");
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value < -10 || value > 30) {
      setDraft(formatPKa(site.pKa));
      return;
    }
    const rounded = Math.round(value * 100) / 100;
    if (Math.abs(rounded - site.pKa) < 0.0001) {
      setDraft(formatPKa(site.pKa));
      return;
    }
    onCommit(rounded);
  };

  const hint = overridden
    ? t("acidBase.pKaCustomHint", { value: formatPKa(site.defaultPKa) })
    : t("acidBase.pKaDefaultHint", { value: formatPKa(site.defaultPKa) });

  return (
    <div className="acidbase-site__pka-edit">
      <span className="acidbase-site__pka-label">pKa</span>
      <div className="acidbase-site__pka-row">
        <input
          className={`acidbase-site__pka-input${overridden ? " acidbase-site__pka-input--custom" : ""}`}
          type="number"
          min={-10}
          max={30}
          step="any"
          value={draft}
          title={hint}
          aria-label={t("acidBase.pKaEdit", { atom: atomTag })}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              cancelled.current = true;
              e.currentTarget.blur();
            }
          }}
        />
        {overridden && (
          <button
            type="button"
            className="acidbase-site__pka-reset"
            title={t("acidBase.resetPKa", { value: formatPKa(site.defaultPKa) })}
            aria-label={t("acidBase.resetPKa", { value: formatPKa(site.defaultPKa) })}
            onClick={() => onCommit(null)}
          >
            <RotateCcw size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Acid–base / pH explorer: a pH slider over the drawing's recognised
 * ionizable groups, showing each group's protonation state and the
 * molecule's average net charge.
 *
 * The site perception and Henderson–Hasselbalch arithmetic live in
 * engine/acidBase.ts; this dialog only chooses a pH and how percentages are
 * worded, formats the fractions, and lets a row select the atom it describes
 * on the canvas. Results are read-only: the drawing is never rewritten to
 * match the predicted state.
 */
export function AcidBaseDialog({ onClose }: AcidBaseDialogProps) {
  const t = useT();
  const setSelected = useMoleculeStore((s) => s.setSelected);
  const setAtomAcidBasePKa = useMoleculeStore((s) => s.setAtomAcidBasePKa);
  const { scopes, scope, index: scopeIndex, choose: chooseScope } = useMoleculeScope();
  const molecule = scope?.molecule ?? null;
  const [pH, setPH] = useState(7.4);
  const [percentTerm, setPercentTerm] = useState<"protonated" | "deprotonated">("protonated");
  const [selectedSiteId, setSelectedSiteId] = useState<string | null>(null);

  const analysis = useMemo(
    () => (molecule ? analyzeAcidBase(molecule) : { status: "empty" as const }),
    [molecule],
  );
  const state = useMemo(
    () => (analysis.status === "ok" ? evaluateAcidBase(analysis, pH) : null),
    [analysis, pH],
  );
  const activeSite = state?.sites.find((site) => site.id === selectedSiteId) ?? null;
  const previewMolecule = useMemo(
    () => (molecule && state ? protonationStateAt(molecule, state) : null),
    [molecule, state],
  );
  const previewSvg = useMemo(
    () =>
      previewMolecule
        ? moleculeToSvg(previewMolecule, { highlightAtomId: activeSite?.atomId ?? null })
        : null,
    [previewMolecule, activeSite?.atomId],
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
    Object.keys(molecule?.atoms ?? {}).forEach((id, i) => map.set(id, i + 1));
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
    setSelectedSiteId(site.id);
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

          <MoleculeScopePicker scopes={scopes} activeIndex={scopeIndex} onChoose={chooseScope} />

          {analysis.status === "empty" && <p className="acidbase-empty">{t("acidBase.empty")}</p>}

          {analysis.status === "ok" && state && (
            <div className="acidbase-layout">
              <div className="acidbase-top-col">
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
              </div>

              <div className="acidbase-preview-col">
                <StructurePreview
                  title={t("acidBase.previewCaption", { pH: pH.toFixed(1) })}
                  alt={t("acidBase.previewAlt", { pH: pH.toFixed(1) })}
                  svg={previewSvg}
                  unavailable={t("acidBase.previewUnavailable")}
                  badge={isZwitterion ? t("acidBase.zwitterion") : null}
                />
              </div>

              <div className="acidbase-sites-col">
                {state.sites.length === 0 ? (
                  <div className="acidbase-empty">
                    <p>{t("acidBase.noSites")}</p>
                    <p className="acidbase-note">{t("acidBase.noSitesHint")}</p>
                  </div>
                ) : (
                  <div className="acidbase-sites">
                    <div className="acidbase-sites__head">
                      <span className="acidbase-section-title">{t("acidBase.sitesHeading")}</span>
                      <div
                        className="acidbase-percent-toggle"
                        role="group"
                        aria-label={t("acidBase.percentTermLabel")}
                        title={t("acidBase.percentTermLabel")}
                      >
                        <button
                          type="button"
                          className={`acidbase-percent-toggle__btn${percentTerm === "protonated" ? " acidbase-percent-toggle__btn--active" : ""}`}
                          aria-pressed={percentTerm === "protonated"}
                          onClick={() => setPercentTerm("protonated")}
                        >
                          {t("acidBase.percentTermProtonated")}
                        </button>
                        <button
                          type="button"
                          className={`acidbase-percent-toggle__btn${percentTerm === "deprotonated" ? " acidbase-percent-toggle__btn--active" : ""}`}
                          aria-pressed={percentTerm === "deprotonated"}
                          onClick={() => setPercentTerm("deprotonated")}
                        >
                          {t("acidBase.percentTermDeprotonated")}
                        </button>
                      </div>
                    </div>
                    {state.sites.map((site) => {
                      const shownFraction =
                        percentTerm === "protonated"
                          ? site.fractionProtonated
                          : site.fractionDeprotonated;
                      const percent = Math.round(shownFraction * 100);
                      const tag = `${molecule?.atoms[site.atomId]?.element ?? "?"}${atomIndex.get(site.atomId) ?? ""}`;
                      const overridden = typeof molecule?.atoms[site.atomId]?.acidBasePKa === "number";
                      const isActive = site.id === activeSite?.id;
                      return (
                        <div
                          key={site.id}
                          className={`acidbase-site acidbase-site--${site.type}${isActive ? " acidbase-site--active" : ""}`}
                        >
                          <button
                            type="button"
                            className="acidbase-site__main"
                            title={t("acidBase.siteHint", { atom: tag })}
                            aria-pressed={isActive}
                            onClick={() => selectSite(site)}
                          >
                            <span className="acidbase-site__tag">{tag}</span>
                            <span className="acidbase-site__body">
                              <span className="acidbase-site__top">
                                <span className="acidbase-site__kind">
                                  {t(`acidBase.kind.${site.kind}`)}
                                  {overridden && (
                                    <span className="acidbase-site__custom">{t("acidBase.custom")}</span>
                                  )}
                                </span>
                              </span>
                              <span className="acidbase-site__bar">
                                <span
                                  className="acidbase-site__bar-fill"
                                  style={{ width: `${Math.min(100, Math.max(0, shownFraction * 100))}%` }}
                                />
                              </span>
                              <span className="acidbase-site__bottom">
                                <span>
                                  {percentTerm === "protonated"
                                    ? t("acidBase.percentProtonated", { value: percent })
                                    : t("acidBase.percentDeprotonated", { value: percent })}
                                </span>
                                <span className="acidbase-site__form">
                                  {site.type === "acid"
                                    ? site.dominant === "deprotonated" ? "A⁻" : "HA"
                                    : site.dominant === "protonated" ? "BH⁺" : "B"}
                                </span>
                              </span>
                            </span>
                          </button>
                          <PKaEditor
                            key={`${site.id}:${site.pKa}`}
                            site={site}
                            atomTag={tag}
                            overridden={overridden}
                            onCommit={(value) => setAtomAcidBasePKa(site.atomId, value)}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                <p className="acidbase-caveat">{t("acidBase.caveat")}</p>
              </div>
            </div>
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
