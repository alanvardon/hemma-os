/* data.ts — the fictional household of demo mode: Kim and Robin, who bought a
   house some years ago. Every person, amount and event is made up.

   Nothing here is a finished result. Net salaries come from the app's own tax
   calculation, interest from balance × rate × days, settlements from
   buildSettlement, and so on, and the tools share one set of facts: the salaries
   in Löner are the incomes of the budget, and the debt in Bolånekoll is the
   mortgage of the home-purchase scenarios. The dates follow today, so the demo
   never looks old. */
import { constantsFor, DEFAULT_INPUTS, lagfart, pantbrevCost, type Inputs } from '../calc'
import { createExampleCv } from '../cv-example'
import { addDaysISO, daysUntil, stockholmTodayISO } from '../date'
import { examplePlan } from '../husplanen/plan'
import { buildSubmission, defaultState, type BudgetState, type IncomeItem } from '../hushallsbudget'
import type { HouseItem } from '../huskalendern'
import { computeContracting, defaultInputs as konsultDefaults } from '../konsult'
import { defaultInputs as lonevaxlingDefaults } from '../lonevaxling'
import { buildSettlement, makeItem, monthLabel, type Item, type ItemDraft } from '../manadsavslut'
import { defaultSettings as mortgageDefaults, makeBank, makeLoanPart, makePayment, makeRatePeriod, type LoanPart, type Payment, type RatePeriod, type Valuation } from '../mortgage'
import { feeRates } from '../municipal-fees'
import { kommunTax } from '../municipal-tax'
import { defaultStudentLoanInputs } from '../studentloan'
import type { TaxFigures } from '../swedish-tax'
import { swedishFigures, type SwedishFigures } from '../yearly-figures'
import { DEMO_HOUSEHOLD, DEMO_PARTNER, DEMO_USER } from './people'
import type { Row, Tables } from './rows'

const PURCHASE_PRICE = 5_400_000
const HOME_VALUE = 5_850_000
/** Before tax, per month: before and after the latest raise. */
const GROSS = { a: [86_000, 90_000], b: [54_500, 56_000] } as const
const SALARY_MONTHS = 12
/** Child benefit is 1 250 kr a month and is paid half to each parent. */
const CHILD_BENEFIT = 625
const LOAN_MONTHS = 31
const KOMMUN = '0180' // Stockholm

const noon = (date: string) => `${date}T10:00:00.000Z`
const days = (date: string, n: number) => addDaysISO(date, n) ?? date
/** The month `n` months from the month of `date`, as YYYY-MM. */
function monthFrom(date: string, n: number): string {
  const [year, month] = date.split('-').map(Number)
  const at = year * 12 + month - 1 + n
  return `${Math.floor(at / 12)}-${String(at % 12 + 1).padStart(2, '0')}`
}
const monthEnd = (month: string) => days(`${monthFrom(`${month}-01`, 1)}-01`, -1)
const ore = (kr: number) => Math.round(kr * 100) / 100
const id = (kind: string, n: number) => `demo-${kind}-${String(n).padStart(4, '0')}`

/** Net salary per month in whole kronor, by the same calculation as Konsultkalkyl. */
export function netMonthly(grossMonthly: number, municipalTaxPct: number, figures: TaxFigures): number {
  return Math.round(computeContracting({ grossSalaryMonthly: grossMonthly, lonevaxlingMonthly: 0, municipalTaxPct }, figures).netSalary / 12)
}

