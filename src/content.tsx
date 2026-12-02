import React, { useState, useEffect, useRef } from "react"
import ReactDOM from "react-dom/client"
import { SITE_CONFIG } from "./config"

// ============ Extension Context Helpers ============

// Check if the extension context is still valid (not invalidated after reload/update)
function isExtensionContextValid(): boolean {
  try {
    // If chrome.runtime.id is undefined, the context has been invalidated
    return typeof chrome !== 'undefined' && chrome.runtime && !!chrome.runtime.id
  } catch {
    return false
  }
}

// Safe wrapper for chrome.storage.sync.get
function safeStorageGet(keys: string[], callback: (result: Record<string, unknown>) => void): void {
  if (!isExtensionContextValid()) {
    console.warn('[AI Admin Assistant] Extension context invalidated, skipping storage get')
    callback({})
    return
  }
  try {
    chrome.storage.sync.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        console.warn('[AI Admin Assistant] Storage error:', chrome.runtime.lastError.message)
        callback({})
        return
      }
      callback(result)
    })
  } catch (err) {
    console.warn('[AI Admin Assistant] Storage get failed:', err)
    callback({})
  }
}

// Safe wrapper for chrome.storage.local.get
function safeLocalStorageGet(keys: string[], callback: (result: Record<string, unknown>) => void): void {
  if (!isExtensionContextValid()) {
    console.warn('[AI Admin Assistant] Extension context invalidated, skipping local storage get')
    callback({})
    return
  }
  try {
    chrome.storage.local.get(keys, (result) => {
      if (chrome.runtime.lastError) {
        console.warn('[AI Admin Assistant] Local storage error:', chrome.runtime.lastError.message)
        callback({})
        return
      }
      callback(result)
    })
  } catch (err) {
    console.warn('[AI Admin Assistant] Local storage get failed:', err)
    callback({})
  }
}

// Safe wrapper for chrome.storage.sync.set
function safeStorageSet(data: Record<string, unknown>): void {
  if (!isExtensionContextValid()) {
    console.warn('[AI Admin Assistant] Extension context invalidated, skipping storage set')
    return
  }
  try {
    chrome.storage.sync.set(data, () => {
      if (chrome.runtime.lastError) {
        console.warn('[AI Admin Assistant] Storage set error:', chrome.runtime.lastError.message)
      }
    })
  } catch (err) {
    console.warn('[AI Admin Assistant] Storage set failed:', err)
  }
}

// ============ AI Review Functions (inlined for content script) ============

interface ReviewData {
  id: string
  reviewerName: string
  starRating: number
  reviewContent: string
  element: HTMLElement
}

interface AIReviewSettings {
  openaiApiKey: string
  aiReviewTone: 'warm' | 'professional' | 'casual' | 'enthusiastic'
  aiReviewFormat: 'single' | 'paragraphs'
  aiReviewMaxWords: number
  aiReviewSignOff: string
  aiReviewAutoDerive: boolean
  aiReviewPrompt: string
}

function detectVenueNameFromPage(): string | null {
  let venueName: string | null = null
  
  const locationEl = document.querySelector('.r4e-review-location') as HTMLElement | null
  if (locationEl) {
    const name = (locationEl.textContent || '').replace(/\s+/g, ' ').trim()
    if (name) venueName = name
  }

  if (!venueName) {
    const avatar = document.querySelector('.r4e-avatar') as HTMLElement | null
    const candidates: Array<HTMLElement | null> = []
    if (avatar) {
      candidates.push(avatar)
      candidates.push(avatar.firstElementChild as HTMLElement | null)
      candidates.push(avatar.querySelector('.avatar-initials') as HTMLElement | null)
      candidates.push(avatar.closest('[title]') as HTMLElement | null)
    }

    const tooltipish = document.querySelectorAll<HTMLElement>('[title], [aria-label], [data-tooltip]')
    for (const el of Array.from(tooltipish).slice(0, 50)) candidates.push(el)

    for (const el of candidates) {
      if (!el) continue
      const t = el.getAttribute('title') || el.getAttribute('aria-label') || ''
      if (t && t.length > 3 && !/^[A-Z]{1,3}$/.test(t)) {
        venueName = t.trim()
        break
      }
    }
  }
  
  // Strip location part after comma (e.g. "The Old Crown, Riverside" -> "The Old Crown")
  if (venueName && venueName.includes(',')) {
    venueName = venueName.split(',')[0].trim()
  }
  
  return venueName
}

function findReviewElements(): HTMLElement[] {
  const selectors = ['.r4e-review-card', '[class*="review-card"]', '[class*="review-item"]', '[data-review]']
  for (const selector of selectors) {
    const elements = document.querySelectorAll<HTMLElement>(selector)
    if (elements.length > 0) return Array.from(elements)
  }
  return []
}

function extractReviewData(reviewElement: HTMLElement, index: number): ReviewData | null {
  try {
    const nameSelectors = ['.r4e-review-poster-name', '[class*="name"]', '[class*="reviewer"]', 'strong', 'h3']
    let reviewerName = ''
    for (const selector of nameSelectors) {
      const nameEl = reviewElement.querySelector(selector)
      if (nameEl) {
        reviewerName = nameEl.textContent?.trim() || ''
        if (reviewerName) break
      }
    }

    let starRating = 0
    const ratingInputs = reviewElement.querySelector('[class*="selected-value-"]')
    if (ratingInputs) {
      const classMatch = ratingInputs.className.match(/selected-value-(\d+)/)
      if (classMatch) starRating = parseInt(classMatch[1], 10)
    }

    const contentSelectors = ['.r4e-review-display-text', '.r4e-review-text', '[class*="review-text"]', '[class*="comment"]']
    let reviewContent = ''
    for (const selector of contentSelectors) {
      const contentEl = reviewElement.querySelector(selector)
      if (contentEl) {
        const text = contentEl.textContent?.trim() || ''
        if (text.length > 10) { reviewContent = text; break }
      }
    }

    return {
      id: `review-${index}-${Date.now()}`,
      reviewerName: reviewerName || 'Guest',
      starRating: starRating || 0,
      reviewContent: reviewContent || '',
      element: reviewElement
    }
  } catch { return null }
}

