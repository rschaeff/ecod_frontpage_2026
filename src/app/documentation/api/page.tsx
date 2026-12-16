// Server wrapper: the functional-annotation endpoint is documented only when the
// layer is lit, which is a server env read at request time (src/lib/function-flags.ts).
import { connection } from 'next/server';
import ApiDocsClient from '@/components/documentation/ApiDocsClient';
import { isFunctionAnnotationEnabled } from '@/lib/function-flags';

export default async function ApiDocumentationPage() {
  await connection();
  return <ApiDocsClient functionApi={isFunctionAnnotationEnabled()} />;
}
