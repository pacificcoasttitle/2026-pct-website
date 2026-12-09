import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { TESSA_COOKIE, isValidSession, isAuthRequired } from "@/lib/tessa-auth"

import { z } from "zod"
import { SYSTEM_PROMPT } from "@/lib/tessa/chat-prompt"
import { EXTRACTION_SYSTEM_PROMPT, SUMMARY_SYSTEM_PROMPT } from "@/lib/tessa/tessa-prompts"
import { generateMarketingCopy, MarketingAiFailure } from "@/lib/marketing-ai-client"

const input = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant", "system"]),
    content: z.string().min(1).max(250000),
  })).min(1),
  request_type: z.enum(["chat", "repair", "prelim_extract", "prelim_summarize", "prelim_cheatsheet"]).default("chat"),
})

export async function POST(request: Request) {
  if (isAuthRequired()) {
    const jar = await cookies()
    const session = jar.get(TESSA_COOKIE)?.value
    if (!isValidSession(session)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }
  }

  const parsed = input.safeParse(await request.json().catch(() => null))
  if (!parsed.success || parsed.data.messages.at(-1)?.role !== "user") {
    return NextResponse.json({ reply: "Enter a question to ask TESSA." }, { status: 400 })
  }

  const { request_type, messages } = parsed.data
  const extract = request_type === "prelim_extract"
  const summarize = request_type === "prelim_summarize"
  const prompt = extract ? EXTRACTION_SYSTEM_PROMPT : summarize ? SUMMARY_SYSTEM_PROMPT : SYSTEM_PROMPT
  try {
    const result = await generateMarketingCopy({
      apiKey: process.env.OPENAI_API_KEY || "",
      messages: [{ role: "system", content: prompt }, ...messages.filter(m => m.role !== "system").slice(-24)],
      maxTokens: extract ? 4000 : 1500,
      temperature: extract ? 0 : 0.25,
      json: extract,
    }, {timeoutMs: extract ? 55000 : 30000})
    return NextResponse.json({ reply: result.text })
  } catch (error) {
    return NextResponse.json({ reply: "TESSA could not complete this request. Please try again or call (866) 724-1050." },
      { status: error instanceof MarketingAiFailure ? error.status : 503 })
  }
}

export const maxDuration = 60
