import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Maximize2, ZoomIn, ZoomOut } from "lucide-react";
import { useT } from "../../i18n/useT";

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

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const ZOOM_FACTOR = 1.25;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

interface DragState {
  pointerId: number;
  x: number;
  y: number;
  left: number;
  top: number;
}

/**
 * The read-only molecule drawing shared by the teaching panels.
 *
 * The SVG is generated locally from the drawing's own atom and bond data by
 * io/structureSvg.ts; it contains no user-authored markup.
 *
 * The SVG fills the preview box rather than sitting at its intrinsic pixel
 * size, so a small molecule like arginine uses the whole pane. Zoom controls
 * scale the drawing inside the same scrollable box (drag-to-pan works while
 * zoomed) so a large molecule can still be inspected atom by atom.
 */
export function StructurePreview({
  title,
  alt,
  svg,
  unavailable,
  badge,
}: StructurePreviewProps) {
  const t = useT();
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [dragging, setDragging] = useState(false);
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  // Keep the zoomed viewport centred on the molecule after each zoom step
  // instead of leaving it pinned to the top-left corner.
  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
    el.scrollTop = Math.max(0, (el.scrollHeight - el.clientHeight) / 2);
  }, [zoom, svg]);

  const zoomIn = () => setZoom((current) => clampZoom(current * ZOOM_FACTOR));
  const zoomOut = () => setZoom((current) => clampZoom(current / ZOOM_FACTOR));

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (zoom <= MIN_ZOOM || e.button !== 0 || e.pointerType === "touch") return;
    const el = canvasRef.current;
    if (!el) return;
    dragRef.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: el.scrollLeft,
      top: el.scrollTop,
    };
    el.setPointerCapture?.(e.pointerId);
    setDragging(true);
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = canvasRef.current;
    if (!drag || !el || drag.pointerId !== e.pointerId) return;
    el.scrollLeft = drag.left - (e.clientX - drag.x);
    el.scrollTop = drag.top - (e.clientY - drag.y);
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = canvasRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (el?.hasPointerCapture?.(e.pointerId)) {
      el.releasePointerCapture?.(e.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  };

  const zoomed = zoom > MIN_ZOOM;

  return (
    <div className="structure-preview">
      <div className="structure-preview__head">
        <div className="structure-preview__heading">
          <span className="structure-preview__title">{title}</span>
          {badge && <span className="structure-preview__badge">{badge}</span>}
        </div>
        {svg && (
          <div
            className="structure-preview__zoom"
            role="group"
            aria-label={t("structurePreview.zoomControls")}
          >
            <button
              type="button"
              className="structure-preview__zoom-btn"
              aria-label={t("structurePreview.zoomOut")}
              title={t("structurePreview.zoomOut")}
              onClick={zoomOut}
              disabled={zoom <= MIN_ZOOM}
            >
              <ZoomOut size={14} />
            </button>
            <span className="structure-preview__zoom-level" aria-live="polite">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className="structure-preview__zoom-btn"
              aria-label={t("structurePreview.zoomIn")}
              title={t("structurePreview.zoomIn")}
              onClick={zoomIn}
              disabled={zoom >= MAX_ZOOM}
            >
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className="structure-preview__zoom-btn"
              aria-label={t("structurePreview.zoomReset")}
              title={t("structurePreview.zoomReset")}
              onClick={() => setZoom(MIN_ZOOM)}
              disabled={!zoomed}
            >
              <Maximize2 size={14} />
            </button>
          </div>
        )}
      </div>
      {svg ? (
        <div
          ref={canvasRef}
          className={
            "structure-preview__canvas" +
            (zoomed ? " structure-preview__canvas--zoomed" : "") +
            (dragging ? " structure-preview__canvas--dragging" : "")
          }
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <div
            className="structure-preview__zoom-frame"
            style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}
          >
            <div
              className="structure-preview__drawing"
              role="img"
              aria-label={alt}
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
        </div>
      ) : (
        <p className="structure-preview__note">{unavailable}</p>
      )}
    </div>
  );
}
