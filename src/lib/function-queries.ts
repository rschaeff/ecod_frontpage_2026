/**
 * Functional annotation of ECOD domains: schema ecod_function_web on sangala.
 *
 * Loaded by sfld_2026/web/sync/sync_function_to_prod.py from a validated staging
 * build; see docs/FUNCTION_ANNOTATION_CONTRACT.md for the keys and vocabulary.
 * The schema is separate from `public` so the release sync's TRUNCATE ... CASCADE
 * never touches it, and nothing in it has a foreign key to public.domain.
 *
 * An absent schema means "not synced" (as with the DrugBank tables): every reader
 * here returns null rather than throwing, and the page hides the panel.
 *
 * Tiers are never pooled. `untested` is not a negative. Negative claims are
 * returned as negatives, with their reason.
 */
import { query } from '@/lib/db';
import { hiddenSourcesParam, isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { TTLCache } from '@/lib/cache';

const S = 'ecod_function_web';

// Withheld sources (FUNCTION_HIDDEN_SOURCES) are filtered in SQL so counts agree
// with what is shown. string_to_array('', ',') is '{}', and <> ALL('{}') is true.
const NOT_HIDDEN = (param: number) => `s.source_name <> ALL (string_to_array($${param}, ','))`;

/** SQLSTATE for "schema does not exist" and "relation does not exist". */
export function isFunctionSchemaMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === '3F000' || code === '42P01';
}

// ------------------------------------------------------------------ vocabulary

export type EvidenceTier = 'curated' | 'derived' | 'automatic';
export type LinkType = 'unit_backed' | 'out_of_domain' | 'untested' | 'accession_only';

// Source order lives in function-display (client-safe); re-exported for callers here.
import { sourceRank } from '@/lib/function-display';
export { sourceRank };

/**
 * Outbound (or internal) link for a claim's term. Plain anchors only; no data is
 * fetched from these hosts, so the CSP needs no change.
 */
export function termUrl(termType: string | null, termAcc: string | null): string | null {
  if (!termType || !termAcc) return null;
  switch (termType) {
    case 'sfld_family':
    case 'sfld_subgroup':
    case 'sfld_superfamily':
      return `https://www.ebi.ac.uk/interpro/entry/sfld/${encodeURIComponent(termAcc)}/`;
    case 'merops_family':
      return `https://www.ebi.ac.uk/merops/cgi-bin/pepsum?id=${encodeURIComponent(termAcc)}`;
    case 'mcsa_entry': {
      const n = /^M0*(\d+)$/.exec(termAcc);
      return n ? `https://www.ebi.ac.uk/thornton-srv/m-csa/entry/${n[1]}/` : null;
    }
    case 'chebi':
      return /^CHEBI:\d+$/.test(termAcc)
        ? `https://www.ebi.ac.uk/chebi/searchId.do?chebiId=${encodeURIComponent(termAcc)}`
        : null;
    case 'pdb_ccd':
      return `/compound/${encodeURIComponent(termAcc)}`;   // ECOD's own compound page
    default:
      return null;
  }
}

/**
 * The domain's annotation as the public API serves it. termUrl() gives ECOD's own
 * pages as app paths ('/compound/NAG'), which next/link prefixes with the base
 * path in the app; an API client resolves them against the host, so here they get
 * the base path ('/ecod/compound/NAG'). Host-relative rather than absolute: the
 * client already knows the host and scheme it called. External URLs are untouched.
 */
export function withSitePaths(data: DomainFunction, base: string): DomainFunction {
  const fix = (u: string | null) => (u && u.startsWith('/') && !u.startsWith('//') ? `${base}${u}` : u);
  return {
    ...data,
    groups: data.groups.map((g) => ({
      ...g,
      claims: g.claims.map((c) => ({ ...c, term: { ...c.term, url: fix(c.term.url) } })),
    })),
  };
}

// ------------------------------------------------------------------ summary

export interface FunctionSourceSummary {
  source: string;
  displayName: string;
  evidenceKind: 'curated_resource' | 'derived';
  tier: EvidenceTier;
  unitBacked: number;          // links through the domain's own unit
  untested: number;            // shown only as a count
  other: number;               // out_of_domain + accession_only
}

export interface FgroupFlag {
  fId: string;
  flag: string;
  source: string;
  nSupporting: number;
  evidence: string;
}

export interface FunctionSummary {
  sources: FunctionSourceSummary[];
  nResidues: number;
  catalyticMeasured: boolean;
  catalyticInferred: boolean;
  hasNegative: boolean;          // a negative claim linked through the domain's unit
  // (catalytic* and hasNegative: curated and derived tiers only, never automatic)
  fgroupFlags: FgroupFlag[];
}

interface SummaryRow {
  source_name: string;
  display_name: string;
  evidence_kind: 'curated_resource' | 'derived';
  evidence_tier: EvidenceTier;
  n_unit: string;
  n_untested: string;
  n_other: string;
  cat_measured: boolean;
  cat_inferred: boolean;
  has_negative: boolean;
}

/**
 * Small summary for the domain card and the main /api/domain payload. Null when
 * the domain has no annotation or the schema is not synced.
 */
