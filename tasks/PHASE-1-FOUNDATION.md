# PHASE 1 — FOUNDATION

**Goal:** A running Next.js application with MySQL + Prisma, the complete database schema migrated, credentials authentication with role-based access, a professional admin dashboard shell, and seed data (admin user, default business, 12 services) — the foundation every later phase builds on.

**Prerequisites:** None (starting phase). Read first: `docs/03-ARCHITECTURE.md`, `docs/04-DATABASE-SCHEMA.md` (the schema source of truth), `docs/10-SECURITY.md` (auth/RBAC sections), `docs/11-UI-UX.md` (dashboard layout).

**References:** docs/03, docs/04, docs/10, docs/11.

---

## Tasks

1. **Scaffold the project.**
   - `create-next-app` with TypeScript, App Router, Tailwind CSS, ESLint, `src/` directory.
   - Install: `prisma`, `@prisma/client`, `next-auth`, `bcryptjs`, `zod`, `react-hook-form`, `@hookform/resolvers`, `lucide-react`, `ioredis`, `bullmq` (installed now, wired in later phases).
   - Initialize shadcn/ui; add base components: `button`, `input`, `label`, `card`, `table`, `dialog`, `dropdown-menu`, `badge`, `separator`, `skeleton`, `toast` (sonner), `tabs`, `select`.
   - Create folder structure per `docs/03`: `src/app/(dashboard)/...`, `src/app/api/...`, `src/components/{dashboard,inbox,forms,ui}`, `src/lib/`, `src/modules/{ai,telegram,facebook,whatsapp,website-chat,contacts,conversations,leads,notifications,knowledge,services}`, `src/types/`, `prisma/`.
   - Files: `src/lib/prisma.ts` (singleton Prisma client), `src/lib/env.ts` (Zod-validated env, fail-fast), `.env.example` (all variable names, no values), `.gitignore` (includes `.env`).

2. **Configure MySQL + Prisma.**
   - Local MySQL 8 (Docker Compose file `docker-compose.yml` with `mysql` + `redis` services is acceptable and preferred for dev).
   - `prisma/schema.prisma`: MySQL datasource, `DATABASE_URL` from env.

3. **Implement the COMPLETE database schema from `docs/04-DATABASE-SCHEMA.md`.**
   - All 19 models: `User`, `Business`, `BusinessMembership`, `Channel`, `ChannelConfiguration`, `Contact`, `ContactIdentity`, `Conversation`, `Message`, `ConversationAssignment`, `Lead`, `Service`, `Portfolio`, `KnowledgeDocument`, `AIConfiguration`, `AIProvider`, `ConversationEvent`, `WebhookEvent`, `Notification`.
   - All enums from doc 04, including `LeadCategory` (10 values) and `LeadStatus` (7 values), `ChannelType`, `ConversationStatus`, `HandlingMode` (AI/HUMAN), `MessageDirection`, `SenderType`.
   - Relations, foreign keys, indexes (notably: `businessId` indexes, `ContactIdentity` unique on `[channel, externalId]`, `Conversation` lookup indexes, `WebhookEvent` unique platform event ID), timestamps, and cascade rules exactly as specified in doc 04.
   - Run `prisma migrate dev --name init` — it must succeed on an empty database.
   - Do NOT trim models "to be added later" — the full schema lands in this phase; later phases only add code, not tables (except via a new migration if doc 04 is amended, logged in DECISIONS.md).

