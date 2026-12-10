# Tuesday Projects: project brief for Claude Code

(Formerly "TaskBoard". Source: Notion > Work — QRA > TaskBoard: build files > 3. Cloudflare brief.)

## Goal
Lightweight web-hosted task coordination tool for a team of 5 (Jade plus 4 managers), modelled on monday.com features. Clean-room build: copy features and workflow only, never monday.com code, assets, icons or branding.

## Hard constraints
- Tasking only. No file uploads or document storage anywhere in the app. Text limits: task name 200 chars, notes 1,000 chars.
- Users: 5 named email addresses, managed in a single admin settings page. No public sign-up.
- Auth: Cloudflare Access (email one-time PIN) in front of the whole app; the app verifies the Access JWT (never a bare email header) and fails closed if Access isn't configured.
- Hosting: Cloudflare Pages + Pages Functions + D1. D1 location hint Oceania; record actual data location in README for ICT review.
- Permissive-licence libraries only (MIT, Apache 2.0, BSD).
- Australian English; dates DD/MM/YYYY; timezone Australia/Brisbane.
- Do not deploy without Jade's explicit approval.

## Stack
Vite + TypeScript + React; Pages Functions + D1 with migrations; frappe-gantt (MIT) or custom SVG for timeline; Chart.js (MIT); Cron Triggers for reminders.

## Data model
users, boards, groups, tasks, statuses (default Not started / Working on it / Stuck / Done), updates (comment thread), automations, audit_log.

## Phases (one at a time; each builds, passes tests and is demo-ready)
1. Boards: boards and groups; table with inline editing; status pills; drag to reorder; filter, sort, search; task side panel with notes and updates. **(done)**
2. Views: Kanban by status; My Work across boards; Timeline/Gantt with drag to change dates. **(done; custom timeline, no frappe-gantt)**
3. Dashboards: per-board and all-boards: by status, by owner, overdue, due this week, completed per week; filter by owner and board. **(done)**
4. Automations and email reminders: rule builder; daily 7:30am weekday email per user (skip if empty); Monday summary; Cloudflare Email Workers send_email; per-user opt-out; notification log; test email button. Teams: documented option only. **(done, stub mode; live sending awaits Jade's approval and a dedicated sending domain)**

Also done: Claude connector at `/mcp` (MCP, approved by Jade 10/12/2026; sign-in via Access Managed OAuth). Phone layout (700px and below: drawer menu, task cards, swipe Kanban, full-screen task panel) and add-to-home-screen manifest, no offline data. App opens on the all-boards Dashboard on every device. Admin settings page for users (add, rename, change role, remove; cannot remove or demote yourself).

## Out of scope
File attachments, time tracking, billing, guest users, native mobile apps, Teams and other integrations (except the approved Claude connector).

## Working rules
- Small commits with clear messages; ask before adding any dependency not listed above and state its licence.
- Seed script with a demo board; never use real QRA task data in tests.
- README must cover architecture, data stored and where, access control, and export/delete of all data.
