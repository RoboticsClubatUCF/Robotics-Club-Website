/**
 * A project's address as it's typed: lowercase, with a hyphen for anything the server would
 * refuse. The one at the end stays while typing, since the next word goes after it.
 */
export const typeAddress = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')

/** The same, ready to send. */
export const finishAddress = (value: string) => typeAddress(value).replace(/-$/, '')
