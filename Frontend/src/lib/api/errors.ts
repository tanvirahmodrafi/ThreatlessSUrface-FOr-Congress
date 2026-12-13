// The request layer puts the status code in front of every message, "401:Invalid password",
// and 0 when no answer came back at all.

/** The message without its status code. */
export const readableError = (message: string) => message.replace(/^\d+:\s*/, "")

export const isOffline = (message: string) => message.startsWith("0:")
