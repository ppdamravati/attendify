# Attendify Android APK — Phase 2 Security & Native Capabilities Report

**Branch:** `android-development` (Vercel Production and `main` remain untouched until approval)  
**Package ID:** `com.attendify.app`  
**Debug APK Path:** `c:\Attendance\android\app\build\outputs\apk\debug\app-debug.apk`  
**Debug APK Size:** `30,961,630` bytes (`29.53 MB` — includes local bundled `dist/` assets + ML Kit native vision libraries)  
**Protected Preview URL:** `https://attendify-4b2yi5v4z-ppdamravati-8475.vercel.app` (`dpl_EKxhyngyYtxMDXBJMJ8Q8kU1EpXU`, Vercel Authentication protected)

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
- **Android Keystore Vault & Rotating Refresh Families (`AttendifySecurityPlugin.java`):**
  - Short-lived `accessToken` + `csrfToken` reside strictly in JavaScript memory (`src/utils/apiClient.ts`) — never written to `localStorage`, `sessionStorage`, or cookies.
  - Refresh tokens (`30-day` family in `native_refresh_tokens`) are AES-256-GCM encrypted using an `AndroidKeyStore` secret key (`attendify_vault_aes_v1`). Each refresh rotates atomically; reusing an already-rotated refresh token revokes the entire token family + user sessions (`NATIVE_REFRESH_REUSE_REVOKED`).
  - Both `/api/auth/native/revoke` (app sign-out) and global user revocation (`revokeUserSessions` on password reset/change or suspension) revoke active `native_refresh_tokens`.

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

## 3. Manual Firebase Setup Required for Native Android Push (`com.attendify.app`)

`@capacitor/push-notifications`, notification channels (`attendify_attendance`, `attendify_alerts`, `attendify_announcements` in `MainActivity.java`), foreground/tap deep-link listeners (`src/App.tsx`), and backend `android_native` platform registration (`server/routes/notificationRoutes.ts` + migration `022`) are implemented and gracefully guarded when `google-services.json` is absent.

To activate real FCM delivery on Android:
1. Open the **Firebase Console** for your existing project (`attendify-8b77b` — do **not** place the Admin SDK JSON from Downloads inside `android/`).
2. Click **Add app -> Android**, set **Android package name** to `com.attendify.app`, optionally add your debug SHA-1 certificate fingerprint (`keytool -list -v -keystore %USERPROFILE%\.android\debug.keystore -alias androiddebugkey -storepass android`), and click **Register app**.
3. Download **`google-services.json`** and place it at `c:\Attendance\android\app\google-services.json` (remember `android/.gitignore` excludes `google-services.json` from Git by default; only commit if intended).
4. Rebuild the APK (`npx cap sync android` + `.\gradlew.bat assembleDebug`), install on a physical Android phone, approve notifications, verify token registration in `push_device_tokens` (`platform = 'android_native'`), and send one test push notification.
5. **Keep `DISABLE_FCM_PUSH=true` in Production** until a physical Android device receives the test push notification cleanly.

---

## 4. Database Migration, Protected Preview & Test Results

### Non-Destructive Database & Protected Preview Verification
- **PostgreSQL Migration `022_android_native_security.sql`:** Verified inside a **live transactional `BEGIN ... ROLLBACK`** against `DATABASE_URL` (`native_auth_codes`, `native_refresh_tokens`, `auth_sessions.auth_channel`, `trusted_devices.keystore_key_id`, and `push_device_tokens_platform_check` all validated with 0 errors; rolled back so Production schema & academic records remain untouched).
  - *Before physical/Preview PKCE browser testing against live Supabase, run `022_android_native_security.sql` cleanly in Supabase SQL Editor.*
- **Protected Vercel Preview:** Deployed (`npx vercel deploy --yes`, no `--prod`!) to `https://attendify-4b2yi5v4z-ppdamravati-8475.vercel.app` (`deploymentProtection: ["vercel_authentication"]`).
  - `GET /api/health` -> `200 OK`
  - `OPTIONS /api/auth/login` (`Origin: https://localhost`) -> `204 No Content` with `Access-Control-Allow-Origin: https://localhost` & `Access-Control-Allow-Credentials: true`
  - `OPTIONS /api/auth/login` (`Origin: https://evil.example`) -> `403 Forbidden` (no CORS headers)
  - `POST /api/auth/native/authorize` (unauthenticated) -> `403 Forbidden`

### Automated Regression & Build Results (Observed)
- **`npm audit --omit=dev`:** `0` production dependency vulnerabilities.
- **`npm run lint` (`eslint .`):** `0` errors (`10` pre-existing `react-refresh` warnings).
- **`npm test` (`vitest run`):** **15 / 15** test files passed, **88 / 88** tests passed (including `tests/native-phase2-security.test.ts` covering PKCE S256, redirect allowlist, Admin MFA AAL2 enforcement, single-use replay detection, rotating refresh theft revocation, channel isolation, Keystore ECDSA binding, account-switching isolation, mock-GPS rejection, geofence failure, 5s QR expiry, duplicate check-in block, and device revocation).
- **`npm run build`:** Passed (`api/index.mjs` + `tsc -b` + Vite production build in `27.28s`; entry chunk `index-*.js` is `52.07 kB` gzip; PWA SW `86` entries).
- **Android Gradle Build (`.\gradlew.bat assembleDebug --no-daemon`):** `BUILD SUCCESSFUL in 1m 28s` (`367 actionable tasks` against `android-36`, JDK 21).
- **APK Secret Scan:** Inspected all **697** extracted files inside `app-debug.apk` (`29.53 MB`, 102 local assets verified under `assets/public/assets`) against 16 `.env` server secrets: **0 leaked secret values**; `CapacitorCookies=false`, `CapacitorHttp=false`.

---

## 5. Pending Physical-Device Tests (Not Yet Executed — No USB Device Connected)

`adb devices -l` returned no connected Android device during this run. Therefore, the following remain **pending real-phone testing** before any Production promotion or student distribution:
1. End-to-end **Chrome Custom Tabs PKCE sign-in** (student trusted device, Brevo Email OTP, Admin TOTP MFA, session persistence across app restart, and logout revocation) on a physical Android phone.
2. Live **ML Kit CameraX** 5-second rotating QR decoding, flashlight toggle, camera lifecycle, and QR rotation recovery under real projector lighting.
3. Live **Android GPS & Mock-Location** check inside/outside campus geofence boundaries.
4. Hardware **Android Keystore (`STRONGBOX` / `TRUSTED_ENVIRONMENT`)** ECDSA binding verification on real device hardware.
5. Physical-device **Firebase FCM notification** receipt, foreground/background presentation, and notification deep-link routing (after adding `google-services.json`).
