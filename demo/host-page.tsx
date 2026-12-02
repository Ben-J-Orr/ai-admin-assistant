// Fictional, unbranded stand-ins for the web apps the extension runs on.
import { useEffect, useState, type ReactNode } from "react"
import { CalendarDays, Inbox, LayoutGrid, Mail, MessageSquare, Search, Star, Users } from "lucide-react"
import { bookingMessages, reviews, VENUE } from "./fixtures"
import { hostEvents, type DemoSite } from "./mock-host"

const useHostEvent = <T,>(name: string, handler: (detail: T) => void) =>
  useEffect(() => {
    const fn = (e: Event) => handler((e as CustomEvent<T>).detail)
    hostEvents.addEventListener(name, fn)
    return () => hostEvents.removeEventListener(name, fn)
  }, [name, handler])

function Shell({ app, nav, active, children }: { app: string; nav: [string, typeof Inbox][]; active: number; children: ReactNode }) {
  return (
    <div className="flex h-screen bg-slate-50 text-slate-800 font-sans">
      <aside className="w-56 shrink-0 bg-slate-900 text-slate-300 flex flex-col">
        <div className="px-5 py-5 flex items-center gap-2 text-white font-semibold tracking-tight">
          <span className="h-7 w-7 rounded-md bg-gradient-to-br from-sky-400 to-indigo-500" />
          {app}
        </div>
        <nav className="px-3 space-y-1">
          {nav.map(([label, Icon], i) => (
            <div key={label} className={`flex items-center gap-3 rounded-md px-3 py-2 text-sm ${i === active ? "bg-slate-800 text-white" : ""}`}>
              <Icon className="h-4 w-4" />
              {label}
            </div>
          ))}
        </nav>
        <div className="mt-auto px-5 py-4 text-xs text-slate-500">{VENUE}</div>
      </aside>
      <main className="flex-1 overflow-hidden flex flex-col">
        <header className="h-14 border-b bg-white flex items-center px-6 gap-3">
          <div className="flex items-center gap-2 rounded-md bg-slate-100 px-3 py-1.5 text-sm text-slate-400 w-80">
            <Search className="h-4 w-4" /> Search
          </div>
          <div className="ml-auto h-8 w-8 rounded-full bg-slate-200" />
        </header>
        <div className="flex-1 overflow-auto p-6">{children}</div>
      </main>
    </div>
  )
}

const bookingNav: [string, typeof Inbox][] = [
  ["Diary", CalendarDays],
  ["Run sheet", LayoutGrid],
  ["Enquiries", Inbox],
  ["Guests", Users],
]

function MessagesHost() {
  return (
    <Shell app="Bookings" nav={bookingNav} active={2}>
      <div className="max-w-3xl">
        <div className="text-xs uppercase tracking-wider text-slate-400">Booking XMS-4821</div>
        <h1 className="text-2xl font-semibold mt-1">Priya Shah · Christmas party</h1>
        <div className="text-sm text-slate-500 mt-1">Fri 18 Dec 2026 · 7:00pm · 18 guests · Garden Room</div>
        <div className="flex gap-6 border-b mt-6 text-sm">
          <span className="pb-2 text-slate-400">Details</span>
          <span className="pb-2 border-b-2 border-sky-500 font-medium">Messages (4)</span>
          <span className="pb-2 text-slate-400">Pre-orders</span>
        </div>
        <div className="space-y-3 mt-5">
          {bookingMessages.map((m) => (
            <div key={m.id} className={`rounded-lg border bg-white p-4 ${m.sender === VENUE ? "ml-12" : "mr-12"}`}>
              <div className="flex justify-between text-xs text-slate-400">
                <span className="font-medium text-slate-600">{m.sender}</span>
                {m.date}
              </div>
              <p className="text-sm mt-2 leading-relaxed">{m.body}</p>
            </div>
          ))}
        </div>
      </div>
    </Shell>
  )
}

