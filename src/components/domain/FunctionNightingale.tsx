'use client';

// Annotated residues of a domain on its sequence, built from EMBL-EBI's
// Nightingale web components. Replaces FunctionTrack wherever the domain has a
// sequence frame; FunctionTrack is the fallback (no frame, or the components fail
// to load).
//
// Axis: from /api/domain/[uid]/seqframe, read from the layer's own tables.
// Experimental domains: the chain's SEQRES (label_seq_id, chain_seqres), the frame
// of domain_residue.seq_pos on experimental copies; author numbering appears in
// tooltips and is what Mol* is sent. Predicted domains: the AFDB model's sequence
// (protein_seq), numbered as UniProt and as the model.
//
// Rows: the domain's segments, unmodelled stretches, one row per source (curated,
// then contacts), and with "include automatic" one greyed row per automatic source.
// The Evidence tab's lists stay the keyboard-accessible route to the same data.

import { createElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { basePath } from '@/lib/config';
import type { DomainFunction, FunctionClaim, FunctionResidue } from '@/lib/function-queries';
import type { SeqFrame } from '@/app/api/domain/[uid]/seqframe/route';
import { CLAIM_TYPE_LABEL, CONTACT_COLOR, ROLE_COLOR, ROLE_PRIORITY, sourceRank } from '@/lib/function-display';
import { hexToRgb, sendViewerCommand, type ViewerSite } from '@/components/domain/FunctionTrack';
import { useTheme } from '@/components/providers/ThemeProvider';
import { axisPosition } from '@/lib/seqframe-axis';
import { createSiteSync } from '@/lib/viewer-sync';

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
  automatic?: boolean;
}

/** The annotations at one axis position of one row, as clicked. */
interface Picked {
  label: string;
  residues: FunctionResidue[];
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

/** What one claim says about a residue: its entry or ligand, else its effect text. */
function describe(c: FunctionClaim): string[] {
  const named = c.ligand?.ccd ?? c.term.name ?? c.term.acc ?? c.scopedActivity;
  if (named) return [c.ligand ? `contact with ${named}` : named];
  const said = c.effects.map((e) => e.text ?? [e.effect, e.severity].filter(Boolean).join(' '));
  return said.length ? said : [CLAIM_TYPE_LABEL[c.claimType] ?? c.claimType];
}

function topRole(rs: FunctionResidue[]): string {
  return rs.reduce((best, r) =>
    (ROLE_PRIORITY[r.roleType ?? 'none'] ?? 0) > (ROLE_PRIORITY[best] ?? 0) ? (r.roleType ?? 'none') : best, 'none');
}

type Status = 'loading' | 'ready' | 'none';

export default function FunctionNightingale({ uid, data, fallback }: {
  uid: number;
  data: DomainFunction;
  /** Shown instead when the domain has no frame or the components cannot load. */
  fallback: ReactNode;
}) {
  const [frame, setFrame] = useState<SeqFrame | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [showAutomatic, setShowAutomatic] = useState(false);
  const [in3d, setIn3d] = useState(false);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; html: string } | null>(null);
  const [highlight, setHighlight] = useState<string | undefined>(undefined);
  const { resolvedTheme } = useTheme();
  const dark = resolvedTheme === 'dark';
  const hasResidues = data.residues.length > 0;

