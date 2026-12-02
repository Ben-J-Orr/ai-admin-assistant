"use client"

import * as React from "react"
import { useState, useRef, useEffect } from "react"
import { Upload, CheckCircle, FileJson, Info, ExternalLink, Loader2, Sparkles, AlertTriangle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist"

// Configure pdf.js worker
if (typeof chrome !== "undefined" && chrome.runtime?.getURL) {
  GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("pdf.worker.min.mjs")
} else {
  GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs"
}

// Convert PDF to single PNG data URL
async function convertPdfToPng(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer()
  const pdf = await getDocument({ data: arrayBuffer }).promise

  const scale = 1.5
  const pageCanvases: HTMLCanvasElement[] = []
  let totalHeight = 0
  let maxWidth = 0

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const viewport = page.getViewport({ scale })

    const canvas = document.createElement("canvas")
    const ctx = canvas.getContext("2d")
    if (!ctx) continue
    canvas.width = viewport.width
    canvas.height = viewport.height
    await page.render({ canvas, canvasContext: ctx, viewport }).promise

    pageCanvases.push(canvas)
    totalHeight += viewport.height
    maxWidth = Math.max(maxWidth, viewport.width)
  }

  const finalCanvas = document.createElement("canvas")
  finalCanvas.width = maxWidth
  finalCanvas.height = totalHeight
  const finalCtx = finalCanvas.getContext("2d")
  if (!finalCtx) return ""

  finalCtx.fillStyle = "white"
  finalCtx.fillRect(0, 0, maxWidth, totalHeight)

  let y = 0
  for (const c of pageCanvases) {
    finalCtx.drawImage(c, 0, y)
    y += c.height
  }

  return finalCanvas.toDataURL("image/png")
}

type DietTag =
  | "vegetarian"
  | "vegan"
  | "halal"
  | "kosher"
  | "dairy_free"
  | "low_fat"
  | "gluten_free"

type AllergenTag =
  | "gluten"
  | "wheat"
  | "peanuts"
  | "nuts"
  | "milk"
  | "soy"
  | "fish"
  | "celery"
  | "mustard"
  | "crustaceans"
  | "eggs"
  | "lupin"
  | "molluscs"
  | "sesame_seeds"
  | "sulphur_dioxide"

type PreorderItemType = "food" | "drink" | "other"

interface PreorderOption {
  plu?: string
  name: string
  price_change?: number
  diet_tags?: DietTag[]
  allergens?: AllergenTag[]
  calories_kcals_delta?: number
}

interface PreorderCustomisationGroup {
  group_name: string
  description?: string
  quantity_rules?: {
    min?: number
    max?: number
  }
  options: PreorderOption[]
}

interface PreorderItem {
  name: string
  type: PreorderItemType
  price: {
    value: number
    currency?: string
  }
  description?: string
  plu?: string
  diet_tags?: DietTag[]
  allergens?: AllergenTag[]
  calories_kcals?: number
  customisation_groups?: PreorderCustomisationGroup[]
  source?: {
    page?: string
    raw_text?: string
  }
}

interface PreorderMenuJson {
  items: PreorderItem[]
}

interface ProgressLog {
  id: number
  message: string
  timestamp: Date
}

interface MenuSectionDef {
  name: string
  items: string[]
}

interface MenuDef {
  name: string
  description?: string
  plu?: string
  fixed_price?: boolean
  sections: MenuSectionDef[]
}

interface MenusJson {
  menus: MenuDef[]
}

