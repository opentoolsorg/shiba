// Safari fires the keydown that commits IME text (Japanese or Chinese candidate
// selection) with isComposing === false and keyCode 229, so isComposing alone
// lets an Enter-to-submit handler fire early. Check both signals.
export function isImeComposing(event: Pick<KeyboardEvent, "isComposing" | "keyCode">): boolean {
  return event.isComposing || event.keyCode === 229;
}
