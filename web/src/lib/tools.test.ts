import { matchRoutes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { m } from '../routes/Home.messages'
import { pages } from './route-pages'
import { toolAt, tools } from './tools'

describe('tools', () => {
  it('has every tool with a name on the home page, in the same order', () => {
    expect(tools.map((tool) => tool.id)).toEqual(Object.keys(m.sv.tools))
    expect(Object.keys(m.en.tools).sort()).toEqual(tools.map((tool) => tool.id).sort())
  })

  it('has a page behind every address, and every page belongs to a tool', () => {
    const routes = Object.keys(pages).map((path) => ({ path }))
    for (const tool of tools) expect(matchRoutes(routes, tool.path), tool.path).not.toBeNull()
    for (const { path } of routes) expect(toolAt(path.replace(/\/:.*$/, '')), path).toBeDefined()
  })

  it('knows the tool of an address inside it', () => {
    expect(toolAt('/bostadskalkyl/new')?.id).toBe('bostadskalkyl')
    expect(toolAt('/cv')?.id).toBe('cv')
    expect(toolAt('/')).toBeUndefined()
    expect(toolAt('/cvx')).toBeUndefined()
  })
})
