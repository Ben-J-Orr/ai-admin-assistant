// Collins Helper - Keyword highlighting and turnover detection logic

export interface KeywordConfig {
  keyword: string;
  color: string;
  synonyms: string[];
  ignorePhrases: string[];
}

export interface BookingData {
  rowElement: HTMLElement;
  startMinutes: number;
  area: string;
  timeText: string;
  typeText: string;
  guestsText: string;
  hasArea: boolean;
}

const TURNOVER_THRESHOLD_MINUTES = 120; // 2 hours
const NOTE_HIGHLIGHT_MARK_CLASS = 'chrome-overlay-note-highlight';

/**
 * Parses a time string (HH:MM) and converts it to minutes since midnight
 */
export function parseTimeToMinutes(timeStr: string): number {
  if (!timeStr || typeof timeStr !== 'string') return -1;
  
  const match = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return -1;
  
  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return -1;
  
  return hours * 60 + minutes;
}

/**
 * Extracts text content from an element, cleaning up whitespace
 */
export function getCleanText(element: HTMLElement | null): string {
  if (!element) return '';
  return element.textContent?.replace(/\s+/g, ' ').trim() || '';
}

/**
 * Finds a stable booking container starting from the details button.
 */
function findBookingContainerFromButton(button: Element): HTMLElement | null {
  const typePattern =
    /(Christmas Day Dining|Christmas Party Dining|Lunch|Dinner|Breakfast|Brunch|Afternoon Tea|Private (?:Hire|Room|Event)|Celebration|Party|Pub Quiz|Sunday Roast)/i;

  let node: HTMLElement | null =
    (button.closest('tr.booking') as HTMLElement | null) ||
    (button.closest('run-sheet-check-in-row') as unknown as HTMLElement | null) ||
    (button.closest('div.row') as HTMLElement | null) ||
    (button.closest('tr') as HTMLElement | null) ||
    (button.closest('div') as HTMLElement | null);

  let depth = 0;
  while (node && depth < 6) {
    const divs = Array.from(node.querySelectorAll('div'));
    const hasNumberBlock = divs.some((d) => /^\d+(?:\s*,\s*\d+)*$/.test(getCleanText(d as HTMLElement)));
    const hasType = typePattern.test(getCleanText(node));
    if (hasNumberBlock || hasType) return node;
    node = node.parentElement;
    depth++;
  }

  return (button.parentElement as HTMLElement | null) || null;
}

function findTimeHeading(bookingElement: HTMLElement): string | null {
  // Strategy 1: previous siblings
  let current: Element | null = bookingElement.previousElementSibling;
  while (current) {
    const text = getCleanText(current as HTMLElement);
    if (/^\d{1,2}:\d{2}$/.test(text)) return text;
    if ((current as HTMLElement).querySelector?.('button[data-cy="show-booking-details-button"]')) break;
    current = current.previousElementSibling;
  }

  // Strategy 2: parent's previous siblings (bounded)
  const parent = bookingElement.parentElement;
  if (parent) {
    current = parent.previousElementSibling;
    let hops = 0;
    while (current && hops < 5) {
      const text = getCleanText(current as HTMLElement);
      if (/^\d{1,2}:\d{2}$/.test(text)) return text;
      const timeEls = (current as HTMLElement).querySelectorAll?.('*') || [];
      for (const elem of Array.from(timeEls)) {
        const elemText = getCleanText(elem as HTMLElement);
        if (/^\d{1,2}:\d{2}$/.test(elemText) && elemText.length <= 5) return elemText;
      }
      current = current.previousElementSibling;
      hops++;
    }
  }

  // Strategy 3: any time-like token in ancestor text
  let ancestor: HTMLElement | null = bookingElement.parentElement;
  let depth = 0;
  while (ancestor && depth < 3) {
    const text = ancestor.textContent || '';
    const timeMatch = text.match(/\b(\d{1,2}:\d{2})\b/);
    if (timeMatch) return timeMatch[1];
    ancestor = ancestor.parentElement;
    depth++;
  }

  return null;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export function clearNoteHighlights() {
  // Remove mark wrappers we added and restore text
  const marks = document.querySelectorAll(`mark.${NOTE_HIGHLIGHT_MARK_CLASS}`);
  marks.forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    (parent as HTMLElement).normalize?.();
  });

  // Remove full-section highlight styles
  const sections = document.querySelectorAll('[data-chrome-overlay-note-highlighted="true"]');
  sections.forEach((el) => {
    const node = el as HTMLElement;
    node.style.removeProperty('background-color');
    node.style.removeProperty('color');
    node.style.removeProperty('padding');
    node.style.removeProperty('border-radius');
    node.style.removeProperty('position');
    node.style.removeProperty('z-index');
    node.removeAttribute('data-chrome-overlay-note-highlighted');
  });

  // Clear processed markers
  document.querySelectorAll('[data-chrome-overlay-notes-processed="true"]').forEach((el) => {
    (el as HTMLElement).removeAttribute('data-chrome-overlay-notes-processed');
  });
}

