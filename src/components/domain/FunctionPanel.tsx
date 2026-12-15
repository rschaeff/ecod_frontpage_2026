'use client';

// Functional annotation of one domain, for the domain page's main column.
//
// Lazy-loaded from /api/domain/[uid]/function so the page's own payload stays
// small. Three tabs:
//   Summary       one row per source (key terms, deduplicated), the residue track
//                 (it drives the 3D view) and the F-group caveat in one line;
//   All evidence  every claim, grouped by source, as below;
//   Sources       versions, licences and the attribution each source requires.
// Within a source in "All evidence":
//   - curated and derived claims are listed, expanded;
//   - automatic assignments sit in a collapsed, labelled group;
//   - links outside the domain or without a position are greyed, with the reason;
//   - `untested` links are only counted (not a negative, and never shown as one);
//   - negative claims are shown as negatives, with the source's reason.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { basePath } from '@/lib/config';
import type { DomainFunction, FunctionClaim, FunctionResidue, FunctionSource } from '@/lib/function-queries';
import FunctionTrack from '@/components/domain/FunctionTrack';
import FunctionNightingale from '@/components/domain/FunctionNightingale';
import { CLAIM_TYPE_LABEL, FLAG_TEXT, LINK_TEXT, ROLE_COLOR, ROLE_PRIORITY, TIER_STYLE, TIER_TEXT, roleLabel } from '@/lib/function-display';

type State =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'empty' }
  | { status: 'ok'; data: DomainFunction };

function TierBadge({ tier }: { tier: string }) {
  return (
    <span className={`rounded px-1.5 py-px text-[10px] font-medium uppercase tracking-wide ${TIER_STYLE[tier] ?? ''}`}
          title={TIER_TEXT[tier]}>
      {tier}
    </span>
  );
}

function residueLabel(r: FunctionResidue): string {
  if (r.layer === 'predicted') return `${r.residueAa ?? r.observedAa ?? ''}${r.seqPos ?? r.uniprotPos ?? '?'}`;
  if (r.authSeqId !== null) {
    return `${r.authChain ?? ''}:${r.observedAa ?? r.residueAa ?? ''}${r.authSeqId}${r.insCode ?? ''}`;
  }
  return `UniProt ${r.residueAa ?? ''}${r.uniprotPos ?? '?'} (not in model)`;
}

function residueTitle(r: FunctionResidue): string {
  return [
    r.roleTerm, r.roleType && `role: ${r.roleType}`,
    r.aaVerified === false && `source states ${r.residueAa}, structure has ${r.observedAa}`,
    r.frameStatus !== 'resolved' && r.frameStatus !== 'direct' && `numbering: ${r.frameStatus}`,
    r.copyKind === 'projected' && 'placed on this copy of the protein',
  ].filter(Boolean).join(' · ');
}

function Residues({ residues }: { residues: FunctionResidue[] }) {
  if (residues.length === 0) return null;
  // One chip per position: a source can state several roles for one residue
  // (M-CSA does), which would otherwise list the position once per role.
  const byLabel = new Map<string, FunctionResidue[]>();
  for (const r of residues) {
    const k = residueLabel(r);
    byLabel.set(k, [...(byLabel.get(k) ?? []), r]);
  }
  const all = [...byLabel.values()];
  const shown = all.slice(0, 40);
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {shown.map((group) => {
        const r = group.reduce((best, x) =>
          (ROLE_PRIORITY[x.roleType ?? 'none'] ?? 0) > (ROLE_PRIORITY[best.roleType ?? 'none'] ?? 0) ? x : best);
        return (
        <span key={r.residueId}
              className={`rounded border px-1 font-mono text-[11px] ${r.isAbsent ? 'line-through opacity-60' : ''}`}
              style={{ borderColor: ROLE_COLOR[r.roleType ?? 'none'] ?? ROLE_COLOR.none }}
              title={[...new Set(group.map(residueTitle))].join('\n')}>
          {residueLabel(r)}{group.some((x) => x.aaVerified === false) ? '*' : ''}
        </span>
        );
      })}
      {all.length > shown.length && (
        <span className="text-[11px] text-gray-500">+{all.length - shown.length} more</span>
      )}
    </div>
  );
}

/** Rows shown per source before "show all"; the rest stay one click away. */
const ROWS_SHOWN = 6;

