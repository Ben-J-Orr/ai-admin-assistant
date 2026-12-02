"use client"

import type React from "react"

import { useState, useRef, useEffect } from "react"
import { AlertCircle, Code, Upload, CheckCircle, PlayCircle, Trash2, FileJson, Info, ExternalLink, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import type { PropcomMenuListItem, PropcomMenuUpdateJson } from "@/src/lib/propcom-helper"
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'

// Set pdf.js worker to local bundled file
if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
  GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs')
} else {
  // Fallback for dev environment
  GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'
}

// Convert PDF to PNG image data URL (combines all pages vertically)
async function convertPdfToPng(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer()
  const pdf = await getDocument({ data: arrayBuffer }).promise
  
  const scale = 2 // Good quality
  const pageCanvases: HTMLCanvasElement[] = []
  let totalHeight = 0
  let maxWidth = 0
  
  // Render all pages
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const viewport = page.getViewport({ scale })
    
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')!
    canvas.height = viewport.height
    canvas.width = viewport.width
    
    await page.render({
      canvas,
      canvasContext: context,
      viewport: viewport
    }).promise
    
    pageCanvases.push(canvas)
    totalHeight += viewport.height
    maxWidth = Math.max(maxWidth, viewport.width)
  }
  
  // Combine all pages into one canvas
  const finalCanvas = document.createElement('canvas')
  finalCanvas.width = maxWidth
  finalCanvas.height = totalHeight
  const finalContext = finalCanvas.getContext('2d')!
  
  // Fill white background
  finalContext.fillStyle = 'white'
  finalContext.fillRect(0, 0, maxWidth, totalHeight)
  
  // Draw each page
  let yOffset = 0
  for (const pageCanvas of pageCanvases) {
    finalContext.drawImage(pageCanvas, 0, yOffset)
    yOffset += pageCanvas.height
  }
  
  // Convert to PNG data URL
  return finalCanvas.toDataURL('image/png')
}

type PageType = "unknown" | "menus-list" | "menu-edit"

interface ProgressLog {
  id: number
  message: string
  timestamp: Date
}

