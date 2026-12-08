import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Loader2, Target, X, XCircle } from "lucide-react";
import { useMoleculeStore } from "../../store/useMoleculeStore";
import { useT } from "../../i18n/useT";
import { detectStructureText, importSmiles, SmilesImportError } from "../../io/smilesImport";
import { importMol } from "../../io/molfile";
import { fetchCompoundByName, PubChemError } from "../../io/pubchem";
import {
  compareStructures,
  computeStructureIdentity,
  type CompareStructuresResult,
} from "../../engine/structureCompare";
import { computeFormula } from "../../model/valence";
import type { Molecule } from "../../types/chemistry";

interface PracticeCheckDialogProps {
  onClose: () => void;
}

interface LoadedTarget {
  molecule: Molecule;
  /** What to show in the "Target: ..." chip (name, SMILES, or a fixed label). */
  label: string;
}

/**
 * Practice & check: set a target structure, draw it, and find out whether the
 * drawing is right.
 *
 * This is the one loop the app was missing. Every analysis panel helps a
 * student *produce* an answer, but none of them say whether the structure on
 * the canvas is the one the exercise asked for. The comparison itself lives in
 * engine/structureCompare.ts; this dialog is only the exercise framing — load
 * a target by name or SMILES, optionally capture the current drawing, then
 * check and report the first level of difference (formula, then connectivity,
 * then stereochemistry) so the feedback points at a specific mistake.
 *
 * Targets resolve offline when possible: a SMILES string goes through the
 * local OCL parser, and only a name needs PubChem. The "use current drawing"
 * button is fully offline and is the fastest way to turn an imported structure
 * into an exercise.
 */
