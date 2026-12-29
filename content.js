// content.js — Runs in ISOLATED world (handles UI injection + synchronous-gesture clipboard copy)
(() => {
  "use strict";

  const BUTTON_ID = "my-yt-transcript-button";
  const PANEL_ID = "my-yt-transcript-panel";
  const SETTINGS_DEFAULTS = {
    showTranscriptButton: true,
    showSpeedControl: true,
    showQualityControl: true,
    showSeekControls: true,
    showVolumeControl: true,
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

    const existing = document.getElementById(BUTTON_ID);
    if (existing && isBusy) return;
    if (existing && existing.isConnected && existing.parentElement?.isConnected) {
      const parent = existing.parentElement;
      if (parent.offsetWidth > 0 && parent.offsetHeight > 0) {
        return;
      }
    }

    const target = findVisibleTarget();
    if (!target) return;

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
  const SEEK_CONTROL_ID = "my-yt-seek-control";
  const SEEK_BACK_BTN_ID = "my-yt-seek-back-btn";
  const SEEK_FWD_BTN_ID = "my-yt-seek-fwd-btn";
  const SEEK_BACK_SECONDS = -5;
  const SEEK_FWD_SECONDS = 10;
  const SEEK_LEFT_PATHS = ["M11 17l-5-5 5-5", "M18 17l-5-5 5-5"];
  const SEEK_RIGHT_PATHS = ["M13 17l5-5-5-5", "M6 17l5-5-5-5"];
  const VOLUME_GLIDER_ID = "my-yt-volume-glider";
  const VOLUME_SLIDER_ID = "my-yt-volume-slider";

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

  function isMountedInActivePlayerControls(controlEl) {
    if (!controlEl || !controlEl.isConnected) return false;
    const parent = controlEl.parentElement;
    if (!parent || !parent.isConnected) return false;
    if (
      !parent.classList.contains("ytp-right-controls-left") &&
      !parent.classList.contains("ytp-right-controls")
    ) {
      return false;
    }
    return parent.offsetWidth > 0 && parent.offsetHeight > 0;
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

  function renderSliderDots(dotsEl, positions) {
    if (!dotsEl) return;
    const key = positions.map((p) => p.toFixed(4)).join(",");
    if (dotsEl.dataset.dotsKey === key) return;
    dotsEl.dataset.dotsKey = key;
    dotsEl.textContent = "";
    const nodes = [];

    for (const pos of positions) {
      const dot = document.createElement("span");
      dot.className = "my-yt-slider-dot";
      dot.dataset.pos = pos.toFixed(4);
      dot.style.setProperty("--my-yt-dot-pos", pos.toFixed(4));
      dotsEl.appendChild(dot);
      nodes.push(dot);
    }
    dotsEl._dotNodes = nodes;
  }

  function syncSliderVisual(slider, ratio, dotPositions = null) {
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    const wrap = slider?.closest(".my-yt-slider-wrap");
    if (!wrap) return;

    wrap.style.setProperty("--my-yt-slider-ratio", clamped.toFixed(4));
    const dotsEl = wrap.querySelector(".my-yt-slider-dots");
    if (!dotsEl) return;

    if (Array.isArray(dotPositions)) {
      renderSliderDots(dotsEl, dotPositions);
    }

    const dotNodes = dotsEl._dotNodes;
    if (!dotNodes || dotNodes.length === 0) return;

    for (const dot of dotNodes) {
      const pos = Number(dot.dataset.pos);
      dot.classList.toggle("is-reached", pos <= clamped + 1e-4);
    }
  }

  function createVolumeLevelIcons(baseClass) {
    const muteIcon = createSvgIcon(
      "0 0 24 24",
      [
        "M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z",
      ],
      { fill: "currentColor" }
    );
    muteIcon.classList.add(baseClass, `${baseClass}-mute`);

    const lowIcon = createSvgIcon(
      "0 0 24 24",
      [
        "M18.5 12c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM5 9v6h4l5 5V4L9 9H5z",
      ],
      { fill: "currentColor" }
    );
    lowIcon.classList.add(baseClass, `${baseClass}-low`);

    const highIcon = createSvgIcon(
      "0 0 24 24",
      [
        "M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z",
      ],
      { fill: "currentColor" }
    );
    highIcon.classList.add(baseClass, `${baseClass}-high`);

    return [muteIcon, lowIcon, highIcon];
  }

  function createRangeSliderWithVisual({
    id,
    className = "",
    wrapClassName = "",
    ariaLabel,
    min,
    max,
    step,
    value,
    dotPositions = [],
    onStartDrag,
    onInput,
    onChange,
  }) {
    const sliderWrap = document.createElement("div");
    sliderWrap.className = wrapClassName
      ? `my-yt-slider-wrap ${wrapClassName}`
      : "my-yt-slider-wrap";

    const slider = document.createElement("input");
    slider.id = id;
    slider.type = "range";
    slider.className = className ? `my-yt-inline-slider ${className}` : "my-yt-inline-slider";
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(value);
    slider.setAttribute("aria-label", ariaLabel);

    const visual = document.createElement("div");
    visual.className = "my-yt-slider-visual";
    visual.setAttribute("aria-hidden", "true");

    const track = document.createElement("div");
    track.className = "my-yt-slider-track";

    const dotsEl = document.createElement("div");
    dotsEl.className = "my-yt-slider-dots";
    renderSliderDots(dotsEl, dotPositions);

    const thumb = document.createElement("div");
    thumb.className = "my-yt-slider-thumb";

    visual.append(track, dotsEl, thumb);

    const startDrag = () => onStartDrag?.();
    slider.addEventListener("pointerdown", startDrag);
    slider.addEventListener("mousedown", startDrag);
    slider.addEventListener("input", () => onInput?.(slider));
    slider.addEventListener("change", () => {
      onChange?.(slider);
      slider.blur();
    });

    sliderWrap.append(slider, visual);
    return { sliderWrap, slider };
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
    dotPositions = [],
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

    const { sliderWrap } = createRangeSliderWithVisual({
      id: sliderId,
      className: sliderClass,
      ariaLabel: sliderAriaLabel,
      min,
      max,
      step,
      value,
      dotPositions,
      onStartDrag: () => {
        onStartDrag?.();
        controller.openNow();
      },
      onInput: onSliderInput,
      onChange: onSliderChange,
    });

    panelInner.appendChild(sliderWrap);
    panel.appendChild(panelInner);

    const shell = document.createElement("div");
    shell.className = "my-yt-inline-shell";
    shell.append(panel, btn);
    control.appendChild(shell);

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
      const ratio = (speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN);
      syncSliderVisual(slider, ratio);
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
    if (!isPlayerPage()) return;
    if (featureSettings.showQualityControl) {
      requestQualityState();
    }
    if (featureSettings.showVolumeControl) {
      requestVolumeState();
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
    if (
      boundVideo &&
      !featureSettings.showQualityControl &&
      !featureSettings.showVolumeControl
    ) {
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

    const existingControl = document.getElementById(SPEED_CONTROL_ID);
    let mounted = false;

    if (!isMountedInActivePlayerControls(existingControl)) {
      const mountTarget = findPlayerControlsMountTarget(player);
      if (!mountTarget) return;
      if (existingControl) existingControl.remove();
      speedControl.setHoverControl(false);
      isDraggingSpeedSlider = false;
      mountTarget.prepend(createSpeedControl());
      mounted = true;
    }

    if (
      existingControl?.classList.contains("is-open") &&
      player.classList.contains("ytp-autohide") &&
      !speedControl.isBusy()
    ) {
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
      syncSliderVisual(slider, 0, []);
      return;
    }

    if (options.length === 1 && !hasAutoStop) {
      slider.min = "0";
      slider.max = "1";
      slider.step = "1";
      slider.value = "1";
      slider.disabled = true;
      syncSliderVisual(slider, 1, []);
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
    const ratio = maxVal > 0 ? sliderVal / maxVal : 0;
    const dotPositions =
      maxVal > 0
        ? Array.from({ length: maxVal + 1 }, (_, i) => i / maxVal)
        : [];
    syncSliderVisual(slider, ratio, dotPositions);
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

    const existingControl = document.getElementById(QUALITY_CONTROL_ID);
    const speedEl = document.getElementById(SPEED_CONTROL_ID);
    let mounted = false;

    if (!isMountedInActivePlayerControls(existingControl)) {
      const mountTarget = findPlayerControlsMountTarget(player);
      if (!mountTarget) return;
      if (existingControl) existingControl.remove();
      qualityControl.setHoverControl(false);
      isDraggingQualitySlider = false;
      lastRenderedQualitySelectionKey = "";
      mountQualityControl(mountTarget);
      mounted = true;
    } else if (
      speedEl &&
      speedEl.parentElement === existingControl.parentElement &&
      speedEl.nextElementSibling !== existingControl
    ) {
      speedEl.after(existingControl);
    }

    if (
      existingControl?.classList.contains("is-open") &&
      player.classList.contains("ytp-autohide") &&
      !qualityControl.isBusy()
    ) {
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
    `#${SEEK_CONTROL_ID}`,
    `#${VOLUME_GLIDER_ID}`,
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
    "iframe",
    "canvas",
    "[contenteditable='true']",
    "[role='button']",
    "[role='slider']",
    "[role='menuitem']",
    "[role='listbox']",
    "[role='option']",
    "[role='dialog']",
    "[role='menu']",
    "[role='toolbar']",
    "[role='tooltip']",
  ].join(", ");

  const VIDEO_WHEEL_EXCLUDE_SELECTOR = [
    `#${SPEED_CONTROL_ID}`,
    `#${QUALITY_CONTROL_ID}`,
    `#${SEEK_CONTROL_ID}`,
    `#${VOLUME_GLIDER_ID}`,
    ".ytp-chrome-bottom",
    ".ytp-chrome-top",
    ".ytp-popup",
    ".ytp-settings-menu",
    ".ytp-contextmenu",
    ".ytp-panel",
    ".ytp-iv-drawer",
    "input",
    "select",
    "textarea",
    "iframe",
    "canvas",
    "[contenteditable='true']",
    "[role='listbox']",
    "[role='dialog']",
    "[role='menu']",
    "[role='toolbar']",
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

  function isYouTubeVideoCanvasTarget(targetEl, player) {
    if (!targetEl) return false;
    if (
      targetEl === player ||
      targetEl.tagName === "VIDEO" ||
      targetEl.classList.contains("html5-video-container") ||
      targetEl.classList.contains("ytp-iv-video-content")
    ) {
      return true;
    }
    return Boolean(
      targetEl.closest(
        ".ytp-bezel, .ytp-cued-thumbnail-overlay, .ytp-gradient-top, .ytp-gradient-bottom, .ytp-caption-window-container"
      )
    );
  }

  function isVideoSurfaceEvent(e, player, excludeSelector) {
    if (isPlayerGestureBlocked(player)) return false;
    const targetEl = getEventElement(e.target);
    if (!targetEl || !player.contains(targetEl)) return false;
    if (!isYouTubeVideoCanvasTarget(targetEl, player)) return false;
    if (targetEl.closest(excludeSelector)) return false;
    return getPlayerZone(player, e.clientX, e.clientY) !== null;
  }

  function createSeekOsdBadge(side) {
    const badge = document.createElement("div");
    badge.className = `my-yt-osd-seek my-yt-osd-seek-${side}`;

    const paths = side === "left" ? SEEK_LEFT_PATHS : SEEK_RIGHT_PATHS;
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
    const volumeVal = document.createElement("span");
    volumeVal.className = "my-yt-osd-volume-value";
    volumeVal.textContent = "100%";
    volume.append(...createVolumeLevelIcons("my-yt-osd-volume-icon"), volumeVal);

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
  }

  function stepPlayerVolume(dir, fine = false, source = "scroll") {
    const step = fine ? VOLUME_FINE_STEP : VOLUME_STEP;
    window.dispatchEvent(
      new CustomEvent("YT_PLAYER_VOLUME_STEP", { detail: { dir, step, source } })
    );
  }

  // =========================================================
  // 11B. PLAYER LEFT-BAR SEEK BUTTONS (-5s / +10s)
  // =========================================================
  const SEEK_BUTTON_SPECS = [
    {
      id: SEEK_BACK_BTN_ID,
      delta: SEEK_BACK_SECONDS,
      label: "-5s",
      ariaLabel: "Seek backward 5 seconds",
      paths: SEEK_LEFT_PATHS,
      iconFirst: true,
    },
    {
      id: SEEK_FWD_BTN_ID,
      delta: SEEK_FWD_SECONDS,
      label: "+10s",
      ariaLabel: "Seek forward 10 seconds",
      paths: SEEK_RIGHT_PATHS,
      iconFirst: false,
    },
  ];

  function createSeekButton({ id, delta, label, ariaLabel, paths, iconFirst }) {
    const btn = document.createElement("button");
    btn.id = id;
    btn.type = "button";
    btn.className = "my-yt-seek-btn";
    btn.setAttribute("aria-label", ariaLabel);
    btn.title = ariaLabel;

    const icon = createSvgIcon("0 0 24 24", paths, {
      stroke: "currentColor",
      strokeWidth: 2.4,
    });
    icon.classList.add("my-yt-seek-btn-icon");

    const text = document.createElement("span");
    text.textContent = label;

    if (iconFirst) {
      btn.append(icon, text);
    } else {
      btn.append(text, icon);
    }

    stopPropagationFor(btn, ["mousedown", "pointerdown", "dblclick"]);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      seekPlayerBy(getMoviePlayer(), delta);
      if (e.detail > 0) btn.blur();
    });

    return btn;
  }

  function createSeekControl() {
    const control = document.createElement("div");
    control.id = SEEK_CONTROL_ID;
    control.className = "my-yt-seek-control";
    control.setAttribute("role", "group");
    control.setAttribute("aria-label", "Seek controls");
    stopPropagationFor(control, ["mousedown", "pointerdown", "dblclick"]);

    for (const spec of SEEK_BUTTON_SPECS) {
      control.appendChild(createSeekButton(spec));
    }
    return control;
  }

  function findLeftSeekAnchor(player) {
    const leftControls = player?.querySelector(".ytp-left-controls");
    if (!leftControls) return null;
    const rect = leftControls.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (getComputedStyle(leftControls).display === "none") return null;

    const timeDisplay = leftControls.querySelector(":scope > .ytp-time-display");
    const chapterEl = leftControls.querySelector(":scope > .ytp-chapter-container");
    return { leftControls, timeDisplay, chapterEl };
  }

  function mountSeekControl(control, { leftControls, timeDisplay, chapterEl }) {
    if (timeDisplay) {
      if (timeDisplay.nextElementSibling !== control) {
        timeDisplay.after(control);
      }
      return;
    }
    if (chapterEl) {
      if (chapterEl.previousElementSibling !== control) {
        chapterEl.before(control);
      }
      return;
    }
    if (control.parentElement !== leftControls) {
      leftControls.appendChild(control);
    }
  }

  function maybeRemoveOsdLayer() {
    const needsOsd =
      isPlayerPage() &&
      (featureSettings.showSeekControls ||
        featureSettings.enableVideoZoneGestures ||
        featureSettings.enableVideoScrollSpeed ||
        featureSettings.enableVideoScrollVolume);
    if (!needsOsd) {
      clearOsdTimersAndHide();
      document.getElementById(OSD_LAYER_ID)?.remove();
    }
  }

  function removeSeekControl() {
    document.getElementById(SEEK_CONTROL_ID)?.remove();
    maybeRemoveOsdLayer();
  }

  function ensureSeekControl() {
    if (!featureSettings.showSeekControls || !isPlayerPage()) {
      removeSeekControl();
      return;
    }

    const player = getMoviePlayer();
    if (!player) return;

    const anchor = findLeftSeekAnchor(player);
    if (!anchor) return;

    let control = document.getElementById(SEEK_CONTROL_ID);
    if (!control || control.parentElement !== anchor.leftControls) {
      control?.remove();
      control = createSeekControl();
    }
    mountSeekControl(control, anchor);
  }

  // =========================================================
  // 12. TOP-RIGHT FLOATING VOLUME GLIDER
  // =========================================================
  const VOLUME_GLIDER_FAST_HIDE_MS = 950;
  const VOLUME_GLIDER_INIT_SHOW_MS = 1400;
  const gliderVolumeWheel = createWheelStepAccumulator(VOLUME_WHEEL_THRESHOLD);

  let volumeState = { volume: 100, muted: false };
  let isDraggingVolumeSlider = false;
  let hoverVolumeGlider = false;
  let volumeGliderVisible = false;
  let volumeGliderExpanded = false;
  let volumeGliderHideTimer = null;
  let volumeGliderExpandTimer = null;
  let lastVolumeRequestMs = 0;
  let lastVolumePlayerClassSig = -1;
  let lastMoveWakeMs = 0;
  let cachedPlayerRect = null;
  let cachedPlayerRectMs = 0;
  let boundVolumePlayer = null;
  let volumeAttrObserver = null;

  function requestVolumeState(force = false) {
    const now = Date.now();
    if (!force && now - lastVolumeRequestMs < 200) return;
    lastVolumeRequestMs = now;
    window.dispatchEvent(new CustomEvent("YT_PLAYER_VOLUME_GET"));
  }

  function syncVolumeGliderClasses() {
    const glider = document.getElementById(VOLUME_GLIDER_ID);
    if (!glider) return;
    const isBlocked = glider.classList.contains("is-hidden");
    const isActive =
      !isBlocked && (volumeGliderVisible || hoverVolumeGlider || isDraggingVolumeSlider);
    const isExpanded =
      !isBlocked && (volumeGliderExpanded || isDraggingVolumeSlider);
    if (glider.classList.contains("is-visible") !== isActive) {
      glider.classList.toggle("is-visible", isActive);
    }
    if (glider.classList.contains("is-expanded") !== isExpanded) {
      glider.classList.toggle("is-expanded", isExpanded);
    }
  }

  function hideVolumeGliderNow() {
    clearTimeout(volumeGliderHideTimer);
    volumeGliderHideTimer = null;
    clearTimeout(volumeGliderExpandTimer);
    volumeGliderExpandTimer = null;
    lastMoveWakeMs = 0;
    volumeGliderVisible = false;
    volumeGliderExpanded = false;
    syncVolumeGliderClasses();
  }

  function scheduleVolumeGliderFastHide(delayMs = VOLUME_GLIDER_FAST_HIDE_MS) {
    clearTimeout(volumeGliderHideTimer);
    volumeGliderHideTimer = setTimeout(() => {
      volumeGliderHideTimer = null;
      if (hoverVolumeGlider || isDraggingVolumeSlider) return;
      volumeGliderVisible = false;
      volumeGliderExpanded = false;
      syncVolumeGliderClasses();
    }, delayMs);
  }

  function showVolumeGliderTemporarily(
    delayMs = VOLUME_GLIDER_FAST_HIDE_MS,
    expand = false
  ) {
    const glider = document.getElementById(VOLUME_GLIDER_ID);
    if (!glider || glider.classList.contains("is-hidden")) return;

    const wasVisible = volumeGliderVisible;
    const wasExpanded = volumeGliderExpanded;
    volumeGliderVisible = true;
    if (expand) {
      volumeGliderExpanded = true;
      clearTimeout(volumeGliderExpandTimer);
      volumeGliderExpandTimer = setTimeout(() => {
        volumeGliderExpandTimer = null;
        volumeGliderExpanded = false;
        syncVolumeGliderClasses();
      }, delayMs);
    }

    if (!wasVisible || (expand && !wasExpanded)) {
      syncVolumeGliderClasses();
    }

    if (!hoverVolumeGlider && !isDraggingVolumeSlider) {
      scheduleVolumeGliderFastHide(delayMs);
    } else {
      clearTimeout(volumeGliderHideTimer);
      volumeGliderHideTimer = null;
    }
  }

  function updateVolumeGliderUI(
    volume = volumeState.volume,
    muted = volumeState.muted
  ) {
    const rawVol = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
    const isMuted = Boolean(muted) || rawVol <= 0;
    const displayVol = isMuted ? 0 : rawVol;
    const level = isMuted ? "mute" : displayVol < 50 ? "low" : "high";

    const glider = document.getElementById(VOLUME_GLIDER_ID);
    if (!glider) return;

    glider.dataset.level = level;
    glider.setAttribute(
      "aria-label",
      `Volume ${displayVol}%${isMuted ? " (muted)" : ""}`
    );

    const muteBtn = glider.querySelector(".my-yt-volume-glider-mute");
    if (muteBtn) {
      muteBtn.setAttribute("aria-label", isMuted ? "Unmute" : "Mute");
    }

    const valEl = glider.querySelector(".my-yt-volume-glider-val");
    if (valEl) {
      valEl.textContent = `${displayVol}%`;
    }

    const slider = document.getElementById(VOLUME_SLIDER_ID);
    if (slider) {
      if (Number(slider.value) !== displayVol) {
        slider.value = String(displayVol);
      }
      syncSliderVisual(slider, displayVol / 100);
    }
  }

  function positionVolumeGlider(player, glider) {
    if (!player || !glider) return;
    const playerRect = player.getBoundingClientRect();
    cachedPlayerRect = playerRect;
    cachedPlayerRectMs = performance.now();
    if (playerRect.width <= 0 || playerRect.height <= 0) return;

    const isTooSmall = playerRect.width < 320 || playerRect.height < 180;
    const blocked = isPlayerGestureBlocked(player) || isTooSmall;
    glider.classList.toggle("is-hidden", blocked);
    if (blocked) {
      hoverVolumeGlider = false;
      isDraggingVolumeSlider = false;
      hideVolumeGliderNow();
      return;
    }

    const isBig = player.classList.contains("ytp-big-mode");
    const baseTop = isBig ? 18 : 12;
    const baseRight = isBig ? 20 : 14;
    let rightOffset = baseRight;

    const topCandidates = player.querySelectorAll(
      ".ytp-chrome-top-buttons > *, .ytp-cards-teaser"
    );
    let minLeft = Infinity;
    const maxTopBand = isBig ? 74 : 60;

    for (const el of topCandidates) {
      if (!isVisibleElement(el)) continue;
      if (el.classList.contains("ytp-cards-teaser")) {
        if (parseFloat(getComputedStyle(el).opacity || "1") <= 0.05) continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.top - playerRect.top < maxTopBand && playerRect.right - r.right < 240) {
        minLeft = Math.min(minLeft, r.left);
      }
    }

    if (Number.isFinite(minLeft)) {
      const occupiedRight = Math.max(0, playerRect.right - minLeft);
      rightOffset = Math.max(baseRight, Math.round(occupiedRight + (isBig ? 10 : 8)));
    }

    const nextTop = `${baseTop}px`;
    const nextRight = `${rightOffset}px`;
    if (glider.style.top !== nextTop) glider.style.top = nextTop;
    if (glider.style.right !== nextRight) glider.style.right = nextRight;
  }

  function createVolumeGlider() {
    const glider = document.createElement("div");
    glider.id = VOLUME_GLIDER_ID;
    glider.className = "my-yt-volume-glider";
    glider.setAttribute("role", "group");
    glider.setAttribute("aria-label", "Volume control");

    stopPropagationFor(glider, ["click", "mousedown", "pointerdown", "dblclick"]);

    const panel = document.createElement("div");
    panel.className = "my-yt-volume-glider-panel";

    const panelInner = document.createElement("div");
    panelInner.className = "my-yt-volume-glider-panel-inner";

    const initialVol = volumeState.muted ? 0 : volumeState.volume;
    const { sliderWrap } = createRangeSliderWithVisual({
      id: VOLUME_SLIDER_ID,
      className: "my-yt-volume-glider-slider",
      wrapClassName: "my-yt-volume-glider-slider-wrap",
      ariaLabel: "Volume",
      min: 0,
      max: 100,
      step: 1,
      value: initialVol,
      dotPositions: [],
      onStartDrag: () => {
        isDraggingVolumeSlider = true;
        volumeGliderVisible = true;
        clearTimeout(volumeGliderHideTimer);
        volumeGliderHideTimer = null;
        clearTimeout(volumeGliderExpandTimer);
        volumeGliderExpandTimer = null;
        syncVolumeGliderClasses();
      },
      onInput: (slider) => {
        const nextVol = Math.max(0, Math.min(100, Math.round(Number(slider.value) || 0)));
        volumeState = { volume: nextVol, muted: nextVol <= 0 };
        updateVolumeGliderUI(nextVol, nextVol <= 0);
        window.dispatchEvent(
          new CustomEvent("YT_PLAYER_VOLUME_SET", { detail: { volume: nextVol } })
        );
      },
    });

    panelInner.appendChild(sliderWrap);
    panel.appendChild(panelInner);

    const muteBtn = document.createElement("button");
    muteBtn.type = "button";
    muteBtn.className = "my-yt-volume-glider-mute";
    muteBtn.setAttribute("aria-label", "Mute");
    muteBtn.append(...createVolumeLevelIcons("my-yt-volume-glider-icon"));
    muteBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent("YT_PLAYER_VOLUME_MUTE_TOGGLE"));
      if (e.detail > 0) muteBtn.blur();
    });

    const valEl = document.createElement("span");
    valEl.className = "my-yt-volume-glider-val";
    valEl.textContent = `${initialVol}%`;

    glider.append(panel, muteBtn, valEl);

    glider.addEventListener("mouseenter", () => {
      hoverVolumeGlider = true;
      volumeGliderVisible = true;
      clearTimeout(volumeGliderHideTimer);
      volumeGliderHideTimer = null;
      syncVolumeGliderClasses();
      requestVolumeState();
    });
    glider.addEventListener("mouseleave", () => {
      hoverVolumeGlider = false;
      syncVolumeGliderClasses();
      if (!isDraggingVolumeSlider) {
        scheduleVolumeGliderFastHide(VOLUME_GLIDER_FAST_HIDE_MS);
      }
    });
    glider.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const dir = gliderVolumeWheel.feed(e);
        if (dir !== 0) {
          stepPlayerVolume(dir, e.shiftKey, "glider");
        }
        showVolumeGliderTemporarily(VOLUME_GLIDER_FAST_HIDE_MS, true);
      },
      { passive: false }
    );

    return glider;
  }

  function getCachedPlayerRect(player) {
    const now = performance.now();
    if (!cachedPlayerRect || now - cachedPlayerRectMs > 300) {
      cachedPlayerRect = player.getBoundingClientRect();
      cachedPlayerRectMs = now;
    }
    return cachedPlayerRect;
  }

  function isPointInPlayerRect(player, clientX, clientY) {
    if (!player || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
    const rect = getCachedPlayerRect(player);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  }

  function getVolumePlayerClassSig(player) {
    return (
      (player.classList.contains("ytp-big-mode") ? 1 : 0) |
      (player.classList.contains("ad-showing") ? 2 : 0) |
      (player.classList.contains("ytp-miniplayer") ? 4 : 0)
    );
  }

  function onVolumeDocPointerMove(e) {
    if (!e.isTrusted) return;
    if (!featureSettings.showVolumeControl || !isPlayerPage()) return;
    const player = boundVolumePlayer?.isConnected ? boundVolumePlayer : getMoviePlayer();
    if (!player) return;

    const targetEl = getEventElement(e.target);
    const insidePlayer =
      (targetEl && player.contains(targetEl)) ||
      isPointInPlayerRect(player, e.clientX, e.clientY);

    if (insidePlayer) {
      const now = performance.now();
      if (volumeGliderVisible && now - lastMoveWakeMs < 110) return;
      lastMoveWakeMs = now;
      showVolumeGliderTemporarily(VOLUME_GLIDER_FAST_HIDE_MS, false);
    } else if (!isDraggingVolumeSlider && !hoverVolumeGlider && volumeGliderVisible) {
      hideVolumeGliderNow();
    }
  }

  function onVolumePlayerPointerLeave(e) {
    if (isDraggingVolumeSlider) return;
    const player = boundVolumePlayer;
    if (player && isPointInPlayerRect(player, e.clientX, e.clientY)) {
      return;
    }
    hoverVolumeGlider = false;
    hideVolumeGliderNow();
  }

  function unbindVolumePlayerListeners() {
    if (volumeAttrObserver) {
      volumeAttrObserver.disconnect();
      volumeAttrObserver = null;
    }
    if (boundVolumePlayer) {
      document.removeEventListener("pointermove", onVolumeDocPointerMove, true);
      document.removeEventListener("mousemove", onVolumeDocPointerMove, true);
      boundVolumePlayer.removeEventListener("mouseleave", onVolumePlayerPointerLeave);
      boundVolumePlayer = null;
    }
    cachedPlayerRect = null;
    lastVolumePlayerClassSig = -1;
  }

  function bindVolumePlayerListeners(player) {
    if (!player || player === boundVolumePlayer) return;
    unbindVolumePlayerListeners();
    boundVolumePlayer = player;
    lastVolumePlayerClassSig = getVolumePlayerClassSig(player);
    document.addEventListener("pointermove", onVolumeDocPointerMove, {
      passive: true,
      capture: true,
    });
    document.addEventListener("mousemove", onVolumeDocPointerMove, {
      passive: true,
      capture: true,
    });
    player.addEventListener("mouseleave", onVolumePlayerPointerLeave);

    volumeAttrObserver = new MutationObserver(() => {
      if (!player.isConnected) return;
      const nextSig = getVolumePlayerClassSig(player);
      if (nextSig === lastVolumePlayerClassSig) return;
      lastVolumePlayerClassSig = nextSig;
      const glider = document.getElementById(VOLUME_GLIDER_ID);
      if (glider) {
        positionVolumeGlider(player, glider);
      }
    });
    volumeAttrObserver.observe(player, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  function removeVolumeGlider() {
    hoverVolumeGlider = false;
    isDraggingVolumeSlider = false;
    gliderVolumeWheel.reset();
    unbindVolumePlayerListeners();
    hideVolumeGliderNow();
    document.getElementById(VOLUME_GLIDER_ID)?.remove();
  }

  function ensureVolumeGlider() {
    if (!featureSettings.showVolumeControl || !isPlayerPage()) {
      removeVolumeGlider();
      return;
    }

    const player = getMoviePlayer();
    if (!player) return;

    bindPlayerVideo(player);
    bindVolumePlayerListeners(player);

    let glider = document.getElementById(VOLUME_GLIDER_ID);
    let mounted = false;

    if (!glider || glider.parentElement !== player) {
      glider?.remove();
      hoverVolumeGlider = false;
      isDraggingVolumeSlider = false;
      volumeGliderVisible = false;
      volumeGliderExpanded = false;
      clearTimeout(volumeGliderHideTimer);
      volumeGliderHideTimer = null;
      clearTimeout(volumeGliderExpandTimer);
      volumeGliderExpandTimer = null;
      glider = createVolumeGlider();
      player.appendChild(glider);
      mounted = true;
    }

    if (mounted) {
      positionVolumeGlider(player, glider);
      updateVolumeGliderUI();
      requestVolumeState(true);
      showVolumeGliderTemporarily(VOLUME_GLIDER_INIT_SHOW_MS, false);
    } else {
      syncVolumeGliderClasses();
    }
  }

  window.addEventListener("YT_PLAYER_VOLUME_STATE", (ev) => {
    if (!isPlayerPage()) return;
    let data;
    try {
      data = typeof ev.detail === "string" ? JSON.parse(ev.detail) : ev.detail;
    } catch {
      return;
    }
    if (!data || !Number.isFinite(Number(data.volume))) return;

    volumeState = {
      volume: Math.max(0, Math.min(100, Math.round(Number(data.volume)))),
      muted: Boolean(data.muted),
    };

    if (featureSettings.showVolumeControl) {
      updateVolumeGliderUI(volumeState.volume, volumeState.muted);
    }

    if (!featureSettings.enableVideoScrollVolume || data.source !== "scroll") return;

    const player =
      boundGesturePlayer && boundGesturePlayer.isConnected
        ? boundGesturePlayer
        : getMoviePlayer();
    if (!player || isPlayerGestureBlocked(player)) return;
    showVolumeOsd(player, volumeState.volume, volumeState.muted);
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
    maybeRemoveOsdLayer();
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
    if (isDraggingVolumeSlider) {
      isDraggingVolumeSlider = false;
      syncVolumeGliderClasses();
      if (!hoverVolumeGlider) {
        scheduleVolumeGliderFastHide(VOLUME_GLIDER_FAST_HIDE_MS);
      }
    }
  }

  function syncVolumeGliderLayout() {
    cachedPlayerRect = null;
    if (!featureSettings.showVolumeControl || !isPlayerPage()) return;
    const player = getMoviePlayer();
    const glider = document.getElementById(VOLUME_GLIDER_ID);
    if (player && glider) {
      positionVolumeGlider(player, glider);
    }
  }

  window.addEventListener("pointerup", endSliderDrags);
  window.addEventListener("mouseup", endSliderDrags);
  window.addEventListener("resize", syncVolumeGliderLayout);
  document.addEventListener("fullscreenchange", syncVolumeGliderLayout);
  document.addEventListener("webkitfullscreenchange", syncVolumeGliderLayout);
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
    ensureSeekControl();
    ensureVolumeGlider();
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

  function isNoisyMutationTarget(node) {
    const el = node instanceof Element ? node : node?.parentElement;
    if (!el) return true;
    return Boolean(
      el.closest(
        `#${OSD_LAYER_ID}, #${VOLUME_GLIDER_ID}, #${SPEED_CONTROL_ID}, #${QUALITY_CONTROL_ID}, #${SEEK_CONTROL_ID}, #${BUTTON_ID}, .ytp-caption-window-container, .ytp-tooltip, yt-live-chat-app`
      )
    );
  }

  const observer = new MutationObserver((mutations) => {
    if (!isPlayerPage()) return;
    let relevant = false;
    for (const m of mutations) {
      if (!isNoisyMutationTarget(m.target)) {
        relevant = true;
        break;
      }
    }
    if (relevant) scheduleInject();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  setInterval(runInjections, 2500);
  initSettings();

  document.addEventListener("yt-navigate-start", () => {
    optimisticQuality = null;
    clearPendingQualityCommit();
    qualityPillWheel.reset();
    resetVideoGestureState();
    hideVolumeGliderNow();
  });
  document.addEventListener("yt-navigate-finish", () => {
    setTimeout(() => {
      runInjections();
      if (featureSettings.showQualityControl && isPlayerPage()) requestQualityState(true);
      if (featureSettings.showVolumeControl && isPlayerPage()) requestVolumeState(true);
    }, 150);
    setTimeout(() => {
      runInjections();
      if (featureSettings.showQualityControl && isPlayerPage()) requestQualityState(true);
      if (featureSettings.showVolumeControl && isPlayerPage()) requestVolumeState(true);
    }, 600);
  });
  document.addEventListener("yt-page-data-updated", () => {
    setTimeout(() => {
      runInjections();
      if (featureSettings.showQualityControl && isPlayerPage()) requestQualityState(true);
      if (featureSettings.showVolumeControl && isPlayerPage()) requestVolumeState(true);
    }, 150);
  });
})();
