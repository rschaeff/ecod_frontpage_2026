import { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { isFunctionAnnotationEnabled } from '@/lib/function-flags';
import { getFunctionOverview } from '@/lib/function-queries';
import { FUNCTION_PAPER, FUNCTION_ZENODO_DOI } from '@/lib/function-citation';
import {
  CONTACT_COLOR, FLAG_TEXT, LINK_TEXT, ROLE_COLOR, TIER_STYLE, TIER_TEXT,
} from '@/lib/function-display';

export const metadata: Metadata = {
  title: 'Functional annotation - ECOD',
  description: 'Residue-level functional annotation of ECOD domains: sources, evidence tiers, vocabulary and citation',
};

const A = 'text-blue-600 dark:text-blue-400 hover:underline';
const H2 = 'text-2xl font-semibold text-gray-900 dark:text-gray-100 mb-4';
const P = 'text-gray-600 dark:text-gray-400 mb-4';
const fmt = (n: number) => n.toLocaleString('en-US');

const ROLE_TEXT: Record<string, string> = {
  reactant: 'Takes part in the catalytic chemistry (M-CSA reactant, Swiss-Prot active site).',
  spectator: 'Required for catalysis without taking part in the chemistry, e.g. positioning a substrate (M-CSA spectator).',
  interaction: 'Binds a ligand, metal, carbohydrate or nucleic acid.',
  unknown: 'Mutated with a stated effect, but the source does not say what the residue does.',
};

function Term({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="py-2">
      <dt className="font-medium text-gray-900 dark:text-gray-100">{name}</dt>
      <dd className="text-gray-600 dark:text-gray-400">{children}</dd>
    </div>
  );
}

export default async function FunctionDocumentationPage() {
  // The flag is read per request, not at build time: the page must stay dark
  // on an instance whose environment says so, whatever it was built with.
  await connection();
  if (!isFunctionAnnotationEnabled()) notFound();

  let overview = null;
  try {
    overview = await getFunctionOverview();
  } catch (error) {
    console.error('Function overview failed:', error);
  }
  const pin = overview?.pinVersion ?? 'v295';
  const current = overview?.currentVersion;

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <nav className="text-sm text-gray-500 mb-2">
        <Link href="/documentation" className={A}>Documentation</Link> / Functional annotation
      </nav>
      <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2">Functional annotation</h1>
      <p className={P}>
        Domain pages show what is known about a domain&apos;s function: enzyme activities, catalytic and
        binding residues, mutagenesis, and contacts with metals, carbohydrates and nucleic acids seen in
        deposited structures. Every statement comes from a named source, is placed on the domain&apos;s own
        residues where the source gives a position, and keeps the source&apos;s own level of evidence.
      </p>

      <nav className="bg-gray-50 dark:bg-gray-800 rounded-lg p-5 mb-10 border border-gray-200 dark:border-gray-700">
        <ul className="space-y-1.5 text-sm">
          <li><a href="#versions" className={A}>Which ECOD release</a></li>
          <li><a href="#tiers" className={A}>Evidence tiers</a></li>
          <li><a href="#where" className={A}>Where an annotation applies</a></li>
          <li><a href="#roles" className={A}>Domain and residue roles</a></li>
          <li><a href="#flags" className={A}>F-group cautions</a></li>
          <li><a href="#numbering" className={A}>Residue numbering</a></li>
          <li><a href="#sources" className={A}>Sources, releases and licences</a></li>
          <li><a href="#access" className={A}>Programmatic access</a></li>
          <li><a href="#citation" className={A}>Citation</a></li>
        </ul>
      </nav>

      <section id="versions" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Which ECOD release</h2>
        <p className={P}>
          The annotation was computed against ECOD {pin}, the release used in the paper that describes
          it{current && current !== pin ? <>, and is shown on the current release, ECOD {current}</> : null}.
          Domains that are unchanged keep their annotation. Domains that are new in a later release were
          annotated by the same pipeline, with the same rules and source releases; their rows are not part
          of the published {pin} data set and are marked as such in the API.
        </p>
        {overview && (
          <p className={P}>
            {fmt(overview.annotatedDomains)} domains carry at least one annotation placed inside them
            {overview.builtAt ? <> (build {overview.buildId}, {overview.builtAt.slice(0, 10)})</> : null}.
          </p>
        )}
      </section>

      <section id="tiers" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Evidence tiers</h2>
        <p className={P}>
          Every annotation carries one tier. Tiers are never pooled: badges and counts report each one
          separately.
        </p>
        <dl className="divide-y divide-gray-100 dark:divide-gray-800">
          {(['curated', 'derived', 'automatic'] as const).map((t) => (
            <Term key={t} name="">
              <span className={`mr-2 rounded px-1.5 py-0.5 text-xs font-medium uppercase ${TIER_STYLE[t]}`}>{t}</span>
              {TIER_TEXT[t]}.
              {t === 'automatic' && ' These are collapsed on domain pages and left out of the residue track and the 3D view until switched on.'}
              {t === 'derived' && ' A contact in one crystal form is evidence of binding, not a measurement of function.'}
            </Term>
          ))}
        </dl>
      </section>

      <section id="where" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Where an annotation applies</h2>
        <p className={P}>
          Sources annotate proteins; ECOD classifies domains. Each annotation is tested against the
          domain&apos;s boundaries using the source&apos;s own unit: its sequence region, its residue, or the
          residue in contact.
        </p>
        <dl className="divide-y divide-gray-100 dark:divide-gray-800">
          {Object.entries(LINK_TEXT).map(([k, v]) => (
            <Term key={k} name={`“${v.label}”`}>{v.help}</Term>
          ))}
        </dl>
        <p className={`${P} mt-4`}>
          A <strong>negative</strong> annotation is the source stating that an activity is absent, for
          example a MEROPS non-peptidase homologue that has lost its catalytic residues. It is shown with
          the source&apos;s reason and is not the same as having no annotation.
        </p>
      </section>

      <section id="roles" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Domain and residue roles</h2>
        <p className={P}>
          Where the evidence allows, an annotation says what the domain does for it: <em>catalytic</em>
          {' '}(it holds the catalytic residues), <em>accessory</em> (it binds or supports without
          catalysing), or <em>unknown</em>. The role carries a confidence:
        </p>
        <dl className="divide-y divide-gray-100 dark:divide-gray-800 mb-6">
          <Term name="measured">
            The source places a residue with that role inside this domain: an M-CSA catalytic
            residue, or a Swiss-Prot active or binding site with experimental evidence.
          </Term>
          <Term name="inferred">
            The role follows from where the source&apos;s sequence unit lies, such as a MEROPS
            peptidase unit or an SFLD family match overlapping the domain, or from a contact in a
            structure. Every structure contact is inferred.
          </Term>
          <Term name="undecided">
            The evidence does not settle the role, as for an annotation that lies outside this domain.
          </Term>
        </dl>
        <p className={P}>
          &ldquo;Catalytic (measured)&rdquo; and &ldquo;catalytic (inferred)&rdquo; are separate badges. Residues are
          coloured by their own role:
        </p>
        <ul className="space-y-1 text-sm text-gray-600 dark:text-gray-400">
          {Object.entries(ROLE_TEXT).map(([r, text]) => (
            <li key={r} className="flex items-start gap-2">
              <span className="mt-1 inline-block h-3 w-3 shrink-0 rounded-sm" style={{ background: ROLE_COLOR[r] }} />
              <span><strong className="text-gray-900 dark:text-gray-100">{r}</strong>: {text}</span>
            </li>
          ))}
          <li className="flex items-start gap-2">
            <span className="mt-1 inline-block h-3 w-3 shrink-0 rounded-sm" style={{ background: ROLE_COLOR.none }} />
            <span><strong className="text-gray-900 dark:text-gray-100">no role</strong>: marked by the source without a stated role, e.g. SFLD residue annotations.</span>
          </li>
          <li className="flex items-start gap-2">
            <span className="mt-1 inline-block h-3 w-3 shrink-0 rounded-sm" style={{ background: CONTACT_COLOR }} />
            <span>
              <strong className="text-gray-900 dark:text-gray-100">contact</strong>: in contact with a metal,
              carbohydrate or nucleic acid in a deposited structure. Contacts are drawn as their own layer
              and never merged with curated residues.
            </span>
          </li>
        </ul>
      </section>

      <section id="flags" className="mb-12 scroll-mt-20">
        <h2 className={H2}>F-group cautions</h2>
        <p className={P}>
          Some F-groups are marked because membership alone does not tell you what a domain does. The mark
          appears on the F-group and on each of its domains.
        </p>
        <dl className="divide-y divide-gray-100 dark:divide-gray-800">
          {Object.entries(FLAG_TEXT).map(([k, text]) => (
            <Term key={k} name={text}>
              {k === 'activity_not_predictable'
                ? 'Curated active members and curated inactive homologues both reach this F-group through their own annotated units, so activity has to be read from the domain, not inferred from the group.'
                : 'Curated members of this F-group catalyse distinct reactions.'}
            </Term>
          ))}
        </dl>
        <p className={`${P} mt-4`}>
          F-groups numbered <code>X.Y.Z.0</code> hold domains not yet assigned to a family. They are not
          families, carry no caution, and no annotation is inferred from membership in them.
        </p>
      </section>

      <section id="numbering" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Residue numbering</h2>
        <p className={P}>
          Residues are shown in the numbering the structure viewer uses: the author numbering of the PDB
          entry (chain and residue number, as in <code>A:57</code>) for experimental structures, and UniProt
          numbering for predicted models. Each residue is checked against the amino acid the source states;
          where the structure differs, usually an engineered mutant, the residue is marked with an asterisk
          and both are given. A residue annotated on one structure of a protein is also shown on the
          protein&apos;s other structures, placed through each chain&apos;s UniProt mapping.
        </p>
      </section>

      <section id="sources" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Sources, releases and licences</h2>
        <p className={P}>
          Data from each source is used under its licence. Please credit the source as well as ECOD when you
          use its annotations.
        </p>
        {overview ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700 text-left text-xs text-gray-500">
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-3 font-medium">Release</th>
                  <th className="py-2 pr-3 font-medium">Licence</th>
                  <th className="py-2 pr-3 font-medium text-right">Curated</th>
                  <th className="py-2 pr-3 font-medium text-right">Derived</th>
                  <th className="py-2 font-medium text-right">Automatic</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800 text-gray-700 dark:text-gray-300">
                {/* Only sources that contribute: a registered source with no
                    annotations (swissprot_ec in the v295 publish) has nothing to credit. */}
                {overview.sources
                  .filter((s) => s.claims.curated + s.claims.derived + s.claims.automatic > 0)
                  .map((s) => (
                  <tr key={s.name} className="align-top">
                    <td className="py-2 pr-3">
                      {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer" className={A}>{s.displayName}</a> : s.displayName}
                      {s.attribution && <div className="text-xs text-gray-500">{s.attribution}</div>}
                    </td>
                    <td className="py-2 pr-3 text-xs">{s.version}</td>
                    <td className="py-2 pr-3 text-xs">
                      {s.licence}
                      {!s.redistributable && (
                        <div className="text-amber-700 dark:text-amber-400">redistribution terms not stated by the source</div>
                      )}
                    </td>
                    {(['curated', 'derived', 'automatic'] as const).map((t) => (
                      <td key={t} className="py-2 pr-3 text-right tabular-nums">{s.claims[t] ? fmt(s.claims[t]) : '–'}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-gray-500">Counts are annotations (one per source statement), not domains.</p>
          </div>
        ) : (
          <p className={P}>The source list is unavailable at the moment.</p>
        )}
        {overview?.sources.some((s) => s.name === 'sfld_archive') && (
          <p className={`${P} mt-4 text-sm`}>
            <strong>SFLD (UCSF archive).</strong> The Structure-Function Linkage Database&apos;s curated
            residue and family annotations come from the archive build held at UCSF (SFLD 4, content frozen
            April 2019), which carries curated residues that the current InterPro release of SFLD does not.
            Family assignments from the current InterPro release are listed separately as
            &ldquo;SFLD (via InterPro)&rdquo;.
          </p>
        )}
      </section>

      <section id="access" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Programmatic access</h2>
        <p className={P}>
          The annotation of one domain is available as JSON from{' '}
          <code className="text-sm">/api/v1/domains/&#123;uid&#125;/function</code>; see the{' '}
          <Link href="/documentation/api" className={A}>API reference</Link>. The full data set
          {FUNCTION_ZENODO_DOI ? <> is deposited at Zenodo (<a href={`https://doi.org/${FUNCTION_ZENODO_DOI}`} className={A}>{FUNCTION_ZENODO_DOI}</a>)</> : ' will be deposited at Zenodo with the paper'}.
        </p>
      </section>

      <section id="citation" className="mb-12 scroll-mt-20">
        <h2 className={H2}>Citation</h2>
        {FUNCTION_PAPER ? (
          <p className={P}>
            {FUNCTION_PAPER.citation}{' '}
            <a href={`https://doi.org/${FUNCTION_PAPER.doi}`} className={A}>doi:{FUNCTION_PAPER.doi}</a>
          </p>
        ) : (
          <p className={P}>The paper describing this annotation is in preparation; its citation will appear here.</p>
        )}
        <p className={P}>
          Please also cite ECOD (see <Link href="/documentation#citation" className={A}>citing ECOD</Link>) and
          the sources whose annotations you use.
        </p>
      </section>
    </div>
  );
}
