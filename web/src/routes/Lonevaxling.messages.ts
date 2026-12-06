// UI copy for Löneväxling (plan 158). Like Konsultkalkyl, the page mixed Swedish
// labels with English glosses and English notes. `sv` keeps the original
// Swedish byte-for-byte and translates the English-only parts; `en` renders
// statutory terms as "English (svenska)" from the glossary. The warnings are
// built from the functions below so `buildWarnings` stays a pure helper.
import { defineMessages } from '../lib/i18n/lang'
import { TERMS, toolNames } from '../lib/i18n/terms'

const T = TERMS
const NN = '\u202F' // narrow no-break space, as in the original JSX

export const lonevaxlingMessages = defineMessages({
  sv: {
    documentTitle: 'Löneväxling — Hemma·OS',
    title: 'Löneväxling',
    tagline: 'Lönar det sig att byta lön mot pension — och hur mycket? Sverige, 2026',
    reset: 'Återställ',
    resetTitle: 'Återställ till exemplet',
    s1Title: 'Lön',
    s1NoteA: 'Din månatliga bruttolön, och hur mycket av den du vill ',
    s1NoteStrong: 'löneväxla',
    s1NoteB: ' — byta mot en pensionspremie varje månad.',
    grossMonthly: 'Bruttolön / mån',
    sacrificeMonthly: 'Löneväxling / mån',
    suggest: 'Föreslå optimalt belopp ✦',
    ceilingMonthly: 'Pensionstak / mån',
    maxSafe: 'Växla max utan att tappa pension',
    perMonthSuffix: '/mån',
    s2Title: 'Pension & uttag',
    s2NoteA: `Arbetsgivaren byter 31,42${NN}% arbetsgivaravgift mot 24,26${NN}% löneskatt — en `,
    s2NoteStrong: `uppräkning på ca 5,76${NN}%`,
    s2NoteB: ' som bra arbetsgivare lägger på din premie. Skatt vid uttag är oftast din framtida kommunalskatt som pensionär.',
    uplift: T.upprakning.sv,
    withdrawalTax: T.skattVidUttag.sv,
    s3Title: 'Skattesats 2026',
    // TODO(owner): 643 000 kr is the skiktgräns, not the brytpunkt — wording pending owner decision
    s3NoteA: 'Ange din ',
    s3NoteStrong: 'kommunalskatt',
    s3NoteB: ` för din kommun. Den statliga skatten (20${NN}% över brytpunkten på 643${NN}000${NN}kr) är fast för 2026.`,
    municipalTax: T.kommunalskatt.sv,
    verdictOk: (max: string) => `Du är över pensionstaket — du kan växla upp till ${max}/mån.`,
    verdictNo: (ceiling: string) => `Du behöver tjäna minst ${ceiling}/mån innan löneväxling lönar sig.`,
    heroLabel: 'Hävstång · vad du ger upp mot vad du får',
    heroSub: (give: string, get: string, gain: string) =>
      `Du avstår ${give} netto/mån och får ${get} (efter skatt) till pension — en nettovinst på ${gain}/år i dagens kronor.`,
    heroSubEmpty: 'Ange en löneväxling för att se hävstången.',
    flowGive: 'Du avstår netto/mån',
    flowGet: 'Till pension netto/mån',
    headItem: 'Post',
    headMonth: 'Per månad',
    headYear: 'Per år',
    gNow: 'Nu · varje månad',
    sacrificed: 'Löneväxling',
    netGivenUp: 'Nettolön du avstår',
    taxSavedNow: 'Skatt du slipper nu',
    marginalNow: 'Marginalskatt nu',
    gPension: 'Till pensionen',
    premium: T.premieTillPension.sv,
    premiumGloss: 'inkl. uppräkning',
    ofWhichUplift: 'varav uppräkning',
    gPayout: `Vid uttag · ${T.dagensKronor.sv}`,
    withdrawalRate: T.skattVidUttag.sv,
    taxDifference: T.skatteskillnad.sv,
    taxDifferenceGloss: 'Marginal nu − uttag',
    netPension: T.nettoTillPension.sv,
    netGain: 'Nettovinst vs kontant lön',
    netGainGloss: 'i dagens kronor',
    warnLabel: 'Att tänka på · innan du bestämmer dig',
    foot: `Uppskattning för en anställd under 66 år, inkomståret 2026. Den nedre gränsen för att kunna växla är pensionstaket (8,07 × inkomstbasbelopp ÷ 12 ≈ 56${NN}087${NN}kr/mån). Siffrorna under "Vid uttag" är i dagens kronor — ingen avkastning på sparandet antas. Ingen skatterådgivning.`,
    mobileGive: 'Avstår netto/mån',
    mobileLeverage: T.havstang.sv,
    warnings: {
      notEligible: (gross: string, ceiling: string) =>
        `Din lön (${gross}/mån) ligger under pensionstaket ${ceiling}/mån. Löneväxling minskar då din allmänna pension — växla helst inte.`,
      overSacrificed: (suggested: string) =>
        `Du växlar ner under pensionstaket. Sänk växlingen till ${suggested}/mån för att behålla full allmän pension.`,
      good: (ceiling: string) => `Lönen efter växling håller sig över pensionstaket ${ceiling}/mån.`,
      belowSgi: (sgi: string) =>
        `Lönen efter växling understiger taket för sjuk- och föräldrapenning (${sgi}/mån) — det kan sänka de ersättningarna.`,
      belowBrytpunkt: (bp: string) =>
        `En del av växlingen ligger under brytpunkten (${bp}/mån) — där sparar du bara kommunalskatt, inte den statliga skatten på 20 %.`,
      withdrawalNotBelowMarginal: (withdrawal: string, marginal: string) =>
        `Skatten vid uttag (${withdrawal}) är minst lika hög som din marginalskatt nu (${marginal}). Vinsten kommer då bara från uppräkningen, inte skatteskillnaden.`,
    },
  },
  en: {
    documentTitle: `${toolNames.Löneväxling} — Hemma·OS`,
    title: toolNames.Löneväxling,
    tagline: 'Is it worth swapping salary for pension — and how much? Sweden, 2026',
    reset: 'Reset',
    resetTitle: 'Reset to the example',
    s1Title: 'Salary',
    s1NoteA: 'Your monthly gross salary, and how much of it you want to ',
    s1NoteStrong: 'sacrifice (löneväxla)',
    s1NoteB: ' — swap into a pension premium each month.',
    grossMonthly: 'Gross salary / month',
    sacrificeMonthly: 'Salary sacrifice (löneväxling) / month',
    suggest: 'Suggest the optimal amount ✦',
    ceilingMonthly: 'Income pension ceiling (pensionstak) / month',
    maxSafe: 'Max sacrifice without losing pension',
    perMonthSuffix: '/mo',
    s2Title: 'Pension & payout',
    s2NoteA: `The employer swaps 31,42${NN}% employer social contributions (arbetsgivaravgift) for 24,26${NN}% special payroll tax on pensions (särskild löneskatt) — a `,
    s2NoteStrong: `~5,76${NN}% employer uplift (uppräkning)`,
    s2NoteB: ' good employers add to your premium. Tax at withdrawal is usually your future municipal income tax (kommunalskatt) as a pensioner.',
    uplift: T.upprakning.en,
    withdrawalTax: T.skattVidUttag.en,
    s3Title: 'Tax rate 2026',
    // TODO(owner): 643 000 kr is the skiktgräns, not the brytpunkt — wording pending owner decision
    s3NoteA: 'Set your ',
    s3NoteStrong: 'municipal income tax (kommunalskatt)',
    s3NoteB: ` to your municipality. The state tax (20${NN}% over the 643${NN}000${NN}kr brytpunkt) is fixed for 2026.`,
    municipalTax: T.kommunalskatt.en,
    verdictOk: (max: string) => `You are above the income pension ceiling (pensionstak) — you can sacrifice up to ${max}/month.`,
    verdictNo: (ceiling: string) => `You need to earn at least ${ceiling}/month before salary sacrifice pays off.`,
    heroLabel: 'Leverage (hävstång) · what you give up vs get',
    heroSub: (give: string, get: string, gain: string) =>
      `You give up ${give} net/month and get ${get} (after tax) into pension — a net gain of ${gain}/year in today's kronor.`,
    heroSubEmpty: 'Enter a salary sacrifice to see the leverage.',
    flowGive: 'You give up net/month',
    flowGet: 'To pension net/month',
    headItem: 'Line item',
    headMonth: 'Per month',
    headYear: 'Per year',
    gNow: 'Now · every month',
    sacrificed: 'Gross salary sacrificed (löneväxling)',
    netGivenUp: 'Net salary given up',
    taxSavedNow: 'Tax saved now',
    marginalNow: 'Marginal tax rate (marginalskatt) now',
    gPension: 'To the pension',
    premium: T.premieTillPension.en,
    premiumGloss: 'incl. uplift',
    ofWhichUplift: 'of which employer uplift (uppräkning)',
    gPayout: `At withdrawal · ${T.dagensKronor.en}`,
    withdrawalRate: T.skattVidUttag.en,
    taxDifference: T.skatteskillnad.en,
    taxDifferenceGloss: 'Marginal now − payout',
    netPension: T.nettoTillPension.en,
    netGain: 'Net gain vs cash salary',
    netGainGloss: "today's kronor",
    warnLabel: 'Things to consider · before you decide',
    foot: `Estimate for an employee under 66, income year 2026. The eligibility floor is the income pension ceiling (pensionstak) (8,07 × income base amount (inkomstbasbelopp) ÷ 12 ≈ 56${NN}087${NN}kr/month). "At withdrawal" figures are in today's kronor — no investment growth is assumed. Not tax advice.`,
    mobileGive: 'Give up net/mo',
    mobileLeverage: T.havstang.en,
    warnings: {
      notEligible: (gross: string, ceiling: string) =>
        `Your salary (${gross}/month) is below the income pension ceiling (pensionstak) of ${ceiling}/month. Salary sacrifice then reduces your state public pension (allmän pension) — preferably don't sacrifice.`,
      overSacrificed: (suggested: string) =>
        `You are sacrificing your salary down below the income pension ceiling (pensionstak). Lower the sacrifice to ${suggested}/month to keep your full state public pension (allmän pension).`,
      good: (ceiling: string) => `Your salary after sacrifice stays above the income pension ceiling (pensionstak) of ${ceiling}/month.`,
      belowSgi: (sgi: string) =>
        `Your salary after sacrifice is below the ceiling for sickness and parental benefit (sjuk- och föräldrapenning) (${sgi}/month) — this can lower those benefits.`,
      belowBrytpunkt: (bp: string) =>
        `Part of the sacrifice falls below the state tax breakpoint (brytpunkt) (${bp}/month) — there you only save municipal income tax (kommunalskatt), not the 20 % state tax.`,
      withdrawalNotBelowMarginal: (withdrawal: string, marginal: string) =>
        `Tax at withdrawal (${withdrawal}) is at least as high as your marginal tax rate (marginalskatt) now (${marginal}). The gain then comes only from the employer uplift (uppräkning), not the tax difference.`,
    },
  },
})
