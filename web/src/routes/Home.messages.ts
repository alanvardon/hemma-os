// UI copy for the hub (plan 157). Swedish and English are each fully one
// language (the hub used to mix them). Pre-existing Swedish copy and
// pre-existing English copy are kept byte-identical in their language; the
// other side is authored here. Tool names in English come from `toolNames`.
import { defineMessages } from '../lib/i18n/lang'
import { TERMS, toolNames } from '../lib/i18n/terms'

export const m = defineMessages({
  sv: {
    docTitle: 'Hemma·OS — familjens nav',
    skipLink: 'Hoppa till verktyg',
    hero: {
      line1: 'Allt för',
      line2Before: 'hushållet, ',
      line2Em: 'på ett',
      line3Em: 'ställe.',
      sub: 'Familjens operativsystem — kalkylatorer, planer och gemensamma verktyg som växer med oss. Synkat i hela hushållet.',
      cue: 'Verktyg',
    },
    toolsLabel: 'Verktyg',
    you: 'du',
    footer: {
      badge: 'Lokalt först · Synkat via Supabase',
      soon: 'Kommer snart: Kalender · Matplan',
      builtBy: 'Hemma·OS · byggt av familjen Vardon',
      buildTitle: 'Deployad commit',
    },
    tools: {
      bolanekoll: {
        name: 'Bolånekoll',
        desc: 'Följ ert bolån — importera bankens betalningsfil, följ varje lånedel och se hur ert egna kapital växer mot bankens.',
      },
      manadsavslut: {
        name: 'Månadsavslut',
        desc: 'Månadsavslutet — importera kortutdrag, dela gemensamma utgifter och gör upp vem som är skyldig vem med ett tryck.',
      },
      hushallsbudget: {
        name: 'Hushållsbudget',
        desc: 'En gemensam kassa, delad lika — slå ihop båda inkomsterna, dela gemensamma kostnader 50/50 och se vad var och en har kvar.',
      },
      loner: {
        name: 'Löner',
        desc: 'Skicka in månadens lön — var och en sin egen del. Se vem som överför till vem, redigera i efterhand och följ året.',
      },
      bostadskalkyl: {
        name: 'Bostadskalkyl',
        desc: 'Bostadskalkyl för Sverige — kostnader vid köpet, lagfart och pantbrev, bankjämförelse, stresstester och sparade scenarier.',
      },
      konsultkalkyl: {
        name: 'Konsultkalkyl',
        desc: 'Vad kan det löna sig att bli egen? Gör om ett timpris till lön, utdelning och skatten däremellan — Sverige.',
      },
      huskalendern: {
        name: 'Huskalendern',
        desc: 'Husets minne — logga vad som gjorts och håll koll på när avtal och underhåll går ut, som en tidslinje runt idag.',
      },
      husplanen: {
        name: 'Husplanen',
        desc: 'Planera huset i 3D — trappor, takfönster, förvaring och möbler, med varningar när något inte får plats.',
      },
      cv: {
        name: 'CV-redigerare',
        desc: 'Redigera ditt master-CV och skapa anpassade kopior för jobben du söker.',
      },
      lonevaxling: {
        name: 'Löneväxling',
        desc: 'Löneväxling till pension — vid vilken lön det lönar sig, skatten du sparar nu och vad det är värt netto vid utbetalning. Sverige.',
      },
      studielan: {
        name: 'Studielån',
        desc: 'När, om någonsin, lönar det sig att betala av ett brittiskt Plan 1-studielån från Sverige — en nuvärdesbedömning mot avskrivningsdatumet.',
      },
    },
    stat: {
      loanLeft: 'Kvar på lånet',
      youOwn: 'Ni äger ',
      policyRate: TERMS.styrranta.sv,
      nextDecision: ' · nästa besked ',
      nextClose: 'Nästa avslut',
      lastSettled: 'Senast uppgjort: ',
      today: 'idag',
      inBefore: 'om ',
      day: 'dag',
      days: 'dagar',
      leftEach: 'Kvar var',
      left: 'Kvar',
      needsAttention: 'Behöver ses över',
      item: 'sak',
      items: 'saker',
      next: 'Nästa',
      todaySuffix: ' · idag',
      nothingPlanned: 'Inget planerat',
      rateDate: TERMS.villkorsandringsdag.sv as string,
      monthlyCost: 'Månadskostnad',
      perMonth: '/mån',
      savedScenarios: 'Sparade scenarier',
    },
  },
  en: {
    docTitle: 'Hemma·OS — family hub',
    skipLink: 'Skip to tools',
    hero: {
      line1: 'Everything for the',
      line2Before: 'household, ',
      line2Em: 'in one',
      line3Em: 'place.',
      sub: 'The family operating system — calculators, plans and shared tools that grow with us. Synced across the household.',
      cue: 'Tools',
    },
    toolsLabel: 'Tools',
    you: 'you',
    footer: {
      badge: 'Local-first · Synced via Supabase',
      soon: 'Coming soon: Calendar · Meal plan',
      builtBy: 'Hemma·OS · built by the Vardon family',
      buildTitle: 'Deployed commit',
    },
    tools: {
      bolanekoll: {
        name: toolNames.Bolånekoll,
        desc: "Track your mortgage — import the bank's payment file, follow each loan part down and watch your equity grow against the bank.",
      },
      manadsavslut: {
        name: toolNames.Månadsavslut,
        desc: 'The month-end close — import card statements, split shared spending and settle up who owes whom in one tap.',
      },
      hushallsbudget: {
        name: toolNames.Hushållsbudget,
        desc: 'One pot, split evenly — pool both incomes, share joint costs 50/50 and see what each of you has left over.',
      },
      loner: {
        name: toolNames.Löner,
        desc: "Submit this month's salary — each of you your own part. See who transfers to whom, edit afterwards and follow the year.",
      },
      bostadskalkyl: {
        name: toolNames.Bostadskalkyl,
        desc: 'House purchase calculator for Sweden — upfront costs, lagfart & pantbrev, bank comparison, stress tests and saved scenarios.',
      },
      konsultkalkyl: {
        name: toolNames.Konsultkalkyl,
        desc: 'What could it pay to go independent? Turn an hourly rate into salary, dividend and the tax in between — Sweden.',
      },
      huskalendern: {
        name: toolNames.Huskalendern,
        desc: "The house's memory — log what has been done and keep track of when contracts and maintenance expire, as a timeline around today.",
      },
      husplanen: {
        name: toolNames.Husplanen,
        desc: 'Plan the house in 3D — stairs, roof windows, storage and furniture, with warnings when something does not fit.',
      },
      cv: {
        name: toolNames['CV-redigerare'],
        desc: 'Edit your master CV and create tailored copies for the jobs you apply to.',
      },
      lonevaxling: {
        name: toolNames.Löneväxling,
        desc: "Salary sacrifice into pension — at what salary it pays off, the tax you save now and what it's worth net at payout. Sweden.",
      },
      studielan: {
        name: toolNames.Studielån,
        desc: 'When, if ever, is it worth clearing a UK Plan 1 student loan from Sweden — a present-value payoff verdict against the write-off date.',
      },
    },
    stat: {
      loanLeft: 'Remaining loan',
      youOwn: 'You own ',
      policyRate: TERMS.styrranta.en,
      nextDecision: ' · next decision ',
      nextClose: 'Next settlement',
      lastSettled: 'Last settled: ',
      today: 'today',
      inBefore: 'in ',
      day: 'day',
      days: 'days',
      leftEach: 'Left each',
      left: 'Left',
      needsAttention: 'Needs attention',
      item: 'item',
      items: 'items',
      next: 'Next',
      todaySuffix: ' · today',
      nothingPlanned: 'Nothing planned',
      rateDate: 'Rate reset date',
      monthlyCost: 'Monthly cost',
      perMonth: '/mo',
      savedScenarios: 'Saved scenarios',
    },
  },
})
