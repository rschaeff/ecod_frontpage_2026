'use client';

// Residue track for the functional-annotation panel.
//
// One cell per position of the domain, in the numbering Mol* uses (author
// numbering for PDB entries, UniProt numbering for predicted models). Two rows,
// never merged: curated residues (coloured by role) and structure-derived
// contacts. Each source can be toggled; automatic assignments start off.
// Clicking a residue focuses it in the structure viewer; "Show in 3D" colours
// the visible residues there as well.

import { useEffect, useMemo, useRef, useState } from 'react';
import { createSiteSync } from '@/lib/viewer-sync';
import type { FunctionClaim, FunctionResidue, FunctionSource } from '@/lib/function-queries';
import { parseDomainRange, rangeLength } from '@/lib/domain-range';
import { CLAIM_TYPE_LABEL, CONTACT_COLOR, ROLE_COLOR, ROLE_PRIORITY } from '@/lib/function-display';

const MAX_STRIP = 1500;   // positions; longer domains get no strip (lists still show)

export interface ViewerSite {
  chain: string;
  resNum: number;
  insCode: string | null;
  color: { r: number; g: number; b: number };
}

/** Commands for StructureViewer, which forwards them to the Mol* iframe. */
export function sendViewerCommand(action: string, value: unknown) {
  window.dispatchEvent(new CustomEvent('ecod-viewer-command', { detail: { action, value } }));
}

