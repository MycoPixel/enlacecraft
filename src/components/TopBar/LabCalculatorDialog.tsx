import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Calculator, X } from "lucide-react";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { useT } from "../../i18n/useT";
import { computeMolecularWeight } from "../../model/valence";
import {
  dilutionFinalConcentration,
  dilutionFinalVolume,
  limitingReagent,
  molarityFrom,
  molesFromMass,
  percentYield,
  toSignificantFigures,
} from "../../model/labMath";

type Mode = "molarity" | "dilution" | "limiting" | "yield";

interface LabCalculatorDialogProps {
  onClose: () => void;
}

/** Parses a half-typed field: empty means "not given", anything non-finite is
 * ignored rather than becoming NaN in a result. */
function num(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** A blank stoichiometric coefficient is conventionally 1. */
function coefficient(text: string): number | null {
  return text.trim() === "" ? 1 : num(text);
}

function fmt(value: number | null): string {
  return value === null ? "—" : toSignificantFigures(value, 3);
}

/**
 * The teaching lab calculator: the four numerical chores a chemistry course
 * repeats — mass ↔ moles ↔ molarity, dilution, limiting reagent and percent
 * yield — with the arithmetic kept in model/labMath.ts so it can be tested
 * without a dialog.
 *
 * Numbers come out at three significant figures on purpose. That is the
 * convention students are graded on, and it quietly keeps the tool from
 * pretending a bench measurement was more precise than it was.
 */
export function LabCalculatorDialog({ onClose }: LabCalculatorDialogProps) {
  const t = useT();
  const molecule = useMoleculeStore((s) => s.molecule);

  const [mode, setMode] = useState<Mode>("molarity");
  const [dilutionSolve, setDilutionSolve] = useState<"c2" | "v2">("c2");

  const [mass, setMass] = useState("");
  const [molarMass, setMolarMass] = useState("");
  const [volume, setVolume] = useState("");

  const [c1, setC1] = useState("");
  const [v1, setV1] = useState("");
  const [c2, setC2] = useState("");
  const [v2, setV2] = useState("");

  const [aMoles, setAMoles] = useState("");
  const [aCoeff, setACoeff] = useState("");
  const [bMoles, setBMoles] = useState("");
  const [bCoeff, setBCoeff] = useState("");
  const [productCoeff, setProductCoeff] = useState("");

  const [actual, setActual] = useState("");
  const [theoretical, setTheoretical] = useState("");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const molarity = useMemo(() => {
    const m = num(mass);
    const mm = num(molarMass);
    const v = num(volume);
    const moles = m !== null && mm !== null ? molesFromMass(m, mm) : null;
    const concentration = moles !== null && v !== null ? molarityFrom(moles, v) : null;
    return { moles, concentration };
  }, [mass, molarMass, volume]);

  const dilution = useMemo(() => {
    const initialC = num(c1);
    const initialV = num(v1);
    if (dilutionSolve === "c2") {
      const finalV = num(v2);
      return {
        value:
          initialC !== null && initialV !== null && finalV !== null
            ? dilutionFinalConcentration(initialC, initialV, finalV)
            : null,
        unit: "mol/L",
      };
    }
    const finalC = num(c2);
    return {
      value:
        initialC !== null && initialV !== null && finalC !== null
          ? dilutionFinalVolume(initialC, initialV, finalC)
          : null,
      unit: "mL",
    };
  }, [c1, v1, c2, v2, dilutionSolve]);

  const limiting = useMemo(() => {
    const a = num(aMoles);
    const ac = coefficient(aCoeff);
    const b = num(bMoles);
    const bc = coefficient(bCoeff);
    if (a === null || ac === null || b === null || bc === null) return null;
    const result = limitingReagent(a, ac, b, bc);
    if (!result) return null;
    const product = coefficient(productCoeff);
    return {
      ...result,
      productMoles: product !== null ? result.extent * product : null,
    };
  }, [aMoles, aCoeff, bMoles, bCoeff, productCoeff]);

  const yieldPercent = useMemo(() => {
    const a = num(actual);
    const th = num(theoretical);
    return a !== null && th !== null ? percentYield(a, th) : null;
  }, [actual, theoretical]);

  const useDrawingMolarMass = () => {
    if (Object.keys(molecule.atoms).length === 0) return;
    setMolarMass(String(Number(computeMolecularWeight(molecule).toFixed(3))));
  };

  return createPortal(
    <div className="paste-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="paste-dialog lab-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("lab.title")}
      >
        <div className="paste-dialog__header">
          <h2>{t("lab.title")}</h2>
          <button type="button" className="paste-dialog__close" onClick={onClose} aria-label={t("shortcuts.close")}>
            <X size={18} />
          </button>
        </div>

        <div className="lab-tabs" role="tablist">
          {(["molarity", "dilution", "limiting", "yield"] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              className={`lab-tab${mode === id ? " lab-tab--active" : ""}`}
              onClick={() => setMode(id)}
            >
              {t(`lab.tab.${id}`)}
            </button>
          ))}
        </div>

        <div className="paste-dialog__body lab-body">
          {mode === "molarity" && (
            <>
              <div className="lab-fields">
                <Field label={t("lab.mass")} value={mass} onChange={setMass} unit="g" />
                <Field label={t("lab.molarMass")} value={molarMass} onChange={setMolarMass} unit="g/mol" />
                <Field label={t("lab.volume")} value={volume} onChange={setVolume} unit="L" />
              </div>
              <button type="button" className="lab-use-mol" onClick={useDrawingMolarMass} disabled={Object.keys(molecule.atoms).length === 0}>
                <Calculator size={14} />
                {t("lab.useMolarMass")}
              </button>
              <ResultGrid>
                <Result label={t("lab.moles")} value={fmt(molarity.moles)} unit="mol" />
                <Result label={t("lab.concentration")} value={fmt(molarity.concentration)} unit="mol/L" />
              </ResultGrid>
            </>
          )}

          {mode === "dilution" && (
            <>
              <div className="lab-solve">
                <button
                  type="button"
                  className={`lab-solve__option${dilutionSolve === "c2" ? " lab-solve__option--active" : ""}`}
                  onClick={() => setDilutionSolve("c2")}
                >
                  {t("lab.solveConcentration")}
                </button>
                <button
                  type="button"
                  className={`lab-solve__option${dilutionSolve === "v2" ? " lab-solve__option--active" : ""}`}
                  onClick={() => setDilutionSolve("v2")}
                >
                  {t("lab.solveVolume")}
                </button>
              </div>
              <div className="lab-fields">
                <Field label={t("lab.c1")} value={c1} onChange={setC1} unit="mol/L" />
                <Field label={t("lab.v1")} value={v1} onChange={setV1} unit="mL" />
                {dilutionSolve === "c2" ? (
                  <Field label={t("lab.v2")} value={v2} onChange={setV2} unit="mL" />
                ) : (
                  <Field label={t("lab.c2")} value={c2} onChange={setC2} unit="mol/L" />
                )}
              </div>
              <ResultGrid>
                <Result
                  label={dilutionSolve === "c2" ? t("lab.concentration") : t("lab.finalVolume")}
                  value={fmt(dilution.value)}
                  unit={dilution.unit}
                />
              </ResultGrid>
            </>
          )}

          {mode === "limiting" && (
            <>
              <p className="lab-note">{t("lab.limitingHint")}</p>
              <div className="lab-fields">
                <Field label={t("lab.aMoles")} value={aMoles} onChange={setAMoles} unit="mol" />
                <Field label={t("lab.aCoeff")} value={aCoeff} onChange={setACoeff} placeholder="1" />
                <Field label={t("lab.bMoles")} value={bMoles} onChange={setBMoles} unit="mol" />
                <Field label={t("lab.bCoeff")} value={bCoeff} onChange={setBCoeff} placeholder="1" />
                <Field label={t("lab.productCoeff")} value={productCoeff} onChange={setProductCoeff} placeholder="1" />
              </div>
              {limiting ? (
                <>
                  <ResultGrid>
                    <Result label={t("lab.limitingReagent")} value={t(`lab.limiting.${limiting.limiting}`)} />
                    <Result label={t("lab.productMoles")} value={fmt(limiting.productMoles)} unit="mol" />
                    <Result label={t("lab.aConsumed")} value={fmt(limiting.aConsumed)} unit="mol" />
                    <Result label={t("lab.bConsumed")} value={fmt(limiting.bConsumed)} unit="mol" />
                    <Result label={t("lab.aLeft")} value={fmt(limiting.aRemaining)} unit="mol" />
                    <Result label={t("lab.bLeft")} value={fmt(limiting.bRemaining)} unit="mol" />
                  </ResultGrid>
                </>
              ) : (
                <p className="lab-note">{t("lab.enterValues")}</p>
              )}
            </>
          )}

          {mode === "yield" && (
            <>
              <div className="lab-fields">
                <Field label={t("lab.theoretical")} value={theoretical} onChange={setTheoretical} />
                <Field label={t("lab.actual")} value={actual} onChange={setActual} />
              </div>
              <ResultGrid>
                <Result label={t("lab.percentYield")} value={yieldPercent === null ? "—" : fmt(yieldPercent)} unit="%" />
              </ResultGrid>
            </>
          )}

          <p className="lab-disclaimer">{t("lab.note")}</p>
        </div>

        <div className="paste-dialog__footer">
          <button type="button" className="paste-dialog__cancel" onClick={onClose}>
            {t("lab.close")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Field({
  label,
  value,
  onChange,
  unit,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  unit?: string;
  placeholder?: string;
}) {
  return (
    <label className="lab-field">
      <span className="lab-field__label">{label}</span>
      <span className="lab-field__input-wrap">
        <input
          className="lab-field__input"
          type="text"
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
        {unit && <span className="lab-field__unit">{unit}</span>}
      </span>
    </label>
  );
}

function ResultGrid({ children }: { children: React.ReactNode }) {
  return <div className="lab-results">{children}</div>;
}

function Result({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="lab-result">
      <span className="lab-result__label">{label}</span>
      <span className="lab-result__value">
        {value}
        {unit && <span className="lab-result__unit"> {unit}</span>}
      </span>
    </div>
  );
}