async function generateAIResponse(
  reviewData: ReviewData,
  settings: AIReviewSettings,
  venueName?: string | null
): Promise<string> {
  if (!settings.openaiApiKey) throw new Error('OpenAI API key not configured')

  const toneMap: Record<string, string> = {
    'warm': 'warm, friendly, and welcoming',
    'professional': 'professional and courteous',
    'casual': 'casual, relaxed, and conversational',
    'enthusiastic': 'enthusiastic and upbeat'
  }
  const toneDescription = toneMap[settings.aiReviewTone] || toneMap['warm']
  const formatInstruction = settings.aiReviewFormat === 'single'
    ? 'Write as a SINGLE CONTINUOUS PARAGRAPH with no line breaks.'
    : 'Write in 2-3 short paragraphs.'

  const venueNameClean = (venueName || '').replace(/\s+/g, ' ').trim()
  const venueNameForSignOff = venueNameClean.replace(/^\s*the\s+/i, '').trim()
  const signOffText = venueNameForSignOff ? `The ${venueNameForSignOff} Team` : settings.aiReviewSignOff

  const systemPrompt = `You are writing as the venue team responding to a customer review. Write in FIRST PERSON.
Use "we", "our", "us" (NOT third person).
Your tone should be ${toneDescription}.
${settings.aiReviewAutoDerive && venueNameClean ? `Venue name: ${venueNameClean}` : ''}

CRITICAL FORMAT RULES:
${formatInstruction}
Keep it under ${settings.aiReviewMaxWords} words.
Sign off EXACTLY as: "${signOffText}"

CONTENT RULES:
- Use the reviewer's first name if provided
- If rating >= 4: thank them warmly
- If rating = 3: be neutral and helpful
- If rating <= 2: apologize briefly and offer to improve`

  const userPrompt = `Review Details:
- Reviewer Name: ${reviewData.reviewerName}
- Star Rating: ${reviewData.starRating} out of 5
- Review Content: ${reviewData.reviewContent}

Write a ${toneDescription} response in FIRST PERSON.`

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${settings.openaiApiKey}`
    },
    body: JSON.stringify({
      model: 'gpt-5.4-mini',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.7,
      max_tokens: Math.min(1500, Math.max(400, settings.aiReviewMaxWords * 8))
    })
  })

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}))
    throw new Error(errorData.error?.message || `API error: ${response.status}`)
  }

  const data = await response.json()
  return (data.choices?.[0]?.message?.content || '').trim()
}

function findResponseField(reviewElement: HTMLElement): HTMLElement | null {
  const selectors = ['.ql-editor', '[contenteditable="true"]', 'textarea']
  for (const selector of selectors) {
    const field = reviewElement.querySelector(selector) as HTMLElement
    if (field) return field
  }
  return null
}

function fillResponseField(field: HTMLElement, responseText: string): boolean {
  if (!field) return false
  try {
    if ((field as HTMLElement & { isContentEditable: boolean }).isContentEditable) {
      field.innerHTML = responseText.replace(/\n/g, '<br>')
    } else if (field.tagName === 'TEXTAREA') {
      (field as HTMLTextAreaElement).value = responseText
    }
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
    field.focus()
    return true
  } catch { return false }
}

// ============ Collins Helper Functions ============

interface KeywordConfig {
  keyword: string
  color: string
  synonyms: string[]
  ignorePhrases: string[]
}

const NOTE_HIGHLIGHT_MARK_CLASS = 'chrome-overlay-note-highlight'
const TURNOVER_THRESHOLD_MINUTES = 120

function getCleanText(element: HTMLElement | null): string {
  if (!element) return ''
  return element.textContent?.replace(/\s+/g, ' ').trim() || ''
}

function parseTimeToMinutes(timeStr: string): number {
  if (!timeStr || typeof timeStr !== 'string') return -1
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return -1
  const hours = parseInt(match[1], 10)
  const minutes = parseInt(match[2], 10)
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return -1
  return hours * 60 + minutes
}

function createFuzzyRegex(keyword: string, synonyms: string[] = []): RegExp | null {
  if (!keyword) return null
  const trimmed = keyword.trim()
  if (trimmed.length === 0) return null
  
  const allVariations = [trimmed, ...synonyms]
  const patterns = allVariations.map(variation => {
    if (!variation || variation.trim().length === 0) return null
    const escaped = variation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const isMultiWord = /[\s\-_]/.test(variation)
    
    let basePattern: string
    if (isMultiWord) {
      const words = escaped.split(/[\s\-_]+/).filter(w => w.length > 0)
      if (words.length === 0) return null
      basePattern = words.map(word => word.split('').join('[\\s\\-_]*')).join('[\\s\\-_]+')
    } else {
      basePattern = escaped.split('').join('[\\s\\-_]*')
    }
    
    const pluralPattern = isMultiWord ? '' : '(?:s|es|ies)?'
    return `\\b${basePattern}${pluralPattern}\\b`
  }).filter(p => p !== null)
  
  if (patterns.length === 0) return null
  return new RegExp(`(${patterns.join('|')})`, 'gi')
}

function textContainsKeyword(text: string, keyword: string, synonyms: string[] = []): boolean {
  if (!text || !keyword) return false
  const fuzzyRegex = createFuzzyRegex(keyword, synonyms)
  return fuzzyRegex ? fuzzyRegex.test(text) : false
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;')
}

function clearCollinsHighlights() {
  // Remove mark wrappers
  document.querySelectorAll(`mark.${NOTE_HIGHLIGHT_MARK_CLASS}`).forEach((mark) => {
    const parent = mark.parentNode
    if (!parent) return
    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark)
    ;(parent as HTMLElement).normalize?.()
  })
  
  // Remove full-section highlights
  document.querySelectorAll('[data-chrome-overlay-note-highlighted="true"]').forEach((el) => {
    const node = el as HTMLElement
    node.style.removeProperty('background-color')
    node.style.removeProperty('color')
    node.style.removeProperty('padding')
    node.style.removeProperty('border-radius')
    node.style.removeProperty('position')
    node.style.removeProperty('z-index')
    node.removeAttribute('data-chrome-overlay-note-highlighted')
  })
  
  // Remove turnover highlights
  document.querySelectorAll('[data-chrome-overlay-turnover="true"]').forEach((el) => {
    const node = el as HTMLElement
    node.style.removeProperty('border-left')
    node.style.removeProperty('background-color')
    node.removeAttribute('data-chrome-overlay-turnover')
  })
  
  document.querySelectorAll('[data-chrome-overlay-notes-processed="true"]').forEach((el) => {
    ;(el as HTMLElement).removeAttribute('data-chrome-overlay-notes-processed')
  })
}

function findBookingContainerFromButton(button: Element): HTMLElement | null {
  const typePattern = /(Christmas|Lunch|Dinner|Breakfast|Brunch|Afternoon Tea|Private|Celebration|Party|Sunday Roast)/i
  let node: HTMLElement | null =
    (button.closest('tr.booking') as HTMLElement | null) ||
    (button.closest('run-sheet-check-in-row') as unknown as HTMLElement | null) ||
    (button.closest('div.row') as HTMLElement | null) ||
    (button.closest('tr') as HTMLElement | null) ||
    (button.closest('div') as HTMLElement | null)

  let depth = 0
  while (node && depth < 6) {
    const divs = Array.from(node.querySelectorAll('div'))
    const hasNumberBlock = divs.some((d) => /^\d+(?:\s*,\s*\d+)*$/.test(getCleanText(d as HTMLElement)))
    const hasType = typePattern.test(getCleanText(node))
    if (hasNumberBlock || hasType) return node
    node = node.parentElement
    depth++
  }
  return (button.parentElement as HTMLElement | null) || null
}

function highlightKeywordsInText(element: HTMLElement, keywords: KeywordConfig[]) {
  if (!element || !keywords || keywords.length === 0) return
  if (element.getAttribute('data-chrome-overlay-notes-processed') === 'true') return
  element.setAttribute('data-chrome-overlay-notes-processed', 'true')

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const textNodes: Text[] = []
  let node: Node | null
  while ((node = walker.nextNode())) {
    const parent = (node as Text).parentElement
    if (parent && parent.tagName === 'MARK' && parent.classList.contains(NOTE_HIGHLIGHT_MARK_CLASS)) continue
    textNodes.push(node as Text)
  }

  const matches: Array<{ pattern: string; color: string; ignorePhrases: string[] }> = []
  for (const kw of keywords) {
    const base = kw.keyword?.trim()
    if (!base) continue
    matches.push({ pattern: base, color: kw.color || '#fff3cd', ignorePhrases: kw.ignorePhrases || [] })
    for (const syn of kw.synonyms || []) {
      if (syn?.trim()) matches.push({ pattern: syn.trim(), color: kw.color || '#fff3cd', ignorePhrases: kw.ignorePhrases || [] })
    }
  }
  matches.sort((a, b) => b.pattern.length - a.pattern.length)

  textNodes.forEach((textNode) => {
    const text = textNode.textContent || ''
    if (!text || text.trim().length === 0) return

    type Span = { start: number; end: number; color: string }
    const spans: Span[] = []

    for (const m of matches) {
      const re = createFuzzyRegex(m.pattern, [])
      if (!re) continue
      re.lastIndex = 0
      let exec: RegExpExecArray | null
      while ((exec = re.exec(text)) !== null) {
        const start = exec.index
        const end = start + exec[0].length
        const overlaps = spans.some((s) => !(end <= s.start || start >= s.end))
        if (!overlaps) spans.push({ start, end, color: m.color })
      }
    }

    if (spans.length === 0) return
    spans.sort((a, b) => a.start - b.start)

    let html = ''
    let cursor = 0
    for (const s of spans) {
      html += escapeHtml(text.slice(cursor, s.start))
      html += `<mark class="${NOTE_HIGHLIGHT_MARK_CLASS}" style="background-color:${s.color};color:#000;padding:2px 4px;border-radius:3px;font-weight:600;position:relative;z-index:100;">${escapeHtml(text.slice(s.start, s.end))}</mark>`
      cursor = s.end
    }
    html += escapeHtml(text.slice(cursor))

    const temp = document.createElement('span')
    temp.innerHTML = html
    const parent = textNode.parentNode
    if (!parent) return
    const frag = document.createDocumentFragment()
    while (temp.firstChild) frag.appendChild(temp.firstChild)
    parent.replaceChild(frag, textNode)
  })
}

function highlightKeywordsInPage(keywords: KeywordConfig[], highlightFullSection: boolean): number {
  let highlightCount = 0
  clearCollinsHighlights()
  
  const bookingButtons = document.querySelectorAll('button[data-cy="show-booking-details-button"]')
  bookingButtons.forEach(button => {
    const bookingContainer = findBookingContainerFromButton(button)
    if (!bookingContainer) return
    
    const noteSelectors = ['.notes', '.note', '.booking-notes', '[class*="note"]', '[data-field="notes"]']
    let noteElements: HTMLElement[] = []
    for (const selector of noteSelectors) {
      const found = Array.from(bookingContainer.querySelectorAll(selector)) as HTMLElement[]
      if (found.length > 0) { noteElements = found; break }
    }
    if (noteElements.length === 0) {
      const candidates = Array.from(bookingContainer.querySelectorAll('div, span, p, td')) as HTMLElement[]
      noteElements = candidates.filter((el) => !el.querySelector('button') && getCleanText(el).length > 10)
    }
    
    noteElements.forEach(noteElement => {
      const noteText = getCleanText(noteElement)
      const matchingKeywords = keywords.filter(kw => textContainsKeyword(noteText, kw.keyword, kw.synonyms))
      
      if (matchingKeywords.length > 0) {
        highlightCount++
        if (highlightFullSection) {
          const color = matchingKeywords[0].color || '#fff3cd'
          noteElement.style.setProperty('background-color', color, 'important')
          noteElement.style.setProperty('color', '#000', 'important')
          noteElement.style.setProperty('padding', '4px 8px', 'important')
          noteElement.style.setProperty('border-radius', '4px', 'important')
          noteElement.setAttribute('data-chrome-overlay-note-highlighted', 'true')
        } else {
          highlightKeywordsInText(noteElement, keywords)
        }
      }
    })
  })
  
  return highlightCount
}

function extractAreaFromRow(row: HTMLElement): { area: string; hasArea: boolean } {
  if (row.tagName === 'TR') {
    const cellTexts = Array.from(row.querySelectorAll('td,th'))
      .map((el) => getCleanText(el as HTMLElement))
      .filter(Boolean)
      .filter((t) => !/\b\d{1,2}:\d{2}\b/.test(t) && !/\b\d+\s*\/\s*\d+\b/.test(t) && !/\b(Lunch|Dinner|Breakfast|Brunch)\b/i.test(t))
    const candidate = cellTexts.find((t) => t.length <= 32) || cellTexts[cellTexts.length - 1]
    if (candidate) return { area: candidate, hasArea: true }
  }
  
  const selectors = ['[data-cy*="area"]', '[data-cy*="table"]', '[class*="area"]', '[class*="table"]']
  for (const sel of selectors) {
    const el = row.querySelector(sel) as HTMLElement | null
    const text = getCleanText(el)
    if (text && text.length <= 40) return { area: text, hasArea: true }
  }
  
  return { area: 'Unknown', hasArea: false }
}

function findTimeHeading(bookingElement: HTMLElement): string | null {
  let current: Element | null = bookingElement.previousElementSibling
  while (current) {
    const text = getCleanText(current as HTMLElement)
    if (/^\d{1,2}:\d{2}$/.test(text)) return text
    if ((current as HTMLElement).querySelector?.('button[data-cy="show-booking-details-button"]')) break
    current = current.previousElementSibling
  }
  
  const parent = bookingElement.parentElement
  if (parent) {
    current = parent.previousElementSibling
    let hops = 0
    while (current && hops < 5) {
      const text = getCleanText(current as HTMLElement)
      if (/^\d{1,2}:\d{2}$/.test(text)) return text
      current = current.previousElementSibling
      hops++
    }
  }
  
  let ancestor: HTMLElement | null = bookingElement.parentElement
  let depth = 0
  while (ancestor && depth < 3) {
    const timeMatch = (ancestor.textContent || '').match(/\b(\d{1,2}:\d{2})\b/)
    if (timeMatch) return timeMatch[1]
    ancestor = ancestor.parentElement
    depth++
  }
  
  return null
}

interface BookingData {
  rowElement: HTMLElement
  startMinutes: number
  area: string
}

function extractAllBookings(): BookingData[] {
  const bookings: BookingData[] = []
  const bookingButtons = document.querySelectorAll('button[data-cy="show-booking-details-button"]')
  
  let currentTime: string | null = null
  bookingButtons.forEach((button) => {
    const bookingRow = findBookingContainerFromButton(button) || (button.closest('tr') as HTMLElement | null) || (button.closest('div') as HTMLElement | null)
    if (!bookingRow) return
    
    const timeForThisBooking = findTimeHeading(bookingRow)
    if (timeForThisBooking) currentTime = timeForThisBooking
    if (!currentTime) {
      const timeMatch = bookingRow.textContent?.match(/\b(\d{1,2}:\d{2})\b/)
      if (timeMatch) currentTime = timeMatch[1]
    }
    
    if (currentTime) {
      const areaInfo = extractAreaFromRow(bookingRow as HTMLElement)
      bookings.push({
        rowElement: bookingRow as HTMLElement,
        startMinutes: parseTimeToMinutes(currentTime),
        area: areaInfo.area,
      })
    }
  })
  
  return bookings
}

function detectAndHighlightTurnovers(): number {
  const bookings = extractAllBookings()
  const grouped: Record<string, BookingData[]> = {}
  
  bookings.forEach(booking => {
    if (!grouped[booking.area]) grouped[booking.area] = []
    grouped[booking.area].push(booking)
  })
  
  Object.keys(grouped).forEach(area => {
    grouped[area].sort((a, b) => a.startMinutes - b.startMinutes)
  })
  
  const flaggedRows = new Set<HTMLElement>()
  Object.keys(grouped).forEach(area => {
    if (!area) return
    const areaBookings = grouped[area]
    if (areaBookings.length < 2) return
    
    for (let i = 0; i < areaBookings.length - 1; i++) {
      const current = areaBookings[i]
      const next = areaBookings[i + 1]
      if (current.startMinutes === -1 || next.startMinutes === -1) continue
      
      let timeDiff = next.startMinutes - current.startMinutes
      if (timeDiff < 0) timeDiff += 24 * 60
      
      if (timeDiff < TURNOVER_THRESHOLD_MINUTES && timeDiff > 0) {
        flaggedRows.add(current.rowElement)
      }
    }
  })
  
  flaggedRows.forEach((row) => {
    row.style.setProperty('border-left', '4px solid #ef4444', 'important')
    row.style.setProperty('background-color', 'rgba(239, 68, 68, 0.1)', 'important')
    row.setAttribute('data-chrome-overlay-turnover', 'true')
  })
  
  return flaggedRows.size
}

function runCollinsHelper(keywords: KeywordConfig[], highlightFullSection: boolean, detectTurnovers: boolean): { keywordCount: number; turnoverCount: number } {
  const keywordCount = highlightKeywordsInPage(keywords, highlightFullSection)
  let turnoverCount = 0
  if (detectTurnovers) {
    turnoverCount = detectAndHighlightTurnovers()
  }
  return { keywordCount, turnoverCount }
}

// ============ Collins Pre-orders Helper Functions ============
// Automation for https://admin.designmynight.com/collins/site-rules "Pre-order settings"

type PreorderItemType = "food" | "drink" | "other"

interface PreorderOption {
  plu?: string
  name: string
  price_change?: number
  diet_tags?: string[]
  allergens?: string[]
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
  diet_tags?: string[]
  allergens?: string[]
  calories_kcals?: number
  customisation_groups?: PreorderCustomisationGroup[]
}

interface PreorderMenuJson {
  items: PreorderItem[]
}

type PreorderProgressFn = (msg: string) => void

const collinsWait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function isCollinsPreorderSettingsPage(): boolean {
  const hostname = window.location.hostname
  const pathname = window.location.pathname
  if (!hostname.includes("designmynight.com") && !hostname.includes("collins")) return false
  if (!pathname.includes("/collins/site-rules")) return false
  const headings = Array.from(document.querySelectorAll("h4"))
  return headings.some((h4) => (h4.textContent || "").trim().toLowerCase() === "pre-order settings")
}

function collinsScrollIntoViewIfNeeded(el: HTMLElement | null) {
  if (!el) return
  try {
    const anyEl = el as any
    if (typeof anyEl.scrollIntoViewIfNeeded === "function") {
      anyEl.scrollIntoViewIfNeeded()
      return
    }
  } catch {
    // ignore
  }
  try {
    el.scrollIntoView({ block: "center", behavior: "smooth" })
  } catch {
    // ignore
  }
}

function findElementByText(root: HTMLElement, selector: string, text: string): HTMLElement | null {
  const lower = text.toLowerCase()
  const elements = Array.from(root.querySelectorAll(selector)) as HTMLElement[]
  for (const el of elements) {
    const t = (el.textContent || "").replace(/\s+/g, " ").trim().toLowerCase()
    if (t.includes(lower)) return el
  }
  return null
}

function findCheckboxByLabelText(root: HTMLElement, labelText: string): HTMLInputElement | null {
  const lower = labelText.toLowerCase()
  const labels = Array.from(root.querySelectorAll("label"))
  for (const label of labels) {
    const t = (label.textContent || "").replace(/\s+/g, " ").trim().toLowerCase()
    if (!t || !t.includes(lower)) continue
    const input = label.querySelector('input[type="checkbox"]') as HTMLInputElement | null
    if (input) return input
  }
  return null
}

function setCheckboxChecked(input: HTMLInputElement | null, checked: boolean) {
  if (!input) return
  if (input.checked === checked) return
  try {
    input.click()
  } catch {
    input.checked = checked
    input.dispatchEvent(new Event("change", { bubbles: true }))
  }
}

const PREORDER_DIET_LABELS: Record<string, string> = {
  vegetarian: "Vegetarian",
  vegan: "Vegan",
  halal: "Halal",
  kosher: "Kosher",
  dairy_free: "Dairy free",
  low_fat: "Low fat",
  gluten_free: "Gluten free",
}

const PREORDER_ALLERGEN_LABELS: Record<string, string> = {
  gluten: "Gluten",
  wheat: "Wheat",
  peanuts: "Peanuts",
  nuts: "Nuts",
  milk: "Milk",
  soy: "Soy",
  fish: "Fish",
  celery: "Celery",
  mustard: "Mustard",
  crustaceans: "Crustaceans",
  eggs: "Eggs",
  lupin: "Lupin",
  molluscs: "Molluscs",
  sesame_seeds: "Sesame seeds",
  sulphur_dioxide: "Sulphur dioxide",
}

function mapPreorderTypeToSelectValue(type: PreorderItemType | string): string {
  const t = (type || "").toLowerCase()
  if (t === "food") return "string:food"
  if (t === "drink" || t === "drinks") return "string:drink"
  return "string:other"
}

async function openPreorderModal(progress?: PreorderProgressFn): Promise<HTMLElement> {
  progress?.("Opening Add item modal…")

  const sidebarLink = document.querySelector('a[data-cy="Pre-orderssectionSelector"]') as HTMLElement | null
  if (sidebarLink) {
    try {
      collinsScrollIntoViewIfNeeded(sidebarLink)
      sidebarLink.click()
      await collinsWait(400)
    } catch {
      // ignore
    }
  }

  const addButton = document.querySelector('button[data-cy="orgPreordersAddAnotherItemButton"]') as HTMLButtonElement | null
  if (!addButton) {
    throw new Error('Could not find "Add another item" button')
  }

  collinsScrollIntoViewIfNeeded(addButton)
  addButton.click()

  const start = Date.now()
  const timeoutMs = 15000
  while (Date.now() - start < timeoutMs) {
    // Primary: any visible Bootstrap/Angular modal with role="dialog"
    const roleModal = document.querySelector('div[role="dialog"].modal') as HTMLElement | null
    if (roleModal) {
      return roleModal
    }

    // Fallback: locate the Collins pre-orders form and walk up to its modal container
    const preordersForm = document.querySelector('form[name="$ctrl.preordersForm"]') as HTMLElement | null
    if (preordersForm) {
      const modalContent =
        (preordersForm.closest(".modal-content") as HTMLElement | null) ||
        (preordersForm.closest(".modal-dialog") as HTMLElement | null) ||
        (preordersForm.closest(".modal") as HTMLElement | null)
      if (modalContent) {
        return modalContent
      }
    }

    await collinsWait(100)
  }
  throw new Error("Pre-order item modal did not appear")
}

function findLastLabeledInput(
  modal: HTMLElement,
  labelMatcher: (text: string) => boolean,
  type: "text" | "number"
): HTMLInputElement | null {
  const labels = Array.from(modal.querySelectorAll("label"))
  let lastInput: HTMLInputElement | null = null
  for (const label of labels) {
    const txt = (label.textContent || "").replace(/\s+/g, " ").trim()
    if (!txt || !labelMatcher(txt)) continue
    const input = label.nextElementSibling as HTMLInputElement | null
    if (!input) continue
    if (input.tagName !== "INPUT") continue
    if ((input as HTMLInputElement).type !== type) continue
    lastInput = input
  }
  return lastInput
}

function findFollowingInputsByPlaceholder(
  modal: HTMLElement,
  placeholder: string,
  type: "text" | "number",
  afterNode?: HTMLElement
): HTMLInputElement[] {
  const all = Array.from(modal.querySelectorAll(`input[type="${type}"][placeholder="${placeholder}"]`)) as HTMLInputElement[]
  if (!afterNode) return all
  return all.filter((input) => {
    try {
      const pos = afterNode.compareDocumentPosition(input)
      return !!(pos & Node.DOCUMENT_POSITION_FOLLOWING)
    } catch {
      return true
    }
  })
}

async function fillPreorderAdvancedSection(modal: HTMLElement, item: PreorderItem, progress?: PreorderProgressFn) {
  const advancedToggle = findElementByText(modal, "a", "Show advanced")
  if (advancedToggle) {
    progress?.("Expanding Advanced section…")
    collinsScrollIntoViewIfNeeded(advancedToggle)
    advancedToggle.click()
    await collinsWait(300)
  }

  const advancedRoot = modal

  if (typeof item.calories_kcals === "number") {
    const calInput = advancedRoot.querySelector('input[name="item_calories"]') as HTMLInputElement | null
    if (calInput) {
      calInput.value = String(item.calories_kcals)
      calInput.dispatchEvent(new Event("input", { bubbles: true }))
      calInput.dispatchEvent(new Event("change", { bubbles: true }))
    }
  }

  for (const tag of item.diet_tags || []) {
    const label = PREORDER_DIET_LABELS[tag]
    if (!label) continue
    const cb = findCheckboxByLabelText(advancedRoot, label)
    setCheckboxChecked(cb, true)
  }

  for (const allergen of item.allergens || []) {
    const label = PREORDER_ALLERGEN_LABELS[allergen]
    if (!label) continue
    const cb = findCheckboxByLabelText(advancedRoot, label)
    setCheckboxChecked(cb, true)
  }

  const groups = item.customisation_groups || []
  if (!groups.length) return

  const itemCustomisationHeading = findElementByText(advancedRoot, "*", "Item customisation")
  if (itemCustomisationHeading) {
    collinsScrollIntoViewIfNeeded(itemCustomisationHeading as HTMLElement)
  } else {
    collinsScrollIntoViewIfNeeded(advancedRoot)
  }

  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi]
    progress?.(`Adding customisation group ${gi + 1}: ${group.group_name}`)

    const addGroupLink =
      findElementByText(advancedRoot, "a", "Add a new customisation group") ||
      findElementByText(advancedRoot, "button", "Add a new customisation group")
    if (!addGroupLink) {
      console.warn("[Collins Preorders] Add group link not found")
      return
    }

    collinsScrollIntoViewIfNeeded(addGroupLink)
    addGroupLink.click()
    await collinsWait(400)

    // The most recently added configurableOption block
    const groupBlocks = Array.from(
      advancedRoot.querySelectorAll('[ng-repeat*="configurableOption in $ctrl.item.configurable_options"]')
    ) as HTMLElement[]
    const groupBlock = groupBlocks[groupBlocks.length - 1]
    if (!groupBlock) {
      console.warn("[Collins Preorders] Could not locate group container after adding group")
      continue
    }

    // Group name
    const groupNameInput = groupBlock.querySelector(
      'input[ng-model="configurableOption.label"]'
    ) as HTMLInputElement | null
    if (groupNameInput && group.group_name) {
      groupNameInput.value = group.group_name
      groupNameInput.dispatchEvent(new Event("input", { bubbles: true }))
      groupNameInput.dispatchEvent(new Event("change", { bubbles: true }))
    }

    if (group.description) {
      const descInput = groupBlock.querySelector(
        'input[ng-model="configurableOption.description"]'
      ) as HTMLInputElement | null
      if (descInput) {
        descInput.value = group.description
        descInput.dispatchEvent(new Event("input", { bubbles: true }))
        descInput.dispatchEvent(new Event("change", { bubbles: true }))
      }
    }

    if (group.quantity_rules) {
      const minInput = groupBlock.querySelector(
        'input[placeholder="Min"][ng-model="configurableOption.min"]'
      ) as HTMLInputElement | null
      const maxInput = groupBlock.querySelector(
        'input[placeholder="Max"][ng-model="configurableOption.max"]'
      ) as HTMLInputElement | null
      if (typeof group.quantity_rules.min === "number" && minInput) {
        minInput.value = String(group.quantity_rules.min)
        minInput.dispatchEvent(new Event("input", { bubbles: true }))
        minInput.dispatchEvent(new Event("change", { bubbles: true }))
      }
      if (typeof group.quantity_rules.max === "number" && maxInput) {
        maxInput.value = String(group.quantity_rules.max)
        maxInput.dispatchEvent(new Event("input", { bubbles: true }))
        maxInput.dispatchEvent(new Event("change", { bubbles: true }))
      }
    }

    const options = group.options || []
    if (!options.length) continue

    for (let oi = 0; oi < options.length; oi++) {
      const option = options[oi]
      progress?.(`Adding option ${oi + 1} in group ${gi + 1}: ${option.name}`)

      if (oi > 0) {
        const addOptionButton = groupBlock.querySelector(
          'button[ng-click*="addConfigurableOptionValue"]'
        ) as HTMLButtonElement | null
        if (addOptionButton) {
          collinsScrollIntoViewIfNeeded(addOptionButton)
          addOptionButton.click()
          await collinsWait(300)
        }
      }

      const optionRows = Array.from(
        groupBlock.querySelectorAll("tbody tr")
      ) as HTMLElement[]
      const optionRow = optionRows[oi] || optionRows[optionRows.length - 1]
      if (!optionRow) continue

      const optionPluInput = optionRow.querySelector(
        'input[placeholder="PLU"]'
      ) as HTMLInputElement | null
      const optionNameInput = optionRow.querySelector(
        'input[placeholder="Option name"]'
      ) as HTMLInputElement | null
      const priceChangeInput = optionRow.querySelector(
        'input[placeholder="0.00"]'
      ) as HTMLInputElement | null

      if (optionPluInput && option.plu) {
        optionPluInput.value = option.plu
        optionPluInput.dispatchEvent(new Event("input", { bubbles: true }))
        optionPluInput.dispatchEvent(new Event("change", { bubbles: true }))
      }

      if (optionNameInput) {
        optionNameInput.value = option.name
        optionNameInput.dispatchEvent(new Event("input", { bubbles: true }))
        optionNameInput.dispatchEvent(new Event("change", { bubbles: true }))
      }

      if (priceChangeInput && typeof option.price_change === "number") {
        priceChangeInput.value = option.price_change.toFixed(2)
        priceChangeInput.dispatchEvent(new Event("input", { bubbles: true }))
        priceChangeInput.dispatchEvent(new Event("change", { bubbles: true }))
      }

      const dietLink = findElementByText(optionRow, "a", "Diet suitability")
      if (dietLink && ((option.diet_tags && option.diet_tags.length) || (option.allergens && option.allergens.length) || typeof option.calories_kcals_delta === "number")) {
        collinsScrollIntoViewIfNeeded(dietLink)
        dietLink.click()
        await collinsWait(250)

        const dietPanelRoot = advancedRoot

        if (typeof option.calories_kcals_delta === "number") {
          const caloriesInput = dietPanelRoot.querySelector('input[placeholder="Calories"]') as HTMLInputElement | null
          if (caloriesInput) {
            caloriesInput.value = String(option.calories_kcals_delta)
            caloriesInput.dispatchEvent(new Event("input", { bubbles: true }))
            caloriesInput.dispatchEvent(new Event("change", { bubbles: true }))
          }
        }

        for (const tag of option.diet_tags || []) {
          const label = PREORDER_DIET_LABELS[tag]
          if (!label) continue
          const cb = findCheckboxByLabelText(dietPanelRoot as HTMLElement, label)
          setCheckboxChecked(cb, true)
        }

        for (const allergen of option.allergens || []) {
          const label = PREORDER_ALLERGEN_LABELS[allergen]
          if (!label) continue
          const cb = findCheckboxByLabelText(dietPanelRoot as HTMLElement, label)
          setCheckboxChecked(cb, true)
        }
      }
    }
  }
}

async function fillPreorderBasics(modal: HTMLElement, item: PreorderItem, progress?: PreorderProgressFn) {
  progress?.(`Filling basics for: ${item.name}`)

  const pluInput = modal.querySelector('input[placeholder="PLU"]') as HTMLInputElement | null
  if (pluInput && item.plu) {
    pluInput.value = item.plu
    pluInput.dispatchEvent(new Event("input", { bubbles: true }))
    pluInput.dispatchEvent(new Event("change", { bubbles: true }))
  }

  const nameInput = modal.querySelector('input[data-cy="orgPreordersItemName"]') as HTMLInputElement | null
  if (nameInput) {
    nameInput.value = item.name
    nameInput.dispatchEvent(new Event("input", { bubbles: true }))
    nameInput.dispatchEvent(new Event("change", { bubbles: true }))
  }

  const typeSelect = modal.querySelector('select[data-cy="preordersTypeDropDownMenu"]') as HTMLSelectElement | null
  if (typeSelect) {
    const val = mapPreorderTypeToSelectValue(item.type)
    typeSelect.value = val
    typeSelect.dispatchEvent(new Event("change", { bubbles: true }))
  }

  const priceInput = modal.querySelector('input[data-cy="preordersPriceInputField"]') as HTMLInputElement | null
  if (priceInput && item.price && typeof item.price.value === "number") {
    const value = item.price.value
    priceInput.value = value.toFixed(2)
    priceInput.dispatchEvent(new Event("input", { bubbles: true }))
    priceInput.dispatchEvent(new Event("change", { bubbles: true }))
  }

  const descEditor = modal.querySelector(
    'div[role="textbox"][contenteditable="true"][aria-label="rdw-editor"]'
  ) as HTMLElement | null
  if (descEditor && item.description) {
    descEditor.innerHTML = item.description
    descEditor.dispatchEvent(new Event("input", { bubbles: true }))
    descEditor.dispatchEvent(new Event("keyup", { bubbles: true }))
    descEditor.dispatchEvent(new Event("change", { bubbles: true }))
  }
}

async function saveAndClosePreorderModal(modal: HTMLElement, progress?: PreorderProgressFn) {
  progress?.("Saving item…")
  const buttons = Array.from(modal.querySelectorAll("button")) as HTMLButtonElement[]
  let saveButton: HTMLButtonElement | null = null

  for (const btn of buttons) {
    const txt = (btn.textContent || "").replace(/\s+/g, " ").trim().toLowerCase()
    if (txt === "save" || txt.includes("save")) {
      saveButton = btn
      break
    }
  }

  if (!saveButton && buttons.length >= 2) {
    saveButton = buttons[1]
  }

  if (!saveButton) {
    throw new Error('Could not find "Save" button in modal')
  }

  collinsScrollIntoViewIfNeeded(saveButton)
  saveButton.click()

  const start = Date.now()
  const timeoutMs = 15000
  while (Date.now() - start < timeoutMs) {
    if (!document.body.contains(modal) || modal.getAttribute("aria-hidden") === "true") {
      await collinsWait(300)
      return
    }
    await collinsWait(150)
  }
  progress?.("Modal did not fully close, continuing…")
}

async function runCollinsPreordersAutomation(rawJsonText: string, opts: { progress?: PreorderProgressFn } = {}) {
  const progress = opts.progress

  if (!isCollinsPreorderSettingsPage()) {
    throw new Error("Not on Collins Pre-order settings page")
  }

  let parsed: PreorderMenuJson
  try {
    parsed = JSON.parse(rawJsonText)
  } catch (e) {
    throw new Error("Pre-order JSON is not valid JSON")
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as any).items)) {
    throw new Error('Pre-order JSON must be an object with an "items" array')
  }

  const items = (parsed.items || []).filter((it) => it && typeof it.name === "string" && it.name.trim())
  if (!items.length) {
    throw new Error("Pre-order JSON contains no valid items")
  }

  progress?.(`Starting Collins pre-orders automation for ${items.length} item(s)…`)

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    progress?.(`Item ${i + 1} of ${items.length}: ${item.name}`)

    const modal = await openPreorderModal(progress)
    await fillPreorderBasics(modal, item, progress)
    await fillPreorderAdvancedSection(modal, item, progress)
    await saveAndClosePreorderModal(modal, progress)
    await collinsWait(800)
  }

  progress?.("✅ Collins pre-orders automation complete.")
}

// ============ Collins Pre-orders Menu Builder (menus/sections) ============

interface PreorderMenuSectionDef {
  name: string
  items: string[]
}

interface PreorderMenuDef {
  name: string
  description?: string
  plu?: string
  fixed_price?: boolean
  sections: PreorderMenuSectionDef[]
}

interface PreorderMenusJson {
  menus: PreorderMenuDef[]
}

function findExpandedPreorderMenuPanel(): HTMLElement | null {
  return document.querySelector('div[aria-expanded="true"]') as HTMLElement | null
}

function normalizeWhitespace(text: string): string {
  return (text || "").replace(/\s+/g, " ").trim()
}

async function collinsAddItemToCurrentMenu(itemName: string, progress?: PreorderProgressFn): Promise<void> {
  const expanded = findExpandedPreorderMenuPanel()
  if (!expanded) throw new Error("No expanded pre-order menu panel found")

  const input = expanded.querySelector('input[placeholder="Add an item"]') as HTMLInputElement | null
  if (!input) throw new Error('Could not find "Add an item" input')

  input.focus()
  input.value = ""
  input.dispatchEvent(new Event("input", { bubbles: true }))

  input.value = itemName
  input.dispatchEvent(new Event("input", { bubbles: true }))

  // Wait for dropdown listbox to appear
  const start = Date.now()
  const timeoutMs = 8000
  let optionsRoot: HTMLElement | null = null
  while (Date.now() - start < timeoutMs) {
    const list = document.querySelector('ul[role="listbox"]') as HTMLElement | null
    if (list && list.querySelector('li[role="option"] a')) {
      optionsRoot = list
      break
    }
    await collinsWait(120)
  }
  if (!optionsRoot) {
    throw new Error(`Menu option list did not appear for "${itemName}"`)
  }

  const anchors = Array.from(
    optionsRoot.querySelectorAll('li[role="option"] a'),
  ) as HTMLElement[]
  const targetNorm = normalizeWhitespace(itemName)
  const matches: HTMLElement[] = []
  for (const a of anchors) {
    const txt = normalizeWhitespace(a.innerText || a.textContent || "")
    if (txt === targetNorm) matches.push(a)
  }
  if (!matches.length) {
    throw new Error(`Menu option not found: "${itemName}"`)
  }

  const toClick = matches[matches.length - 1]
  const clickTarget = (toClick.closest("li[role='option']") as HTMLElement | null) || toClick
  collinsScrollIntoViewIfNeeded(clickTarget)

  // Primary strategy: let the browser synthesize the full click sequence
  // and then wait for the dropdown to disappear.
  ;(toClick as HTMLElement).click()

  const dropdownStart = Date.now()
  const dropdownTimeoutMs = 1200
  while (Date.now() - dropdownStart < dropdownTimeoutMs) {
    const stillOpen = document.querySelector('ul[role="listbox"] li[role="option"] a')
    if (!stillOpen) break
    await collinsWait(80)
  }

  // Fallback: if the listbox is STILL open and the input is focused,
  // send an Enter keypress to commit the currently highlighted option.
  try {
    const active = document.activeElement as HTMLElement | null
    const listStillOpen = !!document.querySelector('ul[role="listbox"] li[role="option"] a')
    if (listStillOpen && active === input) {
      const keyDown = new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        which: 13,
        keyCode: 13,
        bubbles: true,
        cancelable: true,
      })
      const keyUp = new KeyboardEvent("keyup", {
        key: "Enter",
        code: "Enter",
        which: 13,
        keyCode: 13,
        bubbles: true,
        cancelable: true,
      })
      input.dispatchEvent(keyDown)
      input.dispatchEvent(keyUp)
    }
  } catch {
    // ignore
  }

  await collinsWait(200)
  progress?.(`Added item to menu: ${itemName}`)
}

async function runCollinsPreorderMenusAutomation(
  rawJsonText: string,
  opts: { progress?: PreorderProgressFn } = {},
): Promise<void> {
  const progress = opts.progress

  if (!isCollinsPreorderSettingsPage()) {
    throw new Error("Not on Collins Pre-order settings page")
  }

  let parsed: PreorderMenusJson
  try {
    parsed = JSON.parse(rawJsonText)
  } catch (e) {
    throw new Error("Pre-order menus JSON is not valid JSON")
  }

  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.menus)) {
    throw new Error('Pre-order menus JSON must be an object with a "menus" array')
  }

  const menus = (parsed.menus || []).filter((m) => m && typeof m.name === "string" && m.name.trim())
  if (!menus.length) throw new Error("Pre-order menus JSON contains no valid menus")

  progress?.(`Starting menus automation for ${menus.length} menu(s)…`)

  for (let mi = 0; mi < menus.length; mi++) {
    const menu = menus[mi]
    progress?.(`Creating menu ${mi + 1} of ${menus.length}: ${menu.name}`)

    const addMenuBtn = findElementByText(document.body, "button", "Add another menu") as HTMLButtonElement | null
    if (!addMenuBtn) {
      throw new Error('Could not find "Add another menu" button')
    }
    collinsScrollIntoViewIfNeeded(addMenuBtn)
    addMenuBtn.click()

    await collinsWait(500)
    const panel = findExpandedPreorderMenuPanel()
    if (!panel) {
      throw new Error("Failed to locate newly added menu panel")
    }

    // Menu name – first text input inside expanded panel
    const allTextInputs = Array.from(
      panel.querySelectorAll('input[type="text"]'),
    ) as HTMLInputElement[]
    const menuNameInput = allTextInputs[0] || null
    if (menuNameInput) {
      menuNameInput.value = menu.name
      menuNameInput.dispatchEvent(new Event("input", { bubbles: true }))
      menuNameInput.dispatchEvent(new Event("change", { bubbles: true }))
    }

    // Description rich text
    if (menu.description) {
      const descEditor = panel.querySelector(
        'div[aria-label="rdw-editor"][contenteditable="true"][role="textbox"]',
      ) as HTMLElement | null
      if (descEditor) {
        descEditor.innerHTML = menu.description
        descEditor.dispatchEvent(new Event("input", { bubbles: true }))
        descEditor.dispatchEvent(new Event("keyup", { bubbles: true }))
        descEditor.dispatchEvent(new Event("change", { bubbles: true }))
      }
    }

    // PLU
    if (menu.plu) {
      const pluLabel = findElementByText(panel, "label", "PLU")
      if (pluLabel && pluLabel.nextElementSibling) {
        const pluInput = pluLabel.nextElementSibling.querySelector('input[type="text"]') as HTMLInputElement | null
        if (pluInput) {
          pluInput.value = menu.plu
          pluInput.dispatchEvent(new Event("input", { bubbles: true }))
          pluInput.dispatchEvent(new Event("change", { bubbles: true }))
        }
      }
    }

    // Fixed price checkbox
    if (typeof menu.fixed_price === "boolean") {
      const fixedCb = findCheckboxByLabelText(panel, "Fixed price")
      setCheckboxChecked(fixedCb, menu.fixed_price)
    }

    const sections = menu.sections || []
    for (let si = 0; si < sections.length; si++) {
      const section = sections[si]
      if (!section || !section.name || !Array.isArray(section.items) || !section.items.length) continue

      progress?.(`Menu "${menu.name}": adding section ${si + 1} – ${section.name}`)

      const addSectionBtn = findElementByText(panel, "button", "Add section") as HTMLButtonElement | null
      if (!addSectionBtn) {
        throw new Error('Could not find "Add section" button')
      }
      collinsScrollIntoViewIfNeeded(addSectionBtn)
      addSectionBtn.click()
      await collinsWait(400)

      // Newly added section row: last text input that is not menu name or PLU, before any typeahead input
      const panelTextInputs = Array.from(
        panel.querySelectorAll('input[type="text"]'),
      ) as HTMLInputElement[]

      const pluLabel = findElementByText(panel, "label", "PLU")
      const pluInput =
        (pluLabel && (pluLabel.nextElementSibling?.querySelector('input[type="text"]') as HTMLInputElement | null)) ||
        null

      const sectionCandidates = panelTextInputs.filter(
        (inp) => inp !== menuNameInput && inp !== pluInput && inp.getAttribute("placeholder") !== "Add an item",
      )
      const sectionInput = sectionCandidates[sectionCandidates.length - 1] || null
      if (sectionInput) {
        sectionInput.value = section.name
        sectionInput.dispatchEvent(new Event("input", { bubbles: true }))
        sectionInput.dispatchEvent(new Event("change", { bubbles: true }))
      }

      // Add items to this menu (current expanded context)
      for (let ii = 0; ii < section.items.length; ii++) {
        const itemName = section.items[ii]
        if (!itemName || typeof itemName !== "string") continue
        progress?.(`Menu "${menu.name}" / "${section.name}": adding item ${ii + 1} – ${itemName}`)
        await collinsAddItemToCurrentMenu(itemName, progress)
      }
    }
  }

  // Global save button on page
  const saveBtn = findElementByText(document.body, "button", "Save") as HTMLButtonElement | null
  if (saveBtn) {
    progress?.("Saving pre-order menus…")
    collinsScrollIntoViewIfNeeded(saveBtn)
    saveBtn.click()
    await collinsWait(800)
  }

  progress?.("✅ Collins pre-order menus automation complete.")
}

// ============ PropCom Helper Functions (inlined for content script) ============

interface PropcomMenuListItem {
  id: string
  name: string
  href: string
}

interface PropcomMenuUpdateItem {
  name: string
  description?: string
  pricing?: {
    field_1?: string
    field_2?: string
    field_3?: string
  }
}

interface PropcomMenuUpdateJson {
  menu_name?: string
  category_descriptions?: Record<string, string>
  [category: string]: any
}

function isPropcomMenusListPage(): boolean {
  if (window.location.hostname !== 'my.propcom.co.uk') return false
  const path = window.location.pathname.replace(/\/+$/, '')
  return path === '/admin/menus'
}

function isPropcomMenuEditPage(): boolean {
  return Boolean(
    document.querySelector('form.itemised-top-form') ||
    document.querySelector('div.js-itemised-category') ||
    document.querySelector('a.js-add-category')
  )
}

function getMenusFromListPage(): PropcomMenuListItem[] {
  const rows = Array.from(document.querySelectorAll('tr.datagrid-item')) as HTMLElement[]
  const out: PropcomMenuListItem[] = []
  for (const row of rows) {
    const editHref = row.getAttribute('data-edit-href') || ''
    const cells = Array.from(row.querySelectorAll('td.js-edit-on-click')) as HTMLElement[]
    if (cells.length < 2 || !editHref) continue
    const id = (cells[0].textContent || '').trim()
    const name = (cells[1].textContent || '').trim()
    if (!id || !name) continue
    const href = editHref.startsWith('/') ? `${window.location.origin}${editHref}` : editHref
    out.push({ id, name, href })
  }
  return out
}

// PropCom automation helper functions
function propcomSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function propcomSetInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  try {
    el.removeAttribute('readonly')
    ;(el as any).readOnly = false
  } catch { /* ignore */ }
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

function propcomClick(el: Element | null) {
  if (!el) throw new Error('Expected element but got null')
  ;(el as HTMLElement).click()
}

function propcomClickUserLike(el: Element | null) {
  if (!el) throw new Error('Expected element but got null')
  const target = el as HTMLElement
  try { target.scrollIntoView({ block: 'center', inline: 'center' }) } catch { /* ignore */ }
  const evt = (type: string) => new MouseEvent(type, { bubbles: true, cancelable: true, view: window })
  try { target.dispatchEvent(evt('pointerdown')) } catch { /* ignore */ }
  target.dispatchEvent(evt('mousedown'))
  target.dispatchEvent(evt('mouseup'))
  target.dispatchEvent(evt('click'))
  try { target.click() } catch { /* ignore */ }
}

async function propcomWaitFor(
  predicate: () => boolean,
  { timeoutMs = 15000, intervalMs = 100 }: { timeoutMs?: number; intervalMs?: number } = {}
) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await propcomSleep(intervalMs)
  }
  throw new Error('Timed out waiting for condition')
}

async function propcomOpenBootstrapDropdown(toggleEl: HTMLElement, { timeoutMs = 800 }: { timeoutMs?: number } = {}) {
  const group = toggleEl.closest('.btn-group') as HTMLElement | null
  if (!group) return
  propcomClickUserLike(toggleEl)
  await propcomSleep(60)
  if (group.classList.contains('open')) return
  try {
    const jq = (window as any).jQuery as any
    if (typeof jq === 'function') {
      jq(toggleEl).trigger('click')
      await propcomSleep(60)
      if (group.classList.contains('open')) return
    }
  } catch { /* ignore */ }
  try { group.classList.add('open') } catch { /* ignore */ }
}

function propcomForceCloseModal(modal: HTMLElement | null) {
  if (modal) {
    const closeBtn = modal.querySelector('.modal-header a.close') as HTMLElement | null ||
                     modal.querySelector("[data-dismiss='modal']") as HTMLElement | null
    try { if (closeBtn) closeBtn.click() } catch { /* ignore */ }
    try {
      const jq = (window as any).jQuery as any
      if (typeof jq === 'function') jq(modal).modal('hide')
    } catch { /* ignore */ }
    try {
      modal.classList.remove('in')
      modal.setAttribute('aria-hidden', 'true')
      ;(modal as any).style.display = 'none'
    } catch { /* ignore */ }
  }
  try {
    document.querySelectorAll('.modal-backdrop').forEach(b => {
      (b as HTMLElement).classList.remove('in')
      ;(b as any).style.display = 'none'
      try { b.remove() } catch { /* ignore */ }
    })
  } catch { /* ignore */ }
  try {
    document.body.classList.remove('modal-open')
    ;(document.body.style as any).paddingRight = ''
  } catch { /* ignore */ }
}

async function propcomConfirmDeleteModal(
  successPredicate: () => boolean,
  progress?: (msg: string) => void
): Promise<void> {
  progress?.('Confirming delete modal…')
  let modal: HTMLElement | null = null
  await propcomWaitFor(() => {
    const m = document.querySelector('form#ajax-modal') as HTMLElement | null
    if (!m || !document.body.classList.contains('modal-open')) return false
    if (m.getAttribute('aria-hidden') === 'true' || !m.classList.contains('in')) return false
    const cs = window.getComputedStyle(m)
    if (cs.display === 'none' || cs.visibility === 'hidden') return false
    modal = m
    return true
  }, { timeoutMs: 30000, intervalMs: 150 })

  if (!modal) throw new Error('Modal not found')

  const modalEl = modal as HTMLElement

  const checkboxes = Array.from(modalEl.querySelectorAll("input[type='checkbox']")) as HTMLInputElement[]
  for (const cb of checkboxes) {
    if (!cb.disabled && !cb.checked) {
      try { cb.click() } catch { /* ignore */ }
      cb.checked = true
      cb.dispatchEvent(new Event('change', { bubbles: true }))
    }
  }

  const confirmBtn = modalEl.querySelector("input[name='submit'][value='Confirm']") as HTMLElement | null ||
                     modalEl.querySelector("button[type='submit']") as HTMLElement | null ||
                     modalEl.querySelector('.btn-primary') as HTMLElement | null
  if (!confirmBtn) throw new Error('No confirm button found')
  propcomClickUserLike(confirmBtn)

  const isDismissed = () => {
    if (!document.body.classList.contains('modal-open')) return true
    if (!modalEl) return true
    if (modalEl.getAttribute('aria-hidden') === 'true' || !modalEl.classList.contains('in')) return true
    return false
  }

  const loopStart = performance.now()
  while (performance.now() - loopStart < 45000) {
    if (successPredicate()) {
      propcomForceCloseModal(modal)
      return
    }
    if (isDismissed()) return
    await propcomSleep(200)
  }
  throw new Error('Delete modal did not dismiss')
}

async function propcomDeleteCategory(catId: string, progress?: (msg: string) => void) {
  const catEl = document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null
  if (!catEl) return
  progress?.(`Deleting category (id: ${catId})…`)
  const toggle = catEl.querySelector('.category-control .dropdown-toggle') as HTMLElement | null
  if (toggle) await propcomOpenBootstrapDropdown(toggle)
  const deleteLink = catEl.querySelector('.category-control a.js-delete-category') as HTMLElement | null
  if (deleteLink) propcomClickUserLike(deleteLink)
  await propcomSleep(120)
  await propcomConfirmDeleteModal(
    () => !document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`),
    progress
  )
  await propcomSleep(350)
}

