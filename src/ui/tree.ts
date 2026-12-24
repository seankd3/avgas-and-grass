// Test-only: everything the player can work right now, by name, with its state and which one has
// the focus. Playtests read it as `__gg.controls()` instead of guessing from pixels. Nothing in the
// game shows it.
export type Control = { name: string; state: string; focused: boolean }

/** The buttons on show, in page order. An open dialog covers everything behind it. */
export function listControls(page: Pick<Document, 'querySelectorAll' | 'activeElement'>, cabin: readonly Control[] = []): Control[] {
  const shown = [...page.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.closest('[hidden]'))
  const dialog = shown.filter((b) => b.closest('#overlay'))
  const list = dialog.length ? dialog : shown
  const padded = list.some((b) => b.classList.contains('pad-selected'))
  const buttons = list.map((b) => {
    // A setting's row reads "Text size · Large": the name, then its state.
    const [name, ...state] = (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().split(/\s+·\s+/)
    return {
      name: name.replace(/\s+/g, ' '),
      state: state.join(' · ') || (b.disabled ? 'disabled' : b.getAttribute('aria-pressed') === 'true' ? 'on' : ''),
      focused: padded ? b.classList.contains('pad-selected') : b === page.activeElement,
    }
  })
  return dialog.length ? buttons : [...buttons, ...cabin]
}
