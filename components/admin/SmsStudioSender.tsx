"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Phone,
  RotateCcw,
  Send,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react'

interface ContentType {
  key:            string
  name:           string
  desc:           string
  width:          number
  height:         number
  defaultMessage: string
}

const CONTENT_TYPES: ContentType[] = [
  {
    key:            'social',
    name:           'Social Post',
    desc:           '1080 × 1080',
    width:          1080,
    height:         1080,
    defaultMessage: "Here's your custom social media post! Share it on your feed to keep clients engaged.",
  },
  {
    key:            'story',
    name:           'IG Story',
    desc:           '1080 × 1920',
    width:          1080,
    height:         1920,
    defaultMessage: "Here's your Instagram Story for the week. Tap and post — it's sized and ready.",
  },
  {
    key:            'calendar',
    name:           'Calendar',
    desc:           '8.5″ × 11″',
    width:          2550,
    height:         3300,
    defaultMessage: "Here's this month's calendar. Print it for your office or send to your top clients.",
  },
  {
    key:            'flyer',
    name:           'Marketing Flyer',
    desc:           '8.5″ × 11″',
    width:          2550,
    height:         3300,
    defaultMessage: "Here's a marketing flyer you can hand out, email, or post.",
  },
]

const STORAGE_KEY = 'pct.sms-studio.content-type'

/** Max long-edge for re-encoded MMS images. Twilio recommends <1MB attachments. */
const MAX_DIMENSION   = 1600
const JPEG_QUALITY    = 0.85
/** Skip recompression for files already comfortably small. */
const SKIP_BYTES      = 800 * 1024

/**
 * Downscale + recompress an image in the browser before upload.
 * Uses canvas → toBlob (JPEG). Falls back to the original file on any
 * failure; the caller catches and the upload still attempts.
 */
async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  if (file.type === 'image/gif') return file // preserve animation
  if (file.size <= SKIP_BYTES)    return file

  const dataUrl: string = await new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload  = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(file)
  })

  const img: HTMLImageElement = await new Promise((resolve, reject) => {
    const i = new Image()
    i.onload  = () => resolve(i)
    i.onerror = () => reject(new Error('Could not decode image'))
    i.src = dataUrl
  })

  const longest = Math.max(img.width, img.height)
  const scale   = longest > MAX_DIMENSION ? MAX_DIMENSION / longest : 1
  const w = Math.round(img.width  * scale)
  const h = Math.round(img.height * scale)

  const canvas = document.createElement('canvas')
  canvas.width  = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return file
  ctx.drawImage(img, 0, 0, w, h)

  const blob: Blob | null = await new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/jpeg', JPEG_QUALITY)
  })
  if (!blob) return file
  // If recompression actually made it bigger (rare), keep original.
  if (blob.size >= file.size) return file

  const newName = file.name.replace(/\.(png|webp|heic|heif|tiff?|bmp|jpg|jpeg)$/i, '') + '.jpg'
  return new File([blob], newName, { type: 'image/jpeg', lastModified: Date.now() })
}

type Mode = 'mms' | 'text'
type SendMode = 'single' | 'per-image' | 'all'

export interface RepOption {
  slug: string
  name: string
  first_name: string
  sms_code: string
  mobile: string | null
}

interface Props {
  repCount: number
  reps: RepOption[]
  /** Called after a send completes (success OR failure) with the new log id. */
  onSendComplete?: (logId: number) => void
}

interface UploadedImage {
  url: string
  name: string
  previewUrl: string
  uploading: boolean
  error?: string
  repSlug: string   // which rep this image is assigned to
}

interface RecipientResult {
  name?:     string
  phone?:    string
  sms_code?: string
  status?:   string
  error?:    string
}

interface SendResult {
  success?: boolean
  total?: number
  successful?: number
  failed?: number
  error?: string
  target?: { name?: string; phone?: string; sms_code?: string | null }
  recipients?: RecipientResult[]
  log_id?: number
  [key: string]: unknown
}

