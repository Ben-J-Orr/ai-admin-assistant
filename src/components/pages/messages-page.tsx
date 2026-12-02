"use client"

import { useState, useEffect } from "react"
import {
  MessageSquare,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Copy,
  Check,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"

interface MessageData {
  id: string
  sender: string
  subject: string
  date: string
  body: string
  indexText: string
}

interface AISummary {
  bookingName?: string
  bookingRef?: string
  date?: string
  guests?: number
  occasion?: string
  criticalAlerts: string[]
  actionItems: string[]
  dietaryRequirements: string[]
  specialRequests: string[]
  financialDetails: string[]
  notes: string
}

export function MessagesPage() {
  const [isLoading, setIsLoading] = useState(false)
  const [isFadingIn, setIsFadingIn] = useState(false)
  const [loadingStatus, setLoadingStatus] = useState("")
  const [hasMessagesSection, setHasMessagesSection] = useState<boolean | null>(null)
  const [messages, setMessages] = useState<MessageData[]>([])
  const [summary, setSummary] = useState<AISummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showChat, setShowChat] = useState(false)
  const [chatMessages, setChatMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>([])
  const [inputValue, setInputValue] = useState("")
  const [isChatLoading, setIsChatLoading] = useState(false)
  const [copied, setCopied] = useState(false)

  // Check if messages section exists on page load
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data
      if (!data || typeof data !== 'object') return

      if (data.type === "smart-assistant-messages-status") {
        setHasMessagesSection(data.hasSection)
      }

      if (data.type === "smart-assistant-messages-progress") {
        setLoadingStatus(data.status)
      }

      if (data.type === "smart-assistant-messages-result") {
        if (data.ok && data.messages) {
          setMessages(data.messages)
          setError(null)
          // Keep spinner going while we analyze with AI
          analyzeWithAI(data.messages)
        } else {
          setIsLoading(false)
          setError(data.error || "Failed to dump messages")
        }
      }

    }

    window.addEventListener("message", handleMessage)

    // Check if we're on a page with messages
    window.parent.postMessage({ type: "smart-assistant-check-messages" }, "*")

    return () => window.removeEventListener("message", handleMessage)
  }, [])

  const dumpMessages = () => {
    setIsLoading(true)
    setIsFadingIn(false)
    setLoadingStatus("Starting message dump...")
    setError(null)
    setMessages([])
    setSummary(null)
    window.parent.postMessage({ type: "smart-assistant-dump-messages" }, "*")
  }

  const analyzeWithAI = async (msgs: MessageData[]) => {
    setLoadingStatus("Analyzing messages with AI (GPT-4.1)...")
    
    // Get API key from storage
    let apiKey = ''
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      const result = await new Promise<{ aiReviewSettings?: { openaiApiKey?: string } }>((resolve) => {
        chrome.storage.sync.get(['aiReviewSettings'], (r) => resolve(r as { aiReviewSettings?: { openaiApiKey?: string } }))
      })
      apiKey = result.aiReviewSettings?.openaiApiKey || ''
    } else {
      const stored = localStorage.getItem('aiReviewSettings')
      if (stored) {
        apiKey = JSON.parse(stored).openaiApiKey || ''
      }
    }

    if (!apiKey) {
      setError("Please add your OpenAI API key in Settings first")
      setIsLoading(false)
      return
    }

    // Build comprehensive transcript with FULL context - no truncation
    // GPT-4o has 128k context window
    const transcript = msgs.map((m, i) => {
      const header = `=== MESSAGE ${i + 1} of ${msgs.length} ===`
      const metadata = `From: ${m.sender}\nDate: ${m.date}\nSubject: ${m.subject}`
      const body = m.body || m.indexText || ''
      return `${header}\n${metadata}\n\n${body}`
    }).join('\n\n---\n\n')

    console.log(`[MessagesPage] Sending ${msgs.length} messages to GPT-4.1 (${transcript.length} chars)`)

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4.1',  // GPT-4.1: Latest OpenAI model with extended context
          messages: [
            {
              role: 'system',
              content: `You are an expert analyst reviewing booking correspondence for a hospitality venue. YOU ARE THE VENUE - the messages are between your venue staff and the customer who is making a booking.

You have access to the COMPLETE conversation history. Analyze ALL messages thoroughly to extract every piece of relevant information.

Extract key information and return a JSON object with this structure:
{
  "bookingName": "Guest/customer name (check all messages for full name)",
  "bookingRef": "Booking reference if found (check email subjects, signatures, booking confirmations)",
  "date": "Booking date/time (look for the most recent confirmed date)",
  "guests": number of guests (look for party size mentions, table size, covers),
  "occasion": "Special occasion if any (birthday, anniversary, corporate event, celebration)",
  "criticalAlerts": ["IMPORTANT things OUR staff MUST know - time-sensitive items, bar caps, severe allergies, VIP notes, last-minute changes, arrival time changes etc"],
  "actionItems": ["Things OUR team needs to do before/during the visit - prep work, special setups, reservations to confirm"],
  "dietaryRequirements": ["List ALL dietary requirements mentioned anywhere in the conversation with guest counts if known"],
  "specialRequests": ["Any special requests the customer has mentioned - seating preferences, cake arrangements, decorations, surprise elements"],
  "financialDetails": ["Deposit info, pre-orders, expected spend, payment arrangements, any financial discussions"],
  "notes": "Comprehensive summary of any other relevant information for our team - tone of correspondence, any concerns raised, relationship history"
}

IMPORTANT: 
- Read EVERY message carefully - important details are often buried in conversation threads
- Check for contradictory information and use the most recent/confirmed details
- Include specific details (e.g., "12 guests" not "a group", "7:30pm" not "evening")
- Flag any ambiguities that need clarification

Return ONLY valid JSON.`
            },
            {
              role: 'user',
              content: `Analyze this COMPLETE booking correspondence (${msgs.length} messages):\n\n${transcript}`
            }
          ],
          max_tokens: 4096,  // Increased for comprehensive analysis
          temperature: 0.2,  // Lower for more precise extraction
        }),
      })

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`)
      }

      const data = await response.json()
      let content = data.choices?.[0]?.message?.content || ''
      
      // Clean up JSON
      content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
      
      const parsed = JSON.parse(content) as AISummary
      setSummary(parsed)
      setIsLoading(false)
      // Trigger fade-in animation
      setTimeout(() => setIsFadingIn(true), 50)
    } catch (err) {
      console.error('[MessagesPage] AI analysis error:', err)
      setError(err instanceof Error ? err.message : 'Failed to analyze messages')
      setIsLoading(false)
    }
  }

  const sendChatMessage = async () => {
    if (!inputValue.trim() || isChatLoading) return
    
    const userMessage = inputValue.trim()
    setInputValue("")
    setChatMessages(prev => [...prev, { role: "user", content: userMessage }])
    setIsChatLoading(true)

    // Get API key
    let apiKey = ''
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      const result = await new Promise<{ aiReviewSettings?: { openaiApiKey?: string } }>((resolve) => {
        chrome.storage.sync.get(['aiReviewSettings'], (r) => resolve(r as { aiReviewSettings?: { openaiApiKey?: string } }))
      })
      apiKey = result.aiReviewSettings?.openaiApiKey || ''
    } else {
      const stored = localStorage.getItem('aiReviewSettings')
      if (stored) {
        apiKey = JSON.parse(stored).openaiApiKey || ''
      }
    }

    if (!apiKey) {
      setChatMessages(prev => [...prev, { role: "assistant", content: "Please add your OpenAI API key in Settings first." }])
      setIsChatLoading(false)
      return
    }

    // Build comprehensive transcript for context - full messages
    const transcript = messages.map((m, i) => {
      const header = `=== MESSAGE ${i + 1} of ${messages.length} ===`
      const metadata = `From: ${m.sender}\nDate: ${m.date}\nSubject: ${m.subject}`
      const body = m.body || m.indexText || ''
      return `${header}\n${metadata}\n\n${body}`
    }).join('\n\n---\n\n')

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4.1',  // GPT-4.1 with full context
          messages: [
            {
              role: 'system',
              content: `You are an expert hospitality assistant with access to the COMPLETE booking correspondence below. You can answer any question about this booking with full context.