async function propcomDeleteItemRow(rowEl: HTMLElement, progress?: (msg: string) => void) {
  progress?.('Deleting item row…')
  const toggle = rowEl.querySelector('.btn-group .dropdown-toggle') as HTMLElement | null
  if (toggle) await propcomOpenBootstrapDropdown(toggle)
  const deleteLink = rowEl.querySelector('.btn-group a.js-delete-row') as HTMLElement | null
  if (deleteLink) propcomClickUserLike(deleteLink)
  await propcomSleep(120)
  await propcomConfirmDeleteModal(() => !document.body.contains(rowEl), progress)
  await propcomSleep(350)
}

async function propcomCreateCategory(catName: string, catDescription: string, progress?: (msg: string) => void): Promise<string> {
  progress?.(`Creating category: ${catName}`)
  const before = document.querySelectorAll('div.js-itemised-category').length
  propcomClick(document.querySelector('a.js-add-category'))
  await propcomWaitFor(() => document.querySelectorAll('div.js-itemised-category').length > before, { timeoutMs: 15000 })
  const newCat = Array.from(document.querySelectorAll('div.js-itemised-category')).at(-1) as HTMLElement | undefined
  if (!newCat) throw new Error('Failed to create category')
  const newCatId = newCat.getAttribute('data-cat-id') || ''
  if (!newCatId) throw new Error('New category missing id')
  const nameInput = newCat.querySelector(`input[name='category[${newCatId}][name]']`) as HTMLInputElement | null
  if (nameInput) propcomSetInputValue(nameInput, catName)
  if (catDescription) {
    const desc = newCat.querySelector(`textarea[name='category[${newCatId}][description]']`) as HTMLTextAreaElement | null
    if (desc) propcomSetInputValue(desc, catDescription)
  }
  await propcomSleep(400)
  return newCatId
}

function propcomGetCategoryItemRows(catEl: HTMLElement): HTMLElement[] {
  return Array.from(catEl.querySelectorAll('table tbody tr.js-itemised-row'))
}

function propcomClearRowInputs(rowEl: HTMLElement) {
  const nameInput = rowEl.querySelector("input[name*='[name]']") as HTMLInputElement | null
  if (nameInput) propcomSetInputValue(nameInput, '')
  const desc = rowEl.querySelector("textarea[name*='[description]']") as HTMLTextAreaElement | null
  if (desc) propcomSetInputValue(desc, '')
  const priceInputs = Array.from(rowEl.querySelectorAll("input[name*='[cells]']")) as HTMLInputElement[]
  for (const p of priceInputs) propcomSetInputValue(p, '')
}

async function propcomEnsureAtLeastOneRow(catId: string) {
  const catEl = document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null
  if (!catEl) return
  const rows = propcomGetCategoryItemRows(catEl)
  if (rows.length > 0) return
  const add = catEl.querySelector('a.js-add-row') as HTMLElement | null
  if (add) {
    propcomClickUserLike(add)
    await propcomWaitFor(() => propcomGetCategoryItemRows(catEl).length > 0, { timeoutMs: 8000 })
  }
}

async function propcomClearCategoryItems(catId: string, progress?: (msg: string) => void) {
  const catEl = document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null
  if (!catEl) return
  progress?.(`Clearing items in category…`)
  await propcomEnsureAtLeastOneRow(catId)
  let rows = propcomGetCategoryItemRows(catEl)
  for (let i = rows.length - 1; i >= 1; i--) {
    await propcomDeleteItemRow(rows[i], progress)
    await propcomSleep(80)
  }
  rows = propcomGetCategoryItemRows(catEl)
  if (rows[0]) propcomClearRowInputs(rows[0])
}

async function propcomFillCategoryItems(catId: string, items: PropcomMenuUpdateItem[], progress?: (msg: string) => void) {
  const catEl = document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null
  if (!catEl) return
  await propcomEnsureAtLeastOneRow(catId)
  for (let i = 0; i < items.length; i++) {
    let rows = propcomGetCategoryItemRows(catEl)
    if (rows.length <= i) {
      const add = catEl.querySelector('a.js-add-row') as HTMLElement | null
      if (add) {
        propcomClickUserLike(add)
        await propcomWaitFor(() => propcomGetCategoryItemRows(catEl).length > i, { timeoutMs: 12000 })
        await propcomSleep(120)
      }
    }
    rows = propcomGetCategoryItemRows(catEl)
    const row = rows[i]
    const item = items[i]
    if (!row) continue
    progress?.(`Adding item: ${item.name}`)
    const nameInput = row.querySelector("input[name*='[name]']") as HTMLInputElement | null
    if (nameInput) propcomSetInputValue(nameInput, item.name || '')
    const desc = row.querySelector("textarea[name*='[description]']") as HTMLTextAreaElement | null
    if (desc) propcomSetInputValue(desc, item.description || '')
    const priceInputs = Array.from(row.querySelectorAll("input[name*='[cells]']")) as HTMLInputElement[]
    const pricing = item.pricing || {}
    if (priceInputs[0]) propcomSetInputValue(priceInputs[0], pricing.field_1 || '')
    if (priceInputs[1]) propcomSetInputValue(priceInputs[1], pricing.field_2 || '')
    if (priceInputs[2]) propcomSetInputValue(priceInputs[2], pricing.field_3 || '')
    await propcomSleep(120)
  }
  const finalRows = propcomGetCategoryItemRows(catEl)
  for (let i = items.length; i < finalRows.length; i++) {
    propcomClearRowInputs(finalRows[i])
  }
}

async function runPropcomMenuAutomation(
  rawJsonText: string,
  opts: { progress?: (msg: string) => void; dryRunNoSave?: boolean } = {}
) {
  const progress = opts.progress
  const dryRunNoSave = Boolean(opts.dryRunNoSave)
  
  // Parse and validate JSON
  const parsed = JSON.parse(rawJsonText)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Menu JSON must be an object')
  }
  const keys = Object.keys(parsed)
  const categoryKeys = keys.filter((k) => k !== 'menu_name' && k !== 'category_descriptions')
  if (categoryKeys.length === 0) {
    throw new Error('Menu JSON must contain at least one category')
  }
  
  if (!isPropcomMenuEditPage()) throw new Error('Not on a PropCom menu edit page')
  
  progress?.('Starting menu automation…')
  console.log('[PropCom] Starting automation', { dryRunNoSave })

  // Lock scroll
  const scrollY = window.scrollY
  document.documentElement.style.overflow = 'hidden'
  document.body.style.overflow = 'hidden'
  document.body.style.position = 'fixed'
  document.body.style.top = `-${scrollY}px`
  document.body.style.width = '100%'

  try {
    // Menu name (optional)
    if (typeof parsed.menu_name === 'string' && parsed.menu_name.trim()) {
      const menuNameInput = document.querySelector("input[name='name']") as HTMLInputElement | null
      if (menuNameInput) {
        progress?.(`Setting menu name: ${parsed.menu_name}`)
        propcomSetInputValue(menuNameInput, parsed.menu_name.trim())
        await propcomSleep(120)
      }
    }

    // Phase 1: Purge categories
    progress?.('Phase 1: Purging existing categories…')
    const existingCats = Array.from(document.querySelectorAll('div.js-itemised-category')) as HTMLElement[]
    console.log('[PropCom] Found', existingCats.length, 'existing categories')

    // Create new base category
    progress?.('Creating empty base category…')
    const baseId = await propcomCreateCategory('', '', progress)
    await propcomEnsureAtLeastOneRow(baseId)
    const baseRows = propcomGetCategoryItemRows(
      document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(baseId)}']`) as HTMLElement
    )
    if (baseRows[0]) propcomClearRowInputs(baseRows[0])

    // Delete all other categories
    const afterCreate = Array.from(document.querySelectorAll('div.js-itemised-category')) as HTMLElement[]
    for (const catEl of afterCreate) {
      const catId = catEl.getAttribute('data-cat-id') || ''
      if (catId && catId !== baseId) {
        await propcomDeleteCategory(catId, progress)
      }
    }

    // Phase 2: Add categories and items
    progress?.('Phase 2: Adding categories and items…')
    const catDescriptions = (parsed.category_descriptions || {}) as Record<string, string>
    
    for (let idx = 0; idx < categoryKeys.length; idx++) {
      const jsonCat = categoryKeys[idx]
      progress?.(`Processing category: ${jsonCat}`)
      const itemsList = parsed[jsonCat] as PropcomMenuUpdateItem[]
      let catId: string

      if (idx === 0) {
        // Reuse base category
        catId = baseId
      } else {
        catId = await propcomCreateCategory(jsonCat, catDescriptions[jsonCat] || '', progress)
      }

      // Set category name/description
      const catEl = document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null
      if (catEl) {
        const nameInput = catEl.querySelector(`input[name='category[${catId}][name]']`) as HTMLInputElement | null
        if (nameInput) propcomSetInputValue(nameInput, jsonCat)
        if (catDescriptions[jsonCat]) {
          const desc = catEl.querySelector(`textarea[name='category[${catId}][description]']`) as HTMLTextAreaElement | null
          if (desc) propcomSetInputValue(desc, catDescriptions[jsonCat])
        }
      }

      // Clear and fill items
      await propcomClearCategoryItems(catId, progress)
      const normalizedItems = (itemsList || []).filter((it) => it?.name)
      await propcomFillCategoryItems(catId, normalizedItems, progress)
    }

    if (dryRunNoSave) {
      progress?.('✅ Draft complete (NOT saved). Review changes, then click Save manually.')
      return
    }

    // Save
    progress?.('Saving menu…')
    const saveBtn = document.querySelector("button[name='save']") as HTMLElement | null ||
                    document.querySelector("input[name='save']") as HTMLElement | null ||
                    document.querySelector("form .btn-primary") as HTMLElement | null
    if (saveBtn) {
      saveBtn.click()
      await propcomSleep(1000)
    }
    
    progress?.('✅ Menu automation complete.')
  } finally {
    // Unlock scroll
    document.documentElement.style.overflow = ''
    document.body.style.overflow = ''
    document.body.style.position = ''
    document.body.style.top = ''
    document.body.style.width = ''
    window.scrollTo(0, scrollY)
    console.log('[PropCom] Automation finished')
  }
}

// ============ Messages Helper Functions (inlined for content script) ============

interface MessageData {
  id: string
  sender: string
  subject: string
  date: string
  body: string
  indexText: string
}

interface DumpResult {
  ok: boolean
  messages?: MessageData[]
  error?: string
}

function messagesSleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

async function messagesWaitFor<T>(
  fn: () => T | null,
  { timeout = 8000, interval = 100 } = {}
): Promise<T | null> {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const v = fn()
    if (v) return v
    await messagesSleep(interval)
  }
  return null
}

function findMessagesRoot(): HTMLElement | null {
  const selectors = [
    '[ng-controller="MessagesSectionController"]',
    '[data-section="messages"]',
    '.messages-section',
    '.booking-messages',
    '#messages-section',
    'table.messages-table',
  ]
  
  for (const selector of selectors) {
    const el = document.querySelector(selector) as HTMLElement | null
    if (el) {
      if (el.tagName === 'TABLE') return el.parentElement as HTMLElement | null
      return el
    }
  }
  
  const allElements = document.querySelectorAll('h1, h2, h3, h4, h5, h6, .section-title, .panel-title')
  for (const el of Array.from(allElements)) {
    const text = (el.textContent || '').toLowerCase()
    if (text.includes('message history') || text.includes('messages')) {
      const parent = el.closest('section, .panel, .card, .section, [class*="message"]') as HTMLElement | null
      if (parent) return parent
      return el.parentElement as HTMLElement | null
    }
  }
  
  return null
}

function findMessageHistoryTable(): HTMLElement | null {
  const root = findMessagesRoot()
  if (root) {
    const table = root.querySelector('table.messages-table, table[class*="message"], table') as HTMLElement | null
    if (table) return table
  }
  
  const selectors = [
    'table.messages-table',
    'table[class*="message"]',
    '[class*="message"] table',
    '.messages-section table',
  ]
  
  for (const selector of selectors) {
    const table = document.querySelector(selector) as HTMLElement | null
    if (table) return table
  }
  
  return null
}

function getMessageRows(table: HTMLElement): HTMLElement[] {
  let rows = Array.from(table.querySelectorAll('tr[ng-repeat="message in bookingMessages"]')) as HTMLElement[]
  if (rows.length > 0) return rows
  
  const selectors = [
    'tr[ng-repeat*="message"]',
    'tr[data-message-id]',
    'tr.message-row',
    'tbody tr',
  ]
  
  for (const selector of selectors) {
    rows = Array.from(table.querySelectorAll(selector)) as HTMLElement[]
    rows = rows.filter(row => !row.closest('thead') && row.querySelectorAll('td').length > 0)
    if (rows.length > 0) return rows
  }
  
  return []
}

function parseMessageRowMeta(row: HTMLElement): { sender: string; subject: string; date: string; raw: string } {
  const sender = (row.querySelector('.col-sm-6') as HTMLElement)?.innerText?.trim() || ''
  const subject = (row.querySelector('.col-sm-15') as HTMLElement)?.innerText?.replace(/\s+/g, ' ').trim() || ''
  const date = (row.querySelector('.message-date') as HTMLElement)?.innerText?.trim() || ''
  const raw = (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim()
  return { sender, subject, date, raw }
}

function getExpandedBlock(row: HTMLElement): HTMLElement | null {
  return row.querySelector('.message-expanded') as HTMLElement | null
}

function getExpandedIframe(row: HTMLElement): HTMLIFrameElement | null {
  return row.querySelector('iframe.email-preview-frame') as HTMLIFrameElement | null
}

function iframeText(iframe: HTMLIFrameElement | null): string {
  if (!iframe) return ''
  try {
    const doc = iframe.contentDocument
    const txt = doc?.body?.innerText || doc?.documentElement?.innerText || ''
    return (txt || '').replace(/\n{3,}/g, '\n\n').trim()
  } catch {
    const srcdoc = iframe.getAttribute('srcdoc') || ''
    if (!srcdoc) return ''
    const div = document.createElement('div')
    div.innerHTML = srcdoc
    return (div.innerText || '').replace(/\n{3,}/g, '\n\n').trim()
  }
}

function rowIsExpanded(row: HTMLElement): boolean {
  return !!getExpandedBlock(row)
}

async function expandAndExtractEmailBody(row: HTMLElement): Promise<string> {
  const heading = row.querySelector('.message-heading') as HTMLElement | null
  ;(heading || row).click()

  const expanded = await messagesWaitFor(() => getExpandedBlock(row), { timeout: 3500, interval: 80 })
  if (!expanded) return ''

  const body = await messagesWaitFor(
    () => {
      const iframe = getExpandedIframe(row)
      const txt = iframeText(iframe)
      if (!txt || txt.length < 20) return null
      return txt
    },
    { timeout: 4000, interval: 120 }
  )

  return body || ''
}

async function dumpCurrentMessagesPage(table: HTMLElement): Promise<MessageData[]> {
  const rows = getMessageRows(table)
  const results: MessageData[] = []

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    const meta = parseMessageRowMeta(row)
    let body = ''
    try {
      body = await expandAndExtractEmailBody(row)
      // Collapse the row after extracting content
      if (rowIsExpanded(row)) {
        const heading = row.querySelector('.message-heading') as HTMLElement | null
        ;(heading || row).click()
        await messagesSleep(100)
      }
    } catch (e) {
      console.warn(`[MessagesHelper] failed to expand row`, i, e)
    }

    results.push({
      id: String(i),
      indexText: meta.subject || meta.raw || `Message ${i + 1}`,
      sender: meta.sender,
      subject: meta.subject,
      date: meta.date,
      body: (body || '').trim(),
    })
  }

  return results
}