type RunRow = { time: string; name: string; covers: number; table: string; notes: string }
const runSheet: RunRow[] = [
  { time: "12:00", name: "Patel", covers: 4, table: "T12", notes: "Celebrating a birthday, bringing a cake. One guest is coeliac." },
  { time: "12:30", name: "Morgan", covers: 2, table: "T3", notes: "Window table if possible." },
  { time: "13:00", name: "Okafor", covers: 6, table: "T20", notes: "Need a highchair and space for a pram." },
  { time: "13:45", name: "Walsh", covers: 2, table: "T5", notes: "" },
  { time: "14:15", name: "Nguyen", covers: 3, table: "T12", notes: "Severe nut allergy, carries an EpiPen." },
  { time: "18:00", name: "Brooks", covers: 8, table: "Garden", notes: "Wheelchair user in the party. Garden if dry." },
  { time: "19:30", name: "Kowalski", covers: 2, table: "T7", notes: "Anniversary dinner, no allergies." },
  { time: "20:00", name: "Ahmed", covers: 5, table: "T5", notes: "Two vegans and one dairy free." },
]

type Keyword = { keyword: string; color: string; synonyms: string[]; ignorePhrases: string[] }
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

function highlight(text: string, keywords: Keyword[]) {
  let count = 0
  const terms = keywords
    .flatMap((k) => [k.keyword, ...k.synonyms].map((t) => ({ t, k })))
    .sort((a, b) => b.t.length - a.t.length)
  if (!text || terms.length === 0) return { node: text as ReactNode, count }
  const ignored = keywords.flatMap((k) => k.ignorePhrases).filter(Boolean)
  const re = new RegExp(`\\b(?:${terms.map(({ t }) => escape(t)).join("|")})[\\w-]*`, "gi")
  const parts: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0
    if (ignored.some((p) => text.toLowerCase().includes(p.toLowerCase()) && p.toLowerCase().includes(m[0].toLowerCase()))) continue
    const k = terms.find(({ t }) => m[0].toLowerCase().startsWith(t.toLowerCase()))!.k
    parts.push(text.slice(last, i), <mark key={i} className="rounded px-1 py-0.5 text-slate-900 font-medium" style={{ background: k.color }}>{m[0]}</mark>)
    last = i + m[0].length
    count++
  }
  parts.push(text.slice(last))
  return { node: parts, count }
}

