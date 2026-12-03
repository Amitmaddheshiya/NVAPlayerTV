# Device Mode System — Deep Wired Plan

> Status: **IMPLEMENTED** (2026-11-28)
> Scope: APK ↔ Embedded CMS ↔ Cloud Backend ↔ Cloud Frontend (Admin / Dealer / User / Sub-user pages)

## As-built deltas vs this plan

- **5 modes, not 3**: `lan | cloud | multi | usb | adminOnly`. `usb` is the
  default for new devices; `adminOnly` opens the admin CMS surface with no
  player. `currentMode` stays `lan | cloud` (multi-mode toggle only).
- **No APK-side mode picker**: `SetupScreen`/`ModeSelectionScreen` boot flow
  removed. CMS owns the mode decision; unregistered/unactivated/unknown
  devices land on the **Device ID + support lock page**
  (`DeviceActivationScreen`), which self-polls the activation endpoint every
  10s so admin activation applies without reboot.
- **License keys retired**: cloud-managed activated devices skip the legacy
  LAN license check; the device record is the license.
- **Cloud connectivity for ALL managed modes**: every activated managed
  device (usb/lan/cloud/multi/adminOnly) runs heartbeat + socket, so CMS
  shows it online, mode pushes are live, and emergency/commands/APK-update
  checks work regardless of assigned screen.
- **Device ID unified**: `cloudService` uses native `ANDROID_ID`
  (`DeviceIdModule`) — same value shown on the lock page; stale cached IDs
  self-heal and old tokens are dropped.
- **Server URL is compile-time canonical**: `DEFAULT_TEST_CLOUD_API_URL`
  (`cloudRuntimeConfig.ts`) is the only URL used; legacy stored
  `@signage_cloud_api_url` values are ignored (they could point at dead
  servers and strand devices on the lock page).
- **Startup migration**: backend sets `mode='usb'` on devices missing the
  field; explicit modes are untouched.
- **Deactivation handling**: `device:deactivated` / `device:not_registered`
  now also invalidate the cached mode info → lock page for every mode.
- **Activation response carries mode**: the activation check applies
  `mode/currentMode/effectiveMode/capabilities` so offline-first-boot
  devices open the assigned screen once the backend is reachable.
- **USB-mode LAN CMS lockdown (2026-11-28)**: `mode === 'usb'` devices are
  invisible/unmanageable on the LAN. JS pushes `cmsLocked` + `mode` into
  native runtime info (`mergeDeviceRuntimeInfo`); `EmbeddedCmsServer` then
  serves a "USB Mode" message page for UI paths and `403` for every
  non-loopback request (player loopback `127.0.0.1` is unaffected),
  `/status` probes fail so subnet discovery skips the device, and
  `TvDiscoveryManager` unregisters NSD + stops subnet probing while locked.
  `SlideRenderer` hides QR/IP on empty sections via
  `config.__cmsAccessLocked`. Mode flips apply instantly — no reboot.
  Legacy/unknown-mode devices stay unlocked (CMS works as before).
- **Dealer lockdown (2026-12-03)**: dealers are provisioning-only — create
  devices (expiry auto from `modeExpiryDays`, client expiry/grace ignored),
  assign/unassign to own customers, activate/deactivate. `PUT
  /api/devices/:id` whitelists dealers to `assignedUserId`+`activated`;
  `expiryPlan`/`graceDays`/`mode`/delete are admin-only; expired-device
  reactivation is admin-only. Mode quotas count only unexpired devices so
  expired slots free automatically. Dealer edit page removed.

---

## 1. Vision

Mode selection **APK se hata kar cloud CMS se centralized** ho jayega. Admin device add karte time mode assign karega; user (multi-mode devices ke liye) apne CMS se mode toggle karega; TV remote se switch karne pe CMS bhi sync rahega. Har mode apne scope me perfectly chalega — koi cross-mode leak nahi.

---

## 2. Actors & Roles

