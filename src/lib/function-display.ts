// Display vocabulary for the functional-annotation layer, shared by the server
// card and the client panel. Keep in step with docs/FUNCTION_ANNOTATION_CONTRACT.md.

export const TIER_STYLE: Record<string, string> = {
  curated: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  derived: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300',
  automatic: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
};

export const TIER_TEXT: Record<string, string> = {
  curated: 'Curated by the source resource for this protein',
  derived: 'Computed by ECOD from the deposited structure',
  automatic: "Assigned by the source resource's automatic pipeline, not curated",
};

export const LINK_TEXT: Record<string, { label: string; help: string }> = {
  unit_backed: {
    label: 'this domain',
    help: "The annotated unit (the source's own sequence region, residue or contact) lies in this domain.",
  },
  out_of_domain: {
    label: 'elsewhere',
    help: 'Annotated on this protein, but the annotated unit lies outside this domain.',
  },
  accession_only: {
    label: 'protein only',
    help: 'Annotated on this protein without a position, so it cannot be placed in a domain.',
  },
  untested: {
    label: 'untested',
    help: "The annotated unit could not be tested against this domain's boundaries. This is not a negative.",
  },
};

export const FLAG_TEXT: Record<string, string> = {
  activity_not_predictable: 'Membership in this F-group does not imply activity.',
  functionally_heterogeneous: 'This F-group holds families with distinct reactions.',
};

/** What a claim is, when it has no term of its own. */
export const CLAIM_TYPE_LABEL: Record<string, string> = {
  perturbation: 'Mutagenesis',
  site: 'Active site',
  binding: 'Binding site',
  activity: 'Activity',
  membership: 'Family membership',
  contact: 'Structure contact',
};

/** Colour per residue role. Contacts and curated residues are separate layers. */
export const ROLE_COLOR: Record<string, string> = {
  reactant: '#dc2626',      // catalytic chemistry
  spectator: '#f59e0b',
  interaction: '#2563eb',   // binding / contact
  unknown: '#7c3aed',       // e.g. mutagenesis: mutated, effect stated, role not
  none: '#6b7280',
};

/** Structure-derived contacts: one colour, distinct from every curated role. */
export const CONTACT_COLOR = '#0d9488';

/** When one position carries several roles, the strip shows the strongest. */
export const ROLE_PRIORITY: Record<string, number> = {
  none: 0, unknown: 1, interaction: 2, spectator: 3, reactant: 4,
};

export function roleLabel(role: string | null, confidence: string | null): string | null {
  if (!role || role === 'unknown') return null;
  if (!confidence || confidence === 'undecided') return role;
  return `${role} (${confidence})`;
}

/** Order in which sources are listed: curated resources, then derived contacts. */
const SOURCE_ORDER = [
  'mcsa', 'swissprot_ec', 'swissprot_act_site', 'swissprot_binding', 'swissprot_mutagen',
  'merops', 'sfld_interpro', 'sfld_archive',
  'pdb_metal_contacts', 'pdb_nucleic_contacts', 'pdb_carbohydrate_contacts',
];

export function sourceRank(name: string): number {
  const i = SOURCE_ORDER.indexOf(name);
  return i < 0 ? SOURCE_ORDER.length : i;
}