COMPLETE BOOKING CORRESPONDENCE (${messages.length} messages):
${transcript}

---

Answer questions accurately based on the correspondence. If information isn't in the messages, say so. Be concise but thorough.`
            },
            ...chatMessages.map(m => ({ role: m.role, content: m.content })),
            { role: 'user', content: userMessage }
          ],
          max_tokens: 1000,  // Increased for detailed answers
          temperature: 0.5,
        }),
      })

      if (!response.ok) {
        throw new Error(`API error: ${response.status}`)
      }

      const data = await response.json()
      const content = data.choices?.[0]?.message?.content || 'Sorry, I could not generate a response.'
      setChatMessages(prev => [...prev, { role: "assistant", content }])
    } catch (err) {
      console.error('[MessagesPage] Chat error:', err)
      setChatMessages(prev => [...prev, { role: "assistant", content: "Sorry, there was an error processing your request." }])
    } finally {
      setIsChatLoading(false)
    }
  }

  const copyTranscript = () => {
    const transcript = messages.map((m, i) => 
      `--- Message ${i + 1} ---\nFrom: ${m.sender}\nDate: ${m.date}\nSubject: ${m.subject}\n\n${m.body}`
    ).join('\n\n')
    navigator.clipboard.writeText(transcript)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }


  // Chat view
  if (showChat) {
    return (
      <div className="flex h-full flex-col">
        <div className="border-b bg-card/50 p-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-semibold">Ask AI about this booking</h3>
              <p className="text-xs text-muted-foreground">Get instant answers from the conversation history</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setShowChat(false)} className="cursor-pointer">
              Back
            </Button>
          </div>
        </div>
        <ScrollArea className="flex-1 p-4">
          {chatMessages.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <div className="max-w-md space-y-4 text-center">
                <MessageSquare className="mx-auto h-12 w-12 text-muted-foreground" />
                <div>
                  <h4 className="font-semibold">Start a conversation</h4>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Ask questions about dietary requirements, special requests, or any booking details
                  </p>
                </div>
                <div className="space-y-2">
                  {["What dietary requirements were mentioned?", "Has the deposit been paid?", "Any special requests or allergies?"].map((q) => (
                    <Button
                      key={q}
                      variant="outline"
                      size="sm"
                      className="w-full bg-transparent cursor-pointer"
                      onClick={() => {
                        setInputValue(q)
                        setTimeout(sendChatMessage, 100)
                      }}
                    >
                      {q}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {chatMessages.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[80%] rounded-lg p-3 ${
                      msg.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"
                    }`}
                  >
                    <p className="text-sm whitespace-pre-wrap">{msg.content}</p>
                  </div>
                </div>
              ))}
              {isChatLoading && (
                <div className="flex justify-start">
                  <div className="bg-muted rounded-lg p-3">
                    <Loader2 className="h-4 w-4 animate-spin" />
                  </div>
                </div>
              )}
            </div>
          )}
        </ScrollArea>
        <div className="border-t bg-background p-4">
          <div className="flex gap-2">
            <Input
              placeholder="Ask about this booking..."
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendChatMessage()}
              className="flex-1"
              disabled={isChatLoading}
            />
            <Button onClick={sendChatMessage} className="cursor-pointer px-6" disabled={isChatLoading}>
              {isChatLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Send"}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  // Loading view
  if (isLoading) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-background/95 animate-in fade-in duration-300">
        <div className="text-center">
          <Loader2 className="mx-auto h-16 w-16 animate-spin text-primary" />
          <p className="mt-4 text-lg font-semibold">Analyzing messages...</p>
          <p className="mt-1 text-sm text-muted-foreground">{loadingStatus}</p>
        </div>
      </div>
    )
  }

  // Error view
  if (error) {
    return (
      <div className="space-y-3 p-4 animate-in fade-in duration-300">
        <Card className="p-4 border-destructive bg-destructive/10">
          <div className="flex gap-3">
            <AlertTriangle className="h-5 w-5 text-destructive flex-shrink-0" />
            <div>
              <p className="font-medium text-destructive">Error</p>
              <p className="text-sm text-muted-foreground mt-1">{error}</p>
            </div>
          </div>
        </Card>
        <Button onClick={dumpMessages} className="w-full cursor-pointer">
          <RefreshCw className="mr-2 h-4 w-4" />
          Try Again
        </Button>
      </div>
    )
  }

  // No messages section found
  if (hasMessagesSection === false) {
    return (
      <div className="space-y-3 p-4">
        <Card className="p-4 bg-muted/50">
          <div className="flex gap-3">
            <MessageSquare className="h-5 w-5 text-muted-foreground flex-shrink-0" />
            <div>
              <p className="font-medium">No Messages Section Found</p>
              <p className="text-sm text-muted-foreground mt-1">
                Navigate to a booking page on DesignMyNight/Collins to analyze messages.
              </p>
            </div>
          </div>
        </Card>
      </div>
    )
  }

  // Summary view
  if (summary) {
    return (
      <div className={`flex h-full flex-col transition-opacity duration-500 ease-out ${isFadingIn ? 'opacity-100' : 'opacity-0'}`}>
        <ScrollArea className="flex-1 p-4">
          {/* Header */}
          <Card className="p-4 mb-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold">{summary.bookingName || "Booking Summary"}</h2>
                {summary.bookingRef && (
                  <p className="font-mono text-sm text-muted-foreground">{summary.bookingRef}</p>
                )}
                {summary.date && (
                  <p className="text-sm text-muted-foreground mt-1">{summary.date}</p>
                )}
                {summary.guests && (
                  <p className="text-sm">{summary.guests} guests{summary.occasion ? ` • ${summary.occasion}` : ''}</p>
                )}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={dumpMessages} className="cursor-pointer">
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Re-analyze
                </Button>
                <Button variant="outline" size="sm" onClick={copyTranscript} className="cursor-pointer">
                  {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                </Button>
              </div>
            </div>
          </Card>

          {/* Critical Alerts */}
          {summary.criticalAlerts?.length > 0 && (
            <Card className="p-3 mb-3 border-red-500 bg-red-500/10">
              <div className="flex gap-2">
                <AlertTriangle className="h-4 w-4 flex-shrink-0 text-red-500 mt-0.5" />
                <div className="space-y-1 text-sm">
                  <h4 className="font-semibold text-red-500">Critical Alerts</h4>
                  {summary.criticalAlerts.map((alert, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <span className="mt-1.5 text-red-500">•</span>
                      <span>{alert}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          )}

          <div className="grid gap-3 md:grid-cols-2">
            {/* Action Items */}
            {summary.actionItems?.length > 0 && (
              <Card className="p-3">
                <div className="mb-2 flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-green-500" />
                  <h3 className="text-sm font-semibold">Action Items</h3>
                </div>
                <div className="space-y-1.5 text-sm">
                  {summary.actionItems.map((item, i) => (
                    <div key={i} className="flex items-start gap-2 rounded bg-muted/50 p-2">
                      <span className="mt-1 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-500" />
                      <p>{item}</p>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {/* Dietary Requirements */}
            {summary.dietaryRequirements?.length > 0 && (
              <Card className="p-3">
                <div className="mb-2 flex items-center gap-2">
                  <Badge variant="outline" className="text-xs">Dietary</Badge>
                  <h3 className="text-sm font-semibold">Requirements</h3>
                </div>
                <div className="space-y-1.5 text-sm">
                  {summary.dietaryRequirements.map((req, i) => (
                    <div key={i} className="rounded bg-muted/50 p-2">{req}</div>
                  ))}
                </div>
              </Card>
            )}

            {/* Special Requests */}
            {summary.specialRequests?.length > 0 && (
              <Card className="p-3">
                <div className="mb-2 flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-purple-500" />
                  <h3 className="text-sm font-semibold">Special Requests</h3>
                </div>
                <div className="space-y-1.5 text-sm">
                  {summary.specialRequests.map((req, i) => (
                    <div key={i} className="rounded bg-muted/50 p-2">{req}</div>
                  ))}
                </div>
              </Card>
            )}

            {/* Financial Details */}
            {summary.financialDetails?.length > 0 && (
              <Card className="p-3">
                <div className="mb-2 flex items-center gap-2">
                  <Badge variant="outline" className="text-xs">£</Badge>
                  <h3 className="text-sm font-semibold">Financial</h3>
                </div>
                <div className="space-y-1.5 text-sm">
                  {summary.financialDetails.map((detail, i) => (
                    <div key={i} className="rounded bg-muted/50 p-2">{detail}</div>
                  ))}
                </div>
              </Card>
            )}
          </div>

          {/* Notes */}
          {summary.notes && (
            <Card className="mt-3 bg-muted/50 p-3">
              <p className="text-sm leading-relaxed">
                <span className="font-medium">Notes:</span> {summary.notes}
              </p>
            </Card>
          )}

          {/* Ask AI Button */}
          <Card className="mt-3 p-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">Need more details?</h3>
                <p className="text-xs text-muted-foreground">Ask AI questions about this booking</p>
              </div>
              <Button onClick={() => setShowChat(true)} size="sm" className="cursor-pointer">
                <MessageSquare className="mr-2 h-4 w-4" />
                Ask AI
              </Button>
            </div>
          </Card>

          {/* Raw Messages Count */}
          <p className="mt-3 text-xs text-muted-foreground text-center">
            Analyzed {messages.length} message{messages.length !== 1 ? 's' : ''}
          </p>
        </ScrollArea>
      </div>
    )
  }

  // Initial view - Analyze button
  return (
    <div className="space-y-3 p-4">
      <Card className="p-3 bg-muted/50">
        <div className="flex gap-2">
          <Sparkles className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <div className="text-sm">
            <p className="font-medium">AI-powered analysis</p>
            <p className="mt-0.5 text-muted-foreground">
              Scans all messages in this booking thread, identifies key information, and organizes it into a
              structured summary.
            </p>
          </div>
        </div>
      </Card>

      <Button onClick={dumpMessages} disabled={isLoading} className="w-full cursor-pointer" size="lg">
        <Sparkles className="mr-2 h-4 w-4" />
        Analyze Messages & Generate Summary
      </Button>
    </div>
  )
}
