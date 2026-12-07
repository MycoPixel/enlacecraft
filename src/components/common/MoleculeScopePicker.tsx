import { useT } from "../../i18n/useT";
import type { ScopedMolecule } from "../../model/moleculeScope";

/**
 * Chooser for which connected molecule a teaching panel analyses.
 *
 * Hidden when the drawing holds a single molecule, so the common case gains
 * no extra chrome. Each tab is labelled by formula and numbered, because two
 * water molecules (or a repeated fragment) would otherwise be
 * indistinguishable.
 */
export function MoleculeScopePicker({
  scopes,
  activeIndex,
  onChoose,
}: {
  scopes: readonly ScopedMolecule[];
  activeIndex: number;
  onChoose: (index: number) => void;
}) {
  const t = useT();
  if (scopes.length <= 1) return null;

  return (
    <div className="molecule-scope">
      <span className="molecule-scope__label">{t("scope.heading")}</span>
      <div
        className="molecule-scope__tabs"
        role="tablist"
        aria-label={t("scope.heading")}
      >
        {scopes.map((scope, index) => {
          const formula = scope.formula || t("scope.unnamed", { n: index + 1 });
          return (
            <button
              key={scope.atomIds[0]}
              type="button"
              role="tab"
              aria-selected={index === activeIndex}
              className={`molecule-scope__tab${index === activeIndex ? " molecule-scope__tab--active" : ""}`}
              title={t("scope.choose", { n: index + 1, formula })}
              onClick={() => onChoose(index)}
            >
              <span className="molecule-scope__number">{index + 1}</span>
              <span className="molecule-scope__formula">{formula}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
