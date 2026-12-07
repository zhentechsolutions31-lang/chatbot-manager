# PHASE 5 — WEBSITE CHAT WIDGET

**Goal:** A reusable, embeddable website live-chat widget: any website adds one script tag and gets a floating chat button + window where visitors chat with the same AI (Phase 3 pipeline), conversations land in the same unified inbox, an agent can take over live from the inbox, and qualified chats create leads — with per-business theming, domain restrictions, and no secrets ever exposed in the browser.

**Prerequisites:** Phase 4 complete and accepted (channel adapter pattern proven with Telegram; inbound queue + AI pipeline working from a real channel).

**References:** `docs/06-WIDGET-SPEC.md` (authoritative widget spec: embed, loader, session, theming, security), `docs/07-CHANNEL-INTEGRATIONS.md` (website-chat adapter), `docs/05-API-SPEC.md` (public widget API endpoints), `docs/10-SECURITY.md` (public-endpoint hardening).

---

## Tasks

1. **Widget session model + public API** (`src/modules/website-chat/`).
   - Session flow per doc 06: the loader requests a session from `POST /api/widget/session` with the public widget key (`data-business-id` value = the business's public widget key, NOT a secret) → server validates the request `Origin`/`Referer` against the business's **domain allowlist** → returns a short-lived signed session token (JWT or opaque token stored server-side) + widget config (business name, logo, colors, position, welcome message).
   - Visitor identity: anonymous visitor ID in `localStorage` (`visitorId`) + server-side session; a `Contact` (channel WEBSITE) is created lazily on first message, identity = visitorId. If the visitor later shares name/email/phone in chat (or via the optional pre-chat form), the extraction pipeline enriches the same contact — never create a second contact for the same visitorId.
   - Endpoints per doc 05/06: `POST /api/widget/session`, `GET /api/widget/config`, `POST /api/widget/messages` (send), `GET /api/widget/messages?after=<cursor>` (poll for new) or SSE stream per doc 06's decision, `POST /api/widget/visitor` (optional name/email capture form). All rate-limited per IP + per session (doc 10), all Zod-validated, CORS restricted to allowlisted domains.
   - Messages flow through the SAME path as Telegram: normalize → save → queue → AI pipeline → reply available to the widget poll/stream; agent replies from the inbox appear in the widget the same way.
   - Conversation continuity: closing/reopening the widget, or returning to the site tomorrow with the same browser, resumes the same conversation history (rendered in the widget).

2. **The embed loader** (`public/widget.js`).
   - Vanilla JS, zero dependencies, < ~15 KB target, loaded with one tag:
     `<script src="https://<platform-domain>/widget.js" data-business-id="PUBLIC_WIDGET_KEY" async></script>`
   - Reads `data-business-id`, creates the session, injects an **iframe** for the chat UI (isolation from host-site CSS/JS — mandatory, per doc 06), renders the floating button (business color, configurable left/right position), unread badge when a reply arrives while closed, and passes config into the iframe via `postMessage` with origin checks.
   - Must not expose anything beyond the public widget key; must not break the host page if the platform is down (fail silent: no button or a disabled state, never a JS error on the host site); must not set third-party cookies beyond the visitorId in its own storage.

3. **Widget chat UI** (React app route rendered inside the iframe).
   - Route: `src/app/widget/[businessKey]/page.tsx` (served same-origin with the platform so the iframe is first-party to the platform domain).
   - UI per doc 06/11: header (business logo/name, "Powered by" line optional per config), welcome message on first open, message list (visitor right, AI/agent left, agent messages labelled with agent name or "Support"), typing indicator while AI generates, composer (Enter to send), mobile-first sizing (full-screen sheet on small screens, floating window ~380×560 on desktop).
   - States: connecting, connected, AI typing, agent-joined system note ("You are now chatting with <name>"), offline/error with retry, business-hours/offline message from config if set.
   - Optional pre-chat form (configurable on/off in admin): name + email/phone before first message; skippable if config allows; submitted values go to the contact record.
   - Accessibility basics: focus trap-lite (composer autofocus on open), aria-labels on button/window, ESC closes.

4. **Website-chat adapter** (`src/modules/website-chat/website-chat.adapter.ts`).
   - Implements the same adapter contract as Telegram: normalize inbound (channel WEBSITE, externalChatId = conversation/session id, externalUserId = visitorId), outbound = persist + make available to the widget's poll/stream (no external API to call — delivery is pull-based; mark messages delivered when fetched by the widget).
   - Register the WEBSITE channel config: admin generates/regenerates the public widget key, manages the domain allowlist.

5. **Admin widget settings** (Integrations → Website Widget, per doc 05/06).
   - Show the ready-to-copy embed snippet (with this business's key filled in), domain allowlist editor (add/remove domains, exact + subdomain rules per doc 06), theme settings: primary color, position (bottom-right/bottom-left), welcome message text, pre-chat form on/off + required fields, widget enabled/disabled toggle.
   - Live preview in the settings page (render the widget against the real config in a sandboxed iframe on the admin page itself).
   - Config changes take effect on next session creation (no redeploy); disabling the widget makes the loader render nothing.

6. **Lead capture end-to-end.**
   - Verify the full loop with the widget as the source channel: qualification chat → Lead created with `sourceChannel = WEBSITE` → admin notification fires (Phase 4 notifications) → lead links back to the website conversation and contact.
   - Agent live takeover: agent switches the conversation to HUMAN in the inbox → widget shows the agent-joined state → AI stops → agent's inbox replies arrive in the widget in near-real time → hand back to AI resumes auto-replies.

7. **Test page + runbook.**
   - A static demo page `scripts/widget-test-page.html` (plain HTML, no build step) that embeds the widget via the script tag — used for testing on `localhost` (allowlist must support a localhost entry for dev, clearly documented as dev-only).
   - Runbook `scripts/test-widget-e2e.md`: install on the test page, on a second local site/port (different origin), and the rejection test from a non-allowlisted origin.

## Deliverables

- `public/widget.js` loader + iframe widget UI + session/config/message APIs.
- Website-chat adapter wired into the shared pipeline; WEBSITE channel configurable in admin with embed snippet, allowlist, theming.
- Demo test page + E2E runbook.

## Acceptance Criteria

- [ ] Pasting the one-line script tag into the plain test page shows the floating button in the configured color/position; opening it shows the configured welcome message.
- [ ] A visitor message gets an AI reply in the widget; the same conversation appears live in the admin inbox under the Website channel with a WEBSITE contact.
- [ ] Refreshing the host page and reopening the widget restores the full conversation history for that visitor.
- [ ] A qualification conversation in the widget creates a Lead with source channel WEBSITE and fires the admin notification.
- [ ] Agent takeover from the inbox: widget shows the agent-joined state, AI stops replying, agent messages arrive in the widget without the visitor refreshing.
- [ ] Embedding the script on a NON-allowlisted domain: session request is rejected (403) and no chat UI loads; the host page itself shows no JS errors.
- [ ] View-source / network inspection of the widget and loader reveals no API keys, tokens, or secrets — only the public widget key.
- [ ] Widget works on a mobile viewport (full-screen sheet, composer usable, no horizontal scroll) and on the host page with heavy/conflicting CSS (iframe isolation holds — host styles do not leak in, widget styles do not leak out).
- [ ] Disabling the widget in admin settings removes it from the test page on next page load.
- [ ] Rate limit: scripted rapid-fire messages from one session are throttled per doc 10 with a graceful in-widget message, not a crash.

## Testing Steps

**Manual:**
1. Full visitor journey on the test page: arrive → welcome → ask a service question → get AI answer → give name/email/budget → check lead + contact enrichment in admin.
2. Two different browsers = two different visitors/contacts/conversations, no cross-talk.
3. Theme change in admin (color, position, welcome text) → reload test page → changes visible.
4. Long AI answer + code-ish text with `<html>` in a message → rendered as text, no HTML injection in widget or inbox (XSS check).

**Edge cases:**
- Platform API down while widget open → widget shows retry state; host page unaffected.
- Visitor sends a message while the agent is typing a takeover reply → ordering preserved, no lost messages.
- Same visitor, two tabs open → both tabs show the same conversation; sending from either works.
- Allowlist edge: subdomain rule (`example.com` vs `app.example.com`) behaves exactly as doc 06 specifies.

## Common Pitfalls

- Building the widget UI directly in the host page DOM — host CSS will break it (and it can break the host). Iframe isolation is mandatory.
- Treating `data-business-id` as a secret or, conversely, accepting requests from any origin because the key is public — the **domain allowlist + session token** is the security boundary.
- Creating a new Contact on every page load instead of keying on the persistent visitorId.
- A second, separate "widget messages" code path — the widget must reuse the conversations/messages/pipeline services, or inbox/AI behaviour will diverge.
- Storing widget session tokens without expiry — sessions must expire and rotate per doc 06/10.

## Definition of Done / Report Back

Stop after this phase. Report: (1) the embed snippet shape + public key mechanism, (2) session/realtime approach (poll vs SSE) as built, (3) each Acceptance Criterion pass/fail with evidence from the runbook (including the non-allowlisted rejection test), (4) deviations from doc 06 and DECISIONS.md entries, (5) widget.js size and any known limitations. Do not start Phase 6.