export function SmsStudioSender({ repCount, reps, onSendComplete }: Props) {
  const [mode, setMode]           = useState<Mode>('mms')
  const [sendMode, setSendMode]   = useState<SendMode>('single')
  const [singleRepSlug, setSingleRepSlug] = useState(reps[0]?.slug ?? '')
  const [contentType, setContentType] = useState<ContentType>(CONTENT_TYPES[0])
  const [message, setMessage]     = useState(CONTENT_TYPES[0].defaultMessage)
  const [messageDirty, setMessageDirty] = useState(false)
  const [previewOnly, setPreviewOnly] = useState(true)
  const [testPhone, setTestPhone] = useState('')
  const [images, setImages]       = useState<UploadedImage[]>([])
  const [dragging, setDragging]   = useState(false)
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState('')
  const [result, setResult]       = useState<SendResult | null>(null)
  const [confirming, setConfirming] = useState(false)

  // Restore last-used content type from localStorage
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY)
      if (!saved) return
      const match = CONTENT_TYPES.find((c) => c.key === saved)
      if (match) {
        setContentType(match)
        // Only auto-fill the message if the user hasn't typed anything custom
        setMessage((current) => current === CONTENT_TYPES[0].defaultMessage ? match.defaultMessage : current)
      }
    } catch { /* ignore SSR / private mode */ }
  }, [])

  function selectContentType(next: ContentType) {
    setContentType(next)
    try { window.localStorage.setItem(STORAGE_KEY, next.key) } catch { /* ignore */ }
    if (!messageDirty) {
      setMessage(next.defaultMessage)
    }
  }

  function resetMessageToDefault() {
    setMessage(contentType.defaultMessage)
    setMessageDirty(false)
  }

  const fileInputRef = useRef<HTMLInputElement>(null)
  const readyImages  = images.filter((i) => i.url && !i.error)

  const repBySlug = useMemo(() => {
    const m: Record<string, RepOption> = {}
    reps.forEach((r) => { m[r.slug] = r })
    return m
  }, [reps])

  const singleRep    = repBySlug[singleRepSlug]
  const previewRep   =
    sendMode === 'single'   ? singleRep :
    sendMode === 'per-image' ? repBySlug[images[0]?.repSlug || singleRepSlug] || singleRep :
    reps[0]

  const charCount   = message.length
  const isMultiPart = charCount > 160

  // ── Upload (with optional sms_code prefix so Render routes correctly) ──
  async function uploadFile(file: File, repSlug: string) {
    if (!file.type.startsWith('image/')) return
    const previewUrl = URL.createObjectURL(file)
    setImages((prev) => [...prev, { url: '', name: file.name, previewUrl, uploading: true, repSlug }])
    try {
      // Downscale + recompress before upload. Vercel's serverless body
      // limit is 4.5MB and Twilio recommends <1MB MMS attachments;
      // the original file shape ("Unexpected token R" → Vercel 413
      // "Request Entity Too Large" HTML page) is what was breaking
      // sends for large camera photos. Result is JPEG ~0.85 quality,
      // max 1600px on the long edge.
      const compressed = await compressImage(file).catch(() => file)

      const form = new FormData()
      form.append('file', compressed)
      const code = repBySlug[repSlug]?.sms_code
      if (code) form.append('prefix', code)
      const res = await fetch('/api/admin/sms/upload', { method: 'POST', body: form })

      // Defensive: if the platform returns an HTML error page (e.g. 413,
      // gateway timeout) res.json() throws "Unexpected token …". Read
      // the body once as text and try to parse so we surface a useful
      // message instead of a cryptic JSON error.
      const raw = await res.text()
      let data: { url?: string; error?: string } = {}
      try { data = raw ? JSON.parse(raw) : {} }
      catch {
        const friendly = res.status === 413
          ? `Image is too large for upload (Vercel limit ~4.5MB). Try a smaller photo.`
          : `Upload failed (HTTP ${res.status}). ${raw.slice(0, 80)}`
        throw new Error(friendly)
      }
      if (!res.ok) throw new Error(data.error || `Upload failed (HTTP ${res.status})`)
      if (!data.url) throw new Error('Upload succeeded but no URL was returned.')

      setImages((p) => p.map((img) => img.previewUrl === previewUrl
        ? { ...img, url: data.url!, uploading: false }
        : img,
      ))
    } catch (err) {
      setImages((p) => p.map((img) => img.previewUrl === previewUrl
        ? { ...img, uploading: false, error: err instanceof Error ? err.message : 'Failed' }
        : img,
      ))
    }
  }

  // Re-upload an image after the user reassigns it to a different rep so the
  // filename prefix actually changes (Render reads the prefix off the URL).
  async function reuploadAs(img: UploadedImage, newSlug: string) {
    try {
      const blob = await (await fetch(img.previewUrl)).blob()
      const file = new File([blob], img.name, { type: blob.type })
      // Drop the old row and re-upload with the new prefix
      setImages((p) => p.filter((x) => x.previewUrl !== img.previewUrl))
      await uploadFile(file, newSlug)
    } catch {
      setImages((p) => p.map((x) => x.previewUrl === img.previewUrl
        ? { ...x, error: 'Re-upload failed' }
        : x,
      ))
    }
  }

  // Try to guess which rep an image belongs to from its filename.
  //   - "C-9_anything.jpg" / "C9.jpg" / "c-9.png" → match by sms_code
  //   - "David Gomez post.jpg" / "david-gomez.jpg" → match by first name, then full name
  function guessRepFromFilename(filename: string): string | null {
    const stem = filename.replace(/\.[^/.]+$/, '').toLowerCase()
    if (!stem) return null

    // 1. SMS code pattern (preferred — explicit)
    const codeMatch = stem.match(/(?:^|[^a-z0-9])c-?(\d+)(?:[^a-z0-9]|$)/)
    if (codeMatch) {
      const want = `c-${codeMatch[1]}`
      const hit = reps.find((r) => r.sms_code.toLowerCase().replace('-', '-') === want
        || r.sms_code.toLowerCase().replace('-', '') === `c${codeMatch[1]}`)
      if (hit) return hit.slug
    }

    // 2. Token-based name match
    const tokens = stem.split(/[^a-z0-9]+/).filter(Boolean)
    for (const r of reps) {
      const first = r.first_name.toLowerCase()
      const last  = r.name.toLowerCase().split(' ').pop() || ''
      if (tokens.includes(first) && (!last || tokens.includes(last))) return r.slug
    }
    for (const r of reps) {
      const first = r.first_name.toLowerCase()
      if (tokens.includes(first)) return r.slug
    }
    return null
  }

  function pickTargetSlug(file: File): string {
    if (sendMode === 'single') return singleRepSlug
    if (sendMode === 'all')    return reps[0]?.slug || ''
    // per-image: try filename auto-detect first, fall back to first rep
    const guessed = guessRepFromFilename(file.name)
    return guessed || reps[0]?.slug || ''
  }

  function handleFiles(files: FileList | null) {
    if (!files) return
    Array.from(files).forEach((f) => uploadFile(f, pickTargetSlug(f)))
  }

  const onDragOver  = useCallback((e: React.DragEvent) => { e.preventDefault(); setDragging(true) }, [])
  const onDragLeave = useCallback(() => setDragging(false), [])
  const onDrop      = useCallback((e: React.DragEvent) => {
    e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [singleRepSlug, sendMode])

  function removeImage(previewUrl: string) {
    URL.revokeObjectURL(previewUrl)
    setImages((p) => p.filter((img) => img.previewUrl !== previewUrl))
  }

  // ── Validate + open confirm modal (or send immediately for safe paths) ──
  function attemptSend(e: React.FormEvent) {
    e.preventDefault()
    setError(''); setResult(null)
    if (!message.trim()) { setError('Message text is required.'); return }
    if (mode === 'mms') {
      if (images.length === 0) { setError('Add at least one image for MMS.'); return }
      if (images.some((i) => i.uploading)) { setError('Wait for uploads to finish.'); return }
      if (images.some((i) => i.error)) { setError('Remove failed uploads first.'); return }
      if (sendMode === 'all' && images.length > 1) {
        setError('In "Send to all reps" mode, only the first image is used. Remove the extras or switch to per-image mode.')
        return
      }
      if (sendMode === 'single' && !singleRepSlug) { setError('Select a rep.'); return }
      if (sendMode === 'per-image' && images.some((i) => !i.repSlug)) { setError('Assign every image to a rep.'); return }
    }
    if (mode === 'text' && sendMode === 'single' && !singleRepSlug) { setError('Select a rep.'); return }

    // Risky path: live broadcast or live per-image without test phone
    const isBroadcast = sendMode === 'all' || sendMode === 'per-image'
    const isLiveBroadcast = !previewOnly && !testPhone && isBroadcast
    if (isLiveBroadcast) { setConfirming(true); return }

    void doSend()
  }

  async function doSend() {
    setConfirming(false); setLoading(true)
    try {
      const payload: Record<string, unknown> = {
        mode,
        message,
        preview_mode: previewOnly,
        test_phone: testPhone || undefined,
      }
      if (mode === 'mms') {
        payload.imageUrls = images.filter((i) => i.url).map((i) => i.url)
        if (sendMode === 'per-image') payload.imageRepSlugs = images.filter((i) => i.url).map((i) => i.repSlug)
        payload.send_to_all = sendMode === 'all'
        if (sendMode === 'single') payload.single_rep_slug = singleRepSlug
      } else {
        if (sendMode === 'single') payload.single_rep_slug = singleRepSlug
      }

      const res  = await fetch('/api/admin/sms-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json()) as SendResult
      if (!res.ok) {
        setError(String(data.error || 'Failed to send'))
        if (data.log_id && onSendComplete) onSendComplete(data.log_id)
        return
      }
      setResult(data)
      if (data.log_id && onSendComplete) onSendComplete(data.log_id)

      // Clear the staged images after a real (non-preview) send that
      // succeeded for at least one recipient. This prevents the operator
      // from accidentally re-sending the same MMS by clicking Send again.
      // Preview sends and full failures keep the images so the user can
      // iterate / retry without re-uploading.
      const sentSomething = (data.successful ?? (data.success ? 1 : 0)) > 0
      if (mode === 'mms' && !previewOnly && sentSomething) {
        setImages([])
      }
    } catch {
      setError('Network error.')
    } finally {
      setLoading(false)
    }
  }

  // ── Outgoing body preview (mirrors Render's prepended greeting) ──
  const outgoingBody = previewRep
    ? `Hi ${previewRep.first_name}! ${message}`
    : message

  return (
    <div className="rounded-2xl border border-gray-100 bg-white shadow-sm overflow-hidden min-h-[640px] flex flex-col">

      {/* ── Top bar ──────────────────────────────────────────── */}
      <div className="px-6 py-3 border-b border-gray-100 flex items-center justify-between gap-4 bg-white sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <MessageSquare className="w-5 h-5 text-[#f26b2b]" />
          <h2 className="text-lg font-bold text-[#03374f]">SMS Studio</h2>
          <span className="text-xs text-gray-400">{repCount} reps</span>
        </div>
        <div className="flex items-center gap-3">
          {/* Mode toggle */}
          <div className="flex items-center bg-[#f0ede9] rounded-xl p-1 gap-1">
            <button type="button" onClick={() => setMode('mms')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${mode === 'mms' ? 'bg-[#03374f] text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
              <ImageIcon className="w-4 h-4" /> MMS
            </button>
            <button type="button" onClick={() => setMode('text')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold transition-all ${mode === 'text' ? 'bg-[#03374f] text-white shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}>
              <MessageSquare className="w-4 h-4" /> Text
            </button>
          </div>
        </div>
      </div>

      <form onSubmit={attemptSend} className="flex-1 flex flex-col">
        <div className="flex-1 flex divide-x divide-gray-100">

          {/* ═══════ LEFT: Compose + Drop Zone ═══════ */}
          <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
            <div className="p-6 space-y-5 flex-1">

              {/* ── Content Type selector (MMS only) ─────────── */}
              {mode === 'mms' && (
                <div>
                  <label className="text-sm font-bold text-[#03374f] block mb-2">What are you sending?</label>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                    {CONTENT_TYPES.map((c) => {
                      const active = contentType.key === c.key
                      return (
                        <button
                          key={c.key}
                          type="button"
                          onClick={() => selectContentType(c)}
                          className={`flex flex-col items-start gap-1 px-3 py-2.5 rounded-xl border text-left transition-all ${
                            active
                              ? 'bg-[#03374f] border-[#03374f] text-white'
                              : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300'
                          }`}
                        >
                          <span className={`text-xs font-bold ${active ? 'text-white' : 'text-[#03374f]'}`}>
                            {c.name}
                          </span>
                          <span className={`text-[10px] ${active ? 'text-white/70' : 'text-gray-400'}`}>
                            {c.desc}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  <p className="mt-1.5 text-[11px] text-gray-500">
                    Picking a type sets the preview frame size and pre-fills the message below.
                  </p>
                </div>
              )}

              {/* ── Send Mode selector ── */}
              <div>
                <label className="text-sm font-bold text-[#03374f] block mb-2">Who receives this?</label>
                <div className="grid grid-cols-3 gap-2">
                  <button type="button" onClick={() => setSendMode('single')}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${sendMode === 'single' ? 'bg-[#03374f] border-[#03374f] text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}>
                    <User className="w-4 h-4" /> Single rep
                  </button>
                  <button type="button" onClick={() => setSendMode('per-image')} disabled={mode === 'text'}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${sendMode === 'per-image' ? 'bg-[#03374f] border-[#03374f] text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'} disabled:opacity-40 disabled:cursor-not-allowed`}>
                    <Users className="w-4 h-4" /> Per-image
                  </button>
                  <button type="button" onClick={() => setSendMode('all')}
                    className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${sendMode === 'all' ? 'bg-[#03374f] border-[#03374f] text-white' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'}`}>
                    <Users className="w-4 h-4" /> All reps
                  </button>
                </div>

                {sendMode === 'single' && (
                  <div className="mt-3">
                    <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-1">Rep</label>
                    <select value={singleRepSlug} onChange={(e) => setSingleRepSlug(e.target.value)}
                      className="w-full h-10 px-3 bg-white border border-gray-200 rounded-xl text-sm">
                      {reps.map((r) => (
                        <option key={r.slug} value={r.slug}>
                          {r.name} ({r.sms_code}){r.mobile ? '' : ' — no mobile'}
                        </option>
                      ))}
                    </select>
                    {singleRep && !singleRep.mobile && (
                      <p className="mt-1 text-[11px] text-amber-600">No mobile on file for {singleRep.name}. Add a Test Phone below to send.</p>
                    )}
                  </div>
                )}

                {sendMode === 'all' && (
                  <p className="mt-2 text-[11px] text-gray-500">
                    Sends the same image + message to every active rep&apos;s mobile ({reps.length}).
                  </p>
                )}
                {sendMode === 'per-image' && mode === 'mms' && (
                  <p className="mt-2 text-[11px] text-gray-500">
                    Each image goes to its assigned rep. The rep&apos;s code is baked into the image filename so the SMS service routes correctly.
                  </p>
                )}
              </div>

              {/* Message textarea */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-sm font-bold text-[#03374f]">Your message</label>
                  <div className="flex items-center gap-2">
                    {messageDirty && mode === 'mms' && (
                      <button type="button" onClick={resetMessageToDefault}
                        className="flex items-center gap-1 text-[11px] text-gray-500 hover:text-[#f26b2b]">
                        <RotateCcw className="w-3 h-3" /> Reset to {contentType.name} default
                      </button>
                    )}
                    <span className={`text-xs font-medium ${isMultiPart ? 'text-amber-600' : 'text-gray-400'}`}>
                      {charCount}/160{isMultiPart ? ' (multi-part)' : ''}
                    </span>
                  </div>
                </div>
                <textarea
                  rows={mode === 'text' ? 8 : 4}
                  value={message}
                  onChange={(e) => { setMessage(e.target.value); setMessageDirty(true) }}
                  className="w-full px-4 py-3 bg-[#f8f6f3] border border-gray-200 rounded-xl text-sm focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#03374f]/15 focus:border-[#03374f]/40 resize-none leading-relaxed"
                  placeholder="Type your message…"
                />
                <p className="mt-1.5 text-[11px] text-gray-500">
                  Outgoing SMS starts with <code className="bg-gray-100 px-1 rounded">Hi {`{first_name}`}!</code> automatically — you don&apos;t need to type it.
                </p>
              </div>

              {/* ── Drag & Drop + Image Grid (MMS only) ── */}
              {mode === 'mms' && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-sm font-bold text-[#03374f]">
                      Images
                      {readyImages.length > 0 && (
                        <span className="ml-2 text-xs font-normal text-gray-400">
                          {readyImages.length} uploaded
                        </span>
                      )}
                    </label>
                    {images.length > 0 && (
                      <button type="button" onClick={() => fileInputRef.current?.click()}
                        className="text-xs text-[#f26b2b] hover:underline font-semibold">+ Add more</button>
                    )}
                  </div>

                  {/* Drop zone */}
                  <div
                    onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}
                    onClick={() => images.length === 0 && fileInputRef.current?.click()}
                    className={`rounded-xl border-2 border-dashed transition-all ${
                      dragging
                        ? 'border-[#f26b2b] bg-[#f26b2b]/5 scale-[1.005]'
                        : images.length === 0
                          ? 'border-gray-200 bg-[#f8f6f3] hover:border-gray-300 cursor-pointer'
                          : 'border-gray-200 bg-[#f8f6f3]'
                    }`}
                  >
                    {images.length === 0 ? (
                      <div className="py-12 flex flex-col items-center gap-3 select-none">
                        <div className="w-16 h-16 rounded-2xl bg-white border border-gray-200 flex items-center justify-center">
                          <Upload className="w-7 h-7 text-gray-300" />
                        </div>
                        <div className="text-center">
                          <p className="text-sm font-semibold text-gray-600">Drop images here</p>
                          <p className="text-xs text-gray-400 mt-1">{contentType.name} · {contentType.desc} · JPG, PNG, GIF</p>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3">
                        <div className="grid grid-cols-3 gap-3">
                          {images.map((img) => (
                            <div key={img.previewUrl}
                              className="rounded-lg bg-white border border-gray-200 overflow-hidden flex flex-col">
                              <div className="relative bg-gray-100"
                                style={{ aspectRatio: `${contentType.width}/${contentType.height}` }}>
                                <img src={img.previewUrl} alt={img.name}
                                  className={`w-full h-full object-cover transition-opacity ${img.uploading ? 'opacity-40' : 'opacity-100'}`} />
                                {img.uploading && (
                                  <div className="absolute inset-0 flex items-center justify-center">
                                    <Loader2 className="w-5 h-5 text-[#03374f] animate-spin" />
                                  </div>
                                )}
                                {img.error && (
                                  <div className="absolute inset-0 bg-red-900/60 flex flex-col items-center justify-center gap-1 px-2 text-center">
                                    <AlertCircle className="w-4 h-4 text-red-200" />
                                    <p className="text-[9px] text-red-200 leading-tight">{img.error}</p>
                                  </div>
                                )}
                                {!img.uploading && (
                                  <button type="button" onClick={(e) => { e.stopPropagation(); removeImage(img.previewUrl) }}
                                    className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70">
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                              {/* Per-image rep assignment (per-image mode only) */}
                              <div className="p-2 border-t border-gray-100 bg-[#f8f6f3]">
                                {sendMode === 'per-image' ? (
                                  <select
                                    value={img.repSlug}
                                    disabled={img.uploading}
                                    onChange={(e) => {
                                      const newSlug = e.target.value
                                      // Only re-upload if the prefix actually changes
                                      const oldCode = repBySlug[img.repSlug]?.sms_code
                                      const newCode = repBySlug[newSlug]?.sms_code
                                      if (oldCode !== newCode) {
                                        void reuploadAs(img, newSlug)
                                      } else {
                                        setImages((p) => p.map((x) => x.previewUrl === img.previewUrl ? { ...x, repSlug: newSlug } : x))
                                      }
                                    }}
                                    className="w-full h-8 px-2 text-[11px] bg-white border border-gray-200 rounded-md"
                                  >
                                    {reps.map((r) => (
                                      <option key={r.slug} value={r.slug}>
                                        {r.name.split(' ')[0]} ({r.sms_code})
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <p className="text-[10px] text-gray-500 truncate" title={img.name}>
                                    {sendMode === 'single' && singleRep
                                      ? `→ ${singleRep.name} (${singleRep.sms_code})`
                                      : sendMode === 'all'
                                        ? `→ All ${reps.length} reps`
                                        : img.name}
                                  </p>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden"
                    onChange={(e) => handleFiles(e.target.files)} />
                </div>
              )}

              {/* ── Send Settings ── */}
              <div className="bg-[#f8f6f3] rounded-xl p-5 space-y-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Send Settings</p>
                <label className="flex items-start gap-3 cursor-pointer">
                  <input type="checkbox" checked={previewOnly} onChange={(e) => setPreviewOnly(e.target.checked)}
                    className="w-5 h-5 mt-0.5 rounded accent-[#f26b2b]" />
                  <div>
                    <p className="text-sm font-semibold text-gray-700">Preview mode</p>
                    <p className="text-xs text-gray-400">Sends a single SMS to your test phone instead of the real recipient(s). Safe for testing.</p>
                  </div>
                </label>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1.5">
                    Test Phone <span className="text-gray-400 font-normal">(required when Preview is on)</span>
                  </label>
                  <div className="relative max-w-xs">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                    <input type="text" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} placeholder="+18186965791"
                      className="w-full h-10 pl-10 pr-4 bg-white border border-gray-200 rounded-xl text-sm" />
                  </div>
                  <p className="mt-1 text-[11px] text-gray-500">From: +1 818 696 5791 (Twilio)</p>
                </div>
                {!previewOnly && (sendMode === 'all' || sendMode === 'per-image') && !testPhone && (
                  <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-100 text-xs text-red-700">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <span>
                      <strong>Live broadcast.</strong> This will text every targeted rep on their personal mobile.
                      You will be asked to confirm.
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ═══════ RIGHT: Phone Preview ═══════ */}
          <div className="w-[320px] flex-shrink-0 bg-[#f0ede9] flex flex-col items-center justify-start p-6 overflow-y-auto">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-4 self-start">
              Phone Preview {previewRep && <span className="text-gray-500 normal-case font-medium">— as {previewRep.first_name} would receive it</span>}
            </p>

            {/* iPhone frame */}
            <div className="w-[260px] bg-[#1c1c1e] rounded-[2.5rem] p-3">
              <div className="w-24 h-5 bg-[#1c1c1e] rounded-full mx-auto mb-2 relative">
                <div className="w-16 h-3.5 bg-black rounded-full absolute top-0.5 left-1/2 -translate-x-1/2" />
              </div>
              <div className="bg-[#f2f2f7] rounded-[1.8rem] overflow-hidden min-h-[380px] flex flex-col">
                <div className="bg-[#f2f2f7] px-5 pt-2 pb-1 flex items-center justify-between text-[9px] font-semibold text-gray-600">
                  <span>PCT</span>
                  <span>Text Message</span>
                  <span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div className="flex-1 p-3 flex flex-col justify-end gap-2">
                  {mode === 'mms' && images[0] && (
                    <div className="self-start max-w-[90%]">
                      <img src={images[0].previewUrl} alt="Preview"
                        className="rounded-2xl object-cover"
                        style={{
                          maxHeight: '180px',
                          aspectRatio: `${contentType.width}/${contentType.height}`,
                        }} />
                    </div>
                  )}
                  {message && (
                    <div className="self-start max-w-[90%]">
                      <div className="bg-[#e5e5ea] text-black text-xs rounded-2xl rounded-bl-md px-3.5 py-2.5 leading-relaxed">
                        {outgoingBody}
                      </div>
                    </div>
                  )}
                  {!message && !images[0] && (
                    <p className="text-[10px] text-gray-400 text-center py-8">Preview will appear here</p>
                  )}
                </div>
                <div className="bg-white border-t border-gray-200 px-3 py-2 flex items-center gap-2">
                  <div className="flex-1 h-6 bg-gray-100 rounded-full" />
                  <div className="w-6 h-6 rounded-full bg-blue-500 flex items-center justify-center">
                    <Send className="w-3 h-3 text-white" />
                  </div>
                </div>
              </div>
              <div className="w-24 h-1 bg-gray-400 rounded-full mx-auto mt-2" />
            </div>

            {/* Mode badge */}
            <div className={`mt-4 px-4 py-2 rounded-xl text-xs font-semibold ${previewOnly ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>
              {previewOnly ? 'Preview Mode ON' : 'LIVE Mode'}
              {testPhone && <span className="ml-1 text-gray-500">· {testPhone}</span>}
            </div>

            {mode === 'mms' && images.length > 0 && (
              <div className="mt-3 text-center">
                <p className="text-xs text-gray-500 font-medium">{readyImages.length} of {images.length} ready</p>
                {images.some((i) => i.uploading) && <p className="text-[10px] text-blue-500 mt-0.5">Uploading…</p>}
              </div>
            )}
          </div>
        </div>

        {/* ── Bottom bar ─────────────────────────────────────── */}
        <div className="px-6 py-4 border-t border-gray-100 bg-white flex items-start gap-4">
          {error && (
            <div className="p-2.5 bg-red-50 border border-red-100 rounded-xl text-sm text-red-600 flex-1">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{error}</span>
                <button type="button" onClick={() => setError('')} className="ml-auto"><X className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          )}
          {result && (
            <div className={`p-2.5 rounded-xl text-sm flex-1 border ${
              result.success
                ? 'bg-emerald-50 border-emerald-100 text-emerald-700'
                : 'bg-amber-50 border-amber-100 text-amber-800'
            }`}>
              <div className="flex items-center gap-2">
                {result.success
                  ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  : <AlertCircle  className="w-4 h-4 flex-shrink-0" />}
                <span>
                  {result.target?.name
                    ? `${result.success ? 'Sent' : 'Send attempted'} to ${result.target.name} (${result.target.phone})`
                    : `${result.successful ?? 0} sent · ${result.failed ?? 0} failed`}
                </span>
                <button type="button" onClick={() => setResult(null)} className="ml-auto"><X className="w-3.5 h-3.5" /></button>
              </div>
              {result.error && (
                <p className="mt-1 ml-6 text-xs opacity-90">{result.error}</p>
              )}
              {Array.isArray(result.recipients) && result.recipients.some((r) => r.status && r.status !== 'sent') && (
                <ul className="mt-2 ml-6 space-y-0.5 text-xs">
                  {result.recipients.filter((r) => r.status && r.status !== 'sent').slice(0, 5).map((r, i) => (
                    <li key={i}>
                      <strong>{r.name || r.sms_code || 'unknown'}</strong>
                      {r.phone ? ` (${r.phone})` : ''} — {r.status}{r.error ? `: ${r.error}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {!error && !result && <div className="flex-1" />}

          {(images.length > 0 || result) && (
            <button type="button" onClick={() => { setImages([]); setResult(null); setError('') }}
              className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1">
              <Trash2 className="w-3.5 h-3.5" /> Clear all
            </button>
          )}

          <button type="submit" disabled={loading}
            className="h-12 px-8 bg-[#f26b2b] hover:bg-[#e05d1e] disabled:opacity-60 text-white font-bold rounded-xl transition-all flex items-center gap-2 flex-shrink-0">
            {loading
              ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending…</>
              : <><Send className="w-4 h-4" />
                  {sendMode === 'single' ? 'Send to rep' :
                    sendMode === 'all'    ? `Send to all ${reps.length} reps` :
                                            `Send ${readyImages.length} per-image`}
                </>
            }
          </button>
        </div>
      </form>

      {/* ── Confirm modal for live broadcast ─────────────────── */}
      {confirming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl">
            <div className="flex items-start gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
                <AlertCircle className="w-5 h-5 text-red-600" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-[#03374f]">Confirm live broadcast</h3>
                <p className="text-sm text-gray-500 mt-1">
                  This will text {sendMode === 'all' ? `all ${reps.length} reps` : `${readyImages.length} reps`} on
                  their personal mobile numbers from <code className="bg-gray-100 px-1 rounded">+1 818 696 5791</code>.
                  This cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirming(false)}
                className="h-10 px-4 rounded-xl text-sm font-semibold text-gray-600 hover:bg-gray-100">
                Cancel
              </button>
              <button type="button" onClick={() => doSend()}
                className="h-10 px-5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold">
                Yes, send live
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