4. **Authentication (NextAuth credentials).**
   - Files: `src/lib/auth.ts` (NextAuth options), `src/app/api/auth/[...nextauth]/route.ts`, `src/modules/auth/auth.service.ts`, `src/modules/auth/auth.schemas.ts`.
   - Credentials provider: email + password, bcrypt comparison, JWT session carrying `userId`, `role`, and `businessId` (from the user's membership).
   - Login page `src/app/(auth)/login/page.tsx` with React Hook Form + Zod, clear error states (wrong password, inactive user), redirect to `/dashboard` on success.
   - Middleware (`src/middleware.ts`): all `/(dashboard)` routes and non-auth API routes require a session; unauthenticated users redirect to `/login`.
   - No public registration in this phase (admin-created users come later); no email verification flow.

5. **RBAC.**
   - Roles: `ADMIN`, `AGENT` (from doc 04/10). Membership model links users to businesses with a role.
   - Helper `src/lib/rbac.ts`: `requireSession()`, `requireRole(role)`, `scopeToBusiness(session)` used by API routes.
   - Seed an ADMIN and demonstrate an AGENT being blocked from an admin-only test route (e.g. `GET /api/admin/ping` returns 403 for AGENT, 200 for ADMIN).

6. **Dashboard shell.**
   - Layout `src/app/(dashboard)/layout.tsx`: left sidebar (collapsible on mobile → top bar + sheet menu), header with business name, user menu (name, role, logout), main content area.
   - Sidebar items (pages can be placeholders with correct titles in this phase): Overview, Inbox, Contacts, Leads, Services, Knowledge Base, Integrations, Settings.
   - Overview page `src/app/(dashboard)/dashboard/page.tsx`: static placeholder cards (real analytics arrive in Phase 7) — but built with the real layout/components from `docs/11`.
   - Responsive: usable at 360px width; tables/cards stack correctly.
   - Loading (`loading.tsx`), error (`error.tsx`) and not-found states for the dashboard segment.

7. **Seed script** (`prisma/seed.ts`, run via `prisma db seed`):
   - Admin user from env (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`), bcrypt-hashed.
   - One default Business (name "My Business" placeholder, timezone configurable) + membership linking admin as ADMIN.
   - The 12 services from the project spec, all `isActive = true`, `startingPrice` and `estimatedDelivery` left null (never invent prices): MERN Stack Development, PHP Development, React Development, Next.js Development, React Native Applications, Flutter Applications, Android Applications, iOS Applications, Custom Software Development, POS Systems, Inventory Management Systems, API Development — each with a factual description and technology list.
   - Default `AIConfiguration` row for the business (AI enabled, provider `OLLAMA`, model `qwen3:4b`, default system prompt from `docs/08`, temperature default) and `AIProvider` rows for OLLAMA / GROQ / GEMINI / OPENROUTER / GROK (inactive until configured).
   - Channel rows for the business: TELEGRAM, FACEBOOK, WHATSAPP, WEBSITE — status `NOT_CONFIGURED`.
   - Seed must be **idempotent** (safe to run twice — upserts, no duplicates).

8. **General Settings page (basic).**
   - `src/app/(dashboard)/settings/page.tsx` + `GET/PATCH /api/settings` per `docs/05`: business name, logo URL, description, website, email, phone, timezone. Saved to the Business row, scoped to the session's business. (Channel and AI settings pages arrive in Phases 3–6.)

9. **Project hygiene.**
   - `README.md`: prerequisites, setup steps (env, docker compose, migrate, seed, dev), default login note (credentials come from env, not hardcoded in README).
   - `DECISIONS.md` created at project root with entries for any choice made in this phase.
   - `npm run build` passes; `npx tsc --noEmit` passes; ESLint passes with no errors.

## Deliverables

- Running Next.js app: login → dashboard shell → settings page, all against real MySQL.
- `prisma/schema.prisma` with all 19 models + first migration committed.
- Seed script producing admin + default business + 12 services + AI config + 4 channel rows.
- `docker-compose.yml`, `.env.example`, `README.md`, `DECISIONS.md`.

## Acceptance Criteria

- [ ] `docker compose up` starts MySQL + Redis; app connects with no manual DB setup.
- [ ] `prisma migrate dev` succeeds on a **clean, empty** database; `prisma studio` shows all 19 tables.
- [ ] `prisma db seed` run twice in a row succeeds and creates no duplicates (1 business, 12 services, 1 admin).
- [ ] Login with seeded admin works; wrong password shows a clear error and does not log in.
- [ ] Visiting `/dashboard` while logged out redirects to `/login`.
- [ ] AGENT test user receives 403 from the admin-only route; ADMIN receives 200.
- [ ] Settings page saves business name/timezone and the change persists after refresh and is visible in the DB.
- [ ] Sidebar renders all 8 sections; layout is usable at mobile width (360px).
- [ ] No secret value appears in any client bundle, page source, or git-tracked file (check `.env` is ignored).
- [ ] `npm run build` and `npx tsc --noEmit` pass.

## Testing Steps

**Manual:**
1. Fresh clone simulation: drop the database, run the full README setup from scratch, log in.
2. Log in/out cycle; session persists on refresh; logout clears access to `/dashboard`.
3. Edit settings, save, hard-refresh, confirm persistence; submit invalid email in settings and confirm a Zod validation error in the UI.
4. Resize to mobile width; open/close the sidebar menu; navigate every sidebar item.

**Edge cases:**
- Login with an email that does not exist → generic "invalid credentials" (do not reveal which field failed).
- Two seed runs + one migrate reset cycle → counts stay correct.
- Session from Business A must not read Business B's settings (create a second business row manually in Studio and verify scoping) — tenant isolation smoke test.

## Common Pitfalls

- Using `prisma db push` instead of migrations — forbidden; the init migration is a deliverable.
- Putting `businessId` filtering only in the UI — it must be in the service layer from day one.
- Hardcoding the admin password in the seed file instead of env vars.
- Storing the session without `businessId`, forcing per-request lookups everywhere later.
- Trimming "unused" schema models now and re-adding them later — schema churn breaks later phases; implement doc 04 fully.
- shadcn components copied but Tailwind content paths misconfigured → unstyled UI; verify styling before moving on.

## Definition of Done / Report Back

Stop after this phase. Report: (1) files created/changed, (2) each Acceptance Criterion with pass/fail, (3) migration name and seed counts, (4) any deviation from docs 03/04/10/11 and the DECISIONS.md entries added, (5) how to run the app locally (commands + seeded login email, password referenced as "from .env"). Do not start Phase 2.
