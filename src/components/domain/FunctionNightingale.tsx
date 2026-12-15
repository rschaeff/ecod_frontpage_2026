'use client';

// Sequence view of a domain's functional annotation, built from EMBL-EBI's
// Nightingale web components (SPIKE, beside the existing FunctionTrack).
//
// Axis: from /api/domain/[uid]/seqframe, read from the layer's own tables.
// Experimental domains: the chain's SEQRES (label_seq_id, chain_seqres), the frame
// of domain_residue.seq_pos on experimental copies; author numbering appears in
// tooltips and is what Mol* is sent. Predicted domains: the AFDB model's sequence
// (protein_seq), numbered as UniProt and as the model. No frame -> no view; the
// panel's plain track still shows.

import { createElement, useEffect, useMemo, useState } from 'react';
import { basePath } from '@/lib/config';
import type { DomainFunction, FunctionResidue } from '@/lib/function-queries';
import type { SeqFrame } from '@/app/api/domain/[uid]/seqframe/route';
import { CLAIM_TYPE_LABEL, CONTACT_COLOR, ROLE_COLOR, ROLE_PRIORITY, sourceRank } from '@/lib/function-display';
import { sendViewerCommand } from '@/components/domain/FunctionTrack';
import { useTheme } from '@/components/providers/ThemeProvider';

interface NgFeature {
  accession: string;
  start: number;
  end: number;
  color?: string;
  fill?: string;
  shape?: string;
  opacity?: number;
  tooltipContent?: string;
}

interface Row {
  key: string;
  label: string;
  title?: string;
  features: NgFeature[];
}

const LABEL_W = 190;
const MARGIN = 10;

// Custom elements by name: createElement keeps TypeScript out of JSX intrinsics.
function Ng({ tag, attrs, data, onChange, children }: {
  tag: string;
  children?: React.ReactNode;
  attrs: Record<string, string | number | boolean | undefined>;
  data?: unknown;
  onChange?: (e: CustomEvent) => void;
}) {
  // Callback ref: the element is state, so the effects re-run once it exists.
  const [el, setEl] = useState<(HTMLElement & { data?: unknown }) | null>(null);
  useEffect(() => {
    // A DOM property on the custom element (how Nightingale takes its data), not
    // React state; Reflect.set keeps the immutability lint from reading it as such.
    if (el && data !== undefined) Reflect.set(el, 'data', data);
  }, [el, data]);
  useEffect(() => {
    if (!el || !onChange) return;
    const h = (e: Event) => onChange(e as CustomEvent);
    el.addEventListener('change', h);
    return () => el.removeEventListener('change', h);
  }, [el, onChange]);
  // Typed values, not strings: React 19 sets these as properties on the custom
  // element, which bypasses Lit's attribute converters; a string length made
  // "221" + 1 === "2211" and stretched the axis tenfold.
  const a: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== false) a[k] = v;
  return createElement(tag, { ref: setEl, ...a }, children);
}

// Tooltips are HTML; every value from the data is escaped.
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (ch) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

function topRole(rs: FunctionResidue[]): string {
  return rs.reduce((best, r) =>
    (ROLE_PRIORITY[r.roleType ?? 'none'] ?? 0) > (ROLE_PRIORITY[best] ?? 0) ? (r.roleType ?? 'none') : best, 'none');
}