function salaries(today: string, net: (gross: number) => number) {
  const months = Array.from({ length: SALARY_MONTHS }, (_, i) => monthFrom(today, i - SALARY_MONTHS))
  // The raise came half a year ago.
  const raised = (i: number) => i >= SALARY_MONTHS / 2 ? 1 : 0
  const incomes = (slot: 'a' | 'b', i: number): IncomeItem[] => [
    // Robin was home with a sick child for part of one month.
    { label: 'Lön', amount: net(GROSS[slot][raised(i)] - (slot === 'b' && i === 8 ? 3_800 : 0)) },
    { label: 'Barnbidrag', amount: CHILD_BENEFIT },
  ]
  const submissions = months.map((month, i) => ({
    id: id('salary', i), created_at: noon(`${month}-25`), updated_at: noon(`${month}-25`),
    ...buildSubmission({
      month, incomesA: incomes('a', i), incomesB: incomes('b', i), personAName: DEMO_USER.name, personBName: DEMO_PARTNER.name,
      note: i === 8 ? 'Vård av barn två dagar' : undefined,
    }),
  }))
  const confirmations = submissions.map((row, i) => {
    const confirmed = i < submissions.length - 1 // the latest one waits for Kim
    return {
      submission_id: row.id, requested_at: row.created_at,
      confirmed_at: confirmed ? noon(`${row.month}-26`) : null, confirmed_from: confirmed ? row.transfer_from : null,
      confirmed_amount: confirmed ? row.transfer_amount : null, confirmed_via: confirmed ? 'app' : null,
    }
  })
  // This month Robin is done and Kim is not.
  const draft = {
    month: monthFrom(today, 0), slot: 'b', income_items: incomes('b', SALARY_MONTHS), note: null,
    submitted_via: 'email', updated_at: noon(today),
  }
  return { submissions, confirmations, draft }
}

/** Listed variable rates, newest last; each applies for three months. */
const VARIABLE_RATES = [4.62, 4.49, 4.21, 3.92, 3.64, 3.41, 3.22, 3.08, 2.97, 2.89, 2.84, 2.79]

function mortgage(today: string) {
  // The last charge is on the last month end before today.
  const lastMonth = monthFrom(today, -1)
  const start = monthEnd(monthFrom(`${lastMonth}-01`, -LOAN_MONTHS))
  const created_at = noon(start)
  const chargeDates = Array.from({ length: LOAN_MONTHS }, (_, i) => monthEnd(monthFrom(start, i + 1)))
  const mortgageId = id('mortgage', 1)
  const loans = [
    { amount: 1_600_000, monthly: 2_700, label: 'Lån 1', number: '1000 00 001', fixed: true },
    { amount: 1_600_000, monthly: 2_650, label: 'Lån 2', number: '1000 00 002', fixed: false },
    { amount: 850_000, monthly: 1_400, label: 'Lån 3', number: '1000 00 003', fixed: false },
  ]
  const parts: LoanPart[] = loans.map((loan, i) => ({
    id: id('part', i + 1), created_at,
    ...makeLoanPart({
      label: loan.label, loan_number: loan.number, start_balance: loan.amount, start_date: start, mortgage_id: mortgageId,
      original_balance: loan.amount, original_date: start,
      planned_amortization: loan.monthly, planned_amortization_start: start,
    }),
  }))
  const periods: RatePeriod[] = parts.flatMap((part, p) => {
    if (loans[p].fixed) {
      return [{ id: id(`rate-${p}`, 0), created_at, ...makeRatePeriod({ loan_part_id: part.id, start_date: start, end_date: monthEnd(monthFrom(start, 36)), rate: 3.89, rate_type: 'bunden' }) }]
    }
    const starts = Array.from({ length: Math.ceil((LOAN_MONTHS + 1) / 3) }, (_, i) => i === 0 ? start : `${monthFrom(start, i * 3 + 1)}-01`)
    return starts.map((from, i) => ({
      id: id(`rate-${p}`, i), created_at: noon(from),
      ...makeRatePeriod({
        loan_part_id: part.id, start_date: from, end_date: starts[i + 1] ? days(starts[i + 1], -1) : null,
        rate: VARIABLE_RATES[i], rate_type: 'rörlig',
      }),
    }))
  })
  const debt = loans.reduce((sum, loan) => sum + loan.amount, 0)
  const downPayments: Payment[] = (['a', 'b'] as const).map((owner, i) => ({
    id: id('deposit', i), created_at,
    ...makePayment({ kind: 'down_payment', date: start, description: 'Kontantinsats', amount: (PURCHASE_PRICE - debt) / 2, paid_by: owner }),
    mortgage_id: mortgageId,
  }))
  const charges: Payment[] = parts.flatMap((part, p) => {
    let balance = loans[p].amount
    return chargeDates.flatMap((date, i) => {
      const from = i ? chargeDates[i - 1] : start
      const rate = periods.findLast((r) => r.loan_part_id === part.id && r.start_date <= date)?.rate ?? 0
      const interest = ore(balance * rate / 100 * (daysUntil(date, from) ?? 0) / 365)
      balance -= loans[p].monthly
      const row = (kind: 'interest' | 'amortization', description: string, amount: number, balance_after: number | null) => ({
        id: id(`${kind}-${p}`, i), created_at: noon(date),
        ...makePayment({ loan_part_id: part.id, date, kind, description, amount, balance_after, paid_by: 'joint', source: 'import' }),
        mortgage_id: mortgageId,
      })
      return [row('interest', 'Ränta', interest, null), row('amortization', 'Amortering', loans[p].monthly, balance)]
    })
  })
  const valuations: Valuation[] = [
    { date: start, value: PURCHASE_PRICE, note: 'Köpeskilling', is_purchase: true },
    { date: monthEnd(monthFrom(start, 13)), value: 5_520_000, note: 'Värdering på nätet' },
    { date: monthEnd(monthFrom(start, 29)), value: HOME_VALUE, note: 'Mäklarens värdering' },
  ].map((row, i) => ({ id: id('value', i), created_at: noon(row.date), is_purchase: false, ...row }))

  return {
    balance: debt - LOAN_MONTHS * loans.reduce((sum, loan) => sum + loan.monthly, 0),
    tables: {
      mortgage_banks: [{
        id: id('bank', 1), created_at,
        ...makeBank({
          label: 'Exempelbanken', year_basis: 365, year_basis_source: 'declared', billing: 'month-end', billing_source: 'declared',
          charge_basis: 'days', charge_basis_source: 'declared',
        }),
      }],
      mortgages: [{
        id: mortgageId, created_at, bank_id: id('bank', 1), label: 'Bolån', start_date: start, archived: false, end_date: null,
        income_surcharge: false,
      }],
      mortgage_loan_parts: parts, mortgage_rate_periods: periods, mortgage_payments: [...downPayments, ...charges],
      mortgage_valuations: valuations, mortgage_contributions: [], mortgage_bank_catalog: [],
    },
  }
}

