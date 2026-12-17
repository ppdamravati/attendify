# Attendify Android APK — Phase 2 Security & Native Capabilities Report

**Branch:** `android-development` (Vercel Production and `main` remain untouched until approval)  
**Package ID:** `com.attendify.app`  
**Debug APK Path:** `c:\Attendance\android\app\build\outputs\apk\debug\app-debug.apk`  
**Debug APK Size:** `31,023,402` bytes (`29.59 MB` — includes local bundled `dist/` assets + ML Kit native vision libraries + Google Services `attendify-8b77b` resources)  
**Configured APK Backend URL (`VITE_API_BASE_URL`):** `https://attendify-nw0nf2rj9-ppdamravati-8475.vercel.app` (`dpl_DNikccgGMVFxx6eB2jcnDP7NHsZx`, Preview Deployment Protection: `vercel_authentication`)  
**Default Fallback Production Backend URL (unused when `VITE_API_BASE_URL` is set):** `https://attendify-olive-eta.vercel.app`

---

## 1. Security Architecture Implemented

### A. Browser-Based PKCE Authorization Code Flow + Rotating Refresh Credentials
- **Cloudflare Turnstile & Origin Security Preserved:** Rather than weakening Turnstile (`localhost` bypass) or accepting spoofable client headers, Android launches `@capacitor/browser` (Chrome Custom Tabs) directly on Attendify's HTTPS origin (`/auth/native-bridge`). Cloudflare Turnstile, Argon2id credentials, Brevo Email OTP, Admin TOTP MFA (AAL2), and the `attendify_td` persistent student trusted-device cookie all execute natively on the server's real domain.
- **PKCE S256 & Strict Redirect Validation (`server/services/nativeAuth.ts` & `server/routes/authRoutes.ts`):**
  - Android generates a 48-byte random `code_verifier`, `S256` `code_challenge`, and 24-byte `state` before opening Custom Tabs; temporary PKCE state is encrypted inside Android Keystore.
  - `POST /api/auth/native/authorize` requires an unrestricted, active web cookie session (with Admin MFA `aal2` check enforced when required), exact `clientId === 'attendify_android'`, exact `redirectUri === 'com.attendify.app://auth/callback'`, and `S256` challenge.
  - Authorization codes expire in **60 seconds** and are atomically single-use (`native_auth_codes.used_at`). Replaying an already-consumed code revokes active sessions and logs `NATIVE_AUTH_CODE_REPLAY_DETECTED`.
- **Channel Separation & Zero Cookie Exposure to JS (`capacitor.config.ts`, `server/services/sessions.ts`):**
  - Audited Phase 1 config and **disabled** `CapacitorCookies` (`enabled: false`) and `CapacitorHttp` (`enabled: false`) so `HttpOnly` credentials are never bridged into WebView JS.
  - `auth_sessions.auth_channel` enforces strict isolation between `web_cookie` sessions and `native_bearer` sessions: web cookies fail closed if presented in `Authorization: Bearer`, and native Bearer tokens cannot mint PKCE authorization codes.
