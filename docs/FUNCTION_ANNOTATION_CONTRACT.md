# Functional annotation data contract (`ecod_function_web`)

**Producer:** `~/work/sfld_2026/web`. Its staging build (`stage/build.py`) runs on dione in
`ecod_function_staging`; `sync/sync_function_to_prod.py` loads it to production.
**Consumer:** this frontend: the domain page, `/api/domain/[uid]/function` and
`/api/v1/domains/[uid]/function`.
**Design spec:** `~/work/sfld_2026/web/SPEC_function_on_ecod_web.md`, sections 3–5.
**Status (2026-12-14):**
- Build 4 is loaded on sangala.
- The frontend is on branch `feature/function-annotation`.
- It is dark (`FUNCTION_ANNOTATION_ENABLED` unset) until the paper is accepted.

---

## 1. Where it lives

| | |
|---|---|
| Database | `sangala:45000` / `ecod_af2_pdb` |
| Schema | **`ecod_function_web`**, never `public` |
| Reader | `ecodweb`: `USAGE` on the schema and `SELECT` on every table |

The schema is separate from `public` on purpose:
- **The release sync can't touch it.** `ecod_v29N_sync.py` repopulates `public` with
  `TRUNCATE … CASCADE`, so this schema has **no foreign key into `public`**.
- **Domains are matched by natural key.** At sync time every row is resolved against
  `public.domain` on `(uid, id)`. Rows that don't resolve are dropped and counted.
- **An absent schema means "not synced".** The query layer (`src/lib/function-queries.ts`)
  then returns `null`, and the page hides the panel, as with the DrugBank tables.

## 2. Tables

Keys and the columns the frontend reads. The DDL is in `sfld_2026/web/stage/schema.sql`.

| table | key | one row per | rows (build 4) |
|---|---|---|---|
| `build` | `id` | staging build; the sync ships all of them, and the latest `passed` row is the provenance | 4 |
| `source` | `source_id`, `source_name` unique | annotation source | 11 |
| `claim` | `claim_id` | a source's statement about a protein, chain or contact | 1,168,903 |
| `claim_effect` | `(claim_id, clause_index)` | parsed mutagenesis effect clause | 104,659 |
| `domain_claim` | `(ecod_uid, claim_id)` | link of a claim to a domain | 4,367,569 |
| `domain_residue` | `(ecod_uid, residue_id)` | residue of a claim on one domain copy, in display numbering | 12,724,291 |
| `domain_summary` | `ecod_uid` | precomputed per-domain counts (for group and search pages) | 878,596 |
| `fgroup_summary` | `f_id` | annotation coverage of an F-group | 14,205 |
| `fgroup_flag` | `(f_id, flag, case_key)` | curated caveat on an F-group | 114 |

**Stability.**
- `claim_id` and `residue_id` are stable within a build, not across builds. Never persist
  them, and never put them in a URL.
- `ecod_uid` and `domain_label` are the domain's `uid` and `id` on the release the sync
  resolved against.
- `f_id` is the F-group on that release.

## 3. Vocabulary (never pool these)

- **`claim.evidence_tier`**: `curated` (stated by the source for this protein), `derived`
  (computed by ECOD from the deposited structure: the PDB contact sources), or
  `automatic` (the source's automatic pipeline: MEROPS automatic, SFLD via InterPro,
  SFLD archive automatic). Automatic claims are shown collapsed and counted separately
  in every badge.
- **`domain_claim.link_type`**:
  - `unit_backed`: the annotated unit (sequence region, residue or contact) lies in the domain.
  - `out_of_domain`: on the same protein, but outside the domain.
  - `accession_only`: protein-level, with no position.
  - `untested`: could not be tested against the boundaries. **Not a negative.** It is
    shown only as a count.
- **`claim.is_negative`** with `negative_reason`: the source states the activity is
  absent, e.g. a MEROPS non-peptidase homologue. It is shown as a negative.
