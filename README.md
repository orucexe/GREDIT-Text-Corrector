# Gredit

AI-powered text corrector Chrome extension. Fixes grammar, typos, and keyboard layout errors (e.g. English keyboard → Azerbaijani characters).

## Features

- Grammar, spelling, and punctuation correction
- ASCII-to-local character conversion (ə, ö, ğ, ı, ş, ç, ü, ö, etc.)
- 10 languages: Azerbaijani, English, Turkish, Russian, German, French, Spanish, Italian, Arabic, Chinese
- Inline diff preview with edit mode before accepting
- Academic mode for formal/professional tone
- Dark mode

## Setup

1. Get a free API key from [console.groq.com](https://console.groq.com)
2. Load the extension in `chrome://extensions` (Developer mode → Load unpacked)
3. Click the extension icon, paste your API key, choose language, save

## Usage

Select text in any input field → press **Ctrl+Shift+Y** (Mac: **Cmd+Shift+Y**)

The corrected text appears in an inline preview. Press **Tab** to accept, **Escape** to cancel.

## Stack

Vanilla JS, no build tools, no dependencies. Manifest V3.

Uses Groq API with Llama 3.3 70B (falls back to Llama 3.1 8B on rate limit).
