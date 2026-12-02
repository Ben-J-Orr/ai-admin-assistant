"use client"

import type React from "react"
import { useState, useEffect } from "react"
import { Moon, Sun, Sparkles, SettingsIcon, FileText, MessageSquare, Star, UtensilsCrossed, Eye, EyeOff, Check, Menu, Mail, Calendar } from "lucide-react"
import { FloatingButton } from "./floating-button"
import type { ExtensionSettings, SiteType } from "../types"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RunSheetPage } from "./pages/run-sheet-page"
import { MessagesPage } from "./pages/messages-page"
import { ReviewsPage } from "./pages/reviews-page"
import { PropComPage } from "./pages/propcom-page"
import { AtreemoPage } from "./pages/atreemo-page"
import { WPEventsPage } from "./pages/wp-events-page"
import { PropellerEventsPage } from "./pages/propeller-events-page"
import { CollinsPreordersPage } from "./pages/collins-preorders-page"
import { ParticleBackground } from "./particles"
import { Input } from "@/components/ui/input"
import { Slider } from "@/components/ui/slider"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { storage, defaultAIReviewSettings, DEFAULT_PROMPT_TEMPLATE, type AIReviewSettings } from "../lib/storage"

// Chrome API wrapper that falls back to localStorage for development
const chromeStorage = {
  get: (keys: string[], callback: (result: Record<string, unknown>) => void) => {
    if (typeof chrome !== "undefined" && chrome.storage?.sync) {
      chrome.storage.sync.get(keys, callback)
    } else {
      // Fallback for development
      const stored = localStorage.getItem("smart-assistant-settings")
      const settings = stored ? JSON.parse(stored) : null
      callback({ settings })
    }
  },
  set: (data: Record<string, unknown>) => {
    if (typeof chrome !== "undefined" && chrome.storage?.sync) {
      chrome.storage.sync.set(data)
    } else {
      // Fallback for development
      if (data.settings) {
        localStorage.setItem("smart-assistant-settings", JSON.stringify(data.settings))
      }
    }
  },
}

interface OverlayProps {
  simulatedSite?: string
  isOpen?: boolean
  onToggle?: () => void
  onClose?: () => void
  hideFloatingButton?: boolean
}