export async function getFunctionSummary(uid: number): Promise<FunctionSummary | null> {
  const hidden = hiddenSourcesParam();
  try {
    const rows = await query<SummaryRow>(
      `SELECT s.source_name, s.display_name, s.evidence_kind, c.evidence_tier,
              count(*) FILTER (WHERE dc.link_type = 'unit_backed')            AS n_unit,
              count(*) FILTER (WHERE dc.link_type = 'untested')               AS n_untested,
              count(*) FILTER (WHERE dc.link_type IN ('out_of_domain', 'accession_only')) AS n_other,
              coalesce(bool_or(dc.link_type = 'unit_backed' AND dc.domain_role = 'catalytic' AND NOT c.is_negative
                               AND dc.role_confidence = 'measured'), false) AS cat_measured,
              coalesce(bool_or(dc.link_type = 'unit_backed' AND dc.domain_role = 'catalytic' AND NOT c.is_negative
                               AND dc.role_confidence = 'inferred'), false) AS cat_inferred,
              coalesce(bool_or(dc.link_type = 'unit_backed' AND c.is_negative), false) AS has_negative
         FROM ${S}.domain_claim dc
         JOIN ${S}.claim c USING (claim_id)
         JOIN ${S}.source s ON s.source_id = c.source_id
        WHERE dc.ecod_uid = $1 AND ${NOT_HIDDEN(2)}
        GROUP BY 1, 2, 3, 4`,
      [uid, hidden]
    );
    if (rows.length === 0) return null;

    const [res] = await query<{ n: string }>(
      `SELECT count(*) AS n
         FROM ${S}.domain_residue r
         JOIN ${S}.claim c USING (claim_id)
         JOIN ${S}.source s ON s.source_id = c.source_id
        WHERE r.ecod_uid = $1 AND ${NOT_HIDDEN(2)}`,
      [uid, hidden]
    );
    const flags = await query<{ f_id: string; flag: string; source_name: string; n_supporting: number; evidence: string }>(
      `SELECT f.f_id, f.flag, f.source_name, f.n_supporting, f.evidence
         FROM ${S}.fgroup_flag f
         JOIN public.domain d ON d.fid = f.f_id
        WHERE d.uid = $1 AND f.source_name <> ALL (string_to_array($2, ','))
        ORDER BY f.flag, f.case_key`,
      [uid, hidden]
    );

    const sources = rows
      .map((r) => ({
        source: r.source_name,
        displayName: r.display_name,
        evidenceKind: r.evidence_kind,
        tier: r.evidence_tier,
        unitBacked: Number(r.n_unit),
        untested: Number(r.n_untested),
        other: Number(r.n_other),
      }))
      .sort((a, b) => sourceRank(a.source) - sourceRank(b.source) || a.tier.localeCompare(b.tier));

    // Badges come from curated and derived claims only: automatic assignments are
    // counted separately everywhere (SPEC D2), so an automatic SFLD membership
    // cannot make a domain look "catalytic".
    const vetted = rows.filter((r) => r.evidence_tier !== 'automatic');
    return {
      sources,
      nResidues: Number(res?.n ?? 0),
      catalyticMeasured: vetted.some((r) => r.cat_measured),
      catalyticInferred: vetted.some((r) => r.cat_inferred),
      hasNegative: vetted.some((r) => r.has_negative),
      fgroupFlags: flags.map((f) => ({
        fId: f.f_id, flag: f.flag, source: f.source_name,
        nSupporting: f.n_supporting, evidence: f.evidence,
      })),
    };
  } catch (error) {
    if (isFunctionSchemaMissing(error)) return null;
    throw error;
  }
}

// ------------------------------------------------------------------ full detail

export interface FunctionSource {
  name: string;
  displayName: string;
  version: string;
  licence: string;
  redistributable: boolean;
  url: string | null;
  attribution: string | null;
  evidenceKind: 'curated_resource' | 'derived';
}

export interface FunctionEffect {
  clauseIndex: number;
  effect: string;
  severity: string | null;
  readoutLevel: string | null;
  targets: string[] | null;
  conditional: boolean | null;
  text: string | null;
}

export interface FunctionClaim {
  claimId: number;
  source: string;
  claimType: string;
  tier: EvidenceTier;
  isNegative: boolean;
  negativeReason: string | null;
  uniprotAcc: string | null;
  pdbId: string | null;
  chainId: string | null;
  sourceRecord: string | null;
  term: {
    type: string | null;
    acc: string | null;
    name: string | null;
    ecNumber: string | null;
    parentAcc: string | null;
    parentName: string | null;
    url: string | null;
  };
  scopedActivity: string | null;
  unitRange: string | null;
  unitFrame: string | null;
  ecoCodes: string[] | null;
  ligand: {
    class: string;
    kind: string | null;
    ccd: string | null;
    artefactFlags: string | null;
    assemblyVerdict: string | null;
    interfaceDsasa: number | null;
  } | null;
  link: {
    type: LinkType;
    overlapFraction: number | null;
    role: string | null;
    roleConfidence: string | null;
    structureCopies: number | null;
    structureCopiesExt: number;
  };
  /** 'pin' = the paper's v295 publish; 'ext_v296' = the same pipeline on v296's new domains */
  buildLayer: 'pin' | 'ext_v296';
  effects: FunctionEffect[];
}

