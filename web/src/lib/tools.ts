// tools.ts — every tool in the app, in the home page's order. The home page and
// the tool search read it; names are in routes/Home.messages.ts under the same id.
export const tools = [
  { id: 'bolanekoll', path: '/bolanekoll' },
  { id: 'manadsavslut', path: '/manadsavslut' },
  { id: 'hushallsbudget', path: '/hushallsbudget' },
  { id: 'loner', path: '/loner' },
  { id: 'bostadskalkyl', path: '/bostadskalkyl' },
  { id: 'konsultkalkyl', path: '/konsultkalkyl' },
  { id: 'huskalendern', path: '/huskalendern' },
  { id: 'husplanen', path: '/husplanen' },
  { id: 'cv', path: '/cv' },
  { id: 'lonevaxling', path: '/lonevaxling' },
  { id: 'studielan', path: '/student-loan' },
] as const

export type Tool = (typeof tools)[number]
export type ToolId = Tool['id']

/** The tool an address belongs to, such as `/cv/<id>`. None for the home page. */
export function toolAt(pathname: string): Tool | undefined {
  return tools.find((tool) => pathname === tool.path || pathname.startsWith(tool.path + '/'))
}
