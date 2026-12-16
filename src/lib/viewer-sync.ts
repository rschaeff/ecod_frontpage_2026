// The Mol* iframe (public/viewer/index.html) tells the page each time it has
// (re)applied its own colouring. That colouring replaces any functional-annotation
// sites laid over it, and the iframe reloads on a theme change or a Domain/Context
// switch, so a component showing sites listens for this and sends them again.
//
// iframe --postMessage {source: 'ecod-viewer', event: 'base-applied'}--> StructureViewer
// StructureViewer --window CustomEvent VIEWER_READY_EVENT--> FunctionNightingale / FunctionTrack

export const VIEWER_READY_EVENT = 'ecod-viewer-ready';

/** A message from the viewer iframe saying its base colouring is in place. */
export function isViewerBaseApplied(data: unknown): boolean {
  return typeof data === 'object' && data !== null
    && (data as { source?: unknown }).source === 'ecod-viewer'
    && (data as { event?: unknown }).event === 'base-applied';
}

/** Run cb each time the viewer has re-applied its colouring; returns the unsubscribe. */
export function onViewerReady(target: EventTarget, cb: () => void): () => void {
  const h = () => cb();
  target.addEventListener(VIEWER_READY_EVENT, h);
  return () => target.removeEventListener(VIEWER_READY_EVENT, h);
}

/**
 * Keeps one component's sites on the viewer: send() when shown or changed, the
 * same list again on every viewer reload, and nothing once hidden or unmounted
 * (which also clears what is painted). Framework-free so it can be tested.
 */
export function createSiteSync<T>(target: EventTarget, send: (sites: T[]) => void) {
  let current: T[] | null = null;
  const off = onViewerReady(target, () => { if (current) send(current); });
  return {
    show(sites: T[]) { current = sites; send(sites); },
    hide() { if (current) { current = null; send([]); } },
    dispose() { if (current) send([]); current = null; off(); },
  };
}