- **Chrome Custom Tabs Coverage Across All Turnstile Entrypoints (`LoginPage.tsx`, `StudentRegisterPage.tsx`, `PasswordPages.tsx`):** Inside `isNativeAndroid()`, login (`/auth/native-bridge`), student registration (`/register`), and password recovery (`/forgot-password`) all launch `@capacitor/browser` on the authorized HTTPS domain instead of rendering `<TurnstileWidget />` on `https://localhost`. On Vercel (`VERCEL=1`), `verifyTurnstileServer()` never admits `localhost` or `127.0.0.1` into `allowedHosts`.
- **Android Keystore Vault, Rotating Refresh Families & Concurrent Refresh Mutex (`AttendifySecurityPlugin.java`, `AuthContext.tsx`):**
  - Short-lived `accessToken` + `csrfToken` reside strictly in JavaScript memory (`src/utils/apiClient.ts`) — never written to `localStorage`, `sessionStorage`, or cookies.
  - Client-side `rotateNativeSessionFromVault()` in `AuthContext.tsx` shares a single in-flight promise (`inflightNativeRefreshPromise`) so parallel `401` API responses trigger one atomic refresh rather than tripping server-side reuse detection (`NATIVE_REFRESH_REUSE_REVOKED`).
  - Server-side `rotateNativeRefreshToken()` atomically claims `rotated_at IS NULL AND revoked_at IS NULL`, verified under concurrent `Promise.all` race testing (exactly one `200`, concurrent sibling `401`).
  - Refresh tokens (`30-day` family in `native_refresh_tokens`) are AES-256-GCM encrypted using an `AndroidKeyStore` secret key (`attendify_vault_aes_v1`). Both `/api/auth/native/revoke` and global `revokeUserSessions` revoke active `native_refresh_tokens`.

### B. Android Keystore Cryptographic Device Binding (Layer 1)
- `AttendifySecurityPlugin.java` generates a persistent P-256 ECDSA keypair inside `AndroidKeyStore` (`attendify_device_ecdsa_v1`) and honestly reports key backing via `KeyInfo.getSecurityLevel()` (`STRONGBOX`, `TRUSTED_ENVIRONMENT`, `UNKNOWN_SECURE`, or `SOFTWARE` on API 31+).
- **Challenge-Response Enrollment & Check-In (`presenceRoutes.ts`, `trustedDevices.ts`):**
  - `GET /api/presence/student/active` issues a signed 120-second `deviceBindChallenge`; registration signs that challenge with the device private key inside Android Keystore and enforces one-student-per-hardware-key (`idx_trusted_devices_active_keystore_key`, returning `409 BOUND_TO_OTHER_STUDENT` on account-switching attempts) while respecting `approved_attendance_devices_limit` (default `1`) and replacement approvals.
  - Every PresenceGuard check-in (`POST /api/presence/student/prepare` -> `/student/checkin`) requires the Android app to sign the fresh server `attemptChallenge` (`SHA256withECDSA`), verified server-side against `trusted_devices.device_public_key_spki`.

### C. Native ML Kit QR Scanner & Native High-Accuracy GPS / Mock Indicators (Layers 2 & 3)
- **QR Scanner (`src/components/student/PresenceGuardScannerModal.tsx`):** Uses `@capacitor-mlkit/barcode-scanning@8.2.2` (`startScan` rear CameraX + Google ML Kit bundled `17.3.0`), full-screen transparent WebView overlay portal with aiming reticle, live SVG countdown ring, flashlight toggle (`toggleTorch()`), permission-denied settings recovery (`openSettings()`), automatic continuous retry when 5-second `PG1.*` QR codes expire (`QR_EXPIRED`), and duplicate submission locks.
- **Native Geolocation (`AttendifyLocationPlugin.java` + `@capacitor/geolocation`):** Acquires a fresh high-accuracy location fix strictly on attendance check-in (`maximumAge: 0`), inspects Android `Location.isMock()` / `isFromMockProvider()`, and enforces server-side Haversine + accuracy bounds. Rejects mock GPS providers (`MOCK_LOCATION_SUSPECTED`), out-of-range coordinates (`OUTSIDE_CAMPUS`), poor accuracy (`LOW_ACCURACY`), and offline submissions — while providing explicit Teacher-Assisted Check-In escalation.

---

## 2. Installed & Modified Files

### Added Dependencies
- `@capacitor/browser@^8.0.5`, `@capacitor/geolocation@^8.2.6`, `@capacitor/haptics@^8.0.2`, `@capacitor/push-notifications@^8.1.3`, `@capacitor-mlkit/barcode-scanning@^8.2.2`

