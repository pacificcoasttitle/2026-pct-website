'use client'
import { useState } from 'react'

type Entry = {
  provider_id: string
  recipient: string
  subject: string
  date: string
  status: string
}
const labels: Record<string, string> = {
  processed: 'Processing',
  delivered: 'Delivered',
  not_delivered: 'Undelivered',
}
export default function HrMailActivity() {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [items, setItems] = useState<Entry[] | null>(null)
  const [offset, setOffset] = useState(0)
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function load(term: string, start: number) {
    setBusy(true)
    setError('')
    try {
      const res = await fetch(
        '/api/admin/hr/mail-activity?' + new URLSearchParams({ q: term, offset: String(start) }),
        { cache: 'no-store' },
      )
      if (!res.ok) throw new Error()
      const data = await res.json()
      setItems(data.items)
      setMore(data.more)
      setOffset(start)
      setSearch(term)
    } catch {
      setError('Could not load email activity. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="stack">
      <h2>HR delivery activity</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void load(query, 0)
        }}
      >
        <label>
          Recipient or subject
          <input value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div>
          <button disabled={busy}>Show activity</button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {items && (
        <>
          <ul className="divide-y">
            {items.map((m) => (
              <li key={m.provider_id} className="py-2">
                <strong>{m.subject}</strong>
                <br />
                {m.recipient} · {labels[m.status] || m.status} · {m.date} PT
              </li>
            ))}
          </ul>
          {!items.length && <p>No matching delivery events.</p>}
          <div className="controls">
            {offset > 0 && (
              <button disabled={busy} onClick={() => load(search, offset - 50)}>
                Previous
              </button>
            )}
            {more && (
              <button disabled={busy} onClick={() => load(search, offset + 50)}>
                Next
              </button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