function dedupeMessages(msgs: MessageData[]): MessageData[] {
  const seen = new Set<string>()
  return msgs.filter((m) => {
    const key = `${(m.subject || '').trim()}|${(m.date || '').trim()}|${(m.sender || '').trim()}`.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

async function dumpAllMessages(onProgress?: (status: string) => void): Promise<DumpResult> {
  console.log(`[MessagesHelper] dumpAllMessages invoked for`, location.href)

  const startTable = await messagesWaitFor(findMessageHistoryTable, { timeout: 8000, interval: 200 })
  if (!startTable) {
    return { ok: false, error: "Couldn't find Message history table." }
  }

  const startRows = getMessageRows(startTable)
  if (!startRows.length) {
    return { ok: false, error: 'No rows found in message history table.' }
  }

  const all: MessageData[] = []

  try {
    onProgress?.('Dumping messages...')
    all.push(...(await dumpCurrentMessagesPage(findMessageHistoryTable()!)))

    const unique = dedupeMessages(all)
    return { ok: true, messages: unique }
  } catch (error) {
    console.error('[MessagesHelper] Error:', error)
    return { ok: false, error: error instanceof Error ? error.message : 'Unknown error' }
  }
}

function hasMessagesSection(): boolean {
  if (findMessagesRoot() !== null) return true
  
  const pathname = window.location.pathname
  if (pathname.includes('/bookings/')) {
    const pageText = document.body?.textContent || ''
    if (pageText.toLowerCase().includes('message history')) return true
    
    const tabs = document.querySelectorAll('[role="tab"], .nav-tab, .tab, [class*="tab"]')
    for (const tab of Array.from(tabs)) {
      const text = (tab.textContent || '').toLowerCase()
      if (text.includes('message')) return true
    }
  }
  
  return false
}

function hasVisibleMessages(): boolean {
  const table = findMessageHistoryTable()
  if (!table) return false
  
  const rows = getMessageRows(table)
  if (rows.length > 0) return true
  
  const anyRows = table.querySelectorAll('tr')
  return anyRows.length > 1
}

// Get booking details from the compose email section
function getBookingDetailsFromPage(): { customerName: string; bookingDetails: string; venueName: string } | null {
  try {
    // Get customer name from "To:" field
    const toField = document.querySelector('[ng-if="::!userIsInternal"] .col-sm-18 span') as HTMLElement
    const customerName = toField?.textContent?.replace(/<.*>/, '').trim() || ''
    
    // Get booking details
    const bookingDetailsEl = document.querySelector('.new-email tr:last-of-type .col-sm-10') as HTMLElement
    const bookingDetails = bookingDetailsEl?.textContent?.trim() || ''
    
    // Get venue name from "From:" field
    const fromField = document.querySelector('.new-email tr:first-child .col-sm-18') as HTMLElement
    const venueName = fromField?.textContent?.replace(/Send from.*/, '').trim() || ''
    
    return { customerName, bookingDetails, venueName }
  } catch (e) {
    console.error('[MessagesHelper] Error getting booking details:', e)
    return null
  }
}

// Fill the email message field
function fillEmailMessage(message: string): boolean {
  try {
    // Find the medium-editor paragraph element
    const messageField = document.querySelector('p[ng-model="newEmail.message"]') as HTMLElement
    if (!messageField) {
      console.error('[MessagesHelper] Email message field not found')
      return false
    }
    
    // Set the content
    messageField.innerHTML = message.replace(/\n/g, '<br>')
    
    // Trigger Angular update
    messageField.dispatchEvent(new Event('input', { bubbles: true }))
    messageField.dispatchEvent(new Event('change', { bubbles: true }))
    messageField.dispatchEvent(new Event('blur', { bubbles: true }))
    
    // Also try to trigger ng-model update
    const ngModelController = (messageField as any).$ngModelController
    if (ngModelController) {
      ngModelController.$setViewValue(message)
    }
    
    // Remove placeholder class if present
    messageField.classList.remove('medium-editor-placeholder')
    
    console.log('[MessagesHelper] Email message filled')
    return true
  } catch (e) {
    console.error('[MessagesHelper] Error filling email message:', e)
    return false
  }
}

// Placeholder for future draft email UI
function showDraftEmailWindow(): void {
  try {
    console.log("[MessagesHelper] showDraftEmailWindow invoked, but no UI is implemented in this build.")
  } catch {
    // ignore
  }
}

// Load Collins settings from storage (use LOCAL storage for larger capacity)
async function loadCollinsSettings(): Promise<{ keywords: KeywordConfig[], highlightFullSection: boolean, detectTurnovers: boolean } | null> {
  return new Promise((resolve) => {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local && isExtensionContextValid()) {
        safeLocalStorageGet(['collinsSettings'], (result) => {
          const settings = (result.collinsSettings as { keywords: KeywordConfig[], highlightFullSection: boolean, detectTurnovers: boolean }) || null
          console.log('[Collins Helper] Loaded from chrome.storage.local:', settings?.keywords?.length || 0, 'keywords')
          resolve(settings)
        })
      } else {
        const stored = localStorage.getItem('collinsSettings')
        const settings = stored ? JSON.parse(stored) : null
        console.log('[Collins Helper] Loaded from localStorage:', settings?.keywords?.length || 0, 'keywords')
        resolve(settings)
      }
    } catch (err) {
      console.error('[Collins Helper] Error loading settings:', err)
      resolve(null)
    }
  })
}

// Continuously try to inject refresh button until successful
let refreshButtonInjected = false
async function persistentInjectRefreshButton() {
  if (refreshButtonInjected) return
  
  // Check if we're on a relevant page (silently skip if not)
  const isRelevantPage = window.location.hostname.includes('designmynight') || 
                         window.location.hostname.includes('collins')
  if (!isRelevantPage) {
    return
  }
  
  console.log('[Collins Helper] Attempting to inject refresh button...')
  
  const settings = await loadCollinsSettings()
  if (!settings?.keywords?.length) {
    console.log('[Collins Helper] No keywords found in storage')
    return
  }
  
  // Store settings globally
  currentCollinsSettings = {
    keywords: settings.keywords,
    highlightFullSection: settings.highlightFullSection,
    detectTurnovers: settings.detectTurnovers
  }
  
  // Find the secondary-buttons container
  const secondaryButtons = document.querySelector('.secondary-buttons')
  if (!secondaryButtons) {
    console.log('[Collins Helper] .secondary-buttons not found yet')
    return
  }
  
  // Check if button already exists
  if (document.getElementById('smart-assistant-refresh-btn')) {
    refreshButtonInjected = true
    return
  }
  
  console.log('[Collins Helper] Injecting refresh button with', settings.keywords.length, 'keywords')
  
  // Create the refresh button
  const refreshBtn = document.createElement('button')
  refreshBtn.id = 'smart-assistant-refresh-btn'
  refreshBtn.type = 'button'
  refreshBtn.className = 'btn btn-default btn-sm'
  refreshBtn.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px; vertical-align: middle;">
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/>
      <path d="M3 3v5h5"/>
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/>
      <path d="M16 21h5v-5"/>
    </svg>
    <span style="vertical-align: middle;">Highlight</span>
  `
  
  refreshBtn.style.cssText = `
    background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%) !important;
    color: white !important;
    border: none !important;
    font-weight: 500 !important;
    transition: all 0.2s ease !important;
    box-shadow: 0 1px 3px rgba(0,0,0,0.1) !important;
  `
  
  refreshBtn.addEventListener('mouseenter', () => {
    refreshBtn.style.transform = 'translateY(-1px)'
    refreshBtn.style.boxShadow = '0 4px 6px rgba(0,0,0,0.15)'
  })
  
  refreshBtn.addEventListener('mouseleave', () => {
    refreshBtn.style.transform = 'translateY(0)'
    refreshBtn.style.boxShadow = '0 1px 3px rgba(0,0,0,0.1)'
  })
  
  refreshBtn.addEventListener('click', () => {
    if (currentCollinsSettings && currentCollinsSettings.keywords.length > 0) {
      const result = runCollinsHelper(
        currentCollinsSettings.keywords,
        currentCollinsSettings.highlightFullSection,
        currentCollinsSettings.detectTurnovers
      )
      
      // Show notification
      const notification = document.createElement('div')
      notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        background: #10b981;
        color: white;
        padding: 12px 20px;
        border-radius: 8px;
        font-size: 14px;
        z-index: 999999;
        box-shadow: 0 4px 12px rgba(0,0,0,0.15);
      `
      notification.innerHTML = `✓ Found ${result.keywordCount} matches${result.turnoverCount > 0 ? `, ${result.turnoverCount} turnovers` : ''}`
      document.body.appendChild(notification)
      
      setTimeout(() => {
        notification.style.opacity = '0'
        notification.style.transition = 'opacity 0.3s ease'
        setTimeout(() => notification.remove(), 300)
      }, 2000)
    } else {
      alert('No keywords configured. Open the AI Admin Assistant overlay and import your keywords JSON.')
    }
  })
  
  secondaryButtons.insertBefore(refreshBtn, secondaryButtons.firstChild)
  refreshButtonInjected = true
  console.log('[Collins Helper] Refresh button injected successfully!')
}

// Store current Collins settings for the injected button
let currentCollinsSettings: { keywords: KeywordConfig[], highlightFullSection: boolean, detectTurnovers: boolean } | null = null

// Update Collins settings from overlay (when user imports or changes settings)
function updateCollinsSettings(keywords: KeywordConfig[], highlightFullSection: boolean, detectTurnovers: boolean) {
  currentCollinsSettings = { keywords, highlightFullSection, detectTurnovers }
  console.log('[Collins Helper] Settings updated from overlay:', keywords.length, 'keywords')
  // Try to inject button if not already done
  persistentInjectRefreshButton()
}

// Store detected reviews for reference
const detectedReviews = new Map<string, ReviewData>()

// Check if current site is supported
function isSupportedSite(): boolean {
  const hostname = window.location.hostname
  const pathname = window.location.pathname
  
  // Supported sites
  if (hostname.includes("reputation")) return true
  if (hostname.includes("designmynight") || hostname.includes("collins")) return true
  if (hostname.includes("propcom")) return true
  if (hostname === SITE_CONFIG.atreemoEditorHost) return true
  
  // WP Admin pages with events plugin (check both pathname and query string)
  const searchParams = window.location.search
  if (pathname.includes("/wp-admin") && (pathname.includes("wp-events") || searchParams.includes("wp-events"))) return true
  
  return false
}

// Floating button component (rendered outside iframe for interaction)
function FloatingButton() {
  const [isOverlayOpen, setIsOverlayOpen] = useState(false)
  const [position, setPosition] = useState<"top-left" | "top-right" | "bottom-left" | "bottom-right">("bottom-right")
  const [showButton, setShowButton] = useState(false)

  useEffect(() => {
    // Only show button on supported sites
    setShowButton(isSupportedSite())
    
    // Load position from storage
    if (typeof chrome !== "undefined" && chrome.storage?.sync && isExtensionContextValid()) {
      safeStorageGet(["settings"], (result) => {
        const settings = result.settings as { buttonPosition?: string } | undefined
        if (settings?.buttonPosition) {
          setPosition(settings.buttonPosition as "top-left" | "top-right" | "bottom-left" | "bottom-right")
        }
      })
    }

    // Listen for position changes from iframe
    const handleMessage = (event: MessageEvent) => {
      if (event.data.type === "smart-assistant-position-change") {
        setPosition(event.data.position)
      }
      if (event.data.type === "smart-assistant-overlay-state") {
        setIsOverlayOpen(event.data.isOpen)
      }
    }
    window.addEventListener("message", handleMessage)

    // Listen for toggle from popup
    if (typeof chrome !== "undefined" && chrome.runtime?.onMessage && isExtensionContextValid()) {
      try {
        chrome.runtime.onMessage.addListener((message: { action: string }) => {
          if (message.action === "toggleOverlay") {
            handleToggle()
          }
        })
      } catch (err) {
        console.warn('[AI Admin Assistant] Could not add message listener:', err)
      }
    }

    return () => window.removeEventListener("message", handleMessage)
  }, [])

  // Inject animation styles (must be before conditional return to follow Rules of Hooks)
  useEffect(() => {
    const styleId = 'smart-assistant-fab-styles'
    if (!document.getElementById(styleId)) {
      const style = document.createElement('style')
      style.id = styleId
      style.textContent = `
        @keyframes smart-assistant-fade-in {
          from { opacity: 0; transform: scale(0.9); }
          to { opacity: 1; transform: scale(1); }
        }
      `
      document.head.appendChild(style)
    }
  }, [])

  const handleToggle = () => {
    const iframe = document.getElementById("smart-assistant-iframe") as HTMLIFrameElement
    if (iframe) {
      // Show iframe first if hidden
      if (iframe.style.display === "none") {
        iframe.style.display = "block"
      }
      // Small delay to ensure iframe is visible before sending message
      setTimeout(() => {
        if (iframe.contentWindow) {
          iframe.contentWindow.postMessage({ type: "toggleOverlay" }, "*")
        }
      }, 10)
    }
  }

  const positionClasses: Record<string, React.CSSProperties> = {
    "top-left": { top: "20px", left: "20px" },
    "top-right": { top: "20px", right: "20px" },
    "bottom-left": { bottom: "20px", left: "20px" },
    "bottom-right": { bottom: "20px", right: "20px" },
  }

  // Don't render button on unsupported sites
  if (!showButton) {
    return null
  }

  return (
    <button
      onClick={handleToggle}
      style={{
        position: "fixed",
        ...positionClasses[position],
        zIndex: 2147483647,
        width: "48px",
        height: "48px",
        borderRadius: "50%",
        backgroundColor: "#3b82f6",
        color: "white",
        border: "none",
        boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)",
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        transition: "all 0.2s ease",
        pointerEvents: "auto",
        animation: "smart-assistant-fade-in 0.3s ease-out",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = "scale(1.1)"
        e.currentTarget.style.boxShadow = "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)"
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = "scale(1)"
        e.currentTarget.style.boxShadow = "0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)"
      }}
      title={isOverlayOpen ? "Close AI Admin Assistant" : "Open AI Admin Assistant"}
    >
      {isOverlayOpen ? (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      ) : (
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"></path>
        </svg>
      )}
    </button>
  )
}

// Store content before enhancement for undo
let lastContentBeforeEnhance: string | null = null

// Undo enhancement - restore previous content
function undoEnhancement() {
  if (!lastContentBeforeEnhance) {
    alert('Nothing to undo')
    return
  }
  
  const composeField = document.querySelector('p[ng-model="newEmail.message"]') as HTMLElement
  if (!composeField) return
  
  composeField.innerHTML = lastContentBeforeEnhance
  composeField.dispatchEvent(new Event('input', { bubbles: true }))
  composeField.dispatchEvent(new Event('change', { bubbles: true }))
  
  // Hide undo button
  const undoBtn = document.getElementById('smart-assistant-undo-btn')
  if (undoBtn) {
    undoBtn.style.display = 'none'
  }
  
  lastContentBeforeEnhance = null
  console.log('[EnhanceMessage] Reverted to previous content')
}

