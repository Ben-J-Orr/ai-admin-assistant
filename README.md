<p align="center">
  <img src="docs/hero.gif" width="100%" alt="AI Admin Assistant: booking, review, email and website platforms flow into the extension, which produces booking summaries, review replies, email copy, event listings and highlighted notes">
</p>

# AI Admin Assistant

A browser extension that automates repetitive admin in the web apps a hospitality team uses every day: the booking system, the review platform, the email builder and the WordPress site.

It opens as an overlay on top of whichever page you're on, reads what's there, uses AI to summarise or draft, and fills the result back into the page. It was built to save time on day-to-day admin for a multi-site hospitality team.

> **Note:** every name, booking, review and venue shown here is fictional. The screenshots and GIFs come from the [demo harness](#try-the-demo) in this repo, which runs the real extension UI against mocked pages and canned AI responses.

<p align="center">
  <img src="https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white" alt="Manifest V3">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white" alt="Vite 7">
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4">
  <img src="https://img.shields.io/badge/OpenAI-API-412991?logo=openai&logoColor=white" alt="OpenAI API">
  <img src="https://img.shields.io/badge/licence-MIT-green" alt="MIT licence">
</p>

---

## What it does

### Booking message summaries

<img src="docs/gifs/messages.gif" width="100%" alt="Opening the assistant on a booking, summarising the message thread with AI, then asking a follow-up question">

Reads every message in a booking's thread and turns it into one summary: critical alerts, action items, dietary requirements, special requests and payments. You can then ask follow-up questions in a chat that has the whole thread as context.

### Review replies

<img src="docs/gifs/reviews.gif" width="100%" alt="Drafting replies to three guest reviews in one click and filling them into the page">

Finds the reviews on the page and drafts a reply to each one in a set tone, length and sign-off. **Draft all replies** works through the queue and fills in each reply box, ready to check and post.

### Run sheet highlighting

<img src="docs/gifs/runsheet.gif" width="100%" alt="Highlighting allergies, access needs and celebrations in a run sheet's booking notes and flagging table turnovers">

Colour-codes keywords in booking notes, such as allergies, access needs, celebrations and seating requests, and flags tables that turn over during service. Each keyword can have synonyms and ignore phrases, keyword lists can be suggested by AI, and lists can be imported and exported as JSON.

### Email content

<img src="docs/gifs/mailer.gif" width="100%" alt="Typing a one-line campaign brief, generating email content blocks, and filling them into the email editor">

Turns a one-line brief into newsletter content blocks (headline, body text and button) and fills them into the email editor, duplicating sections when more than one block is needed.

### Website events

<img src="docs/gifs/events.gif" width="100%" alt="Describing weekly events, generating them with AI and filling in the website's event form">

Turns a description such as *"quiz every Thursday at 8pm and live music on Fridays"* into separate events with times, tags and repeat rules, then fills in the WordPress event form.

### Also included

- **Message composer buttons:** adds Enhance and quick-reply buttons to the booking system's message box, so replies to guests can be drafted or tidied up in place.
- **Pre-order menus:** converts a menu PDF, photo or JSON file into pre-order menus in the booking system.
- **Menu updates:** converts a menu file into structured items and updates the online menu editor, with a dry-run mode that stops before saving.
- **Events platform:** queues and adds events to a second events-listing platform.
- **Settings:** light and dark themes, button position, background blur and particles, plus review tone, length and sign-off.

## Screenshots

| | |
|:---:|:---:|
| <img src="docs/screenshots/messages-summary.png" alt="Booking summary with critical alerts, action items and dietary requirements"> | <img src="docs/screenshots/messages-chat.png" alt="Asking AI a follow-up question about a booking"> |
| Booking summary | Follow-up questions |
| <img src="docs/screenshots/reviews-drafted.png" alt="Drafted review replies in the overlay"> | <img src="docs/screenshots/runsheet-highlighted.png" alt="Run sheet with colour-coded notes and turnover badges"> |
| Drafted review replies | Highlighted run sheet |
| <img src="docs/screenshots/mailer-generated.png" alt="Generated email content blocks"> | <img src="docs/screenshots/events-generated.png" alt="Two generated website events"> |
| Email content blocks | Generated events |
| <img src="docs/screenshots/mailer-applied.png" alt="Email editor filled with the generated blocks"> | <img src="docs/screenshots/settings-dark.png" alt="Settings panel in dark mode"> |
| Filled email editor | Settings, dark mode |

## How it works

```mermaid
flowchart LR
    subgraph Tab["Host web app (booking, reviews, email, WordPress)"]
        CS["Content script<br/>detects the site,<br/>reads and fills the page"]
    end
    CS <-->|window.postMessage| OV["Overlay UI<br/>React in an isolated iframe"]
    OV -->|on click only| AI["OpenAI API"]
    OV <--> ST[("chrome.storage<br/>settings, API key,<br/>keywords, drafts")]
    BTN["Toolbar button"] --> BG["Background<br/>service worker"] -->|toggle| CS
```

1. **The content script** (`src/content.tsx`) runs on every page and checks whether it's on a supported platform. If it is, it adds a floating button and the overlay, and does the page work: reading messages and reviews, highlighting notes and filling forms.
2. **The overlay** (`src/overlay-frame.tsx`, `src/components/overlay.tsx`) is a React app loaded in an iframe, so the host page's CSS can't affect it. It has one panel per platform in `src/components/pages/`.
3. The two sides talk over **`window.postMessage`** with typed `smart-assistant-*` messages. For example, the overlay sends `dump-messages` and the content script replies with `messages-progress` updates and then `messages-result`.
4. **AI calls** go to the OpenAI Chat Completions API with the key saved in Settings, and only when you press a button, either in the overlay or one the content script adds to the page. Prompts ask for JSON, which is parsed before anything is shown or filled in.
5. **The build** (`scripts/build-extension.mjs`) runs Vite once per entry: the content script as an IIFE, plus the overlay page, popup and background worker. Everything goes into `dist/` along with `manifest.json`, the icons and the pdf.js worker.

```
src/
├── content.tsx              # content script: site detection + DOM automation
├── overlay-frame.tsx        # iframe entry for the overlay
├── background.ts            # service worker (toolbar button)
├── popup.tsx                # toolbar popup
├── config.ts                # venue / group placeholders
├── components/
│   ├── overlay.tsx          # shell, navigation, settings
│   └── pages/               # one panel per platform
└── lib/                     # prompts, storage and per-platform helpers
components/ui/               # shadcn/ui components
demo/                        # standalone demo with mocked Chrome APIs + AI
```

## Getting started

You need Node 20.19 or later and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm build
```

Then load it into Chrome, Edge or Brave:

1. Go to `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and pick the `dist/` folder.
3. Open the assistant on a supported site, go to **Settings** and paste your own OpenAI API key.

### Try the demo

You can see the UI without installing the extension or using an API key:

```bash
pnpm demo
```

Then open one of these:

| Panel | URL |
|---|---|
| Booking summaries | http://localhost:5173/?site=collins-messages |
| Review replies | http://localhost:5173/?site=reputation |
| Run sheet | http://localhost:5173/?site=collins-runsheet |
| Email content | http://localhost:5173/?site=atreemo |
| Website events | http://localhost:5173/?site=wpevents |
| Settings | http://localhost:5173/?site=settings |

Add `&open=1` to start with the overlay open, or `&theme=dark` for dark mode. The demo swaps in an in-memory `chrome.storage`, a fake host page that answers the overlay's messages, and a `fetch` stub that returns canned AI responses. Nothing is sent over the network.

## Configuration

Venue-specific values live in [`src/config.ts`](src/config.ts) and are placeholders in this repo:

```ts
export const SITE_CONFIG = {
  groupName: "Example Pub Co.",
  websiteUrl: "https://www.example.com/",
  atreemoEditorHost: "atreemo.example.com",
  defaultVenueName: "The Old Crown",
  bookingBoilerplate: "",
}
```

Review tone, sign-off, the AI model, keyword lists and the API key are all set in the extension's Settings panel at runtime.

## Privacy and security

- **This repo contains no API keys, tokens or credentials.** Your OpenAI key is typed into Settings and saved with `chrome.storage.sync` in your own browser profile.
- Page content, such as a booking's messages, is only sent to OpenAI when you click an action. Nothing runs in the background.
- The demo uses a placeholder key and never makes a network request.

## Disclaimer

This is an independent project. It isn't affiliated with or endorsed by any of the platforms it works with, and their names are trademarks of their owners. Browser automation depends on each site's page structure, so it can break when those sites change. Check each platform's terms before automating it.

## Licence

[MIT](LICENSE)
