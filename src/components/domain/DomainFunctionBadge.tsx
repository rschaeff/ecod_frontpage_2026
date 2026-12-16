// Compact function marker for domain lists (protein and PDB pages).
//
// Same vocabulary as the domain card: "catalytic (measured)" and "catalytic
// (inferred)" are distinct, a negative claim has its own marker, and automatic
// assignments never earn a coloured badge: a domain with only automatic
// assignments gets a grey "automatic only". Links to the domain's function panel.

import Link from 'next/link';
import type { DomainFunctionBadge as Badge } from '@/lib/function-queries';

const PILL = 'inline-flex items-center rounded px-1.5 py-px text-[10px] font-medium leading-4 whitespace-nowrap';

export default function DomainFunctionBadge({ uid, badge }: { uid: number; badge?: Badge }) {
  if (!badge) return null;
  const vetted = badge.sources.length > 0;
  const tip = [
    vetted ? `Curated/derived: ${badge.sources.join(', ')}` : null,
    badge.automatic.length ? `Automatic: ${badge.automatic.join(', ')}` : null,
  ].filter(Boolean).join('\n');

  let main: { label: string; cls: string };
  if (badge.catalytic === 'measured') {
    main = { label: 'catalytic (measured)', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300' };
  } else if (badge.catalytic === 'inferred') {
    main = { label: 'catalytic (inferred)', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-900/20 dark:text-rose-300' };
  } else if (vetted) {
    main = { label: 'function', cls: 'bg-sky-50 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300' };
  } else {
    main = { label: 'automatic only', cls: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400' };
  }

  return (
    <Link href={`/domain/${uid}#function`} title={tip} className="ml-2 inline-flex gap-1 align-middle hover:opacity-80">
      <span className={`${PILL} ${main.cls}`}>{main.label}</span>
      {badge.hasNegative && (
        <span className={`${PILL} bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300`}
              title="A curated source states this protein lacks the activity">
          negative
        </span>
      )}
    </Link>
  );
}
