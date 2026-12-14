import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// pg is mocked; each test routes Pool.query by the SQL it receives.
const poolQuery = vi.fn();
vi.mock('pg', () => {
  const mockPool = { query: (...a: unknown[]) => poolQuery(...a), on: vi.fn(), end: vi.fn() };
  return { Pool: vi.fn(() => mockPool), default: { Pool: vi.fn(() => mockPool) } };
});

import {
  getDomainFunction, getFunctionSummary, isFunctionSchemaMissing, sourceRank, termUrl,
} from '@/lib/function-queries';
import { hiddenSourcesParam, isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { toSnakeCase } from '@/lib/snake-case';

const rows = (r: unknown[]) => ({ rows: r, rowCount: r.length });

function claimRow(over: Record<string, unknown>) {
  return {
    claim_id: '1', source_name: 'merops', claim_type: 'activity', evidence_tier: 'curated',
    is_negative: false, negative_reason: null, uniprot_acc: 'P00001', pdb_id: null, chain_id: null,
    source_record: 'S01.001', term_type: 'merops_family', term_acc: 'S01.001', term_name: 'chymotrypsin A',
    ec_number: null, parent_term_acc: null, parent_term_name: null, scoped_activity: null,
    unit_range: '1-245', unit_frame: 'uniprot', eco_codes: null, ligand_class: null, ligand_kind: null,
    ligand_ccd: null, artefact_flags: null, assembly_verdict: null, interface_dsasa: null,
    build_layer: 'pin', link_type: 'unit_backed', overlap_fraction: '1.0000', domain_role: 'catalytic',
    role_confidence: 'measured', structure_copies: 3, structure_copies_ext: 2,
    ...over,
  };
}

describe('function flags', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('is dark unless FUNCTION_ANNOTATION_ENABLED is true or 1', () => {
    delete process.env.FUNCTION_ANNOTATION_ENABLED;
    expect(isFunctionAnnotationEnabled()).toBe(false);
    process.env.FUNCTION_ANNOTATION_ENABLED = 'false';
    expect(isFunctionAnnotationEnabled()).toBe(false);
    process.env.FUNCTION_ANNOTATION_ENABLED = 'yes';
    expect(isFunctionAnnotationEnabled()).toBe(false);
    process.env.FUNCTION_ANNOTATION_ENABLED = 'TRUE';
    expect(isFunctionAnnotationEnabled()).toBe(true);
    process.env.FUNCTION_ANNOTATION_ENABLED = '1';
    expect(isFunctionAnnotationEnabled()).toBe(true);
  });

  it('parses hidden sources and drops anything that is not a source name', () => {
    process.env.FUNCTION_HIDDEN_SOURCES = ' sfld_archive , merops,bad name;drop,';
    expect(hiddenSourcesParam()).toBe('sfld_archive,merops');
    delete process.env.FUNCTION_HIDDEN_SOURCES;
    expect(hiddenSourcesParam()).toBe('');
  });
});

describe('vocabulary helpers', () => {
  it('builds outbound term links', () => {
    expect(termUrl('sfld_family', 'SFLDF00027')).toBe('https://www.ebi.ac.uk/interpro/entry/sfld/SFLDF00027/');
    expect(termUrl('mcsa_entry', 'M0001')).toBe('https://www.ebi.ac.uk/thornton-srv/m-csa/entry/1/');
    expect(termUrl('chebi', 'CHEBI:57524')).toContain('chebiId=CHEBI%3A57524');
    expect(termUrl('chebi', 'not-chebi')).toBeNull();
    expect(termUrl('pdb_ccd', 'HEM')).toBe('/compound/HEM');
    expect(termUrl('ligand', 'rna')).toBeNull();
    expect(termUrl(null, 'x')).toBeNull();
  });

  it('orders curated resources before derived contacts', () => {
    expect(sourceRank('mcsa')).toBeLessThan(sourceRank('merops'));
    expect(sourceRank('sfld_archive')).toBeLessThan(sourceRank('pdb_metal_contacts'));
    expect(sourceRank('unheard_of')).toBeGreaterThan(sourceRank('pdb_carbohydrate_contacts'));
  });

  it('recognises a missing schema or table', () => {
    expect(isFunctionSchemaMissing({ code: '3F000' })).toBe(true);
    expect(isFunctionSchemaMissing({ code: '42P01' })).toBe(true);
    expect(isFunctionSchemaMissing({ code: '08006' })).toBe(false);
    expect(isFunctionSchemaMissing(null)).toBe(false);
  });

  it('snake_cases nested keys for /api/v1', () => {
    expect(toSnakeCase({ claimId: 1, link: { overlapFraction: 0.5 }, list: [{ authSeqId: 3 }] }))
      .toEqual({ claim_id: 1, link: { overlap_fraction: 0.5 }, list: [{ auth_seq_id: 3 }] });
  });
});