export interface FunctionResidue {
  residueId: number;
  claimId: number;
  copyKind: 'preferred' | 'projected';
  layer: 'experimental' | 'predicted';
  uniprotPos: number | null;
  seqPos: number | null;
  authChain: string | null;
  authSeqId: number | null;
  insCode: string | null;
  residueAa: string | null;
  observedAa: string | null;
  aaVerified: boolean | null;
  frameStatus: string;
  roleType: string | null;
  roleTerm: string | null;
  roleOntology: string | null;
  isAbsent: boolean;
  inOtherChain: boolean;
}

export interface DomainFunction {
  uid: number;
  provenance: {
    buildId: number;
    pinVersion: string;
    builtAt: string | null;
  } | null;
  sources: FunctionSource[];
  groups: { source: string; claims: FunctionClaim[] }[];
  residues: FunctionResidue[];
  fgroupFlags: FgroupFlag[];
}

interface ClaimRow {
  claim_id: string;
  source_name: string;
  claim_type: string;
  evidence_tier: EvidenceTier;
  is_negative: boolean;
  negative_reason: string | null;
  uniprot_acc: string | null;
  pdb_id: string | null;
  chain_id: string | null;
  source_record: string | null;
  term_type: string | null;
  term_acc: string | null;
  term_name: string | null;
  ec_number: string | null;
  parent_term_acc: string | null;
  parent_term_name: string | null;
  scoped_activity: string | null;
  unit_range: string | null;
  unit_frame: string | null;
  eco_codes: string[] | null;
  ligand_class: string | null;
  ligand_kind: string | null;
  ligand_ccd: string | null;
  artefact_flags: string | null;
  assembly_verdict: string | null;
  interface_dsasa: string | null;
  build_layer: 'pin' | 'ext_v296';
  link_type: LinkType;
  overlap_fraction: string | null;
  domain_role: string | null;
  role_confidence: string | null;
  structure_copies: number | null;
  structure_copies_ext: number;
}

interface ResidueRow {
  residue_id: string;
  claim_id: string;
  copy_kind: 'preferred' | 'projected';
  layer: 'experimental' | 'predicted';
  uniprot_pos: number | null;
  seq_pos: number | null;
  auth_chain: string | null;
  auth_seq_id: number | null;
  ins_code: string | null;
  residue_aa: string | null;
  observed_aa: string | null;
  aa_verified: boolean | null;
  frame_status: string;
  role_type: string | null;
  role_term: string | null;
  role_ontology: string | null;
  is_absent: boolean;
  in_other_chain: boolean;
}

const num = (v: string | null): number | null => (v === null ? null : Number(v));

/** Link-type order inside a source: own unit first; untested last. */
const LINK_ORDER: Record<string, number> = {
  unit_backed: 0, out_of_domain: 1, accession_only: 2, untested: 3,
};
const TIER_ORDER: Record<string, number> = { curated: 0, derived: 1, automatic: 2 };

/**
 * Everything the domain page's panel shows, for one domain. Null when the domain
 * has no annotation (after withheld sources) or the schema is not synced.
 */