/** What a normal month holds: day, text, amount, who paid, and how it is shared. */
const PURCHASES: ({ day: number } & Pick<ItemDraft, 'description' | 'enter_amount' | 'fronted_by' | 'split' | 'personal_items'>)[] = [
  { day: 2, description: 'ICA Maxi', enter_amount: 1_486.5, fronted_by: 'a' },
  { day: 4, description: 'Apoteket', enter_amount: 239, fronted_by: 'b' },
  { day: 6, description: 'Coop', enter_amount: 842.9, fronted_by: 'b' },
  { day: 9, description: 'Bauhaus', enter_amount: 1_295, fronted_by: 'a', personal_items: [{ person: 'a', amount: 295, note: 'Arbetshandskar' }] },
  { day: 12, description: 'Willys', enter_amount: 1_127.35, fronted_by: 'a' },
  { day: 15, description: 'Biobiljetter', enter_amount: 420, fronted_by: 'b' },
  { day: 17, description: 'Systembolaget', enter_amount: 389, fronted_by: 'b' },
  { day: 20, description: 'Presentkort till Robins syster', enter_amount: 500, fronted_by: 'a', split: false },
  { day: 23, description: 'ICA Maxi', enter_amount: 1_612.75, fronted_by: 'a' },
  { day: 26, description: 'Restaurang Lyktan', enter_amount: 1_085, fronted_by: 'b' },
]

