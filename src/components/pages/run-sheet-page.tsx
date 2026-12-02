"use client"

import { useState, useEffect, useRef } from "react"
import { Plus, Sparkles, Search, Pencil, Trash2, RefreshCw, Upload, Download, ChevronDown, Play, X, Check, AlertTriangle, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog"

interface KeywordConfig {
  keyword: string
  color: string
  synonyms: string[]
  ignorePhrases: string[]
}

interface CollinsSettings {
  keywords: KeywordConfig[]
  highlightFullSection: boolean
  detectTurnovers: boolean
  autoRefresh: boolean
}

interface ImportedJSON {
  version?: number
  exportedAt?: string
  keywords: KeywordConfig[]
}

const defaultSettings: CollinsSettings = {
  keywords: [],
  highlightFullSection: false,
  detectTurnovers: true,
  autoRefresh: true,
}

// Storage helper functions - use LOCAL storage for keywords (larger capacity than sync)
const saveToStorage = (settings: CollinsSettings): Promise<void> => {
  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ collinsSettings: settings }, () => {
        console.log('[Collins Helper] Settings saved to chrome.storage.local', settings.keywords.length, 'keywords')
        resolve()
      })
    } else {
      localStorage.setItem('collinsSettings', JSON.stringify(settings))
      console.log('[Collins Helper] Settings saved to localStorage', settings.keywords.length, 'keywords')
      resolve()
    }
  })
}

