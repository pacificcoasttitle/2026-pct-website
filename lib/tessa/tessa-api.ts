async function requestAnalysis(requestType: 'prelim_extract' | 'prelim_summarize', prompt: string): Promise<string> {
  const response = await fetch('/api/tessa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_type: requestType, messages: [{ role: 'user', content: prompt }] }),
  })
  const result = await response.json()
  if (!response.ok || !result.reply) throw new Error(result.reply || result.error || 'TESSA could not complete the analysis.')
  return result.reply
}

export function callTessaExtract(prompt: string) {
  return requestAnalysis('prelim_extract', prompt)
}

export function callTessaSummarize(prompt: string) {
  return requestAnalysis('prelim_summarize', prompt)
}