export async function getDomainFunction(uid: number): Promise<DomainFunction | null> {
  const hidden = hiddenSourcesParam();
  try {
    const claimRows = await query<ClaimRow>(
      `SELECT c.claim_id, s.source_name, c.claim_type, c.evidence_tier, c.is_negative,
              c.negative_reason, c.uniprot_acc, c.pdb_id, c.chain_id, c.source_record,
              c.term_type, c.term_acc, c.term_name, c.ec_number, c.parent_term_acc,
              c.parent_term_name, c.scoped_activity, c.unit_range, c.unit_frame, c.eco_codes,
              c.ligand_class, c.ligand_kind, c.ligand_ccd, c.artefact_flags,
              c.assembly_verdict, c.interface_dsasa, c.build_layer,
              dc.link_type, dc.overlap_fraction, dc.domain_role, dc.role_confidence,
              dc.structure_copies, dc.structure_copies_ext
         FROM ${S}.domain_claim dc
         JOIN ${S}.claim c USING (claim_id)
         JOIN ${S}.source s ON s.source_id = c.source_id
        WHERE dc.ecod_uid = $1 AND ${NOT_HIDDEN(2)}`,
      [uid, hidden]
    );
    if (claimRows.length === 0) return null;

    const [residueRows, effectRows, sourceRows, buildRows, flagRows] = await Promise.all([
      query<ResidueRow>(
        `SELECT r.residue_id, r.claim_id, r.copy_kind, r.layer, r.uniprot_pos, r.seq_pos,
                r.auth_chain, r.auth_seq_id, r.ins_code, r.residue_aa, r.observed_aa,
                r.aa_verified, r.frame_status, r.role_type, r.role_term, r.role_ontology,
                r.is_absent, r.in_other_chain
           FROM ${S}.domain_residue r
           JOIN ${S}.claim c USING (claim_id)
           JOIN ${S}.source s ON s.source_id = c.source_id
          WHERE r.ecod_uid = $1 AND ${NOT_HIDDEN(2)}
          ORDER BY r.seq_pos NULLS LAST, r.auth_seq_id NULLS LAST, r.residue_id`,
        [uid, hidden]
      ),
      query<{ claim_id: string; clause_index: number; effect: string; severity: string | null;
              readout_level: string | null; targets: string[] | null; conditional: boolean | null;
              clause_text: string | null }>(
        `SELECT e.claim_id, e.clause_index, e.effect, e.severity, e.readout_level, e.targets,
                e.conditional, e.clause_text
           FROM ${S}.claim_effect e
           JOIN ${S}.domain_claim dc ON dc.claim_id = e.claim_id
          WHERE dc.ecod_uid = $1
          ORDER BY e.claim_id, e.clause_index`,
        [uid]
      ),
      query<{ source_name: string; display_name: string; source_version: string; licence: string;
              redistributable: boolean; url: string | null; attribution: string | null;
              evidence_kind: 'curated_resource' | 'derived' }>(
        `SELECT s.source_name, s.display_name, s.source_version, s.licence, s.redistributable,
                s.url, s.attribution, s.evidence_kind
           FROM ${S}.source s
          WHERE ${NOT_HIDDEN(1)}`,
        [hidden]
      ),
      query<{ id: number; pin_ecod_version_name: string; finished_at: string | null }>(
        `SELECT id, pin_ecod_version_name, finished_at FROM ${S}.build
          WHERE status = 'passed' ORDER BY id DESC LIMIT 1`
      ),
      query<{ f_id: string; flag: string; source_name: string; n_supporting: number; evidence: string }>(
        `SELECT f.f_id, f.flag, f.source_name, f.n_supporting, f.evidence
           FROM ${S}.fgroup_flag f
           JOIN public.domain d ON d.fid = f.f_id
          WHERE d.uid = $1 AND f.source_name <> ALL (string_to_array($2, ','))
          ORDER BY f.flag, f.case_key`,
        [uid, hidden]
      ),
    ]);

    const effects = new Map<string, FunctionEffect[]>();
    for (const e of effectRows) {
      const list = effects.get(e.claim_id) ?? [];
      list.push({
        clauseIndex: e.clause_index, effect: e.effect, severity: e.severity,
        readoutLevel: e.readout_level, targets: e.targets, conditional: e.conditional,
        text: e.clause_text,
      });
      effects.set(e.claim_id, list);
    }

    const claims: FunctionClaim[] = claimRows.map((r) => ({
      claimId: Number(r.claim_id),
      source: r.source_name,
      claimType: r.claim_type,
      tier: r.evidence_tier,
      isNegative: r.is_negative,
      negativeReason: r.negative_reason,
      uniprotAcc: r.uniprot_acc,
      pdbId: r.pdb_id,
      chainId: r.chain_id,
      sourceRecord: r.source_record,
      term: {
        type: r.term_type, acc: r.term_acc, name: r.term_name, ecNumber: r.ec_number,
        parentAcc: r.parent_term_acc, parentName: r.parent_term_name,
        url: termUrl(r.term_type, r.term_acc),
      },
      scopedActivity: r.scoped_activity,
      unitRange: r.unit_range,
      unitFrame: r.unit_frame,
      ecoCodes: r.eco_codes,
      ligand: r.ligand_class ? {
        class: r.ligand_class, kind: r.ligand_kind, ccd: r.ligand_ccd,
        artefactFlags: r.artefact_flags, assemblyVerdict: r.assembly_verdict,
        interfaceDsasa: num(r.interface_dsasa),
      } : null,
      link: {
        type: r.link_type,
        overlapFraction: num(r.overlap_fraction),
        role: r.domain_role,
        roleConfidence: r.role_confidence,
        structureCopies: r.structure_copies,
        structureCopiesExt: r.structure_copies_ext ?? 0,
      },
      buildLayer: r.build_layer,
      effects: effects.get(r.claim_id) ?? [],
    }));

    const bySource = new Map<string, FunctionClaim[]>();
    for (const c of claims) {
      const list = bySource.get(c.source) ?? [];
      list.push(c);
      bySource.set(c.source, list);
    }
    const groups = [...bySource.entries()]
      .sort(([a], [b]) => sourceRank(a) - sourceRank(b))
      .map(([source, list]) => ({
        source,
        claims: list.sort((a, b) =>
          (TIER_ORDER[a.tier] ?? 9) - (TIER_ORDER[b.tier] ?? 9)
          || (LINK_ORDER[a.link.type] ?? 9) - (LINK_ORDER[b.link.type] ?? 9)
          || Number(a.isNegative) - Number(b.isNegative)
          || (a.term.acc ?? a.sourceRecord ?? '').localeCompare(b.term.acc ?? b.sourceRecord ?? '')
          || a.claimId - b.claimId),
      }));

    const used = new Set(bySource.keys());
    const build = buildRows[0];
    return {
      uid,
      provenance: build ? {
        buildId: build.id, pinVersion: build.pin_ecod_version_name,
        builtAt: build.finished_at ? new Date(build.finished_at).toISOString() : null,
      } : null,
      sources: sourceRows
        .filter((s) => used.has(s.source_name))
        .sort((a, b) => sourceRank(a.source_name) - sourceRank(b.source_name))
        .map((s) => ({
          name: s.source_name, displayName: s.display_name, version: s.source_version,
          licence: s.licence, redistributable: s.redistributable, url: s.url,
          attribution: s.attribution, evidenceKind: s.evidence_kind,
        })),
      groups,
      residues: residueRows.map((r) => ({
        residueId: Number(r.residue_id),
        claimId: Number(r.claim_id),
        copyKind: r.copy_kind,
        layer: r.layer,
        uniprotPos: r.uniprot_pos,
        seqPos: r.seq_pos,
        authChain: r.auth_chain,
        authSeqId: r.auth_seq_id,
        insCode: r.ins_code || null,
        residueAa: r.residue_aa,
        observedAa: r.observed_aa,
        aaVerified: r.aa_verified,
        frameStatus: r.frame_status,
        roleType: r.role_type,
        roleTerm: r.role_term,
        roleOntology: r.role_ontology,
        isAbsent: r.is_absent,
        inOtherChain: r.in_other_chain,
      })),
      fgroupFlags: flagRows.map((f) => ({
        fId: f.f_id, flag: f.flag, source: f.source_name,
        nSupporting: f.n_supporting, evidence: f.evidence,
      })),
    };
  } catch (error) {
    if (isFunctionSchemaMissing(error)) return null;
    throw error;
  }
}

