/**
 * Portaled popovers are siblings in the DOM, not descendants of the control
 * that opened them. A menu nested inside another menu is therefore "outside"
 * the parent's own portal, and the parent's outside-click handler would close
 * it the moment someone clicked the nested panel.
 *
 * Every popover root in the app carries one of these classes, so treating a
 * click inside *any* open menu as "inside a menu" keeps the stack alive while
 * the individual menus still close each other through their own triggers or
 * through the active-menu signal in ToolDropdown.
 */
const MENU_SELECTOR = [
  ".tool-dropdown",
  ".export-dropdown",
  ".theme-picker__menu",
  ".view-options-dropdown",
  ".molecule-info-dropdown",
  ".desktop-download-menu",
  ".confirm-popover",
  ".context-menu",
  ".tool-sheet-scrim",
  // The full-screen NMR and IR reports are opened from within the Analyze
  // menu, and are portaled themselves — so a click inside one is "outside"
  // the Analyze dropdown in the DOM. Without these two, every click in a
  // report closed the parent menu, which unmounted the panel component that
  // owned the report and made the report vanish under the pointer.
  ".nmr-report-overlay",
  ".ir-report-overlay",
].join(", ");

export function isInsideAnyMenu(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest(MENU_SELECTOR);
}
