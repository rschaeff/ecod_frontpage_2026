import { describe, it, expect } from 'vitest';
import { parseDomainRange, rangeLength } from '@/lib/domain-range';

describe('parseDomainRange', () => {
  it('reads experimental multi-segment ranges', () => {
    expect(parseDomainRange('A:1-100,A:150-200')).toEqual([
      { chain: 'A', start: 1, end: 100 }, { chain: 'A', start: 150, end: 200 },
    ]);
  });
  it('reads chainless predicted ranges', () => {
    expect(parseDomainRange('1-225')).toEqual([{ chain: '', start: 1, end: 225 }]);
  });
  it('accepts negative starts and drops insertion codes', () => {
    expect(parseDomainRange('A:-5-120')).toEqual([{ chain: 'A', start: -5, end: 120 }]);
    expect(parseDomainRange('B:10A-52')).toEqual([{ chain: 'B', start: 10, end: 52 }]);
  });
  it('skips what it cannot read', () => {
    expect(parseDomainRange('garbage,A:3-5')).toEqual([{ chain: 'A', start: 3, end: 5 }]);
    expect(parseDomainRange(null)).toEqual([]);
  });
  it('counts positions', () => {
    expect(rangeLength(parseDomainRange('A:1-10,A:21-30'))).toBe(20);
  });
});
