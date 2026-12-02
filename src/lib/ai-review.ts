// AI Review Response functionality

import type { AIReviewSettings } from './storage';
import { DEFAULT_PROMPT_TEMPLATE } from './storage';

export interface ReviewData {
  reviewerName: string;
  starRating: number;
  reviewContent: string;
  element: HTMLElement;
}

export function detectVenueNameFromPage(): string | null {
  // Preferred: the explicit venue label shown on each review card (Reputation.com UI).
  // Example: <div class="r4e-review-location">The Old Crown</div>
  const locationEl = document.querySelector('.r4e-review-location') as HTMLElement | null;
  if (locationEl) {
    const name = (locationEl.textContent || '').replace(/\s+/g, ' ').trim();
    if (name) return name;
  }

  // Reputation.com: venue tooltip is commonly on/near the avatar element.
  const avatar =
    (document.querySelector('.r4e-avatar') as HTMLElement | null) ||
    (document.querySelector('.r4e-avatar *') as HTMLElement | null);

  const candidates: Array<HTMLElement | null> = [];
  if (avatar) {
    candidates.push(avatar);
    candidates.push(avatar.firstElementChild as HTMLElement | null);
    candidates.push(avatar.querySelector('.avatar-initials') as HTMLElement | null);
    candidates.push(avatar.closest('[title]') as HTMLElement | null);
    candidates.push(avatar.closest('[aria-label]') as HTMLElement | null);
  }

  // Fallbacks: common tooltip patterns/libraries
  const tooltipish = document.querySelectorAll<HTMLElement>(
    '[data-tooltip], [data-tooltip-content], [data-tippy-content], [data-original-title], [title], [aria-label]'
  );
  for (const el of Array.from(tooltipish).slice(0, 50)) candidates.push(el);

  const pickText = (el: HTMLElement | null): string => {
    if (!el) return '';
    const attrs = [
      'title',
      'aria-label',
      'data-tooltip',
      'data-tooltip-content',
      'data-tippy-content',
      'data-original-title',
    ];
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v && v.trim().length >= 2) return v.trim();
    }
    return '';
  };

  for (const el of candidates) {
    const t = pickText(el);
    if (!t) continue;
    // Avoid single-letter/initials tooltips.
    if (t.length <= 3 && /^[A-Z]{1,3}$/.test(t)) continue;
    return t;
  }

  return null;
}

/**
 * Extract review data from a review element
 */
export function extractReviewData(reviewElement: HTMLElement): ReviewData | null {
  try {
    // Find reviewer name
    const nameSelectors = [
      '.r4e-review-poster-name',
      '[class*="name"]',
      '[class*="reviewer"]',
      'strong',
      'h3',
      'h4'
    ];

    let reviewerName = '';
    for (const selector of nameSelectors) {
      const nameEl = reviewElement.querySelector(selector);
      if (nameEl) {
        reviewerName = nameEl.textContent?.trim() || '';
        if (reviewerName) break;
      }
    }

    // Find star rating
    let starRating = 0;
    const ratingInputs = reviewElement.querySelector('[class*="selected-value-"]');
    if (ratingInputs) {
      const classMatch = ratingInputs.className.match(/selected-value-(\d+)/);
      if (classMatch) {
        starRating = parseInt(classMatch[1], 10);
      }
    }

    // Find review content
    const contentSelectors = [
      '.r4e-review-display-text',
      '.r4e-review-text',
      '[class*="review-text"]',
      '[class*="comment"]',
      'p'
    ];

    let reviewContent = '';
    for (const selector of contentSelectors) {
      const contentEl = reviewElement.querySelector(selector);
      if (contentEl) {
        const text = contentEl.textContent?.trim() || '';
        if (text.length > 10) {
          reviewContent = text;
          break;
        }
      }
    }

    return {
      reviewerName: reviewerName || 'Guest',
      starRating: starRating || 0,
      reviewContent: reviewContent || '',
      element: reviewElement
    };
  } catch (error) {
    console.error('Error extracting review data:', error);
    return null;
  }
}

/**
 * Generate AI response using OpenAI API
 */
