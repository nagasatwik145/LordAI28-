# LORD AI 2.0 — Mobile UI Redesign Audit

**Date:** November 25, 2026  
**Project:** LordAI28- (LORD AI Application)

---

## 1. Executive Summary & Architecture Overview

LORD AI is a full-stack, AI-powered web and mobile application built using:
- **Framework:** React 19 with `@tanstack/react-router` and `@tanstack/react-query`
- **Build System & Tooling:** Vite with `@tailwindcss/vite` (Tailwind v4), TypeScript, Framer Motion, Radix UI components, Lucide icons, and `@ai-sdk/react`.
- **Mobile Runtime:** Capacitor 8 (`@capacitor/core`, `@capacitor/android`, `@capacitor/ios`, `@capacitor/keyboard`, `@capacitor/status-bar`, `@capacitor/haptics`).
- **Backend & Persistence:** Supabase (Auth, PostgreSQL DB, Realtime, RLS policies), OpenRouter API integration for multi-model LLM access, custom API endpoints (`src/routes/api/...`).

The application is structured to run as a responsive web app and as an Android app compiled via Capacitor (`npm run build:android:apk`).

---

## 2. Protected Systems (Strictly Preserved)

The following core integrations and backend logic will remain 100% untouched:

1. **Authentication & Session Management:**
   - Supabase Client (`src/integrations/supabase/client.ts`) & Auth listener.
   - User metadata, guest session fallback (`/api/guest/session`), `profiles` and `user_settings` table syncing.
2. **AI Engine & Streaming:**
   - OpenRouter provider (`src/lib/openrouter-provider.ts`), `@ai-sdk/react` (`useChat`), model catalog (`src/lib/ai/chat-model-catalog.ts`).
   - Server route handles (`src/routes/api/chat.ts`, `src/routes/api/models.ts`).
3. **Conversation & Memory Storage:**
   - Supabase conversation/message persistence tables and RLS policies.
   - Offline local caching (`src/lib/chat-offline-cache.ts`).
   - Long-term memory detection (`src/lib/memory`).
4. **Input Capabilities:**
   - Image intent detection and generation modal (`src/lib/ai/image`).
   - Attachments (`ChatAttachmentPreview`, `AttachmentMenu`).
   - Voice input & TTS synthesis (`VoiceRecorder`, `fish-voice-catalog`, `/api/voice/tts`).

---

## 3. UI Component Analysis & Current Limitations

### A. Application Shell (`src/components/lord/AppShell.tsx`)
* **Current State:** Designed with desktop-first navigation dock on the left (`NavigationDock`) and a top header containing logo, command palette, and user menu. On mobile screens, it renders a bottom navigation bar and a secondary navigation slide-over drawer.
* **Problems for Mobile:**
  - Standard web header layout consumes valuable vertical screen space on mobile.
  - Safe-area insets (status bar, bottom navigation bar/home indicator on Android edge-to-edge) need precise mobile padding.
  - The drawer overlay feels like a web website drawer rather than an app-native sidebar navigation drawer.

### B. Chat Layout & Main View (`src/components/lord/chat/ChatLayout.tsx` & `src/routes/_authenticated/chat.tsx`)
* **Current State:** Simple wrapper div with optional desktop sidebar `aside`. The chat page (`src/routes/_authenticated/chat.tsx`) contains extensive logic for messages, tools, modes, title generation, and memory.
* **Problems for Mobile:**
  - Layout height is not strictly locked to dynamic viewport height (`100dvh`), leading to potential unwanted browser bar bouncing or horizontal scrolling.
  - Welcome state and message feed need a cleaner, futuristic ChatGPT presentation: subtle holographic background glass cards, glowing energy orb hero element, and sleek action toolbars under message bubbles.

### C. Chat Input Bar (`src/components/lord/chat/ChatInputBar.tsx` & `src/components/lord/chat/input/ChatInput.tsx`)
* **Current State:** Floating pill textarea with fixed background `rgba(35,35,35,0.95)`, attachment icon on the left, voice and send buttons on the right.
* **Problems for Mobile:**
  - Height auto-resizing needs to stay clear of virtual soft keyboards.
  - Lacks quick touch controls for model selection, active tools, stop generation button, and clear disabled states.

### D. Chat Sidebar / Drawer (`src/components/lord/chat/ChatSidebar.tsx`)
* **Current State:** Basic vertical list grouped by time periods ("Today", "Yesterday", "Previous 7 Days", "Older").
* **Problems for Mobile:**
  - Lacks conversation search input, quick conversation rename/delete triggers, and direct personal profile/settings access.

---

## 4. Design System Tokens (Futuristic LORD AI Theme)

* **Backgrounds:** `#090a0f` (Deep void dark), `#12151e` (Dark obsidian), translucent `#181c28/80` (Glass panel).
* **Accents:** Electric Blue (`#0ea5e9` / `#38bdf8`), Cyber Violet (`#8b5cf6` / `#a855f7`), Emerald status glow (`#10b981`).
* **Glassmorphism:** `backdrop-filter: blur(16px)`, border: `1px solid rgba(255, 255, 255, 0.08)`.
* **Typography:** Clean sans-serif hierarchy, subtle uppercase monospace labels (`font-mono text-[10px] tracking-widest`).

---

## 5. Affected Files for Modification

1. `src/components/lord/AppShell.tsx` (App-first mobile layout, safe area, sleek header & drawer)
2. `src/components/lord/chat/ChatLayout.tsx` (Mobile container with dynamic height `100dvh`)
3. `src/components/lord/chat/ChatInputBar.tsx` (Floating glass input bar with model selector, voice, stop button, keyboard awareness)
4. `src/components/lord/chat/ChatSidebar.tsx` (Futuristic drawer with conversation search, delete/rename actions, user profile footer)
5. `src/routes/_authenticated/chat.tsx` (Chat view integration, welcome screen with EnergyOrb, message bubbles, streaming visual polish)

---

## 6. Verification & Test Plan

1. **TypeScript Type Safety:** Run `npx tsc --noEmit` / build check to verify syntax and types.
2. **Application Build:** Execute `npm run build` to verify Vite bundle compilation.
3. **Feature Integration Checks:**
   - Verify Supabase authentication and user session persistence.
   - Verify chat streaming with OpenRouter models.
   - Verify conversation history sidebar creation, selection, rename, and deletion.
   - Verify file attachment and voice recording triggers.
   - Verify mobile responsive layout with no horizontal overflow.