function RunSheetHost() {
  const [keywords, setKeywords] = useState<Keyword[] | null>(null)
  const [turnovers, setTurnovers] = useState(false)
  useHostEvent<{ keywords: Keyword[]; detectTurnovers: boolean; result: { keywordCount: number; turnoverCount: number } }>("run-collins", (d) => {
    setKeywords(d.keywords)
    setTurnovers(d.detectTurnovers)
    d.result.keywordCount = runSheet.reduce((n, r) => n + highlight(r.notes, d.keywords).count, 0)
    d.result.turnoverCount = d.detectTurnovers ? runSheet.filter((r, i) => runSheet.slice(0, i).some((p) => p.table === r.table)).length : 0
  })
  useHostEvent("clear-collins", () => {
    setKeywords(null)
    setTurnovers(false)
  })

  return (
    <Shell app="Bookings" nav={bookingNav} active={1}>
      <div className="flex items-baseline justify-between">
        <h1 className="text-2xl font-semibold">Run sheet · Saturday</h1>
        <div className="text-sm text-slate-500">8 bookings · 32 covers</div>
      </div>
      <table className="w-full mt-5 text-sm bg-white rounded-lg border overflow-hidden">
        <thead className="bg-slate-100 text-left text-xs uppercase tracking-wider text-slate-500">
          <tr>
            {["Time", "Name", "Covers", "Table", "Notes"].map((h) => (
              <th key={h} className="px-4 py-3 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runSheet.map((r, i) => {
            const isTurn = turnovers && runSheet.slice(0, i).some((p) => p.table === r.table)
            return (
              <tr key={r.time + r.name} className="border-t">
                <td className="px-4 py-3 tabular-nums">{r.time}</td>
                <td className="px-4 py-3 font-medium">{r.name}</td>
                <td className="px-4 py-3">{r.covers}</td>
                <td className="px-4 py-3">
                  {r.table}
                  {isTurn && <span className="ml-2 rounded-full bg-orange-100 text-orange-700 text-[10px] font-semibold px-2 py-0.5 uppercase">Turnover</span>}
                </td>
                <td className="px-4 py-3 text-slate-600">{keywords ? highlight(r.notes, keywords).node : r.notes}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </Shell>
  )
}

function ReviewsHost() {
  const [replies, setReplies] = useState<Record<string, string>>({})
  useHostEvent<{ reviewId: string; reply: string }>("fill-reply", (d) => setReplies((p) => ({ ...p, [d.reviewId]: d.reply })))
  return (
    <Shell app="Reviews" nav={[["Inbox", Inbox], ["Reviews", Star], ["Reports", LayoutGrid]]} active={1}>
      <h1 className="text-2xl font-semibold">Reviews · {VENUE}</h1>
      <div className="space-y-4 mt-5 max-w-3xl">
        {reviews.map((r) => (
          <div key={r.id} className="rounded-lg border bg-white p-5">
            <div className="flex justify-between">
              <span className="font-medium">{r.reviewerName}</span>
              <span className="text-amber-400">{"★".repeat(r.starRating)}<span className="text-slate-200">{"★".repeat(5 - r.starRating)}</span></span>
            </div>
            <p className="text-sm text-slate-600 mt-2">{r.reviewContent}</p>
            <div className="mt-3 rounded-md border bg-slate-50 p-3 text-sm min-h-12 whitespace-pre-line text-slate-700">
              {replies[r.id] || <span className="text-slate-400">Write a reply…</span>}
            </div>
          </div>
        ))}
      </div>
    </Shell>
  )
}

type Block = { headline: string; bodyText: string; buttonText: string }
function EmailHost() {
  const [blocks, setBlocks] = useState<Block[]>([])
  useHostEvent<{ blocks: Block[] }>("apply-atreemo", (d) => setBlocks(d.blocks))
  const shown = blocks.length ? blocks : [{ headline: "HEADLINE", bodyText: "Body text", buttonText: "BUTTON" }]
  return (
    <Shell app="Email Builder" nav={[["Campaigns", Mail], ["Templates", LayoutGrid], ["Audiences", Users]]} active={0}>
      <h1 className="text-2xl font-semibold">February newsletter</h1>
      <div className="mt-5 mx-auto max-w-xl rounded-lg border bg-white overflow-hidden">
        <div className="h-28 bg-gradient-to-br from-rose-300 to-amber-200" />
        {shown.map((b, i) => (
          <div key={i} className="p-6 text-center border-t">
            <div className={`text-lg font-bold tracking-wide ${blocks.length ? "" : "text-slate-300"}`}>{b.headline}</div>
            <p className={`text-sm mt-2 ${blocks.length ? "text-slate-600" : "text-slate-300"}`}>{b.bodyText}</p>
            <span className={`inline-block mt-4 rounded px-5 py-2 text-xs font-semibold ${blocks.length ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-300"}`}>{b.buttonText}</span>
          </div>
        ))}
      </div>
    </Shell>
  )
}

function EventsHost() {
  type Ev = { title?: string; description?: string; startDateTime?: string; endDateTime?: string; recurrenceType?: string }
  const [event, setEvent] = useState<Ev | null>(null)
  useHostEvent<{ eventData?: Ev }>("apply-wp-event", (d) => setEvent(d.eventData ?? null))
  const fmt = (v?: string) => (v ? new Date(v).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "")
  return (
    <Shell app="Site Admin" nav={[["Dashboard", LayoutGrid], ["Events", CalendarDays], ["Pages", MessageSquare]]} active={1}>
      <h1 className="text-2xl font-semibold">Add New Event</h1>
      <div className="mt-5 max-w-2xl space-y-4">
        <div className="rounded-md border bg-white px-4 py-3 text-lg">{event?.title || <span className="text-slate-300">Add title</span>}</div>
        <div className="rounded-md border bg-white px-4 py-3 text-sm min-h-40 text-slate-600">{event?.description || <span className="text-slate-300">Event description</span>}</div>
        <div className="grid grid-cols-2 gap-4">
          <div className="rounded-md border bg-white px-4 py-3 text-sm">{fmt(event?.startDateTime) || <span className="text-slate-300">Start date</span>}</div>
          <div className="rounded-md border bg-white px-4 py-3 text-sm">{fmt(event?.endDateTime) || <span className="text-slate-300">End date</span>}</div>
        </div>
        <div className="rounded-md border bg-white px-4 py-3 text-sm">
          {event?.recurrenceType && event.recurrenceType !== "none" ? `Repeats ${event.recurrenceType}` : <span className="text-slate-300">Does not repeat</span>}
        </div>
      </div>
    </Shell>
  )
}

export function HostPage({ site }: { site: DemoSite }) {
  switch (site) {
    case "collins-runsheet":
      return <RunSheetHost />
    case "reputation":
      return <ReviewsHost />
    case "atreemo":
      return <EmailHost />
    case "wpevents":
      return <EventsHost />
    default:
      return <MessagesHost />
  }
}
