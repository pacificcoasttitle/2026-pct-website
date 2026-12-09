'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { personnelRoster, staffMessages } from '@/lib/hr-workspace'
import './hr-workspace.css'
import HrMailActivity from './HrMailActivity'

type Props = {
  employees: Awaited<ReturnType<typeof personnelRoster>>
  history: Awaited<ReturnType<typeof staffMessages>>
}
function addressCount(count: number) {
  return count + (count === 1 ? ' address' : ' addresses')
}

export default function EmployeeEmail({ employees, history }: Props) {
  const router = useRouter()
  const [purpose, setPurpose] = useState('Memo')
  const [brief, setBrief] = useState('')
  const [textSuggestion, setTextSuggestion] = useState('')
  const [scheduled, setScheduled] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<number[]>([])
  const [review, setReview] = useState('')
  const [historyId, setHistoryId] = useState('')
  const archived = history.find((item) => item.id === historyId)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const audience = employees.filter((p) => selected.includes(p.id))
  const visible = employees.filter((p) =>
    [p.name, p.email, p.office, p.department]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase()),
  )
  const count = new Set(audience.map((p) => p.email)).size
  function toggle(id: number) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }
  async function submit(action: 'suggest' | 'send', short = false) {
    setBusy(true)
    setMessage('')
    try {
      const payload =
        action === 'suggest'
          ? { action, purpose, brief, short }
          : {
              action,
              id: review,
              subject,
              body,
              scheduledAt: scheduled ? new Date(scheduled).toISOString() : undefined,
              recipients: audience.map(({ id, email }) => ({ id, email })),
            }
      const res = await fetch('/api/admin/hr/employee-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const result = await res.json()
      if (!res.ok) throw new Error(result.error || 'Request failed.')
      if (action === 'suggest') {
        if (short) setTextSuggestion(result.body)
        else {
          setSubject(result.subject)
          setBody(result.body)
        }
      } else {
        const accepted = result.state === 'Accepted'
        setMessage(
          result.state === 'Scheduled'
            ? 'Email scheduled for ' + new Date(scheduled).toLocaleString() + '.'
            : accepted
              ? 'Email accepted for delivery to ' + addressCount(result.count ?? count) + '.'
              : 'Delivery status: ' +
                result.state +
                '. Check delivery history before trying again.',
        )
        if (accepted || result.state === 'Scheduled') {
          setSubject('')
          setBody('')
          setSelected([])
          setScheduled('')
        }
        setReview('')
        router.refresh()
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Request interrupted. Check delivery history.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="hr-desk">
      <h1>Employee email</h1>
      {message && (
        <p role="status" className="mb-3">
          {message}
        </p>
      )}
      {archived ? (
        <section>
          <article className="hr-print-sheet stack">
            <small>Pacific Coast Title · HR · {archived.date} PT</small>
            <h2>{archived.subject}</h2>
            <p className="copy">{archived.body}</p>
          </article>
          <p>
            Prepared by {archived.sender} · {archived.state}
            {archived.scheduled && ' · Scheduled for ' + archived.scheduled + ' PT'}
          </p>
          <details>
            <summary>Recipients ({archived.addresses.length})</summary>
            {archived.addresses.map((address) => (
              <p key={address}>{address}</p>
            ))}
          </details>
          {!!archived.skipped.length && (
            <p>Skipped after roster changes: {archived.skipped.join(', ')}</p>
          )}
          {archived.state === 'Scheduled' && (
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  const res = await fetch('/api/admin/hr/employee-email', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'cancel', id: archived.id }),
                  })
                  setMessage(
                    res.ok
                      ? 'Scheduled send cancelled.'
                      : 'Could not cancel. Check its current status.',
                  )
                  router.refresh()
                } catch {
                  setMessage('Could not confirm cancellation. Refresh to check its status.')
                } finally {
                  setBusy(false)
                }
              }}
            >
              Cancel scheduled send
            </button>
          )}
          <div className="controls">
            <button onClick={() => setHistoryId('')}>Back to composer</button>
            <button onClick={() => window.print()}>Print memo</button>
          </div>
        </section>
      ) : review ? (
        <section className="stack">
          <article className="hr-print-sheet">
            <h2>{subject}</h2>
            <p className="copy">{body}</p>
          </article>
          <details open>
            <summary>Recipients ({addressCount(count)})</summary>
            <ul>
              {audience.map((p) => (
                <li key={p.id}>
                  {p.name} · {p.email}
                </li>
              ))}
            </ul>
          </details>
          <div className="controls">
            <button disabled={busy} onClick={() => setReview('')}>
              Back to draft
            </button>
            <button onClick={() => window.print()}>Print memo</button>
            <button disabled={busy} className="primary" onClick={() => submit('send')}>
              {scheduled
                ? 'Schedule for ' +
                  new Date(scheduled).toLocaleString() +
                  ' · ' +
                  count +
                  ' addresses'
                : 'Send to ' + addressCount(count)}
            </button>
          </div>
        </section>
      ) : (
        <>
          <section className="stack">
            <h2>Draft assistance</h2>
            <label>
              Email type
              <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                {['Memo', 'Team morale', 'Holiday reminder'].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Key points
              <textarea
                value={brief}
                maxLength={2000}
                placeholder="Include dates, office hours or the action employees should take."
                onChange={(e) => setBrief(e.target.value)}
              />
            </label>
            <div>
              <button disabled={busy || !brief.trim()} onClick={() => submit('suggest')}>
                {subject || body ? 'Replace draft with AI suggestion' : 'Suggest a draft'}
              </button>
              <button disabled={busy || !brief.trim()} onClick={() => submit('suggest', true)}>
                Suggest short text
              </button>
            </div>
            {textSuggestion && (
              <label>
                Short text to copy
                <textarea
                  value={textSuggestion}
                  onChange={(e) => setTextSuggestion(e.target.value)}
                />
              </label>
            )}
          </section>
          <section className="stack">
            <h2>Message</h2>
            <label>
              Subject
              <input
                disabled={busy}
                value={subject}
                maxLength={180}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <label>
              Email body
              <textarea
                disabled={busy}
                rows={8}
                value={body}
                maxLength={16000}
                onChange={(e) => setBody(e.target.value)}
              />
            </label>
          </section>
          <section className="stack">
            <h2>Recipients ({addressCount(count)} selected)</h2>
            <label>
              Find active employees
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Name, email, office or department"
              />
            </label>
            <div className="controls">
              <button
                onClick={() =>
                  setSelected((prev) => [...new Set([...prev, ...visible.map((p) => p.id)])])
                }
              >
                Select all {visible.length} shown
              </button>
              <button onClick={() => setSelected([])}>Clear selection</button>
            </div>
            <div className="max-h-56 overflow-auto">
              {visible.map((p) => (
                <label
                  key={p.id}
                  style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 4 }}
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(p.id)}
                    onChange={() => toggle(p.id)}
                  />
                  {p.name} · {p.email}
                </label>
              ))}
            </div>
            <div>
              <label>
                Send time (your local time, optional)
                <input
                  type="datetime-local"
                  value={scheduled}
                  onChange={(e) => setScheduled(e.target.value)}
                />
              </label>
              <button
                className="primary"
                disabled={
                  busy ||
                  !subject.trim() ||
                  !body.trim() ||
                  !count ||
                  (!!scheduled && new Date(scheduled).getTime() <= Date.now())
                }
                onClick={() => {
                  setReview(crypto.randomUUID())
                  setMessage('')
                }}
              >
                Review email
              </button>
            </div>
          </section>
        </>
      )}
      <section>
        <h2>Delivery history</h2>
        {history.length ? (
          history.map((h) => (
            <p key={h.id} className="py-2">
              <button disabled={busy} onClick={() => setHistoryId(h.id)}>
                {h.subject}
              </button>{' '}
              · {h.scheduled || h.date} PT · {addressCount(h.count)} · {h.state}
            </p>
          ))
        ) : (
          <p>No employee emails yet.</p>
        )}
      </section>
      <HrMailActivity />
    </div>
  )
}