function monthEndTables(today: string) {
  const items: Item[] = []
  const payments: Row[] = []
  for (let back = 4; back >= 0; back--) {
    const month = monthFrom(today, -back)
    const open = back === 0
    const rows: Item[] = PURCHASES.slice(0, open ? 4 : undefined).map((purchase, i) => {
      const { day, ...draft } = purchase
      const wanted = `${month}-${String(day).padStart(2, '0')}`
      const date = wanted > today ? today : wanted
      // Groceries are not the same every month.
      const amount = ore(Number(draft.enter_amount) * (draft.split === false ? 1 : 1 + ((back * 7 + i * 3) % 5 - 2) * 0.04))
      return { id: id(`item-${4 - back}`, i), created_at: noon(date), ...makeItem({ ...draft, enter_amount: amount, date_purchased: date }) }
    })
    if (!open) {
      const paid = { id: id('settlement', 4 - back), created_at: noon(`${monthFrom(`${month}-01`, 1)}-01`), ...buildSettlement(rows, { period_label: monthLabel(month) }) }
      payments.push(paid)
      for (const row of rows) Object.assign(row, { paid: true, payment_id: paid.id })
    }
    items.push(...rows)
  }
  const account = {
    id: 'de300000-0000-4000-8000-0000000000c1', user_id: DEMO_USER.id, household_id: DEMO_HOUSEHOLD, display_name: 'Kims kort',
    masked_identifier: '•••• 1234', currency: 'SEK', fronted_by: 'a', synced_through: today, last_sync_at: new Date().toISOString(),
    last_sync_error: null, aspsp_name: 'Exempelbanken', aspsp_country: 'SE', consent_valid_until: noon(days(today, 130)),
    created_at: noon(days(today, -50)),
  }
  const inbox = ([
    ['Hemköp', 647.2, 1], ['SL', 1_060, 1], ['Clas Ohlson', 349, 2], ['Lekia', 278, 2], ['Pressbyrån', 62, 3],
  ] as const).map(([description, charge, ago], i) => {
    const date = days(today, -ago)
    return {
      id: `de300000-0000-4000-8000-00000000d00${i}`, account_id: account.id, user_id: DEMO_USER.id, date_purchased: date, description, charge,
      state: 'new', decided_at: null, created_at: noon(date),
    }
  })
  const transferred = payments.filter((one) => one.from_person && Number(one.amount) > 0).map((one) => ({
    payment_id: one.id, requested_at: one.created_at, confirmed_at: one.created_at, confirmed_from: one.from_person, confirmed_amount: one.amount, confirmed_via: 'app',
  }))
  return { monthend_items: items as unknown as Row[], monthend_payments: payments, monthend_transfer_confirmations: transferred, bank_accounts: [account], bank_inbox: inbox }
}

function budget(incomes: { a: number; b: number }, propertyTaxMonthly: number): BudgetState {
  let n = 0
  const row = (label: string, amount: number, owner: 'a' | 'b' | 'joint', category?: string) => ({ id: `r${++n}`, label, amount, owner, ...(category && { category }) })
  // The mortgage is not here: the budget gets it from Bolånekoll.
  return {
    ...defaultState(),
    people: [DEMO_USER.name, DEMO_PARTNER.name],
    incomes: [
      row('Lön', incomes.a, 'a'), row('Barnbidrag', CHILD_BENEFIT, 'a'),
      row('Lön', incomes.b, 'b'), row('Barnbidrag', CHILD_BENEFIT, 'b'),
    ],
    costs: [
      row('El och värme', 1_950, 'joint', 'c-boende'), row('Vatten, avlopp och sopor', 780, 'joint', 'c-boende'),
      row('Fastighetsavgift', propertyTaxMonthly, 'joint', 'c-boende'),
      row('Matvaror och hushåll', 9_800, 'joint', 'c-hushall'), row('Restaurang och hämtmat', 2_200, 'joint', 'c-hushall'),
      row('Billeasing', 3_700, 'joint', 'c-transport'), row('Laddning, parkering och SL', 2_100, 'joint', 'c-transport'),
      row('Försäkringar (hem, bil, barn)', 1_450, 'joint', 'c-forsakring'), row('Förskola och aktiviteter', 2_400, 'joint', 'c-forsakring'),
      row('Bredband och streaming', 640, 'joint', 'c-ovrigt'), row('Kläder, hälsa och presenter', 1_800, 'joint', 'c-ovrigt'),
      row('Mobil', 299, 'a'), row('Gym', 449, 'a'), row('Fritid', 1_200, 'a'),
      row('Mobil', 249, 'b'), row('Körsång', 350, 'b'), row('Fritid', 1_200, 'b'),
    ],
    savings: [
      row('Fonder', 9_000, 'a'), row('Buffert', 4_000, 'a'),
      row('Fonder', 6_000, 'b'), row('Buffert', 3_000, 'b'),
    ],
    seq: n,
  }
}

