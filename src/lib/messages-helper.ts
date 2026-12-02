import { SITE_CONFIG } from '../config';
// Messages Helper - Scraping and parsing logic for DesignMyNight booking messages

export interface MessageData {
  id: string;
  sender: string;
  subject: string;
  date: string;
  body: string;
  indexText: string;
}

export interface DumpResult {
  ok: boolean;
  messages?: MessageData[];
  error?: string;
}

const LOG_PREFIX = '[MessagesHelper]';
const BOILERPLATE_SNIPPET: string = SITE_CONFIG.bookingBoilerplate;

// State
let suppressScroll = false;
let scrollLockState: {
  scrollX: number;
  scrollY: number;
  docOverflow: string;
  bodyOverflow: string;
} | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFor<T>(
  fn: () => T | null,
  { timeout = 8000, interval = 100 } = {}
): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = fn();
    if (v) return v;
    await sleep(interval);
  }
  return null;
}

function normText(el: Element | null): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Find the Messages section root container
 * Tries multiple selectors for different versions of the DesignMyNight interface
 */
export function findMessagesRoot(): HTMLElement | null {
  // Try various selectors that might contain the messages section
  const selectors = [
    '[ng-controller="MessagesSectionController"]',
    '[data-section="messages"]',
    '.messages-section',
    '.booking-messages',
    '#messages-section',
    '#booking-messages',
    // Look for tabs/panels that contain messages
    '[role="tabpanel"][aria-labelledby*="message" i]',
    '[role="tabpanel"][aria-labelledby*="Message" i]',
    // Generic fallback - look for any container with messages table
    '.messages-table',
    'table.messages-table',
  ];
  
  for (const selector of selectors) {
    const el = document.querySelector(selector) as HTMLElement | null;
    if (el) {
      // If we found a table directly, return its parent container
      if (el.tagName === 'TABLE') {
        return el.parentElement as HTMLElement | null;
      }
      return el;
    }
  }
  
  // Last resort: look for any element containing "Message history" text
  const allElements = document.querySelectorAll('h1, h2, h3, h4, h5, h6, .section-title, .panel-title');
  for (const el of Array.from(allElements)) {
    const text = (el.textContent || '').toLowerCase();
    if (text.includes('message history') || text.includes('messages')) {
      // Return the parent section/container
      const parent = el.closest('section, .panel, .card, .section, [class*="message"]') as HTMLElement | null;
      if (parent) return parent;
      return el.parentElement as HTMLElement | null;
    }
  }
  
  return null;
}

/**
 * Find the message history table within the Messages section
 */
export function findMessageHistoryTable(): HTMLElement | null {
  const root = findMessagesRoot();
  
  // Try to find table within the root
  if (root) {
    const table = root.querySelector('table.messages-table, table[class*="message"], table') as HTMLElement | null;
    if (table) return table;
  }
  
  // Fallback: look for messages table anywhere on the page
  const selectors = [
    'table.messages-table',
    'table[class*="message"]',
    '[class*="message"] table',
    '.messages-section table',
    '.booking-messages table',
  ];
  
  for (const selector of selectors) {
    const table = document.querySelector(selector) as HTMLElement | null;
    if (table) return table;
  }
  
  return null;
}

/**
 * Check if messages are currently loading
 */
export function messagesAreLoading(): boolean {
  const root = findMessagesRoot();
  if (!root) return false;
  const spinner = root.querySelector('[ng-show="screenValues.loadingBookingMessages"]');
  const txt = ((spinner as HTMLElement)?.innerText || '').toLowerCase();
  const looksLoading = txt.includes('loading');
  const table = root.querySelector('table.messages-table');
  const tableVisible = !!table && (table as HTMLElement).offsetParent !== null;
  return looksLoading && !tableVisible;
}

/**
 * Get all message rows from the table
 */