- **`domain_claim.domain_role`** / **`role_confidence`**:
  - roles: `catalytic`, `accessory` or `unknown`;
  - confidences: `measured`, `inferred` or `undecided`. Since the pass code of 2026-12-14:
    `measured` = the source places a residue with that role in the domain (M-CSA
    reactant, Swiss-Prot ACT_SITE/BINDING, unit_backed); `inferred` = a unit overlap
    (MEROPS, SFLD) or a structure contact; `undecided` = anything not unit_backed.
  - "catalytic (measured)" and "catalytic (inferred)" are distinct badges.
  - A **negative** claim never sets a catalytic badge or count. MEROPS keeps
    `domain_role = 'catalytic'` on the peptidase unit of a non-peptidase homologue
    (all 1,980 curated and 2,273 automatic negative links on build 4), so every
    catalytic predicate also requires `NOT c.is_negative`. The claims table shows no
    role on a negative row.
- **`domain_residue.role_type`**: `reactant`, `spectator`, `interaction` or `unknown`.
  Mutagenesis rows say what was mutated, not what the residue does. Contacts and
  curated residues are separate layers.
- **`domain_residue` numbering**:
  - `seq_pos`: SEQRES `label_seq_id` for experimental copies, the UniProt position for
    predicted copies.
  - `auth_chain`, `auth_seq_id`, `ins_code`: author numbering, for Mol\*.
  - `frame_status`: `direct`, `resolved`, `unobserved`, `ambiguous_icode`,
    `chain_absent` or `unresolved`.
  - `copy_kind`: `preferred` is the copy the publish placed the residue on; `projected`
    is another structural copy of the same protein.
- **`build_layer`** on `claim`, `domain_claim` and `domain_residue`:
  - `pin` is the paper's publish, computed against ECOD v295.
  - `ext_v296` is the same pipeline on the v296 domains the pin never saw.
- **`domain_claim.structure_copies`** is as published. `structure_copies_ext` holds the
  extra copies from v296 domains. Display their sum.
- **`fgroup_flag.flag`**:
  - `activity_not_predictable`: "membership in this F-group does not imply activity";
  - `functionally_heterogeneous`: the F-group holds families with distinct reactions.
  - Holding-pen F-groups (`X.Y.Z.0`) never carry a flag; a CHECK enforces it.

## 4. Release gating and withdrawal

These are server env vars, read at request time from each instance's `.env.production`:
- **`FUNCTION_ANNOTATION_ENABLED=true`** lights the layer. Otherwise every function
  route returns 404, the domain payload's `functionSummary` is `null`, and nothing links
  to the layer.
- **`FUNCTION_HIDDEN_SOURCES=sfld_archive`** (comma-separated) withholds a source at once.
  It is filtered in SQL, so counts and badges agree with what is shown.
  - `sfld_archive` is `redistributable = false` while DS checks its distribution with
    Pfam (SPEC D1).

### Domain page panel tabs

- **Summary** (the default) has three parts:
  - the F-group flag on one line, with its evidence collapsed;
  - one row per source of curated or derived claims in the domain: key terms
    deduplicated with counts (a negative is shown as "not active: …"), the strongest
    role (never from a negative claim) and the residue positions;
  - one footer line counting automatic, elsewhere-on-protein and untested links, then
    the residue view, which drives the 3D view.
- **Residue view** (`FunctionNightingale.tsx`, EMBL-EBI Nightingale 5.12.0):
  - The axis is the domain's sequence frame from `/api/domain/[uid]/seqframe`. That
    is the chain's SEQRES (`chain_seqres`) for experimental domains, or the AFDB
    model's sequence (`protein_seq`, UniProt numbering) for predicted ones.
    `domain_residue.seq_pos` is placed on the same axis, and build gates G1–G4 hold
    it exact.
  - Rows, top to bottom:
    - the domain's segments;
    - unmodelled stretches;
    - one row per curated source;
    - one row per contact source (claims with a ligand);
    - with "include automatic assignments", one greyed row per automatic source.
  - Hovering a residue gives its tooltip. Clicking one lists its statements and
    focuses it in Mol\* (author numbering). "Show in 3D" paints every drawn residue.
  - No frame (no table row, or no tables on the server), or components that fail to
    load: the older strip, `FunctionTrack.tsx`, is shown instead. Domains with no
    residue rows show neither.
