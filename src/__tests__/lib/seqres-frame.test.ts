import { describe, it, expect, vi, beforeEach } from 'vitest';

// pg is mocked; each test routes Pool.query by the SQL it receives.
const poolQuery = vi.fn();
vi.mock('pg', () => {
  const mockPool = { query: (...a: unknown[]) => poolQuery(...a), on: vi.fn(), end: vi.fn() };
  return { Pool: vi.fn(function () { return mockPool; }), default: { Pool: vi.fn(function () { return mockPool; }) } };
});

import { expandAuthRuns, getSeqFrame, segmentsToSeqres } from '@/lib/seqres-frame';

const rows = (r: unknown[]) => ({ rows: r, rowCount: r.length });

function route(handlers: { domain?: unknown[]; chain?: unknown[] | Error; protein?: unknown[] | Error }) {
  poolQuery.mockImplementation((sql: string) => {
    const pick = (h: unknown[] | Error | undefined) => {
      if (h instanceof Error) throw h;
      return rows(h ?? []);
    };
    if (sql.includes('chain_seqres')) return pick(handlers.chain);
    if (sql.includes('protein_seq')) return pick(handlers.protein);
    if (sql.includes('FROM domain')) return pick(handlers.domain);
    throw new Error(`unexpected SQL: ${sql}`);
  });
}

const missing = () => Object.assign(new Error('relation does not exist'), { code: '42P01' });

describe('author runs', () => {
  it('expands (label, auth, length) triples and leaves gaps null', () => {
    // labels 1-3 -> 1001-1003, label 4 unnumbered, labels 5-6 -> 20-21
    expect(expandAuthRuns(6, [1, 1001, 3, 5, 20, 2])).toEqual([1001, 1002, 1003, null, 20, 21]);
  });

  it('ignores runs that fall outside the sequence', () => {
    expect(expandAuthRuns(2, [2, 7, 5])).toEqual([null, 7]);
  });

  it('maps author segments onto the positions numbered within them', () => {
    const auth = [1001, 1002, 1003, null, 1005, 1006];
    expect(segmentsToSeqres(auth, [{ start: 1002, end: 1005 }])).toEqual([{ start: 2, end: 5 }]);
    expect(segmentsToSeqres(auth, [{ start: 1, end: 9 }])).toEqual([]);
  });
});

describe('getSeqFrame', () => {
  beforeEach(() => { poolQuery.mockReset(); });

  it('reads an experimental domain from chain_seqres, keyed on its source chain', async () => {
    route({
      domain: [{ type: 'experimental structure', source_id: '1ABC_B', range: 'B:11-13', unp_acc: 'P1' }],
      chain: [{ sequence: 'MKTAY', auth_runs: [1, 10, 2, 4, 12, 2], ins_codes: { '4': 'A' },
                unmodelled: [{ start: 3, end: 3 }] }],
    });
    const f = await getSeqFrame(7);
    expect(f).toMatchObject({
      frame: 'seqres', pdbId: '1abc', chain: 'B', length: 5, sequence: 'MKTAY',
      unmodelled: [{ start: 3, end: 3 }],
      auth: ['10', '11', null, '12A', '13'],
      domain: [{ start: 2, end: 5 }],
    });
    const chainCall = poolQuery.mock.calls.find(([sql]) => String(sql).includes('chain_seqres'));
    expect(chainCall?.[1]).toEqual(['1abc', 'B']);
  });

  it('reads a predicted domain from protein_seq on its accession, clipped to the model', async () => {
    route({
      domain: [{ type: 'predicted structure', source_id: 'Q9PEX2_F1', range: '3-9', unp_acc: 'Q9PEX2' }],
      protein: [{ sequence: 'MAAAAAA' }],
    });
    expect(await getSeqFrame(8)).toMatchObject({
      frame: 'uniprot', unpAcc: 'Q9PEX2', length: 7, auth: null, unmodelled: [],
      domain: [{ start: 3, end: 7 }],
    });
  });

  it('is null without a row, without the tables, or for an unknown domain', async () => {
    route({ domain: [{ type: 'experimental structure', source_id: '1abc_A', range: 'A:1-5', unp_acc: null }], chain: [] });
    expect(await getSeqFrame(1)).toBeNull();
    route({ domain: [{ type: 'experimental structure', source_id: '1abc_A', range: 'A:1-5', unp_acc: null }], chain: missing() });
    expect(await getSeqFrame(1)).toBeNull();
    route({ domain: [{ type: 'predicted structure', source_id: 'X_F1', range: '1-5', unp_acc: 'X' }], protein: missing() });
    expect(await getSeqFrame(1)).toBeNull();
    route({ domain: [] });
    expect(await getSeqFrame(1)).toBeNull();
  });

  it('passes other database errors through', async () => {
    route({ domain: [{ type: 'experimental structure', source_id: '1abc_A', range: 'A:1-5', unp_acc: null }],
            chain: Object.assign(new Error('boom'), { code: '57014' }) });
    await expect(getSeqFrame(1)).rejects.toThrow('boom');
  });
});
