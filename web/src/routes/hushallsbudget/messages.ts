// UI copy for Hushållsbudget's four views, its panels and its explanations.
// (../Hushallsbudget.messages.ts has what the salary pages share with it.)
import { defineMessages } from '../../lib/i18n/lang'
import { TERMS, toolNames } from '../../lib/i18n/terms'

export const bm = defineMessages({
  sv: {
    tabs: { flow: 'Översikt', income: 'Inkomster', costs: 'Kostnader', savings: 'Sparande' },
    menu: {
      cost: 'Kostnad', saving: 'Sparande', income: 'Inkomst', undo: 'Ångra', people: 'Personer',
      syncOn: 'Hämta bolånet från Bolånekoll', syncOff: 'Sluta hämta bolånet', syncNone: 'Bolånekoll har inga siffror för idag', reset: 'Återställ till exempel',
    },
    lead: {
      flow: 'Era inkomster kommer in till vänster och rinner ut till det de betalar. Ju bredare ström, desto mer pengar.',
      income: 'Ni lägger ihop era inkomster och får hälften var. Den som tjänar mest ger skillnaden till den andra.',
      costs: 'Det ni räknar med att betala varje månad. Öppna en grupp för att ändra raderna i den.',
      savings: 'Det ni lägger undan varje månad, var för sig, ur er egen halva.',
    },
    guide: {
      title: 'Så funkar Hushållsbudget',
      pot: 'Allt i samma pott', potText: 'Era inkomster läggs ihop och ni får hälften var.',
      costs: 'Gemensamt och eget', costsText: 'Gemensamma kostnader delas lika mellan er. Egna kostnader och sparande tas ur den egna halvan.',
      mortgage: 'Bolånet kommer av sig självt', mortgageText: 'Ränta och amortering hämtas från Bolånekoll, så att de alltid är aktuella. Det går att stänga av i menyn.',
      left: 'Det som blir kvar', leftText: 'Den nedersta strömmen är det ni har kvar när allt är betalt.',
    },
    reading: 'Hämtar budgeten …',
    readFailed: 'Budgeten kunde inte hämtas, och det finns ingen sparad kopia på den här enheten.',
    example: 'Det här är en påhittad budget. Ändra siffrorna till era egna, så sparas den.',
    flow: {
      left: 'Kvar varje månad, efter allt', short: 'Saknas varje månad',
      shortText: 'Kostnader och sparande är större än det ni tjänar.',
      aria: 'Vart pengarna går varje månad', open: (name: string, amount: string) => `${name}: ${amount}. Visa och ändra`,
      hint: 'Tryck på en ström för att ändra det som är i den.',
      nothing: 'Budgeten är tom. Börja med det ni tjänar.', addIncome: 'Lägg till inkomst',
      own: 'Egna kostnader', savings: 'Sparande', leftOver: 'Kvar', missing: 'Saknas', joint: 'Tillsammans', mortgage: 'Bolån', other: 'Övrigt',
      whyText: 'Det ni tjänar tillsammans, minus allt i budgeten.',
      income: 'Inkomster', shared: 'Gemensamma kostnader', ownCosts: 'Era egna kostnader',
      rate: 'Ni sparar', sharedCosts: 'Gemensamma kostnader', evens: (from: string, to: string) => `${from} jämnar ut till ${to}`, even: 'Att jämna ut',
    },
    each: {
      title: 'Var och en av er', text: 'Så här långt räcker halvan var.',
      half: 'Halva potten', shared: 'Halva gemensamma kostnader', own: 'Egna kostnader', savings: 'Sparande', left: 'Kvar att använda',
    },
    income: {
      total: 'Tillsammans, varje månad', half: 'Hälften var',
      evenOut: (share: string, from: string, to: string, amount: string) => `Ni får var sin halva, ${share}. Därför ger ${from} ${amount} till ${to}.`,
      even: (share: string) => `Ni får var sin halva, ${share}. Ni tjänar lika mycket, så ingenting behöver flyttas.`,
      whyText: 'Överföringen gör att ni får lika mycket var.', gives: (from: string, to: string) => `${from} ger ${to}`,
    },
    costs: {
      total: 'Kostnader varje månad', shared: 'Gemensamma', sharedHint: (sum: string) => `${sum}, hälften var`, own: 'Egna',
      addGroup: 'Lägg till grupp', groupMenu: (name: string) => `Mer för ${name}`, rename: 'Byt namn', removeGroup: 'Ta bort gruppen',
      groupName: 'Gruppens namn', noName: 'Utan namn', groupRemoved: (name: string) => `${name} är borttagen`,
      groupMoved: (name: string, n: number, to: string) => `${name} är borttagen. ${n === 1 ? 'En rad' : n + ' rader'} flyttade till ${to}`,
      keepOne: 'Minst en grupp behövs.',
    },
    savings: { total: 'Ni sparar varje månad', rate: (percent: string, year: string) => `${percent} av det ni tjänar. Det blir ${year} på ett år.`, aria: 'Andel av inkomsterna som sparas' },
    line: {
      name: 'Namn', placeholder: 'Vad är det?', amount: (name: string) => `${name}, kronor per månad`, bad: 'Skriv beloppet med siffror.',
      add: 'Lägg till rad', addIncome: 'Lägg till inkomst', none: 'Inget här än.',
      more: (name: string) => `Mer för ${name}`, move: (to: string) => `Flytta till ${to}`, own: (name: string) => `${name}: eget`, remove: 'Ta bort',
      removed: (name: string) => `${name} är borttagen`, moved: (name: string, to: string) => `${name} flyttad till ${to}`,
    },
    panel: {
      brings: (name: string) => `${name} tjänar`, done: 'Klar',
      left: 'Det här är kvar när allt i budgeten är betalt.', missing: 'Så mycket mer kostar budgeten än ni tjänar.',
      mortgage: 'Ränta och amortering för bolånet, hämtade från Bolånekoll. De ändras där.', openMortgage: 'Öppna Bolånekoll',
    },
    add: {
      cost: 'Ny kostnad', saving: 'Nytt sparande', income: 'Ny inkomst', what: 'Vad är det?', amount: 'Kronor per månad', where: 'Var hör den hemma?', who: 'Vems är det?',
      save: 'Lägg till', bad: 'Skriv ett belopp, till exempel 1 500.', added: (name: string) => `${name} är tillagd`,
    },
    people: { title: 'Personer', a: 'Den första', b: 'Den andra', save: 'Spara' },
    undone: 'Ångrat', undoFailed: 'Det gick inte att ångra.', restored: 'Budgeten är återställd till exemplet', off: 'Bolånet hämtas inte längre', on: 'Bolånet hämtas från Bolånekoll',
  },
  en: {
    tabs: { flow: 'Overview', income: 'Income', costs: 'Costs', savings: 'Savings' },
    menu: {
      cost: 'Cost', saving: 'Saving', income: 'Income', undo: 'Undo', people: 'People',
      syncOn: `Get the mortgage from ${toolNames.Bolånekoll}`, syncOff: 'Stop getting the mortgage', syncNone: `${toolNames.Bolånekoll} has no figures for today`, reset: 'Reset to the example',
    },
    lead: {
      flow: 'Your incomes come in on the left and run out to what they pay for. A wider stream means more money.',
      income: 'You put your incomes together and get half each. The one who earns more gives the difference to the other.',
      costs: 'What you plan to pay each month. Open a group to change its lines.',
      savings: 'What you put aside each month, each on your own, out of your own half.',
    },
    guide: {
      title: `How ${toolNames.Hushållsbudget} works`,
      pot: 'Everything in one pot', potText: 'Your incomes are put together and you get half each.',
      costs: 'Shared and own', costsText: 'Shared costs are split equally between you. Your own costs and savings come out of your own half.',
      mortgage: 'The mortgage comes by itself', mortgageText: `Interest and amortisation come from ${toolNames.Bolånekoll}, so that they are always up to date. You can turn it off in the menu.`,
      left: 'What is left', leftText: 'The bottom stream is what you have left when everything is paid.',
    },
    reading: 'Getting the budget …',
    readFailed: 'The budget could not be read, and there is no saved copy on this device.',
    example: 'This is a made-up budget. Change the figures to your own, and it is saved.',
    flow: {
      left: 'Left each month, after everything', short: 'Missing each month',
      shortText: 'Your costs and savings are more than you earn.',
      aria: 'Where the money goes each month', open: (name: string, amount: string) => `${name}: ${amount}. Show and change`,
      hint: 'Press a stream to change what is in it.',
      nothing: 'The budget is empty. Start with what you earn.', addIncome: 'Add income',
      own: 'Own costs', savings: 'Savings', leftOver: 'Left over', missing: 'Missing', joint: 'Together', mortgage: 'Mortgage', other: 'Other',
      whyText: 'What you earn together, minus everything in your budget.',
      income: 'Income', shared: 'Shared costs', ownCosts: 'Your own costs',
      rate: 'You save', sharedCosts: 'Shared costs', evens: (from: string, to: string) => `${from} evens out to ${to}`, even: 'To even out',
    },
    each: {
      title: 'Each of you', text: 'This is how far half each goes.',
      half: 'Half of the pot', shared: 'Half of the shared costs', own: 'Own costs', savings: 'Savings', left: 'Left to spend',
    },
    income: {
      total: 'Together, each month', half: 'Half each',
      evenOut: (share: string, from: string, to: string, amount: string) => `You get half each, ${share}. So ${from} gives ${amount} to ${to}.`,
      even: (share: string) => `You get half each, ${share}. You earn the same, so nothing needs to be moved.`,
      whyText: 'The transfer makes you end up with the same amount.', gives: (from: string, to: string) => `${from} gives ${to}`,
    },
    costs: {
      total: 'Costs each month', shared: 'Shared', sharedHint: (sum: string) => `${sum}, half each`, own: 'Your own',
      addGroup: 'Add a group', groupMenu: (name: string) => `More for ${name}`, rename: 'Rename', removeGroup: 'Delete the group',
      groupName: 'The group’s name', noName: 'No name', groupRemoved: (name: string) => `${name} deleted`,
      groupMoved: (name: string, n: number, to: string) => `${name} deleted. ${n === 1 ? 'One line' : n + ' lines'} moved to ${to}`,
      keepOne: 'At least one group is needed.',
    },
    savings: { total: 'You save each month', rate: (percent: string, year: string) => `${percent} of what you earn. That is ${year} a year.`, aria: 'Share of your income that is saved' },
    line: {
      name: 'Name', placeholder: 'What is it?', amount: (name: string) => `${name}, kronor per month`, bad: 'Write the amount in figures.',
      add: 'Add a line', addIncome: 'Add income', none: 'Nothing here yet.',
      more: (name: string) => `More for ${name}`, move: (to: string) => `Move to ${to}`, own: (name: string) => `${name}: own`, remove: 'Delete',
      removed: (name: string) => `${name} deleted`, moved: (name: string, to: string) => `${name} moved to ${to}`,
    },
    panel: {
      brings: (name: string) => `${name} earns`, done: 'Done',
      left: 'This is left when everything in the budget is paid.', missing: 'The budget costs this much more than you earn.',
      mortgage: `Interest (${TERMS.ranta.sv}) and amortisation for the mortgage, from ${toolNames.Bolånekoll}. They are changed there.`, openMortgage: `Open ${toolNames.Bolånekoll}`,
    },
    add: {
      cost: 'New cost', saving: 'New saving', income: 'New income', what: 'What is it?', amount: 'Kronor per month', where: 'Where does it belong?', who: 'Whose is it?',
      save: 'Add', bad: 'Write an amount, for example 1 500.', added: (name: string) => `${name} added`,
    },
    people: { title: 'People', a: 'The first', b: 'The second', save: 'Save' },
    undone: 'Undone', undoFailed: 'It could not be undone.', restored: 'The budget is back to the example', off: 'The mortgage is no longer fetched', on: `The mortgage comes from ${toolNames.Bolånekoll}`,
  },
})
