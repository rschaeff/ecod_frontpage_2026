import { NextRequest, NextResponse } from 'next/server';
import { isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { getSeqFrame } from '@/lib/seqres-frame';
import { errorInit } from '@/lib/db-errors';

// The sequence axis of a domain (SEQRES chain or AFDB protein) for the Nightingale
// view; see src/lib/seqres-frame.ts. 404 when dark, and when the domain has no frame
// (no chain_seqres / protein_seq row, or the tables are not on this server): the
// panel then shows the plain track. Internal; not part of /api/v1.
export type { SeqFrame } from '@/lib/seqres-frame';

const notFound = () =>
  NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } }, { status: 404 });

export async function GET(_request: NextRequest, { params }: { params: Promise<{ uid: string }> }) {
  if (!isFunctionAnnotationEnabled()) return notFound();
  const { uid } = await params;
  if (!/^\d+$/.test(uid)) {
    return NextResponse.json(
      { success: false, error: { code: 'INVALID_UID', message: 'Invalid domain UID' } }, { status: 400 });
  }
  try {
    const data = await getSeqFrame(parseInt(uid, 10));
    if (!data) return notFound();
    return NextResponse.json({ success: true, data }, {
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });
  } catch (error) {
    console.error('seqframe error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'FETCH_ERROR', message: 'Failed to read the sequence frame' } },
      errorInit(error));
  }
}
