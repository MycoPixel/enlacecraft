import { translations, type Lang } from "./translations";

/** Plain-function version of translation lookup, usable outside React components. */
export function translate(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const table = translations[lang];
  const english = translations.en;
  const lookup = (dict: Record<string, string>, k: string): string | undefined =>
    k in dict ? dict[k] : undefined;

  let str = lookup(table, key) ?? lookup(english, key);
  // Plural-form lookup, following the conventional `_one` / `_other` key
  // suffixes. Only used when the exact key is absent, so the many existing
  // strings that take a {{count}} placeholder ("{{count}} × ") keep working
  // unchanged. Before this, a key like "ir.warnImaginary" with only the
  // suffix forms defined rendered literally as "ir.warnImaginary" in the UI.
  if (str === undefined && vars && typeof vars.count === "number") {
    const pluralKey = `${key}${vars.count === 1 ? "_one" : "_other"}`;
    str = lookup(table, pluralKey) ?? lookup(english, pluralKey);
  }
  if (str === undefined) str = key;
  if (vars) {
    for (const k in vars) {
      str = str.replace(new RegExp(`\\{\\{${k}\\}\\}`, "g"), String(vars[k]));
    }
  }
  return str;
}