| Role | Devices page access | Mode control |
|---|---|---|
| **Admin** | `/admin/devices` — full CRUD | Mode assign at create + edit |
| **Dealer** | `/dealer/devices` — scoped to own customers; add/assign/activate only (no edit/delete) | Mode set at creation only (admin can change later) |
| **User** | `/user/devices` (or equivalent) — own devices | Toggle LAN⇄Cloud **only for multi-mode devices** |
| **Sub-user** | Inherits parent scope | Read-only (parent controls) |

---

## 3. Device Mode Model

```ts
type DeviceMode = "lan" | "cloud" | "multi";

// Device schema additions
device.mode: DeviceMode            // default: "cloud" (backward compat)
device.currentMode: "lan" | "cloud" // meaningful only when mode === "multi"
```

### Mode semantics

| `device.mode` | APK behavior | Mode switch allowed? |
|---|---|---|
| `lan` | LAN player screen only (USB/storage `nvsign/section*` + embedded CMS `tvip:8080`) | ❌ locked — "Mode not activated" |
| `cloud` | Cloud player screen only | ❌ locked |
| `multi` | Both screens; default = `device.currentMode` | ✅ TV remote + CMS toggle, bidirectional sync |

### Capability enforcement (derived, not stored)

```ts
lan   → { lanPlayer: true,  cloudPlayer: false, usbStorage: true,  embeddedCms: true  }
cloud → { lanPlayer: false, cloudPlayer: true,  usbStorage: false, embeddedCms: false }
multi → { lanPlayer: true,  cloudPlayer: true,  usbStorage: true,  embeddedCms: true  }
```

> Note: USB/storage playback rides along with the LAN player screen (same player). Cloud plan = cloud screen only.

---

## 4. System Wiring Map

```
┌─────────────┐   activation/heartbeat/socket   ┌──────────────────┐
│  APK (TV)   │ ◄──────────────────────────────► │  Cloud Backend   │
│             │   GET /devices/:id/activation    │  (Node/Express)  │
│  ┌───────┐  │   POST /devices/:id/heartbeat    │                  │
│  │ Lock  │  │   socket: device:mode_changed    │  Device.mode     │
│  │ Page  │  │   socket: config:update          │  Device.current  │
│  └───────┘  │                                  │  Mode            │
│  ┌───────┐  │                                  └────────┬─────────┘
│  │ LAN   │  │   HTTP (port 8080)                            │
│  │Player │◄─┼──────────────────────┐                       │
│  └───────┘  │                      │              ┌────────▼─────────┐
│  ┌───────┐  │                      │              │ Cloud Frontend  │
│  │Cloud  │  │   HTTPS API          │              │ React (Vite)    │
│  │Player │◄─┼──────────────────────┼──────────────│                  │
│  └───────┘  │                      │              │ Admin/Dealer/   │
│             │                      │              │ User/Sub-user   │
└─────────────┘                      │              │ Devices pages   │
                                     │              └──────────────────┘
                              ┌──────▼───────┐
                              │ Embedded CMS │
                              │ (in-APK,     │
                              │  NanoHTTPD)  │
                              │ config.json  │
                              │ cms-media/   │
                              └──────────────┘
```

**Wiring rules (no leaks):**
- LAN player talks **only** to embedded CMS (`127.0.0.1:8080`) + local storage.
- Cloud player talks **only** to cloud backend API + cloud media cache.
- Embedded CMS never receives cloud credentials; cloud backend never serves LAN media-list.
- Mode enforcement happens at **APK boot + every mode-switch attempt**, not just UI hide.

---

## 5. Backend Changes (`cloud-backend`)

### 5.1 Device model
```ts
mode: { type: String, enum: ["lan", "cloud", "multi"], default: "cloud", index: true }
currentMode: { type: String, enum: ["lan", "cloud"], default: "cloud" }
```

