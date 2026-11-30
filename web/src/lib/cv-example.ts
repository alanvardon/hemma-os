import { CV_SCHEMA_VERSION, NAVY_GOLD, type CvDocument, type CvRichText, type CvRole } from './cv'

function exampleRole(id: string, title: string, location: string, dates: string, bullets: (string | CvRichText)[]): CvRole {
  return {
    id,
    title,
    location,
    dates,
    bullets: bullets.map((text, index) => ({
      id: `${id}-bullet-${index + 1}`,
      text: typeof text === 'string' ? [{ text }] : text,
      hidden: false,
    })),
  }
}

/** Fictional data for previewing the timeline layout and practising edits. */
export function createExampleCv(id = '0c69113e-fe1c-4fce-80f3-dbf1c3c40b0d'): CvDocument {
  return {
    schemaVersion: CV_SCHEMA_VERSION,
    revision: 0,
    id,
    title: 'Exempel-CV',
    kind: 'master',
    header: { name: 'Jamie Holm', title: 'Staff Software Engineer' },
    theme: structuredClone(NAVY_GOLD),
    layout: { zoom: 1 },
    sections: [
      {
        id: 'profile',
        kind: 'profile',
        column: 'main',
        heading: 'Profile',
        paragraphs: [{
          id: 'profile-intro',
          text: [
            { text: 'Software engineer with a background in operational analytics', bold: true },
            { text: ' and experience building dependable tools for logistics teams. I like making complex systems easier to work with, from the first conversations with operators to the dashboards that keep a service healthy. I also mentor engineers, lead design reviews, and help teams plan migrations in small, testable steps.' },
          ],
        }],
      },
      {
        id: 'contacts',
        kind: 'contacts',
        column: 'sidebar',
        heading: 'Contact',
        contacts: [
          { id: 'contact-email', kind: 'email', text: 'jamie@holm.example', href: 'mailto:jamie@holm.example' },
          { id: 'contact-phone', kind: 'phone', text: '+1 202 555 0147', href: 'tel:+12025550147' },
          { id: 'contact-linkedin', kind: 'linkedin', text: 'LinkedIn profile', href: 'https://linkedin.example/in/jamie-holm' },
          { id: 'contact-location', kind: 'location', text: 'Uppsala, Sweden' },
        ],
      },
      {
        id: 'engineering',
        kind: 'skills',
        column: 'sidebar',
        heading: 'Engineering',
        entries: [{
          id: 'engineering-tools',
          heading: '',
          text: [{ text: 'Service design\nTypeScript & React\nGo & PostgreSQL\nGoogle Cloud\nTracing & metrics' }],
        }],
      },
      {
        id: 'analytics',
        kind: 'skills',
        column: 'sidebar',
        heading: 'Analytics',
        entries: [{
          id: 'analytics-tools',
          heading: '',
          text: [{ text: 'Data modelling\nReporting workflows\nForecast design\nOperational metrics' }],
        }],
      },
      {
        id: 'education',
        kind: 'education',
        column: 'sidebar',
        heading: 'Education',
        entries: [{
          id: 'degree',
          heading: 'BSc in Computer Science',
          organization: 'North Quay Institute',
          location: 'Uppsala, Sweden',
          dates: '2008–2011',
          text: [],
        }],
      },
      {
        id: 'engineering-experience',
        kind: 'experience',
        column: 'main',
        heading: 'Engineering experience',
        employers: [{
          id: 'tern-harbor',
          name: 'Tern Harbor Labs',
          roles: [
            exampleRole('staff-engineer', 'Staff Software Engineer', 'Uppsala, Sweden', 'Jan 2022 – Present', [
              [
                { text: 'Led technical planning for the routing platform', bold: true },
                { text: ', coordinating engineers across three teams. Set migration milestones, ran open design reviews and paired with team leads on rollout decisions during seasonal traffic peaks.' },
              ],
              'Designed an event stream for shipment handoffs so dispatch tools could read a shared record of arrival times, inventory changes and carrier acknowledgements. Added replay support and worked with operations to build a safe recovery process.',
              'Defined latency and availability targets with product and support, then built dashboards that connected those targets to queue health. Used them to find retry storms and tune the worker limits without delaying new orders.',
              'Redesigned alert routing around service ownership, replacing duplicate pages with a smaller set of actionable alerts. Added runbooks, a regular practice session and a handover checklist for engineers joining the on-call rotation.',
              'Led a phased migration from a nightly schedule export to an API. Partner pilots ran both paths together, with automatic reconciliation that gave operators time to resolve discrepancies before the older export retired.',
              'Built a small simulation harness for busier routes and helped fulfilment teams test assignment rules on a week of fictional traffic. Shared the findings in engineering reviews so later teams could rerun the same scenarios.',
              [
                { text: 'Maintained the ' },
                { text: 'integration guide', href: 'https://docs.tern-harbor.example/routing' },
                { text: ' and mentored engineers through their first service releases, with pairing on rollout plans, telemetry and incident review.' },
              ],
            ]),
            exampleRole('senior-engineer', 'Senior Software Engineer', 'Uppsala, Sweden', 'Feb 2018 – Dec 2021', [
              'Built a dispatch API that coordinated time windows across several depots. Worked with the planning team on regional calendars and driver breaks, and shipped changes with dashboards that showed rejection reasons to support and operations.',
              'Replaced manual carrier status imports with a scheduled feed and reviewed failure cases with the depot teams.',
              'Designed a read model for depot workload, separating updates from queries so operators could see busy routes without waiting for a nightly rollup. Added audit views and a clear reconciliation workflow to help support investigate unmatched events.',
              'Introduced a shared test fixture for carrier manifests, covering late arrival and duplicate references before release.',
              'Set up structured logging and traces for dispatch changes across the web app, workers and partner callbacks.',
              'Ran practical workshops on PostgreSQL query plans and wrote examples for diagnosing common reporting bottlenecks.',
            ]),
          ],
        }],
      },
      {
        id: 'analytics-experience',
        kind: 'experience',
        column: 'main',
        heading: 'Business intelligence & analytics',
        pageBreakBefore: true,
        employers: [
          {
            id: 'juniper-circuit',
            name: 'Juniper Circuit Studio',
            roles: [exampleRole('bi-lead', 'Business Intelligence Lead', 'Västerås, Sweden', 'May 2015 – Jan 2018', [
              'Built a warehouse for support and fulfilment events so teams could compare their results across product lines and investigate exceptions without exporting reports.',
              'Introduced shared definitions for lead time and cancellation, with monthly sessions to review exceptions and update the catalogue.',
              'Delivered a planning workbook and a weekly review with regional managers. Wired the workbook to validated metrics and recorded the assumptions behind demand changes so teams could trace projections.',
              'Coached analysts on SQL reviews and reporting handover. Added baseline tests and a scorecard freshness check to help teams notice broken or late scheduler runs before the weekly review.',
            ])],
          },
          {
            id: 'iris-canal',
            name: 'Iris Canal Digital',
            roles: [exampleRole('reporting-analyst', 'Reporting Analyst', 'Örebro, Sweden', 'Jul 2013 – Apr 2015', [
              'Automated recurring subscription reports and reduced time spent reconciling month-end numbers.',
              'Built a self-service reporting catalogue with field descriptions and sample queries for product managers.',
              'Created a funnel report for the service desk and investigated the impact of duplicate requests and cancelled appointments.',
            ])],
          },
          {
            id: 'silver-dune',
            name: 'Silver Dune Systems',
            roles: [exampleRole('data-analyst', 'Data Analyst', 'Örebro, Sweden', 'Aug 2011 – Jun 2013', [
              'Prepared usage summaries for the product and implementation teams.',
              'Cleaned up inconsistent account keys and built a repeatable reconciliation flow for customer exports.',
              'Introduced comparative reporting for customer onboarding cohorts and reviewed the definitions with account leads.',
              'Documented the monthly reporting process for the next analyst.',
            ])],
          },
        ],
      },
      {
        id: 'earlier-experience',
        kind: 'earlier',
        column: 'sidebar',
        heading: 'Earlier experience',
        pageBreakBefore: true,
        entries: [
          { id: 'research-assistant', heading: 'Research Assistant', organization: 'North Quay Institute', location: 'Uppsala, Sweden', dates: '2010–2011', text: [] },
          { id: 'support-specialist', heading: 'Support Specialist', organization: 'Amber Orchard Works', location: 'Uppsala, Sweden', dates: '2009–2010', text: [] },
          { id: 'student-developer', heading: 'Student Developer', organization: 'Driftwood Map Studio', location: 'Uppsala, Sweden', dates: '2008–2009', text: [] },
          { id: 'studio-assistant', heading: 'Studio Assistant', organization: 'Maple Beacon Collective', location: 'Gävle, Sweden', dates: '2007–2008', text: [] },
        ],
      },
    ],
  }
}
