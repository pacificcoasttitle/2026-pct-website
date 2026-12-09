"use client"

import { useState, type FormEvent } from "react"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

export function ContactPageForm() {
  const [sending, setSending] = useState(false)
  const [feedback, setFeedback] = useState("")

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return
    const form = event.currentTarget
    const data = new FormData(form)
    const inquiry = form.querySelector<HTMLSelectElement>("#inquiryType")!
    setSending(true)
    setFeedback("")
    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: [data.get("firstName"), data.get("lastName")].join(" ").trim(),
          email: data.get("email"),
          phone: data.get("phone"),
          type: inquiry.value === "open-escrow" ? "escrow" : "general",
          message: inquiry.selectedOptions[0].text + "\n\n" + data.get("message"),
        }),
      })
      const result = await response.json()
      if (!response.ok || !result.success) throw new Error(result.error || "Please try again.")
      form.reset()
      setFeedback("Your message was sent. Thank you for contacting Pacific Coast Title.")
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Unable to send your message. Please try again.")
    } finally {
      setSending(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <div className="grid md:grid-cols-2 gap-6">
        <div>
          <label htmlFor="firstName" className="block text-sm font-semibold text-secondary mb-2">
            First Name *
          </label>
          <Input id="firstName" name="firstName" type="text" placeholder="John" required className="h-12" />
        </div>
        <div>
          <label htmlFor="lastName" className="block text-sm font-semibold text-secondary mb-2">
            Last Name *
          </label>
          <Input id="lastName" name="lastName" type="text" placeholder="Smith" required className="h-12" />
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div>
          <label htmlFor="email" className="block text-sm font-semibold text-secondary mb-2">
            Email *
          </label>
          <Input id="email" name="email" type="email" placeholder="john@example.com" required className="h-12" />
        </div>
        <div>
          <label htmlFor="phone" className="block text-sm font-semibold text-secondary mb-2">
            Phone
          </label>
          <Input id="phone" name="phone" type="tel" placeholder="(555) 555-5555" className="h-12" />
        </div>
      </div>

      <div>
        <label htmlFor="inquiryType" className="block text-sm font-semibold text-secondary mb-2">
          What can we help you with? *
        </label>
        <select
          id="inquiryType" name="inquiryType"
          required
          className="w-full h-12 px-4 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
        >
          <option value="">Select an option...</option>
          <option value="open-escrow">Open an Escrow</option>
          <option value="rate-quote">Get a Rate Quote</option>
          <option value="existing-transaction">Question About Existing Transaction</option>
          <option value="general">General Question</option>
          <option value="agent-partner">Become an Agent Partner</option>
          <option value="other">Other</option>
        </select>
      </div>

      <div>
        <label htmlFor="message" className="block text-sm font-semibold text-secondary mb-2">
          Message *
        </label>
        <Textarea
          id="message" name="message"
          placeholder="Tell us about your needs or questions..."
          rows={5}
          required
          className="resize-none"
        />
      </div>

      <div className="flex flex-col sm:flex-row gap-4">
        <Button type="submit" disabled={sending} size="lg" className="bg-primary hover:bg-primary/90">
          {sending ? "Sending…" : "Send Message"}
          <ArrowRight className="w-4 h-4 ml-2" />
        </Button>
        <p className="text-sm text-gray-500 self-center">
          We typically respond within 1 business day
        </p>
      </div>
      {feedback && <p role="status">{feedback}</p>}
    </form>
  )
}