function houseItems(today: string): HouseItem[] {
  const log = (title: string, category: string, ago: number, cost: number | null, vendor: string | null, interval_years: number | null, notes: string | null = null) =>
    ({ type: 'log' as const, title, category, date: days(today, -ago), cost, vendor, interval_years, remind_days: 60, notes })
  const ahead = (title: string, category: string, inDays: number, cost: number | null, vendor: string | null, notes: string | null = null) =>
    ({ type: 'contract' as const, title, category, date: days(today, inDays), cost, vendor, interval_years: null, remind_days: 60, notes })
  return [
    log('Rensat hängrännor', 'underhåll', 330, 0, null, 1),
    log('Service av värmepump', 'underhåll', 510, 2_890, 'Exempel Värme AB', 2, 'Filtret är bytt.'),
    log('Sotning och brandskyddskontroll', 'besiktning', 700, 1_340, 'Sotaren i Exempelstad', 3),
    log('Målat altanen', 'underhåll', 190, 1_750, null, 3, 'Två strykningar.'),
    log('Bytt diskmaskin', 'övrigt', 95, 7_990, 'Vitvarubutiken', null),
    log('Överlåtelsebesiktning', 'besiktning', 920, 9_500, 'Exempel Besiktning', null),
    ahead('Elavtal', 'avtal', 45, null, 'Exempel Energi', 'Bundet pris. Jämför innan det förnyas.'),
    ahead('Hemförsäkring', 'avtal', 210, 5_280, 'Exempelförsäkringar'),
    ahead('Garanti på värmepumpen', 'avtal', 400, null, 'Exempel Värme AB'),
    ahead('Olja in dörrarna', 'underhåll', 25, 300, null),
  ].map((item, i) => ({ id: id('house', i), created_at: noon(days(today, -30)), ...item }))
}

function scenarios(today: string, balance: number, grossYearly: number, figures: SwedishFigures, rate: number, drift: number) {
  const constants = constantsFor(figures)
  const sale: Inputs = {
    ...DEFAULT_INPUTS,
    salePrice: HOME_VALUE, currentMortgage: balance, agentCost: 110_000, movingCost: 25_000, currentTerm: 47, currentAmortRate: 2,
    purchasePrice: PURCHASE_PRICE, purchaseCosts: lagfart(PURCHASE_PRICE) + pantbrevCost(PURCHASE_PRICE * 0.75, 2_500_000), improvements: 60_000,
    propertyTax: figures.fastighetsavgiftCap, driftkostnad: drift, interestRateA: rate, interestRateB: 3.24,
    bankAName: 'Exempelbanken', bankBName: 'Andra banken', ranteavdrag: true, grossAnnualIncome: grossYearly,
  }
  return [
    { name: 'Villa vid sjön', ago: 6, inputs: { ...sale, newPrice: 7_400_000, deposit: 1_700_000, existingPantbrev: 3_900_000 } },
    { name: 'Radhus nära skolan', ago: 13, inputs: { ...sale, newPrice: 6_300_000, deposit: 1_700_000, existingPantbrev: 3_200_000 } },
  ].map(({ name, ago, inputs }, i) => ({ id: id('scenario', i), name, saved_at: noon(days(today, -ago)), inputs, constants }))
}