export function hexToRgb(hex: string) {
  const n = parseInt(hex.replace('#', ''), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

type Layer = 'curated' | 'contact';

interface Placed {
  key: string;               // chain:pos
  chain: string;
  pos: number;
  residues: FunctionResidue[];
}

/** Where a residue sits on the strip, or null if it cannot be placed. */
function stripKey(r: FunctionResidue): { chain: string; pos: number } | null {
  if (r.layer === 'predicted') {
    const pos = r.seqPos ?? r.uniprotPos;
    return pos === null ? null : { chain: '', pos };
  }
  if (r.authSeqId === null || r.insCode) return null;
  return { chain: r.authChain ?? '', pos: r.authSeqId };
}

function topRole(residues: FunctionResidue[]): string {
  let best = 'none';
  for (const r of residues) {
    const role = r.roleType ?? 'none';
    if ((ROLE_PRIORITY[role] ?? 0) > (ROLE_PRIORITY[best] ?? 0)) best = role;
  }
  return best;
}

export default function FunctionTrack({ range, residues, claims, sources }: {
  range: string | null;
  residues: FunctionResidue[];
  claims: FunctionClaim[];
  sources: FunctionSource[];
}) {
  const claimById = useMemo(() => new Map(claims.map((c) => [c.claimId, c])), [claims]);
  const segments = useMemo(() => parseDomainRange(range), [range]);

  // Sources that have residues here, and which start switched on.
  const trackSources = useMemo(() => {
    const seen = new Map<string, { automaticOnly: boolean }>();
    for (const r of residues) {
      const c = claimById.get(r.claimId);
      if (!c) continue;
      const prev = seen.get(c.source);
      const auto = c.tier === 'automatic';
      seen.set(c.source, { automaticOnly: prev ? prev.automaticOnly && auto : auto });
    }
    return [...seen.entries()].map(([name, v]) => ({
      name,
      displayName: sources.find((s) => s.name === name)?.displayName ?? name,
      defaultOn: !v.automaticOnly,
    }));
  }, [residues, claimById, sources]);

  const [off, setOff] = useState<Set<string>>(
    () => new Set(trackSources.filter((s) => !s.defaultOn).map((s) => s.name)));
  const [showAutomatic, setShowAutomatic] = useState(false);
  const [in3d, setIn3d] = useState(false);
  const [picked, setPicked] = useState<Placed | null>(null);

  const visible = useMemo(() => residues.filter((r) => {
    const c = claimById.get(r.claimId);
    if (!c || off.has(c.source)) return false;
    if (c.tier === 'automatic' && !showAutomatic) return false;
    return c.link.type === 'unit_backed' && !r.isAbsent;
  }), [residues, claimById, off, showAutomatic]);

  const rows = useMemo(() => {
    const out: Record<Layer, Map<string, Placed>> = { curated: new Map(), contact: new Map() };
    let unplaced = 0;
    for (const r of visible) {
      const c = claimById.get(r.claimId)!;
      const layer: Layer = c.ligand ? 'contact' : 'curated';
      const k = stripKey(r);
      if (!k) { unplaced += 1; continue; }
      const key = `${k.chain}:${k.pos}`;
      const p = out[layer].get(key) ?? { key, chain: k.chain, pos: k.pos, residues: [] };
      p.residues.push(r);
      out[layer].set(key, p);
    }
    return { ...out, unplaced };
  }, [visible, claimById]);

  const sites3d = useMemo((): ViewerSite[] => {
    const sites: ViewerSite[] = [];
    for (const layer of ['curated', 'contact'] as Layer[]) {
      for (const p of rows[layer].values()) {
        if (!p.chain && segments.some((s) => s.chain)) continue;
        const color = layer === 'contact' ? CONTACT_COLOR : (ROLE_COLOR[topRole(p.residues)] ?? ROLE_COLOR.none);
        sites.push({ chain: p.chain, resNum: p.pos, insCode: null, color: hexToRgb(color) });
      }
    }
    return sites;
  }, [rows, segments]);

  // The 3D sites follow what is shown, are resent whenever the viewer reloads or
  // restyles, and are cleared on unmount (lib/viewer-sync).
  const siteSync = useRef<ReturnType<typeof createSiteSync<ViewerSite>> | null>(null);
  useEffect(() => {
    const s = createSiteSync<ViewerSite>(window, (v) => sendViewerCommand('sites', v));
    siteSync.current = s;
    return () => { s.dispose(); siteSync.current = null; };
  }, []);
  useEffect(() => {
    if (in3d) siteSync.current?.show(sites3d);
    else siteSync.current?.hide();
  }, [in3d, sites3d]);

  const total = rangeLength(segments);
  const hasAutomatic = residues.some((r) => claimById.get(r.claimId)?.tier === 'automatic');
  if (residues.length === 0) return null;

  const toggle3d = () => setIn3d(!in3d);

  const pick = (p: Placed) => {
    setPicked(p);
    sendViewerCommand('focusResidue', { chain: p.chain, resNum: p.pos, insCode: null });
  };

  const strip = (layer: Layer, label: string) => {
    const placed = rows[layer];
    if (placed.size === 0) return null;
    return (
      <div className="mb-2">
        <div className="mb-0.5 text-xs text-gray-500">{label} ({placed.size})</div>
        <div className="flex flex-wrap gap-y-1">
          {segments.map((seg) => (
            <div key={`${seg.chain}${seg.start}`} className="mr-2 flex flex-wrap">
              {Array.from({ length: seg.end - seg.start + 1 }, (_, i) => seg.start + i).map((pos) => {
                const p = placed.get(`${seg.chain}:${pos}`);
                const color = p ? (layer === 'contact' ? CONTACT_COLOR : ROLE_COLOR[topRole(p.residues)] ?? ROLE_COLOR.none) : undefined;
                return p ? (
                  <button key={pos} type="button" onClick={() => pick(p)}
                          className="h-3 w-1.5 hover:outline hover:outline-1 hover:outline-gray-900"
                          style={{ background: color }}
                          title={`${seg.chain ? seg.chain + ':' : ''}${pos} · ${p.residues.length} annotation(s)`}
                          aria-label={`Residue ${seg.chain ? seg.chain + ' ' : ''}${pos}`} />
                ) : (
                  <span key={pos} className={`h-3 w-1.5 ${pos % 10 === 0 ? 'bg-gray-300 dark:bg-gray-600' : 'bg-gray-100 dark:bg-gray-800'}`} />
                );
              })}
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="mb-4 rounded border border-gray-100 p-3 dark:border-gray-800">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">Annotated residues</h3>
        <button type="button" onClick={toggle3d}
                className={`rounded border px-2 py-0.5 text-xs ${in3d
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-gray-300 text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300'}`}>
          {in3d ? 'Shown in 3D' : 'Show in 3D'}
        </button>
      </div>

      <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {trackSources.map((s) => (
          <label key={s.name} className="flex items-center gap-1 text-gray-700 dark:text-gray-300">
            <input type="checkbox" checked={!off.has(s.name)}
                   onChange={() => setOff((prev) => {
                     const n = new Set(prev);
                     if (n.has(s.name)) n.delete(s.name); else n.add(s.name);
                     return n;
                   })} />
            {s.displayName}
          </label>
        ))}
        {hasAutomatic && (
          <label className="flex items-center gap-1 text-gray-500">
            <input type="checkbox" checked={showAutomatic} onChange={() => setShowAutomatic((v) => !v)} />
            include automatic assignments
          </label>
        )}
      </div>

      {total > 0 && total <= MAX_STRIP ? (
        <>
          {strip('curated', 'Curated residues')}
          {strip('contact', 'Structure contacts')}
        </>
      ) : (
        <p className="text-xs text-gray-500">This domain is too long for a residue strip; residues are listed per annotation below.</p>
      )}

      <div className="flex flex-wrap gap-x-3 text-[11px] text-gray-500">
        {(['reactant', 'spectator', 'interaction', 'unknown', 'none'] as const).map((r) => (
          <span key={r} className="flex items-center gap-1">
            <span className="inline-block h-2 w-2" style={{ background: ROLE_COLOR[r] }} />
            {r === 'unknown' ? 'mutated (role not stated)' : r === 'none' ? 'no role stated' : r}
          </span>
        ))}
        <span className="flex items-center gap-1">
          <span className="inline-block h-2 w-2" style={{ background: CONTACT_COLOR }} />contact
        </span>
        {rows.unplaced > 0 && <span>{rows.unplaced} not placeable on the strip (unmodelled or numbering unresolved)</span>}
      </div>

      {picked && (
        <div className="mt-2 rounded bg-gray-50 p-2 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">
          <div className="mb-1 font-medium">
            {picked.chain ? `${picked.chain}:` : ''}{picked.residues[0]?.observedAa ?? picked.residues[0]?.residueAa ?? ''}{picked.pos}
          </div>
          <ul className="space-y-0.5">
            {picked.residues.map((r) => {
              const c = claimById.get(r.claimId);
              const what = c?.ligand
                ? `contact with ${c.ligand.ccd ?? c.ligand.kind ?? c.ligand.class}`
                : (c?.term.name ?? r.roleTerm ?? (c ? CLAIM_TYPE_LABEL[c.claimType] ?? c.claimType : ''));
              return (
                <li key={r.residueId}>
                  {sources.find((s) => s.name === c?.source)?.displayName ?? c?.source}: {what}
                  {r.roleType && r.roleType !== 'unknown' ? ` (${r.roleType})` : ''}
                  {r.aaVerified === false ? ` · source states ${r.residueAa}, structure has ${r.observedAa}` : ''}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
