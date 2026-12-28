// UI copy for the House calendar. Category values are stored as Swedish strings and
// never change; only their names here are translated. The suggestions are seed text for
// something new, and can be changed before it is saved.
import { defineMessages } from '../../lib/i18n/lang'
import { TERMS, toolNames } from '../../lib/i18n/terms'

/** Something to pick instead of writing it. `years`: how often it comes back. */
interface Idea { title: string; category?: string; years?: number }

export const m = defineMessages({
  sv: {
    title: 'Huskalendern',
    docTitle: 'Huskalendern — Hemma·OS',
    tabs: { year: 'Året', contracts: 'Avtal', done: 'Gjort' },
    add: { job: 'Något att göra', contract: 'Avtal', done: 'Något som är gjort' },
    menu: { undo: 'Ångra' },
    loading: 'Laddar…',
    readFailed: 'Kunde inte hämta Huskalendern.',
    lead: {
      year: 'Husets år, med början idag. Grönt är något att göra, orange är något som går ut.',
      contracts: 'När du kan byta leverantör eller få ett nytt pris. En kort orange stapel betyder att det är snart.',
      done: 'Det du har gjort med huset. Spara kostnaderna här: en del kan sänka skatten när du säljer.',
    },
    guide: {
      title: 'Så funkar Huskalendern',
      ring: 'Året som en ring', ringText: 'Januari är högst upp. Den mörka punkten är idag, och det som är försenat väntar precis efter den. Tryck eller dra på ringen för att se vad som kommer.',
      done: 'Tryck på Klart', doneText: 'Det flyttar till Gjort. Kommer det tillbaka räknas nästa gång från den dagen.',
      contracts: 'Avtal också', contractsText: 'Du ser dem i tid för att byta eller få ett bättre pris. Räntan på bolånet och kopplingen till banken kommer hit av sig själva.',
      costs: 'Skriv vad det kostade', costsText: 'Då ser du vad ni har lagt på huset varje år.',
    },
    empty: {
      title: 'Husets minne, på ett ställe',
      text: 'Skriv in något som ska göras, ett avtal som går ut eller något ni redan har gjort. Börja med ett förslag:',
      own: 'Skriv något eget',
      contracts: 'Inga avtal än.', addContract: 'Lägg till ett avtal',
      done: 'Inget är gjort än. Det du trycker Klart på hamnar här.', addDone: 'Lägg till något som är gjort',
    },
    categories: { underhåll: 'Underhåll', avtal: 'Avtal', besiktning: 'Besiktning', övrigt: 'Övrigt' } as Record<string, string>,
    // How far off it is.
    due: {
      overdue: (n: number) => `${n} ${n === 1 ? 'dag' : 'dagar'} försenat`,
      expired: (n: number) => (n > 0 ? `gick ut för ${n} ${n === 1 ? 'dag' : 'dagar'} sedan` : 'har gått ut'),
      today: 'idag',
      days: (n: number) => `om ${n} ${n === 1 ? 'dag' : 'dagar'}`,
      months: (n: number) => `om ${n} månader`,
      years: (n: number) => `om ${n} år`,
    },
    about: (month: string) => `omkring ${month}`,
    year: {
      needs: 'Behöver ses över', soon: 'Kommer sedan', later: 'Om mer än ett år',
      calm: 'Inget behöver göras nu.', calmNext: (title: string, due: string) => `Inget behöver göras nu. Nästa är ${title}, ${due}.`,
      nothing: 'Inget det närmaste året', nothingText: 'Lägg till något att göra eller ett avtal.',
      play: 'Spela upp året', stop: 'Stoppa',
      key: { today: 'Idag', job: 'Att göra', contract: 'Går ut' },
      waits: (n: number) => (n === 1 ? '1 sak behöver ses över' : `${n} saker behöver ses över`),
    },
    contracts: { full: 'En full stapel är ett år eller mer. Strecket visar när påminnelsen kommer.' },
    done: {
      sum: 'Lagt på huset', count: (n: number) => (n === 1 ? '1 sak gjord' : `${n} saker gjorda`),
      stacks: 'År för år', stacksText: 'Varje ruta är något ni har gjort.',
      noCost: 'Skriv kostnad', missing: (n: number) => (n === 1 ? '1 sak saknar kostnad.' : `${n} saker saknar kostnad.`),
    },
    details: {
      last: 'Senast gjort', again: 'Kommer tillbaka', every: (n: number) => (n === 1 ? 'varje år' : n === 2 ? 'vartannat år' : `vart ${n}:e år`),
      remind: 'Påminner', remindDays: (n: number) => `${n} dagar innan`, cost: 'Kostnad', who: 'Vem', note: 'Anteckning', kind: 'Typ', earlier: 'Tidigare',
      call: (number: string) => `Ring ${number}`,
      markDone: 'Klart', renew: 'Förnyat', change: 'Ändra',
      markDoneAria: (title: string) => `Klart: ${title}`,
    },
    // Rows worked out from another tool (plan 210).
    auto: {
      rateTitle: (parts: string) => `${TERMS.villkorsandringsdag.sv}: ${parts}`,
      loanPart: TERMS.lanedel.sv as string,
      bankExpires: (bank: string, who: string) => `Bankåtkomst går ut: ${bank} (${who})`,
      bankExpired: (bank: string, who: string) => `Bankåtkomsten har gått ut: ${bank} (${who})`,
      you: 'du',
      partner: 'din partner',
      unknownBank: 'okänd bank',
      from: { 'rate-end': 'Från Bolånekoll', 'bank-access': 'Från Månadsavslut' },
      open: { 'rate-end': 'Öppna Bolånekoll', 'bank-access': 'Öppna Månadsavslut' },
      ratesReadFailed: 'Kunde inte läsa räntedatum från Bolånekoll.',
      bankReadFailed: 'Kunde inte läsa bankåtkomst från Månadsavslut.',
    },
    form: {
      titles: { job: 'Något att göra', contract: 'Avtal', done: 'Något som är gjort' }, edit: 'Ändra', renew: 'Nytt slutdatum',
      ideas: 'Förslag', what: 'Vad?',
      when: 'När?', lastDay: 'Går ut', doneOn: 'Gjordes', again: 'Kommer tillbaka', never: 'Nej', remind: 'Påminn mig',
      kind: 'Typ', cost: 'Kostnad', performer: 'Vem gör det?', performerDone: 'Vem gjorde det?', vendor: 'Leverantör', vendorPlaceholder: 'namn · telefon', notes: 'Anteckning',
      is: 'Vad är det?', optional: 'valfritt',
      noTitle: 'Skriv vad det är.', noDate: 'Välj ett datum.', badCost: 'Skriv ett belopp, till exempel 1 500.', future: 'Den dagen har inte varit än. Lägg till det som något att göra i stället.',
      save: 'Spara', remove: 'Ta bort',
    },
    ideas: {
      job: [{ title: 'Rensa hängrännor', category: 'underhåll', years: 1 }, { title: 'Sotning', category: 'besiktning', years: 1 }, { title: 'Byta filter i ventilationen', category: 'underhåll', years: 1 }, { title: 'Spola avloppet', category: 'underhåll', years: 3 }] as Idea[],
      contract: [{ title: 'Elavtal' }, { title: 'Hemförsäkring' }, { title: 'Bredband' }] as Idea[],
      done: [{ title: 'Spolat avloppet', category: 'underhåll', years: 3 }, { title: 'Målat om', category: 'underhåll' }, { title: 'Besiktning', category: 'besiktning' }] as Idea[],
    },
    msg: {
      added: 'Tillagt', saved: 'Sparat', removed: (title: string) => `${title} är borttaget`, done: 'Klart', doneNext: (when: string) => `Klart. Nästa gång ${when}.`,
      undone: 'Ångrat', undoFailed: 'Det gick inte att ångra. Försök igen.',
    },
  },
  en: {
    title: toolNames.Huskalendern,
    docTitle: `${toolNames.Huskalendern} — Hemma·OS`,
    tabs: { year: 'The year', contracts: 'Contracts', done: 'Done' },
    add: { job: 'Something to do', contract: 'Contract', done: 'Something done' },
    menu: { undo: 'Undo' },
    loading: 'Loading…',
    readFailed: `Could not fetch the ${toolNames.Huskalendern}.`,
    lead: {
      year: 'The house’s year, starting from today. Green is something to do, orange is something that runs out.',
      contracts: 'When you are free to change supplier or get a new price. A short orange bar means it is soon.',
      done: 'What you have done to the house. Keep the costs here: some can lower the tax when you sell.',
    },
    guide: {
      title: `How the ${toolNames.Huskalendern} works`,
      ring: 'The year as a ring', ringText: 'January is at the top. The dark dot is today, and what is overdue waits right after it. Press or drag on the ring to see what is coming.',
      done: 'Press Done', doneText: 'It moves to Done. If it comes back, the next time is counted from that day.',
      contracts: 'Contracts too', contractsText: 'You see them in time to change or get a better price. The mortgage rate and the link to the bank come here by themselves.',
      costs: 'Write what it cost', costsText: 'Then you see what you have put into the house every year.',
    },
    empty: {
      title: 'The house’s memory, in one place',
      text: 'Write something that needs doing, a contract that runs out or something you have already done. Start with a suggestion:',
      own: 'Write your own',
      contracts: 'No contracts yet.', addContract: 'Add a contract',
      done: 'Nothing is done yet. What you press Done on ends up here.', addDone: 'Add something done',
    },
    categories: { underhåll: 'Maintenance', avtal: 'Contract', besiktning: 'Inspection', övrigt: 'Other' } as Record<string, string>,
    due: {
      overdue: (n: number) => `${n} ${n === 1 ? 'day' : 'days'} late`,
      expired: (n: number) => (n > 0 ? `ran out ${n} ${n === 1 ? 'day' : 'days'} ago` : 'has run out'),
      today: 'today',
      days: (n: number) => `in ${n} ${n === 1 ? 'day' : 'days'}`,
      months: (n: number) => `in ${n} months`,
      years: (n: number) => `in ${n} years`,
    },
    about: (month: string) => `around ${month}`,
    year: {
      needs: 'Needs you', soon: 'Coming up', later: 'More than a year away',
      calm: 'Nothing needs doing now.', calmNext: (title: string, due: string) => `Nothing needs doing now. Next is ${title}, ${due}.`,
      nothing: 'Nothing in the next year', nothingText: 'Add something to do or a contract.',
      play: 'Play the year', stop: 'Stop',
      key: { today: 'Today', job: 'To do', contract: 'Runs out' },
      waits: (n: number) => (n === 1 ? '1 thing needs you' : `${n} things need you`),
    },
    contracts: { full: 'A full bar is a year or more. The line shows when you are reminded.' },
    done: {
      sum: 'Put into the house', count: (n: number) => (n === 1 ? '1 thing done' : `${n} things done`),
      stacks: 'Year by year', stacksText: 'Every block is something you have done.',
      noCost: 'Write the cost', missing: (n: number) => (n === 1 ? '1 thing has no cost.' : `${n} things have no cost.`),
    },
    details: {
      last: 'Last done', again: 'Comes back', every: (n: number) => (n === 1 ? 'every year' : n === 2 ? 'every other year' : `every ${n} years`),
      remind: 'Reminds you', remindDays: (n: number) => `${n} days before`, cost: 'Cost', who: 'Who', note: 'Note', kind: 'Kind', earlier: 'Earlier',
      call: (number: string) => `Call ${number}`,
      markDone: 'Done', renew: 'Renewed', change: 'Change',
      markDoneAria: (title: string) => `Done: ${title}`,
    },
    auto: {
      // Without the Swedish term in brackets: the row is narrow.
      rateTitle: (parts: string) => `Rate reset date: ${parts}`,
      loanPart: 'Loan part',
      bankExpires: (bank: string, who: string) => `Bank access expires: ${bank} (${who})`,
      bankExpired: (bank: string, who: string) => `Bank access has expired: ${bank} (${who})`,
      you: 'you',
      partner: 'your partner',
      unknownBank: 'unknown bank',
      from: { 'rate-end': `From ${toolNames.Bolånekoll}`, 'bank-access': `From ${toolNames.Månadsavslut}` },
      open: { 'rate-end': `Open ${toolNames.Bolånekoll}`, 'bank-access': `Open ${toolNames.Månadsavslut}` },
      ratesReadFailed: `Could not read rate dates from ${toolNames.Bolånekoll}.`,
      bankReadFailed: `Could not read bank access from ${toolNames.Månadsavslut}.`,
    },
    form: {
      titles: { job: 'Something to do', contract: 'Contract', done: 'Something done' }, edit: 'Change', renew: 'New last day',
      ideas: 'Suggestions', what: 'What?',
      when: 'When?', lastDay: 'Runs out', doneOn: 'Done on', again: 'Comes back', never: 'No', remind: 'Remind me',
      kind: 'Kind', cost: 'Cost', performer: 'Who does it?', performerDone: 'Who did it?', vendor: 'Supplier', vendorPlaceholder: 'name · phone', notes: 'Note',
      is: 'What is it?', optional: 'optional',
      noTitle: 'Write what it is.', noDate: 'Choose a date.', badCost: 'Write an amount, such as 1 500.', future: 'That day has not come yet. Add it as something to do instead.',
      save: 'Save', remove: 'Delete',
    },
    ideas: {
      job: [{ title: 'Clean the gutters', category: 'underhåll', years: 1 }, { title: 'Chimney sweep', category: 'besiktning', years: 1 }, { title: 'Change the ventilation filter', category: 'underhåll', years: 1 }, { title: 'Flush the drains', category: 'underhåll', years: 3 }] as Idea[],
      contract: [{ title: 'Electricity' }, { title: 'Home insurance' }, { title: 'Broadband' }] as Idea[],
      done: [{ title: 'Flushed the drains', category: 'underhåll', years: 3 }, { title: 'Repainted', category: 'underhåll' }, { title: 'Inspection', category: 'besiktning' }] as Idea[],
    },
    msg: {
      added: 'Added', saved: 'Saved', removed: (title: string) => `${title} was deleted`, done: 'Done', doneNext: (when: string) => `Done. Next time ${when}.`,
      undone: 'Undone', undoFailed: 'It could not be undone. Try again.',
    },
  },
})