### 5.2 API changes
| Endpoint | Change |
|---|---|
| `POST /api/devices` (admin/dealer create) | accept `mode`; validate enum |
| `PATCH /api/devices/:id` | allow `mode` update (admin/dealer); `currentMode` update (assigned user, only if `mode==="multi"`) |
| `GET /api/devices/:id/activation` | response += `mode`, `currentMode`, `capabilities` |
| `POST /api/devices/:id/heartbeat` | accept `currentMode` from APK (multi only) → persist if changed |
| Socket emit | new event `device:mode_changed { deviceId, mode, currentMode }` on mode/currentMode change |

### 5.3 Role scoping (already exists — verify)
- Admin: all devices
- Dealer: own + customer devices
- User/sub-user: `assignedUserId` scope only
- Mode toggle permission: `mode==="multi"` AND device in user's scope

### 5.4 Migration
- Existing devices → `mode: "cloud"`, `currentMode: "cloud"` (current behavior preserved)

---

## 6. Frontend Changes (`cloud-frontend`)

### 6.1 Admin Devices (`/admin/devices`)
- Create/Edit form: **Mode dropdown** — LAN / Cloud / Multi-mode
- Table: Mode column + badge (LAN=blue, Cloud=green, Multi=purple)
- Edit: mode change allowed (warns: takes effect on next APK heartbeat/reconnect)

### 6.2 Dealer Devices (`/dealer/devices`)
- Same mode dropdown (dealer scope only)

### 6.3 User Devices page
- Mode column (read-only badge)
- **Multi-mode devices only**: LAN⇄Cloud toggle switch
  - Toggle ON state = `device.currentMode`
  - On toggle → `PATCH /api/devices/:id { currentMode }` → backend socket push → TV switches
- LAN/Cloud-only devices: toggle hidden/disabled with tooltip "Mode locked by admin"

### 6.4 Sub-user pages
- Read-only device list (inherits parent scope) — no mode controls

---

## 7. APK Changes (`src/` + native)

### 7.1 Remove
- `ModeSelectionScreen` flow (mode select page)
- LAN license-key activation page (`licenseService` activation UI)
- Cloud activation instruction page
- `saveAppMode` manual selection path

### 7.2 Add — Lock/Waiting screen
- Shows: Device ID (large), support email `nextviewsignage@gmail.com`, phone `+92 27896944`
- Polls activation every ~5s (existing activation check infra)
- On activated → reads `mode`/`currentMode` → routes to player

### 7.3 Mode resolution at boot
```ts
const device = await fetchActivation();           // existing API, extended response
const effectiveMode = device.mode === "multi"
  ? device.currentMode                            // "lan" | "cloud"
  : device.mode;                                  // "lan" | "cloud"
await saveAppMode(effectiveMode === "lan" ? "tvMode" : "cloudMode");
cacheDeviceMode(device.mode, device.currentMode); // AsyncStorage for offline fallback
```

### 7.4 Mode enforcement
- `appMode` state = effective mode (single source of truth)
- Mode-switch attempt (remote back → mode menu):
  - `device.mode === "lan"` + try cloud → show "Mode not activated" lock overlay
  - `device.mode === "cloud"` + try LAN → same
  - `device.mode === "multi"` → allow, proceed `selectAppMode`
- Enforcement reads **cached device mode** (AsyncStorage) — works offline

### 7.5 Bidirectional sync
- **CMS → TV**: socket `device:mode_changed` → if multi → `selectAppMode(currentMode)`
- **TV → CMS**: on successful `selectAppMode` in multi mode → include `currentMode` in next heartbeat payload → backend persists → user CMS toggle reflects

### 7.6 Offline fallback
- Cached `device.mode` + `currentMode` in AsyncStorage
- Activation unreachable → use cached mode; never block playback
- Mode locked states also enforced from cache

### 7.7 Unchanged (already solid)
- LAN player: embedded CMS init, `config.json`, `cms-media/`, USB/storage auto-play
- Cloud player: config fetch, prefetch, cache generations
- `selectAppMode` cleanup (timers, socket, cache mode switch)
- Mode isolation fixes (no LAN↔cloud media leak, heartbeat stop, hash cache)

