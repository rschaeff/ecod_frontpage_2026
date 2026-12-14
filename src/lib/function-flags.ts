/**
 * Release gating for the functional-annotation layer (schema ecod_function_web).
 *
 * Server-only. Both values are read from process.env at request time, NOT from a
 * NEXT_PUBLIC_* variable, so they come from each instance's .env.production and
 * one build serves /ecod (dark) and a review instance (lit) alike. Launching is
 * an env change and a restart, not a rebuild.
 *
 *   FUNCTION_ANNOTATION_ENABLED   'true' / '1' lights the layer. Anything else,
 *                                 including unset, keeps it dark: the routes
 *                                 return 404 and nothing links to them.
 *   FUNCTION_HIDDEN_SOURCES       comma-separated source_name values to withhold
 *                                 immediately, without waiting for a sync (e.g.
 *                                 'sfld_archive' if its distribution is withdrawn).
 */

export function isFunctionAnnotationEnabled(): boolean {
  const v = (process.env.FUNCTION_ANNOTATION_ENABLED || '').trim().toLowerCase();
  return v === 'true' || v === '1';
}

/** Source names to withhold, as one comma-separated string for string_to_array(). */
export function hiddenSourcesParam(): string {
  return (process.env.FUNCTION_HIDDEN_SOURCES || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[a-z0-9_]+$/.test(s))
    .join(',');
}
