<div align="center">

<img src="assets/hero-banner.png" alt="OneClick — YouTube Transcript, Speed & Quality Controls" width="100%" />

# OneClick

**Simple one-click controls for YouTube — 1) copy timestamped transcripts, 2) control playback speed (`1.5x` + scroll wheel on playing video), 3) scroll video quality (`144p`–`4K/8K` + `Auto`), 4) `Alt + Scroll` volume control, and 5) invisible 3-zone video click & double-click gestures.**

![Version](https://img.shields.io/badge/version-2.4.0-2ba640?style=flat-square)
![Manifest](https://img.shields.io/badge/manifest-V3-065fd4?style=flat-square)
![Browsers](https://img.shields.io/badge/browsers-Chrome%20%7C%20Brave%20%7C%20Edge-1f2328?style=flat-square)
![Privacy](https://img.shields.io/badge/privacy-100%25%20local-6e7681?style=flat-square)

</div>

---

## What It Does

### 1. Transcript
- **One-click copy:** Click **📜 Transcript** below any video to copy the full transcript with timestamps (`0:42 ...`) straight to your clipboard.
- **Backup copy box:** If your browser blocks auto-clipboard access, a clean copy popup opens automatically.

<p align="center">
  <img src="assets/transcript-preview.png" alt="OneClick Transcript UI Preview" width="100%" />
</p>

### 2. Speed
- **One-click `1.5x` toggle:** Click the **`1x` / `1.5x`** pill inside the player bar to switch between normal and `1.5x` without opening YouTube menus.
- **Scroll on playing video (`0.25x` – `4x`):** Scroll up or down over any portion of the video player while it is playing (or directly on the speed pill anytime) to step speed (`0.25x` steps, or hold `Shift` for `0.05x` fine steps) with a crisp auto-fading on-screen badge, while paused scrolling passes through to page scroll. Also hover the speed pill for presets and the fine slider.

<p align="center">
  <img src="assets/speed-preview.png" alt="OneClick Speed Control Preview" width="100%" />
</p>

### 3. Quality
- **Smart 1080p / Auto toggle:** Click the **`Auto` / `1080p`** pill inside the player bar to switch to the best standard HD quality in priority order (**`1080p` → `720p` → `480p` → `360p`**) — capping one-click at `1080p60` on 4K videos while still giving older videos their maximum available quality, or click again to return to `Auto`.
- **Smooth scroll quality (`144p` – `4K/8K`):** Scroll directly on the pill or popover to step quality up/down (including `1440p` and `4K`) with debounced switching, or hover to pick any available resolution, Premium tier, or drag the stepped slider.

<p align="center">
  <img src="assets/quality-preview.png" alt="OneClick Quality Control Preview" width="100%" />
</p>

### 4. Invisible 3-Zone Video Gestures & Volume Scroll
- **Single-click anywhere:** Click once on the Left, Middle, or Right third of the video screen to toggle Play / Pause cleanly.
- **Double-click Left (`-5s`) / Middle (`Fullscreen`) / Right (`+5s`):** The video screen is invisibly split into three equal thirds — double-click the Left third to rewind `5s`, the Middle third for default Fullscreen, or the Right third to skip forward `5s` with a brief auto-fading indicator.
- **`Alt + Scroll` Volume (`0%` – `100%`):** Hold `Alt` and scroll up or down anywhere on the video player (even while paused) to step volume by `5%` (or `Alt + Shift + Scroll` for `1%` fine steps) with an on-screen volume badge.

### Toggle Any Feature Anytime
Click the **OneClick** icon in your browser toolbar to turn **Transcript**, **Speed**, **Quality**, **3-Zone Video Gestures**, **Video-Area Scroll Speed**, or **Alt + Scroll Volume** **ON / OFF** independently — changes apply live on open YouTube tabs with no refresh needed.

---

## Install in 60 Seconds

Works in Chrome, Brave, Edge, and Arc:

<p align="center">
  <img src="assets/setup-preview.png" alt="OneClick 60-Second Setup and Feature Toggles" width="100%" />
</p>

1. Click **Code → Download ZIP** (or run `git clone https://github.com/hrxhit/OneClick.git`).
2. **Unzip** the folder somewhere safe.
3. Open **`chrome://extensions`** (or `brave://extensions` / `edge://extensions`).
4. Turn **ON** **Developer mode** (top-right).
5. Click **Load unpacked** (top-left) and select the folder containing `manifest.json`.
6. Open YouTube and **refresh the tab once** — done!

---

## Quick FAQ

<details>
<summary><strong>The buttons didn't appear right after installing — why?</strong></summary>

Refresh any already-open YouTube tab (`F5` or `Ctrl+R`). Chrome only injects newly installed extensions into tabs loaded or refreshed after installation.

</details>

<details>
<summary><strong>Can I use only Transcript, Speed, Quality, or Gestures?</strong></summary>

Yes. Click the **OneClick** toolbar icon and toggle Transcript, Speed, Quality, 3-Zone Video Gestures, Video-Area Scroll Speed, or Alt + Scroll Volume ON or OFF independently anytime.

</details>

<details>
<summary><strong>Is my data or watch history sent anywhere?</strong></summary>

No. Everything runs **100% locally** inside your browser on `youtube.com` using only `clipboardWrite` and local `storage` (for your button toggles). No external servers, analytics, or tracking.

</details>

<details>
<summary><strong>What if a video says "❌ Failed"?</strong></summary>

That video doesn't have captions or a transcript available on YouTube (common on newly uploaded videos or livestreams before captions process).

</details>

<details>
<summary><strong>Does the speed button work with YouTube's built-in shortcuts?</strong></summary>

Yes. Native shortcuts (`Shift + >`, `Shift + <`, `Space`, `k`, `f`) continue working normally and stay synced with the speed pill.

</details>
