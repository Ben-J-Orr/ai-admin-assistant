"use client"

import { useState, useEffect } from "react"
import { 
  Sparkles, AlertCircle, CheckCircle, Loader2,
  ChevronDown, ChevronUp, Plus, X,
  ChevronLeft, ChevronRight, Play, Trash2, Settings
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"

interface EventData {
  enabled: boolean
  featured: boolean
  title: string
  description: string
  startDateTime: string
  endDateTime: string
  moreInfoUri: string
  bookNowUri: string
  price: string
  recurrenceType: "none" | "weekly" | "monthlyNthDayOfMonth" | "monthlyNthWeekDayOfMonth" | "yearly"
  recurrenceEndDate: string
  recurrenceDayOfWeek: string
  recurrenceDayOfMonth: string
  recurrenceNthWeekDay: string
  tags: string[]
}

const defaultEvent: EventData = {
  enabled: true,
  featured: false,
  title: "",
  description: "",
  startDateTime: "",
  endDateTime: "",
  moreInfoUri: "",
  bookNowUri: "/?modal=booking",
  price: "",
  recurrenceType: "none",
  recurrenceEndDate: "",
  recurrenceDayOfWeek: "",
  recurrenceDayOfMonth: "",
  recurrenceNthWeekDay: "",
  tags: []
}

const availableTags = [
  { id: "044a173c-a22f-4372-9994-ee71c1029878", name: "Uncategorised" },
  { id: "a05fc583-7b12-482a-bfef-51231ee33685", name: "Weddings" },
  { id: "af3e734f-48f0-4b11-94d5-985c1ae80784", name: "Parties" },
  { id: "b0fff03a-82ee-42b9-bad2-c3101178f63f", name: "Food & Drink" },
  { id: "da140121-fa4f-48a2-86dc-1c2d0056e3a0", name: "Sports" },
  { id: "e4137eb7-b092-4fb5-9110-1af531cca9e8", name: "Christmas" },
]

const daysOfWeek = [
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
  { value: "0", label: "Sunday" },
]

const weeksOfMonth = [
  { value: "1", label: "First Week" },
  { value: "2", label: "Second Week" },
  { value: "3", label: "Third Week" },
  { value: "-1", label: "Last Week" },
]

export function WPEventsPage() {
  const [eventData, setEventData] = useState<EventData>({ ...defaultEvent })
  const [generatedEvents, setGeneratedEvents] = useState<EventData[]>([])
  const [selectedEventIndex, setSelectedEventIndex] = useState<number>(0)
  const [isApplying, setIsApplying] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [hasApiKey, setHasApiKey] = useState(false)
  const [message, setMessage] = useState<{ success: boolean; text: string } | null>(null)
  const [aiPrompt, setAiPrompt] = useState("")
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [showEventsList, setShowEventsList] = useState(false)

  // Get API key from storage
  const getApiKey = async (): Promise<string> => {
    return new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
        chrome.storage.sync.get(['aiReviewSettings'], (result) => {
          resolve(result.aiReviewSettings?.openaiApiKey || '')
        })
      } else {
        const stored = localStorage.getItem('aiReviewSettings')
        if (stored) {
          resolve(JSON.parse(stored).openaiApiKey || '')
        } else {
          resolve('')
        }
      }
    })
  }

  useEffect(() => {
    getApiKey().then(key => setHasApiKey(!!key))
  }, [])

  // Listen for apply result from content script
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type === "smart-assistant-wp-events-apply-result") {
        const { success, message } = event.data
        
        // If the "Add Event" button was clicked, automatically retry after a delay
        if (!success && message?.includes("Clicked 'Add Event' button")) {
          showMessage(false, "Opening event form... Will retry automatically.", 2000)
          setTimeout(() => {
            // Retry applying the form
            window.parent.postMessage({
              type: "smart-assistant-apply-wp-event",
              eventData
            }, "*")
          }, 1500)
        } else {
          setIsApplying(false)
          showMessage(success, message, 5000)
        }
      }
    }
    window.addEventListener("message", handleMessage)
    return () => window.removeEventListener("message", handleMessage)
  }, [eventData])

  const showMessage = (success: boolean, text: string, duration = 3000) => {
    setMessage({ success, text })
    setTimeout(() => setMessage(null), duration)
  }

  const updateEvent = (updates: Partial<EventData>) => {
    setEventData(prev => ({ ...prev, ...updates }))
  }

  const toggleTag = (tagId: string) => {
    setEventData(prev => ({
      ...prev,
      tags: prev.tags.includes(tagId) 
        ? prev.tags.filter(t => t !== tagId)
        : [...prev.tags, tagId]
    }))
  }

  // Navigation between multiple generated events
  const selectEvent = (index: number) => {
    if (index >= 0 && index < generatedEvents.length) {
      // Save current edits to the events array
      const updatedEvents = [...generatedEvents]
      updatedEvents[selectedEventIndex] = eventData
      setGeneratedEvents(updatedEvents)
      
      // Switch to selected event
      setSelectedEventIndex(index)
      setEventData(generatedEvents[index])
    }
  }

  const goToPreviousEvent = () => {
    if (selectedEventIndex > 0) {
      selectEvent(selectedEventIndex - 1)
    }
  }

  const goToNextEvent = () => {
    if (selectedEventIndex < generatedEvents.length - 1) {
      selectEvent(selectedEventIndex + 1)
    }
  }

  const removeEvent = (index: number) => {
    if (generatedEvents.length <= 1) {
      // If it's the last event, just clear it
      setGeneratedEvents([])
      setEventData({ ...defaultEvent })
      setSelectedEventIndex(0)
      return
    }
    
    const updatedEvents = generatedEvents.filter((_, i) => i !== index)
    setGeneratedEvents(updatedEvents)
    
    // Adjust selected index if needed
    if (selectedEventIndex >= updatedEvents.length) {
      setSelectedEventIndex(updatedEvents.length - 1)
      setEventData(updatedEvents[updatedEvents.length - 1])
    } else if (index === selectedEventIndex) {
      setEventData(updatedEvents[selectedEventIndex])
    }
  }

  const duplicateEvent = () => {
    const newEvent = { ...eventData, title: `${eventData.title} (Copy)` }
    const updatedEvents = [...generatedEvents, newEvent]
    setGeneratedEvents(updatedEvents)
    setSelectedEventIndex(updatedEvents.length - 1)
    setEventData(newEvent)
    showMessage(true, "Event duplicated!")
  }

  const addNewEvent = () => {
    const newEvent = { ...defaultEvent }
    const updatedEvents = generatedEvents.length > 0 
      ? [...generatedEvents, newEvent]
      : [eventData, newEvent]
    setGeneratedEvents(updatedEvents)
    setSelectedEventIndex(updatedEvents.length - 1)
    setEventData(newEvent)
  }

  // Apply event data to the WP form
  const applyToForm = () => {
    if (!eventData.title.trim()) {
      showMessage(false, "Please enter an event title")
      return
    }

    setIsApplying(true)
    setMessage(null)
    window.parent.postMessage({
      type: "smart-assistant-apply-wp-event",
      eventData
    }, "*")
  }

  // Generate event(s) with AI
  const generateWithAI = async () => {
    if (!aiPrompt.trim()) {
      showMessage(false, "Please enter a description of the event(s)")
      return
    }

    const apiKey = await getApiKey()
    if (!apiKey) {
      showMessage(false, "Add your OpenAI API key in Settings first")
      return
    }

    setIsGenerating(true)
    setMessage(null)

    const now = new Date()
    const systemPrompt = `You are an AI assistant helping create pub/restaurant events for a WordPress events system.
Generate event details based on the user's description. The user may describe ONE or MULTIPLE events.

Return a JSON object with this exact structure:
{
  "events": [
    {
      "title": "Event title (short, catchy)",
      "description": "Full event description (2-4 sentences, engaging, mentions what to expect)",
      "startDateTime": "ISO datetime string for when the event starts",
      "endDateTime": "ISO datetime string for when the event ends",
      "tags": ["array of tag names that apply: Uncategorised, Weddings, Parties, Food & Drink, Sports, Christmas"],
      "recurrenceType": "none, weekly, monthlyNthDayOfMonth, monthlyNthWeekDayOfMonth, or yearly",
      "recurrenceDayOfWeek": "1-6 for Mon-Sat, 0 for Sunday (only if weekly or monthlyNthWeekDayOfMonth)",
      "recurrenceNthWeekDay": "1, 2, 3, or -1 for first/second/third/last week (only if monthlyNthWeekDayOfMonth)"
    }
  ]
}

Guidelines:
- Current date is ${now.toLocaleDateString('en-GB')}
- If the user describes multiple events, create an entry for EACH one
- For recurring events, determine the appropriate pattern
- Default duration is 2-3 hours unless specified
- Be creative with titles and descriptions
- Match appropriate tags based on event type
- Do NOT include a price field - leave it out
- Return ONLY valid JSON, no markdown
- ALWAYS return an "events" array, even for a single event`

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: 'gpt-5.4-mini',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: `Create event(s) for: ${aiPrompt}` }
          ],
          temperature: 0.7,
          max_tokens: 3000
        })
      })

      if (!response.ok) throw new Error(`API error: ${response.status}`)

      const data = await response.json()
      const content = data.choices[0]?.message?.content || ''
      
      const jsonMatch = content.match(/\{[\s\S]*\}/)
      if (!jsonMatch) throw new Error('Could not parse AI response')

      const generated = JSON.parse(jsonMatch[0])
      
      // Handle both single event (legacy) and multiple events format
      const eventsArray = generated.events || [generated]

      // Format datetime for input fields
      const formatDateTime = (isoString: string) => {
        if (!isoString) return ""
        try {
          const date = new Date(isoString)
          return date.toISOString().slice(0, 16)
        } catch {
          return ""
        }
      }

      // Convert all generated events to EventData format
      const formattedEvents: EventData[] = eventsArray.map((event: Record<string, unknown>) => {
        // Map tag names to IDs
        const tagIds = ((event.tags as string[]) || [])
          .map((tagName: string) => availableTags.find(t => t.name.toLowerCase() === tagName.toLowerCase())?.id)
          .filter(Boolean) as string[]

        return {
          ...defaultEvent,
          enabled: true,
          title: (event.title as string) || "",
          description: (event.description as string) || "",
          startDateTime: formatDateTime(event.startDateTime as string),
          endDateTime: formatDateTime(event.endDateTime as string),
          price: (event.price as string) || "",
          tags: tagIds,
          recurrenceType: (event.recurrenceType as EventData["recurrenceType"]) || "none",
          recurrenceDayOfWeek: event.recurrenceDayOfWeek?.toString() || "",
          recurrenceNthWeekDay: event.recurrenceNthWeekDay?.toString() || "",
        }
      })

      // Store all generated events
      setGeneratedEvents(formattedEvents)
      setSelectedEventIndex(0)
      setEventData(formattedEvents[0])
      
      if (formattedEvents.length > 1) {
        setShowEventsList(true)
        showMessage(true, `${formattedEvents.length} events generated! Use the navigator to switch between them.`)
      } else {
        showMessage(true, "Event details generated! Review and click Apply to fill the form.")
      }

    } catch (error) {
      console.error('[WPEventsPage] AI error:', error)
      showMessage(false, error instanceof Error ? error.message : "Failed to generate event")
    } finally {
      setIsGenerating(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* AI Generation */}
      <Card className="p-4">
        <div className="space-y-3">
          <Textarea
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Describe your event(s)... e.g., Weekly quiz Thursdays 7pm, live music Fridays 8pm"
            className="min-h-[60px] text-sm resize-none"
          />
          
          <Button 
            onClick={generateWithAI}
            disabled={isGenerating || !aiPrompt.trim()}
            className="w-full"
            size="lg"
          >
            {isGenerating ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Generating...
              </>
            ) : (
              <>
                <Sparkles className="mr-2 h-4 w-4" />
                Generate Event{aiPrompt.includes(',') || aiPrompt.includes(' and ') ? 's' : ''}
              </>
            )}
          </Button>
        </div>
      </Card>

      {!hasApiKey && (
        <Card className="p-3 border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950">
          <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200">
            <Settings className="h-4 w-4" />
            <p className="text-sm">Add your OpenAI API key in <strong>Settings</strong></p>
          </div>
        </Card>
      )}

      {/* Message */}
      {message && (
        <Card className={`p-3 ${message.success ? 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-950' : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950'}`}>
          <div className="flex items-center gap-2">
            {message.success ? (
              <CheckCircle className="h-4 w-4 text-green-600 dark:text-green-400" />
            ) : (
              <AlertCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
            )}
            <span className="text-sm">{message.text}</span>
          </div>
        </Card>
      )}

      {/* Multiple Events Navigator */}
      {generatedEvents.length > 1 && (
        <Card className="p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-medium">Events ({generatedEvents.length})</span>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" onClick={goToPreviousEvent} disabled={selectedEventIndex === 0} className="h-7 w-7 p-0">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-sm min-w-[3rem] text-center">{selectedEventIndex + 1} / {generatedEvents.length}</span>
              <Button variant="ghost" size="sm" onClick={goToNextEvent} disabled={selectedEventIndex === generatedEvents.length - 1} className="h-7 w-7 p-0">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            {generatedEvents.map((event, index) => (
              <div
                key={index}
                className={`flex items-center gap-2 p-2 rounded cursor-pointer text-sm ${index === selectedEventIndex ? 'bg-primary/10' : 'hover:bg-muted'}`}
                onClick={() => selectEvent(index)}
              >
                <span className="flex-1 truncate">{event.title || `Event ${index + 1}`}</span>
                {event.recurrenceType !== "none" && <Badge variant="outline" className="text-xs">🔄</Badge>}
                <Button variant="ghost" size="sm" className="h-6 w-6 p-0" onClick={(e) => { e.stopPropagation(); removeEvent(index); }}>
                  <X className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Event Form */}
      <Card className="p-4 space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">Event Details</span>
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <Switch checked={eventData.enabled} onCheckedChange={(c) => updateEvent({ enabled: c })} />
              <span>Enabled</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <Switch checked={eventData.featured} onCheckedChange={(c) => updateEvent({ featured: c })} />
              <span>Featured</span>
            </label>
          </div>
        </div>

        <div className="space-y-3">
          <Input
            value={eventData.title}
            onChange={(e) => updateEvent({ title: e.target.value })}
            placeholder="Event title *"
          />

          <Textarea
            value={eventData.description}
            onChange={(e) => updateEvent({ description: e.target.value })}
            placeholder="Event description *"
            className="min-h-[80px] text-sm resize-none"
          />

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Start *</Label>
              <Input type="datetime-local" value={eventData.startDateTime} onChange={(e) => updateEvent({ startDateTime: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">End *</Label>
              <Input type="datetime-local" value={eventData.endDateTime} onChange={(e) => updateEvent({ endDateTime: e.target.value })} />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {availableTags.map(tag => (
              <Badge
                key={tag.id}
                variant={eventData.tags.includes(tag.id) ? "default" : "outline"}
                className="cursor-pointer text-xs"
                onClick={() => toggleTag(tag.id)}
              >
                {tag.name}
              </Badge>
            ))}
          </div>
        </div>
      </Card>

      {/* Advanced Options */}
      <Collapsible open={showAdvanced} onOpenChange={setShowAdvanced}>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" className="w-full justify-between h-9">
            <span className="text-sm">Advanced Options</span>
            {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Card className="p-4 space-y-3 mt-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">More Info URL</Label>
                <Input value={eventData.moreInfoUri} onChange={(e) => updateEvent({ moreInfoUri: e.target.value })} placeholder="https://..." className="text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Book Now URL</Label>
                <Input value={eventData.bookNowUri} onChange={(e) => updateEvent({ bookNowUri: e.target.value })} placeholder="/?modal=booking" className="text-sm" />
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Price</Label>
              <Input value={eventData.price} onChange={(e) => updateEvent({ price: e.target.value })} placeholder="Leave empty or e.g., Free, £25" className="text-sm" />
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Recurrence</Label>
              <Select value={eventData.recurrenceType} onValueChange={(v) => updateEvent({ recurrenceType: v as EventData["recurrenceType"] })}>
                <SelectTrigger className="text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Does not repeat</SelectItem>
                  <SelectItem value="weekly">Weekly</SelectItem>
                  <SelectItem value="monthlyNthDayOfMonth">Monthly (same date)</SelectItem>
                  <SelectItem value="monthlyNthWeekDayOfMonth">Monthly (same weekday)</SelectItem>
                  <SelectItem value="yearly">Yearly</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {eventData.recurrenceType !== "none" && (
              <div className="grid grid-cols-2 gap-3 pt-2 border-t">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">End Date</Label>
                  <Input type="date" value={eventData.recurrenceEndDate} onChange={(e) => updateEvent({ recurrenceEndDate: e.target.value })} />
                </div>
                {(eventData.recurrenceType === "weekly" || eventData.recurrenceType === "monthlyNthWeekDayOfMonth") && (
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">Day</Label>
                    <Select value={eventData.recurrenceDayOfWeek} onValueChange={(v) => updateEvent({ recurrenceDayOfWeek: v })}>
                      <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                      <SelectContent>
                        {daysOfWeek.map(d => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
            )}
          </Card>
        </CollapsibleContent>
      </Collapsible>

      {/* Actions */}
      <div className="flex gap-2">
        <Button onClick={applyToForm} disabled={isApplying || !eventData.title.trim()} className="flex-1" size="lg">
          {isApplying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
          Apply to Form
        </Button>
        <Button variant="outline" size="lg" onClick={() => { setEventData({ ...defaultEvent }); setGeneratedEvents([]); setSelectedEventIndex(0); setAiPrompt(""); }}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  )
}