// Show the undo button
function showUndoButton() {
  let undoBtn = document.getElementById('smart-assistant-undo-btn') as HTMLButtonElement
  
  if (!undoBtn) {
    // Create undo button if it doesn't exist
    const enhanceBtn = document.getElementById('smart-assistant-enhance-btn')
    if (!enhanceBtn || !enhanceBtn.parentNode) return
    
    undoBtn = document.createElement('button')
    undoBtn.id = 'smart-assistant-undo-btn'
    undoBtn.type = 'button'
    undoBtn.className = 'btn btn-block btn-sm'
    undoBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:4px;vertical-align:middle;">
        <path d="M3 7v6h6"/>
        <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>
      </svg>
      <span style="vertical-align:middle;">Undo</span>
    `
    undoBtn.setAttribute('style', `
      background: #f3f4f6 !important;
      color: #374151 !important;
      border: 1px solid #d1d5db !important;
      font-weight: 500 !important;
      margin-bottom: 5px !important;
      cursor: pointer !important;
    `)
    
    undoBtn.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      undoEnhancement()
    }
    
    // Insert after enhance button
    enhanceBtn.parentNode.insertBefore(undoBtn, enhanceBtn.nextSibling)
  }
  
  // Show the button
  undoBtn.style.display = 'block'
}

// Enhance Message function - enhances the compose field content using AI
async function enhanceMessage() {
  const composeField = document.querySelector('p[ng-model="newEmail.message"]') as HTMLElement
  if (!composeField) {
    alert('Please open the compose email section first')
    return
  }
  
  const currentContent = composeField.innerText?.trim() || ''
  const currentHtml = composeField.innerHTML || ''
  if (!currentContent || currentContent.length < 10) {
    alert('Please write a message first, then click Enhance to improve it')
    return
  }
  
  // Store current content for undo
  lastContentBeforeEnhance = currentHtml

  // Get API key and model from aiReviewSettings
  let apiKey = ''
  let gptModel = 'gpt-5.2'
  if (typeof chrome !== 'undefined' && chrome.storage?.sync && isExtensionContextValid()) {
    const settings = await new Promise<{ apiKey: string; model: string }>((resolve) => {
      safeStorageGet(['aiReviewSettings'], (result) => {
        console.log('[EnhanceMessage] Storage result:', result)
        const aiSettings = result.aiReviewSettings as { openaiApiKey?: string; gptModel?: string } | undefined
        const key = aiSettings?.openaiApiKey || ''
        const model = aiSettings?.gptModel || 'gpt-5.2'
        console.log('[EnhanceMessage] API key found:', key ? 'Yes (length: ' + key.length + ')' : 'No')
        console.log('[EnhanceMessage] Model:', model)
        resolve({ apiKey: key, model })
      })
    })
    apiKey = settings.apiKey
    gptModel = settings.model
  } else {
    console.log('[EnhanceMessage] chrome.storage.sync not available or context invalidated')
  }
  
  if (!apiKey) {
    alert('Please add your OpenAI API key in the AI Admin Assistant settings')
    return
  }

  // Get booking context
  const toField = document.querySelector('[ng-if="::!userIsInternal"] .col-sm-18 span') as HTMLElement
  const customerName = toField?.textContent?.replace(/<.*>/, '').split('<')[0].trim() || 'Customer'
  
  const fromField = document.querySelector('.new-email tr:first-child .col-sm-18') as HTMLElement
  const venueName = fromField?.textContent?.trim()?.split('\n')[0] || 'The Team'

  // Show loading state on button
  const btn = document.getElementById('smart-assistant-enhance-btn') as HTMLButtonElement
  const originalText = btn?.innerHTML || ''
  if (btn) {
    btn.innerHTML = '<span style="vertical-align:middle;">⏳ Enhancing...</span>'
    btn.disabled = true
  }

  try {
    const systemPrompt = `You are writing booking emails for a pub/venue. You are enhancing/drafting email responses to customer enquiries.

Customer name: ${customerName}

═══════════════════════════════════════
CRITICAL - FIRST PERSON ONLY
═══════════════════════════════════════
ALWAYS use "we", "us", "our" - NEVER use the venue name in the email body.
❌ WRONG: "Thank you for considering The Old Crown Riverside"
❌ WRONG: "The Old Crown would be delighted to host"
❌ WRONG: "at The Old Crown"
✅ CORRECT: "Thank you for your enquiry"
✅ CORRECT: "We would be delighted to host"
✅ CORRECT: "Thank you for considering us"
NEVER write "The Old Crown" or "Old Crown Riverside" anywhere in the email.

═══════════════════════════════════════
SPACES & CAPACITY
═══════════════════════════════════════
- Melrose Room (private, upstairs, river views): up to ~40 seated / 80 standing
- Holst Room (semi-private, main bar): around 25 guests mixed seated/standing
- Bolan Dining Room: up to ~80 seated / 100 standing
- Jazz Room: up to ~80 standing, suitable for DJ or live band

Room Selection:
- 0–10 guests: regular restaurant tables
- 10–20 guests: large dining booking in restaurant
- ~20–30 guests: Holst Room or multiple tables
- ~30–80 guests: Melrose, Bolan or Jazz depending on dining, drinks or party

═══════════════════════════════════════
CRITICAL - STAY FOCUSED
═══════════════════════════════════════
ONLY include information that is DIRECTLY relevant to what the user asked about.
- If they mention buffet → just confirm buffet is attached. Do NOT explain preorder deadlines unprompted.
- If they mention a room → mention that room's deposit. Do NOT list all policies.
- If they want wine list attached → say it's attached. Do NOT add paragraphs about minimum spend.
- Keep emails CONCISE. No padding with unnecessary policy explanations.
- Only mention restrictions (18th/21st, Sundays) if directly relevant to their enquiry.

═══════════════════════════════════════
VENUE KNOWLEDGE (use only when relevant)
═══════════════════════════════════════
RESTRICTIONS (only mention if relevant):
- We do NOT host 18th or 21st birthday parties
- We do NOT take large Sunday functions

DEPOSITS (only mention for the room they're asking about):
- Holst Room: £100 (refundable 72hrs before), NO minimum spend
- Melrose Room: £200 (refundable 7 days before), £1,500 min spend Fri-Sun

PREORDERS (only mention if they're ordering food):
- Deadline: 10 days before for set menus, canapés, buffets

═══════════════════════════════════════
FORMATTING RULES (IMPORTANT)
═══════════════════════════════════════
- Use HTML <strong>text</strong> tags (NOT markdown **) for important details:
  - Dates: <strong>Saturday 15th March</strong>
  - Times: <strong>7:00pm</strong>
  - Amounts: <strong>£200 deposit</strong>, <strong>£1,500 minimum spend</strong>
  - Room names: <strong>Melrose Room</strong>, <strong>Holst Room</strong>
  - Key confirmations: <strong>booking confirmed</strong>
- Use <em>text</em> for subtle emphasis if needed

═══════════════════════════════════════
CONTENT RULES
═══════════════════════════════════════
- Improve grammar, spelling, and professional tone
- Keep the same meaning and intent as the user's draft
- Use British English
- DO NOT add "Dear" or "Hi" greeting - the system adds it automatically
- Make it warm, friendly, and professional
- Keep replies concise and clear

CRITICAL - DO NOT MAKE UP INFORMATION:
- ONLY use details that are explicitly in the user's draft
- If user specifies an amount (e.g., "£200 deposit") → use EXACTLY that amount
- If user doesn't mention a date → don't add one
- If user doesn't mention a room → don't add one
- If user doesn't mention guest count → don't add one
- ONLY enhance what the user wrote, do not add fictional booking details
- If asked about prices/menus not in policies above, say you'll send details rather than inventing

═══════════════════════════════════════
SIGN-OFF RULES (CRITICAL)
═══════════════════════════════════════
- LOOK for any sign-off in the user's draft (names like "Alex", "Sam", "Jordan")
- If the user signed off with their name → KEEP THEIR EXACT SIGN-OFF
- ONLY if there is NO sign-off at all → add "Warmest regards,\\n\\nThe Old Crown Team"
- NEVER replace a user's personal sign-off

═══════════════════════════════════════
TONE GUIDELINES
═══════════════════════════════════════
- Warm, friendly, professional
- Keep replies concise and clear
- Explain the next step when relevant (e.g., deposit payment, preorder deadline, viewing)
- When declining (e.g., 18th birthday, Sunday function), be polite and offer alternatives

═══════════════════════════════════════
ATTACHMENTS - CRITICAL
═══════════════════════════════════════
When the user mentions sending/giving/attaching something, the attachment IS BEING SENT WITH THIS EMAIL NOW.
✅ CORRECT: "Please find attached our <strong>buffet menu</strong>"
✅ CORRECT: "I have attached our <strong>wine list</strong> for your viewing"
✅ CORRECT: "Please see the attached <strong>photo of the Holst Room</strong>"
❌ WRONG: "I will send over the details shortly"
❌ WRONG: "I'll include a photo"
Always use: "attached", "included", "please find attached" - NEVER future tense.
Always BOLD the attachment names using <strong> tags.

═══════════════════════════════════════
SIGN-OFF FORMATTING
═══════════════════════════════════════
The sign-off name should ALWAYS be bold:
✅ CORRECT: "Warmest regards,<br><br><strong>Ben</strong>"
✅ CORRECT: "Kind regards,<br><br><strong>The Team</strong>"
- If user includes a name in their draft (e.g. "Alex", "Jordan") → use their name
- If no name → use "<strong>The Team</strong>"
- NEVER use the venue name in the sign-off

Return ONLY the improved email text with HTML formatting, nothing else.`

    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: gptModel,
        messages: [{
          role: 'system',
          content: systemPrompt
        }, {
          role: 'user',
          content: `Improve this email draft:\n\n${currentContent}`
        }],
        max_tokens: 1500,
        temperature: 0.7
      }),
    })

    if (!response.ok) {
      throw new Error(`API error: ${response.status}`)
    }

    const data = await response.json()
    let enhanced = data.choices?.[0]?.message?.content || ''
    
    if (enhanced) {
      // Convert markdown bold to HTML bold
      enhanced = enhanced.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      // Convert markdown italic to HTML italic  
      enhanced = enhanced.replace(/\*([^*]+)\*/g, '<em>$1</em>')
      
      // Set the content
      composeField.innerHTML = enhanced.replace(/\n/g, '<br>')
      composeField.dispatchEvent(new Event('input', { bubbles: true }))
      composeField.dispatchEvent(new Event('change', { bubbles: true }))
      composeField.classList.remove('medium-editor-placeholder')
      
      // Auto-select attachments based on content
      await autoSelectAttachments(enhanced)
      
      // Show undo button
      showUndoButton()
    }
  } catch (err) {
    console.error('[EnhanceMessage] Error:', err)
    alert('Error enhancing message. Please try again.')
    // Clear stored content on error
    lastContentBeforeEnhance = null
  } finally {
    // Always re-enable the button, even if something went wrong
    const currentBtn = document.getElementById('smart-assistant-enhance-btn') as HTMLButtonElement
    if (currentBtn) {
      currentBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:4px;vertical-align:middle;">
          <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>
        </svg>
        <span style="vertical-align:middle;">Enhance Message</span>
      `
      currentBtn.disabled = false
      currentBtn.style.cursor = 'pointer'
    }
  }
}

// Get available attachments from the page
function getAvailableAttachments(): Array<{ name: string; value: string }> {
  const attachmentSelect = document.querySelector('select[ng-model="screenValues.selectedAttachment"]') as HTMLSelectElement
  if (!attachmentSelect) return []
  
  const attachments: Array<{ name: string; value: string }> = []
  const options = attachmentSelect.querySelectorAll('option')
  options.forEach(opt => {
    const name = opt.textContent?.trim() || ''
    const value = opt.value
    if (name && value && value !== '?') {
      attachments.push({ name, value })
    }
  })
  return attachments
}

// Auto-select attachments based on email content
async function autoSelectAttachments(emailText: string): Promise<void> {
  // Check if auto-attach is enabled
  if (typeof chrome !== 'undefined' && chrome.storage?.sync && isExtensionContextValid()) {
    const settings = await new Promise<{ enabled: boolean }>((resolve) => {
      safeStorageGet(['aiReviewSettings'], (result) => {
        const aiSettings = result.aiReviewSettings as { autoAttachFiles?: boolean } | undefined
        resolve({ enabled: aiSettings?.autoAttachFiles ?? true })
      })
    })
    if (!settings.enabled) {
      console.log('[AutoAttach] Disabled in settings')
      return
    }
  }
  
  const text = emailText.toLowerCase()
  const availableAttachments = getAvailableAttachments()
  
  // Keywords to attachment mapping
  const attachmentKeywords: Array<{ keywords: string[]; attachmentPattern: RegExp }> = [
    { keywords: ['wine list', 'wine menu', 'wines'], attachmentPattern: /wine.*list/i },
    { keywords: ['set menu', 'set menus', 'prix fixe'], attachmentPattern: /set.*menu/i },
    { keywords: ['canape', 'canapé', 'canapes', 'canapés'], attachmentPattern: /canape/i },
    { keywords: ['wedding', 'weddings', 'wedding package'], attachmentPattern: /wedding/i },
    { keywords: ['a la carte', 'à la carte', 'main menu'], attachmentPattern: /a la carte|carte/i },
    { keywords: ['dessert', 'desserts', 'pudding'], attachmentPattern: /dessert/i },
    { keywords: ['children', 'kids', 'child'], attachmentPattern: /children|kids/i },
    { keywords: ['buffet'], attachmentPattern: /buffet/i },
    { keywords: ['christmas', 'festive', 'xmas'], attachmentPattern: /christmas|festive/i },
    { keywords: ['party package', 'drinks package'], attachmentPattern: /party.*package/i },
    { keywords: ['melrose room', 'melrose'], attachmentPattern: /melrose/i },
    { keywords: ['holst room', 'holst'], attachmentPattern: /holst/i },
    { keywords: ['bolan room', 'bolan'], attachmentPattern: /bolan/i },
    { keywords: ['bridge room', 'bridge'], attachmentPattern: /bridge/i },
    { keywords: ['jazz room', 'jazz'], attachmentPattern: /jazz/i },
  ]
  
  const attachmentSelect = document.querySelector('select[ng-model="screenValues.selectedAttachment"]') as HTMLSelectElement
  if (!attachmentSelect) return
  
  for (const mapping of attachmentKeywords) {
    const keywordMentioned = mapping.keywords.some(kw => text.includes(kw))
    if (keywordMentioned) {
      // Find matching attachment
      const matchingAttachment = availableAttachments.find(att => 
        mapping.attachmentPattern.test(att.name)
      )
      if (matchingAttachment) {
        // Select the attachment
        attachmentSelect.value = matchingAttachment.value
        attachmentSelect.dispatchEvent(new Event('change', { bubbles: true }))
        console.log('[EnhanceMessage] Auto-attached:', matchingAttachment.name)
      }
    }
  }
}

// Inject AI Draft and Polish buttons into Collins compose email section
// Check if Messages tab is active
function isMessagesTabActive(): boolean {
  // Look for the Messages tab and check if it has 'active' class
  const messagesTab = document.querySelector('li[active*="messages"]') as HTMLElement
  if (messagesTab && messagesTab.classList.contains('active')) {
    return true
  }
  
  // Also check for visible message history section
  const messageHistory = document.querySelector('.messages-table, [ng-controller="MessagesSectionController"]') as HTMLElement
  if (messageHistory && messageHistory.offsetParent !== null) {
    return true
  }
  
  return false
}

// Remove Enhance button when leaving Messages tab
function cleanupEnhanceButton() {
  const enhanceBtn = document.getElementById('smart-assistant-enhance-btn')
  if (enhanceBtn) {
    enhanceBtn.remove()
  }
}

function injectAIDraftButton() {
  // Only on Collins/DesignMyNight
  if (!window.location.hostname.includes('designmynight') && !window.location.hostname.includes('collins')) {
    return
  }
  
  // Only show on Messages tab
  if (!isMessagesTabActive()) {
    // If we're not on Messages tab, clean up
    cleanupEnhanceButton()
    return
  }
  
  // Check if button already exists
  if (document.getElementById('smart-assistant-enhance-btn')) {
    return
  }
  
  // Look for compose email section - try multiple selectors
  let composeSection = document.querySelector('[ng-if="screenValues.showComposeEmail"]') as HTMLElement
  if (!composeSection) {
    composeSection = document.querySelector('.compose-email-section, [class*="compose-email"]') as HTMLElement
  }
  
  // Also check for the message editor directly
  const messageEditor = document.querySelector('p[ng-model="newEmail.message"], [contenteditable][ng-model*="message"]') as HTMLElement
  
  if (!composeSection && !messageEditor) {
    return
  }
  
  // If compose section exists but is hidden, skip
  if (composeSection && composeSection.offsetParent === null && getComputedStyle(composeSection).display === 'none') {
    return
  }
  
  // Find the Send button to insert near it
  const sendBtn = document.querySelector('button[ng-click*="sendEmail"], button[ng-click*="send_email"]') as HTMLElement
  const previewBtn = document.querySelector('button[ng-click*="previewEmail"]') as HTMLElement
  
  // Find a suitable container
  let targetContainer: HTMLElement | null = null
  
  if (sendBtn) {
    targetContainer = sendBtn.closest('.col-sm-6, .col-lg-4, .btn-group, .form-group') as HTMLElement
  } else if (previewBtn) {
    targetContainer = previewBtn.closest('.col-sm-6, .col-lg-4, .btn-group, .form-group') as HTMLElement
  } else if (messageEditor) {
    const row = messageEditor.closest('tr, .row, .form-group')
    if (row) {
      targetContainer = row.querySelector('.col-sm-6, .col-lg-4') as HTMLElement
    }
  }
  
  if (!targetContainer) {
    if (composeSection) {
      const allCols = composeSection.querySelectorAll('.col-sm-6, .col-lg-4')
      for (const col of allCols) {
        if (col.querySelector('button')) {
          targetContainer = col as HTMLElement
          break
        }
      }
    }
  }
  
  if (!targetContainer) {
    return
  }
  
  // Double check button doesn't exist
  if (targetContainer.querySelector('#smart-assistant-enhance-btn')) {
    return
  }
  
  // Create Enhance Message button
  const enhanceBtn = document.createElement('button')
  enhanceBtn.id = 'smart-assistant-enhance-btn'
  enhanceBtn.type = 'button'
  enhanceBtn.className = 'btn btn-block btn-sm'
  enhanceBtn.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right:4px;vertical-align:middle;">
      <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>
    </svg>
    <span style="vertical-align:middle;">Enhance Message</span>
  `
  enhanceBtn.style.cssText = `
    background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%) !important;
    color: white !important;
    border: none !important;
    font-weight: 500 !important;
    margin-bottom: 5px !important;
    cursor: pointer !important;
  `
  
  // Use both onclick and addEventListener for redundancy
  // @ts-ignore
  enhanceBtn.onclick = (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!enhanceBtn.disabled) {
      enhanceMessage()
    }
  }
  
  enhanceBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (!enhanceBtn.disabled) {
      enhanceMessage()
    }
  }, { capture: true })
  
  // Insert before Preview button
  if (previewBtn && previewBtn.parentNode === targetContainer) {
    targetContainer.insertBefore(enhanceBtn, previewBtn)
  } else {
    targetContainer.insertBefore(enhanceBtn, targetContainer.firstChild)
  }
  
  console.log('[MessagesHelper] Enhance Message button injected into compose section')
  
  // Also inject quick actions bar
  injectQuickActionsBar()
}

// Quick action definitions with AI prompts
const QUICK_ACTIONS = [
  { id: 'min-spend', label: '💰 Min Spend', prompt: 'Explain minimum spend: Melrose Room requires £1,500 minimum spend on Fri-Sun (includes food, drinks, and purchases on the night). Mon-Thu the minimum spend is waived. The Holst Room has NO minimum spend.' },
  { id: 'deposit', label: '💳 Deposit', prompt: 'Explain deposits: Holst Room requires £100 deposit (refundable up to 72 hours before). Melrose Room requires £200 deposit (refundable up to 7 days before). No deposit needed for regular dining bookings.' },
  { id: 'preorder', label: '📋 Preorder', prompt: 'Explain preorders: Required for set menus, canapés, and buffets. Deadline is 10 days before the event. Preordering drinks is optional but recommended for larger bookings.' },
  { id: 'rooms', label: '🚪 Rooms', prompt: 'Briefly describe our spaces: Melrose Room (private, river views, 40 seated/80 standing), Holst Room (semi-private in main bar, ~25 guests), Bolan Dining Room (80 seated/100 standing), Jazz Room (80 standing, perfect for DJ/band).' },
  { id: 'no-sunday', label: '🚫 Sunday', prompt: 'Politely explain we cannot accommodate large private functions on Sundays as they are our busiest days. Offer to check alternative dates or put them in touch with our sister venues.' },
  { id: 'no-21st', label: '🎂 18/21st', prompt: 'Politely decline - we do not host 18th or 21st birthday parties. Apologise and offer to suggest sister venues that may be able to help.' },
  { id: 'chase', label: '📨 Chase', prompt: 'Write a friendly follow-up checking if they are still interested. Mention we are awaiting their deposit to confirm the booking. Ask if they have any questions or need any information resent.' },
  { id: 'viewing', label: '👀 Viewing', prompt: 'Offer to arrange a viewing so they can see the space in person. Mention we are happy to show them around and discuss their requirements.' },
]

// Contextual suggestions based on email content
const CONTEXTUAL_SUGGESTIONS: Array<{
  id: string;
  label: string;
  shortLabel: string;
  prompt: string;
  triggers: RegExp[];
  excludeIf: RegExp[];  // Don't show if these patterns are found (already addressed)
  priority: number;
}> = [
  {
    id: 'ctx-18-21',
    label: '⚠️ Decline 18th/21st',
    shortLabel: 'No 18/21',
    prompt: 'Politely decline this enquiry - we do not host 18th or 21st birthday parties. Apologise sincerely and offer to put them in touch with our sister venues who may be able to help.',
    triggers: [/18th/i, /21st/i, /eighteenth/i, /twenty.?first/i, /turning 18/i, /turning 21/i],
    excludeIf: [/do not host/i, /unable to/i, /cannot accommodate/i, /sister venue/i, /apologise/i],
    priority: 20
  },
  {
    id: 'ctx-sunday',
    label: '⚠️ No Sunday Functions',
    shortLabel: 'Sunday',
    prompt: 'Politely explain we cannot accommodate large private functions on Sundays as they are our busiest days. Offer to check alternative dates or suggest sister venues.',
    triggers: [/sunday/i, /sun\b/i],
    excludeIf: [/cannot.*sunday/i, /busiest/i, /alternative/i, /unable.*sunday/i],
    priority: 18
  },
  {
    id: 'ctx-deposit-holst',
    label: '💳 Holst Deposit £100',
    shortLabel: '£100',
    prompt: 'Add Holst Room deposit info: £100 deposit required, fully refundable up to 72 hours before the booking. No minimum spend required for the Holst Room.',
    triggers: [/holst/i],
    excludeIf: [/£100/i, /deposit/i, /72 hours/i],
    priority: 12
  },
  {
    id: 'ctx-deposit-melrose',
    label: '💳 Melrose Deposit £200',
    shortLabel: '£200',
    prompt: 'Add Melrose Room deposit and minimum spend info: £200 deposit (refundable up to 7 days before), £1,500 minimum spend on Fri-Sun (waived Mon-Thu).',
    triggers: [/melrose/i, /private hire/i, /river view/i],
    excludeIf: [/£200/i, /£1,?500/i, /7 days/i, /minimum spend/i],
    priority: 12
  },
  {
    id: 'ctx-preorder',
    label: '📋 Preorder Deadline',
    shortLabel: 'Preorder',
    prompt: 'Add preorder information: Required for set menus, canapés, and buffets. Deadline is 10 days before the event. Preordering drinks is optional but recommended.',
    triggers: [/pre.?order/i, /buffet/i, /canap[eé]/i, /set menu/i, /food.*order/i],
    excludeIf: [/10 days/i, /deadline/i, /pre.?order.*required/i],
    priority: 10
  },
  {
    id: 'ctx-wedding',
    label: '💒 Wedding Details',
    shortLabel: 'Wedding',
    prompt: 'Add wedding information: Melrose Room is licensed for ceremonies (up to 60 guests), stunning river views, £200 deposit to hold the date. Set menus from £45-60pp available.',
    triggers: [/wedding/i, /ceremony/i, /bride/i, /groom/i, /getting married/i, /engagement/i],
    excludeIf: [/licensed/i, /ceremon/i, /wedding breakfast/i],
    priority: 15
  },
  {
    id: 'ctx-christmas',
    label: '🎄 Christmas Info',
    shortLabel: 'Xmas',
    prompt: 'Add Christmas booking info: Festive menus available, preorders required, bookings fill up quickly during the Christmas period. Recommend booking early.',
    triggers: [/christmas/i, /xmas/i, /festive/i, /december/i, /new year/i],
    excludeIf: [/festive menu/i, /christmas menu/i, /book.*early/i],
    priority: 12
  },
  {
    id: 'ctx-chase',
    label: '📨 Chase Deposit',
    shortLabel: 'Chase',
    prompt: 'Write a friendly follow-up: Check if still interested, mention we are awaiting deposit to confirm, ask if they need any information resent or have questions.',
    triggers: [/follow.?up/i, /chase/i, /check.?in/i, /no response/i, /awaiting/i, /haven.t heard/i],
    excludeIf: [/still interested/i, /awaiting.*deposit/i, /confirm.*booking/i],
    priority: 10
  },
  {
    id: 'ctx-viewing',
    label: '👀 Offer Viewing',
    shortLabel: 'Viewing',
    prompt: 'Offer to arrange a viewing of the space so they can see it before committing. Mention we are happy to show them around at a convenient time.',
    triggers: [/see the (room|space|venue)/i, /visit/i, /look around/i, /come.*see/i, /pop in/i],
    excludeIf: [/arrange.*viewing/i, /show.*around/i, /happy to show/i],
    priority: 8
  },
  {
    id: 'ctx-capacity',
    label: '👥 Room Capacity',
    shortLabel: 'Capacity',
    prompt: 'Clarify room capacities: Melrose 40 seated/80 standing, Holst ~25 guests mixed, Bolan 80 seated/100 standing, Jazz 80 standing.',
    triggers: [/how many/i, /capacity/i, /fit/i, /accommodate/i, /\d{2,}\s*(guests?|people|pax)/i, /group size/i],
    excludeIf: [/\d+ seated/i, /\d+ standing/i],
    priority: 8
  },
  {
    id: 'ctx-drinks-party',
    label: '🍸 Drinks Party',
    shortLabel: 'Drinks',
    prompt: 'Add drinks party info: Holst Room ideal for drinks receptions (~25 guests), canapé and drinks packages available, no minimum spend required.',
    triggers: [/drinks?\s*(party|reception|do)/i, /cocktail/i, /standing.*reception/i, /canap[eé]/i],
    excludeIf: [/drinks? package/i, /canap[eé].*menu/i],
    priority: 9
  },
  {
    id: 'ctx-alternative',
    label: '🔄 Offer Alternatives',
    shortLabel: 'Options',
    prompt: 'Offer alternatives: different dates, a different room that might suit, or sister venue suggestions if we cannot accommodate their first choice.',
    triggers: [/alternative/i, /other.*date/i, /fully booked/i, /unavailable/i, /no availability/i],
    excludeIf: [/sister venue/i, /alternative date/i, /different day/i],
    priority: 9
  },
]

// Analyze content and return relevant suggestions
function getContextualSuggestions(content: string): typeof CONTEXTUAL_SUGGESTIONS {
  if (!content || content.length < 3) return []
  
  // Filter suggestions: must match triggers AND not match excludeIf patterns
  const matches = CONTEXTUAL_SUGGESTIONS.filter(suggestion => {
    // Check if any trigger matches
    const hasMatch = suggestion.triggers.some(trigger => trigger.test(content))
    if (!hasMatch) return false
    
    // Check if content already addresses this (excludeIf patterns)
    const alreadyAddressed = suggestion.excludeIf.some(pattern => pattern.test(content))
    if (alreadyAddressed) return false
    
    return true
  })
  
  // Special logic for room-specific suggestions
  const mentionsHolst = /holst/i.test(content)
  const mentionsMelrose = /melrose/i.test(content)
  const mentionsBolan = /bolan/i.test(content)
  const mentionsJazz = /jazz/i.test(content)
  
  let filtered = matches.filter(s => {
    // Only show room-specific deposit if that room is mentioned
    if (s.id === 'ctx-deposit-melrose' && !mentionsMelrose) return false
    if (s.id === 'ctx-deposit-holst' && !mentionsHolst) return false
    return true
  })
  
  // Sort by priority and return top 3
  return filtered.sort((a, b) => b.priority - a.priority).slice(0, 3)
}

function injectQuickActionsBar() {
  // Only on Collins/DesignMyNight
  if (!window.location.hostname.includes('designmynight') && !window.location.hostname.includes('collins')) {
    return
  }
  
  // Check if already exists
  if (document.getElementById('smart-assistant-quick-actions')) {
    return
  }
  
  // Find the compose email section
  const composeSection = document.querySelector('[ng-if="screenValues.showComposeEmail"]') as HTMLElement
  const messageEditor = document.querySelector('p[ng-model="newEmail.message"]') as HTMLElement
  
  if (!composeSection && !messageEditor) {
    return
  }
  
  // Find where to insert - above the message editor
  const editorRow = messageEditor?.closest('tr, .form-group, .row') as HTMLElement
  if (!editorRow) {
    return
  }
  
  // Create quick actions container
  const quickActionsContainer = document.createElement('div')
  quickActionsContainer.id = 'smart-assistant-quick-actions'
  quickActionsContainer.setAttribute('style', `
    padding: 6px 10px;
    margin-bottom: 6px;
    background: linear-gradient(135deg, rgba(139, 92, 246, 0.08) 0%, rgba(99, 102, 241, 0.08) 100%);
    border: 1px solid rgba(139, 92, 246, 0.15);
    border-radius: 6px;
  `)
  
  // Create header row with checkbox
  const headerRow = document.createElement('div')
  headerRow.setAttribute('style', `
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 6px;
  `)
  
  // Left side - AI label
  const aiLabel = document.createElement('span')
  aiLabel.setAttribute('style', `
    font-size: 10px;
    font-weight: 600;
    color: #8b5cf6;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    display: flex;
    align-items: center;
    gap: 4px;
  `)
  aiLabel.innerHTML = `
    <svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>
    </svg>
    AI Assistant
  `
  headerRow.appendChild(aiLabel)
  
  // Right side - Auto-attach checkbox
  const autoAttachWrapper = document.createElement('label')
  autoAttachWrapper.setAttribute('style', `
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 10px;
    color: #6b7280;
    cursor: pointer;
    user-select: none;
  `)
  
  const autoAttachCheckbox = document.createElement('input')
  autoAttachCheckbox.type = 'checkbox'
  autoAttachCheckbox.id = 'smart-assistant-auto-attach'
  autoAttachCheckbox.setAttribute('style', `
    width: 12px;
    height: 12px;
    cursor: pointer;
    accent-color: #8b5cf6;
  `)
  
  // Load saved state
  if (typeof chrome !== 'undefined' && chrome.storage?.sync && isExtensionContextValid()) {
    safeStorageGet(['aiReviewSettings'], (result) => {
      const aiSettings = result.aiReviewSettings as { autoAttachFiles?: boolean } | undefined
      autoAttachCheckbox.checked = aiSettings?.autoAttachFiles ?? true
    })
  } else {
    autoAttachCheckbox.checked = true
  }
  
  // Save state on change
  autoAttachCheckbox.onchange = () => {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync && isExtensionContextValid()) {
      safeStorageGet(['aiReviewSettings'], (result) => {
        const settings = (result.aiReviewSettings || {}) as Record<string, unknown>
        settings.autoAttachFiles = autoAttachCheckbox.checked
        safeStorageSet({ aiReviewSettings: settings })
      })
    }
  }
  
  const autoAttachLabel = document.createElement('span')
  autoAttachLabel.textContent = 'Auto-attach files'
  
  autoAttachWrapper.appendChild(autoAttachCheckbox)
  autoAttachWrapper.appendChild(autoAttachLabel)
  headerRow.appendChild(autoAttachWrapper)
  
  quickActionsContainer.appendChild(headerRow)
  
  // Create contextual suggestions container (hidden by default)
  const contextualContainer = document.createElement('div')
  contextualContainer.id = 'smart-assistant-contextual'
  contextualContainer.setAttribute('style', `
    display: none;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
    padding-bottom: 6px;
    border-bottom: 1px dashed rgba(139, 92, 246, 0.2);
  `)
  
  // Contextual label
  const contextLabel = document.createElement('span')
  contextLabel.id = 'smart-assistant-ctx-label'
  contextLabel.setAttribute('style', `
    font-size: 10px;
    font-weight: 600;
    color: #8b5cf6;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    white-space: nowrap;
  `)
  contextLabel.textContent = '✨ Suggested:'
  contextualContainer.appendChild(contextLabel)
  
  // Contextual buttons wrapper
  const contextBtnsWrapper = document.createElement('div')
  contextBtnsWrapper.id = 'smart-assistant-ctx-btns'
  contextBtnsWrapper.setAttribute('style', 'display: flex; flex-wrap: wrap; gap: 4px;')
  contextualContainer.appendChild(contextBtnsWrapper)
  
  quickActionsContainer.appendChild(contextualContainer)
  
  // Create default buttons container with label
  const defaultContainer = document.createElement('div')
  defaultContainer.setAttribute('style', 'display: flex; align-items: center; gap: 6px;')
  
  const defaultLabel = document.createElement('span')
  defaultLabel.setAttribute('style', `
    font-size: 10px;
    font-weight: 500;
    color: #6b7280;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    white-space: nowrap;
  `)
  defaultLabel.textContent = 'Quick:'
  defaultContainer.appendChild(defaultLabel)
  
  const buttonsContainer = document.createElement('div')
  buttonsContainer.id = 'smart-assistant-default-actions'
  buttonsContainer.setAttribute('style', 'display: flex; flex-wrap: wrap; gap: 4px;')
  
  // Create default buttons with shorter labels
  const shortActions = [
    { label: '💰 Min Spend', prompt: QUICK_ACTIONS[0].prompt },
    { label: '💳 Deposit', prompt: QUICK_ACTIONS[1].prompt },
    { label: '📋 Preorder', prompt: QUICK_ACTIONS[2].prompt },
    { label: '🚪 Rooms', prompt: QUICK_ACTIONS[3].prompt },
    { label: '🚫 Sunday', prompt: QUICK_ACTIONS[4].prompt },
    { label: '🎂 18/21st', prompt: QUICK_ACTIONS[5].prompt },
    { label: '📨 Chase', prompt: QUICK_ACTIONS[6].prompt },
    { label: '👀 Viewing', prompt: QUICK_ACTIONS[7].prompt },
  ]
  
  shortActions.forEach(action => {
    const btn = createQuickActionButton(action.label, action.prompt, false)
    buttonsContainer.appendChild(btn)
  })
  
  defaultContainer.appendChild(buttonsContainer)
  quickActionsContainer.appendChild(defaultContainer)
  
  // Insert before the editor row
  editorRow.parentNode?.insertBefore(quickActionsContainer, editorRow)
  
  // Set up listener for compose field changes
  if (messageEditor) {
    let debounceTimer: ReturnType<typeof setTimeout>
    let lastContent = ''
    
    const updateContextualSuggestions = () => {
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        const content = messageEditor.innerText || ''
        // Only update if content actually changed
        if (content !== lastContent) {
          lastContent = content
          console.log('[QuickActions] Content changed, updating suggestions:', content.substring(0, 50))
          renderContextualSuggestions(content)
        }
      }, 200)
    }
    
    // Multiple event listeners to catch all changes
    messageEditor.addEventListener('input', updateContextualSuggestions)
    messageEditor.addEventListener('keyup', updateContextualSuggestions)
    messageEditor.addEventListener('paste', updateContextualSuggestions)
    messageEditor.addEventListener('blur', updateContextualSuggestions)
    
    // Also use MutationObserver for contenteditable changes
    const observer = new MutationObserver(updateContextualSuggestions)
    observer.observe(messageEditor, { 
      childList: true, 
      subtree: true, 
      characterData: true 
    })
    
    // Initial check
    setTimeout(updateContextualSuggestions, 100)
  }
  
  console.log('[MessagesHelper] Quick actions bar injected')
}

function createQuickActionButton(label: string, prompt: string, isContextual: boolean): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'btn btn-xs smart-assistant-qa-btn'
  btn.textContent = label
  
  const contextualStyle = `
    background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
    color: white;
    border: none;
    border-radius: 4px;
    padding: 3px 8px;
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
    transition: all 0.15s ease;
    box-shadow: 0 1px 2px rgba(139, 92, 246, 0.3);
    white-space: nowrap;
  `
  
  const defaultStyle = `
    background: #f9fafb;
    color: #4b5563;
    border: 1px solid #e5e7eb;
    border-radius: 4px;
    padding: 2px 6px;
    font-size: 10px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  `
  
  const hoverStyle = `
    background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
    color: white;
    border: 1px solid #8b5cf6;
    border-radius: 4px;
    padding: 2px 6px;
    font-size: 10px;
    font-weight: 500;
    cursor: pointer;
    transition: all 0.15s ease;
    white-space: nowrap;
  `
  
  if (isContextual) {
    btn.setAttribute('style', contextualStyle)
    btn.onmouseenter = () => {
      btn.style.transform = 'scale(1.02)'
      btn.style.boxShadow = '0 2px 4px rgba(139, 92, 246, 0.4)'
    }
    btn.onmouseleave = () => {
      btn.style.transform = 'scale(1)'
      btn.style.boxShadow = '0 1px 2px rgba(139, 92, 246, 0.3)'
    }
  } else {
    btn.setAttribute('style', defaultStyle)
    btn.onmouseenter = () => {
      btn.setAttribute('style', hoverStyle)
    }
    btn.onmouseleave = () => {
      btn.setAttribute('style', defaultStyle)
    }
  }
  
  btn.onclick = async (e) => {
    e.preventDefault()
    e.stopPropagation()
    await handleQuickAction(prompt, btn)
  }
  
  return btn
}

function renderContextualSuggestions(content: string) {
  const contextualContainer = document.getElementById('smart-assistant-contextual')
  const ctxBtnsWrapper = document.getElementById('smart-assistant-ctx-btns')
  
  if (!contextualContainer || !ctxBtnsWrapper) {
    return
  }
  
  const suggestions = getContextualSuggestions(content)
  
  if (suggestions.length === 0) {
    contextualContainer.setAttribute('style', `
      display: none;
      align-items: center;
      gap: 6px;
      margin-bottom: 6px;
      padding-bottom: 6px;
      border-bottom: 1px dashed rgba(139, 92, 246, 0.2);
    `)
    return
  }
  
  // Show contextual container
  contextualContainer.setAttribute('style', `
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 6px;
    padding-bottom: 6px;
    border-bottom: 1px dashed rgba(139, 92, 246, 0.2);
  `)
  
  // Clear and populate contextual suggestions
  ctxBtnsWrapper.innerHTML = ''
  
  suggestions.forEach(suggestion => {
    const btn = createQuickActionButton(suggestion.label, suggestion.prompt, true)
    ctxBtnsWrapper.appendChild(btn)
  })
}

async function handleQuickAction(prompt: string, btn: HTMLButtonElement) {
  const composeField = document.querySelector('p[ng-model="newEmail.message"]') as HTMLElement
  if (!composeField) {
    alert('Please open the compose email section first')
    return
  }
  
  const currentContent = composeField.innerText?.trim() || ''
  const currentHtml = composeField.innerHTML || ''
  
  // Store current content for undo
  lastContentBeforeEnhance = currentHtml
  
  // Get API key and model from settings
  let apiKey = ''
  let gptModel = 'gpt-5.2'
  if (typeof chrome !== 'undefined' && chrome.storage?.sync && isExtensionContextValid()) {
    const settings = await new Promise<{ apiKey: string; model: string }>((resolve) => {
      safeStorageGet(['aiReviewSettings'], (result) => {
        const aiSettings = result.aiReviewSettings as { openaiApiKey?: string; gptModel?: string } | undefined
        resolve({
          apiKey: aiSettings?.openaiApiKey || '',
          model: aiSettings?.gptModel || 'gpt-5.2'
        })
      })
    })
    apiKey = settings.apiKey
    gptModel = settings.model
  }
  
  if (!apiKey) {
    alert('Please add your OpenAI API key in the AI Admin Assistant settings')
    return
  }
  
  // Get booking context
  const toField = document.querySelector('[ng-if="::!userIsInternal"] .col-sm-18 span') as HTMLElement
  const customerName = toField?.textContent?.replace(/<.*>/, '').split('<')[0].trim() || 'Customer'
  
  const fromField = document.querySelector('.new-email tr:first-child .col-sm-18') as HTMLElement
  const venueName = fromField?.textContent?.trim()?.split('\n')[0] || SITE_CONFIG.defaultVenueName
  
  // Show loading state
  const originalText = btn.textContent || ''
  btn.textContent = '⏳...'
  btn.disabled = true
  
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: gptModel,
        messages: [{
          role: 'system',
          content: `You are writing booking emails for a pub/venue. YOU ARE THE VENUE - write in FIRST PERSON.

Customer: ${customerName}

CRITICAL - FIRST PERSON ONLY:
- ALWAYS use "we", "us", "our" - NEVER use the venue name in the email body
- ❌ WRONG: "Thank you for considering The Old Crown Riverside"
- ❌ WRONG: "The Old Crown would be delighted"
- ✅ CORRECT: "Thank you for your enquiry"
- ✅ CORRECT: "We would be delighted to host"
- ✅ CORRECT: "Thank you for considering us"
- NEVER write "The Old Crown" or "Old Crown Riverside" in the email - only use "we/us/our"

IMPORTANT - UNDERSTAND THE USER'S INPUT:
The user's input is INSTRUCTIONS/NOTES telling you what to write about, NOT a draft to rephrase.

CRITICAL - ONLY INCLUDE RELEVANT INFORMATION:
- ONLY mention things the user specifically asked about or that are directly relevant
- If they ask about buffet → mention buffet. Do NOT randomly add info about set menus, preorders, etc.
- If they ask about a room → mention that room's deposit. Do NOT explain all policies unprompted.
- Keep it concise - don't pad emails with unnecessary policy explanations
- If they want attachments → say "Please find attached..." - don't explain preorder deadlines unless asked

VENUE KNOWLEDGE (only use when relevant):
- Holst Room: Semi-private, ~25 guests, <strong>£100 deposit</strong> (refundable 72hrs before), NO minimum spend
- Melrose Room: Private, river views, 40 seated/80 standing, <strong>£1,500 min spend</strong> (Fri-Sun), <strong>£200 deposit</strong> (refundable 7 days before)
- Bolan Dining Room: 80 seated/100 standing
- Jazz Room: 80 standing, DJ/live band
- Preorders: Only mention if they're ordering set menus, canapés, or buffets
- We do NOT host 18th or 21st birthday parties
- We do NOT take large private functions on Sundays

CRITICAL - ATTACHMENTS ARE SENT NOW, NOT LATER:
When the user mentions sending/attaching something, the attachment IS BEING SENT WITH THIS EMAIL.
- CORRECT: "Please find attached our <strong>buffet menu</strong>"
- CORRECT: "I have attached our <strong>wine list</strong> for your viewing"
- CORRECT: "Please see the attached <strong>photo of the Holst Room</strong>"
- WRONG: "I will send over the details shortly" ❌
- WRONG: "I'll include a photo" ❌
Always use "attached/included" (NOT future tense) and BOLD the attachment names.

FORMATTING:
- Use British English
- Use <strong>bold</strong> for: amounts, dates, room names, deadlines, AND attachment names
- Be warm, friendly, professional
- DO NOT add "Dear" or "Hi" greeting - system adds it

SIGN-OFF (CRITICAL):
- Look for sign-off instructions (e.g., "sign off as Ben")
- The sign-off name MUST be bold: "Warmest regards,<br><br><strong>Ben</strong>"
- If no name specified, use: "Warmest regards,<br><br><strong>The Team</strong>"
- NEVER use the venue name in the sign-off
- Return ONLY the email body with HTML formatting`
        }, {
          role: 'user',
          content: `TASK: ${prompt}

USER'S NOTES/INSTRUCTIONS:
${currentContent || '(none provided)'}

Write a complete, professional email based on the task and notes above. Include actual venue details and policies - don't just promise to send information later.`
        }],
        max_tokens: 1000,
        temperature: 0.7
      }),
    })
    
    if (!response.ok) {
      throw new Error(`API error: ${response.status}`)
    }
    
    const data = await response.json()
    let newContent = data.choices?.[0]?.message?.content || ''
    
    if (newContent) {
      // Convert markdown to HTML
      newContent = newContent.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      newContent = newContent.replace(/\*([^*]+)\*/g, '<em>$1</em>')
      
      // Overwrite the compose field with enhanced content
      composeField.innerHTML = newContent.replace(/\n/g, '<br>')
      
      // Trigger Angular updates
      composeField.dispatchEvent(new Event('input', { bubbles: true }))
      composeField.dispatchEvent(new Event('change', { bubbles: true }))
      composeField.classList.remove('medium-editor-placeholder')
      
      // Auto-select attachments based on content
      await autoSelectAttachments(newContent)
      
      // Show undo button
      showUndoButton()
    }
  } catch (err) {
    console.error('[QuickAction] Error:', err)
    alert('Error generating content. Please try again.')
    // Clear stored content on error
    lastContentBeforeEnhance = null
  } finally {
    btn.textContent = originalText
    btn.disabled = false
  }
}

