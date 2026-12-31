// Financial / statutory / housing glossary (plan 155). One table so the same
// Swedish term is never translated two ways across tools. English renders the
// Swedish statutory term in brackets — "Amortisation (amortering)" — so the
// owner can still match it to bank statements and Skatteverket. Every term the
// per-tool translation sweeps (plans 156–159) meet is added HERE, not inline.
//
// Wording is semantic (AGENTS.md): the observed / estimate / forecast /
// hypothetical / synced labels get explicit entries so the distinction between
// them survives translation.

export interface Term { sv: string; en: string }

export const TERMS = {
  // Mortgages and housing
  amortering: { sv: 'Amortering', en: 'Amortisation (amortering)' },
  amorteringskrav: { sv: 'Amorteringskrav', en: 'Amortisation requirement (amorteringskrav)' },
  ranteavdrag: { sv: 'Ränteavdrag', en: 'Interest deduction (ränteavdrag)' },
  kontantinsats: { sv: 'Kontantinsats', en: 'Down payment (kontantinsats)' },
  bolanetak: { sv: 'Bolånetak', en: 'Mortgage cap (bolånetak)' },
  lagfart: { sv: 'Lagfart', en: 'Stamp duty (lagfart)' },
  pantbrev: { sv: 'Pantbrev', en: 'Mortgage deed (pantbrev)' },
  fastighetsavgift: { sv: 'Fastighetsavgift', en: 'Property fee (fastighetsavgift)' },
  driftkostnad: { sv: 'Driftkostnad', en: 'Running costs (driftkostnad)' },
  smahus: { sv: 'Småhus', en: 'Detached house (småhus)' },
  belaningsgrad: { sv: 'Belåningsgrad', en: 'Loan-to-value (belåningsgrad)' },
  styrranta: { sv: 'Styrränta', en: 'Policy rate (styrränta)' },
  // Tax and savings
  // Deferred tax on the gain from a home sale, and a bostadsrätt's capital
  // contributions, which count like improvements (plan 208).
  uppskov: { sv: 'Uppskov', en: 'Deferral (uppskov)' },
  kapitaltillskott: { sv: 'Kapitaltillskott', en: 'Capital contributions (kapitaltillskott)' },
  isk: { sv: 'ISK', en: 'Investment savings account (ISK)' },
  skatteverket: { sv: 'Skatteverket', en: 'Swedish Tax Agency (Skatteverket)' },
  // Value provenance — keep these distinct in every language.
  observed: { sv: 'Observerat', en: 'Observed' },
  estimate: { sv: 'Uppskattning', en: 'Estimate' },
  forecast: { sv: 'Prognos', en: 'Forecast' },
  hypothetical: { sv: 'Hypotetiskt', en: 'Hypothetical' },
  syncedFrom: { sv: 'Synkat från', en: 'Synced from' },
  // --- plan 159 ---
  // Mortgage tracking (Bolånekoll) and household money. `betalning` is the
  // bank's per-part TOTAL debit — ränta included (amortering = betalning −
  // ränta) — so its English must never read as principal.
  betalning: { sv: 'Betalning', en: 'Payment (total, incl. interest)' },
  ranta: { sv: 'Ränta', en: 'Interest (ränta)' },
  extraAmortering: { sv: 'Extra amortering', en: 'Extra amortisation (extra amortering)' },
  amorteringsplan: { sv: 'Amorteringsplan', en: 'Amortisation plan (amorteringsplan)' },
  bindningstid: { sv: 'Bindningstid', en: 'Fixed-rate term (bindningstid)' },
  villkorsandringsdag: { sv: 'Villkorsändringsdag', en: 'Rate reset date (villkorsändringsdag)' },
  rantejustering: { sv: 'Räntejustering', en: 'Rate adjustment (räntejustering)' },
  rorligRanta: { sv: 'Rörlig ränta', en: 'Variable rate (rörlig ränta)' },
  bundenRanta: { sv: 'Bunden ränta', en: 'Fixed rate (bunden ränta)' },
  ranteperiod: { sv: 'Ränteperiod', en: 'Rate period (ränteperiod)' },
  rantevillkor: { sv: 'Räntevillkor', en: 'Rate terms (räntevillkor)' },
  skuld: { sv: 'Skuld', en: 'Debt (skuld)' },
  kvarvarandeSkuld: { sv: 'Kvarvarande skuld', en: 'Remaining debt (kvarvarande skuld)' },
  saldo: { sv: 'Saldo', en: 'Balance (saldo)' },
  egetKapital: { sv: 'Eget kapital', en: 'Equity (eget kapital)' },
  insattKapital: { sv: 'Insatt kapital', en: 'Paid-in capital (insatt kapital)' },
  agarandel: { sv: 'Ägarandel', en: 'Ownership share (ägarandel)' },
  kopeskilling: { sv: 'Köpeskilling', en: 'Purchase price (köpeskilling)' },
  bolaneavtal: { sv: 'Bolåneavtal', en: 'Mortgage agreement (bolåneavtal)' },
  lanedel: { sv: 'Lånedel', en: 'Loan part (lånedel)' },
  rantebesked: { sv: 'Räntebesked', en: 'Rate decision (räntebesked)' },
  riksbankensStyrranta: { sv: 'Riksbankens styrränta', en: 'Riksbank policy rate (Riksbankens styrränta)' },
  avisering: { sv: 'Avisering', en: 'Billing (avisering)' },
  bankprofil: { sv: 'Bankprofil', en: 'Bank profile (bankprofil)' },
  bankar: { sv: 'Bankår', en: 'Day-count year (bankår)' },
  rantemodell: { sv: 'Räntemodell', en: 'Charge basis (räntemodell)' },
  // --- plan 158 ---
  // Calculators: Bostadskalkyl, Konsultkalkyl,
  // Löneväxling, Studielån. Swedish forms match the copy on screen today.
  // Personal income tax (Konsultkalkyl + Löneväxling, lib/swedish-tax.ts)
  kommunalskatt: { sv: 'Kommunalskatt', en: 'Municipal income tax (kommunalskatt)' },
  statligSkatt: { sv: 'Statlig skatt', en: 'State income tax (statlig skatt)' },
  // Skiktgräns is on TAXABLE income (643 000 kr, 2026); brytpunkt is the GROSS
  // income where state tax starts (skiktgräns + grundavdrag). Not synonyms.
  skiktgrans: { sv: 'Skiktgräns', en: 'State tax threshold (skiktgräns)' },
  brytpunkt: { sv: 'Brytpunkt', en: 'State tax breakpoint (brytpunkt)' },
  grundavdrag: { sv: 'Grundavdrag', en: 'Basic allowance (grundavdrag)' },
  jobbskatteavdrag: { sv: 'Jobbskatteavdrag', en: 'Earned income tax credit (jobbskatteavdrag)' },
  forvarvsinkomstReduktion: { sv: 'Skattereduktion för förvärvsinkomst', en: 'Tax reduction on earned income (skattereduktion för förvärvsinkomst)' },
  begravningsavgift: { sv: 'Begravningsavgift', en: 'Burial fee (begravningsavgift)' },
  kyrkoavgift: { sv: 'Kyrkoavgift', en: 'Church fee (kyrkoavgift)' },
  publicServiceAvgift: { sv: 'Public service-avgift', en: 'Public service fee (public service-avgift)' },
  marginalskatt: { sv: 'Marginalskatt', en: 'Marginal tax rate (marginalskatt)' },
  effektivSkatt: { sv: 'Effektiv skatt', en: 'Effective tax rate' },
  inkomstbasbelopp: { sv: 'Inkomstbasbelopp', en: 'Income base amount (inkomstbasbelopp)' },
  prisbasbelopp: { sv: 'Prisbasbelopp', en: 'Price base amount (prisbasbelopp)' },
  // Employer-side charges
  arbetsgivaravgift: { sv: 'Arbetsgivaravgift', en: 'Employer social contributions (arbetsgivaravgift)' },
  sarskildLoneskatt: { sv: 'Särskild löneskatt', en: 'Special payroll tax on pensions (särskild löneskatt)' },
  // Contracting through an AB (Konsultkalkyl)
  aktiebolag: { sv: 'Aktiebolag (AB)', en: 'Limited company (aktiebolag, AB)' },
  bolagsskatt: { sv: 'Bolagsskatt', en: 'Corporate tax (bolagsskatt)' },
  utdelning: { sv: 'Utdelning', en: 'Dividend (utdelning)' },
  utdelningsskatt: { sv: 'Utdelningsskatt', en: 'Dividend tax (utdelningsskatt)' },
  nettoUtdelning: { sv: 'Netto utdelning', en: 'Net dividend' },
  regler312: { sv: '3:12-reglerna', en: 'Close-company rules (3:12-reglerna)' },
  // The 3:12 dividend allowance. NOT the ränteavdrag "Gränsbelopp" in
  // Bostadskalkyl's settings (en 'Limit'): same Swedish word, different meaning.
  gransbelopp312: { sv: 'Gränsbelopp', en: 'Dividend allowance (gränsbelopp)' },
  grundbelopp: { sv: 'Grundbelopp', en: 'Standard amount (grundbelopp)' },
  lonebaseratUtrymme: { sv: 'Lönebaserat utrymme', en: 'Salary-based allowance (lönebaserat utrymme)' },
  omsattning: { sv: 'Omsättning', en: 'Revenue' },
  timpris: { sv: 'Timpris', en: 'Hourly rate' },
  debiterbaraTimmar: { sv: 'Debiterbara timmar', en: 'Billable hours' },
  bruttolon: { sv: 'Bruttolön', en: 'Gross salary' },
  kontantLon: { sv: 'Kontant lön', en: 'Cash salary' },
  nettolon: { sv: 'Nettolön', en: 'Net salary' },
  totalLonekostnad: { sv: 'Total lönekostnad', en: 'Total salary cost' },
  ovrigaKostnader: { sv: 'Övriga kostnader', en: 'Other costs' },
  resultatForeSkatt: { sv: 'Resultat före skatt', en: 'Profit before tax' },
  resultatEfterSkatt: { sv: 'Resultat efter skatt', en: 'Profit after tax' },
  kvarIBolaget: { sv: 'Kvar i bolaget', en: 'Retained profit' },
  totalNettoinkomst: { sv: 'Total nettoinkomst', en: 'Total net income' },
  // Listed for completeness (owner request); not on any screen yet.
  tjanstepension: { sv: 'Tjänstepension', en: 'Occupational pension (tjänstepension)' },
  semesterersattning: { sv: 'Semesterersättning', en: 'Holiday pay (semesterersättning)' },
  fSkatt: { sv: 'F-skatt', en: 'F-tax registration (F-skatt)' },
  moms: { sv: 'Moms', en: 'VAT (moms)' },
  // Salary sacrifice (Löneväxling)
  lonevaxling: { sv: 'Löneväxling', en: 'Salary sacrifice (löneväxling)' },
  bruttoloneavdrag: { sv: 'Bruttolöneavdrag', en: 'Gross salary deduction (bruttolöneavdrag)' },
  // 8,07 × inkomstbasbelopp per year: the income-pension ceiling (a.k.a.
  // intjänandetak). It is NOT the brytpunkt above.
  pensionstak: { sv: 'Pensionstak', en: 'Income pension ceiling (pensionstak)' },
  allmanPension: { sv: 'Allmän pension', en: 'State public pension (allmän pension)' },
  sjukOchForaldrapenning: { sv: 'Sjuk- och föräldrapenning', en: 'Sickness and parental benefit (sjuk- och föräldrapenning)' },
  upprakning: { sv: 'Uppräkning', en: 'Employer uplift (uppräkning)' },
  premieTillPension: { sv: 'Premie till pension', en: 'Pension premium' },
  skattVidUttag: { sv: 'Skatt vid uttag', en: 'Tax at withdrawal' },
  skatteskillnad: { sv: 'Skatteskillnad', en: 'Tax difference' },
  nettoTillPension: { sv: 'Netto till pension', en: 'Net pension value' },
  havstang: { sv: 'Hävstång', en: 'Leverage' },
  dagensKronor: { sv: 'i dagens kronor', en: "in today's kronor" },
  // Studielån — a UK Plan 1 loan repaid from Sweden (lib/studentloan.ts), NOT
  // a CSN loan: UK terms stay English-first, Swedish is descriptive.
  plan1: { sv: 'Brittiskt studielån (Plan 1)', en: 'UK Plan 1 student loan' },
  slc: { sv: 'Student Loans Company (SLC)', en: 'Student Loans Company (SLC)' },
  avskrivning: { sv: 'Avskrivning', en: 'Write-off' },
  aterbetalningsgrans: { sv: 'Inkomstgräns för återbetalning', en: 'Repayment threshold' },
  utlandsgransSverige: { sv: 'Inkomstgräns för boende i Sverige', en: 'Sweden overseas threshold' },
  faststalldManadsbetalning: { sv: 'Fastställd månadsbetalning', en: 'Mandated monthly repayment' },
  rpi: { sv: 'Brittiskt detaljhandelsprisindex (RPI)', en: 'Retail Prices Index (RPI)' },
  boeBasranta: { sv: 'Bank of Englands styrränta', en: 'Bank of England base rate' },
  vaxelkurs: { sv: 'Växelkurs', en: 'Exchange rate' },
  nuvarde: { sv: 'Nuvärde', en: 'Present value' },
  nominellt: { sv: 'Nominellt', en: 'Nominal' },
  alternativranta: { sv: 'Alternativränta', en: 'Opportunity rate' },
  rantestresstest: { sv: 'Stresstest av räntan', en: 'Interest rate stress test' },
  // Same wording as the StudentLoanChart legend (#408).
  latLanetLopa: { sv: 'Låt lånet löpa', en: 'Ride it out' },
  losLanetNu: { sv: 'Lös lånet nu', en: 'Pay off now' },
  losLanetOptimalt: { sv: 'Lös lånet vid optimalt datum', en: 'Pay off at optimal date' },
} satisfies Record<string, Term>

export type TermKey = keyof typeof TERMS

/** Swedish tool name → English tool name (for plan 157's hub and headers). */
export const toolNames = {
  Bostadskalkyl: 'Home purchase calculator',
  Konsultkalkyl: 'Contractor calculator',
  Löneväxling: 'Salary sacrifice',
  Studielån: 'Student loan',
  Bolånekoll: 'Mortgage tracker',
  Månadsavslut: 'Month-end settlement',
  Hushållsbudget: 'Household budget',
  Löner: 'Salaries',
  Huskalendern: 'House calendar',
  Husplanen: 'House plan',
  'CV-redigerare': 'CV editor',
} satisfies Record<string, string>
