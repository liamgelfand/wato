'use client'

import { useState } from 'react'

type State = 'idle' | 'sending' | 'done' | 'error'

export function WaitlistForm() {
  const [state, setState] = useState<State>('idle')
  const [message, setMessage] = useState('')

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setState('sending')
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: data.get('email'),
          campus: 'UConn',
          website: data.get('website') || undefined,
        }),
      })
      if (res.ok) {
        setState('done')
        setMessage('You are on the list. We will email you when Wato opens at your campus.')
      } else {
        const body = await res.json().catch(() => ({}))
        setState('error')
        setMessage(body.error ?? 'Something went wrong. Try again.')
      }
    } catch {
      setState('error')
      setMessage('Network error. Try again.')
    }
  }

  if (state === 'done') {
    return <p role="status" className="form-ok">{message}</p>
  }

  return (
    <form onSubmit={onSubmit} className="join">
      <label htmlFor="email">Email</label>
      <div className="join-row">
        <input id="email" name="email" type="email" required autoComplete="email" placeholder="you@uconn.edu" />
        {/* Honeypot, hidden from people and assistive tech */}
        <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hp" />
        <button className="btn" type="submit" disabled={state === 'sending'}>
          {state === 'sending' ? 'Joining...' : 'Join the list'}
        </button>
      </div>
      <p role="alert" className="form-err">{state === 'error' ? message : ''}</p>
    </form>
  )
}
