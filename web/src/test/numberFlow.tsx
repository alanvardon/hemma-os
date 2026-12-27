// NumberFlow's custom element can't change its value in jsdom. The figure as text:
//   vi.mock('@number-flow/react', () => import('../test/numberFlow'))
export default function NumberFlow({ value, locales, format, prefix = '', suffix = '', className }: {
  value: number; locales?: string; format?: Intl.NumberFormatOptions; prefix?: string; suffix?: string; className?: string
}) {
  return <span className={className}>{prefix + new Intl.NumberFormat(locales, format).format(value) + suffix}</span>
}