function highlightKeywordsInText(element: HTMLElement, keywords: KeywordConfig[]) {
  if (!element || !keywords || keywords.length === 0) return;

  // Avoid repeated processing in one manual run
  if (element.getAttribute('data-chrome-overlay-notes-processed') === 'true') {
    const existing = element.querySelectorAll(`mark.${NOTE_HIGHLIGHT_MARK_CLASS}`);
    if (existing.length > 0) return;
    element.removeAttribute('data-chrome-overlay-notes-processed');
  }
  element.setAttribute('data-chrome-overlay-notes-processed', 'true');

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = (node as Text).parentElement;
    if (parent && parent.tagName === 'MARK' && parent.classList.contains(NOTE_HIGHLIGHT_MARK_CLASS)) continue;
    textNodes.push(node as Text);
  }

  const matches: Array<{ pattern: string; color: string; ignorePhrases: string[] }> = [];
  for (const kw of keywords) {
    const base = kw.keyword?.trim();
    if (!base) continue;
    const color = kw.color || '#fff3cd';
    const ignorePhrases = kw.ignorePhrases || [];
    matches.push({ pattern: base, color, ignorePhrases });
    for (const syn of kw.synonyms || []) {
      const s = syn?.trim();
      if (s) matches.push({ pattern: s, color, ignorePhrases });
    }
  }
  matches.sort((a, b) => b.pattern.length - a.pattern.length);

  textNodes.forEach((textNode) => {
    const text = textNode.textContent || '';
    if (!text || text.trim().length === 0) return;

    type Span = { start: number; end: number; color: string };
    const spans: Span[] = [];

    for (const m of matches) {
      const re = createFuzzyRegex(m.pattern, []);
      if (!re) continue;
      re.lastIndex = 0;
      let exec: RegExpExecArray | null;
      while ((exec = re.exec(text)) !== null) {
        const matchText = exec[0];
        const start = exec.index;
        const end = start + matchText.length;

        // Ignore phrase check (best effort)
        if (m.ignorePhrases.length > 0) {
          const contextStart = Math.max(0, start - 50);
          const contextEnd = Math.min(text.length, end + 50);
          const context = text.slice(contextStart, contextEnd).toLowerCase();
          let shouldIgnore = false;
          for (const phrase of m.ignorePhrases) {
            const p = phrase.toLowerCase();
            const idx = context.indexOf(p);
            if (idx === -1) continue;
            const absStart = contextStart + idx;
            const absEnd = absStart + phrase.length;
            if (start >= absStart && end <= absEnd) {
              shouldIgnore = true;
              break;
            }
          }
          if (shouldIgnore) continue;
        }

        const overlaps = spans.some((s) => !(end <= s.start || start >= s.end));
        if (overlaps) continue;
        spans.push({ start, end, color: m.color });
      }
    }

    if (spans.length === 0) return;
    spans.sort((a, b) => a.start - b.start);

    let html = '';
    let cursor = 0;
    for (const s of spans) {
      html += escapeHtml(text.slice(cursor, s.start));
      const snippet = escapeHtml(text.slice(s.start, s.end));
      html += `<mark class="${NOTE_HIGHLIGHT_MARK_CLASS}" style="background-color:${s.color};color:#000;padding:2px 4px;border-radius:3px;font-weight:600;position:relative;z-index:100;box-shadow:0 0 2px rgba(0,0,0,0.2);">${snippet}</mark>`;
      cursor = s.end;
    }
    html += escapeHtml(text.slice(cursor));

    const temp = document.createElement('span');
    temp.innerHTML = html;
    const parent = textNode.parentNode;
    if (!parent) return;
    const frag = document.createDocumentFragment();
    while (temp.firstChild) frag.appendChild(temp.firstChild);
    parent.replaceChild(frag, textNode);
  });
}

