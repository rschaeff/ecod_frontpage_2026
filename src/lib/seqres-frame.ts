/**
 * SEQRES frame of one PDB chain, read from a local wwPDB mmCIF mirror
 * (_pdbx_poly_seq_scheme), for the Nightingale sequence view (spike).
 *
 * Server-only. The mirror is FUNCTION_SEQRES_MMCIF_DIR (divided layout:
 * <dir>/<pdb[1:3]>/<pdb>.cif.gz). Unset means no SEQRES view. This is the same
 * map the staging build reads with gemmi (sfld_2026/web/stage/frame.py); if the
 * view is adopted, the build should ship it with the function layer instead.
 *
 * The axis is label_seq_id: SEQRES positions, counting unmodelled residues, which
 * is also what domain_residue.seq_pos holds for experimental copies.
 */
import { readFile } from 'fs/promises';
import path from 'path';
import { gunzipSync } from 'zlib';
import { TTLCache } from '@/lib/cache';

export interface SeqresRow {
  label: number;           // label_seq_id
  mon: string;             // residue name (3-letter)
  auth: number | null;     // pdb_seq_num (author numbering, assigned even if unmodelled)
  ins: string | null;      // pdb_ins_code
  observed: boolean;       // auth_seq_num present: the residue is in the model
}

const AA: Record<string, string> = {
  ALA: 'A', ARG: 'R', ASN: 'N', ASP: 'D', CYS: 'C', GLN: 'Q', GLU: 'E', GLY: 'G', HIS: 'H', ILE: 'I',
  LEU: 'L', LYS: 'K', MET: 'M', PHE: 'F', PRO: 'P', SER: 'S', THR: 'T', TRP: 'W', TYR: 'Y', VAL: 'V',
  MSE: 'M', SEC: 'U', PYL: 'O',
};
export const oneLetter = (mon: string) => AA[mon] ?? 'X';

const cache = new TTLCache<Map<string, SeqresRow[]> | null>();

export function mirrorDir(): string | null {
  const d = (process.env.FUNCTION_SEQRES_MMCIF_DIR || '').trim();
  return d || null;
}

/** All polymer chains of an entry, keyed by author chain id (pdb_strand_id). */
async function readEntry(pdbId: string): Promise<Map<string, SeqresRow[]> | null> {
  const dir = mirrorDir();
  if (!dir || !/^[0-9][a-z0-9]{3}$/.test(pdbId)) return null;
  const cached = cache.get(pdbId);
  if (cached !== undefined) return cached;

  let text: string;
  try {
    const file = path.join(dir, pdbId.slice(1, 3), `${pdbId}.cif.gz`);
    text = gunzipSync(await readFile(file)).toString('utf-8');
  } catch {
    cache.set(pdbId, null, 10 * 60 * 1000);
    return null;
  }

  // The category is a loop: a header of _pdbx_poly_seq_scheme.<item> lines, then
  // one whitespace-separated row per residue until the next '#', 'loop_' or '_'.
  const lines = text.split('\n');
  const cols: string[] = [];
  let i = lines.findIndex((l) => l.startsWith('_pdbx_poly_seq_scheme.'));
  const out = new Map<string, SeqresRow[]>();
  if (i < 0) { cache.set(pdbId, out, 60 * 60 * 1000); return out; }
  for (; i < lines.length && lines[i].startsWith('_pdbx_poly_seq_scheme.'); i++) {
    cols.push(lines[i].trim().slice('_pdbx_poly_seq_scheme.'.length));
  }
  const at = (name: string) => cols.indexOf(name);
  const [cSeq, cMon, cPdbNum, cAuthNum, cStrand, cIns] =
    ['seq_id', 'mon_id', 'pdb_seq_num', 'auth_seq_num', 'pdb_strand_id', 'pdb_ins_code'].map(at);
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l.startsWith('#') || l.startsWith('loop_') || l.startsWith('_')) break;
    const f = l.split(/\s+/);
    if (f.length < cols.length) continue;
    const nul = (v: string) => (v === '?' || v === '.' ? null : v);
    const chain = f[cStrand];
    const row: SeqresRow = {
      label: Number(f[cSeq]),
      mon: f[cMon],
      auth: nul(f[cPdbNum]) === null ? null : Number(f[cPdbNum]),
      ins: nul(f[cIns]),
      observed: nul(f[cAuthNum]) !== null,
    };
    const list = out.get(chain) ?? [];
    // Microheterogeneity repeats a seq_id; keep the first, as the build does.
    if (list.length === 0 || list[list.length - 1].label !== row.label) list.push(row);
    out.set(chain, list);
  }
  cache.set(pdbId, out, 60 * 60 * 1000);
  return out;
}

export async function getChainSeqres(pdbId: string, chain: string): Promise<SeqresRow[] | null> {
  const entry = await readEntry(pdbId.toLowerCase());
  return entry?.get(chain) ?? null;
}

/**
 * Author-numbered segments ({start, end} in pdb_seq_num) -> SEQRES segments.
 * A segment covers every SEQRES position whose author number lies within it,
 * so insertion codes and unmodelled stretches inside the range are included.
 */
export function segmentsToSeqres(rows: SeqresRow[], segs: { start: number; end: number }[]) {
  return segs.flatMap((s) => {
    const inside = rows.filter((r) => r.auth !== null && r.auth >= s.start && r.auth <= s.end);
    return inside.length ? [{ start: inside[0].label, end: inside[inside.length - 1].label }] : [];
  });
}
