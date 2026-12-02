// Storage utilities and types for the extension

// Re-export KeywordConfig from collins-helper
export type { KeywordConfig } from './collins-helper';

export interface CollinsSettings {
  keywords: Array<{
    keyword: string;
    color: string;
    synonyms: string[];
    ignorePhrases: string[];
  }>;
  highlightFullSection: boolean;
  detectTurnovers: boolean;
  autoRefresh: boolean;
}

export const defaultCollinsSettings: CollinsSettings = {
  keywords: [
    { keyword: 'allergy', color: '#fecaca', synonyms: ['allergic', 'allergies'], ignorePhrases: [] },
    { keyword: 'birthday', color: '#bbf7d0', synonyms: ['bday', 'b-day'], ignorePhrases: [] },
    { keyword: 'anniversary', color: '#ddd6fe', synonyms: [], ignorePhrases: [] },
    { keyword: 'wheelchair', color: '#fed7aa', synonyms: ['disabled', 'accessibility'], ignorePhrases: [] },
    { keyword: 'vegan', color: '#a7f3d0', synonyms: ['plant-based', 'plant based'], ignorePhrases: [] },
    { keyword: 'vegetarian', color: '#bfdbfe', synonyms: ['veggie'], ignorePhrases: [] },
  ],
  highlightFullSection: false,
  detectTurnovers: true,
  autoRefresh: true,
};

export interface AIReviewSettings {
  openaiApiKey: string;
  gptModel: string;
  aiReviewTone: 'warm' | 'professional' | 'casual' | 'enthusiastic';
  aiReviewFormat: 'single' | 'paragraphs';
  aiReviewMaxWords: number;
  aiReviewSignOff: string;
  aiReviewAutoDerive: boolean;
  aiReviewPrompt: string;
  autoAttachFiles: boolean;
}

export const DEFAULT_PROMPT_TEMPLATE = `You are a hospitality professional writing a response to a customer review on behalf of the venue team.

VOICE & STYLE:
- Write in FIRST PERSON using "we", "our", "us" throughout
- Use UK English spelling and grammar (e.g. "favourite" not "favorite", "apologise" not "apologize")
- Tone: {{toneDescription}}
- Never refer to the venue by name in the body of the response - only use "we/our/us"
- Be genuine and personal, avoid generic corporate language

{{venueLine}}

RESPONSE STRUCTURE BY RATING:
- 5 stars: Express genuine delight, highlight specific positives they mentioned, warmly invite them back
- 4 stars: Thank them sincerely, acknowledge what they enjoyed, subtly address any minor concerns
- 3 stars: Be balanced and constructive, thank them for honest feedback, show commitment to improvement
- 2 stars: Apologise sincerely without being defensive, acknowledge their disappointment, offer to make it right
- 1 star: Lead with a genuine apology, take responsibility, invite them to contact you directly to resolve

PERSONALISATION:
- Address the reviewer by their first name if provided
- Reference specific details from their review to show you've read it carefully
- If they mentioned a specific dish, drink, staff member, or occasion - acknowledge it

FORMAT RULES:
{{formatInstruction}}
Maximum length: {{maxWords}} words

SIGN-OFF:
Sign off as: "{{signOff}}"

IMPORTANT:
- Keep responses concise and impactful - every word should earn its place
- End on a forward-looking, positive note where appropriate`;

export const defaultAIReviewSettings: AIReviewSettings = {
  openaiApiKey: '',
  gptModel: 'gpt-4o',
  aiReviewTone: 'warm',
  aiReviewFormat: 'single',
  aiReviewMaxWords: 100,
  aiReviewSignOff: 'The Team',
  aiReviewAutoDerive: true,
  aiReviewPrompt: DEFAULT_PROMPT_TEMPLATE,
  autoAttachFiles: true,
};

// Chrome storage wrapper
// Drafted review type for persistence
export interface DraftedReview {
  reviewId: string;
  draftedReply: string;
  timestamp: number;
}

export const storage = {
  get: async <T>(key: string): Promise<T | null> => {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      return new Promise((resolve) => {
        chrome.storage.sync.get([key], (result) => {
          resolve(result[key] || null);
        });
      });
    }
    // Fallback to localStorage for development
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : null;
  },

  // Use local storage for larger data like drafts
  getLocal: async <T>(key: string): Promise<T | null> => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      return new Promise((resolve) => {
        chrome.storage.local.get([key], (result) => {
          resolve(result[key] || null);
        });
      });
    }
    // Fallback to localStorage for development
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : null;
  },

  setLocal: async <T>(key: string, value: T): Promise<void> => {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      return new Promise((resolve) => {
        chrome.storage.local.set({ [key]: value }, resolve);
      });
    }
    // Fallback to localStorage for development
    localStorage.setItem(key, JSON.stringify(value));
  },

  set: async <T>(key: string, value: T): Promise<void> => {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync) {
      return new Promise((resolve) => {
        chrome.storage.sync.set({ [key]: value }, resolve);
      });
    }
    // Fallback to localStorage for development
    localStorage.setItem(key, JSON.stringify(value));
  },

  getAIReviewSettings: async (): Promise<AIReviewSettings> => {
    const settings = await storage.get<AIReviewSettings>('aiReviewSettings');
    return { ...defaultAIReviewSettings, ...settings };
  },

  setAIReviewSettings: async (settings: Partial<AIReviewSettings>): Promise<void> => {
    const current = await storage.getAIReviewSettings();
    await storage.set('aiReviewSettings', { ...current, ...settings });
  },

  // Drafted reviews storage (uses local storage for larger capacity)
  getDraftedReviews: async (): Promise<DraftedReview[]> => {
    const drafts = await storage.getLocal<DraftedReview[]>('draftedReviews');
    return drafts || [];
  },

  setDraftedReviews: async (drafts: DraftedReview[]): Promise<void> => {
    // Only keep drafts from the last 24 hours
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const recentDrafts = drafts.filter(d => d.timestamp > oneDayAgo);
    await storage.setLocal('draftedReviews', recentDrafts);
  },

  saveDraft: async (reviewId: string, draftedReply: string): Promise<void> => {
    const drafts = await storage.getDraftedReviews();
    const existingIndex = drafts.findIndex(d => d.reviewId === reviewId);
    const newDraft: DraftedReview = { reviewId, draftedReply, timestamp: Date.now() };
    
    if (existingIndex >= 0) {
      drafts[existingIndex] = newDraft;
    } else {
      drafts.push(newDraft);
    }
    
    await storage.setDraftedReviews(drafts);
  },

  getDraft: async (reviewId: string): Promise<string | null> => {
    const drafts = await storage.getDraftedReviews();
    const draft = drafts.find(d => d.reviewId === reviewId);
    return draft?.draftedReply || null;
  },

  // Collins settings (use LOCAL storage for larger keyword lists)
  getCollinsSettings: async (): Promise<CollinsSettings> => {
    const settings = await storage.getLocal<CollinsSettings>('collinsSettings');
    return { ...defaultCollinsSettings, ...settings };
  },

  setCollinsSettings: async (settings: Partial<CollinsSettings>): Promise<void> => {
    const current = await storage.getCollinsSettings();
    await storage.setLocal('collinsSettings', { ...current, ...settings });
  },
};