// ------------------------------------------------------------------ overview (docs page)

export interface FunctionOverview {
  pinVersion: string | null;
  buildId: number | null;
  builtAt: string | null;
  currentVersion: string | null;
  annotatedDomains: number;
  sources: (FunctionSource & {
    claims: { curated: number; derived: number; automatic: number };
  })[];
}

const overviewCache = new TTLCache<FunctionOverview | null>();

/**
 * Sources, their releases and licences, and how much each contributes, for the
 * documentation page. Cached for an hour: it scans the claim table, and changes
 * only when a sync lands or a source is withheld (the key includes the latter).
 */
export async function getFunctionOverview(): Promise<FunctionOverview | null> {
  const hidden = hiddenSourcesParam();
  const cached = overviewCache.get(hidden);
  if (cached !== undefined) return cached;
  try {
    const [sourceRows, countRows, buildRows, versionRows, domainRows] = await Promise.all([
      query<{ source_name: string; display_name: string; source_version: string; licence: string;
              redistributable: boolean; url: string | null; attribution: string | null;
              evidence_kind: 'curated_resource' | 'derived' }>(
        `SELECT s.source_name, s.display_name, s.source_version, s.licence, s.redistributable,
                s.url, s.attribution, s.evidence_kind
           FROM ${S}.source s WHERE ${NOT_HIDDEN(1)}`,
        [hidden]
      ),
      query<{ source_name: string; evidence_tier: EvidenceTier; n: string }>(
        `SELECT s.source_name, c.evidence_tier, count(*) AS n
           FROM ${S}.claim c JOIN ${S}.source s ON s.source_id = c.source_id
          WHERE ${NOT_HIDDEN(1)}
          GROUP BY 1, 2`,
        [hidden]
      ),
      query<{ id: number; pin_ecod_version_name: string; finished_at: string | null }>(
        `SELECT id, pin_ecod_version_name, finished_at FROM ${S}.build
          WHERE status = 'passed' ORDER BY id DESC LIMIT 1`
      ),
      query<{ value: string }>(`SELECT value FROM info WHERE name = 'version'`).catch(() => []),
      query<{ n: string }>(
        `SELECT count(DISTINCT dc.ecod_uid) AS n
           FROM ${S}.domain_claim dc
           JOIN ${S}.claim c USING (claim_id)
           JOIN ${S}.source s ON s.source_id = c.source_id
          WHERE dc.link_type = 'unit_backed' AND ${NOT_HIDDEN(1)}`,
        [hidden]
      ),
    ]);
    const counts = new Map<string, { curated: number; derived: number; automatic: number }>();
    for (const r of countRows) {
      const c = counts.get(r.source_name) ?? { curated: 0, derived: 0, automatic: 0 };
      c[r.evidence_tier] = Number(r.n);
      counts.set(r.source_name, c);
    }
    const build = buildRows[0];
    const overview: FunctionOverview = {
      pinVersion: build?.pin_ecod_version_name ?? null,
      buildId: build?.id ?? null,
      builtAt: build?.finished_at ? new Date(build.finished_at).toISOString() : null,
      currentVersion: versionRows[0]?.value ?? null,
      annotatedDomains: Number(domainRows[0]?.n ?? 0),
      sources: sourceRows
        .sort((a, b) => sourceRank(a.source_name) - sourceRank(b.source_name))
        .map((s) => ({
          name: s.source_name, displayName: s.display_name, version: s.source_version,
          licence: s.licence, redistributable: s.redistributable, url: s.url,
          attribution: s.attribution, evidenceKind: s.evidence_kind,
          claims: counts.get(s.source_name) ?? { curated: 0, derived: 0, automatic: 0 },
        })),
    };
    overviewCache.set(hidden, overview, 60 * 60 * 1000);
    return overview;
  } catch (error) {
    if (isFunctionSchemaMissing(error)) return null;
    throw error;
  }
}

