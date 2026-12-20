# Family Phone

A Wi-Fi-only "phone" for family devices without a SIM card. Native Android shell (Kotlin, Telecom
integration) around a bundled WebView UI (keypad, recents, contacts, chat, answering machine).
Calls, voicemail and file sharing are WebRTC peer-to-peer; Firebase carries only signaling,
presence and a short-lived message mailbox.

**No Android Studio and no local build.** GitHub Actions compiles the APK.

## 1. Build the APK (GitHub Actions)

1. Create a GitHub repository and push this folder to it (branch `main`).
2. Open the **Actions** tab. The *Build APK* workflow runs on every push (or press **Run workflow**).
3. When it finishes, open the run and download the artifact **FamilyPhone-debug-apk**.
4. Unzip, copy `app-debug.apk` to each phone and install it (allow "install unknown apps").

The APK is signed with the committed `keystore/family-debug.keystore`, so a new build installs
over the old one without uninstalling. It is a debug key: fine for family sideloading, not for
publishing to Play.

## 2. Firebase setup (one time, about 3 minutes)

Project `web-rtc-4482c` (config is already in `assets/js/core.js`).

1. **Authentication > Sign-in method > Anonymous > Enable.** The app signs in anonymously so the
   security rules can tell users apart (number ownership, private mailboxes). Without this the app
   shows "Enable Anonymous sign-in…".
2. **Realtime Database > Rules:** paste `firebase/database.rules.json` and **Publish**.
3. **Firestore Database > Rules:** paste `firebase/firestore.rules` and **Publish**
   (the app does not use Firestore; the rules lock it down).
4. Nothing to enable for Storage: files never touch Firebase Storage.

### What Firebase stores
| Path | Contents | Lifetime |
|---|---|---|
| `users/{number}` | uid, display name, online flag, lastSeen | until the user releases the number |
| `mailbox/{number}/{id}` | one undelivered text message | deleted by the receiver right after it is saved locally |
| `signals/{number}/{id}` | one WebRTC offer/answer/ICE/bye | deleted by the receiver immediately on receipt |

Contacts, recents, chats, greeting, voicemail and received files live only in the phone's IndexedDB.

### Number collisions
The first claimant of a 10-digit number owns it (a transaction plus a rule bound to their Firebase
uid). A newer claimant is refused and must pick another number. If the owner has been offline for
30 days the number can be re-claimed. Reinstalling or clearing app data gives a new anonymous
uid, so the old number stays reserved for 30 days unless the owner used **Release number** first.

## 3. Default phone app: what works and what does not

| | Wi-Fi / WebRTC call between family numbers | Carrier (SIM) call |
|---|---|---|
| Works on a device with no SIM | **Yes** | No. Android has no carrier to dial. |
| Registered with Telecom | Yes, as a *self-managed* call (`VoipConnectionService`) | Handled by `PhoneInCallService` |
| Incoming UI | This app's own full-screen call screen + call notification | This app's call screen (once it is the default phone app) |
| Needs "default phone app" role | **No.** It rings even if you never set the role. | Yes, to be the dialer that receives them |
| Placed from the stock dialer / contacts | No: only 10-digit family numbers typed in this app | Yes, once default |

Things Android does **not** allow, so this app does not pretend to:
* A third-party app cannot make its Wi-Fi calls appear inside the *stock* dialer's call screen.
  Android hides self-managed calls from other apps on purpose.
* Virtual numbers cannot reach the carrier network, and carrier numbers cannot reach virtual ones.
* Once Family Phone is the default phone app, `tel:` links and the Phone shortcut open it. The
  keypad passes non-family numbers to the carrier only when the phone really has a SIM.

Setting it as default: *Menu (⋮) > Default phone app & background > Make Family Phone the
default phone app*. This opens Android's own role dialog (`RoleManager.ROLE_DIALER`, or the
"Default phone app" chooser on Android 8-9).

## 4. Background listening (foreground service) and battery trade-offs

* `ListenerService` is a foreground service with a persistent notification. It keeps the process,
  and therefore the WebView that owns the Firebase connection, alive with the screen off, so calls
  ring without Firebase push notifications (there is no FCM in this design).
