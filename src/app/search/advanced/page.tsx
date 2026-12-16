// Server wrapper: the functional-annotation filter is offered only when the layer
// is lit, which is a server env read at request time (src/lib/function-flags.ts).
import { connection } from 'next/server';
import AdvancedSearchClient, { type FunctionSearchSource } from '@/components/search/AdvancedSearchClient';
import { isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { getFunctionOverview } from '@/lib/function-queries';

async function functionSources(): Promise<FunctionSearchSource[] | null> {
  if (!isFunctionAnnotationEnabled()) return null;
  try {
    const overview = await getFunctionOverview();   // cached for an hour
    if (!overview) return null;
    return overview.sources
      .filter(s => s.claims.curated + s.claims.derived + s.claims.automatic > 0)
      .map(s => ({
        name: s.name,
        displayName: s.displayName,
        automaticOnly: s.claims.curated + s.claims.derived === 0,
      }));
  } catch (error) {
    console.error('function sources for advanced search:', error);
    return null;
  }
}

export default async function AdvancedSearchPage() {
  await connection();
  return <AdvancedSearchClient functionSources={await functionSources()} />;
}