function init() {
  // Check if already initialized
  if (document.getElementById("smart-assistant-root")) {
    return
  }

  // Create container
const rootElement = document.createElement("div")
  rootElement.id = "smart-assistant-root"
  rootElement.style.cssText = `
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    width: 0 !important;
    height: 0 !important;
    z-index: 2147483647 !important;
    pointer-events: none !important;
  `
document.body.appendChild(rootElement)

  // Create button container (outside iframe, always interactive)
  const buttonContainer = document.createElement("div")
  buttonContainer.id = "smart-assistant-button"
  buttonContainer.style.cssText = `
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    width: 100% !important;
    height: 100% !important;
    z-index: 2147483647 !important;
    pointer-events: none !important;
  `
  document.body.appendChild(buttonContainer)

  // Render floating button
  const buttonRoot = ReactDOM.createRoot(buttonContainer)
  buttonRoot.render(
  <React.StrictMode>
      <FloatingButton />
    </React.StrictMode>
  )

  // Create iframe for the overlay UI
  const iframe = document.createElement("iframe")
  iframe.id = "smart-assistant-iframe"
  iframe.src = chrome.runtime.getURL("overlay.html")
  iframe.style.cssText = `
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    width: 100% !important;
    height: 100% !important;
    border: none !important;
    background: transparent !important;
    pointer-events: none !important;
    z-index: 2147483646 !important;
    display: none !important;
    color-scheme: normal !important;
  `
  iframe.setAttribute("allowtransparency", "true")
  rootElement.appendChild(iframe)

  // Detect current page type
  function detectCurrentPage(): { site: string; subPage: string } {
    const hostname = window.location.hostname
    const pathname = window.location.pathname
    
    if (hostname.includes("reputation")) {
      return { site: "reputation", subPage: "" }
    } else if (hostname.includes("designmynight") || hostname.includes("collins")) {
      if (pathname.includes("site-rules")) {
        return { site: "collins", subPage: "preorders" }
      } else if (pathname.includes("run-sheet") || pathname.includes("runsheet")) {
        return { site: "collins", subPage: "runsheet" }
      } else if (pathname.includes("messages") || pathname.includes("inbox")) {
        return { site: "collins", subPage: "messages" }
      }
      return { site: "collins", subPage: "runsheet" }
    } else if (hostname.includes("propcom")) {
      // Check if we're on the events page
      if (pathname.includes("/admin/events")) {
        return { site: "propellerevents", subPage: "events" }
      }
      // Otherwise it's the menus page
      return { site: "propcom", subPage: "" }
    } else if (hostname === SITE_CONFIG.atreemoEditorHost) {
      return { site: "atreemo", subPage: pathname.includes("/Campaigns/DesignCampaign") ? "design-campaign" : "" }
    } else if (pathname.includes("/wp-admin") && (pathname.includes("wp-events") || window.location.search.includes("wp-events"))) {
      return { site: "wpevents", subPage: "add-event" }
    }
    return { site: "unknown", subPage: "" }
  }

  // Atreemo helper functions
  function isAtreemoDesignCampaignPage(): boolean {
    return window.location.hostname === SITE_CONFIG.atreemoEditorHost && 
           window.location.pathname.includes("/Campaigns/DesignCampaign")
  }

  function getAtreemoCampaignId(): string | null {
    const params = new URLSearchParams(window.location.search)
    return params.get("id")
  }

  // Wait helper
  const waitMs = (ms: number) => new Promise(r => setTimeout(r, ms))
  
  // Find an element by various selectors with fallbacks
  function findElement(selectors: string[]): HTMLElement | null {
    for (const sel of selectors) {
      const el = document.querySelector(sel) as HTMLElement | null
      if (el) return el
    }
    return null
  }

  // Click the "HTML Snippet Layout" block in Atreemo's Sections panel
  async function clickHtmlSnippetBlock(): Promise<boolean> {
    console.log("[Atreemo Automator] Looking for HTML Snippet Layout block...")
    
    // Find the Sections panel items - look for "HTML Snippet" text
    const allElements = document.querySelectorAll('[class*="section"], [class*="block"], [class*="item"], div, span')
    
    for (const el of allElements) {
      const text = (el.textContent || '').toLowerCase()
      if (text.includes('html snippet') && text.length < 50) {
        console.log("[Atreemo Automator] Found HTML Snippet block, clicking...")
        ;(el as HTMLElement).click()
        await waitMs(1000)
        return true
      }
    }
    
    // Alternative: look for images with alt text
    const images = document.querySelectorAll('img[alt*="HTML"], img[title*="HTML"]')
    if (images.length > 0) {
      const parent = images[0].parentElement
      if (parent) {
        console.log("[Atreemo Automator] Clicking HTML Snippet via image parent...")
        parent.click()
        await waitMs(1000)
        return true
      }
    }
    
    console.warn("[Atreemo Automator] HTML Snippet block not found")
    return false
  }

  // Find and fill an HTML input dialog/modal
  async function fillHtmlDialog(html: string): Promise<boolean> {
    console.log("[Atreemo Automator] Looking for HTML input dialog...")
    
    // Wait for dialog/modal to appear
    await waitMs(500)
    
    // Look for textarea in modal/dialog
    const modals = document.querySelectorAll('[class*="modal"], [class*="dialog"], [class*="popup"], [role="dialog"]')
    
    for (const modal of modals) {
      const textarea = modal.querySelector('textarea') as HTMLTextAreaElement | null
      if (textarea) {
        console.log("[Atreemo Automator] Found textarea in modal")
        textarea.value = html
        textarea.dispatchEvent(new Event("input", { bubbles: true }))
        textarea.dispatchEvent(new Event("change", { bubbles: true }))
        
        // Look for Save/Apply/OK button
        const buttons = modal.querySelectorAll('button, [role="button"]')
        for (const btn of buttons) {
          const text = (btn.textContent || '').toLowerCase()
          if (text.includes('save') || text.includes('apply') || text.includes('ok') || text.includes('add')) {
            console.log("[Atreemo Automator] Clicking save button...")
            ;(btn as HTMLElement).click()
            return true
          }
        }
        return true
      }
      
      // Also check for contenteditable or code editor
      const codeEditor = modal.querySelector('[contenteditable="true"], .CodeMirror, .ace_editor, [class*="code"]') as HTMLElement | null
      if (codeEditor) {
        console.log("[Atreemo Automator] Found code editor in modal")
        if (codeEditor.classList.contains('CodeMirror')) {
          // CodeMirror editor
          const cm = (codeEditor as any).CodeMirror
          if (cm) {
            cm.setValue(html)
            return true
          }
        }
        codeEditor.innerHTML = html
        codeEditor.dispatchEvent(new Event("input", { bubbles: true }))
        return true
      }
    }
    
    // No modal found, look for any textarea on page
    const textareas = document.querySelectorAll('textarea')
    for (const ta of textareas) {
      if (ta.offsetParent) { // Is visible
        console.log("[Atreemo Automator] Found visible textarea")
        ;(ta as HTMLTextAreaElement).value = html
        ta.dispatchEvent(new Event("input", { bubbles: true }))
        ta.dispatchEvent(new Event("change", { bubbles: true }))
        return true
      }
    }
    
    return false
  }

  // Type for content blocks
  type ContentBlock = {
    headline: string
    bodyText: string
    buttonText: string
    buttonUrl: string
  }

  // Function to add a new content section by clicking "image heading text button" in the Sections panel
  async function duplicateSection(): Promise<boolean> {
    console.log("[Atreemo Automator] Adding new content section...")
    
    // Strategy 1: Click the "image heading text button" block in the Sections panel
    // This adds a new content section with headline, body text, and button placeholders
    
    // Look for the Sections panel content
    const sectionPanel = document.querySelector('[role="tabpanel"]')
    if (sectionPanel) {
      console.log("[Atreemo Automator] Found Sections panel")
      
      // Find all clickable items in the sections panel
      const allElements = sectionPanel.querySelectorAll('*')
      for (const el of allElements) {
        const text = el.textContent?.toLowerCase() || ''
        // Look for the "image heading text button" block
        if (text.includes('image heading text button') && !text.includes('blocks')) {
          // Find the closest clickable parent (img or container)
          const clickTarget = el.closest('div') || el.previousElementSibling || el
          if (clickTarget) {
            console.log("[Atreemo Automator] Found 'image heading text button' block, clicking...")
            ;(clickTarget as HTMLElement).click()
            await waitMs(1500)
            console.log("[Atreemo Automator] New content section added!")
            return true
          }
        }
      }
      
      // Alternative: Look for img elements with text sibling containing the block name
      const imgs = sectionPanel.querySelectorAll('img')
      for (const img of imgs) {
        const nextText = img.nextSibling?.textContent?.toLowerCase() || ''
        const prevText = img.previousSibling?.textContent?.toLowerCase() || ''
        if (nextText.includes('image heading text') || prevText.includes('image heading text')) {
          console.log("[Atreemo Automator] Found content block via img, clicking...")
          ;(img as HTMLElement).click()
          await waitMs(1500)
          console.log("[Atreemo Automator] New content section added!")
          return true
        }
      }
    }
    
    // Strategy 2: Try to find duplicate button directly (original approach)
    console.log("[Atreemo Automator] Trying to find duplicate button...")
    
    // Look for any duplicate button that might be visible
    let duplicateBtn = document.querySelector('[data-action="duplicate"]') as HTMLElement
    if (!duplicateBtn) {
      duplicateBtn = document.querySelector('.fa-clone, [class*="fa-clone"]') as HTMLElement
    }
    if (!duplicateBtn) {
      duplicateBtn = document.querySelector('[title="Duplicate"]') as HTMLElement
    }
    
    if (duplicateBtn) {
      console.log("[Atreemo Automator] Found duplicate button, clicking...")
      duplicateBtn.click()
      await waitMs(1000)
      console.log("[Atreemo Automator] Section duplicated!")
      return true
    }
    
    // Strategy 3: Try to trigger hover on content sections to make duplicate button appear
    const tinyMceIframes = document.querySelectorAll('iframe.tox-edit-area__iframe, iframe[id*="ifr"]')
    for (const iframe of tinyMceIframes) {
      try {
        const iframeDoc = (iframe as HTMLIFrameElement).contentDocument
        if (!iframeDoc?.body) continue
        
        const bodyText = iframeDoc.body.innerText?.toLowerCase() || ''
        
        // Only target iframes with placeholder content
        if (bodyText.includes('add your headline') || bodyText.includes('lorem ipsum')) {
          console.log("[Atreemo Automator] Found content iframe, triggering hover...")
          
          // Click on the iframe to select it
          ;(iframe as HTMLElement).click()
          await waitMs(500)
          
          // Look for duplicate button again
          duplicateBtn = document.querySelector('[data-action="duplicate"]') as HTMLElement
          if (!duplicateBtn) {
            duplicateBtn = document.querySelector('.fa-clone, [class*="fa-clone"]') as HTMLElement
          }
          if (!duplicateBtn) {
            duplicateBtn = document.querySelector('[title="Duplicate"]') as HTMLElement
          }
          
          if (duplicateBtn) {
            console.log("[Atreemo Automator] Found duplicate button after hover, clicking...")
            duplicateBtn.click()
            await waitMs(1000)
            console.log("[Atreemo Automator] Section duplicated!")
            return true
          }
        }
      } catch (e) {
        // Skip inaccessible iframes
      }
    }
    
    console.log("[Atreemo Automator] Could not add/duplicate section")
    return false
  }

  // WP Events form automation - fill in event details
  interface WPEventData {
    enabled: boolean
    featured: boolean
    title: string
    description: string
    startDateTime: string
    endDateTime: string
    moreInfoUri: string
    bookNowUri: string
    price: string
    recurrenceType: string
    recurrenceEndDate: string
    recurrenceDayOfWeek: string
    recurrenceDayOfMonth: string
    recurrenceNthWeekDay: string
    tags: string[]
  }

  // Helper function to click the "Add Event" button
  function clickAddEventButton(): boolean {
    console.log("[WP Events] Looking for 'Add Event' button...")
    
    // Look for the "Add Event" button with various selectors
    const buttonSelectors = [
      'button.btn',
      'a.btn',
      '.btn',
      'button[type="button"]',
      'a[href*="add"]',
      'button[data-action="add"]',
      '.wp-events-add-button',
      '[class*="add-event"]',
      '[class*="add-new"]'
    ]
    
    for (const selector of buttonSelectors) {
      const buttons = document.querySelectorAll(selector)
      for (const btn of buttons) {
        const text = btn.textContent?.trim().toLowerCase() || ''
        const ariaLabel = btn.getAttribute('aria-label')?.toLowerCase() || ''
        const title = btn.getAttribute('title')?.toLowerCase() || ''
        
        if (text.includes('add event') || 
            text === 'add event' || 
            text === 'add new event' ||
            text === 'new event' ||
            ariaLabel.includes('add event') ||
            title.includes('add event')) {
          console.log("[WP Events] Found 'Add Event' button, clicking...", btn)
          ;(btn as HTMLElement).click()
          return true
        }
      }
    }
    
    // Also try to find by exact text content
    const allButtons = document.querySelectorAll('button, a.btn, .btn')
    for (const btn of allButtons) {
      if (btn.textContent?.trim() === 'Add Event') {
        console.log("[WP Events] Found exact 'Add Event' button, clicking...")
        ;(btn as HTMLElement).click()
        return true
      }
    }
    
    console.log("[WP Events] Could not find 'Add Event' button")
    return false
  }

  // Helper function to check if form fields are visible
  function areEventFormFieldsVisible(): boolean {
    const eventsApp = document.querySelector('#events-app')
    if (!eventsApp) return false
    
    // Check for key form fields
    const titleField = eventsApp.querySelector('input[name="title"]')
    const descField = eventsApp.querySelector('textarea[name="description"]')
    const startField = eventsApp.querySelector('input[name="startDateTime"]')
    
    return !!(titleField || descField || startField)
  }

  function applyWPEventToForm(eventData: WPEventData): { success: boolean; message: string } {
    console.log("[WP Events] Starting form fill...", eventData)
    
    try {
      // Find the events app container
      let eventsApp = document.querySelector('#events-app')
      if (!eventsApp) {
        return { success: false, message: "Events form not found. Make sure you're on the Add Event page." }
      }

      // Check if form fields are visible, if not try to click "Add Event" button
      if (!areEventFormFieldsVisible()) {
        console.log("[WP Events] Form fields not visible, attempting to click 'Add Event' button...")
        const clicked = clickAddEventButton()
        
        if (clicked) {
          // Return a message asking to try again after a short delay
          return { 
            success: false, 
            message: "Clicked 'Add Event' button to open the form. Please try again in a moment." 
          }
        } else {
          return { 
            success: false, 
            message: "Form fields not found. Please click the 'Add Event' button manually and try again." 
          }
        }
      }

      let fieldsSet = 0

      // Helper to set input value and trigger events
      const setInputValue = (name: string, value: string): boolean => {
        const input = eventsApp!.querySelector(`input[name="${name}"], textarea[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement
        if (input) {
          input.value = value
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.dispatchEvent(new Event('change', { bubbles: true }))
          fieldsSet++
          return true
        }
        return false
      }

      // Helper to set select value
      const setSelectValue = (name: string, value: string): boolean => {
        const select = eventsApp!.querySelector(`select[name="${name}"]`) as HTMLSelectElement
        if (select && value) {
          select.value = value
          select.dispatchEvent(new Event('change', { bubbles: true }))
          fieldsSet++
          return true
        }
        return false
      }

      // Helper to set checkbox
      const setCheckbox = (name: string, checked: boolean): boolean => {
        const checkbox = eventsApp!.querySelector(`input[name="${name}"][type="checkbox"]`) as HTMLInputElement
        if (checkbox) {
          if (checkbox.checked !== checked) {
            checkbox.click()
          }
          fieldsSet++
          return true
        }
        return false
      }

      // Set enabled/featured checkboxes
      setCheckbox('enabled', eventData.enabled)
      setCheckbox('featured', eventData.featured)

      // Set basic fields
      setInputValue('title', eventData.title)
      setInputValue('description', eventData.description)
      setInputValue('startDateTime', eventData.startDateTime)
      setInputValue('endDateTime', eventData.endDateTime)
      setInputValue('moreInfoUri', eventData.moreInfoUri)
      setInputValue('bookNowUri', eventData.bookNowUri)
      setInputValue('price', eventData.price)

      // Set recurrence fields
      setSelectValue('recurrence[type]', eventData.recurrenceType)
      
      if (eventData.recurrenceType !== 'none') {
        setInputValue('recurrence[endDate]', eventData.recurrenceEndDate)
        setSelectValue('recurrence[dayOfWeek]', eventData.recurrenceDayOfWeek)
        setSelectValue('recurrence[dayOfMonth]', eventData.recurrenceDayOfMonth)
        setSelectValue('recurrence[nthWeekDayOfMonth]', eventData.recurrenceNthWeekDay)
      }

      // Set tags (checkboxes)
      eventData.tags.forEach(tagId => {
        const tagCheckbox = eventsApp!.querySelector(`input[id="${tagId}"]`) as HTMLInputElement
        if (tagCheckbox && !tagCheckbox.checked) {
          tagCheckbox.click()
          fieldsSet++
        }
      })

      // Auto-select venue if there's only one (e.g. a single-venue site)
      const venueCheckboxes = eventsApp.querySelectorAll('input[name^="venues"]') as NodeListOf<HTMLInputElement>
      if (venueCheckboxes.length === 1 && !venueCheckboxes[0].checked) {
        venueCheckboxes[0].click()
        fieldsSet++
      }

      console.log(`[WP Events] Form fill complete. ${fieldsSet} fields set.`)
      return { 
        success: true, 
        message: `Event form filled successfully! ${fieldsSet} fields populated. Review and click Update to save.` 
      }
    } catch (error) {
      console.error("[WP Events] Error filling form:", error)
      return { 
        success: false, 
        message: error instanceof Error ? error.message : "Failed to fill form" 
      }
    }
  }

  // Propeller Events form automation - fill in event details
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

  /**
   * Helper to convert date format YYYY-MM-DD + time HH:MM => "YYYY-MM-DD HH:mm" for datetime-local input
   */
  function formatPropellerDateTime(date: string, time: string): string {
    if (!date) return ""
    if (!time) time = "00:00"
    
    // Ensure proper format
    const [hours, minutes] = time.split(":")
    const paddedHours = hours.padStart(2, "0")
    const paddedMinutes = (minutes || "00").padStart(2, "0")
    
    return `${date} ${paddedHours}:${paddedMinutes}`
  }

  /**
   * Remove readonly attribute and set value with proper event dispatching
   */
  async function forceSetDateTime(selector: string, dateTimeVal: string): Promise<void> {
    const el = document.querySelector(selector) as HTMLInputElement
    if (!el) return
    
    // Remove readonly
    el.removeAttribute("readonly")
    
    // Set value and dispatch events
    el.value = dateTimeVal
    el.dispatchEvent(new Event("focus", { bubbles: true }))
    el.dispatchEvent(new Event("input", { bubbles: true }))
    el.dispatchEvent(new Event("change", { bubbles: true }))
    el.dispatchEvent(new Event("dp.change", { bubbles: true }))
    el.dispatchEvent(new Event("blur", { bubbles: true }))
    
    // Short wait for scripts to process
    await new Promise(resolve => setTimeout(resolve, 200))
  }

  function applyPropellerEventToForm(eventData: PropellerEventData): { success: boolean; message: string } {
    console.log("[Propeller Events] Starting form fill...", eventData)
    
    try {
      let fieldsSet = 0

      // Helper to set input value and trigger events
      const setInputValue = (selector: string, value: string): boolean => {
        const input = document.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement
        if (input) {
          input.value = value
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.dispatchEvent(new Event('change', { bubbles: true }))
          fieldsSet++
          return true
        }
        return false
      }

      // Helper to click element (calendar dropdown, status checkbox)
      const clickElement = (selector: string): boolean => {
        const el = document.querySelector(selector) as HTMLElement
        if (el) {
          el.click()
          fieldsSet++
          return true
        }
        return false
      }

      // Set title
      setInputValue("#name", eventData.title)

      // Set calendar to LEGACY
      const calendarDropdown = document.querySelector("div.js-dropdown a.btn.dropdown-toggle") as HTMLElement
      if (calendarDropdown) {
        calendarDropdown.click()
        
        // Wait a bit for dropdown to open, then select LEGACY
        setTimeout(() => {
          const legacyOption = document.querySelector('ul.js-options li a.js-option') as HTMLElement
          if (legacyOption && legacyOption.textContent?.includes("LEGACY")) {
            legacyOption.click()
            fieldsSet++
          }
        }, 100)
      }

      // Set status to Enabled (live_0 checkbox)
      const enabledCheckbox = document.querySelector("#live_0") as HTMLInputElement
      if (enabledCheckbox && !enabledCheckbox.checked) {
        enabledCheckbox.checked = true
        enabledCheckbox.dispatchEvent(new Event('change', { bubbles: true }))
        fieldsSet++
      }

      // Set description
      setInputValue("#description", eventData.description)

      // Format and set date/time fields
      const dtStart = formatPropellerDateTime(eventData.startDate, eventData.startTime)
      const dtEnd = formatPropellerDateTime(eventData.endDate || eventData.startDate, eventData.endTime)

      if (dtStart) {
        forceSetDateTime("#date_start", dtStart).then(() => {
          console.log("[Propeller Events] Start date/time set:", dtStart)
        })
      }

      if (dtEnd) {
        forceSetDateTime("#date_end", dtEnd).then(() => {
          console.log("[Propeller Events] End date/time set:", dtEnd)
        })
      }

      // Set recurrence to none
      const recurrenceSelect = document.querySelector("select#type") as HTMLSelectElement
      if (recurrenceSelect) {
        recurrenceSelect.value = "none"
        recurrenceSelect.dispatchEvent(new Event('change', { bubbles: true }))
        fieldsSet++
      }

      // Set booking link
      setInputValue("#booking_link", eventData.url || "")

      // Set price
      setInputValue("#price", eventData.price || "")

      // Poster image handling would require file upload which is complex in extensions
      // For now, we'll skip it and note in the message
      let posterNote = ""
      if (eventData.posterImage) {
        posterNote = " Note: Poster image URL provided but manual upload required."
      }

      console.log(`[Propeller Events] Form fill complete. ${fieldsSet} fields set.`)
      return { 
        success: true, 
        message: `Event form filled successfully! ${fieldsSet} fields populated.${posterNote} Review and click Save.` 
      }
    } catch (error) {
      console.error("[Propeller Events] Error filling form:", error)
      return { 
        success: false, 
        message: error instanceof Error ? error.message : "Failed to fill form" 
      }
    }
  }

  /**
   * Process queue of Propeller events - fill form, submit, wait, repeat
   */
  async function processPropellerEventsQueue(
    events: PropellerEventData[], 
    iframe: HTMLIFrameElement
  ): Promise<void> {
    console.log(`[Propeller Events Queue] Starting queue processing for ${events.length} events`)
    
    let processedCount = 0
    let failedCount = 0

    for (let i = 0; i < events.length; i++) {
      const event = events[i]
      
      try {
        // Update progress
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-propeller-events-auto-add-progress",
          progress: {
            current: i,
            total: events.length,
            status: `Processing "${event.title}"...`
          }
        }, "*")

        console.log(`[Propeller Events Queue] Processing event ${i + 1}/${events.length}: ${event.title}`)

        // Fill the form
        const fillResult = applyPropellerEventToForm(event)
        
        if (!fillResult.success) {
          console.error(`[Propeller Events Queue] Failed to fill form for "${event.title}":`, fillResult.message)
          failedCount++
          
          // Send result
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-propeller-events-apply-result",
            success: false,
            message: fillResult.message
          }, "*")
          
          continue
        }

        console.log(`[Propeller Events Queue] Form filled for "${event.title}", waiting before submit...`)
        
        // Wait for form to stabilize
        await new Promise(resolve => setTimeout(resolve, 1000))

        // Click the Save button
        const saveButton = document.querySelector('button[type="submit"].btn-primary') as HTMLButtonElement
        if (!saveButton) {
          console.error(`[Propeller Events Queue] Save button not found for "${event.title}"`)
          failedCount++
          
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-propeller-events-apply-result",
            success: false,
            message: "Save button not found"
          }, "*")
          
          continue
        }

        console.log(`[Propeller Events Queue] Clicking Save button for "${event.title}"...`)
        saveButton.click()

        // Wait for save to complete (look for success alert or page redirect)
        let saveSuccess = false
        for (let attempt = 0; attempt < 20; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 500))
          
          // Check for success alert
          const successAlert = document.querySelector('.alert-success')
          if (successAlert) {
            console.log(`[Propeller Events Queue] Save confirmed for "${event.title}"`)
            saveSuccess = true
            break
          }
          
          // Check if we're back on the events list (redirect after save)
          if (window.location.href.includes('/admin/events') && !window.location.href.includes('/create')) {
            console.log(`[Propeller Events Queue] Redirected after save for "${event.title}"`)
            saveSuccess = true
            break
          }
        }

        if (saveSuccess) {
          processedCount++
          
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-propeller-events-apply-result",
            success: true,
            message: `Event "${event.title}" added successfully`
          }, "*")

          // If we're not on the create page, navigate back
          if (!window.location.href.includes('/create')) {
            console.log(`[Propeller Events Queue] Navigating back to create page...`)
            window.location.href = 'https://my.propcom.co.uk/admin/events/create'
            
            // Wait for page to load
            await new Promise(resolve => setTimeout(resolve, 3000))
          }
          
          // Wait between events to prevent overwhelming the server
          if (i < events.length - 1) {
            console.log(`[Propeller Events Queue] Waiting 2 seconds before next event...`)
            await new Promise(resolve => setTimeout(resolve, 2000))
          }
        } else {
          console.error(`[Propeller Events Queue] Save timeout for "${event.title}"`)
          failedCount++
          
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-propeller-events-apply-result",
            success: false,
            message: "Save operation timed out"
          }, "*")
          
          // Reload the create page for next attempt
          window.location.href = 'https://my.propcom.co.uk/admin/events/create'
          await new Promise(resolve => setTimeout(resolve, 3000))
        }

      } catch (error) {
        console.error(`[Propeller Events Queue] Error processing "${event.title}":`, error)
        failedCount++
        
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-propeller-events-apply-result",
          success: false,
          message: error instanceof Error ? error.message : "Unknown error"
        }, "*")
      }
    }

    // Send completion message
    console.log(`[Propeller Events Queue] Queue complete. Processed: ${processedCount}, Failed: ${failedCount}`)
    iframe.contentWindow?.postMessage({
      type: "smart-assistant-propeller-events-auto-add-complete",
      totalProcessed: processedCount,
      totalFailed: failedCount
    }, "*")
  }

  // Main function to apply content blocks to Atreemo's visual editor
  async function applyContentToAtreemoEditor(blocks: ContentBlock[]): Promise<{ success: boolean; message: string }> {
    console.log("[Atreemo Automator] Starting content application...", blocks)
    
    if (!blocks || blocks.length === 0) {
      return { success: false, message: "No content blocks to apply" }
    }

    let totalApplied = 0
    const win = window as any

    // Helper: Check if element is inside our extension
    const isExtensionElement = (el: Element | null): boolean => {
      if (!el) return false
      return !!el.closest('#smart-assistant-overlay, #smart-assistant-container, [data-smart-assistant]')
    }

    // Process each block
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      const block = blocks[blockIndex]
      let appliedCount = 0
      
      console.log(`[Atreemo Automator] Processing block ${blockIndex + 1}/${blocks.length}:`, block.headline)

    // Strategy 1: Use TinyMCE API directly (most reliable)
    if (win.tinymce?.editors?.length > 0) {
      console.log("[Atreemo Automator] Found TinyMCE editors:", win.tinymce.editors.length)
      
      for (let i = 0; i < win.tinymce.editors.length; i++) {
        const editor = win.tinymce.editors[i]
        try {
          const content = editor.getContent()
          const lowerContent = content.toLowerCase()
          console.log(`[Atreemo Automator] Editor ${i} content preview:`, lowerContent.substring(0, 150))
          
          // Only process editors that contain placeholder content
          if (lowerContent.includes('add your headline here') || 
              lowerContent.includes('lorem ipsum') || 
              lowerContent.includes('your headline here')) {
            console.log(`[Atreemo Automator] Modifying editor ${i} - has placeholder content`)
            
            let newContent = content
            
            // Replace only the blockIndex-th occurrence of each placeholder
            let headlineOccurrence = 0
            newContent = newContent.replace(/add your headline( here)?/gi, (match: string) => {
              if (headlineOccurrence === blockIndex) {
                headlineOccurrence++
                return block.headline
              }
              headlineOccurrence++
              return match
            })
            
            let bodyOccurrence = 0
            // Replace lorem ipsum (first part of body placeholder)
            newContent = newContent.replace(/lorem ipsum[^<]*/gi, (match: string) => {
              if (bodyOccurrence === blockIndex) {
                bodyOccurrence++
                return block.bodyText
              }
              bodyOccurrence++
              return match
            })
            
            // Also remove vestibulum malesuada paragraph (second part of body placeholder) for the same block
            // First try to remove whole containing element, then fallback to just the text
            let vestibulumOccurrence = 0
            // Try to match and remove the entire paragraph/div containing vestibulum
            newContent = newContent.replace(/<(p|div|span)[^>]*>([^<]*vestibulum malesuada[^<]*)<\/\1>/gi, (match: string) => {
              if (vestibulumOccurrence === blockIndex) {
                vestibulumOccurrence++
                return '' // Remove entire element
              }
              vestibulumOccurrence++
              return match
            })
            // Fallback: if still present, just remove the text
            vestibulumOccurrence = 0
            newContent = newContent.replace(/vestibulum malesuada[^<]*/gi, (match: string) => {
              if (vestibulumOccurrence === blockIndex) {
                vestibulumOccurrence++
                return ''
              }
              vestibulumOccurrence++
              return match
            })
            
            // Only save if we actually made changes
            if (newContent !== content) {
              editor.setContent(newContent)
              editor.save()
              appliedCount++
              console.log(`[Atreemo Automator] Applied content for block ${blockIndex + 1} via TinyMCE editor API`)
            }
            // Break after processing this editor
            break
          }
        } catch (e) {
          console.log(`[Atreemo Automator] Error with editor ${i}:`, e)
        }
      }
    }

    // Strategy 2: Find TinyMCE iframes and modify content
    if (appliedCount === 0) {
      const tinyMceIframes = document.querySelectorAll('iframe.tox-edit-area__iframe, iframe[id*="ifr"]')
      console.log("[Atreemo Automator] Found TinyMCE iframes:", tinyMceIframes.length)
      
      for (const iframe of tinyMceIframes) {
        // Skip our extension's iframes
        if (isExtensionElement(iframe)) continue
        
        try {
          const iframeDoc = (iframe as HTMLIFrameElement).contentDocument
          if (!iframeDoc) continue
          
          const bodyEl = iframeDoc.body
          if (!bodyEl) continue
          
          // Get only actual text content, not style/script content
          const visibleText = Array.from(bodyEl.querySelectorAll('td, p, div, span, h1, h2, h3'))
            .map(el => (el as HTMLElement).innerText)
            .join(' ')
            .toLowerCase()
          
          console.log("[Atreemo Automator] iframe visible text:", visibleText.substring(0, 100))
          
          if (visibleText.includes('add your headline here') || visibleText.includes('lorem ipsum')) {
            console.log("[Atreemo Automator] Found email content in iframe!")
            
            // Collect ALL placeholder nodes separately
            const textWalker = iframeDoc.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT, null)
            const headlineNodes: Text[] = []
            const loremNodes: Text[] = []      // First body paragraph
            const vestibulumNodes: Text[] = [] // Second body paragraph (to be removed)
            
            while (textWalker.nextNode()) {
              const node = textWalker.currentNode as Text
              const text = node.textContent?.toLowerCase() || ''
              
              if (text.includes('add your headline here') || text.includes('add your headline')) {
                headlineNodes.push(node)
              } else if (text.includes('lorem ipsum')) {
                loremNodes.push(node)
              } else if (text.includes('vestibulum malesuada')) {
                vestibulumNodes.push(node)
              }
            }
            
            console.log("[Atreemo Automator] Found headline:", headlineNodes.length, "lorem:", loremNodes.length, "vestibulum:", vestibulumNodes.length)
            
            // Replace only the blockIndex-th placeholder for each type
            const targetHeadlineIndex = Math.min(blockIndex, headlineNodes.length - 1)
            const targetLoremIndex = Math.min(blockIndex, loremNodes.length - 1)
            const targetVestibulumIndex = Math.min(blockIndex, vestibulumNodes.length - 1)
            
            if (targetHeadlineIndex >= 0 && headlineNodes[targetHeadlineIndex]) {
              const node = headlineNodes[targetHeadlineIndex]
              const text = node.textContent || ''
              node.textContent = text.replace(/add your headline( here)?/gi, block.headline)
              appliedCount++
              console.log(`[Atreemo Automator] Replaced headline #${targetHeadlineIndex + 1} for block ${blockIndex + 1}`)
            }
            
            if (targetLoremIndex >= 0 && loremNodes[targetLoremIndex]) {
              loremNodes[targetLoremIndex].textContent = block.bodyText
              appliedCount++
              console.log(`[Atreemo Automator] Replaced lorem ipsum #${targetLoremIndex + 1} for block ${blockIndex + 1}`)
            }
            
            // Remove the corresponding vestibulum paragraph (and its parent container)
            if (targetVestibulumIndex >= 0 && vestibulumNodes[targetVestibulumIndex]) {
              const vestibulumNode = vestibulumNodes[targetVestibulumIndex]
              // Try to remove the parent element (p, div, td, etc.) to eliminate empty space
              const parent = vestibulumNode.parentElement
              if (parent && (parent.tagName === 'P' || parent.tagName === 'DIV' || parent.tagName === 'SPAN')) {
                parent.remove()
              } else {
                // Fallback: just clear the text
                vestibulumNode.textContent = ''
              }
              console.log(`[Atreemo Automator] Removed vestibulum #${targetVestibulumIndex + 1} for block ${blockIndex + 1}`)
            }
            
            // Trigger change events
            bodyEl.dispatchEvent(new Event("input", { bubbles: true }))
            bodyEl.dispatchEvent(new Event("change", { bubbles: true }))
            
            // Break after processing this iframe
            if (appliedCount > 0) {
              console.log("[Atreemo Automator] Applied content to iframe, moving to next block")
              break
            }
          }
        } catch (e) {
          console.log("[Atreemo Automator] Could not access iframe:", e)
        }
      }
    }

    // Strategy 3: Search in nested iframes (Atreemo may use nested structure)
    if (appliedCount === 0) {
      console.log("[Atreemo Automator] Searching nested iframes...")
      
      let foundInNested = false
      const allIframes = document.querySelectorAll('iframe')
      for (const iframe of allIframes) {
        if (isExtensionElement(iframe)) continue
        if (foundInNested) break
        
        try {
          const iframeDoc = (iframe as HTMLIFrameElement).contentDocument
          if (!iframeDoc) continue
          
          // Look for nested iframes inside this iframe
          const nestedIframes = iframeDoc.querySelectorAll('iframe')
          for (const nested of nestedIframes) {
            try {
              const nestedDoc = (nested as HTMLIFrameElement).contentDocument
              if (!nestedDoc?.body) continue
              
              const bodyText = nestedDoc.body.innerText?.toLowerCase() || ''
              console.log("[Atreemo Automator] Nested iframe text:", bodyText.substring(0, 100))
              
              if (bodyText.includes('add your headline here') || bodyText.includes('lorem ipsum')) {
                // Collect ALL placeholder nodes separately
                const walker = nestedDoc.createTreeWalker(nestedDoc.body, NodeFilter.SHOW_TEXT, null)
                const headlineNodes: Text[] = []
                const loremNodes: Text[] = []
                const vestibulumNodes: Text[] = []
                
                while (walker.nextNode()) {
                  const node = walker.currentNode as Text
                  const text = node.textContent?.toLowerCase() || ''
                  
                  if (text.includes('add your headline')) {
                    headlineNodes.push(node)
                  } else if (text.includes('lorem ipsum')) {
                    loremNodes.push(node)
                  } else if (text.includes('vestibulum malesuada')) {
                    vestibulumNodes.push(node)
                  }
                }
                
                // Replace only the blockIndex-th placeholder for each type
                const targetHeadlineIndex = Math.min(blockIndex, headlineNodes.length - 1)
                const targetLoremIndex = Math.min(blockIndex, loremNodes.length - 1)
                const targetVestibulumIndex = Math.min(blockIndex, vestibulumNodes.length - 1)
                
                if (targetHeadlineIndex >= 0 && headlineNodes[targetHeadlineIndex]) {
                  const node = headlineNodes[targetHeadlineIndex]
                  const text = node.textContent || ''
                  node.textContent = text.replace(/add your headline( here)?/gi, block.headline)
                  appliedCount++
                }
                
                if (targetLoremIndex >= 0 && loremNodes[targetLoremIndex]) {
                  loremNodes[targetLoremIndex].textContent = block.bodyText
                  appliedCount++
                }
                
                // Remove the corresponding vestibulum paragraph (and its parent container)
                if (targetVestibulumIndex >= 0 && vestibulumNodes[targetVestibulumIndex]) {
                  const vestibulumNode = vestibulumNodes[targetVestibulumIndex]
                  const parent = vestibulumNode.parentElement
                  if (parent && (parent.tagName === 'P' || parent.tagName === 'DIV' || parent.tagName === 'SPAN')) {
                    parent.remove()
                  } else {
                    vestibulumNode.textContent = ''
                  }
                }
                
                if (appliedCount > 0) {
                  console.log(`[Atreemo Automator] Applied to nested iframe for block ${blockIndex + 1}`)
                  foundInNested = true
                  break
                }
              }
            } catch (e) {
              // Cross-origin iframe, skip
            }
          }
        } catch (e) {
          // Cross-origin iframe, skip
        }
      }
    }

    // Strategy 4: Direct DOM search (skip extension elements strictly)
    if (appliedCount === 0) {
      console.log("[Atreemo Automator] Trying direct DOM search...")
      
      // Only search within the main email editor area
      const editorArea = document.querySelector('.tox-tinymce, [class*="email-editor"], .email-preview, #emailEditorContainer')
      const searchRoot = editorArea || document.body
      
      const walker = document.createTreeWalker(searchRoot, NodeFilter.SHOW_TEXT, null)
      const textNodes: Text[] = []
      
      while (walker.nextNode()) {
        const node = walker.currentNode as Text
        const text = node.textContent?.toLowerCase() || ''
        
        // Skip empty nodes
        if (!text.trim()) continue
        
        // Skip nodes in our extension
        if (isExtensionElement(node.parentElement)) continue
        
        if (text.includes('add your headline here') || text.includes('lorem ipsum') || text.includes('vestibulum malesuada')) {
          textNodes.push(node)
        }
      }
      
      console.log("[Atreemo Automator] Found text nodes:", textNodes.length)
      
      // Only replace ONE headline, ONE lorem ipsum, and ONE vestibulum per block
      let headlineReplaced = false
      let loremReplaced = false
      let vestibulumReplaced = false
      
      for (const node of textNodes) {
        // Stop once we've replaced all three types
        if (headlineReplaced && loremReplaced && vestibulumReplaced) break
        
        const text = node.textContent || ''
        const lowerText = text.toLowerCase()
        
        if (!headlineReplaced && lowerText.includes('add your headline here')) {
          console.log("[Atreemo Automator] Replacing headline text, parent:", node.parentElement?.tagName)
          node.textContent = text.replace(/add your headline here/gi, block.headline)
          node.parentElement?.dispatchEvent(new Event("input", { bubbles: true }))
          appliedCount++
          headlineReplaced = true
        } else if (!loremReplaced && lowerText.includes('lorem ipsum')) {
          console.log("[Atreemo Automator] Replacing lorem ipsum, parent:", node.parentElement?.tagName)
          node.textContent = block.bodyText
          node.parentElement?.dispatchEvent(new Event("input", { bubbles: true }))
          appliedCount++
          loremReplaced = true
        } else if (!vestibulumReplaced && lowerText.includes('vestibulum malesuada')) {
          console.log("[Atreemo Automator] Removing vestibulum paragraph, parent:", node.parentElement?.tagName)
          // Remove the parent element to eliminate empty space
          const parent = node.parentElement
          if (parent && (parent.tagName === 'P' || parent.tagName === 'DIV' || parent.tagName === 'SPAN')) {
            parent.remove()
          } else {
            node.textContent = ''
            parent?.dispatchEvent(new Event("input", { bubbles: true }))
          }
          vestibulumReplaced = true
        }
      }
    }

      // Track applied count for this block
      if (appliedCount > 0) {
        totalApplied += appliedCount
        console.log(`[Atreemo Automator] Block ${blockIndex + 1} applied ${appliedCount} element(s)`)
      }
      
      // Wait before processing next block
      if (blockIndex < blocks.length - 1) {
        console.log("[Atreemo Automator] Waiting before next block...")
        await waitMs(500)
      }
    } // End of blocks loop

    // Copy all blocks to clipboard as fallback
    const allBlocksText = blocks.map((block, i) => 
      `--- BLOCK ${i + 1} ---\nHEADLINE:\n${block.headline}\n\nBODY TEXT:\n${block.bodyText}\n\nBUTTON TEXT:\n${block.buttonText}\n\nBUTTON URL:\n${block.buttonUrl}`
    ).join('\n\n')
    
    try {
      await navigator.clipboard.writeText(allBlocksText)
      console.log("[Atreemo Automator] All content copied to clipboard")
    } catch (e) {
      console.warn("[Atreemo Automator] Could not copy to clipboard")
    }

    if (totalApplied > 0) {
      return { 
        success: true, 
        message: `Applied ${totalApplied} content element(s) across ${blocks.length} block(s). Review and adjust in the editor.`
      }
    }
    
    return { 
      success: false, 
      message: `Content for ${blocks.length} block(s) copied to clipboard! Click on each headline/text in the email preview, then paste (Cmd/Ctrl+V).`
    }
  }

  // Send page info when iframe loads
  iframe.addEventListener("load", () => {
    const pageInfo = detectCurrentPage()
    console.log("[AI Admin Assistant] Sending page info to overlay:", pageInfo)
    iframe.contentWindow?.postMessage({
      type: "smart-assistant-page-info",
      ...pageInfo
    }, "*")
  })

  // Listen for messages from iframe
  window.addEventListener("message", async (event) => {
    const { data } = event

    if (data.type === "smart-assistant-overlay-state") {
      iframe.style.pointerEvents = data.isOpen ? "auto" : "none"
      iframe.style.display = data.isOpen ? "block" : "none"
    }

    // Send page info when overlay requests it
    if (data.type === "smart-assistant-get-page-info") {
      const pageInfo = detectCurrentPage()
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-page-info",
        ...pageInfo
      }, "*")
    }

    // Handle review detection request
    if (data.type === "smart-assistant-get-reviews") {
      const venueName = detectVenueNameFromPage()
      const reviewElements = findReviewElements()
      const reviews: Array<{ id: string; reviewerName: string; starRating: number; reviewContent: string }> = []

      detectedReviews.clear()
      reviewElements.forEach((el, index) => {
        const reviewData = extractReviewData(el, index)
        if (reviewData) {
          detectedReviews.set(reviewData.id, reviewData)
          reviews.push({
            id: reviewData.id,
            reviewerName: reviewData.reviewerName,
            starRating: reviewData.starRating,
            reviewContent: reviewData.reviewContent
          })
        }
      })

      iframe.contentWindow?.postMessage({
        type: "smart-assistant-reviews-data",
        reviews,
        venueName
      }, "*")
    }

    // Handle draft reply request
    if (data.type === "smart-assistant-draft-reply") {
      const { reviewId, settings } = data
      const reviewData = detectedReviews.get(reviewId)

      if (!reviewData) {
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-draft-error",
          reviewId,
          error: "Review not found"
        }, "*")
        return
      }

      try {
        const venueName = detectVenueNameFromPage()
        const reply = await generateAIResponse(reviewData, settings, venueName)
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-draft-result",
          reviewId,
          reply
        }, "*")
      } catch (error) {
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-draft-error",
          reviewId,
          error: error instanceof Error ? error.message : "Unknown error"
        }, "*")
      }
    }

    // Handle fill reply request
    if (data.type === "smart-assistant-fill-reply") {
      const { reviewId, reply } = data
      const reviewData = detectedReviews.get(reviewId)

      if (reviewData) {
        const field = findResponseField(reviewData.element)
        if (field) {
          fillResponseField(field, reply)
        }
      }
    }

    // Handle Collins helper - run keyword highlighting
    if (data.type === "smart-assistant-run-collins") {
      const { keywords, highlightFullSection, detectTurnovers } = data
      const result = runCollinsHelper(keywords, highlightFullSection, detectTurnovers)
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-collins-result",
        ...result
      }, "*")
    }

    // Handle Collins helper - clear highlights
    if (data.type === "smart-assistant-clear-collins") {
      clearCollinsHighlights()
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-collins-cleared"
      }, "*")
    }

    // Handle settings update from overlay
    if (data.type === "smart-assistant-inject-refresh-button") {
      const { keywords, highlightFullSection, detectTurnovers } = data
      updateCollinsSettings(keywords, highlightFullSection, detectTurnovers)
    }

    // Handle Collins Pre-orders - page info
    if (data.type === "smart-assistant-get-collins-preorders-info") {
      const isOnPreordersPage = isCollinsPreorderSettingsPage()
      iframe.contentWindow?.postMessage(
        {
          type: "smart-assistant-collins-preorders-page-info",
          isOnPreordersPage,
          url: window.location.href,
        },
        "*"
      )
    }

    // Handle Collins Pre-orders - automation request
    if (data.type === "smart-assistant-run-collins-preorders-automation") {
      const { jsonText } = data
      const progress = (msg: string) => {
        iframe.contentWindow?.postMessage(
          {
            type: "smart-assistant-collins-preorders-progress",
            message: msg,
          },
          "*"
        )
      }

      runCollinsPreordersAutomation(jsonText, { progress })
        .then(() => {
          iframe.contentWindow?.postMessage(
            {
              type: "smart-assistant-collins-preorders-complete",
              message: "✅ Pre-orders automation complete",
            },
            "*"
          )
        })
        .catch((error) => {
          console.error("[Collins Preorders] Automation error:", error)
          iframe.contentWindow?.postMessage(
            {
              type: "smart-assistant-collins-preorders-error",
              error: error instanceof Error ? error.message : "Unknown error",
            },
            "*"
          )
        })
    }

    // Handle Collins Pre-orders - menus builder automation request
    if (data.type === "smart-assistant-run-collins-preorders-menus") {
      const { jsonText } = data
      const progress = (msg: string) => {
        iframe.contentWindow?.postMessage(
          {
            type: "smart-assistant-collins-preorders-menus-progress",
            message: msg,
          },
          "*"
        )
      }

      runCollinsPreorderMenusAutomation(jsonText, { progress })
        .then(() => {
          iframe.contentWindow?.postMessage(
            {
              type: "smart-assistant-collins-preorders-menus-complete",
              message: "✅ Pre-order menus automation complete",
            },
            "*"
          )
        })
        .catch((error) => {
          console.error("[Collins Preorders][Menus] Automation error:", error)
          iframe.contentWindow?.postMessage(
            {
              type: "smart-assistant-collins-preorders-menus-error",
              error: error instanceof Error ? error.message : "Unknown error",
            },
            "*"
          )
        })
    }

    // Handle PropCom page info request
    if (data.type === "smart-assistant-get-propcom-info") {
      let pageType: "unknown" | "menus-list" | "menu-edit" = "unknown"
      let menusList: PropcomMenuListItem[] = []
      
      if (window.location.hostname === 'my.propcom.co.uk') {
        if (isPropcomMenusListPage()) {
          pageType = "menus-list"
          menusList = getMenusFromListPage()
        } else if (isPropcomMenuEditPage()) {
          pageType = "menu-edit"
        }
      }
      
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-propcom-page-info",
        pageType,
        menusList
      }, "*")
    }

    // Handle PropCom navigation request
    if (data.type === "smart-assistant-navigate") {
      window.location.href = data.url
    }

    // Handle PropCom automation request
    if (data.type === "smart-assistant-run-propcom-automation") {
      const { jsonText, dryRunNoSave } = data
      
      const progress = (msg: string) => {
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-propcom-progress",
          message: msg
        }, "*")
      }
      
      runPropcomMenuAutomation(jsonText, { progress, dryRunNoSave })
        .then(() => {
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-propcom-complete",
            message: dryRunNoSave ? "✅ Draft complete (NOT saved)" : "✅ Menu automation complete"
          }, "*")
        })
        .catch((error) => {
          console.error('[PropCom] Automation error:', error)
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-propcom-error",
            error: error instanceof Error ? error.message : "Unknown error"
          }, "*")
        })
    }

    // Handle Messages Helper - check if messages section exists
    if (data.type === "smart-assistant-check-messages") {
      const hasMessages = hasMessagesSection()
      const hasVisible = hasVisibleMessages()
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-messages-status",
        hasSection: hasMessages,
        hasMessages: hasVisible
      }, "*")
    }

    // Handle Messages Helper - dump all messages
    if (data.type === "smart-assistant-dump-messages") {
      const progress = (status: string) => {
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-messages-progress",
          status
        }, "*")
      }
      
      dumpAllMessages(progress)
        .then((result) => {
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-messages-result",
            ok: result.ok,
            messages: result.messages,
            error: result.error
          }, "*")
        })
        .catch((error) => {
          console.error('[MessagesHelper] Dump error:', error)
          iframe.contentWindow?.postMessage({
            type: "smart-assistant-messages-result",
            ok: false,
            error: error instanceof Error ? error.message : "Unknown error"
          }, "*")
        })
    }

    // Handle Messages Helper - check if compose email is open
    if (data.type === "smart-assistant-check-compose-email") {
      const composeSection = document.querySelector('[ng-if="screenValues.showComposeEmail"]') as HTMLElement
      const isOpen = composeSection && composeSection.offsetParent !== null
      const bookingDetails = getBookingDetailsFromPage()
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-compose-email-status",
        isOpen,
        bookingDetails
      }, "*")
    }

    // Handle Messages Helper - open compose email section
    if (data.type === "smart-assistant-open-compose-email") {
      const composeBtn = document.querySelector('button[ng-click="toggleComposeEmailSection()"]') as HTMLButtonElement
      if (composeBtn && !composeBtn.disabled) {
        composeBtn.click()
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-compose-email-opened",
          success: true
        }, "*")
      } else {
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-compose-email-opened",
          success: false,
          error: "Compose email button not found or disabled"
        }, "*")
      }
    }

    // Handle Messages Helper - fill email message
    if (data.type === "smart-assistant-fill-email") {
      const { message } = data
      const success = fillEmailMessage(message)
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-email-filled",
        success
      }, "*")
    }

    // Handle show draft email window
    if (data.type === "smart-assistant-show-draft-window") {
      showDraftEmailWindow()
    }

    // Handle Atreemo - get page info
    if (data.type === "smart-assistant-get-atreemo-info") {
      const isDesignCampaign = isAtreemoDesignCampaignPage()
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-atreemo-page-info",
        pageType: isDesignCampaign ? "design-campaign" : "unknown",
        campaignId: isDesignCampaign ? getAtreemoCampaignId() : null
      }, "*")
    }

    // Handle Atreemo - apply content blocks to visual editor
    if (data.type === "smart-assistant-apply-atreemo-content") {
      const { blocks, duplicateSections } = data
      
      // If duplicateSections is enabled and we have multiple blocks, duplicate first
      const applyWithDuplication = async () => {
        if (duplicateSections && blocks.length > 1) {
          console.log(`[Atreemo Automator] Need to duplicate ${blocks.length - 1} sections first...`)
          
          for (let i = 0; i < blocks.length - 1; i++) {
            console.log(`[Atreemo Automator] Duplicating section ${i + 1}/${blocks.length - 1}...`)
            const success = await duplicateSection()
            if (!success) {
              console.log("[Atreemo Automator] Failed to duplicate section, continuing with available sections")
              break
            }
            // Wait a bit between duplications for the UI to update
            await waitMs(500)
          }
        }
        
        // Now apply content to all sections
        return applyContentToAtreemoEditor(blocks)
      }
      
      applyWithDuplication().then(result => {
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-atreemo-apply-result",
          ...result
        }, "*")
      })
    }

    // Handle WP Events - apply event data to form
    if (data.type === "smart-assistant-apply-wp-event") {
      const { eventData } = data
      const result = applyWPEventToForm(eventData)
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-wp-events-apply-result",
        ...result
      }, "*")
    }

    // Handle Propeller Events - apply event data to form
    if (data.type === "smart-assistant-apply-propeller-event") {
      const { eventData } = data
      const result = applyPropellerEventToForm(eventData)
      iframe.contentWindow?.postMessage({
        type: "smart-assistant-propeller-events-apply-result",
        ...result
      }, "*")
    }

    // Handle Propeller Events - auto-add all events in queue
    if (data.type === "smart-assistant-propeller-events-auto-add-all") {
      const { events } = data
      processPropellerEventsQueue(events, iframe).catch(err => {
        console.error("[Propeller Events] Queue processing error:", err)
        iframe.contentWindow?.postMessage({
          type: "smart-assistant-propeller-events-auto-add-complete",
          totalProcessed: 0,
          totalFailed: events.length
        }, "*")
      })
    }
  })

  console.log("[AI Admin Assistant] Extension loaded")

  // Inject draft buttons into review cards
  injectDraftButtons()
  
  // Aggressive refresh button injection - try multiple times
  persistentInjectRefreshButton()
  
  // Try AI Draft button injection
  injectAIDraftButton()
  
  // Retry on various events
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      persistentInjectRefreshButton()
      injectAIDraftButton()
    })
  }
  
  window.addEventListener('load', () => {
    persistentInjectRefreshButton()
    injectAIDraftButton()
    setTimeout(persistentInjectRefreshButton, 500)
    setTimeout(injectAIDraftButton, 500)
    setTimeout(persistentInjectRefreshButton, 1000)
    setTimeout(injectAIDraftButton, 1000)
    setTimeout(persistentInjectRefreshButton, 2000)
    setTimeout(injectAIDraftButton, 2000)
    setTimeout(persistentInjectRefreshButton, 5000)
    setTimeout(injectAIDraftButton, 5000)
  })
  
  // Set up interval to keep trying for the first 30 seconds
  let attempts = 0
  const injectionInterval = setInterval(() => {
    attempts++
    if (attempts > 30) {
      clearInterval(injectionInterval)
      return
    }
    if (!refreshButtonInjected) {
      persistentInjectRefreshButton()
    }
    injectAIDraftButton() // Keep trying to inject AI Draft button
  }, 1000)
  
  // Re-inject buttons when DOM changes (observe for dynamic content)
  const observer = new MutationObserver(() => {
    injectDraftButtons()
    persistentInjectRefreshButton()
    injectAIDraftButton() // Inject AI Draft button for Collins compose email
  })
  observer.observe(document.body, { childList: true, subtree: true })
}

