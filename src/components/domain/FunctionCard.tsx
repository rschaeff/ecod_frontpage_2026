// Functional annotation at a glance, for the domain page's sidebar (under Ligands).
//
// Source chips with their tier, catalytic role (measured vs inferred, never
// pooled), a negative-claim marker, and the F-group caveat when one applies.
// Automatic assignments are counted separately from curated and derived ones,
// and `untested` links only ever appear as a count.

import type { FunctionSummary } from '@/lib/function-queries';
import { FLAG_TEXT, TIER_STYLE, TIER_TEXT } from '@/lib/function-display';

export default function FunctionCard({ summary }: { summary: FunctionSummary }) {
  const shown = summary.sources.filter((s) => s.unitBacked > 0);
  const main = shown.filter((s) => s.tier !== 'automatic');
  const automatic = shown.filter((s) => s.tier === 'automatic');
  const untested = summary.sources.reduce((n, s) => n + s.untested, 0);
  const elsewhere = summary.sources.reduce((n, s) => n + s.other, 0);
  const flags = [...new Set(summary.fgroupFlags.map((f) => f.flag))];

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-4 dark:bg-gray-900 dark:border-gray-700">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="font-semibold text-gray-900 dark:text-gray-100">Function</h3>
        <a href="#function" className="text-xs text-blue-600 hover:underline dark:text-blue-400">details ↓</a>
      </div>

      {(summary.catalyticMeasured || summary.catalyticInferred || summary.hasNegative) && (
        <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
          {summary.catalyticMeasured && (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-800 dark:bg-rose-900/30 dark:text-rose-300"
                  title="A curated catalytic residue lies in this domain">
              catalytic (measured)
            </span>
          )}
          {summary.catalyticInferred && !summary.catalyticMeasured && (
            <span className="rounded bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700 dark:bg-rose-900/20 dark:text-rose-300"
                  title="Catalytic role inferred, not measured on this protein">
              catalytic (inferred)
            </span>
          )}
          {summary.hasNegative && (
            <span className="rounded bg-orange-100 px-1.5 py-0.5 font-medium text-orange-800 dark:bg-orange-900/30 dark:text-orange-300"
                  title="A curated source states this protein lacks the activity (e.g. a non-peptidase homologue)">
              negative claim
            </span>
          )}
        </div>
      )}

      {main.length > 0 ? (
        <ul className="space-y-1.5 text-sm">
          {main.map((s) => (
            <li key={`${s.source}-${s.tier}`} className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-gray-900 dark:text-gray-100">{s.displayName}</span>
              <span className="flex shrink-0 items-baseline gap-1.5 text-xs">
                <span className={`rounded px-1.5 py-px text-[10px] font-medium uppercase tracking-wide ${TIER_STYLE[s.tier]}`}
                      title={TIER_TEXT[s.tier]}>
                  {s.tier}
                </span>
                <span className="tabular-nums text-gray-500">{s.unitBacked}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">No curated or derived annotation through this domain.</p>
      )}

      {automatic.length > 0 && (
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          + automatic assignments: {automatic.map((s) => `${s.displayName} (${s.unitBacked})`).join(', ')}
        </p>
      )}

      {(untested > 0 || elsewhere > 0) && (
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          {untested > 0 && <span title="The annotation could not be tested against this domain's boundaries. Not a negative.">{untested} untested</span>}
          {untested > 0 && elsewhere > 0 && ' · '}
          {elsewhere > 0 && <span title="Annotated on this protein, but outside this domain or not localized">{elsewhere} elsewhere on the protein</span>}
        </p>
      )}

      {flags.length > 0 && (
        <div className="mt-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
          {flags.map((f) => <p key={f}>{FLAG_TEXT[f] ?? f}</p>)}
        </div>
      )}

      <p className="mt-3 border-t border-gray-100 pt-2 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
        {summary.nResidues > 0 ? `${summary.nResidues} annotated residues. ` : ''}
        Counts are links through this domain&apos;s own unit.
      </p>
    </div>
  );
}
