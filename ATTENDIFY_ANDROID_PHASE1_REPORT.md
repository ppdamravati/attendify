# Attendify Android APK — Phase 1 Delivery Report

**Branch:** `android-development` (created cleanly from `main`; Production deployment intentionally left unchanged pending approval)  
**App Name:** `Attendify`  
**Package ID:** `com.attendify.app`  
**Target Architecture:** Local bundled `dist/` assets inside Capacitor 8 Android WebView (`https://localhost`) communicating over HTTPS with `https://attendify-olive-eta.vercel.app`

---

## 1. Toolchain Verification

| Tool / SDK Component | Verified Version / Path | Status |
|---|---|---|
| Node.js | `v24.19.0` | Verified |
| npm | `11.0.0` | Verified |
| Android Studio | Android Studio Quail 4 (2026.1.4), project opened via `npx cap open android` | Verified |
| Bundled Android Studio JBR | `C:\Program Files\Android\Android Studio\jbr` (`OpenJDK 25.0.3`) | Detected |
| Active `JAVA_HOME` (User Env) | `C:\Program Files\Java\jdk-21.0.10` (configured cleanly for Gradle `8.14.3` + AGP `8.13.0` compatibility; replaced pre-existing legacy `jdk1.6.0` env var) | Configured |
| `ANDROID_HOME` (User Env & `android/local.properties`) | `C:\Users\parth\AppData\Local\Android\Sdk` | Configured |
| Android Platform SDK | `platforms\android-36` (Android 16, API 36.0) | Verified |
| Android Build-Tools | `35.0.0`, `36.0.0` | Verified |
| Android Platform-Tools (`adb`) | `C:\Users\parth\AppData\Local\Android\Sdk\platform-tools\adb.exe` | Verified |
| Android Command-Line Tools | `C:\Users\parth\AppData\Local\Android\Sdk\cmdline-tools\latest` | Verified |
| Gradle / Android Gradle Plugin | Gradle `8.14.3` / AGP `8.13.0` (`compileSdkVersion = 36`, `targetSdkVersion = 36`, `minSdkVersion = 24`) | Verified |

> **Compatibility Note:** Capacitor `9.2.0` initially defaulted `androidx.core:core:1.19.1` requiring experimental API 37. Per the stability requirement, dependencies were pinned cleanly to **Capacitor 8 LTS** (`@capacitor/core@^8.7.1`, `@capacitor/android@^8.7.1`), which natively targets installed Android 16 (`API 36`) with zero experimental SDK downloads.

---

## 2. Installed Capacitor Dependencies

### Production Dependencies (`dependencies`)
- `@capacitor/core`: `^8.7.1`
- `@capacitor/android`: `^8.7.1`
- `@capacitor/app`: `^8.1.2` (hardware back-button lifecycle)
- `@capacitor/network`: `^8.0.1` (native network connectivity monitoring)
- `@capacitor/splash-screen`: `^8.0.2` (native launch splash control)
- `@capacitor/status-bar`: `^8.0.4` (light/dark status bar synchronization)

### Development Dependencies (`devDependencies`)
- `@capacitor/cli`: `^8.7.1`
- `@capacitor/assets`: `^4.0.0` (Android adaptive icons & light/dark splash generation)

---

## 3. Modified & Added Files

### Added Files
- `capacitor.config.ts` — Local bundled `dist/` config, `androidScheme: 'https'`, `CapacitorCookies` + `CapacitorHttp` enabled, SplashScreen & StatusBar settings.
- `src/lib/native.ts` — Platform detection, native HTTPS API origin resolution (`https://attendify-olive-eta.vercel.app`), StatusBar syncing, SplashScreen hiding, hardware back-button handler, and `@capacitor/network` listener.
- `tests/native-android-bridge.test.ts` — Unit tests for native API URL resolution, CORS allowlist, and Capacitor cookie `SameSite=None; Secure` attributes.
- `resources/` — Generated 1024x1024 adaptive icon foreground/background/monochrome & 2732x2732 light/dark splash assets (`@capacitor/assets`).
- `android/` — Complete Capacitor Android Studio Gradle project (`android/app/src/main/AndroidManifest.xml`, `android/app/src/main/res/xml/network_security_config.xml`, `android/app/src/main/res/values/styles.xml`, `colors.xml`, generated `mipmap-*` & `drawable-*` resources).