export const CollinsPreordersPage: React.FC = () => {
  const [activeMainTab, setActiveMainTab] = useState<"items" | "menus">("items")
  const [activeTab, setActiveTab] = useState<"file" | "json">("file")
  const [jsonInput, setJsonInput] = useState("")
  const [uploadedFile, setUploadedFile] = useState<File | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isRunning, setIsRunning] = useState(false)
  const [isFading, setIsFading] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)
  const [parsedJson, setParsedJson] = useState<PreorderMenuJson | null>(null)
  const [progressLogs, setProgressLogs] = useState<ProgressLog[]>([])
  const [completionMessage, setCompletionMessage] = useState<string | null>(null)
  const [isConverting, setIsConverting] = useState(false)
  const [conversionError, setConversionError] = useState<string | null>(null)
  const [additionalPrompt, setAdditionalPrompt] = useState("")
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [isOnPreordersPage, setIsOnPreordersPage] = useState<boolean | null>(null)
  const [pageUrl, setPageUrl] = useState<string | null>(null)

  // Menus builder state
  const [menusJsonInput, setMenusJsonInput] = useState("")
  const [menusValidationError, setMenusValidationError] = useState<string | null>(null)
  const [isMenusConverting, setIsMenusConverting] = useState(false)
  const [menusConversionError, setMenusConversionError] = useState<string | null>(null)

  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const logIdRef = useRef(0)

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = (event as MessageEvent<any>).data
      if (!data || typeof data !== "object") return

      if (data.type === "smart-assistant-collins-preorders-page-info") {
        setIsOnPreordersPage(!!data.isOnPreordersPage)
        setPageUrl(data.url || null)
      }
      if (data.type === "smart-assistant-collins-preorders-progress") {
        const newLog: ProgressLog = {
          id: logIdRef.current++,
          message: data.message,
          timestamp: new Date(),
        }
        setProgressLogs((prev) => [...prev, newLog])
      }
      if (data.type === "smart-assistant-collins-preorders-complete") {
        setIsRunning(false)
        setCompletionMessage(data.message || "✅ Complete")
        setTimeout(() => {
          setIsFading(true)
          setTimeout(() => {
            setCompletionMessage(null)
            setIsFading(false)
          }, 300)
        }, 2000)
      }
      if (data.type === "smart-assistant-collins-preorders-error") {
        setIsRunning(false)
        setCompletionMessage(`❌ Error: ${data.error}`)
      }
      if (data.type === "smart-assistant-collins-preorders-menus-progress") {
        const newLog: ProgressLog = {
          id: logIdRef.current++,
          message: data.message,
          timestamp: new Date(),
        }
        setProgressLogs((prev) => [...prev, newLog])
      }
      if (data.type === "smart-assistant-collins-preorders-menus-complete") {
        setIsRunning(false)
        setCompletionMessage(data.message || "✅ Complete")
        setTimeout(() => {
          setIsFading(true)
          setTimeout(() => {
            setCompletionMessage(null)
            setIsFading(false)
          }, 300)
        }, 2000)
      }
      if (data.type === "smart-assistant-collins-preorders-menus-error") {
        setIsRunning(false)
        setCompletionMessage(`❌ Error: ${data.error}`)
      }
    }

    window.addEventListener("message", handleMessage)
    window.parent.postMessage({ type: "smart-assistant-get-collins-preorders-info" }, "*")

    return () => window.removeEventListener("message", handleMessage)
  }, [])

  const getApiKey = async (): Promise<string> => {
    return new Promise((resolve) => {
      if (typeof chrome !== "undefined" && chrome.storage?.sync) {
        chrome.storage.sync.get(["aiReviewSettings"], (result) => {
          resolve(result.aiReviewSettings?.openaiApiKey || "")
        })
      } else {
        const stored = localStorage.getItem("aiReviewSettings")
        if (stored) {
          try {
            const parsed = JSON.parse(stored)
            resolve(parsed.openaiApiKey || "")
          } catch {
            resolve("")
          }
        } else {
          resolve("")
        }
      }
    })
  }

  const convertMenuWithAI = async (file: File): Promise<string> => {
    const apiKey = await getApiKey()
    if (!apiKey) throw new Error("Please add your OpenAI API key in Settings first")

    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
    const isImage = file.type.startsWith("image/")
    const isText = file.type.startsWith("text/") || file.name.toLowerCase().endsWith(".txt")

    let base64: string | null = null
    let mediaType: string | null = null
    let plainMenuText: string | null = null

    if (isPdf) {
      const png = await convertPdfToPng(file)
      base64 = png.split(",")[1] || ""
      mediaType = "image/png"
    } else if (isImage) {
      base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = reader.result as string
          resolve(result.split(",")[1] || "")
        }
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
      })
      mediaType = file.type || "image/jpeg"
    } else if (isText) {
      plainMenuText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve((reader.result as string) || "")
        reader.onerror = () => reject(reader.error)
        reader.readAsText(file)
      })
      // No image for plain text input
    } else {
      throw new Error("Unsupported file type for AI conversion")
    }

    const systemPrompt = `You are a meticulous menu data extractor for Collins Pre-orders.
Convert the provided menu into STRICT JSON matching this schema:

{
  "items": [
    {
      "name": "string (required)",
      "type": "food|drink|other (required)",
      "price": {
        "value": number (required),
        "currency": "string (default GBP)"
      },
      "description": "string (optional)",
      "plu": "string (optional)",
      "diet_tags": [],
      "allergens": [],
      "calories_kcals": number (optional),
      "customisation_groups": [
        {
          "group_name": "string",
          "description": "string (optional)",
          "quantity_rules": { "min": number, "max": number },
          "options": [
            {
              "plu": "string (optional)",
              "name": "string (required)",
              "price_change": number (optional, default 0),
              "diet_tags": [],
              "allergens": [],
              "calories_kcals_delta": number (optional)
            }
          ]
        }
      ]
    }
  ]
}

CRITICAL RULES:
- NEVER infer diet_tags or allergens. Only include when explicitly indicated (icons, legends, labels like (v), (vg), GF, "contains nuts", etc.).
- If icons/labels are used, include a top-level "legend" object mapping each icon/label to diet_tags/allergens.
- Use numeric price.value (e.g. 11.5 for £11.50) and "GBP" by default.
- Use "type": "food" for food items, "drink" for beverages, "other" for anything else.
- Return ONLY a single valid JSON object, no markdown, no comments.`

    let userText =
      "Extract ALL pre-orderable items from this menu and convert to the JSON schema above. Include any customisation options, toppings, or add-ons as customisation_groups."
    if (additionalPrompt.trim()) {
      userText += `\n\nAdditional instructions: ${additionalPrompt.trim()}`
    }

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-5.2",
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: (() => {
              const contentParts: any[] = []

              // Always include detailed instructions + (optional) plain text menu
              let textBlock = userText
              if (plainMenuText) {
                // Truncate extremely long plain text to keep request manageable
                const maxChars = 20000
                const trimmed =
                  plainMenuText.length > maxChars
                    ? `${plainMenuText.slice(0, maxChars)}\n\n[TRUNCATED]`
                    : plainMenuText
                textBlock += `\n\nMENU TEXT (as plain text):\n${trimmed}`
              }
              contentParts.push({ type: "text", text: textBlock })

              // If we have an image (PDF/image input), include it as well
              if (base64 && mediaType) {
                contentParts.push({
                  type: "image_url",
                  image_url: {
                    url: `data:${mediaType};base64,${base64}`,
                    detail: "high",
                  },
                })
              }

              return contentParts
            })(),
          },
        ],
        // Allow large menus + full JSON output
        max_tokens: 12000,
        temperature: 0.1,
      }),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({} as any))
      throw new Error(errorData.error?.message || `API error: ${response.status}`)
    }

    const data = await response.json()
    let content = data.choices?.[0]?.message?.content || ""
    content = content.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
    return content
  }

  const saveLastItemsJson = async (text: string) => {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.set({ collinsPreordersLastItemsJson: text })
      } else {
        localStorage.setItem("collinsPreordersLastItemsJson", text)
      }
    } catch {
      // ignore
    }
  }

  const loadLastItemsJson = async (): Promise<string | null> => {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        return await new Promise((resolve) => {
          chrome.storage.local.get(["collinsPreordersLastItemsJson"], (result) => {
            resolve((result.collinsPreordersLastItemsJson as string) || null)
          })
        })
      }
      return localStorage.getItem("collinsPreordersLastItemsJson")
    } catch {
      return null
    }
  }

  const convertItemsJsonToMenusJsonWithAI = async (itemsJson: string): Promise<string> => {
    const apiKey = await getApiKey()
    if (!apiKey) throw new Error("Please add your OpenAI API key in Settings first")

    const systemPrompt = `You are a menu structuring assistant for Collins Pre-orders.
You receive JSON describing individual pre-order items and must produce JSON describing MENUS that reference those items by name.

INPUT JSON (example Schema A):
{
  "items": [
    {
      "name": "Margherita Pizza",
      "type": "food|drink|other",
      "price": { "value": 11.5, "currency": "GBP" },
      "description": "string",
      "plu": "optional",
      "diet_tags": [],
      "allergens": [],
      "calories_kcals": number,
      "customisation_groups": [ ... ]
    }
  ]
}

OUTPUT JSON (Schema B):
{
  "menus": [
    {
      "name": "string",
      "description": "string (optional)",
      "plu": "string (optional)",
      "fixed_price": false,
      "sections": [
        {
          "name": "string",
          "items": [
            "Existing pre-order item name (exact, whitespace-normalized)"
          ]
        }
      ]
    }
  ]
}

RULES:
- Do NOT fabricate new dishes; only reference items that exist in the input JSON.
- Use the exact item names from input (but normalize whitespace internally).
- Group items into sensible menus and sections based on their descriptions, types, or any category hints in names.
- If you are unsure about groupings, it is fine to create a single menu with a few sections (e.g. Starters / Mains / Desserts / Drinks).
- Keep "fixed_price" false unless it is clearly a fixed-price set.
- Return ONLY valid JSON in Schema B.`

    const userPrompt = `Here is the pre-order items JSON. Convert it into the MENUS JSON (Schema B) described above.

Items JSON:
${itemsJson}`

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-5.2",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        max_tokens: 6000,
        temperature: 0.2,
      }),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({} as any))
      throw new Error(errorData.error?.message || `API error: ${response.status}`)
    }

    const data = await response.json()
    let content = data.choices?.[0]?.message?.content || ""
    content = content.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
    return content
  }

  const handleFileUpload = (file: File) => {
    setConversionError(null)

    if (file.type === "application/json" || file.name.toLowerCase().endsWith(".json")) {
      const reader = new FileReader()
      reader.onload = (e) => {
        const text = (e.target?.result as string) || ""
        setJsonInput(text)
        setUploadedFile(file)
        validateAndParseJson(text)
      }
      reader.readAsText(file)
      return
    }

    const isImage = file.type.startsWith("image/")
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")
    const isText = file.type.startsWith("text/") || file.name.toLowerCase().endsWith(".txt")
    if (!isImage && !isPdf && !isText) {
      setConversionError("Please upload a JSON, image, PDF, or text file")
      return
    }

    setPendingFile(file)
    setUploadedFile(file)
  }

  const startAIConversion = async () => {
    if (!pendingFile) return
    setIsConverting(true)
    setConversionError(null)
    try {
      const jsonText = await convertMenuWithAI(pendingFile)
      setJsonInput(jsonText)
      validateAndParseJson(jsonText)
      saveLastItemsJson(jsonText)
      setPendingFile(null)
    } catch (err) {
      console.error("[Collins Preorders] AI conversion error", err)
      setConversionError(err instanceof Error ? err.message : "Failed to convert menu")
    } finally {
      setIsConverting(false)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFileUpload(file)
  }

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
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

  const validateAndParseJson = (text: string) => {
    try {
      const parsed = JSON.parse(text) as PreorderMenuJson
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) {
        throw new Error('JSON must be an object with an "items" array')
      }
      if (!parsed.items.length) throw new Error("items array must contain at least one item")

      for (const item of parsed.items) {
        if (!item || typeof item !== "object") throw new Error("Each item must be an object")
        if (!item.name || typeof item.name !== "string") {
          throw new Error("Each item must have a name (string)")
        }
        if (!item.type || !["food", "drink", "other"].includes(item.type)) {
          throw new Error(`Item "${item.name}" must have type "food", "drink", or "other"`)
        }
        if (!item.price || typeof item.price.value !== "number") {
          throw new Error(`Item "${item.name}" must have price.value as a number`)
        }
      }

      setParsedJson(parsed)
      setValidationError(null)
      return parsed
    } catch (err) {
      setParsedJson(null)
      setValidationError(err instanceof Error ? err.message : "Invalid JSON format")
      return null
    }
  }

  const runAutomation = () => {
    if (!jsonInput || validationError) return
    setProgressLogs([])
    setCompletionMessage(null)
    setIsFading(true)
    setTimeout(() => {
      setIsRunning(true)
      setIsFading(false)
      window.parent.postMessage(
        {
          type: "smart-assistant-run-collins-preorders-automation",
          jsonText: jsonInput,
        },
        "*",
      )
    }, 300)
  }

  const clearAll = () => {
    setJsonInput("")
    setUploadedFile(null)
    setPendingFile(null)
    setParsedJson(null)
    setProgressLogs([])
    setCompletionMessage(null)
    setConversionError(null)
    setAdditionalPrompt("")
    setValidationError(null)
    setMenusJsonInput("")
    setMenusValidationError(null)
  }

  const validateMenusJson = (text: string) => {
    try {
      const parsed = JSON.parse(text) as MenusJson
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.menus)) {
        throw new Error('JSON must be an object with a "menus" array')
      }
      if (!parsed.menus.length) throw new Error("menus array must contain at least one menu")
      for (const menu of parsed.menus) {
        if (!menu || typeof menu !== "object") throw new Error("Each menu must be an object")
        if (!menu.name || typeof menu.name !== "string") throw new Error("Each menu must have a name (string)")
        if (!Array.isArray(menu.sections) || !menu.sections.length) {
          throw new Error(`Menu "${menu.name}" must have a non-empty sections array`)
        }
        for (const sec of menu.sections) {
          if (!sec || typeof sec !== "object" || !sec.name || typeof sec.name !== "string") {
            throw new Error(`Each section must have a name (menu "${menu.name}")`)
          }
          if (!Array.isArray(sec.items) || !sec.items.length) {
            throw new Error(`Section "${sec.name}" in menu "${menu.name}" must have at least one item`)
          }
        }
      }
      setMenusValidationError(null)
      return parsed
    } catch (err) {
      setMenusValidationError(err instanceof Error ? err.message : "Invalid menus JSON format")
      return null
    }
  }

  const runMenusBuilder = () => {
    if (!menusJsonInput) return
    const parsed = validateMenusJson(menusJsonInput)
    if (!parsed) return

    setProgressLogs([])
    setCompletionMessage(null)
    setIsFading(true)
    setTimeout(() => {
      setIsRunning(true)
      setIsFading(false)
      window.parent.postMessage(
        {
          type: "smart-assistant-run-collins-preorders-menus",
          jsonText: menusJsonInput,
        },
        "*",
      )
    }, 300)
  }

  const generateMenusFromLastItems = async () => {
    setMenusConversionError(null)
    setIsMenusConverting(true)
    try {
      const last = await loadLastItemsJson()
      if (!last) {
        throw new Error("No previously converted items JSON found. Convert items first in the Items tab.")
      }
      const menusJson = await convertItemsJsonToMenusJsonWithAI(last)
      setMenusJsonInput(menusJson)
      validateMenusJson(menusJson)
    } catch (err) {
      console.error("[Collins Preorders][Menus] AI conversion error", err)
      setMenusConversionError(err instanceof Error ? err.message : "Failed to generate menus from items")
    } finally {
      setIsMenusConverting(false)
    }
  }

  const createMenuFromCurrentItems = async () => {
    setMenusConversionError(null)
    try {
      if (!jsonInput) {
        throw new Error("No items JSON available. Convert or paste items first.")
      }
      // Ensure current items JSON is valid first
      const parsed = validateAndParseJson(jsonInput)
      if (!parsed) {
        throw new Error("Items JSON is invalid. Please fix validation errors first.")
      }

      const title = window.prompt("Menu title", "Set Menu")
      if (!title) return

      setIsMenusConverting(true)
      const menusJson = await convertItemsJsonToMenusJsonWithAI(jsonInput)

      // Override first menu name with user-provided title if present
      try {
        const parsedMenus = JSON.parse(menusJson) as MenusJson
        if (parsedMenus?.menus?.length) {
          parsedMenus.menus[0].name = title
          const finalText = JSON.stringify(parsedMenus, null, 2)
          setMenusJsonInput(finalText)
          validateMenusJson(finalText)

          // Immediately run builder with this JSON
          setProgressLogs([])
          setCompletionMessage(null)
          setIsFading(true)
          setTimeout(() => {
            setIsRunning(true)
            setIsFading(false)
            window.parent.postMessage(
              {
                type: "smart-assistant-run-collins-preorders-menus",
                jsonText: finalText,
              },
              "*",
            )
          }, 300)
          return
        }
      } catch {
        // Fall back to just populating menus tab
      }

      setMenusJsonInput(menusJson)
      validateMenusJson(menusJson)
      setActiveMainTab("menus")
    } catch (err) {
      console.error("[Collins Preorders][Menus] Create from current items error", err)
      setMenusConversionError(err instanceof Error ? err.message : "Failed to create menu from items")
    } finally {
      setIsMenusConverting(false)
    }
  }

  const jsonSummary = parsedJson ? { items: parsedJson.items.length } : null
  const currentTask = progressLogs.length ? progressLogs[progressLogs.length - 1].message : null

  if (isRunning || completionMessage) {
    return (
      <div
        className={`absolute inset-0 flex flex-col items-center justify-center space-y-4 bg-background transition-opacity duration-300 ${
          isFading ? "opacity-0" : "opacity-100"
        }`}
      >
        {isRunning && (
          <>
            <div className="h-20 w-20 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            <div className="text-center">
              <p className="text-lg font-medium">Adding pre-order items...</p>
              <p className="text-sm text-muted-foreground">
                {currentTask || "Please wait while items are added"}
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
      {isOnPreordersPage === false && (
        <div className="border-b bg-amber-50 p-3 text-xs text-amber-800 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4" />
          <span>
            Open the Collins <strong>Pre-order settings</strong> page (
            <ExternalLink className="inline h-3 w-3 mx-0.5" />{" "}
            {pageUrl || "admin.designmynight.com/collins/site-rules"}) to use this tool.
          </span>
        </div>
      )}

      <div className="flex-1 overflow-auto">
        <div className="space-y-3 p-4">
          {/* Main tabs: Items vs Menus */}
          <div className="mb-3 flex gap-2 border-b">
            <button
              type="button"
              onClick={() => setActiveMainTab("items")}
              className={`px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                activeMainTab === "items"
                  ? "border-b-2 border-primary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Items
            </button>
            <button
              type="button"
              onClick={() => setActiveMainTab("menus")}
              className={`px-4 py-2 text-sm font-medium transition-colors cursor-pointer ${
                activeMainTab === "menus"
                  ? "border-b-2 border-primary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              Menus
            </button>
          </div>

          {activeMainTab === "items" && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <FileJson className="h-4 w-4" />
                <h3 className="text-sm font-medium">Pre-order Menu Input</h3>
              </div>

              <div className="flex gap-2 border-b">
                <button
                  type="button"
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
                  type="button"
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
                    <div className="space-y-3">
                      <Card className="p-3">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <FileJson className="h-5 w-5 text-primary" />
                            <div>
                              <p className="text-sm font-medium">{pendingFile.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {(pendingFile.size / 1024).toFixed(2)} KB • Ready for conversion
                              </p>
                            </div>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setPendingFile(null)
                              setUploadedFile(null)
                            }}
                          >
                            Clear
                          </Button>
                        </div>
                      </Card>

                      <div>
                        <Label className="text-xs text-muted-foreground mb-1.5 block">
                          Additional instructions for AI (optional)
                        </Label>
                        <Textarea
                          value={additionalPrompt}
                          onChange={(e) => setAdditionalPrompt(e.target.value)}
                          placeholder="e.g. Ignore drinks, only parse food pre-orders; options beneath each item are toppings."
                          className="h-16 text-xs resize-none"
                        />
                      </div>

                      <Button onClick={startAIConversion} className="w-full" size="sm">
                        <Sparkles className="h-4 w-4 mr-2" />
                        Convert with AI
                      </Button>
                    </div>
                  ) : uploadedFile && !pendingFile ? (
                    <Card className="p-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <CheckCircle className="h-5 w-5 text-green-600" />
                          <div>
                            <p className="text-sm font-medium">{uploadedFile.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {(uploadedFile.size / 1024).toFixed(2)} KB • Converted
                            </p>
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
                      onClick={() => document.getElementById("collins-preorders-file-input")?.click()}
                    >
                      <Upload className="mb-3 h-10 w-10 text-muted-foreground" />
                      <p className="text-sm font-medium">Drop file here</p>
                      <p className="text-xs text-muted-foreground">JSON, PDF, or image</p>
                      <div className="flex items-center gap-1 mt-2 text-xs text-primary">
                        <Sparkles className="h-3 w-3" />
                        <span>AI converts menus to JSON format</span>
                      </div>
                      <input
                        id="collins-preorders-file-input"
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
                  <Textarea
                    ref={textareaRef}
                    value={jsonInput}
                    onChange={(e) => {
                      setJsonInput(e.target.value)
                      setParsedJson(null)
                      setValidationError(null)
                    }}
                    placeholder={`{
  "items": [
    {
      "name": "Margherita Pizza",
      "type": "food",
      "price": { "value": 11.5, "currency": "GBP" },
      "description": "Tomato, mozzarella, basil."
    }
  ]
}`}
                    className="h-48 text-xs font-mono"
                  />
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Info className="h-3 w-3" />
                      <span>JSON must match the Collins pre-orders schema.</span>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={createMenuFromCurrentItems}
                        disabled={!jsonInput || !!validationError || isOnPreordersPage === false || isMenusConverting}
                      >
                        {isMenusConverting ? (
                          <>
                            <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                            Create menu…
                          </>
                        ) : (
                          "Create menu from this file"
                        )}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!jsonInput}
                        onClick={() => validateAndParseJson(jsonInput)}
                      >
                        Validate
                      </Button>
                      <Button variant="ghost" size="sm" onClick={clearAll}>
                        Clear
                      </Button>
                    </div>
                  </div>
                  {validationError && (
                    <div className="text-xs text-red-500 bg-red-500/10 p-2 rounded">{validationError}</div>
                  )}
                </div>
              )}

              {parsedJson && jsonSummary && (
                <Card className="p-3 flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">Preview</Badge>
                    <span className="text-muted-foreground">
                      <strong>{jsonSummary.items}</strong> item(s) ready to add
                    </span>
                  </div>
                </Card>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Info className="h-3 w-3" />
                    <span>Items will be added one-by-one using the Collins Pre-orders modal.</span>
                  </div>
                  <Button
                    size="sm"
                    onClick={runAutomation}
                    disabled={!jsonInput || !!validationError || isOnPreordersPage === false}
                  >
                    Add Items
                  </Button>
                </div>

                {progressLogs.length > 0 && (
                  <Card className="p-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-medium">Progress</span>
                      <Badge variant="outline" className="text-[10px]">
                        {progressLogs.length} step(s)
                      </Badge>
                    </div>
                    <ScrollArea className="h-24">
                      <div className="space-y-1 text-[11px]">
                        {progressLogs.map((log) => (
                          <div key={log.id} className="text-muted-foreground">
                            {log.message}
                          </div>
                        ))}
                      </div>
                    </ScrollArea>
                  </Card>
                )}
              </div>
            </div>
          )}

          {/* Menus builder tab (uses existing pre-order items) */}
          {activeMainTab === "menus" && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <FileJson className="h-4 w-4" />
              <h3 className="text-sm font-medium">Menu Builder (use existing items)</h3>
            </div>
            {menusConversionError && (
              <div className="text-xs text-red-500 bg-red-500/10 p-2 rounded">{menusConversionError}</div>
            )}
            <Textarea
              value={menusJsonInput}
              onChange={(e) => {
                setMenusJsonInput(e.target.value)
                setMenusValidationError(null)
              }}
              placeholder={`{
  "menus": [
    {
      "name": "Set Menu 1",
      "description": "Three-course set menu.",
      "fixed_price": false,
      "sections": [
        {
          "name": "Starters",
          "items": [
            "Cuvée Florette Côtes de Provence",
            "Quercus Merlot Rosé"
          ]
        }
      ]
    }
  ]
}`}
              className="h-40 text-xs font-mono"
            />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Info className="h-3 w-3" />
                <span>
                  Menus must reference existing pre-order item names exactly (whitespace-normalized).
                </span>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={generateMenusFromLastItems}
                  disabled={isMenusConverting}
                >
                  {isMenusConverting ? (
                    <>
                      <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                      From last items
                    </>
                  ) : (
                    "From last items (AI)"
                  )}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!menusJsonInput}
                  onClick={() => validateMenusJson(menusJsonInput)}
                >
                  Validate
                </Button>
                <Button
                  size="sm"
                  onClick={runMenusBuilder}
                  disabled={!menusJsonInput || !!menusValidationError || isOnPreordersPage === false}
                >
                  Build Menus
                </Button>
              </div>
            </div>
            {menusValidationError && (
              <div className="text-xs text-red-500 bg-red-500/10 p-2 rounded">{menusValidationError}</div>
            )}
          </div>
          )}
        </div>
      </div>
    </div>
  )
}

