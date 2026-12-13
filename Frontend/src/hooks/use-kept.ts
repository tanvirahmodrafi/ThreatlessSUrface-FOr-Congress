import * as React from "react"

/**
 * The value, or the last one before it became null. Dialogs render from this so their
 * text and numbers stay put while they fade out; open and close on the value itself.
 */
export function useKept<T>(value: T | null): T | null {
  const [kept, setKept] = React.useState(value)
  if (value !== null && value !== kept) setKept(value)
  return value ?? kept
}