describe('getFunctionSummary', () => {
  beforeEach(() => { poolQuery.mockReset(); delete process.env.FUNCTION_HIDDEN_SOURCES; });

  it('summarises per source without pooling tiers', async () => {
    poolQuery.mockImplementation((sql: string) => {
      if (sql.includes('GROUP BY 1, 2, 3, 4')) return rows([
        { source_name: 'sfld_interpro', display_name: 'SFLD (via InterPro)', evidence_kind: 'curated_resource',
          evidence_tier: 'automatic', n_unit: '2', n_untested: '0', n_other: '0',
          cat_measured: false, cat_inferred: false, has_negative: false },
        { source_name: 'merops', display_name: 'MEROPS', evidence_kind: 'curated_resource',
          evidence_tier: 'curated', n_unit: '1', n_untested: '3', n_other: '1',
          cat_measured: true, cat_inferred: false, has_negative: true },
      ]);
      if (sql.includes('domain_residue')) return rows([{ n: '12' }]);
      if (sql.includes('fgroup_flag')) return rows([
        { f_id: '1.1.1.1', flag: 'activity_not_predictable', source_name: 'merops', n_supporting: 4, evidence: 'e' },
      ]);
      return rows([]);
    });
    const s = await getFunctionSummary(42);
    expect(s).not.toBeNull();
    expect(s!.sources.map((x) => [x.source, x.tier])).toEqual([['merops', 'curated'], ['sfld_interpro', 'automatic']]);
    expect(s!.sources[0]).toMatchObject({ unitBacked: 1, untested: 3, other: 1 });
    expect(s!.nResidues).toBe(12);
    expect(s!.catalyticMeasured).toBe(true);
    expect(s!.hasNegative).toBe(true);
    expect(s!.fgroupFlags[0].flag).toBe('activity_not_predictable');
  });

  it('never lets an automatic assignment set the catalytic or negative badges', async () => {
    poolQuery.mockImplementation((sql: string) => {
      if (sql.includes('GROUP BY 1, 2, 3, 4')) return rows([
        { source_name: 'sfld_interpro', display_name: 'SFLD (via InterPro)', evidence_kind: 'curated_resource',
          evidence_tier: 'automatic', n_unit: '1', n_untested: '0', n_other: '0',
          cat_measured: true, cat_inferred: true, has_negative: true },
      ]);
      if (sql.includes('domain_residue')) return rows([{ n: '0' }]);
      return rows([]);
    });
    const s = await getFunctionSummary(5359769);
    expect(s).toMatchObject({ catalyticMeasured: false, catalyticInferred: false, hasNegative: false });
    expect(s!.sources[0]).toMatchObject({ tier: 'automatic', unitBacked: 1 });
  });

  it('passes withheld sources to SQL', async () => {
    process.env.FUNCTION_HIDDEN_SOURCES = 'sfld_archive';
    poolQuery.mockResolvedValue(rows([]));
    await getFunctionSummary(7);
    const [sql, params] = poolQuery.mock.calls[0];
    expect(sql).toContain("string_to_array($2, ',')");
    expect(params).toEqual([7, 'sfld_archive']);
  });

  it('returns null for an unannotated domain', async () => {
    poolQuery.mockResolvedValue(rows([]));
    expect(await getFunctionSummary(1)).toBeNull();
  });

  it('returns null when the schema is not synced, and rethrows anything else', async () => {
    poolQuery.mockRejectedValueOnce(Object.assign(new Error('schema'), { code: '3F000' }));
    expect(await getFunctionSummary(1)).toBeNull();
    poolQuery.mockRejectedValueOnce(Object.assign(new Error('down'), { code: '08006' }));
    await expect(getFunctionSummary(1)).rejects.toThrow('down');
  });
});