* While a call is up the service is promoted to `phoneCall|microphone`, so the microphone keeps
  working in the background. `AudioHelper` requests transient audio focus and sets
  `MODE_IN_COMMUNICATION`, so music pauses and volume keys control call volume.
* **Max reliability** (default on) also holds a partial wake lock and a Wi-Fi lock. This is the
  most dependable setting and the most battery hungry. Turn it off for a phone that charges
  overnight anyway, or leave it on for a wall-mounted tablet.
* Android Doze can still delay network traffic on an idle, unplugged phone. Choose
  **Allow unrestricted battery use** in the phone sheet.
* Xiaomi/MIUI, Huawei, OnePlus, Oppo, Vivo and Samsung "sleeping apps" kill foreground services
  more aggressively. Also set the app to "No restrictions"/"Autostart" in their battery settings.
  See <https://dontkillmyapp.com>.
* On Android 14+ the full-screen call screen over the lock screen needs a one-time permission
  ("Allow full-screen call screen" button).
* Without a sound-capable heads-up, you only get the heads-up notification if the full-screen
  permission is off. It still rings.

## 5. Answering machine and voicemail

* **Greeting:** record your voice (stored as a local audio file) or type text. Text is converted by
  Android's own text-to-speech engine to a WAV file on the phone.
* **Unanswered or declined:** after the ring timeout (default 25 s) or when you tap Decline, the
  app answers the pending PeerConnection itself, plays the greeting into an outgoing
  `MediaStreamDestination` audio track, then a beep. The caller just sees a connected call.
* **Voicemail:** the caller's incoming audio track is recorded with `MediaRecorder` into a local
  file in IndexedDB (up to 90 s by default). Nothing is uploaded. It appears under Recents >
  Voicemail, where you can play, save, call back or delete.
* The callee phone must be online (the app running with the listener service) for the machine to
  answer. If it is offline the caller sees "offline" and can send a text instead.

## 6. Project layout

```
.github/workflows/build-apk.yml   CI build, accepts SDK licenses, uploads the APK
app/build.gradle                  AGP 8.5 / Kotlin 1.9.24, stdlib duplicate-class fix
app/src/main/java/.../            Kotlin shell
  VoipConnectionService.kt        self-managed Telecom ConnectionService (Wi-Fi calls)
  PhoneInCallService.kt           InCallService for the default-phone-app role
  CallActivity.kt                 native incoming/active call UI (lock-screen capable)
  ListenerService.kt              foreground service + optional wake/Wi-Fi locks
  CallController.kt, CallRegistry.kt, Notifs.kt, Ringer.kt, AudioHelper.kt
  WebHost.kt, NativeBridge.kt     one app-wide WebView + JS bridge (TTS, role, save file…)
  MainActivity.kt                 role request, tel:/DIAL handling, permissions
app/src/main/assets/              index.html, css, js (db, core, rtc, app), bundled Firebase SDK
firebase/                         database.rules.json, firestore.rules
keystore/family-debug.keystore    stable debug signing key
```

The Kotlin stdlib conflict is avoided by pinning `kotlin-stdlib` 1.9.24 via the Kotlin BOM and
redirecting any transitive `kotlin-stdlib-jdk7/jdk8/common` request to it
(`configurations.configureEach { resolutionStrategy.eachDependency … }` in `app/build.gradle`).

## 7. Known limits and honest caveats

* **Not yet run on a device.** The code was written and statically checked but not compiled or
  tested in this environment. Expect to fix small things on the first CI run or first install.
  If Actions fails, open the failed step's log and send it back.
* **Security:** the Firebase config is public inside the APK, and anonymous auth is open to anyone
  who extracts it. The rules stop impersonation, number theft, reading other people's mailbox or
  signaling, and oversized writes, but any app user can list the directory (names + numbers) and
  anyone could create junk accounts. For stronger protection turn on Firebase **App Check**, or
  add a shared family code. The 10-digit number is not a password.
* **Calls need a route between devices.** Free STUN works for most home Wi-Fi pairs. Strict NAT or
  carrier hotspots may need a TURN server (Settings > Optional TURN relay).
* One call at a time. A second incoming call is answered with "busy" and logged as missed.
* Files: contacts only, both phones online, 100 MB limit, kept in memory while transferring.
* Messages to an offline person wait in their Firebase mailbox until their phone connects; there
  is no automatic expiry.
