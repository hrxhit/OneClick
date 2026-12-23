// content.js — Runs in ISOLATED world (handles UI injection + synchronous-gesture clipboard copy)
(() => {
  "use strict";

  const BUTTON_ID = "my-yt-transcript-button";
  const PANEL_ID = "my-yt-transcript-panel";
  const SETTINGS_DEFAULTS = {
    showTranscriptButton: true,
    showSpeedControl: true,
    showQualityControl: true,
    enableVideoZoneGestures: true,
    enableVideoScrollSpeed: true,
    enableVideoScrollVolume: true,
  };
  let featureSettings = { ...SETTINGS_DEFAULTS };
  let settingsLoaded = false;
  let reqCounter = 0;
  let isBusy = false;
  let resetTimer = null;

  function getVideoId() {
    const u = new URL(window.location.href);
    if (u.searchParams.get("v")) return u.searchParams.get("v");
    const m = u.pathname.match(/^\/(?:live|shorts|embed)\/([A-Za-z0-9_-]{6,})/);
    return m ? m[1] : null;
  }

  function isWatchPage() {
    return (
      window.location.pathname.startsWith("/watch") ||
      window.location.pathname.startsWith("/live/")
    );
  }

  function isPlayerPage() {
    return isWatchPage() || window.location.pathname.startsWith("/embed/");
  }

  // =========================================================
  // 1. FETCH TRANSCRIPT VIA MAIN WORLD BRIDGE
  // =========================================================
  function fetchTranscriptFromMainWorld(videoId) {
    return new Promise((resolve, reject) => {
      const requestId = `req_${Date.now()}_${++reqCounter}`;
      let done = false;

      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        window.removeEventListener("YT_TRANSCRIPT_RESULT", onResult);
        reject(new Error("Transcript request timed out."));
      }, 15000);

      function onResult(e) {
        let data;
        try {
          data = JSON.parse(e.detail);
        } catch {
          return;
        }
        if (!data || data.requestId !== requestId) return;
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener("YT_TRANSCRIPT_RESULT", onResult);

        if (data.ok && data.text) {
          console.log(`[YT Transcript] Fetched ${data.text.length} chars via ${data.source}`);
          resolve(data.text);
        } else {
          reject(new Error(data.error || "Transcript unavailable."));
        }
      }

      window.addEventListener("YT_TRANSCRIPT_RESULT", onResult);
      window.dispatchEvent(
        new CustomEvent("YT_TRANSCRIPT_GET", {
          detail: { requestId, videoId },
        })
      );
    });
  }

  // =========================================================
  // 2. CLIPBOARD HELPERS (SYNCHRONOUS + ASYNC FALLBACKS)
  // =========================================================
  function execCommandCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText =
      "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;";
    document.body.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }

  async function fallbackCopyText(text) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        console.warn("[YT Transcript] writeText fallback failed:", e);
      }
    }
    try {
      if (execCommandCopy(text)) return true;
    } catch (e) {
      console.warn("[YT Transcript] execCommand fallback failed:", e);
    }
    return false;
  }

  // =========================================================
  // 3. FALLBACK MODAL PANEL (ONLY IF CLIPBOARD API BLOCKED)
  // =========================================================
  function showFallbackPanel(text) {
    const existing = document.getElementById(PANEL_ID);
    if (existing) existing.remove();

    const dark = document.documentElement.hasAttribute("dark");
    const overlay = document.createElement("div");
    overlay.id = PANEL_ID;
    if (dark) overlay.classList.add("yt-transcript-dark");

    const box = document.createElement("div");
    box.className = "my-yt-transcript-box";

    const header = document.createElement("div");
    header.className = "my-yt-transcript-header";

    const title = document.createElement("span");
    title.textContent = "Transcript";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.addEventListener("click", () => overlay.remove());

    header.append(title, closeBtn);

    const ta = document.createElement("textarea");
    ta.id = "my-yt-transcript-text";
    ta.readOnly = true;
    ta.value = text;

    const copyBtn = document.createElement("button");
    copyBtn.id = "my-yt-copy";
    copyBtn.type = "button";
    copyBtn.textContent = "Copy Transcript";
    copyBtn.addEventListener("click", async () => {
      // Synchronous inside this click handler -> always works even on strict Wayland
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          copied = true;
        }
      } catch {}
      if (!copied) copied = execCommandCopy(text);

      if (copied) {
        copyBtn.textContent = "✓ Copied!";
        toast("✓ Transcript copied! (" + text.length + " chars)");
        setTimeout(() => overlay.remove(), 600);
      } else {
        ta.focus();
        ta.select();
        toast("Press Ctrl+C to copy", true);
      }
    });

    overlay.addEventListener("click", (ev) => {
      if (ev.target === overlay) overlay.remove();
    });

    box.append(header, ta, copyBtn);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    ta.focus();
    ta.select();
  }

  // =========================================================
  // 4. TOAST NOTIFICATION
  // =========================================================
  function toast(msg, isError = false) {
    const old = document.getElementById("yt-transcript-toast");
    if (old) old.remove();

    const el = document.createElement("div");
    el.id = "yt-transcript-toast";
    el.textContent = msg;
    el.style.cssText = `
      position:fixed; bottom:24px; left:50%; transform:translateX(-50%);
      background:${isError ? "#c00" : "#2ba640"}; color:#fff;
      padding:10px 24px; border-radius:8px; font-size:14px; font-weight:500;
      z-index:9999999; box-shadow:0 4px 12px rgba(0,0,0,0.3);
      transition:opacity 0.3s; font-family:Roboto, Arial, sans-serif;
    `;
    document.body.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      setTimeout(() => el.remove(), 300);
    }, 3000);
  }

  // =========================================================
  // 5. BUTTON STATE HELPERS
  // =========================================================
  function applyDefaultButtonStyle(btn) {
    const dark = document.documentElement.hasAttribute("dark");
    btn.style.cssText = `
      border:1px solid ${dark ? "rgba(255,255,255,0.2)" : "rgba(0,0,0,0.1)"};
      border-radius:18px; padding:0 14px; height:36px; margin-right:8px;
      cursor:pointer; font-size:14px; font-weight:500;
      background:${dark ? "#272727" : "#f2f2f2"};
      color:${dark ? "#fff" : "#0f0f0f"};
      white-space:nowrap; display:inline-flex; align-items:center;
      justify-content:center; flex-shrink:0;
      transition:background 0.2s, color 0.2s;
    `;
  }

  function resetBtn(btn) {
    if (!btn) return;
    btn.textContent = "📜 Transcript";
    btn.disabled = false;
    applyDefaultButtonStyle(btn);
  }

  // =========================================================
  // 6. MAIN CLICK HANDLER
  // =========================================================
  async function handleClick(e) {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }

    const btn = document.getElementById(BUTTON_ID);
    if (!btn || isBusy) return;

    const videoId = getVideoId();
    if (!videoId) {
      toast("Video ID nahi mila.", true);
      return;
    }

    isBusy = true;
    clearTimeout(resetTimer);

    // Kick off transcript fetch synchronously inside the click handler
    const transcriptPromise = fetchTranscriptFromMainWorld(videoId);

    // CRITICAL FOR BRAVE / LINUX WAYLAND:
    // Initiate navigator.clipboard.write() synchronously during the click event
    // with a Promise<Blob> so Ozone/Wayland preserves user activation across async fetch!
    let syncClipboardPromise = null;
    if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
      try {
        const blobPromise = transcriptPromise.then(
          (text) => new Blob([text], { type: "text/plain" })
        );
        syncClipboardPromise = navigator.clipboard.write([
          new ClipboardItem({ "text/plain": blobPromise }),
        ]);
      } catch (clipErr) {
        console.warn("[YT Transcript] Sync ClipboardItem init failed:", clipErr);
        syncClipboardPromise = null;
      }
    }

    btn.textContent = "⏳ Fetching...";
    btn.disabled = true;

    try {
      const text = await transcriptPromise;
      btn.textContent = "⏳ Copying...";

      let copied = false;
      if (syncClipboardPromise) {
        try {
          await syncClipboardPromise;
          copied = true;
        } catch (clipErr) {
          console.warn("[YT Transcript] Sync ClipboardItem write rejected:", clipErr);
        }
      }

      if (!copied) {
        copied = await fallbackCopyText(text);
      }

      if (copied) {
        btn.textContent = "✓ Copied!";
        btn.style.background = "#2ba640";
        btn.style.color = "#fff";
        toast("✓ Transcript copied! (" + text.length + " chars)");
      } else {
        btn.textContent = "📄 Opened";
        showFallbackPanel(text);
        toast("Click 'Copy Transcript' to copy", true);
      }

      resetTimer = setTimeout(() => resetBtn(btn), 2000);
    } catch (err) {
      console.error("[YT Transcript]", err);
      // Prevent unhandled rejection warning on syncClipboardPromise if transcriptPromise rejected
      if (syncClipboardPromise) syncClipboardPromise.catch(() => {});

      btn.textContent = "❌ Failed";
      btn.style.background = "#c00";
      btn.style.color = "#fff";
      toast(err?.message || "Failed to fetch transcript.", true);
      resetTimer = setTimeout(() => resetBtn(btn), 2500);
    } finally {
      isBusy = false;
    }
  }

  // =========================================================
  // 7. BUTTON INJECTION (VISIBLE TARGET ONLY)
  // =========================================================
  function isVisibleElement(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  }

  function findVisibleTarget() {
    const selectors = [
      "ytd-watch-metadata #top-level-buttons-computed",
      "#actions #top-level-buttons-computed",
      "#top-level-buttons-computed",
      "ytd-watch-metadata #actions-inner",
      "#owner",
    ];
    for (const sel of selectors) {
      const candidates = document.querySelectorAll(sel);
      for (const el of candidates) {
        if (isVisibleElement(el)) return el;
      }
    }
    return null;
  }

  function removeTranscriptButton() {
    clearTimeout(resetTimer);
    resetTimer = null;
    isBusy = false;
    document.getElementById(BUTTON_ID)?.remove();
  }

  function injectButton() {
    if (!featureSettings.showTranscriptButton || !isWatchPage()) {
      removeTranscriptButton();
      return;
    }

    const target = findVisibleTarget();
    if (!target) return;

    const existing = document.getElementById(BUTTON_ID);
    if (existing && isBusy) return;
    if (existing && existing.parentElement === target && isVisibleElement(existing)) {
      return;
    }

    if (existing) existing.remove();

    const btn = document.createElement("button");
    btn.id = BUTTON_ID;
    btn.type = "button";
    btn.textContent = "📜 Transcript";
    applyDefaultButtonStyle(btn);
    btn.addEventListener("click", handleClick);
    target.prepend(btn);
  }

  // =========================================================
  // 8. SHARED PLAYER INLINE CONTROL HELPERS
  // =========================================================
  const SPEED_CONTROL_ID = "my-yt-speed-control";
  const SPEED_BTN_ID = "my-yt-speed-btn";
  const SPEED_SLIDER_ID = "my-yt-speed-slider";
  const QUALITY_CONTROL_ID = "my-yt-quality-control";
  const QUALITY_BTN_ID = "my-yt-quality-btn";
  const QUALITY_SLIDER_ID = "my-yt-quality-slider";

  function getMoviePlayer() {
    return document.getElementById("movie_player");
  }

  function getPlayerVideo(player) {
    if (!player) return null;
    return player.querySelector("video.html5-main-video") || player.querySelector("video");
  }

  function isPlayerVideoPlaying(player) {
    const video = getPlayerVideo(player);
    return Boolean(video && !video.paused && !video.ended);
  }

  function findPlayerControlsMountTarget(player) {
    const rightControls = player?.querySelector(".ytp-right-controls");
    if (!rightControls) return null;
    const rect = rightControls.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (getComputedStyle(rightControls).display === "none") return null;

    const leftGroup = rightControls.querySelector(":scope > .ytp-right-controls-left");
    if (leftGroup && getComputedStyle(leftGroup).display !== "none") {
      return leftGroup;
    }
    return rightControls;
  }

  function stopPropagationFor(el, events) {
    for (const evt of events) {
      el.addEventListener(evt, (e) => e.stopPropagation());
    }
  }

  function normalizeWheelDelta(e) {
    let dy = e.deltaY;
    if (e.shiftKey && !dy && e.deltaX) {
      // Chromium often maps Shift+Wheel to deltaX; keep fine-step scroll working cleanly.
      dy = e.deltaX;
    }
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= 120;
    return dy;
  }

  function createWheelStepAccumulator(threshold, resetMs = 220) {
    let accum = 0;
    let resetTimer = null;

    return {
      reset() {
        if (resetTimer !== null) {
          clearTimeout(resetTimer);
          resetTimer = null;
        }
        accum = 0;
      },
      feed(e, precomputedDy = normalizeWheelDelta(e)) {
        const dy = precomputedDy;
        if (!dy) return 0;

        if (dy * accum < 0) accum = 0;
        accum += dy;

        if (Math.abs(accum) >= threshold) {
          if (resetTimer !== null) {
            clearTimeout(resetTimer);
            resetTimer = null;
          }
          const dir = accum < 0 ? 1 : -1;
          accum = 0;
          return dir;
        }

        if (resetTimer !== null) clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          resetTimer = null;
          accum = 0;
        }, resetMs);
        return 0;
      },
    };
  }

  function createSvgIcon(viewBox, paths, { fill = "none", stroke = "none", strokeWidth = 2 } = {}) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", fill);
    if (stroke !== "none") {
      svg.setAttribute("stroke", stroke);
      svg.setAttribute("stroke-width", String(strokeWidth));
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
    }
    for (const d of paths) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    }
    return svg;
  }

  function createInlineControlController({
    controlId,
    isDragging,
    onBeforeOpen,
    onOpenSync,
  }) {
    let closeTimer = null;
    let hoverControl = false;

    function cancelTimers() {
      clearTimeout(closeTimer);
      closeTimer = null;
    }

    function close() {
      cancelTimers();
      document.getElementById(controlId)?.classList.remove("is-open");
    }

    function scheduleClose(delayMs = 180) {
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => {
        if (hoverControl || isDragging()) return;
        close();
      }, delayMs);
    }

    function openNow(autoHideMs = 0) {
      cancelTimers();
      onBeforeOpen?.();

      const control = document.getElementById(controlId);
      if (!control) return;

      control.classList.add("is-open");
      onOpenSync?.();

      if (autoHideMs > 0 && !hoverControl && !isDragging()) {
        scheduleClose(autoHideMs);
      }
    }

    function resetState() {
      close();
      hoverControl = false;
    }

    function bindHover(control) {
      control.addEventListener("mouseenter", () => {
        hoverControl = true;
        cancelTimers();
        onBeforeOpen?.();
        onOpenSync?.();
      });
      control.addEventListener("mouseleave", () => {
        hoverControl = false;
        if (document.getElementById(controlId)?.classList.contains("is-open")) {
          scheduleClose(160);
        }
      });
    }

    return {
      close,
      openNow,
      scheduleClose,
      resetState,
      bindHover,
      isBusy: () => hoverControl || isDragging(),
      setHoverControl: (v) => {
        hoverControl = v;
      },
    };
  }

  function createInlineSliderControl({
    controlId,
    btnId,
    pillClass,
    initialPillText,
    sliderId,
    sliderClass,
    sliderAriaLabel,
    min,
    max,
    step,
    value,
    controller,
    onPillClick,
    onStartDrag,
    onSliderInput,
    onSliderChange,
    onWheel,
  }) {
    const control = document.createElement("div");
    control.id = controlId;
    control.className = "my-yt-inline-control";

    const btn = document.createElement("button");
    btn.id = btnId;
    btn.type = "button";
    btn.className = "my-yt-inline-btn";

    const pill = document.createElement("span");
    pill.className = pillClass;
    pill.textContent = initialPillText;
    btn.appendChild(pill);

    stopPropagationFor(btn, ["mousedown", "pointerdown", "dblclick"]);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onPillClick(e, btn);
      if (e.detail > 0) btn.blur();
    });

    const panel = document.createElement("div");
    panel.className = "my-yt-inline-panel";
    stopPropagationFor(panel, ["click", "mousedown", "pointerdown", "dblclick"]);

    const panelInner = document.createElement("div");
    panelInner.className = "my-yt-inline-panel-inner";

    const slider = document.createElement("input");
    slider.id = sliderId;
    slider.type = "range";
    slider.className = `my-yt-inline-slider ${sliderClass}`;
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(value);
    slider.setAttribute("aria-label", sliderAriaLabel);

    const startDrag = () => {
      onStartDrag();
      controller.openNow();
    };
    slider.addEventListener("pointerdown", startDrag);
    slider.addEventListener("mousedown", startDrag);
    slider.addEventListener("input", () => onSliderInput(slider));
    slider.addEventListener("change", () => {
      onSliderChange?.(slider);
      slider.blur();
    });

    panelInner.appendChild(slider);
    panel.appendChild(panelInner);
    control.append(btn, panel);

    controller.bindHover(control);
    control.addEventListener("wheel", onWheel, { passive: false });

    return control;
  }

  // =========================================================
  // 9. PLAYER SPEED INLINE CONTROL
  // =========================================================
  const SPEED_DEFAULT = 1;
  const SPEED_TOGGLE = 1.5;
  const SPEED_MIN = 0.25;
  const SPEED_MAX = 4;
  const SPEED_STEP = 0.25;
  const SPEED_FINE_STEP = 0.05;
  const SPEED_WHEEL_THRESHOLD = 50;

  let boundVideo = null;
  let lastRenderedSpeed = null;
  const speedPillWheel = createWheelStepAccumulator(SPEED_WHEEL_THRESHOLD);
  let isDraggingSpeedSlider = false;

  const speedControl = createInlineControlController({
    controlId: SPEED_CONTROL_ID,
    isDragging: () => isDraggingSpeedSlider,
    onBeforeOpen: () => qualityControl?.close(),
    onOpenSync: () => updateSpeedUI(getCurrentSpeed()),
  });

  function clampSpeed(rate) {
    const num = Number(rate);
    if (!Number.isFinite(num)) return SPEED_DEFAULT;
    const clamped = Math.min(SPEED_MAX, Math.max(SPEED_MIN, num));
    return Math.round(clamped * 100) / 100;
  }

  function formatSpeed(rate) {
    return `${clampSpeed(rate)}x`;
  }

  function stepSpeedValue(current, dir, fine = false) {
    const cur = clampSpeed(current);
    if (fine) {
      return clampSpeed(cur + dir * SPEED_FINE_STEP);
    }
    const gridIndex = cur / SPEED_STEP;
    const nextStep =
      dir > 0
        ? Math.floor(gridIndex + 1e-6 + 1) * SPEED_STEP
        : Math.ceil(gridIndex - 1e-6 - 1) * SPEED_STEP;
    return clampSpeed(nextStep);
  }

  function getCurrentSpeed() {
    const video = boundVideo?.isConnected ? boundVideo : getPlayerVideo(getMoviePlayer());
    return video ? clampSpeed(video.playbackRate) : SPEED_DEFAULT;
  }

  function updateSpeedUI(rate = getCurrentSpeed()) {
    const speed = clampSpeed(rate);
    lastRenderedSpeed = speed;

    const label = formatSpeed(speed);
    const isCustom = Math.abs(speed - SPEED_DEFAULT) > 0.005;

    const btn = document.getElementById(SPEED_BTN_ID);
    if (btn) {
      const pill = btn.querySelector(".my-yt-speed-pill");
      if (pill) pill.textContent = label;
      btn.classList.toggle("is-active", isCustom);
      btn.setAttribute(
        "aria-label",
        `Playback speed ${label}. Click to toggle 1.5x, hover or scroll to adjust.`
      );
    }

    const slider = document.getElementById(SPEED_SLIDER_ID);
    if (slider) {
      if (Math.abs(Number(slider.value) - speed) > 0.001) {
        slider.value = String(speed);
      }
      const pct = Math.max(
        0,
        Math.min(100, ((speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN)) * 100)
      );
      slider.style.setProperty("--my-yt-slider-pct", `${pct.toFixed(2)}%`);
    }
  }

  function applyPlaybackRate(rate) {
    const speed = clampSpeed(rate);
    const video = boundVideo?.isConnected ? boundVideo : getPlayerVideo(getMoviePlayer());
    if (video && Math.abs(video.playbackRate - speed) > 0.001) {
      video.playbackRate = speed;
    }
    window.dispatchEvent(new CustomEvent("YT_SPEED_SET", { detail: { rate: speed } }));
    updateSpeedUI(speed);
  }

  function handleSpeedWheel(e, fineOverride = false) {
    e.preventDefault();
    e.stopPropagation();

    const dir = speedPillWheel.feed(e);
    if (dir !== 0) {
      const next = stepSpeedValue(getCurrentSpeed(), dir, fineOverride || e.shiftKey);
      applyPlaybackRate(next);
    }

    speedControl.openNow(1200);
  }

  function createSpeedControl() {
    const initialSpeed = getCurrentSpeed();
    return createInlineSliderControl({
      controlId: SPEED_CONTROL_ID,
      btnId: SPEED_BTN_ID,
      pillClass: "my-yt-speed-pill",
      initialPillText: formatSpeed(initialSpeed),
      sliderId: SPEED_SLIDER_ID,
      sliderClass: "my-yt-speed-slider",
      sliderAriaLabel: "Playback speed",
      min: SPEED_MIN,
      max: SPEED_MAX,
      step: SPEED_FINE_STEP,
      value: initialSpeed,
      controller: speedControl,
      onPillClick: () => {
        const next =
          Math.abs(getCurrentSpeed() - SPEED_TOGGLE) < 0.01 ? SPEED_DEFAULT : SPEED_TOGGLE;
        applyPlaybackRate(next);
      },
      onStartDrag: () => {
        isDraggingSpeedSlider = true;
      },
      onSliderInput: (slider) => {
        applyPlaybackRate(Number(slider.value));
      },
      onWheel: (e) =>
        handleSpeedWheel(e, e.target?.id === SPEED_SLIDER_ID),
    });
  }

  function onVideoRateChange() {
    updateSpeedUI();
  }

  function onVideoMediaLoaded() {
    if (featureSettings.showQualityControl && isPlayerPage()) {
      requestQualityState();
    }
  }

  function bindPlayerVideo(player) {
    const video = getPlayerVideo(player);
    if (!video || video === boundVideo) return;

    if (boundVideo) {
      boundVideo.removeEventListener("ratechange", onVideoRateChange);
      boundVideo.removeEventListener("loadedmetadata", onVideoMediaLoaded);
    }
    boundVideo = video;
    boundVideo.addEventListener("ratechange", onVideoRateChange);
    boundVideo.addEventListener("loadedmetadata", onVideoMediaLoaded);
    updateSpeedUI(video.playbackRate);
  }

  function removeSpeedControl() {
    speedControl.resetState();
    speedPillWheel.reset();
    isDraggingSpeedSlider = false;
    lastRenderedSpeed = null;
    document.getElementById(SPEED_CONTROL_ID)?.remove();
    if (boundVideo) {
      boundVideo.removeEventListener("ratechange", onVideoRateChange);
      boundVideo.removeEventListener("loadedmetadata", onVideoMediaLoaded);
      boundVideo = null;
    }
  }

  function ensureSpeedControl() {
    if (!featureSettings.showSpeedControl || !isPlayerPage()) {
      removeSpeedControl();
      return;
    }

    const player = getMoviePlayer();
    if (!player) return;

    bindPlayerVideo(player);

    const mountTarget = findPlayerControlsMountTarget(player);
    if (!mountTarget) return;

    const existingControl = document.getElementById(SPEED_CONTROL_ID);
    let mounted = false;

    if (!existingControl || existingControl.parentElement !== mountTarget) {
      if (existingControl) existingControl.remove();
      speedControl.setHoverControl(false);
      isDraggingSpeedSlider = false;
      mountTarget.prepend(createSpeedControl());
      mounted = true;
    }

    if (player.classList.contains("ytp-autohide") && !speedControl.isBusy()) {
      speedControl.close();
    }

    const currentSpeed = getCurrentSpeed();
    if (mounted || lastRenderedSpeed !== currentSpeed) {
      updateSpeedUI(currentSpeed);
    }
  }

  // =========================================================
  // 10. PLAYER QUALITY INLINE CONTROL
  // =========================================================
  const QUALITY_WHEEL_THRESHOLD = 45;
  const QUALITY_COMMIT_DEBOUNCE_MS = 140;
  const QUALITY_OPTIMISTIC_TTL_MS = 1800;
  const QUALITY_CLICK_PRIORITY_HEIGHTS = [1080, 720, 480, 360];

  let qualityState = {
    videoId: "",
    isAd: false,
    preferred: "auto",
    playback: "",
    playbackLabel: "",
    supportsAuto: true,
    options: [],
  };
  let optimisticQuality = null;
  let qualityCommitTimer = null;
  let pendingCommitPayload = null;
  const qualityPillWheel = createWheelStepAccumulator(QUALITY_WHEEL_THRESHOLD);
  let isDraggingQualitySlider = false;
  let lastRenderedQualitySelectionKey = "";
  let lastQualityRequestMs = 0;

  const qualityControl = createInlineControlController({
    controlId: QUALITY_CONTROL_ID,
    isDragging: () => isDraggingQualitySlider,
    onBeforeOpen: () => speedControl?.close(),
    onOpenSync: () => {
      requestQualityState();
      updateQualityUI();
    },
  });

  function requestQualityState(force = false) {
    const now = Date.now();
    if (!force && now - lastQualityRequestMs < 150) return;
    lastQualityRequestMs = now;
    window.dispatchEvent(new CustomEvent("YT_QUALITY_GET"));
  }

  function clearPendingQualityCommit() {
    clearTimeout(qualityCommitTimer);
    qualityCommitTimer = null;
    pendingCommitPayload = null;
  }

  function formatCompactPillLabel(opt) {
    if (!opt) return "Auto";
    const base = String(opt.label || opt.quality || "").replace(/\s+/g, "");
    return opt.isPremium && !base.endsWith("+") ? `${base}+` : base;
  }

  function formatShortResolution(quality, label) {
    if (label) return String(label).replace(/\s+Premium\b/i, "+").trim();
    const map = {
      highres: "4320p",
      hd2880: "2880p",
      hd2160: "2160p",
      hd1440: "1440p",
      hd1080: "1080p",
      hd720: "720p",
      large: "480p",
      medium: "360p",
      small: "240p",
      tiny: "144p",
      light: "144p",
    };
    return map[String(quality || "")] || "";
  }

  function getActiveOptimisticQuality() {
    if (!optimisticQuality) return null;
    if (Date.now() > optimisticQuality.expiresAt) {
      optimisticQuality = null;
      return null;
    }
    const curVid = qualityState.videoId || getVideoId() || "";
    if (optimisticQuality.videoId && curVid && optimisticQuality.videoId !== curVid) {
      optimisticQuality = null;
      return null;
    }
    return optimisticQuality;
  }

  function findOptionIndex(options, quality, rawLabel = "") {
    if (!Array.isArray(options) || options.length === 0 || !quality || quality === "auto") {
      return -1;
    }
    if (rawLabel) {
      const exactIdx = options.findIndex(
        (o) => o.quality === quality && o.rawLabel === rawLabel
      );
      if (exactIdx !== -1) return exactIdx;
    }
    const qIdx = options.findIndex((o) => o.quality === quality);
    if (qIdx !== -1) return qIdx;

    const targetMatch = String(rawLabel || quality).match(/\d+/);
    if (targetMatch) {
      const targetHeight = Number(targetMatch[0]);
      let bestIdx = 0;
      let bestDiff = Infinity;
      options.forEach((o, idx) => {
        const diff = Math.abs((o.height || 0) - targetHeight);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = idx;
        }
      });
      return bestIdx;
    }
    return -1;
  }

  function findDefaultClickQualityIndex(options) {
    if (!Array.isArray(options) || options.length === 0) return -1;
    for (const targetHeight of QUALITY_CLICK_PRIORITY_HEIGHTS) {
      const idx = options.findIndex((o) => o.height === targetHeight);
      if (idx !== -1) return idx;
    }
    const cappedIdx = options.findIndex((o) => (o.height || 0) <= 1080);
    return cappedIdx !== -1 ? cappedIdx : 0;
  }

  function getEffectiveQualityView() {
    const options = qualityState.options || [];
    const opti = getActiveOptimisticQuality();

    if (opti) {
      if (opti.quality === "auto") {
        return {
          mode: "auto",
          optionIndex: -1,
          option: null,
          anchorIndex: findOptionIndex(
            options,
            qualityState.playback,
            qualityState.playbackLabel
          ),
        };
      }
      const idx = findOptionIndex(options, opti.quality, opti.rawLabel);
      return {
        mode: "manual",
        optionIndex: idx,
        option: idx >= 0 ? options[idx] : opti,
        anchorIndex: idx,
      };
    }

    const preferred = qualityState.preferred || "auto";
    if (preferred === "auto") {
      return {
        mode: "auto",
        optionIndex: -1,
        option: null,
        anchorIndex: findOptionIndex(
          options,
          qualityState.playback,
          qualityState.playbackLabel
        ),
      };
    }

    const idx = findOptionIndex(options, preferred, qualityState.playbackLabel);
    return {
      mode: "manual",
      optionIndex: idx,
      option: idx >= 0 ? options[idx] : null,
      anchorIndex: idx,
    };
  }

  function updateQualityUI() {
    const options = qualityState.options || [];
    const view = getEffectiveQualityView();
    const hasAutoStop = qualityState.supportsAuto !== false && options.length > 0;
    const activePlaybackShort = formatShortResolution(
      qualityState.playback,
      qualityState.playbackLabel
    );

    const selectionKey = [
      qualityState.videoId || "",
      qualityState.isAd ? "ad" : "ok",
      qualityState.supportsAuto === false ? "noauto" : "auto",
      view.mode,
      view.optionIndex,
      view.anchorIndex,
      view.option?.label || "",
      activePlaybackShort,
      options.length,
    ].join("|");

    if (selectionKey === lastRenderedQualitySelectionKey) {
      return;
    }
    lastRenderedQualitySelectionKey = selectionKey;

    const btn = document.getElementById(QUALITY_BTN_ID);
    const clickTargetIdx = findDefaultClickQualityIndex(options);
    const clickTargetOpt = clickTargetIdx >= 0 ? options[clickTargetIdx] : null;
    const clickTargetLabel = clickTargetOpt ? formatCompactPillLabel(clickTargetOpt) : "1080p";

    const pillText = qualityState.isAd
      ? "Auto"
      : view.mode === "manual" && view.option
      ? formatCompactPillLabel(view.option)
      : "Auto";
    const isLocked = !qualityState.isAd && view.mode === "manual" && Boolean(view.option);

    if (btn) {
      const pill = btn.querySelector(".my-yt-quality-pill");
      if (pill) pill.textContent = pillText;
      btn.classList.toggle("is-active", isLocked);
      const ariaDesc =
        view.mode === "auto" && activePlaybackShort
          ? `Auto (${activePlaybackShort})`
          : pillText;
      btn.setAttribute(
        "aria-label",
        `Video quality ${ariaDesc}. Click to toggle ${clickTargetLabel}/Auto, hover or scroll to adjust.`
      );
    }

    const slider = document.getElementById(QUALITY_SLIDER_ID);
    if (!slider) return;

    if (qualityState.isAd || options.length === 0) {
      slider.min = "0";
      slider.max = "1";
      slider.step = "1";
      slider.value = "0";
      slider.disabled = true;
      slider.style.setProperty("--my-yt-slider-pct", "0%");
      return;
    }

    if (options.length === 1 && !hasAutoStop) {
      slider.min = "0";
      slider.max = "1";
      slider.step = "1";
      slider.value = "1";
      slider.disabled = true;
      slider.style.setProperty("--my-yt-slider-pct", "100%");
      return;
    }

    const maxVal = hasAutoStop ? options.length : options.length - 1;
    let sliderVal = 0;

    if (hasAutoStop) {
      sliderVal =
        view.mode === "manual" && view.optionIndex >= 0
          ? options.length - view.optionIndex
          : 0;
    } else {
      const anchor =
        view.optionIndex >= 0
          ? view.optionIndex
          : view.anchorIndex >= 0
          ? view.anchorIndex
          : 0;
      sliderVal = Math.max(0, Math.min(maxVal, options.length - 1 - anchor));
    }

    slider.min = "0";
    slider.max = String(maxVal);
    slider.step = "1";
    slider.disabled = false;
    if (Number(slider.value) !== sliderVal) {
      slider.value = String(sliderVal);
    }
    const pct = maxVal > 0 ? Math.round((sliderVal / maxVal) * 100) : 0;
    slider.style.setProperty("--my-yt-slider-pct", `${pct}%`);
  }

  function commitQualityPayload(payload) {
    if (!payload) return;
    window.dispatchEvent(new CustomEvent("YT_QUALITY_SET", { detail: payload }));
  }

  function flushPendingQualityCommit() {
    if (!qualityCommitTimer) return;
    const payload = pendingCommitPayload;
    clearPendingQualityCommit();
    commitQualityPayload(payload);
  }

  function applyQualityChoice(choice, debounceMs = 0) {
    const isAuto = choice === "auto" || choice?.quality === "auto";
    const curVid = qualityState.videoId || getVideoId() || "";
    const payload = isAuto
      ? { quality: "auto", formatId: null, videoId: curVid }
      : {
          quality: choice.quality,
          formatId: choice.formatId || null,
          videoId: curVid,
        };

    optimisticQuality = isAuto
      ? {
          videoId: curVid,
          quality: "auto",
          formatId: null,
          label: "Auto",
          rawLabel: "Auto",
          expiresAt: Date.now() + QUALITY_OPTIMISTIC_TTL_MS,
        }
      : {
          videoId: curVid,
          quality: choice.quality,
          formatId: choice.formatId || null,
          label: choice.label,
          rawLabel: choice.rawLabel || choice.label,
          isPremium: Boolean(choice.isPremium),
          tag: choice.tag || "",
          expiresAt: Date.now() + QUALITY_OPTIMISTIC_TTL_MS,
        };

    updateQualityUI();

    clearTimeout(qualityCommitTimer);
    if (debounceMs <= 0) {
      qualityCommitTimer = null;
      pendingCommitPayload = null;
      commitQualityPayload(payload);
    } else {
      pendingCommitPayload = payload;
      qualityCommitTimer = setTimeout(() => {
        const toSend = pendingCommitPayload;
        qualityCommitTimer = null;
        pendingCommitPayload = null;
        commitQualityPayload(toSend);
      }, debounceMs);
    }
  }

  function selectQualityOption(opt, debounceMs = 0) {
    if (!opt || qualityState.isAd) return;
    applyQualityChoice(opt, debounceMs);
  }

  function stepQuality(dir) {
    const options = qualityState.options || [];
    if (qualityState.isAd || options.length === 0) {
      requestQualityState(true);
      return;
    }

    const hasAutoStop = qualityState.supportsAuto !== false;
    const view = getEffectiveQualityView();
    let nextIndex;

    if (view.mode === "manual" && view.optionIndex >= 0) {
      if (dir < 0 && view.optionIndex === options.length - 1 && hasAutoStop) {
        applyQualityChoice("auto", QUALITY_COMMIT_DEBOUNCE_MS);
        return;
      }
      // options[0] is highest, options[length - 1] is lowest
      nextIndex = Math.max(0, Math.min(options.length - 1, view.optionIndex - dir));
    } else if (view.anchorIndex >= 0) {
      if (dir < 0 && view.anchorIndex === options.length - 1 && hasAutoStop) {
        return;
      }
      nextIndex = Math.max(0, Math.min(options.length - 1, view.anchorIndex - dir));
    } else {
      if (dir < 0 && hasAutoStop) {
        return;
      }
      nextIndex = dir > 0 ? 0 : Math.min(1, options.length - 1);
    }

    selectQualityOption(options[nextIndex], QUALITY_COMMIT_DEBOUNCE_MS);
  }

  function handleQualityWheel(e) {
    e.preventDefault();
    e.stopPropagation();

    if (!qualityState.options || qualityState.options.length === 0) {
      requestQualityState(true);
      qualityControl.openNow(1200);
      return;
    }

    const dir = qualityPillWheel.feed(e);
    if (dir !== 0) {
      stepQuality(dir);
    }

    qualityControl.openNow(1200);
  }

  function createQualityControl() {
    return createInlineSliderControl({
      controlId: QUALITY_CONTROL_ID,
      btnId: QUALITY_BTN_ID,
      pillClass: "my-yt-quality-pill",
      initialPillText: "Auto",
      sliderId: QUALITY_SLIDER_ID,
      sliderClass: "my-yt-quality-slider",
      sliderAriaLabel: "Video quality",
      min: 0,
      max: 1,
      step: 1,
      value: 0,
      controller: qualityControl,
      onPillClick: () => {
        const options = qualityState.options || [];
        if (qualityState.isAd || options.length === 0) {
          requestQualityState(true);
          qualityControl.openNow(1200);
          return;
        }

        const view = getEffectiveQualityView();
        const targetIdx = findDefaultClickQualityIndex(options);
        const targetOpt = targetIdx >= 0 ? options[targetIdx] : options[0];
        const isAtTarget =
          view.mode === "manual" &&
          view.optionIndex === targetIdx &&
          qualityState.supportsAuto !== false;

        if (isAtTarget) {
          applyQualityChoice("auto", 0);
        } else {
          selectQualityOption(targetOpt, 0);
        }
      },
      onStartDrag: () => {
        isDraggingQualitySlider = true;
      },
      onSliderInput: (slider) => {
        const options = qualityState.options || [];
        if (qualityState.isAd || options.length === 0) return;
        const hasAutoStop = qualityState.supportsAuto !== false;
        const maxVal = hasAutoStop ? options.length : options.length - 1;
        const sliderVal = Math.max(0, Math.min(maxVal, Math.round(Number(slider.value))));
        if (hasAutoStop && sliderVal === 0) {
          applyQualityChoice("auto", QUALITY_COMMIT_DEBOUNCE_MS);
          return;
        }
        const optIdx = hasAutoStop
          ? options.length - sliderVal
          : options.length - 1 - sliderVal;
        selectQualityOption(options[optIdx], QUALITY_COMMIT_DEBOUNCE_MS);
      },
      onSliderChange: () => {
        flushPendingQualityCommit();
      },
      onWheel: handleQualityWheel,
    });
  }

  function mountQualityControl(mountTarget) {
    const control = createQualityControl();
    const speedEl = document.getElementById(SPEED_CONTROL_ID);
    if (speedEl && speedEl.parentElement === mountTarget) {
      speedEl.after(control);
    } else {
      mountTarget.prepend(control);
    }
  }

  function removeQualityControl() {
    qualityControl.resetState();
    clearPendingQualityCommit();
    qualityPillWheel.reset();
    optimisticQuality = null;
    isDraggingQualitySlider = false;
    lastRenderedQualitySelectionKey = "";
    document.getElementById(QUALITY_CONTROL_ID)?.remove();
  }

  function ensureQualityControl() {
    if (!featureSettings.showQualityControl || !isPlayerPage()) {
      removeQualityControl();
      return;
    }

    const player = getMoviePlayer();
    if (!player) return;

    bindPlayerVideo(player);

    const mountTarget = findPlayerControlsMountTarget(player);
    if (!mountTarget) return;

    const existingControl = document.getElementById(QUALITY_CONTROL_ID);
    const speedEl = document.getElementById(SPEED_CONTROL_ID);
    const needsOrderFix =
      existingControl &&
      speedEl &&
      speedEl.parentElement === mountTarget &&
      speedEl.nextElementSibling !== existingControl;

    let mounted = false;

    if (!existingControl || existingControl.parentElement !== mountTarget) {
      if (existingControl) existingControl.remove();
      qualityControl.setHoverControl(false);
      isDraggingQualitySlider = false;
      lastRenderedQualitySelectionKey = "";
      mountQualityControl(mountTarget);
      mounted = true;
    } else if (needsOrderFix) {
      speedEl.after(existingControl);
    }

    if (player.classList.contains("ytp-autohide") && !qualityControl.isBusy()) {
      qualityControl.close();
    }

    const currentVid = getVideoId() || "";
    if (
      mounted ||
      qualityState.options.length === 0 ||
      (currentVid && qualityState.videoId !== currentVid)
    ) {
      requestQualityState();
    }

    if (mounted) {
      updateQualityUI();
    }
  }

  window.addEventListener("YT_QUALITY_STATE", (ev) => {
    let next;
    try {
      next = typeof ev.detail === "string" ? JSON.parse(ev.detail) : ev.detail;
    } catch {
      return;
    }
    if (!next || typeof next !== "object") return;

    const prevVid = qualityState.videoId;
    qualityState = {
      videoId: next.videoId || "",
      isAd: Boolean(next.isAd),
      preferred: next.preferred || "auto",
      playback: next.playback || "",
      playbackLabel: next.playbackLabel || "",
      supportsAuto: next.supportsAuto !== false,
      options: Array.isArray(next.options) ? next.options : [],
    };

    if (prevVid && qualityState.videoId && prevVid !== qualityState.videoId) {
      optimisticQuality = null;
      clearPendingQualityCommit();
    } else if (optimisticQuality && !qualityCommitTimer) {
      const labelIsPremium = /\bpremium\b/i.test(qualityState.playbackLabel);
      const optiMatches =
        optimisticQuality.quality === qualityState.preferred &&
        (optimisticQuality.quality === "auto" ||
          !qualityState.playbackLabel ||
          Boolean(optimisticQuality.isPremium) === labelIsPremium);
      if (optiMatches) {
        optimisticQuality = null;
      }
    }

    if (featureSettings.showQualityControl && isPlayerPage()) {
      updateQualityUI();
    }
  });

  // =========================================================
  // 11. PLAYER 3-ZONE GESTURES, VIDEO SCROLL SPEED & OSD
  // =========================================================
  const OSD_LAYER_ID = "my-yt-osd-layer";
  const VIDEO_ZONE_SEEK_SECONDS = 5;
  const VIDEO_DOUBLE_CLICK_DELAY_MS = 235;
  const VIDEO_DOUBLE_CLICK_MOVE_PX = 36;
  const VIDEO_DRAG_IGNORE_PX = 18;
  const VIDEO_LONG_PRESS_MS = 420;
  const VIDEO_SEEK_OSD_MS = 750;
  const VIDEO_CENTER_OSD_MS = 440;
  const VIDEO_SPEED_OSD_MS = 950;
  const VOLUME_STEP = 5;
  const VOLUME_FINE_STEP = 1;
  const VOLUME_WHEEL_THRESHOLD = 40;

  const VIDEO_CLICK_EXCLUDE_SELECTOR = [
    `#${SPEED_CONTROL_ID}`,
    `#${QUALITY_CONTROL_ID}`,
    ".ytp-chrome-bottom",
    ".ytp-chrome-top",
    ".ytp-popup",
    ".ytp-settings-menu",
    ".ytp-contextmenu",
    ".ytp-panel",
    ".ytp-ce-element",
    ".ytp-endscreen-content",
    ".ytp-autonav-endscreen-upnext-container",
    ".ytp-videowall-still",
    ".ytp-cards-teaser",
    ".ytp-iv-drawer",
    ".ytp-paid-content-overlay",
    ".ytp-unmute",
    ".ytp-pause-overlay",
    ".ytp-pause-overlay-container",
    ".ytp-ad-overlay-container",
    ".ytp-ad-player-overlay",
    ".ytp-ad-player-overlay-layout",
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-ad-visit-advertiser-button",
    ".ytp-ad-action-interstitial",
    ".ytp-error",
    ".ytp-offline-slate",
    "button",
    "a",
    "input",
    "select",
    "textarea",
    "[role='button']",
    "[role='slider']",
    "[role='menuitem']",
    "[role='listbox']",
    "[role='option']",
  ].join(", ");

  const VIDEO_WHEEL_EXCLUDE_SELECTOR = [
    `#${SPEED_CONTROL_ID}`,
    `#${QUALITY_CONTROL_ID}`,
    ".ytp-chrome-bottom",
    ".ytp-popup",
    ".ytp-settings-menu",
    ".ytp-contextmenu",
    ".ytp-panel",
    ".ytp-iv-drawer",
    "input",
    "select",
    "textarea",
    "[role='listbox']",
  ].join(", ");

  const videoSpeedWheel = createWheelStepAccumulator(SPEED_WHEEL_THRESHOLD);
  const videoVolumeWheel = createWheelStepAccumulator(VOLUME_WHEEL_THRESHOLD);
  let boundGesturePlayer = null;
  let pendingClickTimer = null;
  let pendingClickMeta = null;
  let pointerDownMeta = null;

  let seekOsdTimer = null;
  let seekOsdSide = "";
  let seekOsdAccumSec = 0;
  let centerOsdTimer = null;
  let topPillOsdTimer = null;

  function getEventElement(target) {
    if (target instanceof Element) return target;
    return target?.parentElement || null;
  }

  function isPlayerGestureBlocked(player) {
    if (!player || !player.isConnected) return true;
    if (player.classList.contains("ad-showing")) return true;
    if (player.classList.contains("ytp-miniplayer")) return true;
    if (player.closest("ytd-miniplayer")) return true;
    return false;
  }

  function hasOpenYouTubeMenu(player) {
    if (!player) return false;
    const menus = player.querySelectorAll(".ytp-settings-menu, .ytp-contextmenu");
    for (const menu of menus) {
      if (isVisibleElement(menu)) return true;
    }
    return false;
  }

  function getPlayerZone(player, clientX, clientY) {
    const rect = player?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }
    const ratio = (clientX - rect.left) / rect.width;
    if (ratio < 1 / 3) return "left";
    if (ratio < 2 / 3) return "middle";
    return "right";
  }

  function isVideoSurfaceEvent(e, player, excludeSelector) {
    if (isPlayerGestureBlocked(player)) return false;
    const targetEl = getEventElement(e.target);
    if (!targetEl || !player.contains(targetEl)) return false;
    if (targetEl.closest(excludeSelector)) return false;
    return getPlayerZone(player, e.clientX, e.clientY) !== null;
  }

  function createSeekOsdBadge(side) {
    const badge = document.createElement("div");
    badge.className = `my-yt-osd-seek my-yt-osd-seek-${side}`;

    const paths =
      side === "left"
        ? ["M11 17l-5-5 5-5", "M18 17l-5-5 5-5"]
        : ["M13 17l5-5-5-5", "M6 17l5-5-5-5"];
    const icon = createSvgIcon("0 0 24 24", paths, {
      stroke: "currentColor",
      strokeWidth: 2.3,
    });
    icon.classList.add("my-yt-osd-seek-icon");

    const text = document.createElement("span");
    text.className = "my-yt-osd-seek-text";

    if (side === "left") {
      badge.append(icon, text);
    } else {
      badge.append(text, icon);
    }
    return badge;
  }

  function createOsdLayer() {
    const layer = document.createElement("div");
    layer.id = OSD_LAYER_ID;
    layer.setAttribute("aria-hidden", "true");

    const leftSeek = createSeekOsdBadge("left");
    const rightSeek = createSeekOsdBadge("right");

    const center = document.createElement("div");
    center.className = "my-yt-osd-center";
    const playIcon = createSvgIcon("0 0 24 24", ["M8 5.5v13l10.5-6.5z"], {
      fill: "currentColor",
    });
    playIcon.classList.add("my-yt-osd-icon-play");
    const pauseIcon = createSvgIcon(
      "0 0 24 24",
      ["M7 5.5h3.5v13H7z", "M13.5 5.5h3.5v13h-3.5z"],
      { fill: "currentColor" }
    );
    pauseIcon.classList.add("my-yt-osd-icon-pause");
    center.append(playIcon, pauseIcon);

    const speed = document.createElement("div");
    speed.className = "my-yt-osd-speed";
    const speedIcon = createSvgIcon(
      "0 0 24 24",
      ["M12 14l4-4", "M4.93 17.07a9 9 0 1 1 14.14 0"],
      { stroke: "currentColor", strokeWidth: 2.2 }
    );
    speedIcon.classList.add("my-yt-osd-speed-icon");
    const speedVal = document.createElement("span");
    speedVal.className = "my-yt-osd-speed-value";
    speedVal.textContent = "1x";
    speed.append(speedIcon, speedVal);

    const volume = document.createElement("div");
    volume.className = "my-yt-osd-volume";
    const volumeMuteIcon = createSvgIcon(
      "0 0 24 24",
      ["M11 5L6 9H2v6h4l5 4V5z", "M22 9l-6 6", "M16 9l6 6"],
      { stroke: "currentColor", strokeWidth: 2.1 }
    );
    volumeMuteIcon.classList.add("my-yt-osd-volume-icon", "my-yt-osd-volume-icon-mute");
    const volumeLowIcon = createSvgIcon(
      "0 0 24 24",
      ["M11 5L6 9H2v6h4l5 4V5z", "M15.54 8.46a5 5 0 0 1 0 7.07"],
      { stroke: "currentColor", strokeWidth: 2.1 }
    );
    volumeLowIcon.classList.add("my-yt-osd-volume-icon", "my-yt-osd-volume-icon-low");
    const volumeHighIcon = createSvgIcon(
      "0 0 24 24",
      [
        "M11 5L6 9H2v6h4l5 4V5z",
        "M15.54 8.46a5 5 0 0 1 0 7.07",
        "M19.07 4.93a10 10 0 0 1 0 14.14",
      ],
      { stroke: "currentColor", strokeWidth: 2.1 }
    );
    volumeHighIcon.classList.add("my-yt-osd-volume-icon", "my-yt-osd-volume-icon-high");
    const volumeVal = document.createElement("span");
    volumeVal.className = "my-yt-osd-volume-value";
    volumeVal.textContent = "100%";
    volume.append(volumeMuteIcon, volumeLowIcon, volumeHighIcon, volumeVal);

    layer.append(leftSeek, rightSeek, center, speed, volume);
    return layer;
  }

  function ensureOsdLayer(player) {
    if (!player) return null;
    let layer = document.getElementById(OSD_LAYER_ID);
    if (!layer || layer.parentElement !== player) {
      layer?.remove();
      layer = createOsdLayer();
      player.appendChild(layer);
    }
    return layer;
  }

  function clearOsdTimersAndHide() {
    clearTimeout(seekOsdTimer);
    seekOsdTimer = null;
    seekOsdSide = "";
    seekOsdAccumSec = 0;
    clearTimeout(centerOsdTimer);
    centerOsdTimer = null;
    clearTimeout(topPillOsdTimer);
    topPillOsdTimer = null;

    const layer = document.getElementById(OSD_LAYER_ID);
    if (!layer) return;
    layer
      .querySelectorAll(".is-visible")
      .forEach((el) => el.classList.remove("is-visible"));
  }

  function showSeekOsd(player, deltaSeconds) {
    const layer = ensureOsdLayer(player);
    if (!layer) return;

    const side = deltaSeconds < 0 ? "left" : "right";
    const otherSide = side === "left" ? "right" : "left";

    if (seekOsdTimer && seekOsdSide === side) {
      seekOsdAccumSec += deltaSeconds;
    } else {
      seekOsdSide = side;
      seekOsdAccumSec = deltaSeconds;
    }

    layer
      .querySelector(`.my-yt-osd-seek-${otherSide}`)
      ?.classList.remove("is-visible");

    const badge = layer.querySelector(`.my-yt-osd-seek-${side}`);
    const textEl = badge?.querySelector(".my-yt-osd-seek-text");
    if (badge && textEl) {
      textEl.textContent = `${seekOsdAccumSec > 0 ? "+" : ""}${seekOsdAccumSec}s`;
      badge.classList.add("is-visible");
    }

    clearTimeout(seekOsdTimer);
    seekOsdTimer = setTimeout(() => {
      seekOsdTimer = null;
      seekOsdSide = "";
      seekOsdAccumSec = 0;
      badge?.classList.remove("is-visible");
    }, VIDEO_SEEK_OSD_MS);
  }

  function showCenterPlayPauseOsd(player, mode) {
    const layer = ensureOsdLayer(player);
    const badge = layer?.querySelector(".my-yt-osd-center");
    if (!badge) return;

    badge.dataset.mode = mode;
    badge.classList.add("is-visible");

    clearTimeout(centerOsdTimer);
    centerOsdTimer = setTimeout(() => {
      centerOsdTimer = null;
      badge.classList.remove("is-visible");
    }, VIDEO_CENTER_OSD_MS);
  }

  function hideTopPillOsd(selector = ".my-yt-osd-speed, .my-yt-osd-volume") {
    clearTimeout(topPillOsdTimer);
    topPillOsdTimer = null;
    const layer = document.getElementById(OSD_LAYER_ID);
    layer?.querySelectorAll(selector).forEach((el) => el.classList.remove("is-visible"));
  }

  function showTopPillOsd(badge) {
    hideTopPillOsd();
    badge.classList.add("is-visible");
    topPillOsdTimer = setTimeout(() => {
      topPillOsdTimer = null;
      badge.classList.remove("is-visible");
    }, VIDEO_SPEED_OSD_MS);
  }

  function showSpeedOsd(player, speed) {
    const layer = ensureOsdLayer(player);
    const badge = layer?.querySelector(".my-yt-osd-speed");
    const valEl = badge?.querySelector(".my-yt-osd-speed-value");
    if (!badge || !valEl) return;

    valEl.textContent = formatSpeed(speed);
    badge.classList.toggle("is-custom", Math.abs(speed - SPEED_DEFAULT) > 0.005);
    showTopPillOsd(badge);
  }

  function showVolumeOsd(player, volume, muted) {
    const layer = ensureOsdLayer(player);
    const badge = layer?.querySelector(".my-yt-osd-volume");
    const valEl = badge?.querySelector(".my-yt-osd-volume-value");
    if (!badge || !valEl) return;

    const vol = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
    const level = muted || vol <= 0 ? "mute" : vol < 50 ? "low" : "high";
    badge.dataset.level = level;
    valEl.textContent = `${vol}%`;
    showTopPillOsd(badge);
  }

  function clearPendingSingleClick() {
    clearTimeout(pendingClickTimer);
    pendingClickTimer = null;
    pendingClickMeta = null;
  }

  function resetVideoGestureState() {
    clearPendingSingleClick();
    pointerDownMeta = null;
    videoSpeedWheel.reset();
    videoVolumeWheel.reset();
    clearOsdTimersAndHide();
  }

  function togglePlayerPlayPause(player) {
    if (!player || isPlayerGestureBlocked(player)) return;
    const willPlay = !isPlayerVideoPlaying(player);
    window.dispatchEvent(new CustomEvent("YT_PLAYER_TOGGLE_PLAY"));
    showCenterPlayPauseOsd(player, willPlay ? "play" : "pause");
  }

  function seekPlayerBy(player, deltaSeconds) {
    if (!player || isPlayerGestureBlocked(player)) return;
    window.dispatchEvent(
      new CustomEvent("YT_PLAYER_SEEK", { detail: { delta: deltaSeconds } })
    );
    showSeekOsd(player, deltaSeconds);
  }

  function togglePlayerFullscreen(player) {
    if (!player || isPlayerGestureBlocked(player)) return;
    const fsBtn = player.querySelector(".ytp-fullscreen-button");
    if (fsBtn) {
      fsBtn.click();
      return;
    }
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      player.requestFullscreen?.().catch(() => {});
    }
  }

  function handleZoneDoubleClick(player, zone) {
    if (zone === "left") {
      seekPlayerBy(player, -VIDEO_ZONE_SEEK_SECONDS);
    } else if (zone === "right") {
      seekPlayerBy(player, VIDEO_ZONE_SEEK_SECONDS);
    } else if (zone === "middle") {
      togglePlayerFullscreen(player);
    }
  }

  function onPlayerPointerDown(e) {
    if (!featureSettings.enableVideoZoneGestures || !isPlayerPage()) return;
    if (!e.isTrusted || e.button !== 0) {
      pointerDownMeta = null;
      return;
    }

    const player = boundGesturePlayer;
    if (
      !player ||
      hasOpenYouTubeMenu(player) ||
      !isVideoSurfaceEvent(e, player, VIDEO_CLICK_EXCLUDE_SELECTOR)
    ) {
      pointerDownMeta = null;
      return;
    }

    pointerDownMeta = {
      time: performance.now(),
      x: e.clientX,
      y: e.clientY,
    };
  }

  function onPlayerClick(e) {
    if (!featureSettings.enableVideoZoneGestures || !isPlayerPage()) return;
    if (!e.isTrusted || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;

    const player = boundGesturePlayer;
    if (
      !player ||
      hasOpenYouTubeMenu(player) ||
      !isVideoSurfaceEvent(e, player, VIDEO_CLICK_EXCLUDE_SELECTOR)
    ) {
      clearPendingSingleClick();
      pointerDownMeta = null;
      return;
    }

    if (pointerDownMeta) {
      const heldMs = performance.now() - pointerDownMeta.time;
      const dragDist = Math.hypot(
        e.clientX - pointerDownMeta.x,
        e.clientY - pointerDownMeta.y
      );
      pointerDownMeta = null;

      if (dragDist > VIDEO_DRAG_IGNORE_PX) {
        clearPendingSingleClick();
        return;
      }
      if (heldMs > VIDEO_LONG_PRESS_MS) {
        // Preserve YouTube's hold-for-2x-speed release cleanup
        clearPendingSingleClick();
        return;
      }
    }

    const zone = getPlayerZone(player, e.clientX, e.clientY);
    if (!zone) {
      clearPendingSingleClick();
      return;
    }

    speedControl.close();
    qualityControl.close();

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const isSameDoubleClickPair =
      pendingClickTimer !== null &&
      pendingClickMeta &&
      pendingClickMeta.zone === zone &&
      Math.hypot(e.clientX - pendingClickMeta.x, e.clientY - pendingClickMeta.y) <=
        VIDEO_DOUBLE_CLICK_MOVE_PX;

    if (isSameDoubleClickPair) {
      clearPendingSingleClick();
      handleZoneDoubleClick(player, zone);
      return;
    }

    clearPendingSingleClick();
    pendingClickMeta = { zone, x: e.clientX, y: e.clientY };
    pendingClickTimer = setTimeout(() => {
      clearPendingSingleClick();
      togglePlayerPlayPause(player);
    }, VIDEO_DOUBLE_CLICK_DELAY_MS);
  }

  function onPlayerDblClick(e) {
    if (!featureSettings.enableVideoZoneGestures || !isPlayerPage()) return;
    if (!e.isTrusted || e.button !== 0 || e.ctrlKey || e.metaKey || e.altKey) return;

    const player = boundGesturePlayer;
    if (
      !player ||
      hasOpenYouTubeMenu(player) ||
      !isVideoSurfaceEvent(e, player, VIDEO_CLICK_EXCLUDE_SELECTOR)
    ) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function stepPlayerVolume(dir, fine = false) {
    const step = fine ? VOLUME_FINE_STEP : VOLUME_STEP;
    window.dispatchEvent(
      new CustomEvent("YT_PLAYER_VOLUME_STEP", { detail: { dir, step } })
    );
  }

  window.addEventListener("YT_PLAYER_VOLUME_STATE", (ev) => {
    if (!featureSettings.enableVideoScrollVolume || !isPlayerPage()) return;
    let data;
    try {
      data = typeof ev.detail === "string" ? JSON.parse(ev.detail) : ev.detail;
    } catch {
      return;
    }
    if (!data || !Number.isFinite(Number(data.volume))) return;

    const player =
      boundGesturePlayer && boundGesturePlayer.isConnected
        ? boundGesturePlayer
        : getMoviePlayer();
    if (!player || isPlayerGestureBlocked(player)) return;
    showVolumeOsd(player, Number(data.volume), Boolean(data.muted));
  });

  function onPlayerWheel(e) {
    if (!isPlayerPage() || e.ctrlKey || e.metaKey) return;

    const player = boundGesturePlayer;
    if (!player) return;

    const isVolumeMode = e.altKey;
    if (isVolumeMode) {
      if (!featureSettings.enableVideoScrollVolume) return;
      videoSpeedWheel.reset();
    } else {
      videoVolumeWheel.reset();
      if (!featureSettings.enableVideoScrollSpeed) return;
      // Only hijack wheel for speed while playing; let page scroll run normally when paused/ended.
      if (!isPlayerVideoPlaying(player)) {
        videoSpeedWheel.reset();
        return;
      }
    }

    const dy = normalizeWheelDelta(e);
    if (!dy) return;
    if (!e.shiftKey && Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5 && Math.abs(dy) < 12) {
      return;
    }

    if (!isVideoSurfaceEvent(e, player, VIDEO_WHEEL_EXCLUDE_SELECTOR)) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (isVolumeMode) {
      const dir = videoVolumeWheel.feed(e, dy);
      if (dir !== 0) {
        stepPlayerVolume(dir, e.shiftKey);
      }
      return;
    }

    const dir = videoSpeedWheel.feed(e, dy);
    if (dir !== 0) {
      const next = stepSpeedValue(getCurrentSpeed(), dir, e.shiftKey);
      applyPlaybackRate(next);
      showSpeedOsd(player, next);
    }
  }

  function unbindGesturePlayer() {
    if (!boundGesturePlayer) return;
    boundGesturePlayer.removeEventListener("pointerdown", onPlayerPointerDown, true);
    boundGesturePlayer.removeEventListener("click", onPlayerClick, true);
    boundGesturePlayer.removeEventListener("dblclick", onPlayerDblClick, true);
    boundGesturePlayer.removeEventListener("wheel", onPlayerWheel, { capture: true });
    boundGesturePlayer = null;
  }

  function removeVideoGestures() {
    resetVideoGestureState();
    unbindGesturePlayer();
    document.getElementById(OSD_LAYER_ID)?.remove();
  }

  function ensureVideoGestures() {
    const anyGestureEnabled =
      featureSettings.enableVideoZoneGestures ||
      featureSettings.enableVideoScrollSpeed ||
      featureSettings.enableVideoScrollVolume;
    if (!anyGestureEnabled || !isPlayerPage()) {
      removeVideoGestures();
      return;
    }

    const player = getMoviePlayer();
    if (!player) return;

    if (player !== boundGesturePlayer) {
      resetVideoGestureState();
      unbindGesturePlayer();
      boundGesturePlayer = player;
      player.addEventListener("pointerdown", onPlayerPointerDown, true);
      player.addEventListener("click", onPlayerClick, true);
      player.addEventListener("dblclick", onPlayerDblClick, true);
      player.addEventListener("wheel", onPlayerWheel, { passive: false, capture: true });
    }

    if (!featureSettings.enableVideoZoneGestures) {
      clearPendingSingleClick();
      pointerDownMeta = null;
      clearTimeout(seekOsdTimer);
      seekOsdTimer = null;
      seekOsdSide = "";
      seekOsdAccumSec = 0;
      clearTimeout(centerOsdTimer);
      centerOsdTimer = null;
      const osd = document.getElementById(OSD_LAYER_ID);
      osd
        ?.querySelectorAll(".my-yt-osd-seek.is-visible, .my-yt-osd-center.is-visible")
        .forEach((el) => el.classList.remove("is-visible"));
    }
    if (!featureSettings.enableVideoScrollSpeed) {
      videoSpeedWheel.reset();
      hideTopPillOsd(".my-yt-osd-speed");
    }
    if (!featureSettings.enableVideoScrollVolume) {
      videoVolumeWheel.reset();
      hideTopPillOsd(".my-yt-osd-volume");
    }

    ensureOsdLayer(player);
  }

  function endSliderDrags() {
    if (isDraggingSpeedSlider) {
      isDraggingSpeedSlider = false;
      if (!speedControl.isBusy()) {
        speedControl.scheduleClose(250);
      }
    }
    if (isDraggingQualitySlider) {
      isDraggingQualitySlider = false;
      flushPendingQualityCommit();
      if (!qualityControl.isBusy()) {
        qualityControl.scheduleClose(250);
      }
    }
  }

  window.addEventListener("pointerup", endSliderDrags);
  window.addEventListener("mouseup", endSliderDrags);
  window.addEventListener("blur", () => {
    endSliderDrags();
    clearPendingSingleClick();
    pointerDownMeta = null;
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      speedControl.close();
      qualityControl.close();
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target?.closest?.(`#${SPEED_CONTROL_ID}`)) {
      speedControl.close();
    }
    if (!e.target?.closest?.(`#${QUALITY_CONTROL_ID}`)) {
      qualityControl.close();
    }
  });

  function runInjections() {
    if (!settingsLoaded) return;
    injectButton();
    ensureSpeedControl();
    ensureQualityControl();
    ensureVideoGestures();
  }

  let injectScheduled = false;
  function scheduleInject() {
    if (!settingsLoaded || injectScheduled) return;
    injectScheduled = true;
    requestAnimationFrame(() => {
      injectScheduled = false;
      runInjections();
    });
  }

  function readFeatureSettings(items) {
    const next = {};
    for (const key of Object.keys(SETTINGS_DEFAULTS)) {
      next[key] = items?.[key] !== false;
    }
    return next;
  }

  function initSettings() {
    if (!chrome?.storage?.local) {
      settingsLoaded = true;
      runInjections();
      return;
    }

    chrome.storage.local.get(SETTINGS_DEFAULTS, (items) => {
      featureSettings = readFeatureSettings(items);
      settingsLoaded = true;
      runInjections();
    });

    chrome.storage.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      let changed = false;
      for (const key of Object.keys(SETTINGS_DEFAULTS)) {
        if (changes[key]) {
          featureSettings[key] = changes[key].newValue !== false;
          changed = true;
        }
      }
      if (changed && settingsLoaded) {
        runInjections();
      }
    });
  }

  const observer = new MutationObserver(() => {
    if (isPlayerPage()) scheduleInject();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  setInterval(runInjections, 1000);
  initSettings();

  document.addEventListener("yt-navigate-start", () => {
    optimisticQuality = null;
    clearPendingQualityCommit();
    qualityPillWheel.reset();
    resetVideoGestureState();
  });
  document.addEventListener("yt-navigate-finish", () => {
    setTimeout(() => {
      runInjections();
      if (featureSettings.showQualityControl && isPlayerPage()) requestQualityState(true);
    }, 150);
    setTimeout(() => {
      runInjections();
      if (featureSettings.showQualityControl && isPlayerPage()) requestQualityState(true);
    }, 600);
  });
  document.addEventListener("yt-page-data-updated", () => {
    setTimeout(() => {
      runInjections();
      if (featureSettings.showQualityControl && isPlayerPage()) requestQualityState(true);
    }, 150);
  });
})();