// ------------------------------------------------------------------ F-group (group page)

export interface FGroupTerm {
  acc: string;
  name: string | null;
  url: string | null;
  isNegative: boolean;
  nDomains: number;
}

export interface FGroupSource {
  name: string;
  displayName: string;
  tier: EvidenceTier;
  nDomains: number;            // members with a unit_backed claim from this source and tier
  topTerms: FGroupTerm[];      // empty for sources without terms (active sites, mutagenesis)
}

export interface FGroupFlag {
  flag: string;
  sourceName: string;
  nSupporting: number;
  evidence: string;
}

export interface FGroupFunction {
  fid: string;
  isHoldingPen: boolean;
  nMembers: number;
  // Members with a unit_backed claim, per tier set. Automatic never counts as annotated.
  nAnnotated: number;          // curated or derived
  nCurated: number;
  nAutomaticOnly: number;      // automatic and nothing else
  // From curated and derived claims only: automatic assignments never set a badge.
  nCatalyticMeasured: number;
  nCatalyticInferred: number;
  nNegative: number;
  sources: FGroupSource[];
  flags: FGroupFlag[];
}

const TOP_TERMS = 5;
const TIER_RANK: Record<EvidenceTier, number> = { curated: 0, derived: 1, automatic: 2 };
const fgroupCache = new TTLCache<FGroupFunction | null>();

const FGROUP_MEMBERS = `
  SELECT uid FROM domain WHERE fid = $1 AND NOT COALESCE(is_obsolete, false)`;

/**
 * Functional annotation over one F-group's current members, computed live so
 * that tiers stay separate and withheld sources drop out of every count (the
 * build's fgroup_summary pools tiers and cannot honour FUNCTION_HIDDEN_SOURCES).
 * About 0.5 s on the largest groups; cached for an hour.
 */