/**
 * Groups bookings by area/table
 */
export function groupBookingsByArea(bookings: BookingData[]): Record<string, BookingData[]> {
  const grouped: Record<string, BookingData[]> = {};
  
  bookings.forEach(booking => {
    const area = booking.area;
    if (!grouped[area]) {
      grouped[area] = [];
    }
    grouped[area].push(booking);
  });
  
  // Sort each area's bookings by start time
  Object.keys(grouped).forEach(area => {
    grouped[area].sort((a, b) => a.startMinutes - b.startMinutes);
  });
  
  return grouped;
}

/**
 * Detects booking clashes (turnovers) within each area
 */
export function detectClashes(groupedBookings: Record<string, BookingData[]>): Set<HTMLElement> {
  const flaggedRows = new Set<HTMLElement>();
  
  Object.keys(groupedBookings).forEach(area => {
    // Skip turnover detection for missing/empty area
    if (!area) return;
    
    const bookings = groupedBookings[area];
    if (bookings.length < 2) return;
    
    // Compare each booking with the next one in the same area
    for (let i = 0; i < bookings.length - 1; i++) {
      const currentBooking = bookings[i];
      const nextBooking = bookings[i + 1];
      
      if (currentBooking.startMinutes === -1 || nextBooking.startMinutes === -1) {
        continue;
      }
      
      const timeDifference = nextBooking.startMinutes - currentBooking.startMinutes;
      const adjustedTimeDifference = timeDifference < 0 
        ? (24 * 60) + timeDifference  // Next day
        : timeDifference;
      
      if (adjustedTimeDifference < TURNOVER_THRESHOLD_MINUTES && adjustedTimeDifference > 0) {
        flaggedRows.add(currentBooking.rowElement);
      }
    }
  });
  
  return flaggedRows;
}

/**
 * Creates a fuzzy regex pattern from a keyword that matches variations
 */
export function createFuzzyRegex(keyword: string, synonyms: string[] = []): RegExp | null {
  if (!keyword) return null;
  
  const trimmed = keyword.trim();
  if (trimmed.length === 0) return null;
  
  const allVariations = [trimmed, ...synonyms];
  
  const patterns = allVariations.map(variation => {
    if (!variation || variation.trim().length === 0) return null;
    
    const escaped = variation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const isMultiWord = /[\s\-_]/.test(variation);
    
    let basePattern: string;
    if (isMultiWord) {
      const words = escaped.split(/[\s\-_]+/).filter(w => w.length > 0);
      if (words.length === 0) return null;
      
      basePattern = words.map(word => {
        const wordChars = word.split('');
        return wordChars.join('[\\s\\-_]*');
      }).join('[\\s\\-_]+');
    } else {
      const chars = escaped.split('');
      basePattern = chars.join('[\\s\\-_]*');
    }
    
    const pluralPattern = isMultiWord ? '' : '(?:s|es|ies)?';
    return `\\b${basePattern}${pluralPattern}\\b`;
  }).filter(p => p !== null);
  
  if (patterns.length === 0) return null;
  
  const combinedPattern = patterns.join('|');
  return new RegExp(`(${combinedPattern})`, 'gi');
}

/**
 * Checks if text contains a keyword (with fuzzy matching)
 */
export function textContainsKeyword(text: string, keyword: string, synonyms: string[] = []): boolean {
  if (!text || !keyword) return false;
  
  const fuzzyRegex = createFuzzyRegex(keyword, synonyms);
  if (fuzzyRegex && fuzzyRegex.test(text)) {
    return true;
  }
  
  return false;
}