- **All evidence (N)** has the full per-source claim tables.
- **Sources** has provenance, each source's licence and its required attribution.

### Documentation page (`/documentation/function`)

- Rendered per request (`connection()`), so the flag is read at request time. With
  the flag off it returns 404. The main `/documentation` page does not link to it yet;
  add that link at launch.
- The sources table comes from `getFunctionOverview()`: `source` rows with their claim
  counts per tier, cached for an hour in-process (keyed on `FUNCTION_HIDDEN_SOURCES`).
  Sources with no claims (`swissprot_ec`) are not listed.
- Release, licence and attribution are shown as stored in `source`, so fix wording
  there and not in the page.
- The citation and Zenodo DOI live in `src/lib/function-citation.ts`. Fill them in at
  acceptance; until then the page shows a placeholder.

### F-group section (`/group/[id]`, F-groups only)

- `/api/group/[id]` gains `function` (an `FGroupFunction`) when the flag is on and the
  group is an F-group. Otherwise the key is absent and no `ecod_function_web` query runs.
- It is computed live by `getFGroupFunction()` from `domain_claim` over the members'
  `unit_backed` links. It does not use `fgroup_summary`, which pools tiers and cannot
  apply `FUNCTION_HIDDEN_SOURCES`.
  - It takes about 0.2-0.5 s on the largest groups, runs alongside the ligand
    aggregates, and is cached in-process for an hour.
- "Annotated" means curated or derived. Automatic counts are kept apart
  (`nAutomaticOnly`), and the catalytic and negative counts use curated and derived
  claims only.
- Flags come from `fgroup_flag`, filtered by hidden source; a holding pen never shows
  one. On the page, the statements of a flag's curation cases sit behind "Evidence".

### Domain lists (`/protein/[identifier]`, `/pdb/[pdbId]`)

- `/api/protein/[identifier]` and `/api/pdb/[pdbId]` gain `functionBadges`, keyed by
  uid, when the flag is on. When dark the key is absent and no `ecod_function_web`
  query runs. A function-layer error is logged and the key is dropped: it never
  fails the page.
- `getDomainBadges()` is one query over the listed uids (at most 2,000). It follows
  the domain card's rules: `unit_backed` links only; catalytic (measured, else
  inferred) and negative from curated and derived claims only; automatic sources are
  listed apart. Domains with nothing get no entry.
- The badge sits beside the domain ID and links to `/domain/[uid]#function`:
  "catalytic (measured)", "catalytic (inferred)", "function" (curated or derived, no
  catalytic role), or a grey "automatic only", plus "negative" when one applies.
- EPP pages have no ECOD domain list (an EPP protein has no ECOD uid), so they get
  no badge.

### Advanced search (`/search/advanced`)

- `page.tsx` is a server wrapper (`connection()`); the form is
  `components/search/AdvancedSearchClient.tsx`. When lit, the wrapper passes the
  sources with claims (from `getFunctionOverview()`, cached 1 h); when dark it passes
  `null` and the form has no function section.
- `/api/search/advanced` params, **ignored entirely while dark**:
  - `fn`: `any` or a `source_name`;
  - `fn_role`: `catalytic_measured`, `catalytic` (measured or inferred) or `negative`;
  - `fn_auto=1`: include automatic claims. The form sets it for automatic-only sources
    (SFLD via InterPro).
- The condition (`functionSearchCondition()`) is an `EXISTS` on `domain_claim`:
  `unit_backed` links, hidden sources excluded, and a negative claim is never catalytic.
  It does **not** use `domain_summary`, whose `has_catalytic_*` and `has_negative` pool
  tiers.