### Added Files
- `supabase/migrations/022_android_native_security.sql`
- `server/services/nativeAuth.ts`
- `src/pages/auth/NativeBridgePage.tsx`
- `android/app/src/main/java/com/attendify/app/AttendifySecurityPlugin.java`
- `android/app/src/main/java/com/attendify/app/AttendifyLocationPlugin.java`
- `tests/native-phase2-security.test.ts`
- `.vercelignore`

### Modified Files
- `package.json`, `package-lock.json`, `.gitignore`, `capacitor.config.ts`
- `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/java/com/attendify/app/MainActivity.java`, `android/app/capacitor.build.gradle`, `android/capacitor.settings.gradle`
- `server/lib/http.ts`, `server/services/sessions.ts`, `server/services/presenceGuard.ts`, `server/services/trustedDevices.ts`, `server/routes/authRoutes.ts`, `server/routes/presenceRoutes.ts`, `server/routes/notificationRoutes.ts`, `api/index.mjs`
- `src/lib/native.ts`, `src/lib/supabase.ts`, `src/utils/apiClient.ts`, `src/contexts/AuthContext.tsx`, `src/App.tsx`, `src/routes/AppRoutes.tsx`, `src/pages/auth/LoginPage.tsx`, `src/components/student/PresenceGuardLiveCard.tsx`, `src/components/student/PresenceGuardScannerModal.tsx`, `src/components/layout/DashboardLayout.tsx`, `src/components/ui/ConnectivityBanner.tsx`, `src/index.css`

---

## 3. Firebase Android Configuration (`com.attendify.app`)

`@capacitor/push-notifications`, notification channels (`attendify_attendance`, `attendify_alerts`, `attendify_announcements` in `MainActivity.java`), foreground/tap deep-link listeners (`src/App.tsx`), and backend `android_native` platform registration (`server/routes/notificationRoutes.ts` + migration `022`) are implemented.
- **`android/app/google-services.json` Status:** Present (`677` bytes, Firebase project `attendify-8b77b`, package `com.attendify.app`, API key present; left untracked in Git).
- **Gradle Integration Verified:** `:app:processDebugGoogleServices` ran during `assembleDebug`, generating `android/app/build/generated/res/processDebugGoogleServices`.
- **Remaining Push Gate:** Keep `DISABLE_FCM_PUSH=true` in Production until a physical Android device approves notification permission, registers an `android_native` token in `push_device_tokens`, and receives one live test push notification.

---

## 4. Database Backup, Migration Status, Protected Preview & Test Results

### Pre-022 Backup & Non-Destructive Database Migration Status
- **Verified PostgreSQL Backups Created (`backups/` is gitignored):**
  - `backups/supabase-pre-022-android-2026-12-17.dump`: `793,187` bytes (`pg_restore --list` verified: `1,154` TOC lines)
  - `backups/supabase-pre-022-android-2026-12-17.sql`: `819,646` bytes (`101` `CREATE TABLE` statements verified)
- **PostgreSQL Migration `022_android_native_security.sql`:** **Applied cleanly via authorized transactional `BEGIN; ... COMMIT;`** against `DATABASE_URL` (`native_auth_codes`, `native_refresh_tokens`, `auth_sessions.auth_channel`, `trusted_devices` Keystore columns + `idx_trusted_devices_active_keystore_key`, and `push_device_tokens_platform_check` including `'android_native'` verified live with RLS enabled and all `95` profiles preserved untouched).

### Protected Vercel Preview & Deployment Protection Analysis
- **Preview Deployment:** `https://attendify-nw0nf2rj9-ppdamravati-8475.vercel.app` (`dpl_DNikccgGMVFxx6eB2jcnDP7NHsZx`, `readyState: READY`, `deploymentProtection: ["vercel_authentication"]`).
- **Authenticated `vercel curl` Endpoint Results:**
  - `GET /api/health` -> `200 OK` (`{"ok":true,"service":"attendify-server",...}`)
  - `OPTIONS /api/auth/native/token` (`Origin: https://localhost`) -> `204 No Content` with `Access-Control-Allow-Origin: https://localhost` & `Access-Control-Allow-Credentials: true`
  - `OPTIONS /api/auth/native/token` (`Origin: https://evil.example`) -> `403 Forbidden`
  - `POST /api/auth/native/authorize` (unauthenticated) -> `403 Forbidden`
  - `POST /api/auth/native/token` (invalid code/verifier JSON) -> `400 Bad Request` (`{"error":"Invalid authorization code or PKCE code verifier."}`)
