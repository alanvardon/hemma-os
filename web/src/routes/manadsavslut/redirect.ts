/** Full-page navigation to the bank's login (kept in its own module so
    component tests can mock it; jsdom's window.location cannot be stubbed). */
export function redirectTo(url: string): void {
  window.location.assign(url)
}
