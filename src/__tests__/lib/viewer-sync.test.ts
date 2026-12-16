import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { createSiteSync, isViewerBaseApplied, onViewerReady, VIEWER_READY_EVENT } from '@/lib/viewer-sync';

const ready = (t: EventTarget) => t.dispatchEvent(new Event(VIEWER_READY_EVENT));

describe('viewer base-applied message', () => {
  it('recognises only the viewer\'s own message', () => {
    expect(isViewerBaseApplied({ source: 'ecod-viewer', event: 'base-applied' })).toBe(true);
    expect(isViewerBaseApplied({ source: 'ecod-viewer', event: 'other' })).toBe(false);
    expect(isViewerBaseApplied({ target: 'ecod-viewer', action: 'sites' })).toBe(false);
    expect(isViewerBaseApplied(null)).toBe(false);
    expect(isViewerBaseApplied('base-applied')).toBe(false);
  });

  it('unsubscribes', () => {
    const t = new EventTarget();
    const cb = vi.fn();
    const off = onViewerReady(t, cb);
    ready(t);
    off();
    ready(t);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});

describe('createSiteSync', () => {
  it('resends the shown sites each time the viewer re-applies its colouring', () => {
    const t = new EventTarget();
    const send = vi.fn();
    const s = createSiteSync<number>(t, send);
    ready(t);                       // nothing shown yet: nothing sent
    expect(send).not.toHaveBeenCalled();
    s.show([1, 2]);
    ready(t);                       // theme change reloads the iframe
    ready(t);                       // Domain/Context switch restyles it
    expect(send.mock.calls).toEqual([[[1, 2]], [[1, 2]], [[1, 2]]]);
  });

  it('follows changes and stops resending once hidden', () => {
    const t = new EventTarget();
    const send = vi.fn();
    const s = createSiteSync<number>(t, send);
    s.show([1]);
    s.show([1, 3]);                 // automatic toggle changed the list
    ready(t);
    s.hide();
    s.hide();                       // a second hide sends nothing more
    ready(t);
    expect(send.mock.calls).toEqual([[[1]], [[1, 3]], [[1, 3]], [[]]]);
  });

  it('clears what is painted on dispose and then ignores the viewer', () => {
    const t = new EventTarget();
    const send = vi.fn();
    const s = createSiteSync<number>(t, send);
    s.show([4]);
    s.dispose();                    // tab switch unmounts the panel
    ready(t);
    expect(send.mock.calls).toEqual([[[4]], [[]]]);
    const quiet = vi.fn();
    createSiteSync<number>(t, quiet).dispose();   // never shown: nothing to clear
    expect(quiet).not.toHaveBeenCalled();
  });
});

describe('public/viewer/index.html', () => {
  const html = readFileSync(path.resolve(__dirname, '../../../public/viewer/index.html'), 'utf-8');

  it('announces after every place it sets its base colouring', () => {
    const lines = html.split('\n');
    const sets = lines.flatMap((l, i) => (/\bbaseSelection = \{/.test(l) ? [i] : []));
    expect(sets.length).toBeGreaterThan(0);
    for (const i of sets) {
      const after = lines.slice(i, i + 8).join('\n');
      expect(after, `line ${i + 1}`).toMatch(/announceBaseApplied\(\);/);
    }
  });

  it('posts the message the page listens for, to its own origin', () => {
    const m = /postMessage\((\{[^}]*\}),\s*window\.location\.origin\)/.exec(html);
    expect(m).not.toBeNull();
    // the literal in the page, read as data
    const literal = m![1].replace(/(\w+):/g, '"$1":').replace(/'/g, '"');
    expect(isViewerBaseApplied(JSON.parse(literal))).toBe(true);
  });
});
