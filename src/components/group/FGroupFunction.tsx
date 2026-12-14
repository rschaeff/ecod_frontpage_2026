// Functional annotation over an F-group's members, for /group/[id].
//
// Tiers are never pooled: "annotated" means a curated or derived claim placed
// inside the domain; automatic assignments are counted apart and listed in a
// collapsed group (SPEC D2). Catalytic and negative counts use vetted claims only.

import Link from 'next/link';
import type { FGroupFunction, FGroupSource } from '@/lib/function-queries';
import { FLAG_TEXT, TIER_STYLE } from '@/lib/function-display';

function pct(n: number, of: number): string {
  if (!of) return '—';
  const p = (100 * n) / of;
  return p > 0 && p < 0.1 ? '<0.1%' : `${p.toFixed(1)}%`;
}

/** Flag banners; shown above everything else on the page. */
export function FGroupFlagBanners({ fn }: { fn: FGroupFunction }) {
  if (fn.flags.length === 0) return null;
  // One banner per flag. A flag can rest on several curation cases whose
  // statements read alike; each distinct statement is shown once.
  const byFlag = new Map<string, Map<string, { cases: number; maxSupporting: number }>>();
  for (const f of fn.flags) {
    const texts = byFlag.get(f.flag) ?? new Map();
    const t = texts.get(f.evidence) ?? { cases: 0, maxSupporting: 0 };
    texts.set(f.evidence, { cases: t.cases + 1, maxSupporting: Math.max(t.maxSupporting, f.nSupporting) });
    byFlag.set(f.flag, texts);
  }
  return (
    <div className="space-y-3">
      {[...byFlag.entries()].map(([flag, texts]) => {
        const all = [...texts.entries()];
        const cases = all.reduce((n, [, t]) => n + t.cases, 0);
        const most = Math.max(...all.map(([, t]) => t.maxSupporting));
        const sources = [...new Set(fn.flags.filter((f) => f.flag === flag).map((f) => SOURCE_LABEL[f.sourceName] ?? f.sourceName))];
        return (
        <div key={flag} role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">{FLAG_TEXT[flag] ?? flag}</p>
          <p className="mt-1">
            Curated from {sources.join(' and ')}
            {cases > 1 ? ` in ${cases} cases` : ''}, on ECOD v295 and re-tested on the current release;
            up to {most.toLocaleString()} member domains carry the evidence.
          </p>
          <details className="mt-1">
            <summary className="cursor-pointer text-amber-800">Evidence</summary>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-amber-900/90">
              {all.map(([evidence, t]) => (
                <li key={evidence}>
                  {evidence}{' '}
                  <span className="text-amber-700">
                    ({t.cases > 1 ? `${t.cases} cases; ` : ''}{t.maxSupporting.toLocaleString()} domains)
                  </span>
                </li>
              ))}
            </ul>
          </details>
          <Link href="/documentation/function#flags" className="mt-1 inline-block text-amber-800 underline">
            What this means
          </Link>
        </div>
        );
      })}
    </div>
  );
}

// Flags name the resource the curation case came from, not the web source split.
const SOURCE_LABEL: Record<string, string> = { merops: 'MEROPS', sfld_archive: 'SFLD', sfld_interpro: 'SFLD' };

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="border rounded-lg p-4 bg-white shadow-sm">
      <div className="text-2xl font-semibold">{value.toLocaleString()}</div>
      <div className="text-sm text-gray-500">{label}</div>
      {sub && <div className="text-xs text-gray-400 mt-1">{sub}</div>}
    </div>
  );
}

