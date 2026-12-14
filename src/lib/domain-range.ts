/**
 * ECOD domain ranges, as stored in domain.range.
 *
 *   experimental  "A:3-296" or "A:1-100,A:150-200" (author chain and numbering)
 *   predicted     "1-225"  (no chain; UniProt numbering)
 *
 * Starts may be negative ("A:-5-120") and ends may carry an insertion code
 * ("A:10A-52"); the code is dropped, since a strip of positions cannot order it.
 */
export interface RangeSegment {
  chain: string;      // '' for predicted models
  start: number;
  end: number;
}

const SEGMENT = /^(?:([^:,]+):)?(-?\d+)[A-Za-z]?-(-?\d+)[A-Za-z]?$/;

export function parseDomainRange(range: string | null | undefined): RangeSegment[] {
  if (!range) return [];
  const out: RangeSegment[] = [];
  for (const part of range.split(',')) {
    const m = SEGMENT.exec(part.trim());
    if (!m) continue;
    const a = parseInt(m[2], 10);
    const b = parseInt(m[3], 10);
    out.push({ chain: m[1] ?? '', start: Math.min(a, b), end: Math.max(a, b) });
  }
  return out;
}

/** Number of positions the segments span; used to cap the strip's size. */
export function rangeLength(segments: RangeSegment[]): number {
  return segments.reduce((n, s) => n + (s.end - s.start + 1), 0);
}