describe('getDomainFunction', () => {
  beforeEach(() => { poolQuery.mockReset(); delete process.env.FUNCTION_HIDDEN_SOURCES; });

  it('groups claims by source, orders within a source, and attaches residues and effects', async () => {
    poolQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM ecod_function_web.domain_claim dc\n         JOIN ecod_function_web.claim c')) return rows([
        claimRow({ claim_id: '5', source_name: 'pdb_metal_contacts', evidence_tier: 'derived',
                   claim_type: 'contact', term_type: 'pdb_ccd', term_acc: 'ZN', ligand_class: 'metal',
                   ligand_ccd: 'ZN', interface_dsasa: null, domain_role: 'unknown', role_confidence: 'undecided' }),
        claimRow({ claim_id: '3', link_type: 'untested' }),
        claimRow({ claim_id: '2', evidence_tier: 'automatic' }),
        claimRow({ claim_id: '1' }),
        claimRow({ claim_id: '4', is_negative: true, negative_reason: 'non-peptidase homologue' }),
      ]);
      if (sql.includes('FROM ecod_function_web.domain_residue')) return rows([
        { residue_id: '10', claim_id: '1', copy_kind: 'preferred', layer: 'experimental', uniprot_pos: 57,
          seq_pos: 40, auth_chain: 'A', auth_seq_id: 57, ins_code: '', residue_aa: 'H', observed_aa: 'H',
          aa_verified: true, frame_status: 'resolved', role_type: 'reactant', role_term: null,
          role_ontology: null, is_absent: false, in_other_chain: false },
      ]);
      if (sql.includes('claim_effect')) return rows([
        { claim_id: '1', clause_index: 0, effect: 'decrease', severity: 'total', readout_level: 'molecular',
          targets: ['activity'], conditional: false, clause_text: 'Loss of activity.' },
      ]);
      if (sql.includes('FROM ecod_function_web.source s')) return rows([
        { source_name: 'merops', display_name: 'MEROPS', source_version: '12.5', licence: 'LGPL',
          redistributable: true, url: null, attribution: 'MEROPS', evidence_kind: 'curated_resource' },
        { source_name: 'pdb_metal_contacts', display_name: 'PDB metal contacts', source_version: 'x',
          licence: 'CC0', redistributable: true, url: null, attribution: null, evidence_kind: 'derived' },
        { source_name: 'mcsa', display_name: 'M-CSA', source_version: 'y', licence: 'CC BY',
          redistributable: true, url: null, attribution: null, evidence_kind: 'curated_resource' },
      ]);
      if (sql.includes('ecod_function_web.build')) return rows([
        { id: 4, pin_ecod_version_name: 'v295', finished_at: '2026-12-14T00:31:25Z' },
      ]);
      return rows([]);
    });

    const d = await getDomainFunction(99);
    expect(d).not.toBeNull();
    expect(d!.groups.map((g) => g.source)).toEqual(['merops', 'pdb_metal_contacts']);
    // curated before automatic; unit_backed before untested; positives before negatives
    expect(d!.groups[0].claims.map((c) => c.claimId)).toEqual([1, 4, 3, 2]);
    const c1 = d!.groups[0].claims[0];
    expect(c1.link).toMatchObject({ overlapFraction: 1, structureCopies: 3, structureCopiesExt: 2 });
    expect(c1.term.url).toContain('merops');
    expect(c1.effects[0].text).toBe('Loss of activity.');
    expect(d!.groups[1].claims[0].ligand).toMatchObject({ class: 'metal', ccd: 'ZN' });
    expect(d!.residues[0]).toMatchObject({ claimId: 1, authSeqId: 57, insCode: null });
    // only sources this domain uses are listed
    expect(d!.sources.map((s) => s.name)).toEqual(['merops', 'pdb_metal_contacts']);
    expect(d!.provenance).toMatchObject({ buildId: 4, pinVersion: 'v295' });
  });

  it('returns null when nothing is annotated', async () => {
    poolQuery.mockResolvedValue(rows([]));
    expect(await getDomainFunction(1)).toBeNull();
  });
});