function termCell(c: FunctionClaim) {
  if (c.ligand) {
    const what = c.ligand.ccd ?? c.term.name ?? c.ligand.kind ?? c.ligand.class;
    return (
      <span>
        {c.term.url && c.term.url.startsWith('/') ? (
          <Link href={c.term.url} className="text-blue-600 hover:underline dark:text-blue-400">{what}</Link>
        ) : what}
        {c.ligand.kind && c.ligand.ccd && <span className="ml-1 text-gray-500">({c.ligand.kind})</span>}
        {c.ligand.assemblyVerdict === 'cross_assembly' && (
          <span className="ml-1 text-xs text-gray-500" title="The contact is between copies in different biological assemblies">
            crystal contact
          </span>
        )}
      </span>
    );
  }
  // Swiss-Prot site and mutagenesis features have no term of their own; their
  // source_record is an internal feature id, never a label.
  const label = c.term.name || c.term.acc || c.scopedActivity
    || CLAIM_TYPE_LABEL[c.claimType] || c.claimType;
  return (
    <span>
      {c.term.url ? (
        <a href={c.term.url} target="_blank" rel="noopener noreferrer"
           className="text-blue-600 hover:underline dark:text-blue-400">{label}</a>
      ) : label}
      {c.term.acc && c.term.name && <span className="ml-1 font-mono text-xs text-gray-500">{c.term.acc}</span>}
      {c.term.ecNumber && <span className="ml-1 font-mono text-xs text-gray-500">EC {c.term.ecNumber}</span>}
      {c.scopedActivity && c.term.name && <span className="ml-1 text-xs text-gray-500">for {c.scopedActivity}</span>}
    </span>
  );
}

function ClaimRow({ c, residues }: { c: FunctionClaim; residues: FunctionResidue[] }) {
  const muted = c.link.type !== 'unit_backed';
  // A negative claim's unit keeps the source's role (MEROPS marks the peptidase unit
  // catalytic even for a non-peptidase homologue); showing it would read as the
  // opposite of the claim, so the role cell stays empty.
  const role = c.isNegative ? null : roleLabel(c.link.role, c.link.roleConfidence);
  const copies = (c.link.structureCopies ?? 0) + c.link.structureCopiesExt;
  return (
    <tr className={`align-top ${muted ? 'text-gray-400 dark:text-gray-500' : ''}`}>
      <td className="py-1.5 pr-3">
        {termCell(c)}
        {c.isNegative && (
          <div className="mt-0.5 text-xs font-medium text-orange-700 dark:text-orange-300">
            Negative: {c.negativeReason}
          </div>
        )}
        {c.effects.length > 0 && (
          <ul className="mt-0.5 list-disc pl-4 text-xs text-gray-600 dark:text-gray-400">
            {c.effects.map((e) => <li key={e.clauseIndex}>{e.text ?? `${e.effect} ${e.severity ?? ''}`}</li>)}
          </ul>
        )}
        {!muted && <Residues residues={residues} />}
      </td>
      <td className="py-1.5 pr-3"><TierBadge tier={c.tier} /></td>
      <td className="py-1.5 pr-3 text-xs" title={LINK_TEXT[c.link.type]?.help}>
        {LINK_TEXT[c.link.type]?.label ?? c.link.type}
        {c.link.overlapFraction !== null && c.link.type === 'unit_backed' && c.link.overlapFraction < 1 && (
          <span className="ml-1 text-gray-500">{Math.round(c.link.overlapFraction * 100)}%</span>
        )}
      </td>
      <td className="py-1.5 pr-3 text-xs"
          title={c.isNegative ? 'The source states this protein lacks the activity, so no role is shown' : undefined}>
        {role ?? '—'}
      </td>
      <td className="py-1.5 text-right text-xs tabular-nums"
          title={copies > 1 ? 'Structures of this protein that carry the same annotation in this F-group' : undefined}>
        {copies > 1 ? copies : ''}
      </td>
    </tr>
  );
}

