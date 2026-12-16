/**
 * The sequence axis of a domain's chain or protein, for the Nightingale view.
 *
 * Read from the function layer's own tables, built with it (SPEC_nightingale_prod
 * 3.1-3.2), so the axis is the frame domain_residue.seq_pos was placed in:
 *
 *   experimental  ecod_function_web.chain_seqres: the chain's SEQRES (label_seq_id),
 *                 with author numbering as (label_start, auth_start, length) runs.
 *   predicted     ecod_function_web.protein_seq: the AFDB model's sequence, whose
 *                 positions are UniProt positions (and the model's own numbering).
 *
 * Server-only. A missing table or row means no frame (null); the panel then shows
 * the plain track.
 */
import { query } from '@/lib/db';
import { parseDomainRange } from '@/lib/domain-range';
import { isFunctionSchemaMissing } from '@/lib/function-queries';

const S = 'ecod_function_web';

export interface Span { start: number; end: number }

export interface SeqFrame {
  frame: 'seqres' | 'uniprot';
  pdbId: string | null;
  chain: string | null;
  unpAcc: string | null;
  length: number;                 // positions on the axis
  sequence: string;               // one letter per position
  domain: Span[];                 // the domain's segments, on the axis
  unmodelled: Span[];             // SEQRES positions absent from the model (seqres only)
  auth: (string | null)[] | null; // author label per position (index = position - 1); null for uniprot
}

/**
 * Author number per SEQRES position from flat (label_start, auth_start, length)
 * triples; a position in no run has none.
 */
export function expandAuthRuns(length: number, runs: number[]): (number | null)[] {
  const out: (number | null)[] = new Array(length).fill(null);
  for (let i = 0; i + 2 < runs.length; i += 3) {
    const [label, auth, n] = [runs[i], runs[i + 1], runs[i + 2]];
    for (let k = 0; k < n; k++) {
      const p = label + k;
      if (p >= 1 && p <= length) out[p - 1] = auth + k;
    }
  }
  return out;
}

/**
 * Author-numbered segments -> SEQRES segments. A segment covers every position
 * whose author number lies within it, so insertion codes and unmodelled stretches
 * inside the range are included.
 */
export function segmentsToSeqres(auth: (number | null)[], segs: Span[]): Span[] {
  return segs.flatMap((s) => {
    let first = 0;
    let last = 0;
    auth.forEach((a, i) => {
      if (a !== null && a >= s.start && a <= s.end) {
        if (!first) first = i + 1;
        last = i + 1;
      }
    });
    return first ? [{ start: first, end: last }] : [];
  });
}

interface DomainRow { type: string; source_id: string | null; range: string | null; unp_acc: string | null }
interface ChainRow { sequence: string; auth_runs: number[]; ins_codes: Record<string, string> | null; unmodelled: Span[] | null }

/** The domain's frame, or null when it has none (or the tables are not there). */
export async function getSeqFrame(uid: number): Promise<SeqFrame | null> {
  const [d] = await query<DomainRow>(
    `SELECT type::text, source_id, range, unp_acc FROM domain WHERE uid = $1`, [uid]);
  if (!d) return null;
  try {
    if (d.type === 'experimental structure') return await chainFrame(d);
    if (d.type === 'predicted structure') return await proteinFrame(d);
    return null;
  } catch (error) {
    if (isFunctionSchemaMissing(error)) return null;
    throw error;
  }
}

async function chainFrame(d: DomainRow): Promise<SeqFrame | null> {
  const sep = d.source_id?.indexOf('_') ?? -1;
  if (!d.source_id || sep < 1) return null;
  const pdbId = d.source_id.slice(0, sep).toLowerCase();
  const chain = d.source_id.slice(sep + 1);
  // int4range[] has no pg parser: unnest it into closed spans here.
  const [r] = await query<ChainRow>(
    `SELECT sequence, auth_runs, ins_codes,
            (SELECT coalesce(json_agg(json_build_object('start', lower(u), 'end', upper(u) - 1)
                                      ORDER BY lower(u)), '[]'::json)
               FROM unnest(unmodelled) u) AS unmodelled
       FROM ${S}.chain_seqres WHERE pdb_id = $1 AND auth_chain = $2`, [pdbId, chain]);
  if (!r) return null;
  const length = r.sequence.length;
  const authNum = expandAuthRuns(length, r.auth_runs ?? []);
  const ins = r.ins_codes ?? {};
  const segs = parseDomainRange(d.range).filter((s) => !s.chain || s.chain === chain);
  return {
    frame: 'seqres', pdbId, chain, unpAcc: d.unp_acc, length, sequence: r.sequence,
    domain: segmentsToSeqres(authNum, segs),
    unmodelled: r.unmodelled ?? [],
    auth: authNum.map((a, i) => (a === null ? null : `${a}${ins[String(i + 1)] ?? ''}`)),
  };
}

async function proteinFrame(d: DomainRow): Promise<SeqFrame | null> {
  if (!d.unp_acc) return null;
  const [r] = await query<{ sequence: string }>(
    `SELECT sequence FROM ${S}.protein_seq WHERE unp_acc = $1`, [d.unp_acc]);
  if (!r) return null;
  const length = r.sequence.length;
  return {
    frame: 'uniprot', pdbId: null, chain: null, unpAcc: d.unp_acc, length, sequence: r.sequence,
    domain: parseDomainRange(d.range)
      .map((s) => ({ start: Math.max(1, s.start), end: Math.min(length, s.end) }))
      .filter((s) => s.start <= s.end),
    unmodelled: [],
    auth: null,
  };
}