export function RunSheetPage() {
  const [settings, setSettings] = useState<CollinsSettings>(defaultSettings)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [searchQuery, setSearchQuery] = useState("")
  const [isRunning, setIsRunning] = useState(false)
  const [lastResult, setLastResult] = useState<{ keywordCount: number; turnoverCount: number } | null>(null)
  const [editingKeyword, setEditingKeyword] = useState<KeywordConfig | null>(null)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [isAiSuggesting, setIsAiSuggesting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Add Keyword Dialog state
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [newKeyword, setNewKeyword] = useState("")
  const [newColor, setNewColor] = useState("#fff3cd")
  const [newSynonyms, setNewSynonyms] = useState("")
  const [newIgnorePhrases, setNewIgnorePhrases] = useState("")
  const [isAiSuggestingSynonyms, setIsAiSuggestingSynonyms] = useState(false)

  // Load settings from storage (use LOCAL storage for larger capacity)
  useEffect(() => {
    const loadSettings = async () => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        chrome.storage.local.get(['collinsSettings'], (result) => {
          console.log('[Collins Helper] Loaded settings from chrome.storage.local:', result.collinsSettings?.keywords?.length || 0, 'keywords')
          if (result.collinsSettings) {
            setSettings({ ...defaultSettings, ...result.collinsSettings })
            // Initialize collapsed state for all color groups
            const colors = new Set<string>(result.collinsSettings.keywords?.map((k: KeywordConfig) => k.color) || [])
            const collapsed: Record<string, boolean> = {}
            colors.forEach(color => { collapsed[color] = true })
            setCollapsedGroups(collapsed)
          }
        })
      } else {
        const stored = localStorage.getItem('collinsSettings')
        console.log('[Collins Helper] Loaded settings from localStorage')
        if (stored) {
          const parsed = JSON.parse(stored)
          setSettings({ ...defaultSettings, ...parsed })
          const colors = new Set<string>(parsed.keywords?.map((k: KeywordConfig) => k.color) || [])
          const collapsed: Record<string, boolean> = {}
          colors.forEach(color => { collapsed[color] = true })
          setCollapsedGroups(collapsed)
        }
      }
    }
    loadSettings()

    // Listen for results from content script
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type === "smart-assistant-collins-result") {
        setLastResult({ keywordCount: event.data.keywordCount, turnoverCount: event.data.turnoverCount })
        setIsRunning(false)
      }
      if (event.data.type === "smart-assistant-collins-cleared") {
        setLastResult(null)
      }
    }
    window.addEventListener("message", handleMessage)
    return () => window.removeEventListener("message", handleMessage)
  }, [])

  // Save settings to storage (must use LOCAL storage - same as loading)
  const saveSettings = async (newSettings: CollinsSettings) => {
    setSettings(newSettings)
    await saveToStorage(newSettings)
    
    // Also notify parent window (content script) about the settings change
    window.parent.postMessage({
      type: "smart-assistant-inject-refresh-button",
      keywords: newSettings.keywords,
      highlightFullSection: newSettings.highlightFullSection,
      detectTurnovers: newSettings.detectTurnovers,
    }, "*")
  }

  const resetAddDialog = () => {
    setNewKeyword("")
    setNewColor("#fff3cd")
    setNewSynonyms("")
    setNewIgnorePhrases("")
  }

  const addKeyword = () => {
    if (newKeyword.trim()) {
      const synonymsArray = newSynonyms.split('\n').map(s => s.trim()).filter(Boolean)
      const ignoreArray = newIgnorePhrases.split('\n').map(s => s.trim()).filter(Boolean)
      
      const newKw: KeywordConfig = {
        keyword: newKeyword.trim(),
        color: newColor,
        synonyms: synonymsArray,
        ignorePhrases: ignoreArray,
      }
      
      const newSettings = { ...settings, keywords: [...settings.keywords, newKw] }
      saveSettings(newSettings)
      setCollapsedGroups((prev) => ({ ...prev, [newColor]: true }))
      resetAddDialog()
      setAddDialogOpen(false)
    }
  }

  const deleteKeyword = (keyword: string) => {
    const newSettings = { ...settings, keywords: settings.keywords.filter((k) => k.keyword !== keyword) }
    saveSettings(newSettings)
  }

  const updateKeyword = (original: string, updated: KeywordConfig) => {
    const newKeywords = settings.keywords.map(k => k.keyword === original ? updated : k)
    saveSettings({ ...settings, keywords: newKeywords })
    setEditDialogOpen(false)
    setEditingKeyword(null)
  }

  // Group keywords by color
  const groupedKeywords = settings.keywords.reduce((acc, keyword) => {
    if (!acc[keyword.color]) {
      acc[keyword.color] = []
    }
    acc[keyword.color].push(keyword)
    return acc
  }, {} as Record<string, KeywordConfig[]>)

  const filteredGroups = Object.entries(groupedKeywords).filter(([_, kwList]) =>
    kwList.some((kw) => 
      kw.keyword.toLowerCase().includes(searchQuery.toLowerCase()) ||
      kw.synonyms.some(s => s.toLowerCase().includes(searchQuery.toLowerCase()))
    )
  )

  const toggleGroup = (color: string) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [color]: !prev[color],
    }))
  }

  const runHighlighting = () => {
    setIsRunning(true)
    window.parent.postMessage({
      type: "smart-assistant-run-collins",
      keywords: settings.keywords,
      highlightFullSection: settings.highlightFullSection,
      detectTurnovers: settings.detectTurnovers,
    }, "*")
  }

  const clearHighlights = () => {
    window.parent.postMessage({ type: "smart-assistant-clear-collins" }, "*")
  }

  // AI Suggest Keywords
  const suggestKeywords = async () => {
    setIsAiSuggesting(true)
    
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
      alert('Please add your OpenAI API key in Settings first')
      setIsAiSuggesting(false)
      return
    }

    try {
      const existingKeywords = settings.keywords.map(k => k.keyword).join(', ')
      
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-5.4-mini',
          messages: [
            {
              role: 'system',
              content: `You are a hospitality assistant. Suggest keywords for highlighting important information in restaurant/pub booking notes. Return a JSON array of keyword objects with: keyword, color (hex), synonyms (array), ignorePhrases (array). Use colors: #ffcccc for dietary/allergies, #fff3cd for general requests, #d1ecf1 for accessibility, #d4edda for location preferences.`
            },
            {
              role: 'user',
              content: `Suggest 5 new keywords for a hospitality booking system. ${existingKeywords ? `I already have: ${existingKeywords}. Suggest different ones.` : ''} Return ONLY a JSON array, no explanation.`
            }
          ],
          temperature: 0.7,
        }),
      })

      const data = await response.json()
      const content = data.choices?.[0]?.message?.content || ''
      
      // Parse the JSON response
      const jsonMatch = content.match(/\[[\s\S]*\]/)
      if (jsonMatch) {
        const suggested: KeywordConfig[] = JSON.parse(jsonMatch[0])
        const newKeywords = [...settings.keywords, ...suggested]
        const newSettings = { ...settings, keywords: newKeywords }
        
        // Use saveSettings for consistent saving
        await saveSettings(newSettings)
        
        // Update collapsed groups
        const colors = new Set(newKeywords.map(k => k.color))
        const collapsed: Record<string, boolean> = {}
        colors.forEach(color => { collapsed[color] = true })
        setCollapsedGroups(collapsed)
      }
    } catch (err) {
      console.error('[Collins Helper] AI suggestion error:', err)
      alert('Failed to get AI suggestions. Check your API key.')
    }
    
    setIsAiSuggesting(false)
  }

  // AI Suggest Synonyms for current keyword in add dialog
  const suggestSynonyms = async () => {
    if (!newKeyword.trim()) {
      alert('Please enter a keyword first')
      return
    }

    setIsAiSuggestingSynonyms(true)
    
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
      alert('Please add your OpenAI API key in Settings first')
      setIsAiSuggestingSynonyms(false)
      return
    }

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-5.4-mini',
          messages: [
            {
              role: 'system',
              content: `You are a hospitality assistant. Given a keyword used for highlighting booking notes in restaurants/pubs, suggest synonyms and related terms that should also be highlighted. Consider misspellings, abbreviations, and related concepts. Return ONLY a JSON array of strings.`
            },
            {
              role: 'user',
              content: `Suggest 5-10 synonyms/related terms for the keyword: "${newKeyword}". Return ONLY a JSON array of strings, no explanation.`
            }
          ],
          temperature: 0.7,
        }),
      })

      const data = await response.json()
      const content = data.choices?.[0]?.message?.content || ''
      
      // Parse the JSON response
      const jsonMatch = content.match(/\[[\s\S]*\]/)
      if (jsonMatch) {
        const suggested: string[] = JSON.parse(jsonMatch[0])
        const existingSynonyms = newSynonyms.split('\n').map(s => s.trim()).filter(Boolean)
        const allSynonyms = [...new Set([...existingSynonyms, ...suggested])]
        setNewSynonyms(allSynonyms.join('\n'))
      }
    } catch (err) {
      console.error('[Collins Helper] AI synonym suggestion error:', err)
      alert('Failed to get AI suggestions. Check your API key.')
    }
    
    setIsAiSuggestingSynonyms(false)
  }

  // AI Suggest Synonyms for editing dialog
  const suggestSynonymsForEdit = async () => {
    if (!editingKeyword?.keyword.trim()) return

    setIsAiSuggestingSynonyms(true)
    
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
      alert('Please add your OpenAI API key in Settings first')
      setIsAiSuggestingSynonyms(false)
      return
    }

    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-5.4-mini',
          messages: [
            {
              role: 'system',
              content: `You are a hospitality assistant. Given a keyword used for highlighting booking notes in restaurants/pubs, suggest synonyms and related terms that should also be highlighted. Consider misspellings, abbreviations, and related concepts. Return ONLY a JSON array of strings.`
            },
            {
              role: 'user',
              content: `Suggest 5-10 synonyms/related terms for the keyword: "${editingKeyword.keyword}". Return ONLY a JSON array of strings, no explanation.`
            }
          ],
          temperature: 0.7,
        }),
      })

      const data = await response.json()
      const content = data.choices?.[0]?.message?.content || ''
      
      const jsonMatch = content.match(/\[[\s\S]*\]/)
      if (jsonMatch) {
        const suggested: string[] = JSON.parse(jsonMatch[0])
        const allSynonyms = [...new Set([...editingKeyword.synonyms, ...suggested])]
        setEditingKeyword({ ...editingKeyword, synonyms: allSynonyms })
      }
    } catch (err) {
      console.error('[Collins Helper] AI synonym suggestion error:', err)
      alert('Failed to get AI suggestions.')
    }
    
    setIsAiSuggestingSynonyms(false)
  }

  // Request injection of refresh button into the page
  useEffect(() => {
    window.parent.postMessage({ 
      type: "smart-assistant-inject-refresh-button",
      keywords: settings.keywords,
      highlightFullSection: settings.highlightFullSection,
      detectTurnovers: settings.detectTurnovers,
    }, "*")
  }, [settings])

  // Import JSON
  const handleImport = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = async (e) => {
      try {
        const content = e.target?.result as string
        const parsed: ImportedJSON = JSON.parse(content)
        
        if (!parsed.keywords || !Array.isArray(parsed.keywords)) {
          setImportError("Invalid JSON format: missing keywords array")
          return
        }

        // Validate and normalize keywords
        const validKeywords: KeywordConfig[] = parsed.keywords.map(kw => ({
          keyword: kw.keyword || '',
          color: kw.color || '#fff3cd',
          synonyms: Array.isArray(kw.synonyms) ? kw.synonyms : [],
          ignorePhrases: Array.isArray(kw.ignorePhrases) ? kw.ignorePhrases : [],
        })).filter(kw => kw.keyword.trim() !== '')

        // Create new settings
        const newSettings: CollinsSettings = { 
          ...settings, 
          keywords: validKeywords 
        }
        
        console.log(`[Collins Helper] Importing ${validKeywords.length} keywords...`)
        
        // Save directly to storage first (more reliable)
        await saveToStorage(newSettings)
        
        // Verify the save worked
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          chrome.storage.local.get(['collinsSettings'], (result) => {
            console.log('[Collins Helper] Verified save - stored keywords:', result.collinsSettings?.keywords?.length || 0)
          })
        }
        
        // Update state
        setSettings(newSettings)
        
        // Update collapsed groups
        const colors = new Set(validKeywords.map(k => k.color))
        const collapsed: Record<string, boolean> = {}
        colors.forEach(color => { collapsed[color] = true })
        setCollapsedGroups(collapsed)

        // Notify parent about the change
        window.parent.postMessage({
          type: "smart-assistant-inject-refresh-button",
          keywords: validKeywords,
          highlightFullSection: newSettings.highlightFullSection,
          detectTurnovers: newSettings.detectTurnovers,
        }, "*")

        setImportError(null)
        console.log(`[Collins Helper] Successfully imported ${validKeywords.length} keywords`)
      } catch (err) {
        console.error('[Collins Helper] Import error:', err)
        setImportError("Failed to parse JSON file")
      }
    }
    reader.readAsText(file)
    
    // Reset input
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  // Export JSON
  const handleExport = () => {
    const exportData: ImportedJSON = {
      version: 1,
      exportedAt: new Date().toISOString(),
      keywords: settings.keywords,
    }
    
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `chrome-overlay-keywords-${new Date().toISOString().split('T')[0]}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-3 p-4">
      {/* Status Bar */}
      {lastResult && (
        <div className="flex items-center gap-2 rounded-lg border border-green-500/30 bg-green-500/10 p-2 text-sm">
          <Check className="h-4 w-4 text-green-500" />
          <span>Found {lastResult.keywordCount} keyword matches</span>
          {settings.detectTurnovers && lastResult.turnoverCount > 0 && (
            <>
              <span className="text-muted-foreground">•</span>
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              <span>{lastResult.turnoverCount} potential turnovers</span>
            </>
          )}
        </div>
      )}

      {/* Quick Actions */}
      <div className="flex gap-2">
        <Button 
          onClick={runHighlighting} 
          disabled={isRunning || settings.keywords.length === 0}
          className="flex-1"
        >
          {isRunning ? (
            <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Play className="mr-2 h-4 w-4" />
          )}
          Run Highlighting
        </Button>
        <Button variant="outline" onClick={clearHighlights} className="bg-transparent">
          <X className="h-4 w-4" />
        </Button>
      </div>

      {/* Settings */}
      <div className="space-y-2 rounded-lg border p-3">
        <div className="flex items-center justify-between">
          <Label htmlFor="fullSection" className="text-sm">Highlight full section</Label>
          <Switch 
            id="fullSection"
            checked={settings.highlightFullSection}
            onCheckedChange={(checked) => saveSettings({ ...settings, highlightFullSection: checked })}
          />
        </div>
        <div className="flex items-center justify-between">
          <Label htmlFor="turnovers" className="text-sm">Detect turnovers</Label>
          <Switch 
            id="turnovers"
            checked={settings.detectTurnovers}
            onCheckedChange={(checked) => saveSettings({ ...settings, detectTurnovers: checked })}
          />
        </div>
        <div className="flex items-center justify-between">
          <Label htmlFor="autoRefresh" className="text-sm">Auto-refresh on changes</Label>
          <Switch 
            id="autoRefresh"
            checked={settings.autoRefresh}
            onCheckedChange={(checked) => saveSettings({ ...settings, autoRefresh: checked })}
          />
        </div>
      </div>

      <Separator />

      {/* Search and Add Keywords */}
      <div className="space-y-2">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search keywords..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>
          <Button onClick={() => setAddDialogOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Add
          </Button>
        </div>
        
        {/* AI Suggest Button */}
        <Button 
          variant="outline" 
          className="w-full bg-transparent"
          onClick={suggestKeywords}
          disabled={isAiSuggesting}
        >
          {isAiSuggesting ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-4 w-4" />
          )}
          AI Suggest Keywords
        </Button>
      </div>

      {/* Keyword List */}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Keywords ({settings.keywords.length})</h3>
        {filteredGroups.length === 0 ? (
          <div className="rounded-lg border border-dashed p-6 text-center">
            <p className="text-sm text-muted-foreground">No keywords added</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Add keywords or import from a JSON file
            </p>
          </div>
        ) : (
          <div className="space-y-2 max-h-[280px] overflow-y-auto">
            {filteredGroups.map(([color, kwList]) => (
              <div key={color} className="rounded-lg border">
                <button
                  className="flex w-full items-center gap-3 p-3 text-left hover:bg-muted/50 cursor-pointer"
                  onClick={() => toggleGroup(color)}
                >
                  <div className="h-4 w-4 rounded" style={{ backgroundColor: color }} />
                  <span className="text-sm font-medium">{kwList.length} keywords</span>
                  <span className="text-xs text-muted-foreground">{color}</span>
                  <ChevronDown
                    className={`ml-auto h-4 w-4 transition-transform ${collapsedGroups[color] ? "" : "rotate-180"}`}
                  />
                </button>
                {!collapsedGroups[color] && (
                  <div className="space-y-2 p-3 pt-0">
                    {kwList.map((keyword) => (
                      <div key={keyword.keyword} className="flex items-center gap-2 rounded-md border bg-card p-2">
                        <Badge style={{ backgroundColor: color, color: "#000" }}>{keyword.keyword}</Badge>
                        {keyword.synonyms.length > 0 && (
                          <span className="text-xs text-muted-foreground">+{keyword.synonyms.length} synonyms</span>
                        )}
                        {keyword.ignorePhrases.length > 0 && (
                          <span className="text-xs text-amber-500">⚠ {keyword.ignorePhrases.length}</span>
                        )}
                        <div className="ml-auto flex gap-1">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            className="h-7 w-7"
                            onClick={() => {
                              setEditingKeyword(keyword)
                              setEditDialogOpen(true)
                            }}
                          >
                            <Pencil className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => deleteKeyword(keyword.keyword)}
                          >
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <Separator />

      {/* Import/Export */}
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Import / Export</h3>
        {importError && (
          <div className="text-xs text-red-500 bg-red-500/10 p-2 rounded">{importError}</div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button 
            variant="outline" 
            className="justify-start bg-transparent"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="mr-2 h-4 w-4" />
            Import JSON
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleImport}
            className="hidden"
          />
          <Button 
            variant="outline" 
            className="justify-start bg-transparent"
            onClick={handleExport}
            disabled={settings.keywords.length === 0}
          >
            <Download className="mr-2 h-4 w-4" />
            Export JSON
          </Button>
        </div>
      </div>

      {/* Add Keyword Dialog */}
      <Dialog open={addDialogOpen} onOpenChange={(open) => {
        setAddDialogOpen(open)
        if (!open) resetAddDialog()
      }}>
        <DialogContent className="z-[10003]">
          <DialogHeader>
            <DialogTitle>Add Keyword</DialogTitle>
            <DialogDescription>
              Add a new keyword to highlight in booking notes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Keyword</Label>
              <div className="flex gap-2">
                <Input 
                  value={newKeyword}
                  onChange={(e) => setNewKeyword(e.target.value)}
                  placeholder="e.g. wheelchair, allergy, birthday"
                  className="flex-1"
                  autoFocus
                />
                <div className="relative h-10 w-10 shrink-0">
                  <input
                    type="color"
                    value={newColor}
                    onChange={(e) => setNewColor(e.target.value)}
                    className="absolute inset-0 h-full w-full cursor-pointer rounded-md border"
                  />
                </div>
              </div>
            </div>
            
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Synonyms (one per line)</Label>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={suggestSynonyms}
                  disabled={isAiSuggestingSynonyms || !newKeyword.trim()}
                  className="h-7 text-xs"
                >
                  {isAiSuggestingSynonyms ? (
                    <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                  ) : (
                    <Sparkles className="mr-1 h-3 w-3" />
                  )}
                  AI Suggest
                </Button>
              </div>
              <Textarea 
                value={newSynonyms}
                onChange={(e) => setNewSynonyms(e.target.value)}
                placeholder="wheelchair access&#10;disabled&#10;accessible"
                rows={4}
                className="text-sm"
              />
            </div>
            
            <div className="space-y-2">
              <Label>Ignore Phrases (one per line)</Label>
              <Textarea 
                value={newIgnorePhrases}
                onChange={(e) => setNewIgnorePhrases(e.target.value)}
                placeholder="no wheelchair needed&#10;does not require"
                rows={3}
                className="text-sm"
              />
              <p className="text-xs text-muted-foreground">
                Keywords won't be highlighted when these phrases are present.
              </p>
            </div>
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button onClick={addKeyword} disabled={!newKeyword.trim()}>
              Add Keyword
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Keyword Dialog */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="z-[10003]">
          <DialogHeader>
            <DialogTitle>Edit Keyword</DialogTitle>
            <DialogDescription>
              Modify the keyword, synonyms, and ignore phrases.
            </DialogDescription>
          </DialogHeader>
          {editingKeyword && (
            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Keyword</Label>
                <Input 
                  value={editingKeyword.keyword}
                  onChange={(e) => setEditingKeyword({ ...editingKeyword, keyword: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label>Color</Label>
                <div className="flex gap-2">
                  <Input 
                    value={editingKeyword.color}
                    onChange={(e) => setEditingKeyword({ ...editingKeyword, color: e.target.value })}
                    className="flex-1"
                  />
                  <div className="relative h-10 w-10">
                    <input
                      type="color"
                      value={editingKeyword.color}
                      onChange={(e) => setEditingKeyword({ ...editingKeyword, color: e.target.value })}
                      className="absolute inset-0 h-full w-full cursor-pointer rounded-md border"
                    />
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Synonyms (one per line)</Label>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={suggestSynonymsForEdit}
                    disabled={isAiSuggestingSynonyms}
                    className="h-7 text-xs"
                  >
                    {isAiSuggestingSynonyms ? (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="mr-1 h-3 w-3" />
                    )}
                    AI Suggest
                  </Button>
                </div>
                <Textarea 
                  value={editingKeyword.synonyms.join('\n')}
                  onChange={(e) => setEditingKeyword({ 
                    ...editingKeyword, 
                    synonyms: e.target.value.split('\n').filter(s => s.trim()) 
                  })}
                  rows={4}
                  className="text-xs"
                />
              </div>
              <div className="space-y-2">
                <Label>Ignore Phrases (one per line)</Label>
                <Textarea 
                  value={editingKeyword.ignorePhrases.join('\n')}
                  onChange={(e) => setEditingKeyword({ 
                    ...editingKeyword, 
                    ignorePhrases: e.target.value.split('\n').filter(s => s.trim()) 
                  })}
                  rows={3}
                  className="text-xs"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button onClick={() => editingKeyword && updateKeyword(editingKeyword.keyword, editingKeyword)}>
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