export async function generateAIResponse(
  reviewData: ReviewData,
  settings: AIReviewSettings,
  derivedVenueName?: string | null
): Promise<string | null> {
  if (!settings.openaiApiKey) {
    throw new Error('OpenAI API key not configured');
  }

  const toneMap: Record<string, string> = {
    'warm': 'warm, friendly, and welcoming',
    'professional': 'professional and courteous',
    'casual': 'casual, relaxed, and conversational',
    'enthusiastic': 'enthusiastic and upbeat'
  };
  const toneDescription = toneMap[settings.aiReviewTone] || toneMap['warm'];

  const formatInstruction = settings.aiReviewFormat === 'single'
    ? 'Write as a SINGLE CONTINUOUS PARAGRAPH with no line breaks.'
    : 'Write in 2-3 short paragraphs.';

  const venueName = (derivedVenueName || '').replace(/\s+/g, ' ').trim();
  // If we can detect a venue name, force the sign-off to: "the {venue name} team"
  // Avoid "the The Old Crown team" by stripping a leading "the " from the venue name for the sign-off only.
  const venueNameForSignOff = venueName.replace(/^\s*the\s+/i, '').trim();
  const signOffText = venueNameForSignOff ? `The ${venueNameForSignOff} Team` : settings.aiReviewSignOff;

  const venueLine =
    settings.aiReviewAutoDerive && venueName
      ? `Venue name: ${venueName}\n(Use it naturally if helpful; do not invent venue details.)`
      : '';

  let template = (settings.aiReviewPrompt || '').trim() || DEFAULT_PROMPT_TEMPLATE;
  // Many users will edit the template and accidentally remove {{signOff}} or type a placeholder
  // like "The: venue Team". Fix common cases so sign-off remains correct.
  if (!template.includes('{{signOff}}')) {
    // Replace the first "Sign off ..." line, if present.
    const replaced = template.replace(
      /^Sign off.*$/m,
      'Sign off EXACTLY as: "{{signOff}}"'
    );
    template = replaced;
  }

  const apply = (s: string, key: string, value: string) => s.split(`{{${key}}}`).join(value);
  const systemPrompt = apply(
    apply(
      apply(
        apply(
          apply(template, 'toneDescription', toneDescription),
          'formatInstruction',
          formatInstruction
        ),
        'maxWords',
        String(settings.aiReviewMaxWords)
      ),
      'signOff',
      signOffText
    ),
    'venueLine',
    venueLine
  );

  // Safety net: if the template still doesn't contain any sign-off instruction,
  // append an explicit rule so the model can't invent one.
  const hasSignOffInstruction = /sign\s*off/i.test(systemPrompt);
  const finalSystemPrompt = hasSignOffInstruction
    ? systemPrompt
    : `${systemPrompt}\n\nSign off EXACTLY as: "${signOffText}"`;

  const userPrompt = `Review Details:
- Reviewer Name: ${reviewData.reviewerName}
- Star Rating: ${reviewData.starRating} out of 5
- Review Content: ${reviewData.reviewContent}

Write a ${toneDescription} response in FIRST PERSON.`;

  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${settings.openaiApiKey}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: [
          { role: 'system', content: finalSystemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.7,
        // Avoid truncation on longer replies: give enough headroom.
        // (Model should still follow the prompt's max-words rule; this is just a ceiling.)
        max_tokens: Math.min(1500, Math.max(400, settings.aiReviewMaxWords * 8))
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error?.message || `API error: ${response.status}`);
    }

    const data = await response.json();
    const aiResponse = data.choices?.[0]?.message?.content || '';

    return aiResponse.trim();
  } catch (error) {
    console.error('Error generating AI response:', error);
    throw error;
  }
}

/**
 * Find the response textarea or input field for a review
 */
export function findResponseField(reviewElement: HTMLElement): HTMLElement | null {
  const richSelectors = [
    '.ql-editor',
    '[contenteditable="true"]',
    '[role="textbox"]'
  ];

  for (const selector of richSelectors) {
    const field = reviewElement.querySelector(selector) as HTMLElement;
    if (field) return field;
  }

  const selectors = [
    'textarea[placeholder*="response" i]',
    'textarea[placeholder*="reply" i]',
    'textarea'
  ];

  for (const selector of selectors) {
    const field = reviewElement.querySelector(selector) as HTMLElement;
    if (field) return field;
  }

  return null;
}

/**
 * Fill the response field with AI-generated text
 */
export function fillResponseField(field: HTMLElement, responseText: string): boolean {
  if (!field) return false;

  try {
    if ((field as HTMLElement & { isContentEditable: boolean }).isContentEditable || field.classList.contains('ql-editor')) {
      field.innerHTML = responseText.replace(/\n/g, '<br>');
    } else if (field.tagName === 'TEXTAREA' || field.tagName === 'INPUT') {
      (field as HTMLTextAreaElement | HTMLInputElement).value = responseText;
    }

    // Trigger input events
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.focus();

    return true;
  } catch (error) {
    console.error('Error filling response field:', error);
    return false;
  }
}

/**
 * Find all review elements on the page
 */
export function findReviewElements(): HTMLElement[] {
  const selectors = [
    '.r4e-review-card',
    '[class*="review-card"]',
    '[class*="review-item"]',
    '[data-review]',
  ];

  for (const selector of selectors) {
    const elements = document.querySelectorAll<HTMLElement>(selector);
    if (elements.length > 0) {
      return Array.from(elements);
    }
  }

  return [];
}

