'use client'
import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import type { personnelRecords } from '@/lib/hr-workspace'
import './hr-workspace.css'

type Props = {
  employees: { id: number; name: string }[]
  records: Awaited<ReturnType<typeof personnelRecords>>
  initialEmployee: string
}
const kinds = ['Accommodation', 'Write-up']
export default function PersonnelFiles({ employees, records, initialEmployee }: Props) {
  const router = useRouter()
  const [employee, setEmployee] = useState(initialEmployee)
  const [kind, setKind] = useState('')
  const [status, setStatus] = useState('')
  const [draft, setDraft] = useState('')
  const [selected, setSelected] = useState('')
  const [updating, setUpdating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const record = records.find((r) => r.id === selected)
  const filtered = records.filter(
    (r) =>
      (!employee || String(r.employee_id) === employee) &&
      (!kind || r.kind === kind) &&
      (!status || r.status === status),
  )
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    const payload = draft
      ? {
          ...fields,
          action: 'create',
          id: draft,
          employee_id: Number(fields.employee_id),
          status: 'Open',
        }
      : { ...fields, action: 'update', id: selected, version: record?.version }
    setBusy(true)
    setMessage('')
    try {
      const res = await fetch('/api/admin/hr/personnel-files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, follow_up: fields.follow_up || null }),
      })
      if (!res.ok) throw new Error((await res.json()).error)
      if (draft) {
        setSelected(draft)
        setDraft('')
      }
      setUpdating(false)
      setMessage('Record saved.')
      router.refresh()
    } catch (e) {
      setMessage(
        e instanceof Error && e.message
          ? e.message
          : 'Could not save. Check the record and try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="hr-desk">
      <h1>Personnel files</h1>
      {message && (
        <p role="status" className="mb-3">
          {message}
        </p>
      )}
      {draft ? (
        <section>
          <h2>New personnel record</h2>
          <form onSubmit={save}>
            <label>
              Employee
              <select required name="employee_id" defaultValue={employee}>
                <option value="">Choose an employee</option>
                {employees.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="controls">
              <label>
                Record type
                <select name="kind" defaultValue={kind || kinds[0]}>
                  {kinds.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                Record date
                <input required name="occurred_on" type="date" defaultValue={today} />
              </label>
            </div>
            <label>
              Subject
              <input required name="title" maxLength={160} />
            </label>
            <label>
              Request or incident details
              <textarea required name="details" rows={4} maxLength={8000} />
            </label>
            <label>
              Action plan or response
              <textarea required name="plan" rows={3} maxLength={8000} />
            </label>
            <label>
              Follow-up date (optional)
              <input name="follow_up" type="date" />
            </label>
            <div className="controls">
              <button disabled={busy} type="button" onClick={() => setDraft('')}>
                Cancel
              </button>
              <button disabled={busy} className="primary">
                Save record
              </button>
            </div>
          </form>
        </section>
      ) : record ? (
        <>
          <div className="controls mb-4">
            <button
              disabled={busy}
              onClick={() => {
                setSelected('')
                setUpdating(false)
                setMessage('')
              }}
            >
              Back to files
            </button>
            <button onClick={() => window.print()}>Print / Save PDF</button>
            <button onClick={() => setUpdating(true)}>Add follow-up</button>
          </div>
          <article className="hr-print-sheet stack">
            <small>Pacific Coast Title · Confidential personnel file</small>
            <h2>
              {record.kind} · {record.name}
            </h2>
            <h3 className="font-semibold">{record.title}</h3>
            <p>
              {record.occurred_on} · Recorded by {record.author} · {record.status}
            </p>
            <div>
              <strong>Request or incident details</strong>
              <p className="copy">{record.details}</p>
            </div>
            <div>
              <strong>Action plan or response</strong>
              <p className="copy">{record.plan}</p>
            </div>
            <p>Follow-up date: {record.follow_up || 'None set'}</p>
            {record.updates.map((u, i) => (
              <div key={i}>
                <strong>
                  {new Date(u.date).toLocaleDateString('en-US', {
                    timeZone: 'America/Los_Angeles',
                  })}{' '}
                  · {u.author} · {u.status}
                </strong>
                <p className="copy">{u.note}</p>
                <small>Follow-up date: {u.follow_up || 'None set'}</small>
              </div>
            ))}
            <div className="hidden print:block mt-8">
              Employee signature _______________________ &nbsp; Date __________
              <br />
              <br />
              HR signature ____________________________ &nbsp; Date __________
            </div>
          </article>
          {updating && (
            <section>
              <h2>Add follow-up</h2>
              <form onSubmit={save}>
                <label>
                  Update
                  <textarea required name="note" maxLength={4000} rows={3} />
                </label>
                <div className="controls">
                  <label>
                    Status
                    <select name="status" defaultValue={record.status}>
                      <option>Open</option>
                      <option>Closed</option>
                    </select>
                  </label>
                  <label>
                    Next follow-up
                    <input type="date" name="follow_up" defaultValue={record.follow_up || ''} />
                  </label>
                </div>
                <div className="controls">
                  <button disabled={busy} type="button" onClick={() => setUpdating(false)}>
                    Cancel
                  </button>
                  <button disabled={busy} className="primary">
                    Save follow-up
                  </button>
                </div>
              </form>
            </section>
          )}
        </>
      ) : (
        <>
          <section className="controls">
            <label>
              Employee
              <select value={employee} onChange={(e) => setEmployee(e.target.value)}>
                <option value="">All employees</option>
                {employees.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Record type
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">All types</option>
                {kinds.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Status
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Any status</option>
                <option>Open</option>
                <option>Closed</option>
              </select>
            </label>
            <button
              className="primary"
              onClick={() => {
                setMessage('')
                setDraft(crypto.randomUUID())
              }}
            >
              New record
            </button>
          </section>
          <section>
            <h2>Records ({filtered.length})</h2>
            {filtered.length ? (
              <ul className="divide-y">
                {filtered.map((r) => (
                  <li className="py-3" key={r.id}>
                    <button
                      onClick={() => {
                        setSelected(r.id)
                        setMessage('')
                      }}
                    >
                      {r.name} · {r.title}
                    </button>
                    <p>
                      {r.kind} · {r.occurred_on} · {r.status}
                      {r.follow_up && ' · Follow-up ' + r.follow_up}
                      {r.status === 'Open' && r.follow_up && r.follow_up < today && ' (overdue)'}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No matching personnel records.</p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