export default function FunctionNightingale({ uid, data }: { uid: number; data: DomainFunction }) {
  const [frame, setFrame] = useState<SeqFrame | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; html: string } | null>(null);
  const [highlight, setHighlight] = useState<string | undefined>(undefined);
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === 'dark';

  useEffect(() => {
    let cancelled = false;
    fetch(`${basePath}/api/domain/${uid}/seqframe`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (!cancelled && b?.success) setFrame(b.data); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [uid]);

  useEffect(() => {
    if (!frame) return;
    let cancelled = false;
    // Client-only: the elements touch window and register themselves on import.
    Promise.all([
      import('@nightingale-elements/nightingale-manager'),
      import('@nightingale-elements/nightingale-navigation'),
      import('@nightingale-elements/nightingale-sequence'),
      import('@nightingale-elements/nightingale-track'),
    ]).then(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [frame]);

  // Residues by "<seq_pos>" per row, and a lookup back from the feature accession.
  const seqres = frame?.frame === 'seqres';
  const { rows, byAccession } = useMemo(() => {
    const byAccession = new Map<string, FunctionResidue[]>();
    const rows: Row[] = [];
    if (!frame) return { rows, byAccession };
    const seqres = frame.frame === 'seqres';
    // Author label of an axis position; on a predicted model it is the position.
    const lab = (p: number) => (frame.auth ? frame.auth[p - 1] ?? '?' : String(p));
    rows.push({
      key: 'domain', label: 'Domain', title: 'This domain\'s segments on the chain',
      features: frame.domain.map((s, i) => ({ accession: `dom${i}`, start: s.start, end: s.end,
        color: '#2563eb', fill: '#93c5fd', tooltipContent: `Domain segment ${esc(lab(s.start))}–${esc(lab(s.end))}`
          + (seqres ? ` (SEQRES ${s.start}–${s.end})` : ' (UniProt)') })),
    });
    if (frame.unmodelled.length) {
      rows.push({
        key: 'unmodelled', label: 'Not modelled', title: 'SEQRES residues absent from the deposited model',
        features: frame.unmodelled.map((s, i) => ({ accession: `gap${i}`, start: s.start, end: s.end,
          color: '#9ca3af', fill: '#e5e7eb', tooltipContent: `Not in the model: SEQRES ${s.start}–${s.end}` })),
      });
    }
    const claims = data.groups.flatMap((g) => g.claims);
    const claimById = new Map(claims.map((c) => [c.claimId, c]));
    const sourceName = (s: string) => data.sources.find((x) => x.name === s)?.displayName ?? s;
    // One row per source, curated/derived and in the domain only, contacts last.
    const bySource = new Map<string, FunctionResidue[]>();
    for (const r of data.residues) {
      const c = claimById.get(r.claimId);
      if (!c || c.tier === 'automatic' || c.link.type !== 'unit_backed') continue;
      if (r.layer !== (seqres ? 'experimental' : 'predicted') || r.seqPos === null || r.seqPos < 1 || r.seqPos > frame.length) continue;
      // Structure contacts are the derived tier; they go last, in their own colour.
      const key = c.tier === 'derived' ? `~${c.source}` : c.source;
      bySource.set(key, [...(bySource.get(key) ?? []), r]);
    }
    const rank = (k: string) => (k.startsWith('~') ? 1000 : 0) + sourceRank(k.replace(/^~/, ''));
    for (const [key, rs] of [...bySource.entries()].sort(([a], [b]) => rank(a) - rank(b))) {
      const contact = key.startsWith('~');
      const source = contact ? key.slice(1) : key;
      const byPos = new Map<number, FunctionResidue[]>();
      for (const r of rs) byPos.set(r.seqPos!, [...(byPos.get(r.seqPos!) ?? []), r]);
      const features: NgFeature[] = [];
      for (const [pos, list] of byPos) {
        const acc = `${source}:${pos}`;
        byAccession.set(acc, list);
        const color = contact ? CONTACT_COLOR : (ROLE_COLOR[topRole(list)] ?? ROLE_COLOR.none);
        // One line per distinct statement. Mutagenesis (perturbation) and other
        // termless claims say what they found in their effect text instead.
        const clip = (t: string) => (t.length > 110 ? `${t.slice(0, 107)}…` : t);
        const lines = [...new Set(list.flatMap((r) => {
          const c = claimById.get(r.claimId)!;
          const named = c.ligand?.ccd ?? c.term.name ?? c.term.acc ?? c.scopedActivity;
          if (named) return [named];
          const said = c.effects.map((e) => e.text ?? [e.effect, e.severity].filter(Boolean).join(' '));
          return said.length ? said.map(clip) : [CLAIM_TYPE_LABEL[c.claimType] ?? c.claimType];
        }))];
        const shown = lines.slice(0, 4).map((l) => `• ${esc(l)}`).join('<br>')
          + (lines.length > 4 ? `<br>+${lines.length - 4} more` : '');
        const r0 = list[0];
        const res = `${r0.observedAa ?? r0.residueAa ?? ''}${lab(pos)}`;
        features.push({
          accession: acc, start: pos, end: pos, color, fill: color,
          tooltipContent: `<b>${esc(res)}</b>${seqres ? ` (SEQRES ${pos})` : ''} · ${esc(sourceName(source))}<br>${shown}` +
            (list.some((r) => r.roleType && r.roleType !== 'unknown') ? `<br>role: ${esc(topRole(list))}` : ''),
        });
      }
      rows.push({ key, label: sourceName(source), features });
    }
    return { rows, byAccession };
  }, [frame, data]);

  if (!frame) return null;

  const span = frame.domain.length
    ? [Math.min(...frame.domain.map((s) => s.start)), Math.max(...frame.domain.map((s) => s.end))]
    : [1, frame.length];
  const start = Math.max(1, span[0] - 5);
  const end = Math.min(frame.length, span[1] + 5);
  const common = {
    length: frame.length, 'display-start': start, 'display-end': end,
    'margin-left': MARGIN, 'margin-right': MARGIN,
    'margin-color': dark ? '#171717' : '#ffffff', 'highlight-color': '#f59e0b55',
  };
  const fg = dark ? '#e5e7eb' : '#111827';

  const onChange = (e: CustomEvent) => {
    const d = e.detail as { eventType?: string; feature?: NgFeature; coords?: [number, number] | null };
    if (!d?.eventType) return;
    if (d.eventType === 'mouseout') { setTip(null); return; }
    const f = d.feature;
    if (!f) return;
    if (d.eventType === 'mouseover' && d.coords) {
      setTip({ x: d.coords[0] - window.scrollX, y: d.coords[1] - window.scrollY, html: f.tooltipContent ?? '' });
    }
    if (d.eventType === 'click') {
      setHighlight(`${f.start}:${f.end}`);
      const r = byAccession.get(f.accession)?.[0];
      if (r && r.authSeqId !== null) {
        sendViewerCommand('focusResidue', { chain: r.authChain, resNum: r.authSeqId, insCode: r.insCode });
      }
    }
  };

  return (
    <div className="mt-4 rounded border border-gray-200 p-3 dark:border-gray-700">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
          Sequence view <span className="ml-1 rounded bg-amber-100 px-1 text-[10px] font-medium uppercase text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">preview</span>
        </h3>
        <span className="text-xs text-gray-500">
          {seqres
            ? `${frame.pdbId?.toUpperCase()} chain ${frame.chain}, SEQRES 1–${frame.length}.`
            : `${frame.unpAcc} (AlphaFold model), UniProt 1–${frame.length}.`} Drag the ruler to zoom; click a residue to focus it in 3D.
        </span>
      </div>
      {!loaded ? (
        <p className="text-xs text-gray-500">Loading sequence view…</p>
      ) : (
        <Ng tag="nightingale-manager" attrs={{ highlight }}>
          {/* The manager syncs zoom and highlight across every registered child. */}
          <div className="flex flex-col" style={{ color: fg }} onMouseLeave={() => setTip(null)}>
            {[
              { key: 'nav', label: '', title: undefined as string | undefined, el: <Ng tag="nightingale-navigation" attrs={{ ...common, height: 40, 'show-highlight': true }} /> },
              { key: 'seq', label: 'Sequence', title: undefined as string | undefined, el: <Ng tag="nightingale-sequence" attrs={{ ...common, height: 30, sequence: frame.sequence, 'use-ctrl-to-zoom': true }} /> },
              ...rows.map((r) => ({
                key: r.key, label: r.label, title: r.title,
                el: <Ng tag="nightingale-track" data={r.features} onChange={onChange}
                        attrs={{ ...common, height: 16, layout: 'default', 'use-ctrl-to-zoom': true }} />,
              })),
            ].map((row) => (
              <div key={row.key} className="flex items-center">
                <div className="shrink-0 truncate pr-2 text-right text-xs text-gray-600 dark:text-gray-400"
                     style={{ width: LABEL_W }} title={row.title ?? row.label}>{row.label}</div>
                <div className="min-w-0 flex-1">{row.el}</div>
              </div>
            ))}
          </div>
        </Ng>
      )}
      {tip && (
        <div className="pointer-events-none fixed z-50 max-w-xs rounded bg-gray-900 px-2 py-1 text-xs text-white shadow"
             style={{ left: tip.x + 12, top: tip.y + 12 }} dangerouslySetInnerHTML={{ __html: tip.html }} />
      )}
    </div>
  );
}
