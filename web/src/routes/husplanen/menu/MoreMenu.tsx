// The "…" menu (plan 212): what is used now and then.

import { Box, Camera, ClipboardCheck, Contrast, Globe, House, Maximize, Minimize, Printer, Share, Table } from 'lucide-react'
import { useTheme } from '../../../App'
import { useLang, useMessages } from '../../../components/LanguageProvider'
import { mu } from '../menuMessages'
import { m } from '../messages'
import type { DrawerId } from './open'
import { Menu, MenuRow } from './Surface'

const ICON = { size: 20, strokeWidth: 1.6, 'aria-hidden': true } as const

export interface MoreMenuProps {
  onDrawer: (id: DrawerId) => void
  onPrint: () => void
  onPhoto: () => void
  /** The realistic room, for whoever has its file in this browser. */
  onRealistic?: () => void
  /** Left out when the browser has no full screen of its own. */
  fullScreen?: { on: boolean; toggle: () => void }
}

export default function MoreMenu({ onDrawer, onPrint, onPhoto, onRealistic, fullScreen }: MoreMenuProps) {
  const t = useMessages(mu)
  const tm = useMessages(m)
  const { toggleTheme } = useTheme()
  const { lang, setLang, enabled } = useLang()
  return (
    <Menu side="right" label={t.bar.more}>
      <MenuRow icon={<Table {...ICON} />} sub={t.more.cost} onClick={() => onDrawer('cost')}>{t.drawers.cost}</MenuRow>
      <MenuRow icon={<ClipboardCheck {...ICON} />} sub={t.more.rules} onClick={() => onDrawer('rules')}>{t.drawers.rules}</MenuRow>
      <MenuRow icon={<Printer {...ICON} />} sub={t.more.printSub} onClick={onPrint}>{t.more.print}</MenuRow>
      <hr />
      <MenuRow icon={<Share {...ICON} />} sub={t.more.copies} onClick={() => onDrawer('copies')}>{t.drawers.copies}</MenuRow>
      <MenuRow icon={<Box {...ICON} />} sub={t.more.files} onClick={() => onDrawer('files')}>{t.drawers.files}</MenuRow>
      <hr />
      {onRealistic && <MenuRow icon={<House {...ICON} />} sub={t.more.realisticSub} onClick={onRealistic}>{t.more.realistic}</MenuRow>}
      <MenuRow icon={<Camera {...ICON} />} sub={t.more.photoSub} onClick={onPhoto}>{t.more.photo}</MenuRow>
      {fullScreen && (
        <MenuRow icon={fullScreen.on ? <Minimize {...ICON} /> : <Maximize {...ICON} />} onClick={fullScreen.toggle}>
          {fullScreen.on ? tm.viewTools.leaveFullScreen : t.more.fullScreen}
        </MenuRow>
      )}
      <MenuRow icon={<Contrast {...ICON} />} onClick={toggleTheme}>{t.more.theme}</MenuRow>
      {enabled && <MenuRow icon={<Globe {...ICON} />} onClick={() => setLang(lang === 'sv' ? 'en' : 'sv')}>{t.more.language}</MenuRow>}
    </Menu>
  )
}
