/** Whether something is open that everything else has to wait for: a native
 *  dialog opened with showModal(), a Radix dialog or an expanded chart. `inside` is
 *  the dialog that asks, if it is one. */
export function isModalOpen(inside?: Element | null): boolean {
  return [...document.querySelectorAll('dialog[open]')].some((dialog) => dialog !== inside && dialog.matches(':modal'))
    || document.querySelector(
      ':is([role="dialog"], [role="alertdialog"]):is([data-state="open"], [aria-modal="true"])',
    ) !== null
}
