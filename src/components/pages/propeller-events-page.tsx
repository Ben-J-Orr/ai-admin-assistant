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

interface PropellerEventData {
  title: string
  description: string
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  url: string
  price: string
  posterImage: string
  calendar: string
  status: string
}

const defaultEvent: PropellerEventData = {
  title: "",
  description: "",
  startDate: "",
  endDate: "",
  startTime: "19:00",
  endTime: "22:00",
  url: "",
  price: "",
  posterImage: "",
  calendar: "LEGACY",
  status: "enabled"
}

export function PropellerEventsPage() {
  const [eventData, setEventData] = useState<PropellerEventData>({ ...defaultEvent })
  const [generatedEvents, setGeneratedEvents] = useState<PropellerEventData[]>([])
  const [selectedEventIndex, setSelectedEventIndex] = useState<number>(0)
  const [isApplying, setIsApplying] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [hasApiKey, setHasApiKey] = useState(false)
  const [message, setMessage] = useState<{ success: boolean; text: string } | null>(null)
  const [aiPrompt, setAiPrompt] = useState("")
  const [showAdvanced, setShowAdvanced] = useState(false)
  
  // Auto-add queue state
  const [isAutoAdding, setIsAutoAdding] = useState(false)
  const [autoAddProgress, setAutoAddProgress] = useState<{ current: number; total: number; status: string } | null>(null)
  const [processedEvents, setProcessedEvents] = useState<number[]>([])
  const [failedEvents, setFailedEvents] = useState<number[]>([])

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
      if (event.data.type === "smart-assistant-propeller-events-apply-result") {
        const { success, message: resultMessage } = event.data
        
        if (isAutoAdding) {
          // Handle auto-add queue response
          if (success) {
            // Mark event as processed
            const currentIndex = autoAddProgress?.current || 0
            setProcessedEvents(prev => [...prev, currentIndex])
          } else {
            // Mark event as failed
            const currentIndex = autoAddProgress?.current || 0
            setFailedEvents(prev => [...prev, currentIndex])
          }
        } else {
          // Single event apply
          setIsApplying(false)
          showMessage(success, resultMessage, 5000)
        }
      }
      
      if (event.data.type === "smart-assistant-propeller-events-auto-add-progress") {
        setAutoAddProgress(event.data.progress)
      }
      
      if (event.data.type === "smart-assistant-propeller-events-auto-add-complete") {
        setIsAutoAdding(false)
        const { totalProcessed, totalFailed } = event.data
        showMessage(
          totalFailed === 0,
          `Auto-add complete! ${totalProcessed} events added${totalFailed > 0 ? `, ${totalFailed} failed` : ''}.`,
          7000
        )
        setAutoAddProgress(null)
        setProcessedEvents([])
        setFailedEvents([])
      }
    }
    window.addEventListener("message", handleMessage)
    return () => window.removeEventListener("message", handleMessage)
  }, [eventData, isAutoAdding, autoAddProgress])

  const showMessage = (success: boolean, text: string, duration = 3000) => {
    setMessage({ success, text })
    setTimeout(() => setMessage(null), duration)
  }

  const updateEvent = (updates: Partial<PropellerEventData>) => {
    setEventData(prev => ({ ...prev, ...updates }))
  }

  // Navigation between multiple generated events
  const selectEvent = (index: number) => {
    if (index >= 0 && index < generatedEvents.length) {
      const updatedEvents = [...generatedEvents]
      updatedEvents[selectedEventIndex] = eventData
      setGeneratedEvents(updatedEvents)
      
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
      setGeneratedEvents([])
      setEventData({ ...defaultEvent })
      setSelectedEventIndex(0)
      return
    }
    
    const updatedEvents = generatedEvents.filter((_, i) => i !== index)
    setGeneratedEvents(updatedEvents)
    
    if (selectedEventIndex >= updatedEvents.length) {
      setSelectedEventIndex(updatedEvents.length - 1)
      setEventData(updatedEvents[updatedEvents.length - 1])
    } else if (index === selectedEventIndex) {
      setEventData(updatedEvents[selectedEventIndex])
    }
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

  // Apply event data to the Propeller form
  const applyToForm = () => {
    if (!eventData.title.trim()) {
      showMessage(false, "Please enter an event title")
      return
    }

    setIsApplying(true)
    setMessage(null)
    window.parent.postMessage({
      type: "smart-assistant-apply-propeller-event",
      eventData
    }, "*")
  }

  // Auto-add all events in queue
  const autoAddAllEvents = () => {
    if (generatedEvents.length === 0) {
      showMessage(false, "No events to add")
      return
    }

    setIsAutoAdding(true)
    setAutoAddProgress({ current: 0, total: generatedEvents.length, status: "Starting..." })
    setProcessedEvents([])
    setFailedEvents([])
    setMessage(null)

    // Send all events to content script for queue processing
    window.parent.postMessage({
      type: "smart-assistant-propeller-events-auto-add-all",
      events: generatedEvents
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
    const systemPrompt = `You are an AI assistant helping create events for Propeller (my.propcom.co.uk).
Generate event details based on the user's description. The user may describe ONE or MULTIPLE events.

Return a JSON object with this exact structure:
{
  "events": [
    {
      "title": "Event title (short, catchy)",
      "description": "Full event description (2-4 sentences, engaging, mentions what to expect)",
      "startDate": "YYYY-MM-DD format for event start date",
      "endDate": "YYYY-MM-DD format for event end date (same as start if single day)",
      "startTime": "HH:MM format (24-hour) for start time",
      "endTime": "HH:MM format (24-hour) for end time",
      "url": "Optional booking/info URL",
      "price": "Optional price (e.g. Free, £25, £10-£15)"
    }
  ]
}

Guidelines:
- Current date is ${now.toLocaleDateString('en-GB')}
- If the user describes multiple events, create an entry for EACH one
- Default start time is 19:00 (7pm), end time is 22:00 (10pm) unless specified
- Default duration is 3 hours unless specified
- Be creative with titles and descriptions
- For multi-day events, set endDate appropriately
- Times must be in 24-hour format (e.g. 19:00, not 7:00 PM)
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
      const eventsArray = generated.events || [generated]

      const formattedEvents: PropellerEventData[] = eventsArray.map((event: Record<string, unknown>) => {
        return {
          ...defaultEvent,
          title: (event.title as string) || "",
          description: (event.description as string) || "",
          startDate: (event.startDate as string) || "",
          endDate: (event.endDate as string) || (event.startDate as string) || "",
          startTime: (event.startTime as string) || "19:00",
          endTime: (event.endTime as string) || "22:00",
          url: (event.url as string) || "",
          price: (event.price as string) || "",
        }
      })

      setGeneratedEvents(formattedEvents)
      setSelectedEventIndex(0)
      setEventData(formattedEvents[0])
      
      if (formattedEvents.length > 1) {
        showMessage(true, `${formattedEvents.length} events generated! Use the navigator to switch between them.`)
      } else {
        showMessage(true, "Event details generated! Review and click Apply to fill the form.")
      }

    } catch (error) {
      console.error('[PropellerEventsPage] AI error:', error)
      showMessage(false, error instanceof Error ? error.message : "Failed to generate event")
    } finally {
      setIsGenerating(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* Auto-add Progress Overlay */}
      {isAutoAdding && autoAddProgress && (
        <Card className="p-4 border-primary bg-primary/5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <span className="font-medium">Auto-Adding Events...</span>
              </div>
              <Badge variant="secondary">
                {autoAddProgress.current} / {autoAddProgress.total}
              </Badge>
            </div>
            <div className="space-y-1">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>{autoAddProgress.status}</span>
                <span>{Math.round((autoAddProgress.current / autoAddProgress.total) * 100)}%</span>
              </div>
              <div className="h-2 bg-muted rounded-full overflow-hidden">
                <div 
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${(autoAddProgress.current / autoAddProgress.total) * 100}%` }}
                />
              </div>
            </div>
            {(processedEvents.length > 0 || failedEvents.length > 0) && (
              <div className="flex gap-2 text-xs">
                {processedEvents.length > 0 && (
                  <Badge variant="default" className="bg-green-500">
                    ✓ {processedEvents.length} Added
                  </Badge>
                )}
                {failedEvents.length > 0 && (
                  <Badge variant="destructive">
                    ✗ {failedEvents.length} Failed
                  </Badge>
                )}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* AI Generation */}
      <Card className="p-4">
        <div className="space-y-3">
          <Textarea
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Describe your event(s)... e.g., Live jazz night Friday 8pm, Comedy show next Saturday 7:30pm"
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
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={addNewEvent}>
              <Plus className="h-3 w-3 mr-1" />
              Add Event
            </Button>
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
              <Label className="text-xs text-muted-foreground">Start Date *</Label>
              <Input type="date" value={eventData.startDate} onChange={(e) => updateEvent({ startDate: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">End Date</Label>
              <Input type="date" value={eventData.endDate} onChange={(e) => updateEvent({ endDate: e.target.value })} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Start Time *</Label>
              <Input type="time" value={eventData.startTime} onChange={(e) => updateEvent({ startTime: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">End Time</Label>
              <Input type="time" value={eventData.endTime} onChange={(e) => updateEvent({ endTime: e.target.value })} />
            </div>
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
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Booking Link</Label>
              <Input value={eventData.url} onChange={(e) => updateEvent({ url: e.target.value })} placeholder="https://..." className="text-sm" />
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Price</Label>
              <Input value={eventData.price} onChange={(e) => updateEvent({ price: e.target.value })} placeholder="Leave empty or e.g., Free, £25" className="text-sm" />
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Poster Image URL</Label>
              <Input value={eventData.posterImage} onChange={(e) => updateEvent({ posterImage: e.target.value })} placeholder="https://..." className="text-sm" />
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Calendar</Label>
              <Select value={eventData.calendar} onValueChange={(v) => updateEvent({ calendar: v })}>
                <SelectTrigger className="text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="LEGACY">LEGACY</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Status</Label>
              <Select value={eventData.status} onValueChange={(v) => updateEvent({ status: v })}>
                <SelectTrigger className="text-sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="enabled">Enabled</SelectItem>
                  <SelectItem value="disabled">Disabled</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </Card>
        </CollapsibleContent>
      </Collapsible>

      {/* Actions */}
      <div className="space-y-2">
        {generatedEvents.length > 1 && (
          <Button 
            onClick={autoAddAllEvents} 
            disabled={isAutoAdding || isApplying} 
            className="w-full" 
            size="lg"
            variant="default"
          >
            {isAutoAdding ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Auto-Adding {autoAddProgress?.current || 0}/{autoAddProgress?.total || 0}...
              </>
            ) : (
              <>
                <Sparkles className="mr-2 h-4 w-4" />
                Auto-Add All {generatedEvents.length} Events
              </>
            )}
          </Button>
        )}
        
        <div className="flex gap-2">
          <Button onClick={applyToForm} disabled={isApplying || isAutoAdding || !eventData.title.trim()} className="flex-1" size="lg">
            {isApplying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
            Apply to Form
          </Button>
          <Button variant="outline" size="lg" onClick={() => { setEventData({ ...defaultEvent }); setGeneratedEvents([]); setSelectedEventIndex(0); setAiPrompt(""); }} disabled={isAutoAdding}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  )
}
