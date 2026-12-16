import { NextRequest, NextResponse } from 'next/server';
import { getDomainFunction, withSitePaths } from '@/lib/function-queries';
import { basePath } from '@/lib/config';
import { isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { toSnakeCase } from '@/lib/snake-case';
import { errorInit } from '@/lib/db-errors';

// Public API: functional annotation of one ECOD domain. The shape is the internal
// one (lib/function-queries.ts, DomainFunction) with snake_case keys, as the other
// /api/v1 routes use; documented on /documentation/api and in
// docs/FUNCTION_ANNOTATION_CONTRACT.md. Dark (404) unless FUNCTION_ANNOTATION_ENABLED.
// Links to ECOD's own pages carry the site's base path (withSitePaths).
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ uid: string }> }
) {
  if (!isFunctionAnnotationEnabled()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const { uid } = await params;
  if (!/^\d+$/.test(uid)) {
    return NextResponse.json(
      { error: 'Invalid UID. Must be a non-negative integer.' },
      { status: 400 }
    );
  }
  try {
    const data = await getDomainFunction(parseInt(uid, 10));
    if (!data) {
      return NextResponse.json(
        { error: 'No functional annotation for this domain' },
        { status: 404 }
      );
    }
    return NextResponse.json(toSnakeCase(withSitePaths(data, basePath)), {
      headers: { 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=600' },
    });
  } catch (error) {
    console.error('v1 domain function error:', error);
    return NextResponse.json({ error: 'Failed to fetch functional annotation' }, errorInit(error));
  }
}
