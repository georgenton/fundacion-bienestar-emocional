export function focusIntoView(element: HTMLElement | null, block: ScrollLogicalPosition = "nearest") {
  if (!element) return;
  element.focus({ preventScroll: true });
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const bottom = top + (viewport?.height ?? window.innerHeight);
  const bounds = element.getBoundingClientRect();
  if (bounds.top < top || bounds.bottom > bottom) element.scrollIntoView({ block });
}