export async function getFGroupFunction(fid: string): Promise<FGroupFunction | null> {
  const hidden = hiddenSourcesParam();
  const key = `${fid}|${hidden}`;
  const cached = fgroupCache.get(key);
  if (cached !== undefined) return cached;
  try {
    const [cov, src, terms, flags] = await Promise.all([
      query<{ n_members: string; n_annotated: string; n_curated: string; n_auto_only: string;
              n_cat_measured: string; n_cat_inferred: string; n_negative: string }>(
        `WITH m AS (${FGROUP_MEMBERS}),
              d AS (
                SELECT dc.ecod_uid,
                       bool_or(c.evidence_tier <> 'automatic') AS vetted,
                       bool_or(c.evidence_tier = 'curated') AS curated,
                       bool_or(c.evidence_tier <> 'automatic' AND dc.domain_role = 'catalytic' AND NOT c.is_negative
                               AND dc.role_confidence = 'measured') AS cat_m,
                       bool_or(c.evidence_tier <> 'automatic' AND dc.domain_role = 'catalytic' AND NOT c.is_negative
                               AND dc.role_confidence = 'inferred') AS cat_i,
                       bool_or(c.evidence_tier <> 'automatic' AND c.is_negative) AS neg
                  FROM m
                  JOIN ${S}.domain_claim dc ON dc.ecod_uid = m.uid AND dc.link_type = 'unit_backed'
                  JOIN ${S}.claim c USING (claim_id)
                  JOIN ${S}.source s ON s.source_id = c.source_id
                 WHERE ${NOT_HIDDEN(2)}
                 GROUP BY dc.ecod_uid)
         SELECT (SELECT count(*) FROM m) AS n_members,
                count(*) FILTER (WHERE vetted) AS n_annotated,
                count(*) FILTER (WHERE curated) AS n_curated,
                count(*) FILTER (WHERE NOT vetted) AS n_auto_only,
                count(*) FILTER (WHERE cat_m) AS n_cat_measured,
                count(*) FILTER (WHERE cat_i) AS n_cat_inferred,
                count(*) FILTER (WHERE neg) AS n_negative
           FROM d`,
        [fid, hidden]
      ),
      query<{ source_name: string; display_name: string; evidence_tier: EvidenceTier; n: string }>(
        `WITH m AS (${FGROUP_MEMBERS})
         SELECT s.source_name, s.display_name, c.evidence_tier, count(DISTINCT dc.ecod_uid) AS n
           FROM m
           JOIN ${S}.domain_claim dc ON dc.ecod_uid = m.uid AND dc.link_type = 'unit_backed'
           JOIN ${S}.claim c USING (claim_id)
           JOIN ${S}.source s ON s.source_id = c.source_id
          WHERE ${NOT_HIDDEN(2)}
          GROUP BY 1, 2, 3`,
        [fid, hidden]
      ),
      // Commonest terms per source and tier. Mutagenesis has no term; contacts
      // are keyed by their chemical component, nucleic-acid contacts by kind.
      query<{ source_name: string; evidence_tier: EvidenceTier; term_type: string | null;
              acc: string; name: string | null; is_negative: boolean; n: string }>(
        `WITH m AS (${FGROUP_MEMBERS}),
              t AS (
                SELECT s.source_name, c.evidence_tier, min(c.term_type) AS term_type,
                       coalesce(c.term_acc, c.ligand_ccd, c.ligand_kind) AS acc,
                       min(c.term_name) AS name, c.is_negative,
                       count(DISTINCT dc.ecod_uid) AS n,
                       row_number() OVER (
                         PARTITION BY s.source_name, c.evidence_tier
                         ORDER BY count(DISTINCT dc.ecod_uid) DESC,
                                  coalesce(c.term_acc, c.ligand_ccd, c.ligand_kind)) AS rk
                  FROM m
                  JOIN ${S}.domain_claim dc ON dc.ecod_uid = m.uid AND dc.link_type = 'unit_backed'
                  JOIN ${S}.claim c USING (claim_id)
                  JOIN ${S}.source s ON s.source_id = c.source_id
                 WHERE ${NOT_HIDDEN(2)}
                   AND coalesce(c.term_acc, c.ligand_ccd, c.ligand_kind) IS NOT NULL
                 GROUP BY s.source_name, c.evidence_tier, 4, c.is_negative)
         SELECT source_name, evidence_tier, term_type, acc, name, is_negative, n
           FROM t WHERE rk <= ${TOP_TERMS}
          ORDER BY source_name, evidence_tier, rk`,
        [fid, hidden]
      ),
      query<{ flag: string; source_name: string; n_supporting: number; evidence: string }>(
        `SELECT f.flag, f.source_name, f.n_supporting, f.evidence
           FROM ${S}.fgroup_flag f
           JOIN ${S}.source s ON s.source_name = f.source_name
          WHERE f.f_id = $1 AND ${NOT_HIDDEN(2)}
          ORDER BY f.flag, f.case_key`,
        [fid, hidden]
      ),
    ]);

    const c = cov[0];
    const nMembers = Number(c?.n_members ?? 0);
    const sources: FGroupSource[] = src
      .map((r) => ({
        name: r.source_name,
        displayName: r.display_name,
        tier: r.evidence_tier,
        nDomains: Number(r.n),
        topTerms: terms
          .filter((t) => t.source_name === r.source_name && t.evidence_tier === r.evidence_tier)
          .map((t) => ({
            acc: t.acc, name: t.name, url: termUrl(t.term_type, t.acc),
            isNegative: t.is_negative, nDomains: Number(t.n),
          })),
      }))
      .sort((a, b) => sourceRank(a.name) - sourceRank(b.name)
        || TIER_RANK[a.tier] - TIER_RANK[b.tier]);

    const result: FGroupFunction | null = nMembers === 0 && sources.length === 0 ? null : {
      fid,
      isHoldingPen: /\.0$/.test(fid),
      nMembers,
      nAnnotated: Number(c?.n_annotated ?? 0),
      nCurated: Number(c?.n_curated ?? 0),
      nAutomaticOnly: Number(c?.n_auto_only ?? 0),
      nCatalyticMeasured: Number(c?.n_cat_measured ?? 0),
      nCatalyticInferred: Number(c?.n_cat_inferred ?? 0),
      nNegative: Number(c?.n_negative ?? 0),
      sources,
      // A holding pen never carries a flag (the build's CHECK enforces it).
      flags: /\.0$/.test(fid) ? [] : flags.map((f) => ({
        flag: f.flag, sourceName: f.source_name, nSupporting: f.n_supporting, evidence: f.evidence,
      })),
    };
    fgroupCache.set(key, result, 60 * 60 * 1000);
    return result;
  } catch (error) {
    if (isFunctionSchemaMissing(error)) return null;
    throw error;
  }
}


// ------------------------------------------------------------------ domain lists (protein, PDB pages)

export interface DomainFunctionBadge {
  // From curated and derived claims only, as on the domain card.
  catalytic: 'measured' | 'inferred' | null;
  hasNegative: boolean;
  sources: string[];           // display names, curated and derived, linked through the unit
  automatic: string[];         // display names of automatic sources (counted separately)
}

/** Badges for many domains at once, rows only for domains linked through their own unit. */
const MAX_BADGE_UIDS = 2000;

/**
 * One row per annotated domain, keyed by uid. Same rules as getFunctionSummary:
 * unit_backed links only, catalytic and negative from curated and derived tiers,
 * automatic sources listed apart. Domains with nothing get no entry. Null when
 * the schema is not synced.
 */
