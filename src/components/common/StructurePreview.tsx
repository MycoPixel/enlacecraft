interface StructurePreviewProps {
  /** Caption above the drawing. */
  title: string;
  /** Accessible description of the same drawing. */
  alt: string;
  /** OCL-generated SVG, or null when the molecule can't be depicted. */
  svg: string | null;
  /** Shown instead of the drawing when `svg` is null. */
  unavailable: string;
  /** Optional short label beside the caption, e.g. "Zwitterion". */
  badge?: string | null;
}

/**
 * The read-only molecule drawing shared by the teaching panels.
 *
 * The SVG is generated locally from the drawing's own atom and bond data by
 * io/structureSvg.ts; it contains no user-authored markup.
 */
export function StructurePreview({
  title,
  alt,
  svg,
  unavailable,
  badge,
}: StructurePreviewProps) {
  return (
    <div className="structure-preview">
      <div className="structure-preview__head">
        <span className="structure-preview__title">{title}</span>
        {badge && <span className="structure-preview__badge">{badge}</span>}
      </div>
      {svg ? (
        <div
          className="structure-preview__canvas"
          role="img"
          aria-label={alt}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <p className="structure-preview__note">{unavailable}</p>
      )}
    </div>
  );
}
