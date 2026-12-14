/**
 * The registration awaiting its emailed code. The API binds the code to the password submitted at
 * registration, so the verify screen needs it again; it lives in memory only and is never put in a route.
 */
export type PendingRegistration = { email: string; password: string }

let pending: PendingRegistration | null = null

export const pendingRegistration = {
  set: (value: PendingRegistration) => {
    pending = value
  },
  get: () => pending,
  clear: () => {
    pending = null
  },
}
