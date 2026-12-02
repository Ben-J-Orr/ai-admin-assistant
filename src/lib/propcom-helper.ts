export type PropcomMenuListItem = {
  id: string;
  name: string;
  href: string;
};

export type PropcomMenuUpdateItem = {
  name: string;
  description?: string;
  pricing?: {
    field_1?: string;
    field_2?: string;
    field_3?: string;
  };
};

export type PropcomMenuUpdateJson = {
  menu_name?: string;
  category_descriptions?: Record<string, string>;
  // dynamic keys are categories -> items[]
  [category: string]: any;
};

export type PropcomMenuAutomationJob = {
  menuHref: string;
  rawJsonText: string;
  dryRunNoSave?: boolean;
  createdAt: number;
};

type ProgressFn = (msg: string) => void;

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

let PROP_COM_SCROLL_LOCK: null | {
  scrollY: number;
  bodyPosition: string;
  bodyTop: string;
  bodyWidth: string;
  htmlOverflow: string;
  bodyOverflow: string;
} = null;

function lockPageScroll() {
  try {
    if (PROP_COM_SCROLL_LOCK) return;
    const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
    const body = document.body;
    const html = document.documentElement;
    PROP_COM_SCROLL_LOCK = {
      scrollY,
      bodyPosition: body.style.position || '',
      bodyTop: body.style.top || '',
      bodyWidth: body.style.width || '',
      htmlOverflow: html.style.overflow || '',
      bodyOverflow: body.style.overflow || '',
    };
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.width = '100%';
    debugLog('lockPageScroll: enabled', { scrollY });
  } catch {
    // ignore
  }
}

function unlockPageScroll() {
  try {
    const s = PROP_COM_SCROLL_LOCK;
    if (!s) return;
    const body = document.body;
    const html = document.documentElement;
    html.style.overflow = s.htmlOverflow;
    body.style.overflow = s.bodyOverflow;
    body.style.position = s.bodyPosition;
    body.style.top = s.bodyTop;
    body.style.width = s.bodyWidth;
    PROP_COM_SCROLL_LOCK = null;
    window.scrollTo(0, s.scrollY);
    debugLog('lockPageScroll: disabled');
  } catch {
    PROP_COM_SCROLL_LOCK = null;
  }
}

type PropcomLogCtx = {
  runId: string;
  t0: number; // performance.now()
  verbose: boolean;
  lastStateKey?: string;
  lastStateLogAt?: number; // performance.now()
};

let ACTIVE_LOG_CTX: PropcomLogCtx | null = null;

function getVerbosePropcomLogsEnabled(): boolean {
  try {
    const win = window as any;
    if (win?.__CHROME_OVERLAY_DEBUG?.propcom === true) return true;
  } catch {
    // ignore
  }
  try {
    return window.localStorage?.getItem('chromeOverlayVerbosePropcomLogs') === '1';
  } catch {
    return false;
  }
}

function startPropcomRunLogging(): PropcomLogCtx {
  const ctx: PropcomLogCtx = {
    runId: `${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 8)}`,
    t0: performance.now(),
    verbose: getVerbosePropcomLogsEnabled(),
  };
  ACTIVE_LOG_CTX = ctx;
  return ctx;
}

function endPropcomRunLogging() {
  ACTIVE_LOG_CTX = null;
}

function formatPropcomPrefix(): string {
  const iso = new Date().toISOString();
  const ctx = ACTIVE_LOG_CTX;
  if (!ctx) return `[PropCom][Menus][${iso}]`;
  const dt = Math.max(0, Math.round(performance.now() - ctx.t0));
  return `[PropCom][Menus][${iso}][run:${ctx.runId}][+${dt}ms]`;
}

function debugLog(...args: any[]) {
  // Content script / page-injected context: logs go to the page console.
  // Keep prefix stable for easy filtering.
  try {
    // eslint-disable-next-line no-console
    console.log(formatPropcomPrefix(), ...args);
  } catch {
    // ignore
  }
}

function debugVerbose(...args: any[]) {
  if (!ACTIVE_LOG_CTX?.verbose) return;
  debugLog(...args);
}

function snapshotElement(el: Element | null) {
  if (!el) return null;
  const h = el as HTMLElement;
  const cs = window.getComputedStyle(h);
  const rect = h.getBoundingClientRect();
  return {
    tag: h.tagName,
    id: h.id || undefined,
    className: h.className || undefined,
    name: (h as any).name || undefined,
    value: (h as any).value || undefined,
    ariaHidden: h.getAttribute('aria-hidden') || undefined,
    display: cs.display,
    visibility: cs.visibility,
    opacity: cs.opacity,
    rect: { x: rect.x, y: rect.y, w: rect.width, h: rect.height },
  };
}