describe('function API routes', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });

  it('return 404 while the layer is dark, without touching the database', async () => {
    delete process.env.FUNCTION_ANNOTATION_ENABLED;
    poolQuery.mockReset();
    const internal = await import('@/app/api/domain/[uid]/function/route');
    const v1 = await import('@/app/api/v1/domains/[uid]/function/route');
    const p = { params: Promise.resolve({ uid: '42' }) };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((await internal.GET({} as any, p)).status).toBe(404);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((await v1.GET({} as any, { params: Promise.resolve({ uid: '42' }) })).status).toBe(404);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('validate the uid when lit', async () => {
    process.env.FUNCTION_ANNOTATION_ENABLED = 'true';
    const internal = await import('@/app/api/domain/[uid]/function/route');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await internal.GET({} as any, { params: Promise.resolve({ uid: '4x' }) });
    expect(r.status).toBe(400);
  });
});

describe('getFunctionOverview', () => {
  // A fresh module per test, so the overview's hour-long cache starts empty.
  beforeEach(() => { vi.resetModules(); poolQuery.mockReset(); });

  it('folds claim counts per tier into each source, in display order', async () => {
    poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM ecod_function_web.source s WHERE')) return rows([
        { source_name: 'pdb_metal_contacts', display_name: 'PDB metal contacts', source_version: 'x', licence: 'CC0 1.0',
          redistributable: true, url: null, attribution: null, evidence_kind: 'derived' },
        { source_name: 'mcsa', display_name: 'M-CSA', source_version: 'y', licence: 'CC BY 4.0',
          redistributable: true, url: null, attribution: null, evidence_kind: 'curated_resource' },
      ]);
      if (sql.includes('GROUP BY 1, 2')) return rows([
        { source_name: 'mcsa', evidence_tier: 'curated', n: '10' },
        { source_name: 'mcsa', evidence_tier: 'automatic', n: '3' },
        { source_name: 'pdb_metal_contacts', evidence_tier: 'derived', n: '7' },
      ]);
      if (sql.includes('FROM ecod_function_web.build')) return rows([{ id: 4, pin_ecod_version_name: 'v295', finished_at: '2026-12-13T10:00:00Z' }]);
      if (sql.includes('FROM info')) return rows([{ value: 'v296' }]);
      if (sql.includes('count(DISTINCT dc.ecod_uid)')) return rows([{ n: '42' }]);
      return rows([]);
    });
    const { getFunctionOverview } = await import('@/lib/function-queries');
    const o = await getFunctionOverview();
    expect(o?.pinVersion).toBe('v295');
    expect(o?.currentVersion).toBe('v296');
    expect(o?.annotatedDomains).toBe(42);
    expect(o?.sources.map((s) => s.name)).toEqual(['mcsa', 'pdb_metal_contacts']);
    expect(o?.sources[0].claims).toEqual({ curated: 10, derived: 0, automatic: 3 });
  });

  it('returns null when the schema is not there', async () => {
    poolQuery.mockRejectedValue(Object.assign(new Error('no schema'), { code: '3F000' }));
    const { getFunctionOverview } = await import('@/lib/function-queries');
    expect(await getFunctionOverview()).toBeNull();
  });
});
