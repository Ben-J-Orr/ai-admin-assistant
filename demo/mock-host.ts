// Plays the part of the content script (host page) and the OpenAI API, using fictional fixtures.
import { bookingMessages, bookingSummary, emailBlocks, reviewReplies, reviews, VENUE, wpEvents } from "./fixtures"

export type DemoSite = "collins-messages" | "collins-runsheet" | "reputation" | "atreemo" | "wpevents" | "settings"

const params = new URLSearchParams(location.search)
export const demoSite = (params.get("site") || "collins-messages") as DemoSite
const speed = Number(params.get("speed") || "1")
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms / speed))
const reply = (data: Record<string, unknown>) => window.postMessage(data, "*")

/** Lets the fake host page react to what the overlay asks it to do (highlight notes, fill fields). */
export const hostEvents = new EventTarget()

const pageInfo: Record<DemoSite, { site: string; subPage?: string } | null> = {
  "collins-messages": { site: "collins", subPage: "messages" },
  "collins-runsheet": { site: "collins", subPage: "runsheet" },
  reputation: { site: "reputation" },
  atreemo: { site: "atreemo" },
  wpevents: { site: "wpevents" },
  settings: null,
}

window.addEventListener("message", async (event) => {
  const data = event.data
  if (!data || typeof data !== "object" || typeof data.type !== "string") return

  switch (data.type) {
    case "smart-assistant-get-page-info": {
      const info = pageInfo[demoSite]
      if (info) reply({ type: "smart-assistant-page-info", ...info })
      break
    }
    case "smart-assistant-check-messages":
      reply({ type: "smart-assistant-messages-status", hasSection: true })
      break
    case "smart-assistant-dump-messages":
      reply({ type: "smart-assistant-messages-progress", status: "Opening message thread..." })
      await sleep(500)
      for (let i = 1; i <= bookingMessages.length; i++) {
        reply({ type: "smart-assistant-messages-progress", status: `Reading message ${i} of ${bookingMessages.length}...` })
        await sleep(260)
      }
      reply({ type: "smart-assistant-messages-result", ok: true, messages: bookingMessages })
      break
    case "smart-assistant-get-reviews":
      reply({ type: "smart-assistant-reviews-data", reviews, venueName: VENUE })
      break
    case "smart-assistant-draft-reply":
      await sleep(1400)
      reply({ type: "smart-assistant-draft-result", reviewId: data.reviewId, reply: reviewReplies[data.reviewId] ?? "" })
      break
    case "smart-assistant-fill-reply":
      hostEvents.dispatchEvent(new CustomEvent("fill-reply", { detail: data }))
      break
    case "smart-assistant-run-collins": {
      await sleep(700)
      const result = { keywordCount: 0, turnoverCount: 0 }
      hostEvents.dispatchEvent(new CustomEvent("run-collins", { detail: { ...data, result } }))
      reply({ type: "smart-assistant-collins-result", ...result })
      break
    }
    case "smart-assistant-clear-collins":
      hostEvents.dispatchEvent(new CustomEvent("clear-collins"))
      reply({ type: "smart-assistant-collins-cleared" })
      break
    case "smart-assistant-apply-atreemo-content":
      await sleep(900)
      hostEvents.dispatchEvent(new CustomEvent("apply-atreemo", { detail: data }))
      reply({ type: "smart-assistant-atreemo-apply-result", success: true, message: `Filled ${data.blocks?.length ?? 0} content blocks in the editor` })
      break
    case "smart-assistant-apply-wp-event":
      await sleep(900)
      hostEvents.dispatchEvent(new CustomEvent("apply-wp-event", { detail: data }))
      reply({ type: "smart-assistant-wp-events-apply-result", success: true, message: "Event details filled in. Review and publish." })
      break
  }
})

// ---- Mock OpenAI -------------------------------------------------------------

const chatAnswers: [RegExp, string][] = [
  [/diet|allerg|vegan|food/i, "One guest has a severe nut allergy and two guests are vegan; Priya asked for the mushroom wellington for them, which is fully vegan. Flag the allergy with the kitchen before service."],
  [/deposit|pay|balance|money/i, "The £180 deposit was paid on 3 November. Pre-orders and the remaining balance are due by Friday 11 December."],
  [/access|wheelchair/i, "One guest uses a wheelchair, so step-free access is essential. The Garden Room was offered because it's step-free."],
]

const realFetch = window.fetch.bind(window)
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  if (!url.startsWith("https://api.openai.com/")) return realFetch(input, init)

  const body = JSON.parse(String(init?.body ?? "{}"))
  const system: string = body.messages?.[0]?.content ?? ""
  const user: string = body.messages?.at(-1)?.content ?? ""
  let content = "{}"
  let delay = 1500

  if (system.includes("reviewing booking correspondence")) {
    content = JSON.stringify(bookingSummary)
    delay = 2200
  } else if (system.includes("COMPLETE booking correspondence")) {
    content = chatAnswers.find(([re]) => re.test(user))?.[1] ?? "Priya's party is 18 guests in the Garden Room on Friday 18 December at 7pm."
    delay = 1100
  } else if (user.startsWith("Create email content blocks")) {
    content = JSON.stringify(emailBlocks)
  } else if (user.startsWith("Create event(s)")) {
    content = JSON.stringify(wpEvents())
  } else if (system.includes("Suggest keywords")) {
    content = JSON.stringify([{ keyword: "proposal", color: "#fff3cd", synonyms: ["engagement", "propose"], ignorePhrases: [] }])
  } else if (system.includes("suggest synonyms")) {
    content = JSON.stringify(["allergic", "intolerance", "anaphylaxis", "epipen"])
  }

  await sleep(delay)
  return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}