- **Important Preview APK & Turnstile Finding:** Direct unauthenticated `fetch('https://attendify-nw0nf2rj9-ppdamravati-8475.vercel.app/api/health')` redirects to `https://vercel.com/login?next=%2Fsso-api...` (`vercel_authentication`). Because bypass secrets must **never** be embedded inside an APK, physical-device testing against a Preview URL requires temporarily relaxing Preview Deployment Protection for authorized testers and allowing `attendify-nw0nf2rj9-ppdamravati-8475.vercel.app` in Cloudflare Turnstile (Production `attendify-olive-eta.vercel.app` does not have Vercel SSO in front of `/api/*` and already allows its domain in Turnstile).

### Automated Regression & Build Results (Observed After Final Code Edits)
- **`npm audit --omit=dev`:** `0` production dependency vulnerabilities.
- **`npm run lint` (`eslint .`):** `0` errors (`10` pre-existing `react-refresh` warnings).
- **`npm test` (`vitest run`):** **15 / 15** test files passed, **88 / 88** tests passed (including concurrent `/api/auth/native/token` refresh race handling alongside PKCE S256, redirect allowlist, Admin MFA AAL2 enforcement, single-use replay detection, rotating refresh theft revocation, channel isolation, Keystore ECDSA binding, account-switching isolation, mock-GPS rejection, geofence failure, 5s QR expiry, duplicate check-in block, and device revocation).
- **Preview-Connected Frontend Build (`npx tsc -b && npx vite build`):** Passed cleanly with `VITE_API_BASE_URL=https://attendify-nw0nf2rj9-ppdamravati-8475.vercel.app`.
- **Android Gradle Build (`.\gradlew.bat assembleDebug --no-daemon`):** `BUILD SUCCESSFUL in 51s` (`368 actionable tasks`, `:app:processDebugGoogleServices` included).
- **APK Bundle & Secret Scan:** Inspected `android/app/src/main/assets/public/assets` (`102` asset files) against `14` server secret keys from `.env`: **0 leaked secrets**, `hasVercelBypassHeaderInApk: false`, and `index-D6Q5DHh2.js` confirmed built with `https://attendify-nw0nf2rj9-ppdamravati-8475.vercel.app`.

---

## 5. Production Release Recommendation & Remaining Gates

**Current Release Decision: NO-GO for Production Promotion** until the following required gates are completed:
1. **Resolve Authorized Preview Access & Turnstile Hostname:** Ensure the Preview testing URL allows your authorized phone without embedding bypass secrets in the APK, and verify the exact Preview hostname is allowed in Cloudflare Turnstile.
2. **Physical-Device Verification (OnePlus `CPH2793` connected via ADB, `app-debug.apk` installed):**
   - Complete Chrome Custom Tabs PKCE sign-in, student registration, password recovery, Student trusted-device login, Brevo Email OTP, Admin TOTP MFA, session persistence, concurrent refresh, and logout revocation on the physical phone.
   - Verify live ML Kit CameraX 5-second rotating QR decoding, flashlight toggle, camera permission recovery, native GPS + mock-location rejection, Android Keystore hardware ECDSA binding, and FCM push receipt/deep-linking (`android_native`).
3. **Final Production Rebuild Before Student Distribution:** Rebuild the release/signed APK without Preview `VITE_API_BASE_URL` so `getApiBaseOrigin()` targets Production (`https://attendify-olive-eta.vercel.app`) once backend promotion is approved.
