import { describe, it, expect } from 'vitest';
import { axisPosition, type AxisFrame } from '@/lib/seqframe-axis';

const seqres: AxisFrame = { frame: 'seqres', chain: 'A', length: 221 };
const uniprot: AxisFrame = { frame: 'uniprot', chain: null, length: 371 };
const exp = (seqPos: number | null, authChain: string | null = 'A') =>
  ({ layer: 'experimental' as const, seqPos, authChain });
const pred = (seqPos: number | null) => ({ layer: 'predicted' as const, seqPos, authChain: null });

describe('axisPosition', () => {
  it('places an experimental residue of the frame chain at its seq_pos', () => {
    expect(axisPosition(exp(1), seqres)).toBe(1);
    expect(axisPosition(exp(221), seqres)).toBe(221);
  });

  it('leaves off a residue on another chain, whatever its seq_pos', () => {
    // e1i51.1 (A:55-148,B:1-105): chain B rows carry chain B's SEQRES positions
    expect(axisPosition(exp(36, 'B'), seqres)).toBeNull();
    expect(axisPosition(exp(36, null), seqres)).toBeNull();
    // chain ids are case-sensitive (7umh has both B and b)
    expect(axisPosition(exp(36, 'a'), seqres)).toBeNull();
  });

  it('needs a chain on a SEQRES frame', () => {
    expect(axisPosition(exp(5), { ...seqres, chain: null })).toBeNull();
  });

  it('keeps residues inside 1..length', () => {
    expect(axisPosition(exp(0), seqres)).toBeNull();
    expect(axisPosition(exp(222), seqres)).toBeNull();
    expect(axisPosition(exp(null), seqres)).toBeNull();
  });

  it('takes only its own layer', () => {
    expect(axisPosition(pred(10), seqres)).toBeNull();
    expect(axisPosition(exp(10), uniprot)).toBeNull();
    expect(axisPosition(pred(10), uniprot)).toBe(10);
    expect(axisPosition(pred(372), uniprot)).toBeNull();
  });
});
