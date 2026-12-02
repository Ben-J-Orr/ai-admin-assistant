// Minimal in-memory stand-in for the chrome.* APIs the overlay uses, so the UI can run as a normal web page.
import { defaultAIReviewSettings } from "../src/lib/storage"

type Store = Record<string, unknown>
type ChangeListener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void

const params = new URLSearchParams(location.search)
const changeListeners = new Set<ChangeListener>()

function makeArea(name: string, seed: Store) {
  const data: Store = structuredClone(seed)
  const pick = (keys?: string | string[] | Store | null): Store => {
    if (keys == null) return structuredClone(data)
    if (typeof keys === "string") keys = [keys]
    if (Array.isArray(keys)) return Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, structuredClone(data[k])]))
    return Object.fromEntries(Object.entries(keys).map(([k, d]) => [k, k in data ? structuredClone(data[k]) : d]))
  }
  return {
    get(keys?: string | string[] | Store | null, cb?: (r: Store) => void) {
      const result = pick(keys)
      if (cb) setTimeout(() => cb(result), 0)
      return Promise.resolve(result)
    },
    set(items: Store, cb?: () => void) {
      const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {}
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data[k], newValue: v }
        data[k] = structuredClone(v)
      }
      setTimeout(() => {
        changeListeners.forEach((l) => l(changes, name))
        cb?.()
      }, 0)
      return Promise.resolve()
    },
    remove(keys: string | string[], cb?: () => void) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k]
      if (cb) setTimeout(cb, 0)
      return Promise.resolve()
    },
  }
}

const listenerStub = { addListener() {}, removeListener() {}, hasListener: () => false }

;(window as unknown as { chrome: unknown }).chrome = {
  storage: {
    sync: makeArea("sync", {
      settings: {
        darkMode: params.get("theme") === "dark",
        autoProcess: true,
        keywordHighlighting: true,
        notifications: true,
        buttonPosition: "bottom-right",
        perPageSettings: false,
        showParticles: true,
        showBlur: true,
      },
      aiReviewSettings: {
        ...defaultAIReviewSettings,
        // Placeholder only: every AI call in the demo is answered by mock-host.ts.
        openaiApiKey: "demo-key-not-real",
        aiReviewSignOff: "The Old Crown Team",
      },
    }),
    local: makeArea("local", {
      collinsSettings: {
        highlightFullSection: false,
        detectTurnovers: true,
        autoRefresh: true,
        keywords: [
          { keyword: "allergy", color: "#ffcccc", synonyms: ["allergic", "nut", "gluten", "coeliac"], ignorePhrases: ["no allergies"] },
          { keyword: "vegan", color: "#ffcccc", synonyms: ["vegetarian", "dairy free"], ignorePhrases: [] },
          { keyword: "birthday", color: "#fff3cd", synonyms: ["anniversary", "cake", "celebration"], ignorePhrases: [] },
          { keyword: "highchair", color: "#fff3cd", synonyms: ["high chair", "booster"], ignorePhrases: [] },
          { keyword: "wheelchair", color: "#d1ecf1", synonyms: ["step-free", "pram", "mobility"], ignorePhrases: [] },
          { keyword: "garden", color: "#d4edda", synonyms: ["window", "outside", "terrace"], ignorePhrases: [] },
        ],
      },
    }),
    onChanged: {
      addListener: (l: ChangeListener) => changeListeners.add(l),
      removeListener: (l: ChangeListener) => changeListeners.delete(l),
      hasListener: (l: ChangeListener) => changeListeners.has(l),
    },
  },
  runtime: {
    id: "demo",
    lastError: undefined,
    getURL: (path: string) => new URL(path, location.origin).href,
    sendMessage: () => Promise.resolve(),
    onMessage: listenerStub,
    onInstalled: listenerStub,
  },
  tabs: {
    query: (_q: unknown, cb?: (tabs: unknown[]) => void) => {
      cb?.([])
      return Promise.resolve([])
    },
    sendMessage: () => Promise.resolve(),
  },
}