  // The frame, then the components: either failing means the plain track.
  useEffect(() => {
    if (!hasResidues) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`${basePath}/api/domain/${uid}/seqframe`);
        const b = r.ok ? await r.json() : null;
        if (!b?.success) throw new Error('no frame');
        // Client-only: the elements touch window and register themselves on import.
        await Promise.all([
          import('@nightingale-elements/nightingale-manager'),
          import('@nightingale-elements/nightingale-navigation'),
          import('@nightingale-elements/nightingale-sequence'),
          import('@nightingale-elements/nightingale-track'),
        ]);
        if (!cancelled) { setFrame(b.data); setStatus('ready'); }
      } catch {
        if (!cancelled) setStatus('none');
      }
    })();
    return () => { cancelled = true; };
  }, [uid, hasResidues]);

  const claimById = useMemo(
    () => new Map<number, FunctionClaim>(data.groups.flatMap((g) => g.claims).map((c) => [c.claimId, c])),
    [data]);

  // Rows, the residues behind each feature, the 3D sites, and what could not be drawn.
  const { rows, byAccession, sites, unplaced, automaticOnAxis } = useMemo(() => {
    const byAccession = new Map<string, Picked>();
    const rows: Row[] = [];
    const sites: ViewerSite[] = [];
    let unplaced = 0;
    let automaticOnAxis = 0;
    if (!frame) return { rows, byAccession, sites, unplaced, automaticOnAxis };
    const seqres = frame.frame === 'seqres';
    // Author label of an axis position; on a predicted model it is the position.
    const lab = (p: number) => (frame.auth ? frame.auth[p - 1] ?? '?' : String(p));
    const sourceName = (s: string) => data.sources.find((x) => x.name === s)?.displayName ?? s;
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
    // Row key: "<group>|<source>", group 0 curated, 1 contacts (a ligand), 2 automatic.
    const groups = new Map<string, FunctionResidue[]>();
    for (const r of data.residues) {
      const c = claimById.get(r.claimId);
      if (!c || c.link.type !== 'unit_backed' || r.isAbsent) continue;
      const auto = c.tier === 'automatic';
      // Same layer, same chain, inside the axis (lib/seqframe-axis).
      const onAxis = axisPosition(r, frame) !== null;
      if (auto && onAxis) automaticOnAxis += 1;
      if (auto && !showAutomatic) continue;
      if (!onAxis) { unplaced += 1; continue; }
      const key = `${auto ? 2 : c.ligand ? 1 : 0}|${c.source}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const rank = (k: string) => Number(k[0]) * 1000 + sourceRank(k.slice(2));
    for (const [key, rs] of [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b))) {
      const contact = key[0] === '1';
      const auto = key[0] === '2';
      const source = key.slice(2);
      const byPos = new Map<number, FunctionResidue[]>();
      for (const r of rs) byPos.set(r.seqPos!, [...(byPos.get(r.seqPos!) ?? []), r]);
      const features: NgFeature[] = [];
      for (const [pos, list] of byPos) {
        const acc = `${key}:${pos}`;
        const color = contact ? CONTACT_COLOR : (ROLE_COLOR[topRole(list)] ?? ROLE_COLOR.none);
        // One line per distinct statement. Mutagenesis (perturbation) and other
        // termless claims say what they found in their effect text instead.
        const clip = (t: string) => (t.length > 110 ? `${t.slice(0, 107)}…` : t);
        const lines = [...new Set(list.flatMap((r) => describe(claimById.get(r.claimId)!).map(clip)))];
        const shown = lines.slice(0, 4).map((l) => `• ${esc(l)}`).join('<br>')
          + (lines.length > 4 ? `<br>+${lines.length - 4} more` : '');
        const r0 = list[0];
        const res = `${r0.observedAa ?? r0.residueAa ?? ''}${lab(pos)}`;
        byAccession.set(acc, { label: `${res} · ${sourceName(source)}${auto ? ' (automatic)' : ''}`, residues: list });
        features.push({
          accession: acc, start: pos, end: pos, color, fill: color, opacity: auto ? 0.6 : 1,
          tooltipContent: `<b>${esc(res)}</b>${seqres ? ` (SEQRES ${pos})` : ''} · ${esc(sourceName(source))}`
            + (auto ? ' (automatic)' : '') + `<br>${shown}`
            + (list.some((r) => r.roleType && r.roleType !== 'unknown') ? `<br>role: ${esc(topRole(list))}` : ''),
        });
        if (r0.authSeqId !== null) {
          sites.push({ chain: r0.authChain ?? '', resNum: r0.authSeqId, insCode: r0.insCode, color: hexToRgb(color) });
        }
      }
      rows.push({ key, label: sourceName(source) + (auto ? ' · automatic' : ''), features, automatic: auto });
    }
    return { rows, byAccession, sites, unplaced, automaticOnAxis };
  }, [frame, data, claimById, showAutomatic]);

  // Keep the 3D sites in step with what is drawn (the automatic toggle changes it),
  // resend them whenever the viewer reloads or restyles, and clear them on unmount.
  const siteSync = useRef<ReturnType<typeof createSiteSync<ViewerSite>> | null>(null);
  useEffect(() => {
    const s = createSiteSync<ViewerSite>(window, (v) => sendViewerCommand('sites', v));
    siteSync.current = s;
    return () => { s.dispose(); siteSync.current = null; };
  }, []);
  useEffect(() => {
    if (in3d) siteSync.current?.show(sites);
    else siteSync.current?.hide();
  }, [in3d, sites]);

  if (!hasResidues) return null;
  if (status === 'none') return <>{fallback}</>;

  const header = (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">Annotated residues</h3>
      {status === 'ready' && (
        <button type="button" onClick={() => setIn3d(!in3d)}
                className={`rounded border px-2 py-0.5 text-xs ${in3d
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300'}`}>
          {in3d ? 'Shown in 3D' : 'Show in 3D'}
        </button>
      )}
    </div>
  );

  if (status === 'loading' || !frame) {
    return (
      <div className="mb-4 rounded border border-gray-100 p-3 dark:border-gray-800" style={{ minHeight: 140 }}>
        {header}
        <p className="text-xs text-gray-500">Loading the residue view…</p>
      </div>
    );
  }

  const seqres = frame.frame === 'seqres';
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
      const hit = byAccession.get(f.accession);
      setPicked(hit ?? null);
      const r = hit?.residues[0];
      if (r && r.authSeqId !== null) {
        sendViewerCommand('focusResidue', { chain: r.authChain, resNum: r.authSeqId, insCode: r.insCode });
      }
    }
  };

  return (
    <div className="mb-4 rounded border border-gray-100 p-3 dark:border-gray-800">
      {header}
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs text-gray-500">
        <span>
          {seqres
            ? `${frame.pdbId?.toUpperCase()} chain ${frame.chain}, SEQRES 1–${frame.length}.`
            : `${frame.unpAcc} (AlphaFold model), UniProt 1–${frame.length}.`} Drag the ruler to zoom; click a residue to focus it in 3D.
        </span>
        {automaticOnAxis > 0 && (
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={showAutomatic} onChange={() => setShowAutomatic((v) => !v)} />
            include automatic assignments
          </label>
        )}
      </div>
      <Ng tag="nightingale-manager" attrs={{ highlight }}>
        {/* The manager syncs zoom and highlight across every registered child. */}
        <div className="flex flex-col" style={{ color: fg }} onMouseLeave={() => setTip(null)}>
          {[
            { key: 'nav', label: '', title: undefined as string | undefined, auto: false, el: <Ng tag="nightingale-navigation" attrs={{ ...common, height: 40, 'show-highlight': true }} /> },
            { key: 'seq', label: 'Sequence', title: undefined as string | undefined, auto: false, el: <Ng tag="nightingale-sequence" attrs={{ ...common, height: 30, sequence: frame.sequence, 'use-ctrl-to-zoom': true }} /> },
            ...rows.map((r) => ({
              key: r.key, label: r.label, title: r.title, auto: !!r.automatic,
              el: <Ng tag="nightingale-track" data={r.features} onChange={onChange}
                      attrs={{ ...common, height: 16, layout: 'default', 'use-ctrl-to-zoom': true }} />,
            })),
          ].map((row) => (
            <div key={row.key} className="flex items-center">
              <div className={`shrink-0 truncate pr-2 text-right text-xs ${row.auto ? 'italic text-gray-400 dark:text-gray-500' : 'text-gray-600 dark:text-gray-400'}`}
                   style={{ width: LABEL_W }} title={row.title ?? row.label}>{row.label}</div>
              <div className="min-w-0 flex-1">{row.el}</div>
            </div>
          ))}
        </div>
      </Ng>

      <div className="mt-2 flex flex-wrap gap-x-3 text-[11px] text-gray-500">
        {(['reactant', 'spectator', 'interaction', 'unknown', 'none'] as const).map((r) => (
          <span key={r} className="flex items-center gap-1">
            <span className="inline-block h-2 w-2" style={{ background: ROLE_COLOR[r] }} />
            {r === 'unknown' ? 'mutated (role not stated)' : r === 'none' ? 'no role stated' : r}
          </span>
        ))}
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2" style={{ background: CONTACT_COLOR }} />contact
        </span>
        {rows.every((r) => r.key === 'domain' || r.key === 'unmodelled') && automaticOnAxis > 0 && !showAutomatic && (
          <span>Only automatic assignments on this domain; tick “include automatic assignments” to draw them.</span>
        )}
        {unplaced > 0 && <span>{unplaced} not drawn (unmodelled, numbering unresolved, on another chain, or on another copy)</span>}
      </div>

      {picked && (
        <div className="mt-2 rounded bg-gray-50 p-2 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">
          <div className="mb-1 font-medium">{picked.label}</div>
          <ul className="space-y-0.5">
            {/* One line per distinct statement; copies of one claim read the same. */}
            {[...new Map(picked.residues.flatMap((r) => {
              const c = claimById.get(r.claimId);
              if (!c) return [];
              const tail = (r.roleType && r.roleType !== 'unknown' ? ` (${r.roleType})` : '')
                + (r.aaVerified === false ? ` · source states ${r.residueAa}, structure has ${r.observedAa}` : '');
              return describe(c).map((d) => [d + tail, d + tail] as const);
            })).keys()].map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      )}

      {tip && (
        <div className="pointer-events-none fixed z-50 max-w-xs rounded bg-gray-900 px-2 py-1 text-xs text-white shadow"
             style={{ left: tip.x + 12, top: tip.y + 12 }} dangerouslySetInnerHTML={{ __html: tip.html }} />
      )}
    </div>
  );
}