---

## 8. Sync Protocol Detail

### CMS → TV (push)
```
User toggles → PATCH /devices/:id { currentMode: "lan" }
  → backend saves → socket.emitToDevice(deviceId, "device:mode_changed", { currentMode: "lan" })
  → APK listener → if device.mode==="multi" → selectAppMode("tvMode")
```

### TV → CMS (pull/piggyback)
```
APK selectAppMode("cloudMode") success (multi only)
  → next heartbeat body += { currentMode: "cloud" }
  → backend updates device.currentMode → user CMS toggle shows Cloud
```

**Conflict rule**: last-write-wins with server timestamp; APK ignores `device:mode_changed` if it originated from its own heartbeat echo (event id / `source: "apk"` flag).

---

## 9. Leak-Proofing Checklist

- [ ] LAN player never imports cloud services state (mediaService mode guard — done)
- [ ] Cloud player never touches embedded CMS endpoints (configService mode guard — verify)
- [ ] `device.mode` cached separately from `appMode` — appMode = runtime, device.mode = entitlement
- [ ] Mode switch always goes through `selectAppMode` (single cleanup path)
- [ ] Embedded CMS server keeps running in background on cloud mode (harmless, no port conflict)
- [ ] Heartbeat stopped when leaving cloud mode (done)
- [ ] Event listeners cleaned on unmount (done)
- [ ] Interval callbacks guarded (done)

---

## 10. Edge Cases

| Case | Handling |
|---|---|
| APK offline at boot | Cached mode → play; sync on reconnect |
| Admin changes mode while TV playing | Next heartbeat/socket → graceful `selectAppMode` (existing cleanup) |
| Multi→LAN downgrade while on cloud screen | `device:mode_changed` → switch to LAN + lock cloud option |
| Device unassigned/deleted | Activation fails → lock page with support info |
| Clock skew | Server time in activation response; expiry checks later phase |
| Multi-mode, user toggles while TV mid-video | `selectAppMode` stops player cleanly, reloads new mode |

---

## 11. Implementation Phases

### Phase 1 — Backend
1. Device schema: `mode`, `currentMode` + migration
2. Create/update/activation/heartbeat API changes
3. Socket event `device:mode_changed`
4. Role-scoped mode toggle permission
5. Unit tests: mode validation, toggle permission, activation response

### Phase 2 — Admin/Dealer CMS
1. Mode dropdown in device create/edit (admin + dealer pages)
2. Mode column + badges

### Phase 3 — User CMS
1. Mode column
2. Multi-mode toggle switch → PATCH currentMode
3. Real-time reflect via socket (optional: invalidate query)

### Phase 4 — APK
1. Remove mode-select + license/cloud activation screens → Lock page
2. Auto mode resolution from activation response
3. Mode enforcement + "Mode not activated" lock overlay
4. `device:mode_changed` listener + heartbeat `currentMode` report
5. Offline cache of device mode

### Phase 5 — Verification
1. Backend tests + tsc
2. APK jest tests
3. Manual matrix: 3 modes × {boot, switch attempt, CMS toggle, offline}

---

## 12. Deferred (later phases — NOT now)

- Subscription plans/pricing (USB ₹1999 one-time, Local ₹299/mo, Cloud ₹499/mo, Super ₹699/mo, Admin ₹1000 lifetime)
- Payment gateway (Razorpay), trials, grace period, expiry enforcement
- Plan→capability billing mapping
- Super-mode user switching beyond LAN/Cloud

---

## 13. Resolved Decisions

- Multi-mode default = `device.currentMode`, toggled from user CMS devices page
- TV remote switch syncs back to CMS toggle (bidirectional)
- LAN-only / Cloud-only devices: switch attempts show lock, not hidden UI
- License key flow fully removed; activation = cloud device record only