export function buildDemoData(now: Date): Tables {
  const today = stockholmTodayISO(now)
  const year = Number(today.slice(0, 4))
  const { figures } = swedishFigures(year)
  const municipal = kommunTax(KOMMUN, year)
  if (!municipal) throw new Error('No municipal tax for the demo')
  const net = (gross: number) => netMonthly(gross, municipal.ratePct, { ...figures, ...feeRates({ kommun: KOMMUN }, year) })
  const [grossA, grossB] = [GROSS.a[1], GROSS.b[1]]
  const grossYearly = (grossA + grossB) * 12

  const pay = salaries(today, net)
  const home = mortgage(today)
  const drift = [
    { id: 'demo-drift-1', label: 'El och värme', amount: 1_950 },
    { id: 'demo-drift-2', label: 'Vatten, avlopp och sopor', amount: 780 },
    { id: 'demo-drift-3', label: 'Hemförsäkring', amount: 440 },
  ]
  const { id: cvId, revision: _revision, ...cv } = createExampleCv()

  const tools: Record<string, unknown> = {
    'bolanekoll-settings': {
      ...mortgageDefaults(), property_name: 'Exempelvägen 1', owner_a_name: DEMO_USER.name, owner_b_name: DEMO_PARTNER.name,
      household_income_yearly: grossYearly,
    },
    'manadsavslut-settings': { person_a_name: DEMO_USER.name, person_b_name: DEMO_PARTNER.name, currency: 'SEK', default_split: true },
    hushallsbudget: budget({ a: net(grossA), b: net(grossB) }, Math.round(figures.fastighetsavgiftCap / 12)),
    konsultkalkyl: { ...konsultDefaults(figures), rate: 1_050, kommun: KOMMUN, municipalTaxPct: municipal.ratePct },
    lonevaxling: { ...lonevaxlingDefaults(), grossSalaryMonthly: grossA, sacrificeMonthly: 3_500, kommun: KOMMUN, municipalTaxPct: municipal.ratePct },
    studentloan: { ...defaultStudentLoanInputs(today), balance_gbp: 14_200, income_sek: grossA * 12 },
    'bostadskalkyl-global-constants': constantsFor(figures),
    'bostadskalkyl-drift-items': drift,
    'bostadskalkyl-savings-items': [
      { id: 'demo-savings-1', label: 'Fonder', amount: 15_000 }, { id: 'demo-savings-2', label: 'Buffert', amount: 7_000 },
    ],
  }

  const tables = {
    households: [{ id: DEMO_HOUSEHOLD }],
    household_members: [DEMO_USER, DEMO_PARTNER].map((person, i) => ({
      user_id: person.id, role: i ? 'member' : 'owner', email: person.email, display_name: person.name, profile_name: person.name,
    })),
    household_people: [{ id: DEMO_USER.person, slot: 'a', assigned_email: DEMO_USER.email }, { id: DEMO_PARTNER.person, slot: 'b', assigned_email: DEMO_PARTNER.email }],
    household_invites: [],
    tool_state: Object.entries(tools).map(([tool, data]) => ({ tool, data })),
    salary_submissions: pay.submissions,
    salary_submission_drafts: [pay.draft],
    salary_transfer_confirmations: pay.confirmations,
    ...home.tables,
    ...monthEndTables(today),
    scenarios: scenarios(today, home.balance, grossYearly, figures, VARIABLE_RATES[10], drift.reduce((sum, row) => sum + row.amount, 0)),
    house_items: houseItems(today),
    attic_plans: [{ id: id('plan', 1), name: 'Vinden', schema_version: 2, plan: examplePlan(), created_at: noon(days(today, -40)) }],
    cv_documents: [{ id: cvId, owner_id: DEMO_USER.id, updated_at: noon(days(today, -9)), payload: cv }],
    cv_themes: [],
  }
  // Like the database: every row has a revision. Copied, so no change reaches the examples of the app.
  return Object.fromEntries(Object.entries(structuredClone(tables) as unknown as Tables)
    .map(([name, rows]) => [name, rows.map((row) => ({ revision: 1, ...row }))]))
}