export function getMessageRows(table: HTMLElement): HTMLElement[] {
  // Try the Angular-specific selector first
  let rows = Array.from(table.querySelectorAll('tr[ng-repeat="message in bookingMessages"]')) as HTMLElement[];
  if (rows.length > 0) return rows;
  
  // Try other common patterns
  const selectors = [
    'tr[ng-repeat*="message"]',
    'tr[data-message-id]',
    'tr.message-row',
    'tr[class*="message"]',
    'tbody tr', // Generic fallback - get all body rows
  ];
  
  for (const selector of selectors) {
    rows = Array.from(table.querySelectorAll(selector)) as HTMLElement[];
    // Filter out header rows
    rows = rows.filter(row => !row.closest('thead') && row.querySelectorAll('td').length > 0);
    if (rows.length > 0) return rows;
  }
  
  return [];
}

/**
 * Parse metadata from a message row
 */
export function parseRowMeta(row: HTMLElement): {
  sender: string;
  subject: string;
  date: string;
  raw: string;
} {
  const sender = (row.querySelector('.col-sm-6') as HTMLElement)?.innerText?.trim() || '';
  const subject =
    (row.querySelector('.col-sm-15') as HTMLElement)?.innerText?.replace(/\s+/g, ' ').trim() || '';
  const date = (row.querySelector('.message-date') as HTMLElement)?.innerText?.trim() || '';
  const raw = (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
  return { sender, subject, date, raw };
}

/**
 * Click on a message row to expand it
 */
function clickMessageRow(row: HTMLElement): void {
  const heading = row.querySelector('.message-heading') as HTMLElement | null;
  if (!suppressScroll) {
    (heading || row).scrollIntoView({ block: 'center' });
  }
  (heading || row).click();
}

/**
 * Get the expanded block for a row
 */
function getExpandedBlock(row: HTMLElement): HTMLElement | null {
  return row.querySelector('.message-expanded') as HTMLElement | null;
}

/**
 * Get the iframe containing the email preview
 */
function getExpandedIframe(row: HTMLElement): HTMLIFrameElement | null {
  return row.querySelector('iframe.email-preview-frame') as HTMLIFrameElement | null;
}

/**
 * Extract text from an iframe
 */
function iframeText(iframe: HTMLIFrameElement | null): string {
  if (!iframe) return '';
  try {
    const doc = iframe.contentDocument;
    const txt = doc?.body?.innerText || doc?.documentElement?.innerText || '';
    return (txt || '').replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    const srcdoc = iframe.getAttribute('srcdoc') || '';
    if (!srcdoc) return '';
    const div = document.createElement('div');
    div.innerHTML = srcdoc;
    return (div.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
  }
}

/**
 * Check if a row is currently expanded
 */
function rowIsExpanded(row: HTMLElement): boolean {
  return !!getExpandedBlock(row);
}

/**
 * Snapshot the expanded state of all rows
 */
function snapshotExpandedState(rows: HTMLElement[]): boolean[] {
  return Array.isArray(rows) ? rows.map(rowIsExpanded) : [];
}

/**
 * Expand a row and extract the email body
 */
async function expandAndExtractEmailBody(row: HTMLElement): Promise<string> {
  clickMessageRow(row);

  const expanded = await waitFor(() => getExpandedBlock(row), {
    timeout: 3500,
    interval: 80,
  });
  if (!expanded) return '';

  const body = await waitFor(
    () => {
      const iframe = getExpandedIframe(row);
      const txt = iframeText(iframe);
      if (!txt || txt.length < 20) return null;
      return txt;
    },
    { timeout: 4000, interval: 120 }
  );

  return body || '';
}

/**
 * Lock/unlock page scrolling during message dump
 */
function lockPageScroll(on: boolean): void {
  const docEl = document.documentElement;
  const body = document.body;
  if (on) {
    if (scrollLockState) return;
    scrollLockState = {
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      docOverflow: docEl.style.overflow,
      bodyOverflow: body.style.overflow,
    };
    docEl.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
  } else {
    if (!scrollLockState) return;
    docEl.style.overflow = scrollLockState.docOverflow;
    body.style.overflow = scrollLockState.bodyOverflow;
    window.scrollTo(scrollLockState.scrollX, scrollLockState.scrollY);
    scrollLockState = null;
  }
}

/**
 * Find pager controls
 */
function findPager(root: HTMLElement | null): {
  first: HTMLElement | null;
  prev: HTMLElement | null;
  next: HTMLElement | null;
} | null {
  if (!root) return null;
  const candidates = Array.from(root.querySelectorAll('a, button')).filter((el) => {
    const t = normText(el);
    return t === 'next page' || t === 'previous page' || t === 'first page';
  }) as HTMLElement[];
  const byText = (txt: string) => candidates.find((el) => normText(el) === txt) || null;
  return {
    first: byText('first page'),
    prev: byText('previous page'),
    next: byText('next page'),
  };
}

/**
 * Check if a pager control is disabled
 */
function isControlDisabled(el: HTMLElement | null): boolean {
  if (!el) return true;
  if ((el as HTMLButtonElement).disabled) return true;
  const aria = el.getAttribute('aria-disabled');
  if (aria === 'true') return true;
  const cls = (el.className || '').toLowerCase();
  if (cls.includes('disabled')) return true;
  if (el.offsetParent === null) return true;
  return false;
}

/**
 * Get a fingerprint of the table for change detection
 */
function getTableFingerprint(table: HTMLElement | null): string {
  if (!table) return '';
  const firstRow = table.querySelector('tr');
  return (
    ((firstRow as HTMLElement)?.innerText || table.innerText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180)
  );
}

/**
 * Wait for the table content to change
 */
async function waitForTableChange(before: string): Promise<HTMLElement | null> {
  await waitFor(() => messagesAreLoading(), { timeout: 800, interval: 80 }).catch(() => {});
  return waitFor(
    () => {
      const t = findMessageHistoryTable();
      if (!t) return null;
      if (messagesAreLoading()) return null;
      const after = getTableFingerprint(t);
      if (after && after !== before) return t;
      return null;
    },
    { timeout: 4000, interval: 90 }
  );
}

/**
 * Navigate to the next page
 */
async function goNextPage(root: HTMLElement | null, table: HTMLElement): Promise<boolean> {
  const pager = findPager(root);
  if (!pager?.next || isControlDisabled(pager.next)) return false;
  const before = getTableFingerprint(table);
  pager.next.click();
  const changed = await waitForTableChange(before);
  return !!changed;
}

/**
 * Navigate to the previous page
 */
async function goPrevPage(root: HTMLElement | null, table: HTMLElement): Promise<boolean> {
  const pager = findPager(root);
  if (!pager?.prev || isControlDisabled(pager.prev)) return false;
  const before = getTableFingerprint(table);
  pager.prev.click();
  const changed = await waitForTableChange(before);
  return !!changed;
}

/**
 * Restore the expanded state of rows
 */
async function restoreRowStates(rows: HTMLElement[], desiredStates: boolean[]): Promise<void> {
  if (!Array.isArray(rows) || !Array.isArray(desiredStates)) return;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const target = desiredStates[i];
    if (typeof target === 'undefined') continue;
    const current = rowIsExpanded(row);
    if (current === target) continue;
    clickMessageRow(row);
    await waitFor(() => rowIsExpanded(row) === target, { timeout: 1500, interval: 100 });
  }
}

/**
 * Restore expanded state on a table
 */
async function restoreExpandedState(table: HTMLElement, snapshot: boolean[]): Promise<void> {
  if (!table || !Array.isArray(snapshot)) return;
  const rows = getMessageRows(table);
  await restoreRowStates(rows, snapshot);
}

/**
 * Deduplicate messages by subject/date/sender
 */
function dedupeMessages(msgs: MessageData[]): MessageData[] {
  const seen = new Set<string>();
  return msgs.filter((m) => {
    const key = `${(m.subject || '').trim()}|${(m.date || '').trim()}|${(m.sender || '').trim()}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Dump messages from the current page
 */
async function dumpCurrentPage(table: HTMLElement): Promise<MessageData[]> {
  const rows = getMessageRows(table);
  const results: MessageData[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const meta = parseRowMeta(row);
    let body = '';
    try {
      body = await expandAndExtractEmailBody(row);
    } catch (e) {
      console.warn(`${LOG_PREFIX} failed to expand row`, i, e);
    }

    results.push({
      id: String(i),
      indexText: meta.subject || meta.raw || `Message ${i + 1}`,
      sender: meta.sender,
      subject: meta.subject,
      date: meta.date,
      body: (body || '').trim(),
    });
  }

  return results;
}

// Progress callback type
export type ProgressCallback = (status: string) => void;

// Loading UI state management
let loadingOverlay: HTMLElement | null = null;

function ensureLoadingStyles(): void {
  const id = 'chrome-overlay-messages-loading-style';
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = `
    .collins-dump-blur { filter: blur(2px); pointer-events: none; user-select: none; }
    .collins-dump-hide-rows { opacity: 0; }
    #chrome-overlay-dump-loading {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 2147483600;
      pointer-events: none;
    }
    #chrome-overlay-dump-loading .loading-backdrop {
      position: absolute;
      inset: 0;
      background: rgba(0,0,0,0.35);
      backdrop-filter: blur(3px);
    }
    #chrome-overlay-dump-loading .loading-content {
      position: relative;
      z-index: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 14px 18px;
      border-radius: 12px;
      background: rgba(20,20,20,0.85);
      color: #fff;
      font-size: 13px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.35);
    }
    #chrome-overlay-dump-loading .loading-spinner {
      width: 32px;
      height: 32px;
      border-radius: 50%;
      border: 3px solid rgba(255,255,255,0.3);
      border-top-color: #54B9B3;
      animation: chrome-overlay-dump-spin 1s linear infinite;
    }
    @keyframes chrome-overlay-dump-spin { to { transform: rotate(360deg); } }
  `;
  document.documentElement.appendChild(style);
}

function showLoadingOverlay(status: string): void {
  ensureLoadingStyles();
  
  if (!loadingOverlay) {
    loadingOverlay = document.createElement('div');
    loadingOverlay.id = 'chrome-overlay-dump-loading';
    loadingOverlay.innerHTML = `
      <div class="loading-backdrop"></div>
      <div class="loading-content">
        <div class="loading-spinner"></div>
        <div class="loading-status">${status}</div>
      </div>
    `;
    document.body.appendChild(loadingOverlay);
  } else {
    const statusEl = loadingOverlay.querySelector('.loading-status');
    if (statusEl) statusEl.textContent = status;
  }
}

function hideLoadingOverlay(): void {
  if (loadingOverlay) {
    loadingOverlay.remove();
    loadingOverlay = null;
  }
}

function setTableLoading(table: HTMLElement | null, on: boolean): void {
  if (!table) return;

  if (on) {
    table.classList.add('collins-dump-blur');
    table.classList.add('collins-dump-hide-rows');
    lockPageScroll(true);
    showLoadingOverlay('Loading messages…');
  } else {
    table.classList.remove('collins-dump-blur');
    table.classList.remove('collins-dump-hide-rows');
    lockPageScroll(false);
    suppressScroll = false;
    hideLoadingOverlay();
  }
}

/**
 * Main function to dump all messages with pagination support
 */
export async function dumpAllMessages(onProgress?: ProgressCallback): Promise<DumpResult> {
  console.log(`${LOG_PREFIX} dumpAllMessages invoked for`, location.href);

  const root = findMessagesRoot();
  const startTable = await waitFor(findMessageHistoryTable, { timeout: 8000, interval: 200 });
  if (!startTable) {
    return {
      ok: false,
      error: "Couldn't find Message history table.",
    };
  }

  const startRows = getMessageRows(startTable);
  if (!startRows.length) {
    return { ok: false, error: 'No rows found in message history table.' };
  }

  const snapshot = snapshotExpandedState(startRows);
  suppressScroll = true;
  setTableLoading(startTable, true);

  let pagesAdvanced = 0;
  const all: MessageData[] = [];

  try {
    // Dump starting page
    onProgress?.('Dumping messages (page 1)...');
    showLoadingOverlay('Dumping messages (page 1)...');
    all.push(...(await dumpCurrentPage(findMessageHistoryTable()!)));

    // Iterate forward through pages
    while (true) {
      const currentTable = findMessageHistoryTable();
      if (!currentTable) break;
      const moved = await goNextPage(root, currentTable);
      if (!moved) break;
      pagesAdvanced += 1;

      const newTable = await waitFor(findMessageHistoryTable, { timeout: 8000, interval: 150 });
      if (!newTable) break;

      const status = `Dumping messages (page ${pagesAdvanced + 1})...`;
      onProgress?.(status);
      showLoadingOverlay(status);
      all.push(...(await dumpCurrentPage(newTable)));
    }

    // Navigate back to starting page
    onProgress?.('Returning to starting page...');
    showLoadingOverlay('Returning to starting page...');
    for (let i = 0; i < pagesAdvanced; i++) {
      const currentTable = findMessageHistoryTable();
      if (!currentTable) break;
      const movedBack = await goPrevPage(root, currentTable);
      if (!movedBack) break;
    }

    // Restore expand/collapse on starting page
    const backTable = await waitFor(findMessageHistoryTable, { timeout: 8000, interval: 150 });
    if (backTable) {
      await restoreExpandedState(backTable, snapshot);
    }

    const unique = dedupeMessages(all);
    return { ok: true, messages: unique };
  } finally {
    setTableLoading(findMessageHistoryTable() || startTable, false);
  }
}

/**
 * Strip boilerplate text from a message body
 */
export function stripBoilerplate(body: string): string {
  if (!body) return body;
  if (BOILERPLATE_SNIPPET && body.includes(BOILERPLATE_SNIPPET)) {
    return body.replace(BOILERPLATE_SNIPPET, '').trim();
  }
  return body;
}

/**
 * Format a single message for AI processing
 * NO TRUNCATION - GPT-5 has massive context, use it all
 */
export function formatMessageForAI(m: MessageData): string {
  if (!m) return '';
  const headParts = [
    `**Subject:** ${m.subject || m.indexText || 'No subject'}`,
    m.date ? `**Date:** ${m.date}` : '',
    m.sender ? `**From:** ${m.sender}` : '',
  ].filter(Boolean);
  const header = headParts.join('\n');
  // NO TRUNCATION - include full body
  const body = stripBoilerplate(m.body || m.indexText || '');
  return `${header}\n\n${body}`;
}

/**
 * Build the messages array for AI summarization
 * GPT-5 has massive context - we can send EVERYTHING
 */
export function buildMessagesForAI(messages: MessageData[], maxMessages = 500): string[] {
  // Format ALL messages with full context - no truncation
  const formattedMessages = messages.slice(-maxMessages).map((m, idx) => {
    const msgNum = idx + 1;
    return `### Message ${msgNum} of ${messages.length}\n${formatMessageForAI(m)}`;
  });
  
  // Build comprehensive transcript - NO TRUNCATION
  // GPT-5 has massive context window
  // We can safely send 100k+ characters
  const fullTranscript = formattedMessages.join('\n\n---\n\n');
  
  // Only truncate if truly massive (100k chars = ~25k tokens, well within limits)
  const maxTranscriptLength = 100000;
  const trimmedTranscript =
    fullTranscript.length > maxTranscriptLength 
      ? `${fullTranscript.slice(0, maxTranscriptLength)}…\n\n[Transcript truncated at 100k chars - ${messages.length} total messages]` 
      : fullTranscript;
  
  console.log(`[MessagesHelper] Built transcript: ${fullTranscript.length} chars, ${messages.length} messages`);
  
  return [trimmedTranscript];
}

/**
 * Check if the Messages section exists on the current page
 */
export function hasMessagesSection(): boolean {
  // Check for the root container
  if (findMessagesRoot() !== null) return true;
  
  // Also check if we're on a URL that should have messages
  const pathname = window.location.pathname;
  if (pathname.includes('/bookings/')) {
    // Look for any messages-related content on the page
    const pageText = document.body?.textContent || '';
    if (pageText.toLowerCase().includes('message history')) return true;
    
    // Check for a Messages tab that might need to be clicked
    const tabs = document.querySelectorAll('[role="tab"], .nav-tab, .tab, [class*="tab"]');
    for (const tab of Array.from(tabs)) {
      const text = (tab.textContent || '').toLowerCase();
      if (text.includes('message')) return true;
    }
  }
  
  return false;
}

/**
 * Check if the Messages table is visible and has rows
 */
export function hasVisibleMessages(): boolean {
  const table = findMessageHistoryTable();
  if (!table) return false;
  
  // Try to get rows using the standard method
  const rows = getMessageRows(table);
  if (rows.length > 0) return true;
  
  // Fallback: check for any tr elements in the table
  const anyRows = table.querySelectorAll('tr');
  // Subtract 1 for header row
  return anyRows.length > 1;
}