// Load AI settings from storage
async function loadAISettings(): Promise<AIReviewSettings> {
  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync && isExtensionContextValid()) {
      safeStorageGet(['aiReviewSettings'], (result) => {
        resolve((result.aiReviewSettings as AIReviewSettings) || {
          openaiApiKey: '',
          aiReviewTone: 'warm',
          aiReviewFormat: 'single',
          aiReviewMaxWords: 100,
          aiReviewSignOff: 'The Team',
          aiReviewAutoDerive: true,
          aiReviewPrompt: ''
        })
      })
    } else {
      const stored = localStorage.getItem('aiReviewSettings')
      resolve(stored ? JSON.parse(stored) : {
        openaiApiKey: '',
        aiReviewTone: 'warm',
        aiReviewFormat: 'single',
        aiReviewMaxWords: 100,
        aiReviewSignOff: 'The Team',
        aiReviewAutoDerive: true,
        aiReviewPrompt: ''
      })
    }
  })
}

// Inject "Draft Reply" buttons into Reputation.com review cards
function injectDraftButtons() {
  // Find all review cards with response editors
  const reviewCards = document.querySelectorAll('.r4e-review-card')
  
  reviewCards.forEach((card, index) => {
    // Skip if already has our button
    if (card.querySelector('.smart-assistant-draft-btn')) return
    
    // Find the labels section (under date) or date element
    const labelsSection = card.querySelector('.r4e-review-labels')
    const dateSection = card.querySelector('.r4e-review-date')
    const insertTarget = labelsSection || dateSection
    if (!insertTarget) return
    
    // Check if this is an unresponded review (has empty ql-editor)
    const editor = card.querySelector('.ql-editor')
    if (!editor) return
    
    // Create a container for the button
    const btnContainer = document.createElement('div')
    btnContainer.className = 'smart-assistant-draft-container'
    btnContainer.style.cssText = 'margin-top: 10px;'
    
    // Create the draft button
    const draftBtn = document.createElement('button')
    draftBtn.className = 'smart-assistant-draft-btn'
    draftBtn.setAttribute('type', 'button')
    draftBtn.innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 6px;">
        <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"></path>
      </svg>
      <span>AI Draft</span>
    `
    
    // Shadcn-inspired styling
    draftBtn.style.cssText = `
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 8px 16px;
      font-size: 13px;
      font-weight: 500;
      color: white;
      background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%);
      border: none;
      border-radius: 6px;
      cursor: pointer;
      transition: all 0.2s ease;
      box-shadow: 0 1px 3px rgba(0,0,0,0.12), 0 1px 2px rgba(0,0,0,0.24);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      width: 100%;
    `
    
    // Hover effects
    draftBtn.addEventListener('mouseenter', () => {
      draftBtn.style.background = 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)'
      draftBtn.style.transform = 'translateY(-1px)'
      draftBtn.style.boxShadow = '0 4px 6px rgba(0,0,0,0.15), 0 2px 4px rgba(0,0,0,0.12)'
    })
    draftBtn.addEventListener('mouseleave', () => {
      draftBtn.style.background = 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)'
      draftBtn.style.transform = 'translateY(0)'
      draftBtn.style.boxShadow = '0 1px 3px rgba(0,0,0,0.12), 0 1px 2px rgba(0,0,0,0.24)'
    })
    
    // Click handler
    draftBtn.addEventListener('click', async (e) => {
      e.preventDefault()
      e.stopPropagation()
      
      // Show loading state
      const originalContent = draftBtn.innerHTML
      draftBtn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 6px; animation: spin 1s linear infinite;">
          <path d="M21 12a9 9 0 1 1-6.219-8.56"></path>
        </svg>
        <span>Drafting...</span>
      `
      draftBtn.style.opacity = '0.7'
      draftBtn.style.pointerEvents = 'none'
      
      // Add spin animation
      const style = document.createElement('style')
      style.textContent = '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }'
      document.head.appendChild(style)
      
      try {
        // Extract review data from this card
        const reviewData = extractReviewDataFromCard(card as HTMLElement, index)
        if (!reviewData) throw new Error('Could not extract review data')
        
        // Load settings
        const settings = await loadAISettings()
        if (!settings.openaiApiKey) {
          throw new Error('Please add your OpenAI API key in the extension settings')
        }
        
        // Get venue name
        const venueName = detectVenueNameFromPage()
        
        // Generate AI response
        const reply = await generateAIResponse(reviewData, settings, venueName)
        
        // Fill the response
        const editorEl = card.querySelector('.ql-editor') as HTMLElement
        if (editorEl) {
          editorEl.innerHTML = reply.replace(/\n/g, '<br>')
          editorEl.dispatchEvent(new Event('input', { bubbles: true }))
          editorEl.dispatchEvent(new Event('change', { bubbles: true }))
          editorEl.classList.remove('ql-blank')
        }
        
        // Show success state
        draftBtn.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 6px;">
            <path d="M20 6L9 17l-5-5"></path>
          </svg>
          <span>Done!</span>
        `
        draftBtn.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)'
        
        setTimeout(() => {
          draftBtn.innerHTML = originalContent
          draftBtn.style.background = 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)'
          draftBtn.style.opacity = '1'
          draftBtn.style.pointerEvents = 'auto'
        }, 2000)
        
      } catch (error) {
        console.error('[AI Admin Assistant] Draft error:', error)
        draftBtn.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="margin-right: 6px;">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span>Error</span>
        `
        draftBtn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)'
        
        // Show error message as tooltip
        draftBtn.title = error instanceof Error ? error.message : 'Failed to generate draft'
        
        setTimeout(() => {
          draftBtn.innerHTML = originalContent
          draftBtn.style.background = 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)'
          draftBtn.style.opacity = '1'
          draftBtn.style.pointerEvents = 'auto'
          draftBtn.title = ''
        }, 3000)
      }
    })
    
    // Insert button container after the labels/date section
    btnContainer.appendChild(draftBtn)
    insertTarget.parentNode?.insertBefore(btnContainer, insertTarget.nextSibling)
  })
}

// Extract review data from a specific card element
function extractReviewDataFromCard(card: HTMLElement, index: number): ReviewData | null {
  try {
    // Find reviewer name
    const nameEl = card.querySelector('.r4e-review-poster-name')
    const reviewerName = nameEl?.textContent?.trim() || 'Guest'
    
    // Find star rating
    let starRating = 0
    const ratingEl = card.querySelector('[class*="selected-value-"]')
    if (ratingEl) {
      const classMatch = ratingEl.className.match(/selected-value-(\d+)/)
      if (classMatch) starRating = parseInt(classMatch[1], 10)
    }
    
    // Find review content
    const contentEl = card.querySelector('.r4e-review-display-text, .r4e-review-text')
    const reviewContent = contentEl?.textContent?.trim() || ''
    
    return {
      id: `card-${index}-${Date.now()}`,
      reviewerName,
      starRating,
      reviewContent,
      element: card
    }
  } catch {
    return null
  }
}

// Initialize when DOM is ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init)
} else {
  init()
}