export function Overlay({ simulatedSite, isOpen = false, onToggle, onClose, hideFloatingButton = false }: OverlayProps) {
  const [settings, setSettings] = useState<ExtensionSettings>({
    darkMode: false,
    autoProcess: true,
    keywordHighlighting: true,
    notifications: true,
    buttonPosition: "bottom-right",
    perPageSettings: false,
    showParticles: true,
    showBlur: true,
  })
  const [currentSite, setCurrentSite] = useState<SiteType>("unknown")
  const [activeTab, setActiveTab] = useState<"reputation" | "collins" | "propcom" | "atreemo" | "wpevents" | "propellerevents" | "settings">("settings")
  const [collinsSubTab, setCollinsSubTab] = useState<"runsheet" | "messages" | "preorders">("runsheet")

  const [aiReviewSettings, setAIReviewSettings] = useState<AIReviewSettings>(defaultAIReviewSettings)
  const [showApiKey, setShowApiKey] = useState(false)
  const [aiSettingsSaved, setAISettingsSaved] = useState(false)

  // Load AI review settings on mount
  useEffect(() => {
    storage.getAIReviewSettings()
      .then(setAIReviewSettings)
      .catch((err) => {
        console.error("Failed to load AI review settings:", err)
        setAIReviewSettings(defaultAIReviewSettings)
      })
  }, [])

  // Update and save AI review settings
  const updateAISettings = (updates: Partial<AIReviewSettings>) => {
    try {
      const newSettings = { ...aiReviewSettings, ...updates }
      setAIReviewSettings(newSettings)
      storage.setAIReviewSettings(newSettings).catch(console.error)
      setAISettingsSaved(true)
      setTimeout(() => setAISettingsSaved(false), 1500)
    } catch (err) {
      console.error("Failed to update AI settings:", err)
    }
  }

  const [keywordSettings, setKeywordSettings] = useState({
    highlightFullNote: false,
    autoRefresh: true,
  })

  const [messageSettings, setMessageSettings] = useState({
    autoSummarize: false,
    includeHistory: true,
    maxSummaryLength: 500,
  })

  const [isVisible, setIsVisible] = useState(false)
  const [isFadingOut, setIsFadingOut] = useState(false)
  const [isInternalOpen, setIsInternalOpen] = useState(isOpen)

  useEffect(() => {
    chromeStorage.get(["settings"], (result: Record<string, unknown>) => {
      if (result.settings) {
        setSettings(result.settings as ExtensionSettings)
      }
    })

    if (simulatedSite) {
      setCurrentSite(simulatedSite as SiteType)
      // Auto-select tab based on simulated site
      if (simulatedSite === "reputation") {
        setActiveTab("reputation")
      } else if (simulatedSite === "bookings" || simulatedSite === "messages") {
        setActiveTab("collins")
        setCollinsSubTab(simulatedSite === "messages" ? "messages" : "runsheet")
      }
    }

    // Listen for page info and toggle from content script (parent window)
    const handleMessages = (event: MessageEvent) => {
      if (event.data.type === "smart-assistant-page-info") {
        const { site, subPage } = event.data
        console.log("[AI Admin Assistant Overlay] Received page info:", site, subPage)
        
        if (site === "reputation") {
          setCurrentSite("reputation")
          setActiveTab("reputation")
        } else if (site === "collins") {
          setCurrentSite(subPage === "messages" ? "messages" : "bookings")
          setActiveTab("collins")
          if (subPage === "messages") {
            setCollinsSubTab("messages")
          } else if (subPage === "preorders") {
            setCollinsSubTab("preorders")
          } else {
            setCollinsSubTab("runsheet")
          }
        } else if (site === "propcom") {
          setCurrentSite("propcom")
          setActiveTab("propcom")
        } else if (site === "propellerevents") {
          setCurrentSite("propellerevents")
          setActiveTab("propellerevents")
        } else if (site === "atreemo") {
          setCurrentSite("atreemo")
          setActiveTab("atreemo")
        } else if (site === "wpevents") {
          setCurrentSite("wpevents")
          setActiveTab("wpevents")
        }
      }
      
      // Handle toggle overlay from content script
      if (event.data.type === "toggleOverlay") {
        setIsInternalOpen((prev) => !prev)
      }
    }
    window.addEventListener("message", handleMessages)

    // Request page info from content script
    window.parent.postMessage({ type: "smart-assistant-get-page-info" }, "*")

    // Listen for messages from popup/background
    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((message: { action: string }) => {
        if (message.action === "toggleOverlay") {
          setIsInternalOpen((prev) => !prev)
        }
      })
    }

    return () => window.removeEventListener("message", handleMessages)
  }, [simulatedSite])

  // Trigger fade-in animation when overlay opens
  useEffect(() => {
    if (isInternalOpen) {
      setIsVisible(false)
      // Small delay to ensure the opacity-0 state is applied first
      const timer = setTimeout(() => setIsVisible(true), 20)
      return () => clearTimeout(timer)
    }
  }, [isInternalOpen])

  useEffect(() => {
    chromeStorage.set({ settings })
    // Apply to document for dev mode
    if (settings.darkMode) {
      document.documentElement.classList.add("dark")
    } else {
      document.documentElement.classList.remove("dark")
    }
  }, [settings])

  useEffect(() => {
    setIsInternalOpen(isOpen)
  }, [isOpen])

  // Notify parent window (content script) when overlay state changes
  useEffect(() => {
    window.parent.postMessage({
      type: "smart-assistant-overlay-state",
      isOpen: isInternalOpen
    }, "*")
  }, [isInternalOpen])

  // Close overlay on ESC key press
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isInternalOpen) {
        handleClose()
      }
    }
    
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isInternalOpen])

  const toggleSetting = (key: keyof ExtensionSettings) => {
    setSettings((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const handleClose = () => {
    setIsFadingOut(true)
    setTimeout(() => {
      setIsFadingOut(false)
      setIsInternalOpen(false)
      onClose?.()
    }, 300)
  }

  const handleToggle = () => {
    if (isInternalOpen) {
      handleClose()
    } else {
      setIsInternalOpen(true)
      onToggle?.()
    }
  }

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      handleClose()
    }
  }

  const getSiteInfo = () => {
    switch (currentSite) {
      case "reputation":
        return {
          title: "Reviews Helper",
          icon: Star,
          color: "text-purple-500",
        }
      case "bookings":
        return {
          title: "Run Sheet Helper",
          icon: FileText,
          color: "text-emerald-500",
        }
      case "messages":
        return {
          title: "Messages Assistant",
          icon: MessageSquare,
          color: "text-amber-500",
        }
      case "propcom":
        return {
          title: "Menu Helper",
          icon: UtensilsCrossed,
          color: "text-blue-500",
        }
      case "atreemo":
        return {
          title: "Mailer Automator",
          icon: Mail,
          color: "text-rose-500",
        }
      case "wpevents":
        return {
          title: "WP Events Helper",
          icon: Calendar,
          color: "text-indigo-500",
        }
      case "propellerevents":
        return {
          title: "Propeller Events",
          icon: Calendar,
          color: "text-cyan-500",
        }
      default:
        return {
          title: "AI Admin Assistant",
          icon: SettingsIcon,
          color: "text-slate-500",
        }
    }
  }

  const siteInfo = getSiteInfo()
  const SiteIcon = siteInfo.icon

  const renderPageContent = () => {
    switch (currentSite) {
      case "bookings":
        return <RunSheetPage />
      case "messages":
        return <MessagesPage />
      case "reputation":
        return <ReviewsPage />
      case "propcom":
        return <PropComPage />
      default:
        return (
          <div className="flex h-full items-center justify-center p-6">
            <div className="text-center">
              <SettingsIcon className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
              <h3 className="mb-2 font-semibold">No Site Detected</h3>
              <p className="text-sm text-muted-foreground">
                Navigate to a supported site to use the extension features.
              </p>
            </div>
          </div>
        )
    }
  }

  const PreordersComponent = CollinsPreordersPage as unknown as React.ComponentType

  const renderCollinsContent = () => {
    return (
      <Tabs
        value={collinsSubTab}
        onValueChange={(v) => setCollinsSubTab(v as "runsheet" | "messages" | "preorders")}
        className="w-full"
      >
        <TabsList className="w-full grid grid-cols-3 mb-4">
          <TabsTrigger value="runsheet">Run Sheet</TabsTrigger>
          <TabsTrigger value="messages">Messages</TabsTrigger>
          <TabsTrigger value="preorders">Pre-orders</TabsTrigger>
        </TabsList>

        <TabsContent value="runsheet">
          <RunSheetPage />
        </TabsContent>

        <TabsContent value="messages">
          <MessagesPage />
        </TabsContent>

        <TabsContent value="preorders">
          <PreordersComponent />
        </TabsContent>
      </Tabs>
    )
  }

  const renderAllSettings = () => {
    return (
      <Tabs defaultValue="reviews" className="w-full">
        <TabsList className="w-full grid grid-cols-3 mb-4">
          <TabsTrigger value="reviews">Reviews</TabsTrigger>
          <TabsTrigger value="bookings">Run Sheet</TabsTrigger>
          <TabsTrigger value="messages">Messages</TabsTrigger>
        </TabsList>

        <TabsContent value="reviews">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                AI Review Settings
              </h3>
              {aiSettingsSaved && (
                <span className="flex items-center text-green-600 dark:text-green-400 text-xs">
                  <Check className="h-3 w-3 mr-1" />
                  Saved
                </span>
              )}
            </div>
            
            {/* API Key & Model */}
            <div className="rounded-lg border bg-card p-4 space-y-3">
              <div className="space-y-2">
                <Label>OpenAI API Key</Label>
                <div className="flex gap-2">
                  <Input
                    type={showApiKey ? "text" : "password"}
                    placeholder="sk-..."
                    value={aiReviewSettings?.openaiApiKey || ''}
                    onChange={(e) => updateAISettings({ openaiApiKey: e.target.value })}
                    className="flex-1"
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setShowApiKey(!showApiKey)}
                  >
                    {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
              <div className="space-y-2">
                <Label>GPT Model</Label>
                <Select
                  value={aiReviewSettings?.gptModel || 'gpt-5.2'}
                  onValueChange={(value) => updateAISettings({ gptModel: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper" sideOffset={5} className="z-[10002]">
                    <SelectItem value="gpt-5.5">GPT-5.5 (Most Capable)</SelectItem>
                    <SelectItem value="gpt-5.4">GPT-5.4</SelectItem>
                    <SelectItem value="gpt-5.4-mini">GPT-5.4 Mini (Fast)</SelectItem>
                    <SelectItem value="gpt-5.2">GPT-5.2 (Recommended)</SelectItem>
                    <SelectItem value="gpt-5">GPT-5</SelectItem>
                    <SelectItem value="gpt-4o">GPT-4o (Legacy)</SelectItem>
                    <SelectItem value="gpt-4o-mini">GPT-4o Mini (Legacy)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Tone, Format, Max Words, Sign Off - Compact Row */}
            <div className="rounded-lg border bg-card p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {/* Tone */}
                <div className="space-y-1.5">
                  <Label className="text-xs">Tone</Label>
                  <Select
                    value={aiReviewSettings?.aiReviewTone || 'warm'}
                    onValueChange={(value) => updateAISettings({ aiReviewTone: value as AIReviewSettings['aiReviewTone'] })}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" sideOffset={5} className="z-[10002]">
                      <SelectItem value="warm">Warm & Friendly</SelectItem>
                      <SelectItem value="professional">Professional</SelectItem>
                      <SelectItem value="casual">Casual</SelectItem>
                      <SelectItem value="enthusiastic">Enthusiastic</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Format */}
                <div className="space-y-1.5">
                  <Label className="text-xs">Format</Label>
                  <Select
                    value={aiReviewSettings?.aiReviewFormat || 'single'}
                    onValueChange={(value) => updateAISettings({ aiReviewFormat: value as AIReviewSettings['aiReviewFormat'] })}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" sideOffset={5} className="z-[10002]">
                      <SelectItem value="single">Single Paragraph</SelectItem>
                      <SelectItem value="paragraphs">Multiple Paragraphs</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {/* Max Words */}
                <div className="space-y-1.5">
                  <Label className="text-xs">Max Words</Label>
                  <Input
                    type="number"
                    min={20}
                    max={500}
                    value={aiReviewSettings?.aiReviewMaxWords ?? 100}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10)
                      updateAISettings({ aiReviewMaxWords: isNaN(val) ? 100 : val })
                    }}
                    className="h-9"
                  />
                </div>

                {/* Sign Off */}
                <div className="space-y-1.5">
                  <Label className="text-xs">Sign Off</Label>
                  <Input
                    placeholder="The Team"
                    value={aiReviewSettings?.aiReviewSignOff || ''}
                    onChange={(e) => updateAISettings({ aiReviewSignOff: e.target.value })}
                    className="h-9"
                  />
                </div>
              </div>
            </div>

            {/* Auto Derive Venue */}
            <div className="flex items-center justify-between rounded-lg border bg-card p-4">
              <div className="space-y-0.5">
                <Label>Auto-detect Venue Name</Label>
                <p className="text-xs text-muted-foreground">Use venue name in responses</p>
              </div>
              <Switch
                checked={aiReviewSettings?.aiReviewAutoDerive ?? true}
                onCheckedChange={(checked) => updateAISettings({ aiReviewAutoDerive: checked })}
              />
            </div>

            {/* Auto Attach Files */}
            <div className="flex items-center justify-between rounded-lg border bg-card p-4">
              <div className="space-y-0.5">
                <Label>Auto-attach Files</Label>
                <p className="text-xs text-muted-foreground">Automatically select attachments based on email content</p>
              </div>
              <Switch
                checked={aiReviewSettings?.autoAttachFiles ?? true}
                onCheckedChange={(checked) => updateAISettings({ autoAttachFiles: checked })}
              />
            </div>

            {/* Custom Prompt */}
            <div className="rounded-lg border bg-card p-4 space-y-2">
              <div className="flex items-center justify-between">
                <Label>AI Prompt</Label>
                {aiReviewSettings?.aiReviewPrompt && aiReviewSettings.aiReviewPrompt !== DEFAULT_PROMPT_TEMPLATE && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 text-xs"
                    onClick={() => updateAISettings({ aiReviewPrompt: DEFAULT_PROMPT_TEMPLATE })}
                  >
                    Reset to default
                  </Button>
                )}
              </div>
              <Textarea
                value={aiReviewSettings?.aiReviewPrompt || DEFAULT_PROMPT_TEMPLATE}
                onChange={(e) => updateAISettings({ aiReviewPrompt: e.target.value })}
                className="min-h-[200px] text-xs font-mono"
              />
              <p className="text-xs text-muted-foreground">
                Placeholders: {"{{toneDescription}}"}, {"{{formatInstruction}}"}, {"{{maxWords}}"}, {"{{signOff}}"}, {"{{venueLine}}"}
              </p>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="bookings">
          <div>
            <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Keyword Highlighting Settings
            </h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                <div className="space-y-1">
                  <Label htmlFor="keyword-highlighting-all" className="font-semibold">
                    Keyword Highlighting
                  </Label>
                  <p className="text-sm text-muted-foreground">Highlight important terms in booking notes</p>
                </div>
                <Switch
                  id="keyword-highlighting-all"
                  checked={settings.keywordHighlighting}
                  onCheckedChange={() => toggleSetting("keywordHighlighting")}
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                <div className="space-y-1">
                  <Label htmlFor="highlight-full-note-all" className="font-semibold">
                    Highlight full note section
                  </Label>
                  <p className="text-sm text-muted-foreground">Highlight entire booking note instead of just keyword</p>
                </div>
                <Switch
                  id="highlight-full-note-all"
                  checked={keywordSettings.highlightFullNote}
                  onCheckedChange={(checked) => setKeywordSettings({ ...keywordSettings, highlightFullNote: checked })}
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                <div className="space-y-1">
                  <Label htmlFor="auto-refresh-all" className="font-semibold">
                    Auto refresh highlights
                  </Label>
                  <p className="text-sm text-muted-foreground">Automatically refresh when page content changes</p>
                </div>
                <Switch
                  id="auto-refresh-all"
                  checked={keywordSettings.autoRefresh}
                  onCheckedChange={(checked) => setKeywordSettings({ ...keywordSettings, autoRefresh: checked })}
                />
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="messages">
          <div>
            <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
              Messages AI Settings
            </h3>
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                <div className="space-y-1">
                  <Label htmlFor="auto-summarize-all" className="font-semibold">
                    Auto-generate summaries
                  </Label>
                  <p className="text-sm text-muted-foreground">Automatically summarize when opening a conversation</p>
                </div>
                <Switch
                  id="auto-summarize-all"
                  checked={messageSettings.autoSummarize}
                  onCheckedChange={(checked) => setMessageSettings({ ...messageSettings, autoSummarize: checked })}
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                <div className="space-y-1">
                  <Label htmlFor="include-history-all" className="font-semibold">
                    Include conversation history
                  </Label>
                  <p className="text-sm text-muted-foreground">Include past messages in AI context</p>
                </div>
                <Switch
                  id="include-history-all"
                  checked={messageSettings.includeHistory}
                  onCheckedChange={(checked) => setMessageSettings({ ...messageSettings, includeHistory: checked })}
                />
              </div>

              <div className="rounded-xl border bg-card p-5">
                <Label htmlFor="max-summary-length-all">
                  Max summary length: {messageSettings.maxSummaryLength} chars
                </Label>
                <Slider
                  id="max-summary-length-all"
                  min={200}
                  max={1000}
                  step={50}
                  value={[messageSettings.maxSummaryLength]}
                  onValueChange={([value]) => setMessageSettings({ ...messageSettings, maxSummaryLength: value })}
                  className="mt-2"
                />
              </div>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    )
  }

  const renderSettings = () => {
    return (
      <div className="space-y-4">
        <div>
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            General Settings
          </h3>
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border bg-card p-4">
              <div className="space-y-0.5">
                <Label>Dark mode</Label>
                <p className="text-xs text-muted-foreground">Toggle dark theme</p>
              </div>
              <Switch checked={settings.darkMode} onCheckedChange={() => toggleSetting("darkMode")} />
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-card p-4">
              <div className="space-y-0.5">
                <Label>Notifications</Label>
                <p className="text-xs text-muted-foreground">Show notifications</p>
              </div>
              <Switch checked={settings.notifications} onCheckedChange={() => toggleSetting("notifications")} />
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-card p-4">
              <div className="space-y-0.5">
                <Label>Per-Page Settings</Label>
                <p className="text-xs text-muted-foreground">Show only current page settings</p>
              </div>
              <Switch checked={settings.perPageSettings} onCheckedChange={() => toggleSetting("perPageSettings")} />
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-card p-4">
              <div className="space-y-0.5">
                <Label>Background Blur</Label>
                <p className="text-xs text-muted-foreground">Apply blur effect to backdrop</p>
              </div>
              <Switch checked={settings.showBlur} onCheckedChange={() => toggleSetting("showBlur")} />
            </div>
            <div className="flex items-center justify-between rounded-lg border bg-card p-4">
              <div className="space-y-0.5">
                <Label>Particles</Label>
                <p className="text-xs text-muted-foreground">Show animated particles background</p>
              </div>
              <Switch checked={settings.showParticles} onCheckedChange={() => toggleSetting("showParticles")} />
            </div>
          </div>
        </div>

        <div>
          <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            Toggle Button Position
          </h3>
          <Select
            value={settings.buttonPosition}
            onValueChange={(value: ExtensionSettings["buttonPosition"]) => setSettings((prev) => ({ ...prev, buttonPosition: value }))}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select position" />
            </SelectTrigger>
            <SelectContent position="popper" sideOffset={5} className="z-[10002]">
              <SelectItem value="top-left">Top Left</SelectItem>
              <SelectItem value="top-right">Top Right</SelectItem>
              <SelectItem value="bottom-left">Bottom Left</SelectItem>
              <SelectItem value="bottom-right">Bottom Right</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {settings.perPageSettings ? (
          <>
            {currentSite === "bookings" && (
              <div>
                <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  Keyword Highlighting Settings
                </h3>
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                    <div className="space-y-1">
                      <Label htmlFor="keyword-highlighting" className="font-semibold">
                        Keyword Highlighting
                      </Label>
                      <p className="text-sm text-muted-foreground">Highlight important terms in booking notes</p>
                    </div>
                    <Switch
                      id="keyword-highlighting"
                      checked={settings.keywordHighlighting}
                      onCheckedChange={() => toggleSetting("keywordHighlighting")}
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                    <div className="space-y-1">
                      <Label htmlFor="highlight-full-note" className="font-semibold">
                        Highlight full note section
                      </Label>
                      <p className="text-sm text-muted-foreground">
                        Highlight entire booking note instead of just keyword
                      </p>
                    </div>
                    <Switch
                      id="highlight-full-note"
                      checked={keywordSettings.highlightFullNote}
                      onCheckedChange={(checked) =>
                        setKeywordSettings({ ...keywordSettings, highlightFullNote: checked })
                      }
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                    <div className="space-y-1">
                      <Label htmlFor="auto-refresh" className="font-semibold">
                        Auto refresh highlights
                      </Label>
                      <p className="text-sm text-muted-foreground">Automatically refresh when page content changes</p>
                    </div>
                    <Switch
                      id="auto-refresh"
                      checked={keywordSettings.autoRefresh}
                      onCheckedChange={(checked) => setKeywordSettings({ ...keywordSettings, autoRefresh: checked })}
                    />
                  </div>
                </div>
              </div>
            )}
            {currentSite === "messages" && (
              <div>
                <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  Messages AI Settings
                </h3>
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                    <div className="space-y-1">
                      <Label htmlFor="auto-summarize" className="font-semibold">
                        Auto-generate summaries
                      </Label>
                      <p className="text-sm text-muted-foreground">
                        Automatically summarize when opening a conversation
                      </p>
                    </div>
                    <Switch
                      id="auto-summarize"
                      checked={messageSettings.autoSummarize}
                      onCheckedChange={(checked) => setMessageSettings({ ...messageSettings, autoSummarize: checked })}
                    />
                  </div>

                  <div className="flex items-center justify-between rounded-xl border bg-card p-5">
                    <div className="space-y-1">
                      <Label htmlFor="include-history" className="font-semibold">
                        Include conversation history
                      </Label>
                      <p className="text-sm text-muted-foreground">Include past messages in AI context</p>
                    </div>
                    <Switch
                      id="include-history"
                      checked={messageSettings.includeHistory}
                      onCheckedChange={(checked) => setMessageSettings({ ...messageSettings, includeHistory: checked })}
                    />
                  </div>

                  <div className="rounded-xl border bg-card p-5">
                    <Label htmlFor="max-summary-length">
                      Max summary length: {messageSettings.maxSummaryLength} chars
                    </Label>
                    <Slider
                      id="max-summary-length"
                      min={200}
                      max={1000}
                      step={50}
                      value={[messageSettings.maxSummaryLength]}
                      onValueChange={([value]) => setMessageSettings({ ...messageSettings, maxSummaryLength: value })}
                      className="mt-2"
                    />
                  </div>
                </div>
              </div>
            )}
          </>
        ) : (
          renderAllSettings()
        )}
      </div>
    )
  }

  return (
    <div className={settings.darkMode ? "dark" : ""} style={{ background: 'transparent' }}>
      {!hideFloatingButton && (
        <FloatingButton isOverlayOpen={isInternalOpen} position={settings.buttonPosition} onClick={handleToggle} />
      )}

      {/* Overlay */}
      {isInternalOpen && (
        <div
          className="fixed inset-0 z-[10000] flex items-center justify-center"
          style={{ pointerEvents: "auto" }}
          onClick={handleBackdropClick}
        >
          {/* Background with blur - fades out on close */}
          <div 
            className={`absolute inset-0 pointer-events-none transition-opacity duration-300 ease-out ${
              settings.darkMode ? 'bg-black/70' : 'bg-black/50'
            } ${
              settings.showBlur ? 'backdrop-blur-md' : ''
            } ${isFadingOut ? 'opacity-0' : 'opacity-100'}`} 
          />
          {/* Particles - fades out on close */}
          {settings.showParticles && (
            <div className={`absolute inset-0 overflow-hidden pointer-events-none transition-opacity duration-300 ease-out ${
              isFadingOut ? 'opacity-0' : 'opacity-100'
            }`}>
              <ParticleBackground />
            </div>
          )}
          {/* Card - scales and fades out on close */}
          <Card
            className={`relative w-full max-w-5xl shadow-2xl border-2 pointer-events-auto transition-all duration-300 ease-out ${
              isVisible && !isFadingOut ? "scale-100 opacity-100" : "scale-95 opacity-0"
            }`}
          >
            <div className="flex h-[650px]">
              {/* Sidebar */}
              <div className="w-72 border-r bg-muted/20 flex flex-col">
                <div className="border-b p-4 space-y-3">
                  {/* macOS-style traffic lights */}
                  <div className="flex items-center gap-3">
                    <div className={`rounded-xl bg-gradient-to-br from-primary/20 to-primary/10 p-3 ${siteInfo.color}`}>
                      <SiteIcon className="h-6 w-6" />
                    </div>
                    <div className="flex-1">
                      <h3 className="font-bold text-lg leading-none">AI Admin Assistant</h3>
                      <p className="mt-1.5 text-xs text-muted-foreground">Chrome Extension v1.0</p>
                    </div>
                  </div>
                  {/* Current site indicator badge */}
                  <div className="rounded-lg bg-card border px-2.5 py-1.5">
                    <p className="text-xs text-muted-foreground mb-0.5">Current page</p>
                    <p className="text-sm font-semibold">{siteInfo.title}</p>
                  </div>
                </div>

                {/* Navigation */}
                <div className="flex-1 p-3">
                  <div className="space-y-1.5">
                    <Button
                      variant={activeTab === "reputation" ? "secondary" : "ghost"}
                      className="w-full justify-start"
                      onClick={() => setActiveTab("reputation")}
                    >
                      <Star className="mr-3 h-4 w-4" />
                      <span className="font-medium">Reputation</span>
                    </Button>
                    <Button
                      variant={activeTab === "collins" ? "secondary" : "ghost"}
                      className="w-full justify-start"
                      onClick={() => setActiveTab("collins")}
                    >
                      <UtensilsCrossed className="mr-3 h-4 w-4" />
                      <span className="font-medium">Collins</span>
                    </Button>
                    <Button
                      variant={activeTab === "propcom" ? "secondary" : "ghost"}
                      className="w-full justify-start"
                      onClick={() => setActiveTab("propcom")}
                    >
                      <Menu className="mr-3 h-4 w-4" />
                      <span className="font-medium">Menu Helper</span>
                    </Button>
                    <Button
                      variant={activeTab === "atreemo" ? "secondary" : "ghost"}
                      className="w-full justify-start"
                      onClick={() => setActiveTab("atreemo")}
                    >
                      <Mail className="mr-3 h-4 w-4" />
                      <span className="font-medium">Mailer Builder</span>
                    </Button>
                    <Button
                      variant={activeTab === "wpevents" ? "secondary" : "ghost"}
                      className="w-full justify-start"
                      onClick={() => setActiveTab("wpevents")}
                    >
                      <Calendar className="mr-3 h-4 w-4" />
                      <span className="font-medium">WP Events</span>
                    </Button>
                    <Button
                      variant={activeTab === "propellerevents" ? "secondary" : "ghost"}
                      className="w-full justify-start"
                      onClick={() => setActiveTab("propellerevents")}
                    >
                      <Calendar className="mr-3 h-4 w-4" />
                      <span className="font-medium">Propeller Events</span>
                    </Button>
                    <Button
                      variant={activeTab === "settings" ? "secondary" : "ghost"}
                      className="w-full justify-start"
                      onClick={() => setActiveTab("settings")}
                    >
                      <SettingsIcon className="mr-3 h-4 w-4" />
                      <span className="font-medium">Settings</span>
                    </Button>
                  </div>
                </div>

                {/* Footer */}
                <div className="border-t p-3 space-y-2">
                  <div className="rounded-xl border bg-gradient-to-br from-card to-muted/30 p-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        {settings.darkMode ? (
                          <Moon className="h-5 w-5 text-blue-400" />
                        ) : (
                          <Sun className="h-5 w-5 text-amber-500" />
                        )}
                        <div>
                          <span className="text-sm font-semibold">Theme</span>
                          <p className="text-xs text-muted-foreground">
                            {settings.darkMode ? "Dark mode" : "Light mode"}
                          </p>
                        </div>
                      </div>
                      <Switch checked={settings.darkMode} onCheckedChange={() => toggleSetting("darkMode")} />
                    </div>
                  </div>
                </div>
              </div>

              {/* Main Content */}
              <div className="flex flex-1 flex-col bg-gradient-to-br from-background to-muted/10">
                {/* Header */}
                <div className="flex items-center justify-between p-3 border-b">
                  <div className="flex items-center gap-3">
                    <Sparkles className="w-5 h-5 text-primary" />
                    <h2 className="text-lg font-semibold">Extension Assistant</h2>
                  </div>
                  {/* macOS traffic lights */}
                  <div className="flex items-center gap-2 mr-[15px]">
                    <button
                      onClick={handleClose}
                      className="w-3 h-3 rounded-full bg-yellow-500 hover:bg-yellow-600 transition-colors cursor-pointer"
                      aria-label="Minimize"
                    />
                    <button
                      onClick={handleClose}
                      className="w-3 h-3 rounded-full bg-red-500 hover:bg-red-600 transition-colors cursor-pointer"
                      aria-label="Close"
                    />
                  </div>
                </div>

                {/* Tab Content */}
                <div className="flex-1 min-h-0">
                  <ScrollArea className="h-full">
                    <div className="p-4">
                      {activeTab === "reputation" && <ReviewsPage />}
                      {activeTab === "collins" && renderCollinsContent()}
                      {activeTab === "propcom" && <PropComPage />}
                      {activeTab === "atreemo" && <AtreemoPage />}
                      {activeTab === "wpevents" && <WPEventsPage />}
                      {activeTab === "propellerevents" && <PropellerEventsPage />}
                      {activeTab === "settings" && renderSettings()}
                    </div>
                  </ScrollArea>
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  )
}

