import { NextRequest, NextResponse } from 'next/server';
import { getDomainFunction } from '@/lib/function-queries';
import { isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { errorInit } from '@/lib/db-errors';

// Functional annotation for one domain, lazy-loaded by the domain page's panel.
// Dark (404) unless FUNCTION_ANNOTATION_ENABLED. One hour, not the domain's 24 h,
// so withholding a source (FUNCTION_HIDDEN_SOURCES) reaches caches the same day.
const FUNCTION_CACHE_SECONDS = 3600;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ uid: string }> }
) {
  if (!isFunctionAnnotationEnabled()) {
    return NextResponse.json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } },
      { status: 404 }
    );
  }
  const { uid } = await params;
  if (!/^\d+$/.test(uid)) {
    return NextResponse.json(
      { success: false, error: { code: 'INVALID_UID', message: 'Invalid domain UID' } },
      { status: 400 }
    );
  }
  try {
    const data = await getDomainFunction(parseInt(uid, 10));
    if (!data) {
      return NextResponse.json(
        { success: false, error: { code: 'NO_ANNOTATION', message: 'No functional annotation for this domain' } },
        { status: 404 }
      );
    }
    return NextResponse.json(
      { success: true, data },
      { headers: { 'Cache-Control': `public, max-age=${FUNCTION_CACHE_SECONDS}, stale-while-revalidate=600` } }
    );
  } catch (error) {
    console.error('Domain function fetch error:', error);
    return NextResponse.json(
      { success: false, error: { code: 'FETCH_ERROR', message: 'Failed to fetch functional annotation' } },
      errorInit(error)
    );
  }
}