export function PropComPage() {
  const [activeTab, setActiveTab] = useState<"file" | "json">("file")
  const [jsonInput, setJsonInput] = useState("")
  const [uploadedFile, setUploadedFile] = useState<File | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isDraft, setIsDraft] = useState(true)
  const [isRunning, setIsRunning] = useState(false)
  const [isValidated, setIsValidated] = useState(false)
  const [isFading, setIsFading] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [parsedJson, setParsedJson] = useState<PropcomMenuUpdateJson | null>(null)
  
  // Page detection state
  const [pageType, setPageType] = useState<PageType>("unknown")
  const [menusList, setMenusList] = useState<PropcomMenuListItem[]>([])
  
  // Progress logging
  const [progressLogs, setProgressLogs] = useState<ProgressLog[]>([])
  const [completionMessage, setCompletionMessage] = useState<string | null>(null)
  
  // AI conversion state
  const [isConverting, setIsConverting] = useState(false)
  const [conversionError, setConversionError] = useState<string | null>(null)
  const [additionalPrompt, setAdditionalPrompt] = useState("")
  const [pendingFile, setPendingFile] = useState<File | null>(null) // File awaiting AI conversion
  
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const logIdRef = useRef(0)

  // Request page info from content script
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type === "smart-assistant-propcom-page-info") {
        setPageType(event.data.pageType)
        setMenusList(event.data.menusList || [])
      }
      if (event.data.type === "smart-assistant-propcom-progress") {
        const newLog: ProgressLog = {
          id: logIdRef.current++,
          message: event.data.message,
          timestamp: new Date()
        }
        setProgressLogs(prev => [...prev, newLog])
      }
      if (event.data.type === "smart-assistant-propcom-complete") {
        setIsRunning(false)
        setCompletionMessage(event.data.message || "✅ Complete")
        setTimeout(() => {
          setIsFading(true)
          setTimeout(() => {
            setCompletionMessage(null)
            setIsFading(false)
          }, 300)
        }, 2000)
      }
      if (event.data.type === "smart-assistant-propcom-error") {
        setIsRunning(false)
        setCompletionMessage(`❌ Error: ${event.data.error}`)
      }
    }

    window.addEventListener("message", handleMessage)
    
    // Request page info
    window.parent.postMessage({ type: "smart-assistant-get-propcom-info" }, "*")
    
    return () => window.removeEventListener("message", handleMessage)
  }, [])

  // Get OpenAI API key from storage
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

  // Convert image/PDF to menu JSON using OpenAI Vision
  const convertMenuWithAI = async (file: File): Promise<string> => {
    const apiKey = await getApiKey()
    if (!apiKey) {
      throw new Error('Please add your OpenAI API key in Settings first')
    }

    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    let base64: string
    let mediaType: string

    if (isPdf) {
      // Convert PDF to PNG first
      const pngDataUrl = await convertPdfToPng(file)
      base64 = pngDataUrl.split(',')[1]
      mediaType = 'image/png'
    } else {
      // Convert image file to base64
      base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = reader.result as string
          const base64Data = result.split(',')[1]
          resolve(base64Data)
        }
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      mediaType = file.type || 'image/jpeg'
    }

    const systemPrompt = `You are a menu data extractor. Extract menu items from the provided image/document and convert them to JSON format.

Output ONLY valid JSON with this exact structure (no markdown, no explanation):
{
  "Category Name": [
    {
      "name": "Dish Title (V)",
      "description": "Accompaniments, extras (XXX Kcal).",
      "pricing": { "field_1": "£X.XX" }
    }
  ]
}

Rules:
- Each category should be a key with an array of items
- "name": ONLY the main dish title. Do NOT include accompaniments, sides, extras, or sub-ingredients in the name. Dietary markers like (V), (VG), (GF) go at the end of the name.
- "description": Everything that is NOT the main dish title — accompaniments, sides, extras, sub-ingredients, sauces, garnishes, and calories. Format calories as "(XXX Kcal)" at the end. End with a period. If there are no accompaniments or description, use an empty string.
- "pricing.field_1": The price (e.g. "£12.50")
- "pricing.field_2" and "field_3": Only use for additional price tiers (e.g. small/large sizes), NOT for calories
- DO NOT include a "menu_name" field
- Return ONLY the JSON object, no other text

IMPORTANT — name vs description separation:
The dish name should be JUST the dish itself. Any accompanying items, garnishes, sauces, or sub-ingredients listed below or after the dish title belong in the description field.

Example items:
{
  "name": "Isle of Wight Tomato Soup (V)",
  "description": "Basil oil, sourdough (320 Kcal).",
  "pricing": { "field_1": "£7.50" }
}
{
  "name": "Welsh Rarebit (V)",
  "description": "Toasted ale brioche (424 Kcal).",
  "pricing": { "field_1": "£6.00" }
}
{
  "name": "Beer Battered Fish & Chips",
  "description": "Mushy peas, tartare sauce, curry sauce (850 Kcal).",
  "pricing": { "field_1": "£14.50" }
}`

    // Build user message with optional additional instructions
    let userText = 'Extract all menu items from this menu image/document and convert to the JSON format specified. Include all categories, items, descriptions, and prices you can find.'
    if (additionalPrompt.trim()) {
      userText += `\n\nAdditional instructions: ${additionalPrompt.trim()}`
      console.log('[PropCom AI] Using additional prompt:', additionalPrompt.trim())
    }
    console.log('[PropCom AI] Full user text:', userText)

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'gpt-5.2',
        messages: [
          {
            role: 'system',
            content: systemPrompt
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: userText
              },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${mediaType};base64,${base64}`,
                  detail: 'high'
                }
              }
            ]
          }
        ],
        max_tokens: 4096,
        temperature: 0.1,
      }),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      throw new Error(errorData.error?.message || `API error: ${response.status}`)
    }

    const data = await response.json()
    let content = data.choices?.[0]?.message?.content || ''
    
    // Clean up the response - remove markdown code blocks if present
    content = content.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
    
    return content
  }

  const handleFileUpload = async (file: File) => {
    setConversionError(null)
    
    // Check if it's a JSON file
    if (file.type === "application/json" || file.name.endsWith(".json")) {
      const reader = new FileReader()
      reader.onload = (e) => {
        const content = e.target?.result as string
        setJsonInput(content)
        setUploadedFile(file)
        validateAndParseJson(content)
      }
      reader.readAsText(file)
      return
    }
    
    // Check if it's an image or PDF
    const isImage = file.type.startsWith('image/')
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
    
    if (!isImage && !isPdf) {
      setConversionError("Please upload a JSON, image, or PDF file")
      return
    }
    
    // Store file for AI conversion (don't convert immediately)
    setPendingFile(file)
    setUploadedFile(file)
    setConversionError(null)
  }

  // Start AI conversion when user clicks the button
  const startAIConversion = async () => {
    if (!pendingFile) return
    
    setIsConverting(true)
    setConversionError(null)
    
    try {
      const jsonContent = await convertMenuWithAI(pendingFile)
      setJsonInput(jsonContent)
      validateAndParseJson(jsonContent)
      setPendingFile(null) // Clear pending file after successful conversion
    } catch (error) {
      console.error('[PropCom] AI conversion error:', error)
      setConversionError(error instanceof Error ? error.message : 'Failed to convert menu')
    } finally {
      setIsConverting(false)
    }
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileUpload(file)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(true)
  }

  const handleDragLeave = () => {
    setIsDragging(false)
  }

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) handleFileUpload(file)
  }

  const pasteJSON = async () => {
    try {
      const text = await navigator.clipboard.readText()
      setJsonInput(text)
      validateAndParseJson(text)
    } catch (err) {
      alert("Failed to read clipboard")
    }
  }

  const validateAndParseJson = (text: string) => {
    try {
      const parsed = JSON.parse(text)
      
      // Validate structure
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Menu JSON must be an object')
      }
      
      const keys = Object.keys(parsed)
      const categoryKeys = keys.filter((k) => k !== 'menu_name' && k !== 'category_descriptions')
      
      if (categoryKeys.length === 0) {
        throw new Error('Menu JSON must contain at least one category')
      }
      
      for (const k of categoryKeys) {
        if (!Array.isArray(parsed[k])) {
          throw new Error(`Category "${k}" must be an array of items`)
        }
      }
      
      setParsedJson(parsed)
      setIsValidated(true)
      setValidationError(null)
    } catch (e) {
      setParsedJson(null)
      setIsValidated(false)
      setValidationError(e instanceof Error ? e.message : "Invalid JSON format")
    }
  }

  const validateJSON = () => {
    validateAndParseJson(jsonInput)
  }

  const runUpdate = () => {
    if (!jsonInput || !isValidated) return
    
    setProgressLogs([])
    setCompletionMessage(null)
    setIsFading(true)
    
    setTimeout(() => {
      setIsRunning(true)
      setIsFading(false)
      
      // Send message to content script to run automation
      window.parent.postMessage({
        type: "smart-assistant-run-propcom-automation",
        jsonText: jsonInput,
        dryRunNoSave: isDraft
      }, "*")
    }, 300)
  }

  const clearAll = () => {
    setJsonInput("")
    setUploadedFile(null)
    setPendingFile(null)
    setIsValidated(false)
    setValidationError(null)
    setParsedJson(null)
    setProgressLogs([])
    setCompletionMessage(null)
    setConversionError(null)
    setAdditionalPrompt("")
  }

  const navigateToMenu = (href: string) => {
    window.parent.postMessage({ type: "smart-assistant-navigate", url: href }, "*")
  }

  // Get parsed JSON summary
  const getJsonSummary = () => {
    if (!parsedJson) return null
    const categoryKeys = Object.keys(parsedJson).filter((k) => k !== 'menu_name' && k !== 'category_descriptions')
    let totalItems = 0
    for (const key of categoryKeys) {
      const items = parsedJson[key]
      if (Array.isArray(items)) {
        totalItems += items.length
      }
    }
    return {
      categories: categoryKeys.length,
      items: totalItems,
      menuName: parsedJson.menu_name
    }
  }

  const jsonSummary = getJsonSummary()

  // Get the latest progress message
  const currentTask = progressLogs.length > 0 ? progressLogs[progressLogs.length - 1].message : null

  // Running state with single current task display
  if (isRunning || completionMessage) {
    return (
      <div
        className={`absolute inset-0 flex flex-col items-center justify-center space-y-4 bg-background transition-opacity duration-300 ${isFading ? "opacity-0" : "opacity-100"}`}
      >
        {isRunning && (
          <>
            <div className="h-20 w-20 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            <div className="text-center">
              <p className="text-lg font-medium">{isDraft ? "Drafting menu update..." : "Updating menu..."}</p>
              <p className="text-sm text-muted-foreground">
                {currentTask || "Please wait while the update is processed"}
              </p>
            </div>
          </>
        )}
        {completionMessage && !isRunning && (
          <div className="text-center">
            <p className="text-lg font-medium">{completionMessage}</p>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className={`flex flex-col h-full transition-opacity duration-300 ${isFading ? "opacity-0" : "opacity-100"}`}>
      {/* Menu list - only show when on PropCom menus list page */}
      {pageType === "menus-list" && menusList.length > 0 && (
        <div className="border-b p-3 bg-muted/30">
          <p className="text-xs text-muted-foreground mb-2">Select a menu to edit:</p>
          <ScrollArea className="h-[100px]">
            <div className="space-y-1">
              {menusList.map((menu) => (
                <button
                  key={menu.id}
                  onClick={() => navigateToMenu(menu.href)}
                  className="flex items-center justify-between w-full p-2 rounded text-left hover:bg-muted transition-colors text-sm"
                >
                  <span className="font-medium">{menu.name}</span>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="text-xs">#{menu.id}</Badge>
                    <ExternalLink className="h-3 w-3 text-muted-foreground" />
                  </div>
                </button>
              ))}
            </div>
          </ScrollArea>
        </div>
      )}

      <div className="flex-1 overflow-auto">
        <div className="space-y-3 p-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Code className="h-4 w-4" />
              <h3 className="text-sm font-medium">Menu Input</h3>
            </div>

            <div className="flex gap-2 border-b">
              <button
                onClick={() => setActiveTab("file")}
                className={`px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                  activeTab === "file"
                    ? "border-b-2 border-primary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Upload className="mr-2 inline-block h-4 w-4" />
                File Upload
              </button>
              <button
                onClick={() => setActiveTab("json")}
                className={`px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                  activeTab === "json"
                    ? "border-b-2 border-primary text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileJson className="mr-2 inline-block h-4 w-4" />
                JSON Input
              </button>
            </div>

            {activeTab === "file" && (
              <div className="space-y-2">
                {conversionError && (
                  <div className="text-xs text-red-500 bg-red-500/10 p-2 rounded">{conversionError}</div>
                )}
                {isConverting ? (
                  <div className="flex min-h-[140px] flex-col items-center justify-center rounded-lg border-2 border-dashed border-primary/50 bg-primary/5">
                    <Loader2 className="mb-3 h-10 w-10 text-primary animate-spin" />
                    <p className="text-sm font-medium">Converting menu with AI...</p>
                    <p className="text-xs text-muted-foreground">This may take a moment</p>
                  </div>
                ) : pendingFile ? (
                  /* File uploaded, waiting for user to start conversion */
                  <div className="space-y-3">
                    <Card className="p-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <FileJson className="h-5 w-5 text-primary" />
                          <div>
                            <p className="text-sm font-medium">{pendingFile.name}</p>
                            <p className="text-xs text-muted-foreground">{(pendingFile.size / 1024).toFixed(2)} KB • Ready for conversion</p>
                          </div>
                        </div>
                        <Button 
                          variant="ghost" 
                          size="sm"
                          onClick={() => { setPendingFile(null); setUploadedFile(null); }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </Card>
                    
                    {/* Additional prompt for AI conversion */}
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1.5 block">
                        Additional instructions for AI (optional)
                      </Label>
                      <Textarea
                        value={additionalPrompt}
                        onChange={(e) => setAdditionalPrompt(e.target.value)}
                        placeholder="e.g. This is a set menu, ignore drinks section, prices are per person..."
                        className="h-16 text-xs resize-none"
                      />
                    </div>
                    
                    <Button 
                      onClick={startAIConversion} 
                      className="w-full"
                      size="sm"
                    >
                      <Sparkles className="h-4 w-4 mr-2" />
                      Convert with AI
                    </Button>
                  </div>
                ) : uploadedFile && !pendingFile ? (
                  /* File already converted successfully */
                  <Card className="p-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <CheckCircle className="h-5 w-5 text-green-600" />
                        <div>
                          <p className="text-sm font-medium">{uploadedFile.name}</p>
                          <p className="text-xs text-muted-foreground">{(uploadedFile.size / 1024).toFixed(2)} KB • Converted</p>
                        </div>
                      </div>
                    </div>
                  </Card>
                ) : (
                  <div
                    onDrop={handleDrop}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    className={`flex min-h-[140px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed transition-colors ${
                      isDragging
                        ? "border-primary bg-primary/5"
                        : "border-muted-foreground/25 hover:border-primary/50 hover:bg-muted/50"
                    }`}
                    onClick={() => document.getElementById("file-input")?.click()}
                  >
                    <Upload className="mb-3 h-10 w-10 text-muted-foreground" />
                    <p className="text-sm font-medium">Drop file here</p>
                    <p className="text-xs text-muted-foreground">JSON, PDF, or image</p>
                    <div className="flex items-center gap-1 mt-2 text-xs text-primary">
                      <Sparkles className="h-3 w-3" />
                      <span>AI converts menus to JSON format</span>
                    </div>
                    <input
                      id="file-input"
                      type="file"
                      accept=".json,application/json,image/*,.pdf,application/pdf"
                      onChange={handleFileInput}
                      className="hidden"
                    />
                  </div>
                )}
              </div>
            )}

            {activeTab === "json" && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Button onClick={pasteJSON} variant="outline" size="sm">
                    Paste
                  </Button>
                  <Button onClick={validateJSON} variant="outline" size="sm" disabled={!jsonInput}>
                    Validate
                  </Button>
                </div>

                <Textarea
                  ref={textareaRef}
                  value={jsonInput}
                  onChange={(e) => {
                    setJsonInput(e.target.value)
                    setIsValidated(false)
                    setValidationError(null)
                    setParsedJson(null)
                  }}
                  placeholder={`{
  "menu_name": "Lunch Menu",
  "Starters": [
    {"name": "Soup of the Day", "description": "Chef's daily soup", "pricing": {"field_1": "£6.50"}},
    {"name": "Garlic Bread", "pricing": {"field_1": "£5.00"}}
  ],
  "Mains": [
    {"name": "Fish & Chips", "description": "Beer battered cod", "pricing": {"field_1": "£14.50"}},
    {"name": "Steak", "pricing": {"field_1": "£22.00", "field_2": "£28.00"}}
  ]
}`}
                  className="h-[160px] font-mono text-xs resize-y"
                />
                
                {validationError && (
                  <div className="flex items-center gap-2 text-sm text-red-600">
                    <AlertCircle className="h-4 w-4" />
                    {validationError}
                  </div>
                )}
                
                {isValidated && jsonSummary && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-sm text-green-600">
                      <CheckCircle className="h-4 w-4" />
                      Valid JSON format
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {jsonSummary.menuName && (
                        <Badge variant="outline">
                          Menu: {jsonSummary.menuName}
                        </Badge>
                      )}
                      <Badge variant="secondary">
                        {jsonSummary.categories} categories
                      </Badge>
                      <Badge variant="secondary">
                        {jsonSummary.items} items
                      </Badge>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Draft Mode Toggle */}
          <Card className="p-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <PlayCircle className="h-5 w-5 text-muted-foreground" />
                <div>
                  <Label htmlFor="draft-mode">Draft update</Label>
                  <p className="text-xs text-muted-foreground">Runs the update flow but does not click Save.</p>
                </div>
              </div>
              <Switch id="draft-mode" checked={isDraft} onCheckedChange={setIsDraft} />
            </div>
          </Card>

          {/* Action Buttons */}
          <div className="space-y-1.5">
            <Button 
              onClick={runUpdate} 
              disabled={!isValidated || isRunning || pageType !== "menu-edit"} 
              className="w-full" 
              size="lg"
            >
              <PlayCircle className="mr-2 h-4 w-4" />
              {isDraft ? "Draft menu update" : "Run menu update"}
            </Button>
            {pageType !== "menu-edit" && isValidated && (
              <p className="text-xs text-center text-muted-foreground">
                Navigate to a menu edit page to run the update
              </p>
            )}
            <Button onClick={clearAll} variant="outline" className="w-full bg-transparent">
              <Trash2 className="mr-2 h-4 w-4" />
              Clear
            </Button>
          </div>
        </div>
      </div>

      <div className="border-t bg-muted/30 p-4">
        <div className="flex items-start gap-3">
          <Info className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
          <div className="space-y-1 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">How it works</p>
            <ul className="space-y-0.5 list-disc list-inside">
              <li>Upload a JSON file with menu categories and items</li>
              <li>Navigate to a menu edit page on PropCom</li>
              <li>Use Draft mode to test the update flow first</li>
              <li>Run the update to apply changes automatically</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  )
}
