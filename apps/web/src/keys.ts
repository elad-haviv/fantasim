/** True when the keys typed into an element are text: the app's single-letter keys must not fire from it. */
export function isTyping(el: Element | null): boolean {
  if (!el) return false;
  if ((el as HTMLElement).isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  // Sliders, tick boxes and the colour picker take no text, so the map keys still work from them.
  return el.tagName === 'INPUT' && !['range', 'checkbox', 'color', 'button', 'file'].includes((el as HTMLInputElement).type);
}

/** What Tab can stop at inside an element, in order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter(
    (el) => !(el as HTMLButtonElement).disabled && el.offsetParent !== null,
  );
}
