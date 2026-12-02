"use client"

import { useState, useEffect } from "react"
import { SITE_CONFIG } from "../../config"
import { 
  Plus, Trash2, AlertCircle, CheckCircle, Loader2,
  ChevronDown, ChevronUp, Copy, Sparkles, Type, MousePointer, Settings, Play
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"

type ContentBlock = {
  headline: string
  bodyText: string
  buttonText: string
  buttonUrl: string
}

const defaultBlock: ContentBlock = {
  headline: "YOUR HEADLINE HERE",
  bodyText: "Add your promotional content here. Describe your offer, event, or message to engage your audience.",
  buttonText: "BOOK NOW",
  buttonUrl: SITE_CONFIG.websiteUrl
}

export function AtreemoPage() {
  const [blocks, setBlocks] = useState<ContentBlock[]>([{ ...defaultBlock }])
  const [expandedBlocks, setExpandedBlocks] = useState<Set<number>>(new Set([0]))
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [isApplying, setIsApplying] = useState(false)
  
  // AI generation state
  const [aiPrompt, setAiPrompt] = useState("")
  const [isGenerating, setIsGenerating] = useState(false)
  const [hasApiKey, setHasApiKey] = useState(false)
  const [message, setMessage] = useState<{ success: boolean; text: string } | null>(null)
  const [duplicateSections, setDuplicateSections] = useState(true)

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
      if (event.data.type === "smart-assistant-atreemo-apply-result") {
        setIsApplying(false)
        showMessage(event.data.success, event.data.message, 5000)
      }
    }
    window.addEventListener("message", handleMessage)
    return () => window.removeEventListener("message", handleMessage)
  }, [])

  const showMessage = (success: boolean, text: string, duration = 3000) => {
    setMessage({ success, text })
    setTimeout(() => setMessage(null), duration)
  }

  const copyToClipboard = async (text: string, fieldName: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedField(fieldName)
      setTimeout(() => setCopiedField(null), 2000)
    } catch {
      showMessage(false, "Failed to copy")
    }
  }

  const updateBlock = (index: number, updates: Partial<ContentBlock>) => {
    setBlocks(prev => prev.map((block, i) => 
      i === index ? { ...block, ...updates } : block
    ))
  }

  const addBlock = () => {
    setBlocks(prev => [...prev, { ...defaultBlock }])
    setExpandedBlocks(prev => new Set(prev).add(blocks.length))
  }

  const removeBlock = (index: number) => {
    if (blocks.length <= 1) return
    setBlocks(prev => prev.filter((_, i) => i !== index))
  }

  const toggleBlock = (index: number) => {
    setExpandedBlocks(prev => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  // Apply content to Atreemo editor via automation
  const applyToEditor = () => {
    setIsApplying(true)
    setMessage(null)
    window.parent.postMessage({
      type: "smart-assistant-apply-atreemo-content",
      blocks,
      duplicateSections: duplicateSections && blocks.length > 1
    }, "*")
  }

  // Generate content with AI
  const generateWithAI = async () => {
    if (!aiPrompt.trim()) {
      showMessage(false, "Please enter a description")
      return
    }

    const apiKey = await getApiKey()
    if (!apiKey) {
      showMessage(false, "Add your OpenAI API key in Settings first")
      return
    }

    setIsGenerating(true)
    setMessage(null)

    const systemPrompt = `You are an expert email marketing copywriter for ${SITE_CONFIG.groupName}, a British pub group.
Generate content blocks for an email based on the user's description. Return a JSON object with this exact structure:

{
  "blocks": [
    {
      "headline": "HEADLINE IN CAPS (2-5 words, use letter-spacing style)",
      "bodyText": "1-2 paragraphs of engaging promotional text. Keep it warm and inviting.",
      "buttonText": "CTA IN CAPS (2-3 words)",
      "buttonUrl": "${SITE_CONFIG.websiteUrl}"
    }
  ]
}

Guidelines:
- Create 1-3 content blocks depending on the campaign complexity
- Use warm, inviting British pub tone
- Headlines should be short and impactful
- Body text should be concise but engaging
- CTAs: BOOK NOW, DISCOVER MORE, VIEW MENU, FIND OUT MORE, etc.
- Return ONLY valid JSON, no markdown or explanation`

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
            { role: 'user', content: `Create email content blocks for: ${aiPrompt}` }
          ],
          temperature: 0.7,
          max_tokens: 2000
        })
      })

      if (!response.ok) throw new Error(`API error: ${response.status}`)

      const data = await response.json()
      const content = data.choices[0]?.message?.content || ''
      
      const jsonMatch = content.match(/\{[\s\S]*\}/)
      if (!jsonMatch) throw new Error('Could not parse AI response')

      const generated = JSON.parse(jsonMatch[0])
      
      if (generated.blocks?.length > 0) {
        setBlocks(generated.blocks.map((b: Partial<ContentBlock>) => ({
          headline: b.headline || defaultBlock.headline,
          bodyText: b.bodyText || defaultBlock.bodyText,
          buttonText: b.buttonText || defaultBlock.buttonText,
          buttonUrl: b.buttonUrl || defaultBlock.buttonUrl
        })))
        setExpandedBlocks(new Set(generated.blocks.map((_: ContentBlock, i: number) => i)))
        showMessage(true, "Content generated! Copy each field to paste into Atreemo.")
      }

    } catch (error) {
      console.error('[AtreemoPage] AI error:', error)
      showMessage(false, error instanceof Error ? error.message : "Failed to generate")
    } finally {
      setIsGenerating(false)
    }
  }

  const CopyButton = ({ text, field }: { text: string; field: string }) => (
    <Button 
      variant="ghost" 
      size="sm"
      className="h-7 px-2"
      onClick={() => copyToClipboard(text, field)}
    >
      {copiedField === field ? (
        <CheckCircle className="h-3 w-3 text-green-500" />
      ) : (
        <Copy className="h-3 w-3" />
      )}
    </Button>
  )

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="border-b p-3 bg-muted/30">
        <div className="flex items-center gap-2">
          <MousePointer className="h-4 w-4 text-primary" />
          <span className="text-sm font-medium">Content Block Generator</span>
        </div>
        <p className="text-xs text-muted-foreground mt-1">
          Generate content, then copy &amp; paste each field into Atreemo's editor
        </p>
      </div>

      <ScrollArea className="flex-1">
        <div className="space-y-4 p-4">
          {/* AI Generation */}
          <Card className="p-4 border-primary/20 bg-primary/5">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold">Generate with AI</h3>
            </div>
            
            <div className="space-y-3">
              <Textarea
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="e.g., Valentine's Day dinner promotion with romantic 3-course menu, booking CTA"
                className="min-h-[70px] text-sm"
              />
              
              <Button 
                onClick={generateWithAI}
                disabled={isGenerating || !aiPrompt.trim()}
                className="w-full"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Generating...
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-2 h-4 w-4" />
                    Generate Content
                  </>
                )}
              </Button>
              
              {!hasApiKey && (
                <div className="flex items-center gap-2 text-amber-600 text-xs">
                  <Settings className="h-3 w-3" />
                  <span>Add OpenAI API key in <strong>Settings</strong></span>
                </div>
              )}
            </div>
          </Card>

          {/* Message */}
          {message && (
            <Card className={`p-3 ${message.success ? 'border-green-500/50 bg-green-500/5' : 'border-red-500/50 bg-red-500/5'}`}>
              <div className="flex items-center gap-2">
                {message.success ? (
                  <CheckCircle className="h-4 w-4 text-green-500" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-red-500" />
                )}
                <span className="text-sm">{message.text}</span>
              </div>
            </Card>
          )}

          {/* Content Blocks */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Type className="h-4 w-4 text-primary" />
                <h3 className="text-sm font-semibold">Content Blocks</h3>
                <Badge variant="secondary">{blocks.length}</Badge>
              </div>
              <Button variant="outline" size="sm" onClick={addBlock}>
                <Plus className="h-3 w-3 mr-1" />
                Add
              </Button>
            </div>

            {blocks.map((block, idx) => (
              <Card key={idx} className="overflow-hidden">
                <Collapsible open={expandedBlocks.has(idx)} onOpenChange={() => toggleBlock(idx)}>
                  <CollapsibleTrigger asChild>
                    <div className="flex items-center justify-between p-3 cursor-pointer hover:bg-muted/50">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-xs">Block {idx + 1}</Badge>
                        <span className="text-sm truncate max-w-[180px]">{block.headline}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button 
                          variant="ghost" 
                          size="icon"
                          className="h-7 w-7"
                          onClick={(e) => { e.stopPropagation(); removeBlock(idx) }}
                          disabled={blocks.length <= 1}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                        {expandedBlocks.has(idx) ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </div>
                    </div>
                  </CollapsibleTrigger>
                  
                  <CollapsibleContent>
                    <div className="p-3 pt-0 space-y-3 border-t">
                      {/* Headline */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs font-medium">Headline</Label>
                          <CopyButton text={block.headline} field={`headline-${idx}`} />
                        </div>
                        <Input
                          value={block.headline}
                          onChange={(e) => updateBlock(idx, { headline: e.target.value })}
                          placeholder="YOUR HEADLINE HERE"
                          className="font-semibold"
                        />
                      </div>

                      {/* Body Text */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label className="text-xs font-medium">Body Text</Label>
                          <CopyButton text={block.bodyText} field={`body-${idx}`} />
                        </div>
                        <Textarea
                          value={block.bodyText}
                          onChange={(e) => updateBlock(idx, { bodyText: e.target.value })}
                          placeholder="Add your promotional text..."
                          className="min-h-[80px] text-sm"
                        />
                      </div>

                      {/* Button */}
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <Label className="text-xs font-medium">Button Text</Label>
                            <CopyButton text={block.buttonText} field={`btn-${idx}`} />
                          </div>
                          <Input
                            value={block.buttonText}
                            onChange={(e) => updateBlock(idx, { buttonText: e.target.value })}
                            placeholder="BOOK NOW"
                          />
                        </div>
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <Label className="text-xs font-medium">Button URL</Label>
                            <CopyButton text={block.buttonUrl} field={`url-${idx}`} />
                          </div>
                          <Input
                            value={block.buttonUrl}
                            onChange={(e) => updateBlock(idx, { buttonUrl: e.target.value })}
                            placeholder="https://..."
                          />
                        </div>
                      </div>

                      {/* Copy All Button */}
                      <Button 
                        variant="secondary" 
                        size="sm" 
                        className="w-full"
                        onClick={() => {
                          const allText = `${block.headline}\n\n${block.bodyText}\n\nButton: ${block.buttonText} → ${block.buttonUrl}`
                          copyToClipboard(allText, `all-${idx}`)
                        }}
                      >
                        <Copy className="mr-2 h-3 w-3" />
                        {copiedField === `all-${idx}` ? "Copied!" : "Copy All Block Content"}
                      </Button>
                    </div>
                  </CollapsibleContent>
                </Collapsible>
              </Card>
            ))}
          </div>

          {/* Duplicate Sections Option */}
          {blocks.length > 1 && (
            <Card className="p-3 border-dashed border-primary/30 bg-primary/5">
              <label className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={duplicateSections}
                  onChange={(e) => setDuplicateSections(e.target.checked)}
                  className="w-4 h-4 rounded border-gray-300 accent-primary"
                />
                <div>
                  <span className="text-sm font-medium">Auto-duplicate sections</span>
                  <p className="text-xs text-muted-foreground">
                    Clicks "Duplicate" button {blocks.length - 1} time(s) to create sections for all blocks
                  </p>
                </div>
              </label>
            </Card>
          )}

          {/* Apply to Editor */}
          <Button 
            onClick={applyToEditor}
            disabled={isApplying}
            className="w-full"
            size="lg"
          >
            {isApplying ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {duplicateSections && blocks.length > 1 ? "Duplicating & applying..." : "Applying..."}
              </>
            ) : (
              <>
                <Play className="mr-2 h-4 w-4" />
                {duplicateSections && blocks.length > 1 ? "Duplicate & Apply" : "Apply to Atreemo Editor"}
              </>
            )}
          </Button>

          {/* Reset */}
          <Button 
            variant="ghost" 
            onClick={() => {
              setBlocks([{ ...defaultBlock }])
              setExpandedBlocks(new Set([0]))
              setAiPrompt("")
            }}
            className="w-full"
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Reset
          </Button>
        </div>
      </ScrollArea>

      {/* Instructions */}
      <div className="border-t bg-muted/30 p-3">
        <div className="text-xs text-muted-foreground space-y-1">
          <p><strong>How to use:</strong></p>
          <ol className="list-decimal list-inside space-y-0.5">
            <li>Hover over a section in the email to reveal the "..." menu</li>
            <li>Generate content blocks with AI</li>
            <li>Enable "Auto-duplicate" if you have multiple blocks</li>
            <li>Click "Apply" - it will duplicate & fill content automatically</li>
          </ol>
          <p className="text-green-600 mt-2">✓ Uses the section's Duplicate button to add new blocks</p>
        </div>
      </div>
    </div>
  )
}
