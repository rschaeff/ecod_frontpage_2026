import { NextRequest, NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { parseDomainRange } from '@/lib/domain-range';
import { getChainSeqres, mirrorDir, oneLetter, segmentsToSeqres } from '@/lib/seqres-frame';
import { errorInit } from '@/lib/db-errors';

// SEQRES frame of an experimental domain's chain, for the Nightingale sequence view
// (spike). 404 when dark, for predicted domains, or without a configured mirror.
export interface SeqFrame {
  pdbId: string;
  chain: string;
  length: number;                         // SEQRES length of the chain
  sequence: string;                       // one letter per SEQRES position
  domain: { start: number; end: number }[];   // the domain's segments, SEQRES
  unmodelled: { start: number; end: number }[];
  auth: (string | null)[];                // author label per SEQRES position (index = label - 1)
}

const notFound = () =>
  NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 });

export async function GET(_request: NextRequest, { params }: { params: Promise<{ uid: string }> }) {
  if (!isFunctionAnnotationEnabled() || !mirrorDir()) return notFound();
  const { uid } = await params;
  if (!/^\d+$/.test(uid)) {
    return NextResponse.json(
      { success: false, error: { code: 'INVALID_UID', message: 'Invalid domain UID' } }, { status: 400 });
  }
  try {
    const [d] = await query<{ type: string; source_id: string | null; range: string | null }>(
      `SELECT type::text, source_id, range FROM domain WHERE uid = $1`, [parseInt(uid, 10)]);
    if (!d || d.type !== 'experimental structure' || !d.source_id?.includes('_')) return notFound();
    const [pdbId, chain] = d.source_id.split('_');
    const rows = await getChainSeqres(pdbId, chain);
    if (!rows || rows.length === 0) return notFound();

    const segs = parseDomainRange(d.range).filter((s) => !s.chain || s.chain === chain);
    const unmodelled: { start: number; end: number }[] = [];
    for (const r of rows) {
      if (r.observed) continue;
      const last = unmodelled[unmodelled.length - 1];
      if (last && last.end === r.label - 1) last.end = r.label;
      else unmodelled.push({ start: r.label, end: r.label });
    }
    const length = rows[rows.length - 1].label;
    const byLabel = new Map(rows.map((r) => [r.label, r]));
    const data: SeqFrame = {
      pdbId, chain, length,
      sequence: Array.from({ length }, (_, i) => oneLetter(byLabel.get(i + 1)?.mon ?? '')).join(''),
      domain: segmentsToSeqres(rows, segs),
      unmodelled,
      auth: Array.from({ length }, (_, i) => {
        const r = byLabel.get(i + 1);
        return r?.auth == null ? null : `${r.auth}${r.ins ?? ''}`;
      }),
    };
    return NextResponse.json({ success: true, data }, {
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });
  } catch (error) {
    console.error('seqframe error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'FETCH_ERROR', message: 'Failed to read SEQRES frame' } }, errorInit(error));
  }
}
