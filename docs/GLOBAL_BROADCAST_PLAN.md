# Global Broadcast (Emergency/Ad Overlay) — Future Feature Plan

**Status:** Deferred (discussed 2026-12-07). Not implemented yet.
**Purpose:** Admin-only paid feature — show fullscreen overlay (text/image/video) on ALL active devices across every mode, with time-duration billing per minute for brand ads. Own notices can use free text.

---

## 1. Feature Overview

- Admin creates a broadcast: **text** OR **image** OR **video** + **duration (minutes)** + optional schedule.
- On save → overlay appears fullscreen on every active device (any mode: cloud, cloudByos, lan, usb, adminOnly).
- Duration completes → overlay auto-hides on device; server records ack.
- "Clear Broadcast" → removes overlay from all devices instantly.
- **Monetization:** brand ads billed per minute of broadcast; admin's own notices use text (near-zero cost).

## 2. Naming

- CMS page/sidebar: **"Broadcast"** (avoid "emergency" — already used by per-device emergency alert feature).
- Model: `Broadcast` collection (not GlobalConfig — needs history + multiple records).

## 3. Backend Design

- **Model `Broadcast`**: `type` ('text'|'image'|'video'), `text`, `mediaUrl`, `durationMinutes`, `startsAt?`, `endsAt?`, `active`, `createdBy`, `target` ('all'|'selected'), `deviceIds?`, `ackStats`.
- **Endpoints** (admin-only):
  - `POST /api/broadcasts` — create + activate
  - `GET /api/broadcasts` — list/history
  - `POST /api/broadcasts/:id/clear` — deactivate + push clear to devices
  - `GET /api/broadcasts/active` — device-facing: returns current active broadcast (used in heartbeat/config response)
- **Delivery — two channels:**
  1. **Socket push** for online cloud/cloudByos devices: `io.emit('broadcast:show', payload)` + `broadcast:hide`. Instant.
  2. **Heartbeat/config payload** for lan/usb/adminOnly + offline devices: include `activeBroadcast` in heartbeat response; device picks it up on next connect/sync. NOT instant for these modes — acceptable (they are local-first).
- **Ack tracking:** device POSTs ack after showing for full duration → `ackStats` (sent/shown/completed counts) for billing proof.

## 4. APK (React Native) Design

- Extend existing `EmergencyAlertWidget` overlay (already fullscreen) to render broadcast payloads: text / image / video.
- Video overlay reuses existing video player; loops until `durationMinutes` elapses → auto-hide + send ack.
- On heartbeat response, check `activeBroadcast` → show if present and not already showing.
- Listen for socket events `broadcast:show` / `broadcast:hide`.

## 5. CMS Frontend

- New admin page `AdminBroadcast.tsx` + sidebar entry.
- Form: type selector → text area OR media upload (reuse existing upload API) → duration minutes → optional start time → target (all devices / selected groups).
- Live stats card: devices reached / completed / pending.
- History list with clear/re-run actions.

## 6. Cost & Constraints

- **Text broadcast ≈ free** (socket/heartbeat bytes only).
- **Image**: compress to WebP/JPEG ≤ ~500KB; one-time download per device.
- **Video**: MUST compress/transcode before storing (target ≤ 8-10MB, 720p). One-time download per device via existing media cache — bandwidth cost is per-device-per-broadcast, so keep `durationMinutes` capped (e.g. max 120 min) and file size limited.
- **Storage**: reuse existing media storage (S3/local + `/api/media/file` serving). Do NOT serve from admin's machine — impossible.
- **LAN/USB/adminOnly devices** get broadcast only on next heartbeat/sync — document this limitation in UI ("offline/local devices receive on next sync").

## 7. Billing Integration (later)

- `durationMinutes` × device count = billable unit for brand campaigns.
- Order/license system (`Product`/`License`/`Order`) can later add a "Broadcast minutes" product; `ackStats.completed` provides impression proof.
- Per-device emergency alert stays unchanged — broadcast is global-only.

## 8. Open Questions (decide before building)

- Targeting: all devices only, or group/user-scoped broadcasts too? (Start with all + optional group select.)
- Priority: what if per-device emergency AND broadcast active simultaneously? (Broadcast wins or queue?)
- Should dealers/users get broadcast access later, or admin-only forever? (Current plan: admin-only.)
- Max video size/duration limits to enforce server-side.