- When lit, results carry `functionBadges` for the page's domains.
- Timing on prod (build 5):
  - "any source" alone (779k matches): 4.5 s;
  - typical narrower filters: 0.2-1.3 s;
  - zero matches: about 0.02 s. The route skips the page and summary queries when
    the count is 0. With `LIMIT` they otherwise took 20 s, walking every domain in
    sort order.

### API reference (`/documentation/api`)

- `page.tsx` is a server wrapper (`connection()`); the page body is
  `components/documentation/ApiDocsClient.tsx`. The `GET /api/v1/domains/:uid/function`
  section and its index entry render only when lit.
- The example is a trimmed real response (uid 112412). The notes summarise the
  vocabulary and link to `/documentation/function`. They warn that on a negative claim
  `link.role` describes the source's unit, not the protein: the raw API still
  returns `role: catalytic` for MEROPS non-peptidase homologues (open publish issue).
- The displayed base URL now comes from `useSyncExternalStore`. Reading `window` during
  render had caused a hydration text mismatch (React #418) on this page before.

## 5. API shapes

- `GET /api/domain/[uid]` gains `functionSummary`, with per-source counts by tier,
  badges, F-group flags and the residue count. It is `null` when dark or unannotated.
- `GET /api/domain/[uid]/function` returns `{ success, data: DomainFunction }`:
  `provenance`, `sources`, `groups` (claims by source), `residues` and `fgroupFlags`.
  The response is cached for 1 h.
- `GET /api/v1/domains/[uid]/function` returns the same object with snake_case keys.
  It returns 404 when dark, when the domain is unannotated, or when the schema is
  not synced.
  - A claim's `term.url` is either an external URL or a link to an ECOD page. ECOD
    links are host-relative and include the site's base path (`/ecod/compound/NAG`),
    so they resolve against the host the client called. The internal route keeps the
    bare app path (`/compound/NAG`), which `next/link` prefixes.

### Viewer (`public/viewer/index.html`)

- **`sites=A:57:reactant,A:102:interaction`**:
  - Each item is chain, author residue number with an optional insertion code, and
    an optional role key: `reactant`, `spectator`, `interaction`, `unknown` or
    `contact`.
  - The chain may be empty for predicted models (`:57:reactant`).
  - The residues are coloured over the view's own colouring, once that colouring
    has been applied. Colour only: no representation is added or removed.
- **Messages**, as `postMessage({ target: 'ecod-viewer', action, value })`:
  - `sites` sets the site layer; an empty list restores the base colouring.
  - `focusResidue` (`{ chain, resNum, insCode }`) focuses and highlights one residue.
  - On the domain page these come from the residue view in `FunctionNightingale.tsx`
    (or `FunctionTrack.tsx` as its fallback),
    relayed by `StructureViewer` through a window `ecod-viewer-command` event.
- **Outgoing message**: after each time the viewer applies its own colouring (load,
  theme change, Domain/Context switch), it posts
  `{ source: 'ecod-viewer', event: 'base-applied' }` to its parent's origin. That
  colouring replaces the site layer, so `StructureViewer` re-announces it as a window
  `ecod-viewer-ready` event and the component showing sites sends them again
  (`src/lib/viewer-sync.ts`). Sites are cleared when that component unmounts.
- **Not yet verified in a browser with WebGL.** Headless Firefox on leda has no
  WebGL, so the panel and track were checked by screenshot but Mol\* was not.

## 6. Refresh

After every ECOD release sync, re-run
`python -m sync.sync_function_to_prod` (dry run), then `--commit`, from `sfld_2026/web`.
- It re-resolves against the new `public.domain`.
- It swaps `ecod_function_web_next` in atomically.
- It keeps the old schema as `ecod_function_web_prev` until the next sync.
- Rollback is renaming the schemas back.