### Modified Files (on `android-development` branch)
- `package.json`, `package-lock.json` — Added Capacitor 8 packages.
- `eslint.config.js` — Excluded generated `android/` and `resources/` directories from ESLint scanning.
- `.env.example` — Documented optional `VITE_API_BASE_URL` override for native builds.
- `src/App.tsx` — Added `<NativeRuntimeBridge />` for splash hide, status bar theme sync, and Android hardware back-button navigation.
- `src/main.tsx` — Automatically unregisters any web Service Worker inside Capacitor native runtime so offline/local APK assets always load cleanly from `dist/`.
- `src/index.css` — Added `.pt-safe` safe-area inset utility alongside `.pb-safe`.
- `src/components/layout/DashboardLayout.tsx`, `src/pages/LandingPage.tsx`, `src/pages/auth/LoginPage.tsx` — Added `.pt-safe` / `.pb-safe` edge-to-edge padding support.
- `src/components/ui/ConnectivityBanner.tsx` — Suppressed PWA install prompts/buttons (`usePwaInstall`) and SW update prompts inside Android APK.
- `src/contexts/ConnectivityContext.tsx` — Integrated `@capacitor/network` live status changes and native `/api/health` origin resolution.
- `src/contexts/ThemeContext.tsx` — Synced Android native status bar colors on light/dark mode switch.
- `src/lib/fcmClient.ts` — Guarded web Service Worker push registration inside native Android WebView (reserved for Phase 2 native FCM).
- `src/lib/supabase.ts` — Routed `/rest/v1/*` proxy fetches via `resolveApiUrl('/api/db/rest')` with `X-Attendify-Client: android-capacitor`.
- `src/utils/apiClient.ts` — Routed all `/api/*` requests via `resolveApiUrl(...)` with `X-Attendify-Client: android-capacitor`.
- `server/router.ts`, `server/lib/http.ts`, `api/index.mjs` — Added strict origin-allowlisted CORS preflight (`https://localhost`, `http://localhost`, `capacitor://localhost`) and `SameSite=None; Secure` session/trusted-device cookie flags for Capacitor origins *(committed on `android-development` only; **NOT deployed to Production**)*.

---

## 4. Android Project & APK Build Output

- **Android Studio Project Path:** `c:\Attendance\android`
- **Debug APK File Path:** `c:\Attendance\android\app\build\outputs\apk\debug\app-debug.apk`
- **Debug APK Size:** `6,168,714` bytes (`5.88 MB`)
- **Gradle Build Result:** `BUILD SUCCESSFUL in 31s` (`214 actionable tasks`, compiled against `android-36`, targetSdk `36`, minSdk `24`)

