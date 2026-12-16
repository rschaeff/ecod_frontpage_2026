import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// pg is mocked; each test routes Pool.query by the SQL it receives.
const poolQuery = vi.fn();
vi.mock('pg', () => {
  const mockPool = { query: (...a: unknown[]) => poolQuery(...a), on: vi.fn(), end: vi.fn() };
  return { Pool: vi.fn(function () { return mockPool; }), default: { Pool: vi.fn(function () { return mockPool; }) } };
});

import {
  getDomainFunction, getFunctionSummary, isFunctionSchemaMissing, sourceRank, termUrl, withSitePaths,
  type DomainFunction,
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

describe('withSitePaths', () => {
  const claim = (url: string | null) => ({ term: { url } });
  const data = (urls: (string | null)[]) => ({
    uid: 1, provenance: null, sources: [], residues: [], fgroupFlags: [],
    groups: [{ source: 's', claims: urls.map(claim) }],
  }) as unknown as DomainFunction;
  const urls = (d: DomainFunction) => d.groups[0].claims.map((c) => c.term.url);

  it('prefixes ECOD paths only, and leaves the input untouched', () => {
    const d = data(['/compound/ZN', 'https://www.ebi.ac.uk/merops/', null, '//cdn.example/x']);
    expect(urls(withSitePaths(d, '/ecod'))).toEqual(
      ['/ecod/compound/ZN', 'https://www.ebi.ac.uk/merops/', null, '//cdn.example/x']);
    expect(urls(d)[0]).toBe('/compound/ZN');
  });

  it('is the identity with no base path', () => {
    expect(urls(withSitePaths(data(['/compound/ZN']), ''))).toEqual(['/compound/ZN']);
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

  it('serves ECOD page links under the site base path in /api/v1', async () => {
    process.env.FUNCTION_ANNOTATION_ENABLED = 'true';
    process.env.NEXT_PUBLIC_BASE_PATH = '/ecod';
    vi.resetModules();   // lib/config reads the base path at import
    poolQuery.mockReset();
    poolQuery.mockImplementation((sql: string) => {
      if (sql.includes('FROM ecod_function_web.domain_claim dc\n         JOIN ecod_function_web.claim c')) return rows([
        claimRow({ claim_id: '5', source_name: 'pdb_carbohydrate_contacts', evidence_tier: 'derived',
                   claim_type: 'contact', term_type: 'pdb_ccd', term_acc: 'NAG', ligand_class: 'carbohydrate',
                   ligand_ccd: 'NAG' }),
        claimRow({ claim_id: '1' }),
      ]);
      if (sql.includes('FROM ecod_function_web.source s')) return rows([
        { source_name: 'merops', display_name: 'MEROPS', source_version: '12.5', licence: 'LGPL',
          redistributable: true, url: 'https://www.ebi.ac.uk/merops/', attribution: null, evidence_kind: 'curated_resource' },
        { source_name: 'pdb_carbohydrate_contacts', display_name: 'PDB carbohydrate contacts', source_version: 'x',
          licence: 'CC0', redistributable: true, url: 'https://www.wwpdb.org/', attribution: null, evidence_kind: 'derived' },
      ]);
      return rows([]);
    });
    const v1 = await import('@/app/api/v1/domains/[uid]/function/route');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = await v1.GET({} as any, { params: Promise.resolve({ uid: '5084135' }) });
    expect(r.status).toBe(200);
    const body = await r.json();
    const urls = body.groups.flatMap((g: { claims: { term: { url: string | null } }[] }) =>
      g.claims.map((c) => c.term.url));
    expect(urls).toContain('/ecod/compound/NAG');
    expect(urls.some((u: string | null) => u?.includes('merops'))).toBe(true);
    expect(urls).not.toContain('/compound/NAG');
    // source links stay as given
    expect(body.sources.map((s: { url: string }) => s.url)).toContain('https://www.wwpdb.org/');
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

describe('getFGroupFunction', () => {
  const env = { ...process.env };
  beforeEach(() => { vi.resetModules(); poolQuery.mockReset(); });
  afterEach(() => { process.env = { ...env }; });

  function route(over: { flags?: unknown[] } = {}) {
    poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('AS n_auto_only')) return rows([{
        n_members: '100', n_annotated: '40', n_curated: '30', n_auto_only: '5',
        n_cat_measured: '20', n_cat_inferred: '3', n_negative: '7' }]);
      if (sql.includes('GROUP BY 1, 2, 3')) return rows([
        { source_name: 'merops', display_name: 'MEROPS', evidence_tier: 'automatic', n: '9' },
        { source_name: 'pdb_metal_contacts', display_name: 'PDB metal contacts', evidence_tier: 'derived', n: '12' },
        { source_name: 'merops', display_name: 'MEROPS', evidence_tier: 'curated', n: '25' },
      ]);
      if (sql.includes('row_number()')) return rows([
        { source_name: 'merops', evidence_tier: 'curated', term_type: 'merops_family', acc: 'S33.UNW',
          name: 'family S33 non-peptidase homologues', is_negative: true, n: '6' },
        { source_name: 'merops', evidence_tier: 'automatic', term_type: 'merops_family', acc: 'S33.UPW',
          name: 'x', is_negative: false, n: '9' },
      ]);
      if (sql.includes('fgroup_flag')) return rows(over.flags ?? [
        { flag: 'activity_not_predictable', source_name: 'merops', n_supporting: 4, evidence: 'e' }]);
      return rows([]);
    });
  }

  it('keeps tiers apart and orders sources, then tiers', async () => {
    route();
    const { getFGroupFunction } = await import('@/lib/function-queries');
    const fn = await getFGroupFunction('7579.1.1.6');
    expect(fn?.nAnnotated).toBe(40);
    expect(fn?.nAutomaticOnly).toBe(5);
    expect(fn?.nCatalyticMeasured).toBe(20);
    expect(fn?.sources.map((s) => `${s.name}/${s.tier}`))
      .toEqual(['merops/curated', 'merops/automatic', 'pdb_metal_contacts/derived']);
    expect(fn?.sources[0].topTerms).toEqual([expect.objectContaining({ acc: 'S33.UNW', isNegative: true, nDomains: 6 })]);
    expect(fn?.sources[1].topTerms.map((t) => t.acc)).toEqual(['S33.UPW']);
    expect(fn?.flags).toHaveLength(1);
  });

  it('never gives a holding pen a flag', async () => {
    route();
    const { getFGroupFunction } = await import('@/lib/function-queries');
    const fn = await getFGroupFunction('11.1.1.0');
    expect(fn?.isHoldingPen).toBe(true);
    expect(fn?.flags).toEqual([]);
  });

  it('passes the hidden sources to every query', async () => {
    process.env.FUNCTION_HIDDEN_SOURCES = 'sfld_archive';
    route();
    const { getFGroupFunction } = await import('@/lib/function-queries');
    await getFGroupFunction('1.1.1.1');
    expect(poolQuery).toHaveBeenCalledTimes(4);
    for (const call of poolQuery.mock.calls) {
      expect(call[0]).toContain('string_to_array($2');
      expect(call[1]).toEqual(['1.1.1.1', 'sfld_archive']);
    }
  });
});

describe('/api/group/[id] function block', () => {
  const env = { ...process.env };
  beforeEach(() => { vi.resetModules(); poolQuery.mockReset(); });
  afterEach(() => { process.env = { ...env }; });

  function routeGroup(type: string) {
    poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM cluster') && sql.includes("type IN")) return rows([{ id: '7579.1.1.6', type, name: 'n', pfam_acc: null }]);
      if (sql.includes('n_with_contacts')) return rows([{ n_domains: '1', n_with_contacts: '0', n_with_drugdomain: '0', n_with_drug: '0' }]);
      if (sql.includes('AS n_auto_only')) return rows([{ n_members: '1', n_annotated: '1', n_curated: '1',
        n_auto_only: '0', n_cat_measured: '0', n_cat_inferred: '0', n_negative: '0' }]);
      if (sql.includes('GROUP BY 1, 2, 3')) return rows([{ source_name: 'merops', display_name: 'MEROPS', evidence_tier: 'curated', n: '1' }]);
      return rows([]);
    });
  }
  async function get(id: string) {
    const { GET } = await import('@/app/api/group/[id]/route');
    const res = await GET(new Request(`http://x/api/group/${id}`) as never, { params: Promise.resolve({ id }) });
    return (await res.json()).data;
  }

  it('is absent when dark', async () => {
    delete process.env.FUNCTION_ANNOTATION_ENABLED;
    routeGroup('F');
    expect(await get('7579.1.1.6')).not.toHaveProperty('function');
    expect(poolQuery.mock.calls.some((c) => String(c[0]).includes('ecod_function_web'))).toBe(false);
  });

  it('is present for an F-group when lit, and absent for other levels', async () => {
    process.env.FUNCTION_ANNOTATION_ENABLED = 'true';
    routeGroup('F');
    expect((await get('7579.1.1.6')).function.sources[0].name).toBe('merops');
    vi.resetModules();
    routeGroup('T');
    expect(await get('7579.1.1')).not.toHaveProperty('function');
  });
});

describe('domain-list badges', () => {
  const env = { ...process.env };
  beforeEach(() => { vi.resetModules(); poolQuery.mockReset(); });
  afterEach(() => { process.env = { ...env }; });

  const badgeRow = (over: Record<string, unknown>) => ({
    ecod_uid: 1, source_name: 'merops', display_name: 'MEROPS', evidence_tier: 'curated',
    cat_measured: false, cat_inferred: false, has_negative: false, ...over,
  });

  it('follows the domain-card rules: automatic never sets a badge, measured beats inferred', async () => {
    const { getDomainBadges } = await import('@/lib/function-queries');
    poolQuery.mockResolvedValue(rows([
      badgeRow({ ecod_uid: 1, cat_inferred: true }),
      badgeRow({ ecod_uid: 1, source_name: 'mcsa', display_name: 'M-CSA', cat_measured: true }),
      badgeRow({ ecod_uid: 2, source_name: 'sfld_interpro', display_name: 'SFLD', evidence_tier: 'automatic',
                 cat_measured: true, has_negative: true }),
      badgeRow({ ecod_uid: 3, evidence_tier: 'automatic', cat_measured: true }),
      badgeRow({ ecod_uid: 3, has_negative: true }),
    ]));
    process.env.FUNCTION_HIDDEN_SOURCES = 'sfld_archive';
    const b = await getDomainBadges([1, 2, 3, 3, 4]);

    expect(b![1]).toEqual({ catalytic: 'measured', hasNegative: false, sources: ['M-CSA', 'MEROPS'], automatic: [] });
    expect(b![2]).toEqual({ catalytic: null, hasNegative: false, sources: [], automatic: ['SFLD'] });
    // automatic MEROPS is not listed apart when curated MEROPS is there, and gives no catalytic badge
    expect(b![3]).toEqual({ catalytic: null, hasNegative: true, sources: ['MEROPS'], automatic: [] });
    expect(b![4]).toBeUndefined();

    const [sql, params] = poolQuery.mock.calls[0];
    expect(sql).toContain("dc.link_type = 'unit_backed'");
    // a MEROPS non-peptidase homologue keeps domain_role 'catalytic' on its unit
    expect(sql).toMatch(/domain_role = 'catalytic' AND NOT c\.is_negative AND dc\.role_confidence = 'measured'/);
    expect(params).toEqual(['1,2,3,4', 'sfld_archive']);
  });

  it('asks nothing for an empty list and returns null without the schema', async () => {
    const { getDomainBadges } = await import('@/lib/function-queries');
    expect(await getDomainBadges([])).toEqual({});
    expect(poolQuery).not.toHaveBeenCalled();
    poolQuery.mockRejectedValue(Object.assign(new Error('no schema'), { code: '3F000' }));
    expect(await getDomainBadges([1])).toBeNull();
  });

  it('is undefined when dark (no query) and when the layer fails', async () => {
    const { domainBadgesIfEnabled } = await import('@/lib/function-queries');
    delete process.env.FUNCTION_ANNOTATION_ENABLED;
    expect(await domainBadgesIfEnabled([1])).toBeUndefined();
    expect(poolQuery).not.toHaveBeenCalled();

    process.env.FUNCTION_ANNOTATION_ENABLED = 'true';
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    poolQuery.mockRejectedValue(new Error('boom'));
    expect(await domainBadgesIfEnabled([1])).toBeUndefined();
    spy.mockRestore();
  });
});

describe('advanced-search function filter', () => {
  const env = { ...process.env };
  beforeEach(() => { vi.resetModules(); poolQuery.mockReset(); });
  afterEach(() => { process.env = { ...env }; });

  it('parses fn, fn_role and fn_auto, and rejects anything else', async () => {
    const { parseFunctionSearch } = await import('@/lib/function-queries');
    const p = (q: string) => parseFunctionSearch(new URLSearchParams(q));
    expect(p('')).toBeNull();
    expect(p('fn=merops;drop')).toBeNull();
    expect(p('fn=any')).toEqual({ source: 'any', role: null, includeAutomatic: false });
    expect(p('fn=mcsa&fn_role=catalytic_measured&fn_auto=1'))
      .toEqual({ source: 'mcsa', role: 'catalytic_measured', includeAutomatic: true });
    expect(p('fn=mcsa&fn_role=bogus')?.role).toBeNull();
  });

  it('builds the condition from domain_claim, never domain_summary', async () => {
    const { functionSearchCondition } = await import('@/lib/function-queries');
    process.env.FUNCTION_HIDDEN_SOURCES = 'sfld_archive';
    const c = functionSearchCondition({ source: 'merops', role: 'catalytic', includeAutomatic: false }, 4);
    expect(c.params).toEqual(['sfld_archive', 'merops']);
    expect(c.sql).toContain("dc.link_type = 'unit_backed'");
    expect(c.sql).toContain('string_to_array($4');
    expect(c.sql).toContain('fs.source_name = $5');
    expect(c.sql).toContain("fc.evidence_tier <> 'automatic'");
    expect(c.sql).toContain('NOT fc.is_negative');
    expect(c.sql).not.toContain('domain_summary');

    const any = functionSearchCondition({ source: 'any', role: 'negative', includeAutomatic: true }, 1);
    expect(any.params).toEqual(['sfld_archive']);
    expect(any.sql).not.toContain('evidence_tier');
    expect(any.sql).toContain('fc.is_negative');
  });

  function routeSearch() {
    poolQuery.mockImplementation(async (sql: string) => {
      if (sql.includes('COUNT(DISTINCT d.uid) as count')) return rows([{ count: '1' }]);
      if (sql.includes('SELECT DISTINCT')) return rows([{ uid: 7, id: 'e1abcA1', type: 'experimental structure',
        range: 'A:1-100', source_id: '1abc_A', unp_acc: null, fid: '1.1.1.1', tid: '1.1.1', is_rep: true,
        organism_name: null, superkingdom: 'Bacteria', protein_name: null }]);
      if (sql.includes('GROUP BY t.superkingdom')) return rows([{ superkingdom: 'Bacteria', count: '1' }]);
      if (sql.includes('bool_or(c.is_negative)')) return rows([{ ecod_uid: 7, source_name: 'mcsa', display_name: 'M-CSA',
        evidence_tier: 'curated', cat_measured: true, cat_inferred: false, has_negative: false }]);
      return rows([]);
    });
  }
  async function search(q: string) {
    const { GET } = await import('@/app/api/search/advanced/route');
    const { NextRequest } = await import('next/server');
    const res = await GET(new NextRequest(`http://x/api/search/advanced?${q}`));
    return (await res.json()).data;
  }

  it('ignores the function params while dark', async () => {
    delete process.env.FUNCTION_ANNOTATION_ENABLED;
    routeSearch();
    const d = await search('fn=mcsa');
    expect(d.message).toMatch(/at least one filter/);
    const d2 = await search('fn=mcsa&structure_source=experimental');
    expect(d2).not.toHaveProperty('functionBadges');
    expect(poolQuery.mock.calls.some((c) => String(c[0]).includes('ecod_function_web'))).toBe(false);
  });

  it('filters and badges when lit', async () => {
    process.env.FUNCTION_ANNOTATION_ENABLED = 'true';
    routeSearch();
    const d = await search('fn=mcsa&fn_role=catalytic_measured');
    expect(d.total).toBe(1);
    expect(d.functionBadges['7'].catalytic).toBe('measured');
    const [sql, params] = poolQuery.mock.calls.find((c) => String(c[0]).includes('COUNT(DISTINCT d.uid) as count'))!;
    expect(sql).toContain('ecod_function_web.domain_claim');
    expect(params).toEqual(['', 'mcsa']);
  });
});