function SourceRow({ s, nMembers }: { s: FGroupSource; nMembers: number }) {
  return (
    <tr className="align-top hover:bg-gray-50">
      <td className="p-2 border-b">{s.displayName}</td>
      <td className="p-2 border-b">
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium uppercase ${TIER_STYLE[s.tier]}`}>{s.tier}</span>
      </td>
      <td className="p-2 border-b text-right tabular-nums whitespace-nowrap">
        {s.nDomains.toLocaleString()} <span className="text-xs text-gray-400">{pct(s.nDomains, nMembers)}</span>
      </td>
      <td className="p-2 border-b">
        {s.topTerms.length === 0 ? (
          <span className="text-gray-400">—</span>
        ) : (
          <ul className="flex flex-wrap gap-x-3 gap-y-1">
            {s.topTerms.map((t) => {
              const label = t.name && t.name !== t.acc ? `${t.name}` : t.acc;
              return (
                <li key={`${t.acc}${t.isNegative}`} className={t.isNegative ? 'text-red-700' : ''}>
                  {/* Internal paths (ECOD compound pages) go through Link for the base path. */}
                  {t.url?.startsWith('/') ? (
                    <Link href={t.url} className="text-blue-600 hover:underline">{label}</Link>
                  ) : t.url ? (
                    <a href={t.url} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">{label}</a>
                  ) : label}
                  {t.name && t.name !== t.acc && <span className="ml-1 font-mono text-xs text-gray-400">{t.acc}</span>}
                  {t.isNegative && <span className="ml-1 text-xs">(negative)</span>}
                  <span className="ml-1 text-xs text-gray-500">{t.nDomains.toLocaleString()}</span>
                </li>
              );
            })}
          </ul>
        )}
      </td>
    </tr>
  );
}

function SourceTable({ rows, nMembers }: { rows: FGroupSource[]; nMembers: number }) {
  return (
    <table className="w-full text-sm border">
      <thead className="bg-gray-50 text-left">
        <tr>
          <th className="p-2 border-b">Source</th>
          <th className="p-2 border-b">Tier</th>
          <th className="p-2 border-b text-right">Domains</th>
          <th className="p-2 border-b">Commonest annotations (domains)</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s) => <SourceRow key={`${s.name}-${s.tier}`} s={s} nMembers={nMembers} />)}
      </tbody>
    </table>
  );
}

export default function FGroupFunctionSection({ fn }: { fn: FGroupFunction }) {
  const vetted = fn.sources.filter((s) => s.tier !== 'automatic');
  const automatic = fn.sources.filter((s) => s.tier === 'automatic');
  return (
    <section id="function">
      <h2 className="text-xl font-semibold mb-3">Functional annotation</h2>
      {fn.sources.length === 0 ? (
        <p className="text-gray-500 text-sm">No functional annotation is placed in this F-group&apos;s domains.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
            <Stat label="annotated (curated or derived)" value={fn.nAnnotated}
                  sub={`${pct(fn.nAnnotated, fn.nMembers)} of ${fn.nMembers.toLocaleString()} members`} />
            <Stat label="with curated annotation" value={fn.nCurated}
                  sub={`${pct(fn.nCurated, fn.nMembers)} of ${fn.nMembers.toLocaleString()} members`} />
            <Stat label="catalytic (measured)" value={fn.nCatalyticMeasured}
                  sub={fn.nCatalyticInferred ? `${fn.nCatalyticInferred.toLocaleString()} more catalytic (inferred)` : undefined} />
            <Stat label="with a negative annotation" value={fn.nNegative}
                  sub="the source states an activity is absent" />
          </div>

          {vetted.length > 0 && <SourceTable rows={vetted} nMembers={fn.nMembers} />}

          {automatic.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm text-gray-600">
                Automatic assignments ({automatic.length} {automatic.length === 1 ? 'source' : 'sources'}
                {fn.nAutomaticOnly > 0 && <>; {fn.nAutomaticOnly.toLocaleString()} domains have nothing else</>})
              </summary>
              <div className="mt-2"><SourceTable rows={automatic} nMembers={fn.nMembers} /></div>
            </details>
          )}
        </>
      )}
      <p className="text-xs text-gray-500 mt-2">
        Counted over current member domains, per source and evidence tier; a domain counts when the
        annotated unit lies inside it. Catalytic and negative counts use curated and derived annotation
        only.{' '}
        <Link href="/documentation/function" className="text-blue-600 hover:underline">About this annotation</Link>
      </p>
    </section>
  );
}