function ClaimTable({ claims, residuesByClaim }: {
  claims: FunctionClaim[];
  residuesByClaim: Map<number, FunctionResidue[]>;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? claims : claims.slice(0, ROWS_SHOWN);
  return (
    <>
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-gray-500">
          <th className="pb-1 pr-3 font-normal">Annotation</th>
          <th className="pb-1 pr-3 font-normal">Tier</th>
          <th className="pb-1 pr-3 font-normal">Where</th>
          <th className="pb-1 pr-3 font-normal">Role</th>
          <th className="pb-1 text-right font-normal">Copies</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
        {shown.map((c) => (
          <ClaimRow key={c.claimId} c={c} residues={residuesByClaim.get(c.claimId) ?? []} />
        ))}
      </tbody>
    </table>
    {claims.length > shown.length && (
      <button type="button" onClick={() => setAll(true)}
              className="mt-1 text-xs text-blue-600 hover:underline dark:text-blue-400">
        Show all {claims.length}
      </button>
    )}
    </>
  );
}

function SourceGroup({ source, claims, residuesByClaim }: {
  source: FunctionSource | undefined;
  claims: FunctionClaim[];
  residuesByClaim: Map<number, FunctionResidue[]>;
}) {
  const shown = claims.filter((c) => c.link.type !== 'untested');
  const untested = claims.length - shown.length;
  const main = shown.filter((c) => c.tier !== 'automatic');
  const automatic = shown.filter((c) => c.tier === 'automatic');
  return (
    <section className="py-3 first:pt-0">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h3 className="font-medium text-gray-900 dark:text-gray-100">
          {source?.url ? (
            <a href={source.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
              {source.displayName}
            </a>
          ) : (source?.displayName ?? claims[0]?.source)}
        </h3>
        {/* version only when it is a version; some sources carry a provenance note there */}
        {source?.version && source.version.length <= 40 && (
          <span className="text-xs text-gray-500">{source.version}</span>
        )}
      </div>
      {main.length > 0 && <ClaimTable claims={main} residuesByClaim={residuesByClaim} />}
      {automatic.length > 0 && (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer select-none text-xs text-gray-600 hover:text-gray-900 dark:text-gray-400">
            Automatic assignments ({automatic.length})
          </summary>
          <div className="mt-1"><ClaimTable claims={automatic} residuesByClaim={residuesByClaim} /></div>
        </details>
      )}
      {untested > 0 && (
        <p className="mt-1 text-xs text-gray-500" title={LINK_TEXT.untested.help}>
          {untested} untested {untested === 1 ? 'link' : 'links'}: the annotated unit could not be tested
          against this domain&apos;s boundaries. Not a negative.
        </p>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ summary tab

/** Short label for a claim in the summary: the term, the ligand, or the claim type. */
function summaryLabel(c: FunctionClaim): { text: string; url: string | null } {
  if (c.ligand) {
    return { text: c.ligand.ccd ?? c.term.name ?? c.ligand.kind ?? c.ligand.class, url: c.term.url };
  }
  const text = c.term.name || c.term.acc || c.scopedActivity || CLAIM_TYPE_LABEL[c.claimType] || c.claimType;
  return { text, url: c.term.url };
}

const LABELS_SHOWN = 4;

function SourceSummaryRow({ source, claims, residuesByClaim }: {
  source: FunctionSource | undefined;
  claims: FunctionClaim[];                 // this source's curated/derived unit_backed claims
  residuesByClaim: Map<number, FunctionResidue[]>;
}) {
  // Distinct labels with how many claims carry each, negatives kept apart.
  const labels = new Map<string, { text: string; url: string | null; n: number; negative: boolean; ec: string | null }>();
  for (const c of claims) {
    const l = summaryLabel(c);
    const key = `${c.isNegative ? '!' : ''}${l.text}`;
    const cur = labels.get(key);
    if (cur) cur.n += 1;
    else labels.set(key, { ...l, n: 1, negative: c.isNegative, ec: c.term.ecNumber });
  }
  // Mutagenesis records have no term: "14 mutations" reads better than "Mutagenesis ×14".
  for (const [k, l] of labels) {
    if (l.text === CLAIM_TYPE_LABEL.perturbation && !l.url) {
      labels.set(k, { ...l, text: `${l.n} mutation${l.n === 1 ? '' : 's'}`, n: 1 });
    }
  }
  const list = [...labels.values()].sort((a, b) => Number(b.negative) - Number(a.negative) || b.n - a.n);
  const shown = list.slice(0, LABELS_SHOWN);

  const positions = new Set(claims.flatMap((c) => (residuesByClaim.get(c.claimId) ?? []).map(residueLabel)));
  const role = claims
    .filter((c) => !c.isNegative && c.link.role && c.link.role !== 'unknown')
    .map((c) => roleLabel(c.link.role, c.link.roleConfidence))
    .sort((a, b) => (b?.includes('measured') ? 1 : 0) - (a?.includes('measured') ? 1 : 0))[0];
  const tiers = [...new Set(claims.map((c) => c.tier))];

  return (
    <tr className="align-top">
      <td className="py-1.5 pr-3 whitespace-nowrap">
        <span className="font-medium text-gray-900 dark:text-gray-100">{source?.displayName ?? claims[0]?.source}</span>
        {tiers.map((t) => <span key={t} className="ml-1.5 align-middle"><TierBadge tier={t} /></span>)}
      </td>
      <td className="py-1.5 pr-3 text-sm">
        {shown.map((l, i) => (
          <span key={`${l.negative}${l.text}`}>
            {i > 0 && <span className="text-gray-400">, </span>}
            {l.negative && <span className="font-medium text-orange-700 dark:text-orange-300">not active: </span>}
            {l.url ? (
              l.url.startsWith('/')
                ? <Link href={l.url} className="text-blue-600 hover:underline dark:text-blue-400">{l.text}</Link>
                : <a href={l.url} target="_blank" rel="noopener noreferrer"
                     className="text-blue-600 hover:underline dark:text-blue-400">{l.text}</a>
            ) : l.text}
            {l.ec && <span className="ml-1 font-mono text-xs text-gray-500">EC {l.ec}</span>}
            {l.n > 1 && <span className="ml-0.5 text-xs text-gray-500">×{l.n}</span>}
          </span>
        ))}
        {list.length > shown.length && (
          <span className="ml-1 text-xs text-gray-500">+{list.length - shown.length} more</span>
        )}
      </td>
      <td className="py-1.5 pr-3 text-xs text-gray-600 dark:text-gray-400 whitespace-nowrap">{role ?? ''}</td>
      <td className="py-1.5 text-right text-xs tabular-nums text-gray-500 whitespace-nowrap">
        {positions.size > 0 ? `${positions.size} res.` : ''}
      </td>
    </tr>
  );
}

function SummaryTab({ data, range, residuesByClaim, onShowEvidence }: {
  data: DomainFunction;
  range: string | null;
  residuesByClaim: Map<number, FunctionResidue[]>;
  onShowEvidence: () => void;
}) {
  const all = data.groups.flatMap((g) => g.claims);
  const vetted = (c: FunctionClaim) => c.link.type === 'unit_backed' && c.tier !== 'automatic';
  const rows = data.groups
    .map((g) => ({ g, claims: g.claims.filter(vetted) }))
    .filter((r) => r.claims.length > 0);
  const automatic = all.filter((c) => c.link.type === 'unit_backed' && c.tier === 'automatic');
  const autoSources = [...new Set(automatic.map((c) => data.sources.find((s) => s.name === c.source)?.displayName ?? c.source))];
  const elsewhere = all.filter((c) => c.link.type === 'out_of_domain' || c.link.type === 'accession_only').length;
  const untested = all.filter((c) => c.link.type === 'untested').length;
  const flags = [...new Map(data.fgroupFlags.map((f) => [f.flag, f])).values()];

  return (
    <div className="space-y-4">
      {flags.length > 0 && (
        <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          {flags.map((f) => (
            <details key={f.flag}>
              <summary className="cursor-pointer select-none">
                <strong>{FLAG_TEXT[f.flag] ?? f.flag}</strong>
              </summary>
              <p className="mt-1 text-xs">{f.evidence}</p>
            </details>
          ))}
        </div>
      )}

      {rows.length > 0 ? (
        <table className="w-full">
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {rows.map(({ g, claims }) => (
              <SourceSummaryRow key={g.source} claims={claims} residuesByClaim={residuesByClaim}
                                source={data.sources.find((s) => s.name === g.source)} />
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-gray-500">No curated or derived annotation lies in this domain.</p>
      )}

      {(automatic.length > 0 || elsewhere > 0 || untested > 0) && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {[
            automatic.length > 0 && `${automatic.length} automatic assignment${automatic.length === 1 ? '' : 's'} (${autoSources.join(', ')})`,
            elsewhere > 0 && `${elsewhere} elsewhere on the protein`,
            untested > 0 && `${untested} untested (not a negative)`,
          ].filter(Boolean).join(' · ')}
          {' — '}
          <button type="button" onClick={onShowEvidence} className="text-blue-600 hover:underline dark:text-blue-400">
            see all evidence
          </button>
        </p>
      )}

      <FunctionNightingale uid={data.uid} data={data}
        fallback={<FunctionTrack range={range} residues={data.residues} claims={all} sources={data.sources} />} />
    </div>
  );
}

function SourcesTab({ data }: { data: DomainFunction }) {
  const present = new Set(data.groups.map((g) => g.source));
  const sources = data.sources.filter((s) => present.has(s.name));
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-gray-500">
        Computed against ECOD {data.provenance?.pinVersion ?? 'v295'} and shown on the current release; domains
        new in v296 were annotated by the same pipeline
        {data.provenance?.buildId ? ` (build ${data.provenance.buildId})` : ''}.{' '}
        <Link href="/documentation/function" className="text-blue-600 hover:underline dark:text-blue-400">
          About this annotation
        </Link>
      </p>
      <ul className="divide-y divide-gray-100 dark:divide-gray-800">
        {sources.map((s) => (
          <li key={s.name} className="py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              {s.url ? (
                <a href={s.url} target="_blank" rel="noopener noreferrer"
                   className="font-medium text-blue-600 hover:underline dark:text-blue-400">{s.displayName}</a>
              ) : <span className="font-medium">{s.displayName}</span>}
              <span className="text-xs text-gray-500">
                {s.redistributable ? s.licence : 'redistribution terms under review'}
              </span>
            </div>
            {s.attribution && <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">{s.attribution}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

type Tab = 'summary' | 'evidence' | 'sources';

export default function FunctionPanel({ uid, range }: { uid: number; range: string | null }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [tab, setTab] = useState<Tab>('summary');

  useEffect(() => {
    let cancelled = false;
    fetch(`${basePath}/api/domain/${uid}/function`)
      .then(async (r) => {
        if (r.status === 404) return { status: 'empty' } as State;
        if (!r.ok) return { status: 'error' } as State;
        const body = await r.json();
        return body?.success ? ({ status: 'ok', data: body.data } as State) : ({ status: 'error' } as State);
      })
      .catch(() => ({ status: 'error' }) as State)
      .then((s) => { if (!cancelled) setState(s); });
    return () => { cancelled = true; };
  }, [uid]);

  const residuesByClaim = useMemo(() => {
    const m = new Map<number, FunctionResidue[]>();
    if (state.status === 'ok') {
      for (const r of state.data.residues) {
        const list = m.get(r.claimId) ?? [];
        list.push(r);
        m.set(r.claimId, list);
      }
    }
    return m;
  }, [state]);

  if (state.status === 'empty') return null;

  const claimCount = state.status === 'ok'
    ? state.data.groups.reduce((n, g) => n + g.claims.length, 0) : 0;
  const tabs: { id: Tab; label: string }[] = [
    { id: 'summary', label: 'Summary' },
    { id: 'evidence', label: `All evidence (${claimCount})` },
    { id: 'sources', label: 'Sources' },
  ];

  return (
    <div id="function" className="bg-white rounded-lg shadow-sm border border-gray-200 p-6 dark:bg-gray-900 dark:border-gray-700">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b border-gray-200 dark:border-gray-700">
        <h2 className="pb-2 text-lg font-semibold text-gray-900 dark:text-gray-100">Functional annotation</h2>
        {state.status === 'ok' && (
          <div role="tablist" aria-label="Functional annotation" className="flex gap-1 text-sm">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
                      onClick={() => setTab(t.id)}
                      className={`-mb-px border-b-2 px-3 pb-2 ${tab === t.id
                        ? 'border-blue-600 font-medium text-blue-700 dark:text-blue-300'
                        : 'border-transparent text-gray-500 hover:text-gray-800 dark:hover:text-gray-200'}`}>
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {state.status === 'loading' && <p className="text-sm text-gray-500">Loading…</p>}
      {state.status === 'error' && <p className="text-sm text-gray-500">Functional annotation is unavailable right now.</p>}
      {state.status === 'ok' && tab === 'summary' && (
        <SummaryTab data={state.data} range={range} residuesByClaim={residuesByClaim}
                    onShowEvidence={() => setTab('evidence')} />
      )}
      {state.status === 'ok' && tab === 'evidence' && (
        <div className="divide-y divide-gray-100 dark:divide-gray-800">
          {state.data.groups.map((g) => (
            <SourceGroup key={g.source}
                         source={state.data.sources.find((s) => s.name === g.source)}
                         claims={g.claims}
                         residuesByClaim={residuesByClaim} />
          ))}
        </div>
      )}
      {state.status === 'ok' && tab === 'sources' && <SourcesTab data={state.data} />}
    </div>
  );
}
