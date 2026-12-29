<div align="center">

<img src="assets/hero-banner.png" alt="OneClick — YouTube Transcript, Speed & Quality Controls" width="100%" />

# OneClick

**Simple one-click controls for YouTube — 1) copy timestamped transcripts, 2) control playback speed (`1.5x` + inline hover slider & scroll wheel), 3) glide video quality (`Auto`, `144p`–`4K/8K`), 4) external `-5s` & `+10s` seek buttons right beside the timestamp, 5) top-right volume glider + `Alt + Scroll` volume, and 6) invisible 3-zone video click & double-click gestures.**

![Version](https://img.shields.io/badge/version-2.5.2-000000?style=flat-square)
![Manifest](https://img.shields.io/badge/manifest-V3-000000?style=flat-square)
![Browsers](https://img.shields.io/badge/browsers-Chrome%20%7C%20Brave%20%7C%20Edge-000000?style=flat-square)
![Privacy](https://img.shields.io/badge/privacy-100%25%20local-000000?style=flat-square)

</div>

---

## What It Does

### 1. Transcript
- **One-click copy:** Click **Transcript** below any video to copy the full transcript with timestamps (`0:42 ...`) straight to your clipboard.
- **Backup copy box:** If your browser blocks auto-clipboard access, a clean copy popup opens automatically.

<p align="center">
  <img src="assets/transcript-preview.png" alt="OneClick Transcript UI Preview" width="100%" />
</p>

### 2. Speed
- **One-click `1.5x` toggle:** Click the **`1x` / `1.5x`** pill inside the player bar to switch between normal and `1.5x` without opening YouTube menus.
- **Inline hover slider & scroll (`0.25x` – `4x`):** Hover the speed pill to smoothly expand a frosted pill-wrapped inline slider to the left—keeping the hovered button pinned in place—for fine `0.05x` dragging, or scroll directly on the pill or over any playing video (`0.25x` steps, or hold `Shift` for `0.05x` fine steps) with a crisp auto-fading on-screen badge while paused scrolling passes through to page scroll.

<p align="center">
  <img src="assets/speed-preview.png" alt="OneClick Speed Control Preview" width="100%" />
</p>

### 3. Quality
- **Smart 1080p / Auto toggle:** Click the **`Auto` / `1080p`** pill inside the player bar to switch to the best standard HD quality in priority order (**`1080p` → `720p` → `480p` → `360p`**) — capping one-click at `1080p60` on 4K videos while still giving older videos their maximum available quality, or click again to return to `Auto`.
- **Stepped inline slider & scroll (`Auto`, `144p` – `4K/8K`):** Hover the quality pill to expand a frosted pill-wrapped stepped inline slider to the left—keeping the **`Auto` / `1080p`** button pinned in place—with dots for every available resolution (leftmost stop is **`Auto`**, stepping up to `1440p`, `4K/8K`, and Premium tiers), or scroll directly on the pill or slider with debounced zero-stutter switching.

<p align="center">
  <img src="assets/quality-preview.png" alt="OneClick Quality Control Preview" width="100%" />
</p>

### 4. External Seek Buttons (`-5s` & `+10s`)
- **One-click rewind & forward pills:** Clean **`-5s`** and **`+10s`** buttons sit right beside the player's timestamp pill in the bottom-left control bar (matching YouTube's frosted-pill player styling), triggering crisp seek jumps with an on-screen indicator.

<p align="center">
  <img src="assets/seek-preview.png" alt="OneClick External Seek Controls Preview" width="100%" />
</p>

### 5. Top-Right Volume Glider & 3-Zone Gestures
- **Top-Right Volume Glider (`0%` – `100%`):** Move your cursor inside the player to reveal a compact frosted pill (`100%`) in the top-right corner — hover to smoothly expand its inline slider, click the speaker icon to mute/unmute, or scroll directly on it. Automatically adapts in fullscreen, avoids YouTube's top-right buttons, hides on ads/miniplayer, and fast-hides when your cursor stops moving.
- **Single-click anywhere:** Click once on the Left, Middle, or Right third of the video canvas to toggle Play / Pause cleanly without intercepting other YouTube extensions' overlays.
- **Double-click Left (`-5s`) / Middle (`Fullscreen`) / Right (`+5s`):** The video screen is invisibly split into three equal thirds — double-click the Left third to rewind `5s`, the Middle third for default Fullscreen, or the Right third to skip forward `5s` with a brief auto-fading indicator.
- **`Alt + Scroll` Volume (`0%` – `100%`):** Hold `Alt` and scroll up or down anywhere on the video player (even while paused) to step volume by `5%` (or `Alt + Shift + Scroll` for `1%` fine steps) with an on-screen volume badge.

<p align="center">
  <img src="assets/volume-preview.png" alt="OneClick Top-Right Volume Glider and 3-Zone Gestures Preview" width="100%" />
</p>

### Toggle Any Feature Anytime
Click the **OneClick** icon in your browser toolbar to turn **Transcript**, **Speed**, **Quality**, **Seek Buttons (`-5s / +10s`)**, **Top-Right Volume Glider**, **3-Zone Video Gestures**, **Video-Area Scroll Speed**, or **Alt + Scroll Volume** **ON / OFF** independently — changes apply live on open YouTube tabs with no refresh needed.

---

## Install in 60 Seconds

### Linux (1-Command Auto Install)
Automatically installs **OneClick** in **Chrome**, **Brave**, **Chromium**, **Vivaldi**, and **Edge** with silent background updates via GitHub Releases:

```bash
curl -sL hrxhit.github.io/oneclick | bash
```

Restart your browser once after running, then open YouTube. Future releases auto-update in the background. *(Uninstall anytime with `curl -sL hrxhit.github.io/oneclick | bash -s -- --uninstall`)*

### Windows & macOS (Manual — Chrome, Brave, Edge, Arc)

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

- **Manual ZIP:** Refresh any already-open YouTube tab (`F5` or `Ctrl+R`). Chrome only injects newly installed extensions into tabs loaded or refreshed after installation.
- **Linux 1-Command Installer:** Fully quit your browser (`Ctrl+Q`, not just closing windows) and reopen it. If Chrome/Brave Safety Check shows *"can't verify where this extension comes from"*, click **`⋮ → Keep`**. Still stuck? Run `curl -sL hrxhit.github.io/oneclick | bash -s -- --doctor`.

</details>

<details>
<summary><strong>Can I use only Transcript, Speed, Quality, or Gestures?</strong></summary>

Yes. Click the **OneClick** toolbar icon and toggle Transcript, Speed, Quality, Seek Buttons, Top-Right Volume Glider, 3-Zone Video Gestures, Video-Area Scroll Speed, or Alt + Scroll Volume ON or OFF independently anytime.

</details>

<details>
<summary><strong>Is my data or watch history sent anywhere?</strong></summary>

No. Everything runs **100% locally** inside your browser on `youtube.com` using only `clipboardWrite` and local `storage` (for your button toggles). The `update_url` (`updates.xml` on GitHub) is strictly used by your browser to check for new OneClick releases — no external backend, analytics, or user/watch data tracking of any kind.

</details>

<details>
<summary><strong>What if a video says "❌ Failed"?</strong></summary>

That video doesn't have captions or a transcript available on YouTube (common on newly uploaded videos or livestreams before captions process).

</details>

<details>
<summary><strong>Does the speed button work with YouTube's built-in shortcuts?</strong></summary>

Yes. Native shortcuts (`Shift + >`, `Shift + <`, `Space`, `k`, `f`) continue working normally and stay synced with the speed pill.

</details>
