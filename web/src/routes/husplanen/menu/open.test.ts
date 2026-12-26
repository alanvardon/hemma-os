import { describe, expect, it } from 'vitest'
import { afterSelect, closesOnView, isOpen, keepsItem, showsItemBar, type DrawerId, type Open } from './open'

const drawer = (id: DrawerId): Open => ({ kind: 'drawer', id })
const tray: Open = { kind: 'tray', id: 'view' }
const menu: Open = { kind: 'menu', id: 'more' }

describe('one thing open over the 3D view', () => {
  it('tells one thing from another', () => {
    expect(isOpen(tray, { kind: 'tray', id: 'view' })).toBe(true)
    expect(isOpen(tray, { kind: 'tray', id: 'add' })).toBe(false)
    expect(isOpen(null, { kind: 'tray', id: 'add' })).toBe(false)
  })

  it('picking an item closes menus, trays and what is about the whole house', () => {
    for (const open of [menu, tray, drawer('cost'), drawer('measure'), drawer('site'), drawer('compare'), drawer('problems')]) expect(afterSelect(open, 'b1')).toBeNull()
    for (const open of [drawer('adjust'), drawer('list'), drawer('rules')]) expect(afterSelect(open, 'b1')).toBe(open)
    expect(afterSelect(null, 'b1')).toBeNull()
  })

  it('letting go of the item closes only Adjust', () => {
    expect(afterSelect(drawer('adjust'), null)).toBeNull()
    for (const open of [menu, tray, drawer('list'), drawer('measure'), drawer('problems')]) expect(afterSelect(open, null)).toBe(open)
  })

  it('trays and drawers about the house let go of the item; menus, the list, the rules and Adjust keep it', () => {
    expect([menu!, drawer('list')!, drawer('rules')!, drawer('adjust')!].map(keepsItem)).toEqual([true, true, true, true])
    expect([tray!, drawer('cost')!, drawer('measure')!].map(keepsItem)).toEqual([false, false, false])
  })

  it('the item bar shows alone, and beside the list and Adjust', () => {
    expect([null, drawer('list'), drawer('adjust')].map(showsItemBar)).toEqual([true, true, true])
    expect([menu, tray, drawer('rules'), drawer('cost'), drawer('problems')].map(showsItemBar)).toEqual([false, false, false, false, false])
  })

  it('a click on the view closes menus and trays, never a drawer', () => {
    expect([menu, tray, drawer('measure'), null].map(closesOnView)).toEqual([true, true, false, false])
  })
})