function forceCloseBootstrapModal(modal: HTMLElement | null, reason: string) {
  try {
    debugLog('forceCloseBootstrapModal: start', { reason, modal: snapshotElement(modal) });
  } catch {
    // ignore
  }

  if (modal) {
    // Try normal close affordances first.
    const closeBtn =
      (modal.querySelector('.modal-header a.close') as HTMLElement | null) ||
      (modal.querySelector("[data-dismiss='modal']") as HTMLElement | null) ||
      (modal.querySelector("button.btn[name='name']") as HTMLElement | null);
    try {
      if (closeBtn) closeBtn.click();
    } catch {
      // ignore
    }

    // Try Bootstrap/jQuery modal('hide') if available.
    try {
      const jq = (window as any).jQuery as any;
      if (typeof jq === 'function') {
        const $m = jq(modal);
        if (typeof $m?.modal === 'function') $m.modal('hide');
      }
    } catch {
      // ignore
    }

    // Force-hide via DOM attributes/styles (last resort).
    try {
      modal.classList.remove('in');
      modal.setAttribute('aria-hidden', 'true');
      (modal as any).style.display = 'none';
    } catch {
      // ignore
    }
  }

  // Remove modal backdrops (Bootstrap uses .modal-backdrop.in).
  try {
    const backdrops = Array.from(document.querySelectorAll('.modal-backdrop')) as HTMLElement[];
    for (const b of backdrops) {
      try {
        b.classList.remove('in');
        (b as any).style.display = 'none';
      } catch {
        // ignore
      }
      try {
        b.remove();
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }

  // Clear body modal state (Bootstrap adds modal-open + padding-right).
  try {
    document.body.classList.remove('modal-open');
    (document.body.style as any).paddingRight = '';
  } catch {
    // ignore
  }

  // Also send an Escape to close any remaining handlers.
  try {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  } catch {
    // ignore
  }
}

function isElementInteractable(el: Element | null): boolean {
  if (!el) return false;
  const h = el as HTMLElement;
  // Check self + ancestor visibility
  let cur: HTMLElement | null = h;
  for (let i = 0; i < 12 && cur; i++) {
    const style = window.getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    cur = cur.parentElement;
  }
  const rect = h.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return false;
  // Off-screen elements are not interactable for our purposes
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  if (rect.bottom <= 0 || rect.right <= 0) return false;
  if (rect.top >= vh || rect.left >= vw) return false;
  return true;
}

async function waitFor(
  predicate: () => boolean,
  { timeoutMs = 15000, intervalMs = 100 }: { timeoutMs?: number; intervalMs?: number } = {}
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(intervalMs);
  }
  throw new Error('Timed out waiting for condition');
}

function normalizeText(input: string): string {
  let s = (input || '').toLowerCase().trim();
  s = s.replace(/['']/g, "'");
  s = s.replace(/[^a-z0-9\s]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (s.startsWith('the ')) s = s.slice(4);
  if (s.startsWith('a ')) s = s.slice(2);
  if (s.startsWith('an ')) s = s.slice(3);
  return s;
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  try {
    el.removeAttribute('readonly');
    (el as any).readOnly = false;
  } catch {
    // ignore
  }
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function click(el: Element | null) {
  if (!el) throw new Error('Expected element but got null');
  (el as HTMLElement).click();
}

function clickUserLike(el: Element | null) {
  if (!el) throw new Error('Expected element but got null');
  const target = el as HTMLElement;
  try {
    target.scrollIntoView({ block: 'center', inline: 'center' });
  } catch {
    // ignore
  }
  // Fire a sequence of events that some UI libs rely on.
  const evt = (type: string) =>
    new MouseEvent(type, { bubbles: true, cancelable: true, view: window });
  try {
    target.dispatchEvent(evt('pointerdown' as any));
  } catch {
    // ignore
  }
  target.dispatchEvent(evt('mousedown'));
  target.dispatchEvent(evt('mouseup'));
  target.dispatchEvent(evt('click'));
  try {
    // Some handlers are attached to native click (Bootstrap / jQuery).
    target.click();
  } catch {
    // ignore
  }
}

async function openBootstrapDropdown(toggleEl: HTMLElement, { timeoutMs = 800 }: { timeoutMs?: number } = {}) {
  const group = toggleEl.closest('.btn-group') as HTMLElement | null;
  if (!group) return;

  // First attempt: our user-like click.
  debugVerbose('openBootstrapDropdown: attempt 1 (clickUserLike)', {
    toggle: snapshotElement(toggleEl),
    group: snapshotElement(group),
  });
  clickUserLike(toggleEl);
  await sleep(60);
  if (group.classList.contains('open')) return;

  // Second attempt: jQuery-triggered click (PropCom uses Bootstrap/jQuery).
  const jq = (window as any).jQuery as any;
  try {
    if (typeof jq === 'function') {
      debugVerbose('openBootstrapDropdown: attempt 2 (jQuery trigger click)');
      jq(toggleEl).trigger('click');
      await sleep(60);
      if (group.classList.contains('open')) return;
    }
  } catch {
    // ignore
  }

  // Last resort: force class open (often enough for Bootstrap dropdown CSS).
  try {
    debugVerbose('openBootstrapDropdown: attempt 3 (force .open on btn-group)');
    group.classList.add('open');
  } catch {
    // ignore
  }

  try {
    await waitFor(() => group.classList.contains('open'), { timeoutMs, intervalMs: 60 });
  } catch {
    // Best-effort only; some pages never reflect "open" but the action links are still clickable.
    debugVerbose('openBootstrapDropdown: did not observe .open on btn-group (continuing)', {
      timeoutMs,
      groupOpen: group.classList.contains('open'),
      group: snapshotElement(group),
    });
  }
}

export function isPropcomMenusListPage(): boolean {
  if (window.location.hostname !== 'my.propcom.co.uk') return false;
  // Normalize trailing slashes so /admin/menus and /admin/menus/ both work.
  const path = window.location.pathname.replace(/\/+$/, '');
  return path === '/admin/menus';
}

export function isPropcomMenuEditPage(): boolean {
  // The edit page used by the Playwright script contains the itemised menu form + category containers.
  return Boolean(
    document.querySelector('form.itemised-top-form') ||
      document.querySelector('div.js-itemised-category') ||
      document.querySelector('a.js-add-category')
  );
}

export function getMenusFromListPage(): PropcomMenuListItem[] {
  const rows = Array.from(document.querySelectorAll('tr.datagrid-item')) as HTMLElement[];
  const out: PropcomMenuListItem[] = [];
  for (const row of rows) {
    const editHref = row.getAttribute('data-edit-href') || '';
    const cells = Array.from(row.querySelectorAll('td.js-edit-on-click')) as HTMLElement[];
    if (cells.length < 2 || !editHref) continue;
    const id = (cells[0].textContent || '').trim();
    const name = (cells[1].textContent || '').trim();
    if (!id || !name) continue;
    const href = editHref.startsWith('/') ? `${window.location.origin}${editHref}` : editHref;
    out.push({ id, name, href });
  }
  return out;
}

type ParsedCategory = {
  id: string;
  name: string;
  el: HTMLElement;
  items: Array<{ id: string; el: HTMLElement }>;
};

function parseCategoriesFromEditPage(): ParsedCategory[] {
  const catDivs = Array.from(document.querySelectorAll('div.js-itemised-category')) as HTMLElement[];
  const categories: ParsedCategory[] = [];
  for (const catDiv of catDivs) {
    const catId = catDiv.getAttribute('data-cat-id') || '';
    if (!catId) continue;
    const nameInput = catDiv.querySelector(`input[name='category[${catId}][name]']`) as HTMLInputElement | null;
    let catName = (nameInput?.value || '').trim();
    const placeholder = (nameInput?.getAttribute('placeholder') || '').trim();
    if (!catName) catName = placeholder && placeholder !== 'Category Name' ? placeholder : 'Unknown';

    const rows = Array.from(catDiv.querySelectorAll('table tbody tr.js-itemised-row')) as HTMLElement[];
    const items = rows
      .map((row) => ({ id: row.getAttribute('data-item-id') || '', el: row }))
      .filter((x) => Boolean(x.id));
    categories.push({ id: catId, name: catName, el: catDiv, items });
  }
  return categories;
}

async function confirmDeleteModal(progress?: ProgressFn) {
  progress?.('Confirming delete modal…');
  // PropCom uses a bootstrap modal: body gains "modal-open", and #ajax-modal becomes visible
  // with aria-hidden="false" and class "in".
  let activeModal: HTMLElement | null = null;
  try {
    await waitFor(() => {
      const m = document.querySelector('form#ajax-modal') as HTMLElement | null;
      if (!m) return false;
      if (!document.body.classList.contains('modal-open')) return false;
      if (m.getAttribute('aria-hidden') === 'true') return false;
      if (!m.classList.contains('in')) return false;
      const cs = window.getComputedStyle(m);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
      activeModal = m;
      return true;
    }, { timeoutMs: 30000, intervalMs: 150 });
  } catch {
    debugLog('confirmDeleteModal: modal never became visible (body.modal-open / #ajax-modal.in)');
    throw new Error('Delete confirmation modal did not appear');
  }

  debugLog('confirmDeleteModal: active modal found');
  
  // TypeScript doesn't know activeModal is set after waitFor, so assert it
  const modal = activeModal!;

  const isModalDismissed = () => {
    if (!document.body.classList.contains('modal-open')) return true;
    if (!modal) return true;
    if (modal.getAttribute('aria-hidden') === 'true') return true;
    if (!modal.classList.contains('in')) return true;
    const cs = window.getComputedStyle(modal);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return true;
    return false;
  };

  const checkboxes = Array.from(modal.querySelectorAll("input[type='checkbox']")) as HTMLInputElement[];
  debugLog('confirmDeleteModal: found checkboxes', checkboxes.length);
  for (const cb of checkboxes) {
    if (cb.disabled) continue;
    if (!cb.checked) {
      try {
        // Prefer clicking the input directly; if it's styled/hidden, try clicking its label/parent too.
        cb.click();
      } catch {
        // ignore
      }
      try {
        const id = cb.id;
        if (id) {
          const label = modal.querySelector(`label[for='${CSS.escape(id)}']`) as HTMLElement | null;
          if (label) label.click();
        }
      } catch {
        // ignore
      }
      cb.checked = true;
      cb.dispatchEvent(new Event('input', { bubbles: true }));
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  // Click the best "Confirm" control we can find.
  const confirmCandidates: Array<HTMLElement | null | undefined> = [
    modal.querySelector("input.js-modal-submit[name='submit'][value='Confirm']") as HTMLElement | null,
    modal.querySelector("input[name='submit'][value='Confirm']") as HTMLElement | null,
    modal.querySelector("button.js-modal-submit[type='submit']") as HTMLElement | null,
    modal.querySelector("button[type='submit']") as HTMLElement | null,
    modal.querySelector('.btn-primary.js-modal-submit') as HTMLElement | null,
    modal.querySelector('.btn-primary') as HTMLElement | null,
    modal.querySelector("a.btn-primary") as HTMLElement | null,
    Array.from(modal.querySelectorAll('button, a, input[type="button"], input[type="submit"]')).find((el) =>
      /confirm/i.test((el as HTMLButtonElement).textContent || (el as HTMLInputElement).value || '')
    ) as HTMLElement | undefined,
  ];
  const confirmBtn = confirmCandidates.find(Boolean) as HTMLElement | null;
  debugLog('confirmDeleteModal: confirmBtn found?', Boolean(confirmBtn), confirmBtn);
  if (!confirmBtn) throw new Error('No confirm button found in delete modal');
  clickUserLike(confirmBtn);

  // Wait for modal to disappear; if it doesn't, try again then close/escape.
  try {
    await waitFor(isModalDismissed, { timeoutMs: 30000, intervalMs: 150 });
    debugLog('confirmDeleteModal: dismissed');
  } catch {
    debugLog('confirmDeleteModal: first dismiss wait failed, retrying');
    // second attempt: re-check checkboxes and re-click confirm
    const cb2 = Array.from(modal.querySelectorAll("input[type='checkbox']")) as HTMLInputElement[];
    for (const cb of cb2) {
      if (!cb.disabled && !cb.checked) {
        cb.checked = true;
        cb.dispatchEvent(new Event('input', { bubbles: true }));
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    clickUserLike(confirmBtn);

    // final wait; otherwise try to close
    try {
      await waitFor(isModalDismissed, { timeoutMs: 15000, intervalMs: 150 });
      debugLog('confirmDeleteModal: dismissed after retry');
    } catch {
      debugLog('confirmDeleteModal: still not dismissed, attempting close/escape');
      const closeBtn =
        (modal.querySelector('.modal-header a.close') as HTMLElement | null) ||
        (modal.querySelector("[data-dismiss='modal']") as HTMLElement | null) ||
        (modal.querySelector('.btn-secondary') as HTMLElement | null);
      if (closeBtn) closeBtn.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      throw new Error('Delete confirmation modal did not dismiss after confirming');
    }
  }

  await sleep(250);
}

async function confirmDeleteModalOrSuccess(
  successPredicate: () => boolean,
  progress?: ProgressFn
): Promise<'modal_dismissed' | 'success_predicate'> {
  // PropCom sometimes completes the delete but keeps the modal open.
  // Treat deletion as successful if the target disappears. This function is intentionally
  // single-threaded (no background promise) to avoid confusing "dismissed" logs after we continue.
  progress?.('Confirming delete modal…');
  debugVerbose('confirmDeleteModalOrSuccess: start');

  const waitStart = performance.now();
  let modal: HTMLElement | null = null;
  await waitFor(() => {
    const m = document.querySelector('form#ajax-modal') as HTMLElement | null;
    if (!m) return false;
    if (!document.body.classList.contains('modal-open')) return false;
    if (m.getAttribute('aria-hidden') === 'true') return false;
    if (!m.classList.contains('in')) return false;
    const cs = window.getComputedStyle(m);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    modal = m;
    return true;
  }, { timeoutMs: 30000, intervalMs: 150 });

  debugVerbose('confirmDeleteModalOrSuccess: modal visible', {
    waitedMs: Math.round(performance.now() - waitStart),
    bodyModalOpen: document.body.classList.contains('modal-open'),
    modal: snapshotElement(modal),
  });

  const clickConfirmOnce = () => {
    if (!modal) throw new Error('Modal unexpectedly null');
    const cb = modal.querySelector("input[type='checkbox'][name='confirm']") as HTMLInputElement | null;
    if (cb && !cb.checked && !cb.disabled) {
      try {
        cb.click();
      } catch {
        // ignore
      }
      cb.checked = true;
      cb.dispatchEvent(new Event('input', { bubbles: true }));
      cb.dispatchEvent(new Event('change', { bubbles: true }));
    }

    const confirmBtn =
      (modal.querySelector("input.js-modal-submit[name='submit'][value='Confirm']") as HTMLElement | null) ||
      (modal.querySelector("input[name='submit'][value='Confirm']") as HTMLElement | null) ||
      (modal.querySelector("button.js-modal-submit[type='submit']") as HTMLElement | null) ||
      (modal.querySelector("button[type='submit']") as HTMLElement | null) ||
      (modal.querySelector('.btn-primary.js-modal-submit') as HTMLElement | null) ||
      (modal.querySelector('.btn-primary') as HTMLElement | null);

    debugVerbose('confirmDeleteModalOrSuccess: clicking confirm', {
      confirmBtn: snapshotElement(confirmBtn),
      confirmCheckbox: snapshotElement(cb),
      bodyModalOpen: document.body.classList.contains('modal-open'),
    });
    if (!confirmBtn) throw new Error('No confirm button found in delete modal');
    clickUserLike(confirmBtn);
  };

  const isDismissed = () => {
    if (!document.body.classList.contains('modal-open')) return true;
    if (!modal) return true;
    if (modal.getAttribute('aria-hidden') === 'true') return true;
    if (!modal.classList.contains('in')) return true;
    const cs = window.getComputedStyle(modal);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return true;
    return false;
  };

  // Click confirm and then wait for either success predicate or dismissal.
  clickConfirmOnce();

  const loopStart = performance.now();
  let lastLogAt = 0;
  let reClickAtMs = 6000;
  while (performance.now() - loopStart < 45000) {
    let predicateOk = false;
    try {
      predicateOk = Boolean(successPredicate());
    } catch {
      predicateOk = false;
    }

    const dismissed = isDismissed();
    const stateKey = `${predicateOk ? 'pred:1' : 'pred:0'}|${dismissed ? 'dismiss:1' : 'dismiss:0'}|${
      document.body.classList.contains('modal-open') ? 'body:open' : 'body:closed'
    }`;

    if (ACTIVE_LOG_CTX?.verbose) {
      const now = performance.now();
      const shouldLog = stateKey !== ACTIVE_LOG_CTX.lastStateKey || now - (ACTIVE_LOG_CTX.lastStateLogAt || 0) > 1500;
      if (shouldLog) {
        ACTIVE_LOG_CTX.lastStateKey = stateKey;
        ACTIVE_LOG_CTX.lastStateLogAt = now;
        debugVerbose('confirmDeleteModalOrSuccess: state', {
          stateKey,
          modal: snapshotElement(modal),
        });
      }
    }

    if (predicateOk) {
      debugLog('confirmDeleteModalOrSuccess: success predicate satisfied (continuing even if modal is still open)');
      // Force close the modal/backdrop so the user isn't left stuck with "Remove Category".
      forceCloseBootstrapModal(modal, 'success_predicate');
      try {
        await waitFor(() => isDismissed(), { timeoutMs: 1200, intervalMs: 80 });
      } catch {
        forceCloseBootstrapModal(modal, 'success_predicate_retry');
      }
      return 'success_predicate';
    }
    if (dismissed) {
      debugLog('confirmDeleteModalOrSuccess: modal dismissed');
      return 'modal_dismissed';
    }

    // If it's taking a while, try clicking confirm again (PropCom sometimes ignores the first click).
    const elapsed = performance.now() - loopStart;
    if (elapsed > reClickAtMs) {
      reClickAtMs += 8000;
      debugLog('confirmDeleteModalOrSuccess: modal still open; re-clicking confirm');
      try {
        clickConfirmOnce();
      } catch (e: any) {
        debugVerbose('confirmDeleteModalOrSuccess: re-click confirm failed', { error: e?.message });
      }
    }

    // Throttle tick to keep CPU low.
    await sleep(200);

    // Extra periodic log even in non-verbose mode (every ~8s) to help remote debugging.
    if (!ACTIVE_LOG_CTX?.verbose) {
      const now = performance.now();
      if (now - lastLogAt > 8000) {
        lastLogAt = now;
        debugLog('confirmDeleteModalOrSuccess: still waiting…', {
          bodyModalOpen: document.body.classList.contains('modal-open'),
        });
      }
    }
  }

  throw new Error('Delete confirmation did not complete (modal stayed open and target did not disappear)');
}

async function deleteCategory(catId: string, progress?: ProgressFn) {
  const catEl = document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null;
  if (!catEl) return;

  progress?.(`Deleting category (id: ${catId})…`);
  const deleteSel = '.category-control a.js-delete-category';

  for (let attempt = 1; attempt <= 2; attempt++) {
    debugLog('deleteCategory: open dropdown', { catId, attempt });
    const toggle = catEl.querySelector('.category-control .dropdown-toggle') as HTMLElement | null;
    if (toggle) await openBootstrapDropdown(toggle, { timeoutMs: 800 });

    try {
      await waitFor(() => {
        const group = toggle?.closest('.btn-group') as HTMLElement | null;
        const del = catEl.querySelector(deleteSel) as HTMLElement | null;
        return Boolean(group?.classList.contains('open')) && isElementInteractable(del);
      }, { timeoutMs: 650, intervalMs: 80 });
    } catch {
      // Not fatal; the delete link often exists and is clickable even if dropdown state isn't observable.
      debugLog('deleteCategory: dropdown not observed as interactable (continuing)', { catId, attempt });
    }

    debugLog('deleteCategory: click delete link', { catId, attempt });
    const deleteLink = catEl.querySelector(deleteSel) as HTMLElement | null;
    clickUserLike(deleteLink);
    await sleep(120);

    try {
      await confirmDeleteModalOrSuccess(
        () => !document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`),
        progress
      );
      await sleep(350);
      return;
    } catch (e: any) {
      debugLog('deleteCategory: confirmDeleteModal failed', { catId, attempt, error: e?.message });
      if (attempt === 2) throw e;
      await sleep(250);
    }
  }
}

async function deleteItemRow(rowEl: HTMLElement, progress?: ProgressFn) {
  progress?.('Deleting item row…');
  for (let attempt = 1; attempt <= 2; attempt++) {
    debugLog('deleteItemRow: open dropdown', { attempt });
    const toggle = rowEl.querySelector('.btn-group .dropdown-toggle') as HTMLElement | null;
    if (toggle) await openBootstrapDropdown(toggle, { timeoutMs: 800 });

    try {
      await waitFor(() => {
        const group = toggle?.closest('.btn-group') as HTMLElement | null;
        const del = rowEl.querySelector('.btn-group a.js-delete-row') as HTMLElement | null;
        return Boolean(group?.classList.contains('open')) && isElementInteractable(del);
      }, { timeoutMs: 650, intervalMs: 80 });
    } catch {
      debugLog('deleteItemRow: dropdown not observed as interactable (continuing)', { attempt });
    }

    debugLog('deleteItemRow: click delete link', { attempt });
    const deleteLink = rowEl.querySelector('.btn-group a.js-delete-row') as HTMLElement | null;
    clickUserLike(deleteLink);
    await sleep(120);
    try {
      await confirmDeleteModalOrSuccess(() => !document.body.contains(rowEl), progress);
      await sleep(350);
      return;
    } catch (e: any) {
      debugLog('deleteItemRow: confirmDeleteModal failed', { attempt, error: e?.message });
      if (attempt === 2) throw e;
      await sleep(250);
    }
  }
}

async function createCategory(catName: string, catDescription: string, progress?: ProgressFn): Promise<string> {
  progress?.(`Creating category: ${catName}`);
  const before = document.querySelectorAll('div.js-itemised-category').length;
  click(document.querySelector('a.js-add-category'));
  await waitFor(() => document.querySelectorAll('div.js-itemised-category').length > before, { timeoutMs: 15000 });

  // New category is appended
  const newCat = Array.from(document.querySelectorAll('div.js-itemised-category')).at(-1) as HTMLElement | undefined;
  if (!newCat) throw new Error('Failed to locate newly created category container');
  const newCatId = newCat.getAttribute('data-cat-id') || '';
  if (!newCatId) throw new Error('New category is missing data-cat-id');

  const nameInput = newCat.querySelector(`input[name='category[${newCatId}][name]']`) as HTMLInputElement | null;
  if (!nameInput) throw new Error('New category name input not found');
  setInputValue(nameInput, catName);

  if (catDescription) {
    const desc = newCat.querySelector(`textarea[name='category[${newCatId}][description]']`) as HTMLTextAreaElement | null;
    if (desc) setInputValue(desc, catDescription);
  }

  await sleep(400);
  return newCatId;
}

async function addItemToCategory(catId: string, item: PropcomMenuUpdateItem, progress?: ProgressFn) {
  const catEl = document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null;
  if (!catEl) throw new Error(`Category not found: ${catId}`);

  const tbody = catEl.querySelector('table tbody') as HTMLElement | null;
  if (!tbody) throw new Error(`Category table tbody not found: ${catId}`);

  let lastRow = tbody.querySelector('tr:last-child') as HTMLElement | null;
  if (!lastRow) throw new Error(`No row found in category: ${catId}`);

  const lastNameInput = lastRow.querySelector("input[name*='[name]']") as HTMLInputElement | null;
  if (lastNameInput && lastNameInput.value.trim()) {
    // Need to add a new row
    click(catEl.querySelector('a.js-add-row'));
    await sleep(400);
    lastRow = tbody.querySelector('tr:last-child') as HTMLElement | null;
  }

  if (!lastRow) throw new Error(`Failed to obtain a new row for category: ${catId}`);

  progress?.(`Adding item: ${item.name}`);

  const nameInput = lastRow.querySelector("input[name*='[name]']") as HTMLInputElement | null;
  if (nameInput) setInputValue(nameInput, item.name || '');

  const desc = lastRow.querySelector("textarea[name*='[description]']") as HTMLTextAreaElement | null;
  if (desc) setInputValue(desc, item.description || '');

  const priceInputs = Array.from(lastRow.querySelectorAll("input[name*='[cells]']")) as HTMLInputElement[];
  const pricing = item.pricing || {};
  if (priceInputs[0]) setInputValue(priceInputs[0], pricing.field_1 || '');
  if (priceInputs[1]) setInputValue(priceInputs[1], pricing.field_2 || '');
  if (priceInputs[2]) setInputValue(priceInputs[2], pricing.field_3 || '');

  await sleep(150);
}

async function cleanLastCategory(category: ParsedCategory, progress?: ProgressFn) {
  progress?.(`Cleaning last category '${category.name}'…`);
  // Delete all items
  const rows = Array.from(category.el.querySelectorAll('table tbody tr.js-itemised-row')) as HTMLElement[];
  for (const row of rows) {
    await deleteItemRow(row, progress);
  }
  // Reset category name and description
  const catId = category.id;
  const nameInput = category.el.querySelector(`input[name='category[${catId}][name]']`) as HTMLInputElement | null;
  // Clear value (PropCom uses placeholder="Category Name")
  if (nameInput) setInputValue(nameInput, '');
  const desc = category.el.querySelector(`textarea[name='category[${catId}][description]']`) as HTMLTextAreaElement | null;
  if (desc) setInputValue(desc, '');
  await sleep(300);
}

async function prepareEmptyCategory(catId: string, progress?: ProgressFn) {
  const catEl = getCategoryEl(catId);
  if (!catEl) throw new Error(`Category not found: ${catId}`);
  progress?.(`Preparing empty category (id: ${catId})…`);

  // Ensure it has at least one row, then clear inputs.
  await ensureAtLeastOneRow(catId, progress);
  const rows = getCategoryItemRows(catEl);
  if (rows[0]) clearRowInputs(rows[0]);

  // Clear name/description (will be set to JSON category later).
  const nameInput = catEl.querySelector(`input[name='category[${catId}][name]']`) as HTMLInputElement | null;
  if (nameInput) setInputValue(nameInput, '');
  const desc = catEl.querySelector(`textarea[name='category[${catId}][description]']`) as HTMLTextAreaElement | null;
  if (desc) setInputValue(desc, '');

  await sleep(200);
}

async function purgeAllCategoriesExceptOne(progress?: ProgressFn): Promise<ParsedCategory | null> {
  progress?.('Phase 1: purging categories (create empty base + delete all others)…');
  debugLog('Phase 1: purgeAllCategoriesExceptOne start');
  const before = parseCategoriesFromEditPage();
  debugLog('Phase 1: categories found', before.map((c) => ({ id: c.id, name: c.name, items: c.items.length })));

  // Create a brand new category to act as the "base". This avoids ever needing to delete
  // rows down to zero (PropCom requires minimum 1 row), and avoids legacy leftovers.
  progress?.('Phase 1: creating empty base category…');
  const baseId = await createCategory('', '', progress);
  await prepareEmptyCategory(baseId, progress);

  // Delete all other categories.
  const afterCreate = parseCategoriesFromEditPage();
  const toDelete = afterCreate.filter((c) => c.id !== baseId);
  for (const cat of toDelete) {
    debugLog('Phase 1: deleting category', { id: cat.id, name: cat.name });
    await deleteCategory(cat.id, progress);
  }

  const fresh = parseCategoriesFromEditPage();
  const base = fresh.find((c) => c.id === baseId) || fresh[0] || null;
  debugLog('Phase 1: remaining base category', base ? { id: base.id, name: base.name } : null);
  return base;
}

function getCategoryEl(catId: string): HTMLElement | null {
  return document.querySelector(`div.js-itemised-category[data-cat-id='${CSS.escape(catId)}']`) as HTMLElement | null;
}

function getCategoryItemRows(catEl: HTMLElement): HTMLElement[] {
  return Array.from(catEl.querySelectorAll('table tbody tr.js-itemised-row')) as HTMLElement[];
}

function getRowNameInput(rowEl: HTMLElement): HTMLInputElement | null {
  return rowEl.querySelector("input[name*='[name]']") as HTMLInputElement | null;
}

function clearRowInputs(rowEl: HTMLElement) {
  const nameInput = getRowNameInput(rowEl);
  if (nameInput) setInputValue(nameInput, '');
  const desc = rowEl.querySelector("textarea[name*='[description]']") as HTMLTextAreaElement | null;
  if (desc) setInputValue(desc, '');
  const priceInputs = Array.from(rowEl.querySelectorAll("input[name*='[cells]']")) as HTMLInputElement[];
  for (const p of priceInputs) setInputValue(p, '');
}

function isRowEffectivelyEmpty(rowEl: HTMLElement): boolean {
  const nameInput = getRowNameInput(rowEl);
  const desc = rowEl.querySelector("textarea[name*='[description]']") as HTMLTextAreaElement | null;
  const priceInputs = Array.from(rowEl.querySelectorAll("input[name*='[cells]']")) as HTMLInputElement[];
  const nameV = (nameInput?.value || '').trim();
  const descV = (desc?.value || '').trim();
  const pricesV = priceInputs.map((p) => (p.value || '').trim()).join('');
  return !nameV && !descV && !pricesV;
}

async function ensureAtLeastOneRow(catId: string, progress?: ProgressFn) {
  const catEl = getCategoryEl(catId);
  if (!catEl) throw new Error(`Category not found: ${catId}`);
  const tbody = catEl.querySelector('table tbody') as HTMLElement | null;
  if (!tbody) throw new Error(`Category table tbody not found: ${catId}`);
  const rows = getCategoryItemRows(catEl);
  if (rows.length > 0) return;
  // If there are no rows, click "Add Item" once.
  const before = rows.length;
  const add = catEl.querySelector('a.js-add-row') as HTMLElement | null;
  if (!add) return;
  debugVerbose('ensureAtLeastOneRow: clicking add row', { catId });
  clickUserLike(add);
  await waitFor(() => getCategoryItemRows(catEl).length > before, { timeoutMs: 8000, intervalMs: 120 });
}

async function clearCategoryItems(catId: string, progress?: ProgressFn) {
  const catEl = getCategoryEl(catId);
  if (!catEl) throw new Error(`Category not found: ${catId}`);
  progress?.(`Clearing existing items in category (id: ${catId})…`);

  // PropCom enforces: you must have at least 1 row. So we delete down to 1 row,
  // then clear that remaining row's inputs.
  await ensureAtLeastOneRow(catId, progress);
  let rows = getCategoryItemRows(catEl);

  // Delete from bottom up (safer with live DOM), but never delete the last remaining row.
  for (let i = rows.length - 1; i >= 1; i--) {
    await deleteItemRow(rows[i], progress);
    await sleep(80);
  }

  // Clear the remaining row to ensure no legacy content survives.
  rows = getCategoryItemRows(catEl);
  if (rows[0]) clearRowInputs(rows[0]);
  await sleep(120);
}

async function fillCategoryItemsExact(catId: string, items: PropcomMenuUpdateItem[], progress?: ProgressFn) {
  const catEl = getCategoryEl(catId);
  if (!catEl) throw new Error(`Category not found: ${catId}`);
  const tbody = catEl.querySelector('table tbody') as HTMLElement | null;
  if (!tbody) throw new Error(`Category table tbody not found: ${catId}`);

  // Ensure we have at least one row to start.
  await ensureAtLeastOneRow(catId, progress);

  // Ensure enough rows exist.
  for (let i = 0; i < items.length; i++) {
    let rows = getCategoryItemRows(catEl);
    if (rows.length > i) continue;
    const before = rows.length;
    const add = catEl.querySelector('a.js-add-row') as HTMLElement | null;
    if (!add) throw new Error('Add Item row button not found');
    clickUserLike(add);
    await waitFor(() => getCategoryItemRows(catEl).length > before, { timeoutMs: 12000, intervalMs: 120 });
    await sleep(120);
  }

  // Fill rows in exact JSON order.
  const rowsNow = getCategoryItemRows(catEl);
  for (let i = 0; i < items.length; i++) {
    const row = rowsNow[i];
    const item = items[i];
    if (!row) continue;
    progress?.(`Adding item: ${item.name}`);
    const nameInput = getRowNameInput(row);
    if (nameInput) setInputValue(nameInput, item.name || '');
    const desc = row.querySelector("textarea[name*='[description]']") as HTMLTextAreaElement | null;
    if (desc) setInputValue(desc, item.description || '');
    const priceInputs = Array.from(row.querySelectorAll("input[name*='[cells]']")) as HTMLInputElement[];
    const pricing = item.pricing || {};
    if (priceInputs[0]) setInputValue(priceInputs[0], pricing.field_1 || '');
    if (priceInputs[1]) setInputValue(priceInputs[1], pricing.field_2 || '');
    if (priceInputs[2]) setInputValue(priceInputs[2], pricing.field_3 || '');
    await sleep(120);
  }

  // Do NOT delete rows here. PropCom enforces minimum 1 row and can show
  // "Remove Row" warnings. Instead, clear any extra rows to avoid leftovers.
  const finalRows = getCategoryItemRows(catEl);
  for (let i = items.length; i < finalRows.length; i++) {
    clearRowInputs(finalRows[i]);
  }
}

function parseAndValidateMenuJson(raw: string): PropcomMenuUpdateJson {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Menu JSON must be an object');
  }
  const keys = Object.keys(parsed);
  const categoryKeys = keys.filter((k) => k !== 'menu_name' && k !== 'category_descriptions');
  if (categoryKeys.length === 0) {
    throw new Error('Menu JSON must contain at least one category (besides menu_name/category_descriptions)');
  }
  for (const k of categoryKeys) {
    if (!Array.isArray((parsed as any)[k])) {
      throw new Error(`Category "${k}" must be an array of items`);
    }
  }
  return parsed as PropcomMenuUpdateJson;
}

async function saveMenu(progress?: ProgressFn) {
  progress?.('Saving menu…');
  const selectors = [
    "form.itemised-top-form button[name='save']",
    "button[name='save']",
    "form button[name='save']",
    "input[name='save']",
    "button[type='submit']",
    "form .btn-primary",
  ];
  let btn: HTMLElement | null = null;
  for (const sel of selectors) {
    btn = document.querySelector(sel) as HTMLElement | null;
    if (btn) break;
  }
  if (!btn) throw new Error('Save button not found on page');
  btn.click();
  await sleep(1000);
}

export async function runPropcomMenuAutomationFromEditPage(
  rawJsonText: string,
  opts: { progress?: ProgressFn; dryRunNoSave?: boolean } = {}
) {
  const progress = opts.progress;
  const dryRunNoSave = Boolean(opts.dryRunNoSave);
  const json = parseAndValidateMenuJson(rawJsonText);

  if (!isPropcomMenuEditPage()) throw new Error('Not on a PropCom menu edit page');

  progress?.('Starting menu automation…');
  const ctx = startPropcomRunLogging();
  debugLog('PropCom automation run context', { runId: ctx.runId, verbose: ctx.verbose });
  debugLog('runPropcomMenuAutomationFromEditPage start', { dryRunNoSave });

  try {
    lockPageScroll();
    // Menu name (optional)
    if (typeof (json as any).menu_name === 'string' && (json as any).menu_name.trim()) {
      const menuNameInput =
        (document.querySelector("input#name[name='name']") as HTMLInputElement | null) ||
        (document.querySelector("input[name='name']") as HTMLInputElement | null);
      if (menuNameInput) {
        debugLog('Setting menu name', { menu_name: (json as any).menu_name });
        setInputValue(menuNameInput, (json as any).menu_name.trim());
        await sleep(120);
      }
    }

    // Phase 1: Purge (create a new empty base category, delete everything else)
    const baseCategory = await purgeAllCategoriesExceptOne(progress);

    // Phase 2: Bulk add
    progress?.('Phase 2: adding categories + items…');
    debugLog('Phase 2 start');
    const jsonCategoryNames = Object.keys(json).filter((k) => k !== 'menu_name' && k !== 'category_descriptions');
    const catDescriptions = (json.category_descriptions || {}) as Record<string, string>;

    // After Phase 1 we should have exactly one (clean) category. Reuse it as the first JSON category
    // to ensure category order matches JSON, then create subsequent categories in JSON order.
    let categories = parseCategoriesFromEditPage();
    const base = (baseCategory && categories.find((c) => c.id === baseCategory.id)) || categories[0];
    if (!base) throw new Error('Expected at least one category after purge');

    for (let idx = 0; idx < jsonCategoryNames.length; idx++) {
      const jsonCat = jsonCategoryNames[idx];
      debugLog('Phase 2: processing category', jsonCat);
      const itemsList = json[jsonCat] as PropcomMenuUpdateItem[];
      let catId: string;

      if (idx === 0) {
        // Reuse the kept category as the first JSON category.
        catId = base.id;
        debugLog('Phase 2: reusing base category for first JSON category', { catId, jsonCat });
      } else {
        debugLog('Phase 2: creating category', jsonCat);
        catId = await createCategory(jsonCat, catDescriptions[jsonCat] || '', progress);
        categories = parseCategoriesFromEditPage();
      }

      // Ensure correct category name/description (and correct order via reuse+create).
      const catEl = getCategoryEl(catId);
      if (catEl) {
        const nameInput = catEl.querySelector(`input[name='category[${catId}][name]']`) as HTMLInputElement | null;
        if (nameInput) setInputValue(nameInput, jsonCat);
        if (catDescriptions[jsonCat]) {
          const desc = catEl.querySelector(`textarea[name='category[${catId}][description]']`) as HTMLTextAreaElement | null;
          if (desc) setInputValue(desc, catDescriptions[jsonCat] || '');
        }
      }

      // Critical: clear any leftover rows/items before filling, then fill in exact JSON order.
      await clearCategoryItems(catId, progress);
      const normalizedItems = (itemsList || []).filter((it) => it?.name);
      debugLog('Phase 2: filling items (exact order)', { cat: jsonCat, count: normalizedItems.length });
      await fillCategoryItemsExact(catId, normalizedItems, progress);
    }

    // Sanity check: log final page order vs JSON order.
    try {
      const finalCats = parseCategoriesFromEditPage();
      const finalNames = finalCats.map((c) => c.name);
      debugLog('Sanity check: category order', { json: jsonCategoryNames, page: finalNames });
    } catch {
      // ignore
    }

    if (dryRunNoSave) {
      progress?.('✅ Draft update complete (NOT saved). Review changes, then click Save on the page if you want to apply.');
      debugLog('Done (dryRunNoSave)');
      return;
    }

    await saveMenu(progress);
    progress?.('✅ Menu automation complete.');
    debugLog('Done (saved)');
  } finally {
    debugLog('PropCom automation finished (cleanup)');
    unlockPageScroll();
    endPropcomRunLogging();
  }
}

export function validatePropcomMenuJson(rawJsonText: string): { ok: true; parsed: PropcomMenuUpdateJson } | { ok: false; error: string } {
  try {
    const parsed = parseAndValidateMenuJson(rawJsonText);
    return { ok: true, parsed };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Invalid JSON' };
  }
}

// Get summary of parsed JSON for display
export function getMenuJsonSummary(json: PropcomMenuUpdateJson): { categories: number; items: number; menuName?: string } {
  const categoryKeys = Object.keys(json).filter((k) => k !== 'menu_name' && k !== 'category_descriptions');
  let totalItems = 0;
  for (const key of categoryKeys) {
    const items = json[key];
    if (Array.isArray(items)) {
      totalItems += items.length;
    }
  }
  return {
    categories: categoryKeys.length,
    items: totalItems,
    menuName: json.menu_name,
  };
}



