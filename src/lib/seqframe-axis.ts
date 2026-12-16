// Which annotated residues belong on a sequence frame's axis (FunctionNightingale).
// Client-safe: no database access.

import type { FunctionResidue } from '@/lib/function-queries';

export interface AxisFrame {
  frame: 'seqres' | 'uniprot';
  /** the frame's author chain (seqres); null on a UniProt frame */
  chain: string | null;
  length: number;
}

/**
 * The residue's position on the frame's axis, or null when it does not belong there.
 *
 * A SEQRES frame is one chain: seq_pos is that chain's label_seq_id only for an
 * experimental row on the same author chain. A row on another chain (a domain or
 * site that spans chains) has a seq_pos in its own chain's SEQRES and would land on
 * an unrelated letter here, so it is left off and counted as not drawn. A UniProt
 * frame takes predicted rows, whose seq_pos is the UniProt position.
 */
export function axisPosition(
  r: Pick<FunctionResidue, 'layer' | 'seqPos' | 'authChain'>,
  frame: AxisFrame,
): number | null {
  if (r.seqPos === null || r.seqPos < 1 || r.seqPos > frame.length) return null;
  if (frame.frame === 'seqres') {
    if (r.layer !== 'experimental' || !frame.chain || r.authChain !== frame.chain) return null;
  } else if (r.layer !== 'predicted') {
    return null;
  }
  return r.seqPos;
}