export async function getDomainBadges(
  uids: number[]
): Promise<Record<number, DomainFunctionBadge> | null> {
  const ids = [...new Set(uids.filter((u) => Number.isInteger(u)))].slice(0, MAX_BADGE_UIDS);
  if (ids.length === 0) return {};
  const hidden = hiddenSourcesParam();
  try {
    const rows = await query<{
      ecod_uid: number; source_name: string; display_name: string; evidence_tier: EvidenceTier;
      cat_measured: boolean; cat_inferred: boolean; has_negative: boolean;
    }>(
      `SELECT dc.ecod_uid, s.source_name, s.display_name, c.evidence_tier,
              bool_or(dc.domain_role = 'catalytic' AND NOT c.is_negative AND dc.role_confidence = 'measured') AS cat_measured,
              bool_or(dc.domain_role = 'catalytic' AND NOT c.is_negative AND dc.role_confidence = 'inferred') AS cat_inferred,
              bool_or(c.is_negative) AS has_negative
         FROM ${S}.domain_claim dc
         JOIN ${S}.claim c USING (claim_id)
         JOIN ${S}.source s ON s.source_id = c.source_id
        WHERE dc.ecod_uid = ANY (string_to_array($1, ',')::int[]) AND dc.link_type = 'unit_backed' AND ${NOT_HIDDEN(2)}
        GROUP BY 1, 2, 3, 4`,
      [ids.join(','), hidden]
    );

    const acc = new Map<number, { m: boolean; i: boolean; neg: boolean;
                                  src: { name: string; display: string }[];
                                  auto: { name: string; display: string }[] }>();
    for (const r of rows) {
      const uid = Number(r.ecod_uid);
      let a = acc.get(uid);
      if (!a) { a = { m: false, i: false, neg: false, src: [], auto: [] }; acc.set(uid, a); }
      const entry = { name: r.source_name, display: r.display_name };
      if (r.evidence_tier === 'automatic') {
        a.auto.push(entry);
        continue;                // automatic never sets a badge (SPEC D2)
      }
      a.src.push(entry);
      a.m ||= r.cat_measured;
      a.i ||= r.cat_inferred;
      a.neg ||= r.has_negative;
    }

    const names = (list: { name: string; display: string }[]) =>
      [...new Set(list.sort((x, y) => sourceRank(x.name) - sourceRank(y.name)).map((e) => e.display))];
    const out: Record<number, DomainFunctionBadge> = {};
    for (const [uid, a] of acc) {
      out[uid] = {
        catalytic: a.m ? 'measured' : a.i ? 'inferred' : null,
        hasNegative: a.neg,
        sources: names(a.src),
        automatic: names(a.auto).filter((d) => !a.src.some((e) => e.display === d)),
      };
    }
    return out;
  } catch (error) {
    if (isFunctionSchemaMissing(error)) return null;
    throw error;
  }
}

/**
 * For list APIs: the badges when the layer is lit, otherwise undefined so the
 * payload is unchanged. Errors are logged and dropped: a function-layer problem
 * must never break a protein or PDB page.
 */
export async function domainBadgesIfEnabled(
  uids: number[]
): Promise<Record<number, DomainFunctionBadge> | undefined> {
  if (!isFunctionAnnotationEnabled()) return undefined;
  try {
    return (await getDomainBadges(uids)) ?? undefined;
  } catch (error) {
    console.error('function badges failed:', error);
    return undefined;
  }
}

// ------------------------------------------------------------------ advanced search

export type FunctionRoleFilter = 'catalytic_measured' | 'catalytic' | 'negative';

export interface FunctionSearchFilter {
  source: string;              // 'any' or a source_name
  role: FunctionRoleFilter | null;
  includeAutomatic: boolean;
}

/** Parse the advanced-search params (fn, fn_role, fn_auto); null when no function filter. */
export function parseFunctionSearch(p: URLSearchParams): FunctionSearchFilter | null {
  const source = (p.get('fn') || '').trim();
  if (!source || !/^[a-z0-9_]+$/.test(source)) return null;
  const r = p.get('fn_role');
  const role = r === 'catalytic_measured' || r === 'catalytic' || r === 'negative' ? r : null;
  return { source, role, includeAutomatic: p.get('fn_auto') === '1' };
}

/**
 * An EXISTS condition on domain `d` for the advanced search. Computed from
 * domain_claim like every badge, never from domain_summary (its has_catalytic_*
 * and has_negative pool the tiers). unit_backed links only; automatic claims only
 * when asked; withheld sources never match; a negative claim is never catalytic.
 */
export function functionSearchCondition(
  f: FunctionSearchFilter, firstParam: number
): { sql: string; params: string[] } {
  const params: string[] = [hiddenSourcesParam()];
  const parts = [
    'dc.ecod_uid = d.uid',
    "dc.link_type = 'unit_backed'",
    `fs.source_name <> ALL (string_to_array($${firstParam}, ','))`,
  ];
  if (!f.includeAutomatic) parts.push("fc.evidence_tier <> 'automatic'");
  if (f.source !== 'any') {
    params.push(f.source);
    parts.push(`fs.source_name = $${firstParam + 1}`);
  }
  if (f.role === 'catalytic_measured') {
    parts.push("dc.domain_role = 'catalytic' AND NOT fc.is_negative AND dc.role_confidence = 'measured'");
  } else if (f.role === 'catalytic') {
    parts.push("dc.domain_role = 'catalytic' AND NOT fc.is_negative AND dc.role_confidence IN ('measured', 'inferred')");
  } else if (f.role === 'negative') {
    parts.push('fc.is_negative');
  }
  return {
    sql: `EXISTS (
        SELECT 1
          FROM ${S}.domain_claim dc
          JOIN ${S}.claim fc ON fc.claim_id = dc.claim_id
          JOIN ${S}.source fs ON fs.source_id = fc.source_id
         WHERE ${parts.join('\n           AND ')})`,
    params,
  };
}
