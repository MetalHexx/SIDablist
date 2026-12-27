/** Takes the web page's own behaviors out of a desktop app: the context menu, drag and Ctrl+wheel zoom. */
export function suppressWebBehaviors(doc: Document = document): () => void {
  const prevent = (event: Event): void => event.preventDefault();
  const preventZoom = (event: WheelEvent): void => {
    if (event.ctrlKey) event.preventDefault();
  };
  doc.addEventListener('contextmenu', prevent);
  doc.addEventListener('dragstart', prevent);
  doc.addEventListener('wheel', preventZoom, { passive: false });
  return () => {
    doc.removeEventListener('contextmenu', prevent);
    doc.removeEventListener('dragstart', prevent);
    doc.removeEventListener('wheel', preventZoom);
  };
}