/**
 * Highlights keywords in booking notes
 */
export function highlightKeywordsInPage(keywords: KeywordConfig[], highlightFullSection: boolean): number {
  let highlightCount = 0;

  // Manual run should always visibly apply highlights
  clearNoteHighlights();
  
  // Find all booking buttons on DesignMyNight pages
  const bookingButtons = document.querySelectorAll('button[data-cy="show-booking-details-button"]');
  
  bookingButtons.forEach(button => {
    const bookingContainer = findBookingContainerFromButton(button);
    if (!bookingContainer) return;
    
    // Look for notes in the booking
    const noteSelectors = [
      '.notes',
      '.note',
      '.booking-notes',
      '[class*="note"]',
      '[data-field="notes"]',
      '[data-cy*="note"]',
    ];

    let noteElements: HTMLElement[] = [];
    for (const selector of noteSelectors) {
      const found = Array.from(bookingContainer.querySelectorAll(selector)) as HTMLElement[];
      if (found.length > 0) {
        noteElements = found;
        break;
      }
    }
    if (noteElements.length === 0) {
      // Fallback: any longer text block inside container
      const candidates = Array.from(bookingContainer.querySelectorAll('div, span, p, td')) as HTMLElement[];
      noteElements = candidates.filter((el) => {
        if (el.querySelector('button')) return false;
        const t = getCleanText(el);
        return t.length > 10;
      });
    }
    
    noteElements.forEach(noteElement => {
      const noteText = getCleanText(noteElement as HTMLElement);
      
      const matchingKeywords = keywords.filter(kw =>
        textContainsKeyword(noteText, kw.keyword, kw.synonyms)
      );
      
      if (matchingKeywords.length > 0) {
        highlightCount++;
        
        if (highlightFullSection) {
          const color = matchingKeywords[0].color || '#fff3cd';
          (noteElement as HTMLElement).style.setProperty('background-color', color, 'important');
          (noteElement as HTMLElement).style.setProperty('color', '#000', 'important');
          (noteElement as HTMLElement).style.setProperty('padding', '4px 8px', 'important');
          (noteElement as HTMLElement).style.setProperty('border-radius', '4px', 'important');
          (noteElement as HTMLElement).style.setProperty('position', 'relative', 'important');
          (noteElement as HTMLElement).style.setProperty('z-index', '100', 'important');
          (noteElement as HTMLElement).setAttribute('data-chrome-overlay-note-highlighted', 'true');
        } else {
          // Word-level highlighting (like old CollinsHelper)
          highlightKeywordsInText(noteElement as HTMLElement, keywords);
        }
      }
    });
  });
  
  return highlightCount;
}