### APK Structure & Secret Inspection
- Extracted and scanned all **570** files inside `app-debug.apk` against 16 server secret values from `.env` (`SUPABASE_SECRET_KEY`, `BREVO_API_KEY`, `OTP_HMAC_SECRET`, `SESSION_SECRET`, `QR_SIGNING_SECRET`, `MFA_ENCRYPTION_KEY`, `UPSTASH_REDIS_REST_*`, `QSTASH_*`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`, `BETTERSTACK_HEARTBEAT_URL`, `DATABASE_URL`).
- **Bundled Frontend Verified:** `assets/public/index.html` and `91` compiled asset files are packaged locally inside the APK (`webDir: 'dist'`).
- **Secret Scan Result:** **0 leaked secret values**. (A regex match for `sb_secret_` inside `assets/public/assets/vendor-supabase-*.js` was inspected and confirmed to be `@supabase/supabase-js`'s built-in client guard `r.startsWith("sb_secret_")`, not a credential.)

---

## 5. Authentication & Backend Compatibility Status

| Mechanism | Native APK Status | Technical Assessment |
|---|---|---|
| **Local HTTPS API Routing** | Configured (`src/utils/apiClient.ts`, `src/lib/supabase.ts`) | Native WebView (`https://localhost`) resolves `/api/*` requests to `https://attendify-olive-eta.vercel.app/api/*`. |
| **Native HTTP & `HttpOnly` Cookies** | Enabled (`CapacitorHttp` + `CapacitorCookies`) | Native Java `HttpURLConnection` + `CapacitorCookieManager` avoids WebView CORS blocks and persists `attendify_td` / `rememberMe` cookies cleanly while clearing non-persistent session cookies on app launch/destroy. |
| **CSRF Protection (`X-Attendify-CSRF`)** | Compatible | `server/services/sessions.ts` validates the constant-time `X-Attendify-CSRF` header without rejecting Capacitor cross-origin `Referer`s. |
| **CORS Preflight + `SameSite=None`** | Staged on `android-development` (Not yet deployed to Production) | Standard WebView `fetch` without `CapacitorHttp` requires deploying the allowlisted CORS + `SameSite=None` patch in `server/router.ts` & `server/lib/http.ts`. |
| **Cloudflare Turnstile (Login / Register / Recovery)** | **Pending Backend/Dashboard Approval** | Production (`VERCEL === '1'`) enforces `verifyTurnstileServer()` hostname validation in `server/lib/http.ts`, which currently rejects `localhost` on Vercel Production, and Cloudflare Turnstile Dashboard must also allow `localhost` (or Phase 2 mobile verification must be approved). **Physical login cannot complete against live Production until this is approved and configured.** |
| **Admin TOTP MFA & Trusted Devices** | Architecturally Compatible (Unverified on Device) | Same `/api/auth/mfa/verify` and `attendify_td` endpoints are routed; full end-to-end physical phone sign-in awaits Turnstile decision/approval and phone testing. |
| **Website & PWA Preservation** | Verified Unchanged | On Web/PWA (`!Capacitor.isNativePlatform()`), relative `/api/*` paths, `SameSite=Lax` cookies, `vite-plugin-pwa`, and PWA install banners remain intact. |

---

## 6. Website & Codebase Regression Results

- **`npm audit --omit=dev`:** `0` production vulnerabilities.
- **`npm run lint` (`eslint .`):** `0` errors (`10` pre-existing `react-refresh/only-export-components` warnings).
- **`npm test` (`vitest run`):** **14 / 14** test files passed, **86 / 86** tests passed (including `3 / 3` in `tests/native-android-bridge.test.ts`).
- **`npm run build`:** Passed (`api/index.mjs` + TypeScript `tsc -b` + Vite production build + PWA SW `85 entries / 1641.10 KiB`).
- **Physical Device ADB Check (`adb devices -l`):** No USB Android device was attached at verification time (`List of devices attached` empty). Physical device login, live QR camera scanning, GPS geofence accuracy, and native FCM push notifications are **NOT claimed as verified** in Phase 1.

---

## 7. Pending Native Functionality (Planned for Phase 2)

1. Native Capacitor Camera / ML Kit QR scanner (`@capacitor-mlkit/barcode-scanning`) for 5-second PresenceGuard QR codes.
2. Native high-accuracy Geolocation (`@capacitor/geolocation`) + mock-location signal checks.
3. Hardware-backed Android Keystore device binding / biometric unlock.
4. Native Firebase Cloud Messaging (`@capacitor/push-notifications` + `google-services.json`).
5. Approved Production deployment of Turnstile native/WebView policy + Capacitor CORS/cookie backend update.

---

## 8. How to Install & Test on Your Physical Android Phone

### Option A — Install Directly via USB (Recommended for Live Logcat Debugging)
1. On your Android phone, open **Settings -> About phone** and tap **Build number** 7 times to enable **Developer options**.
2. Open **Settings -> System -> Developer options** and turn ON **USB debugging**.
3. Connect the phone to your Windows laptop via USB (Google USB Driver is installed) and tap **Allow USB debugging** on the phone prompt.
4. Verify connection and install the APK from PowerShell:
   ```powershell
   & "C:\Users\parth\AppData\Local\Android\Sdk\platform-tools\adb.exe" devices
   & "C:\Users\parth\AppData\Local\Android\Sdk\platform-tools\adb.exe" install -r "c:\Attendance\android\app\build\outputs\apk\debug\app-debug.apk"
   ```
   *(Or click the green **Run `'app'`** play button inside the opened Android Studio window.)*

### Option B — Manual APK Transfer (No USB Debugging Needed)
1. Copy `c:\Attendance\android\app\build\outputs\apk\debug\app-debug.apk` to your phone (USB file transfer, Google Drive, or Nearby Share).
2. Tap `app-debug.apk` on your phone, allow **Install unknown apps** for your file manager/browser if prompted, and tap **Install**.
3. Launch **Attendify** to verify the native splash screen, adaptive icon, dark/light status bar, offline launch fallback, hardware back button, and suppressed PWA install prompt.