export function PracticeCheckDialog({ onClose }: PracticeCheckDialogProps) {
  const t = useT();
  const drawn = useMoleculeStore((s) => s.molecule);

  const [targetText, setTargetText] = useState("");
  const [target, setTarget] = useState<LoadedTarget | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requireStereo, setRequireStereo] = useState(true);
  const [result, setResult] = useState<CompareStructuresResult | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const setLoadedTarget = (next: LoadedTarget) => {
    setTarget(next);
    setResult(null);
    setError(null);
  };

  const loadTarget = async (raw?: string) => {
    const text = (raw ?? targetText).trim();
    if (!text) {
      setError(t("practice.errorEmpty"));
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const kind = detectStructureText(text);
      if (kind === "smiles") {
        const parsed = importSmiles(text);
        setLoadedTarget({ molecule: parsed.molecule, label: parsed.smiles });
        return;
      }
      if (kind === "mol") {
        const molecule = importMol(text);
        if (Object.keys(molecule.atoms).length === 0) {
          setError(t("practice.errorEmptyStructure"));
          return;
        }
        setLoadedTarget({ molecule, label: t("practice.labelMol") });
        return;
      }

      const found = await fetchCompoundByName(text);
      setLoadedTarget({ molecule: found.molecule, label: found.name ?? found.resolvedName });
    } catch (err) {
      setError(describeTargetError(err, t));
    } finally {
      setLoading(false);
    }
  };

  const useCurrentDrawing = () => {
    if (Object.keys(drawn.atoms).length === 0) {
      setError(t("practice.errorEmptyDrawing"));
      return;
    }
    // The store replaces the molecule object on every edit rather than
    // mutating it, but a snapshot keeps the exercise stable even if that ever
    // changes — the target must not follow later edits.
    const snapshot = JSON.parse(JSON.stringify(drawn)) as Molecule;
    setLoadedTarget({ molecule: snapshot, label: t("practice.currentDrawing") });
    setTargetText("");
  };

  const check = () => {
    if (!target) return;
    setResult(compareStructures(drawn, target.molecule, { requireStereo }));
  };

  const targetIdentity = target ? computeStructureIdentity(target.molecule) : null;
  const targetFormula =
    targetIdentity?.status === "ok"
      ? targetIdentity.identity.formula
      : target
        ? computeFormula(target.molecule)
        : "";

  return createPortal(
    <div className="paste-overlay" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="paste-dialog practice-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("practice.title")}
      >
        <div className="paste-dialog__header">
          <h2>{t("practice.title")}</h2>
          <button type="button" className="paste-dialog__close" onClick={onClose} aria-label={t("shortcuts.close")}>
            <X size={18} />
          </button>
        </div>

        <div className="paste-dialog__body practice-body">
          <p className="practice-intro">{t("practice.intro")}</p>

          <label className="practice-label" htmlFor="practice-target">
            {t("practice.targetLabel")}
          </label>
          <div className="practice-target-row">
            <input
              id="practice-target"
              className="share-link-dialog__input"
              type="text"
              value={targetText}
              placeholder={t("practice.targetPlaceholder")}
              spellCheck={false}
              onChange={(e) => {
                setTargetText(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void loadTarget();
              }}
            />
            <button
              type="button"
              className="paste-dialog__add practice-load"
              disabled={loading || !targetText.trim()}
              onClick={() => void loadTarget()}
            >
              {loading ? <Loader2 size={15} className="practice-spin" /> : t("practice.load")}
            </button>
          </div>

          <div className="practice-examples">
            <span>{t("practice.examples")}</span>
            {["caffeine", "aspirin", "benzene", "glucose"].map((name) => (
              <button
                key={name}
                type="button"
                className="practice-example"
                disabled={loading}
                onClick={() => {
                  setTargetText(name);
                  void loadTarget(name);
                }}
              >
                {name}
              </button>
            ))}
          </div>

          <div className="practice-or">{t("practice.or")}</div>
          <button type="button" className="practice-secondary" onClick={useCurrentDrawing}>
            <Target size={15} />
            {t("practice.useDrawing")}
          </button>

          {target && (
            <div className="practice-target-chip">
              <CheckCircle2 size={15} />
              <span>
                {t("practice.targetLoaded", { name: target.label, formula: targetFormula })}
              </span>
            </div>
          )}

          <label className="practice-checkbox">
            <input
              type="checkbox"
              checked={requireStereo}
              onChange={(e) => {
                setRequireStereo(e.target.checked);
                setResult(null);
              }}
            />
            <span>{t("practice.requireStereo")}</span>
          </label>

          {error && <div className="paste-dialog__error">{error}</div>}
        </div>

        <div className="practice-result-slot">
          {result && <ResultCard result={result} />}
        </div>

        <div className="paste-dialog__footer">
          <button type="button" className="paste-dialog__cancel" onClick={onClose}>
            {t("practice.close")}
          </button>
          <button type="button" className="paste-dialog__add" disabled={!target} onClick={check}>
            {t("practice.check")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ResultCard({ result }: { result: CompareStructuresResult }) {
  const t = useT();

  if (result.status === "unavailable") {
    return (
      <div className="practice-result practice-result--neutral" role="status">
        <AlertTriangle size={16} />
        <div>
          <strong>{t("practice.unavailable")}</strong>
          <p>
            {t("practice.unavailableDetail", {
              side: t(result.side === "drawn" ? "practice.sideDrawn" : "practice.sideTarget"),
              reason: t(`practice.reason.${result.reason}`),
            })}
          </p>
        </div>
      </div>
    );
  }

  if (result.level === "identical") {
    return (
      <div className="practice-result practice-result--ok" role="status">
        <CheckCircle2 size={16} />
        <div>
          <strong>{t("practice.correct")}</strong>
          <p>{t("practice.correctDetail", { formula: result.target.formula })}</p>
        </div>
      </div>
    );
  }

  if (result.level === "stereo-differs") {
    return (
      <div className="practice-result practice-result--warn" role="status">
        <AlertTriangle size={16} />
        <div>
          <strong>{t("practice.stereoDiffers")}</strong>
          <p>{t("practice.stereoDetail")}</p>
        </div>
      </div>
    );
  }

  if (result.level === "constitution-differs") {
    return (
      <div className="practice-result practice-result--bad" role="status">
        <XCircle size={16} />
        <div>
          <strong>{t("practice.constitutionDiffers")}</strong>
          <p>{t("practice.constitutionDetail", { formula: result.target.formula })}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="practice-result practice-result--bad" role="status">
      <XCircle size={16} />
      <div>
        <strong>{t("practice.formulaDiffers")}</strong>
        <p>{t("practice.formulaDetail", { drawn: result.drawn.formula, target: result.target.formula })}</p>
        <ul className="practice-diff">
          {result.formulaDiff.map((diff) => (
            <li key={diff.element}>
              {t("practice.diffElement", {
                element: diff.element,
                drawn: diff.drawn,
                target: diff.target,
              })}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function describeTargetError(err: unknown, t: ReturnType<typeof useT>): string {
  if (err instanceof PubChemError) {
    switch (err.code) {
      case "OFFLINE":
        return t("search.offline");
      case "NETWORK":
        return t("practice.errorNetwork");
      case "NOT_FOUND":
        return t("practice.errorNotFound");
      case "NO_STRUCTURE":
        return t("practice.errorNoStructure");
      case "BUSY":
        return t("practice.errorBusy");
      default:
        return t("practice.errorGeneric");
    }
  }
  if (err instanceof SmilesImportError) return err.message;
  return t("practice.errorGeneric");
}