function extractAreaFromRow(row: HTMLElement): { area: string; hasArea: boolean } {
  // If this is a table row, prefer parsing cell values (DesignMyNight run-sheet is often tabular).
  if (row.tagName === 'TR') {
    const cellTexts = Array.from(row.querySelectorAll('td,th'))
      .map((el) => getCleanText(el as HTMLElement))
      .map((t) => t.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    // Remove obvious non-area tokens (time, meal, covers)
    const filtered = cellTexts.filter((t) => {
      if (/\b\d{1,2}:\d{2}\b/.test(t)) return false;
      if (/\b\d+\s*\/\s*\d+\b/.test(t)) return false;
      if (/\b(Lunch|Dinner|Breakfast|Brunch)\b/i.test(t)) return false;
      return true;
    });

    // Heuristic: the "table/area" tends to be a short-ish token in one of the remaining cells.
    const candidate = filtered.find((t) => t.length <= 32) || filtered[filtered.length - 1];
    if (candidate) return { area: candidate, hasArea: true };
  }

  // Try common selectors first (best effort — DesignMyNight DOM varies).
  const selectors = [
    '[data-cy*="area"]',
    '[data-field*="area"]',
    '[data-cy*="table"]',
    '[data-field*="table"]',
    '[aria-label*="table" i]',
    '[aria-label*="area" i]',
    '[class*="area"]',
    '[class*="table"]',
  ];

  for (const sel of selectors) {
    const el = row.querySelector(sel) as HTMLElement | null;
    const text = getCleanText(el);
    if (text && text.length <= 40) return { area: text, hasArea: true };
  }

  // Fallback heuristic:
  // Try to derive a stable "table number" from the row's text, excluding time + cover fractions.
  const raw = (row.textContent || '').replace(/\s+/g, ' ').trim();
  if (!raw) return { area: '', hasArea: false };

  const withoutTime = raw.replace(/\b\d{1,2}:\d{2}\b/g, ' ');
  const withoutCovers = withoutTime.replace(/\b\d+\s*\/\s*\d+\b/g, ' ');
  const withoutMeals = withoutCovers.replace(/\b(Lunch|Dinner|Breakfast|Brunch)\b/gi, ' ');

  const nums = Array.from(withoutMeals.matchAll(/\b(\d{1,3})\b/g)).map(m => m[1]);
  const last = nums.length ? nums[nums.length - 1] : '';
  if (last) return { area: `Table ${last}`, hasArea: true };

  // Last resort: group under a stable "Unknown" key so turnover detection still runs.
  return { area: 'Unknown', hasArea: false };
}

/**
 * Extract all bookings from the run-sheet page
 */
export function extractAllBookings(): BookingData[] {
  const bookings: BookingData[] = [];
  
  // Look for booking detail buttons
  const bookingButtons = document.querySelectorAll('button[data-cy="show-booking-details-button"]');
  
  if (bookingButtons.length > 0) {
    let currentTime: string | null = null;
    bookingButtons.forEach((button) => {
      const bookingRow =
        findBookingContainerFromButton(button) ||
        (button.closest('tr') as HTMLElement | null) ||
        (button.closest('[data-cy*="booking"]') as HTMLElement | null) ||
        (button.closest('div') as HTMLElement | null);
      if (!bookingRow) return;
      
      // Try to use the time heading near this booking (more reliable than "any time in row")
      const timeForThisBooking = findTimeHeading(bookingRow);
      if (timeForThisBooking) currentTime = timeForThisBooking;
      if (!currentTime) {
        const timeMatch = bookingRow.textContent?.match(/\b(\d{1,2}:\d{2})\b/);
        if (timeMatch) currentTime = timeMatch[1];
      }
      const timeText = currentTime || '';
      
      if (timeText) {
        const areaInfo = extractAreaFromRow(bookingRow as HTMLElement);
        bookings.push({
          rowElement: bookingRow as HTMLElement,
          startMinutes: parseTimeToMinutes(timeText),
          area: areaInfo.area,
          timeText,
          typeText: '',
          guestsText: '',
          hasArea: areaInfo.hasArea,
        });
      }
    });
  }
  
  return bookings;
}

/**
 * Apply turnover highlighting to flagged rows
 */
export function applyTurnoverHighlighting(flaggedRows: Set<HTMLElement>): void {
  // Clear existing turnover highlights
  document.querySelectorAll('[data-chrome-overlay-turnover="true"]').forEach((el) => {
    const node = el as HTMLElement;
    node.style.removeProperty('border-left');
    node.style.removeProperty('background-color');
    node.removeAttribute('data-chrome-overlay-turnover');
  });

  flaggedRows.forEach((row) => {
    row.style.setProperty('border-left', '4px solid #ef4444', 'important');
    row.style.setProperty('background-color', 'rgba(239, 68, 68, 0.1)', 'important');
    row.setAttribute('data-chrome-overlay-turnover', 'true');
  });
}

/**
 * Run full keyword and turnover detection
 */
export function runCollinsHelper(keywords: KeywordConfig[], highlightFullSection: boolean, detectTurnovers: boolean): { keywordCount: number; turnoverCount: number } {
  const keywordCount = highlightKeywordsInPage(keywords, highlightFullSection);
  
  let turnoverCount = 0;
  if (detectTurnovers) {
    const bookings = extractAllBookings();
    const grouped = groupBookingsByArea(bookings);
    const flaggedRows = detectClashes(grouped);
    applyTurnoverHighlighting(flaggedRows);
    turnoverCount = flaggedRows.size;
  }
  
  return { keywordCount, turnoverCount };
}




