(() => {
  "use strict";

  const NEW_BADGE_MAX_VIEWS = 3;
  const NEW_BADGE_STORAGE_KEY = "featureNewBadgeViews";

  const TOGGLE_FIELDS = [
    { key: "showTranscriptButton", id: "toggle-transcript" },
    { key: "showSpeedControl", id: "toggle-speed" },
    { key: "showQualityControl", id: "toggle-quality" },
    { key: "showSeekControls", id: "toggle-seek-controls", since: "2.5.1" },
    { key: "showVolumeControl", id: "toggle-volume-glider" },
    { key: "enableVideoZoneGestures", id: "toggle-video-zones" },
    { key: "enableVideoScrollSpeed", id: "toggle-video-scroll-speed" },
    { key: "enableVideoScrollVolume", id: "toggle-video-scroll-volume" },
  ];

  const DEFAULTS = Object.fromEntries(TOGGLE_FIELDS.map(({ key }) => [key, true]));
  const versionBadge = document.getElementById("ext-version");
  const updateBanner = document.getElementById("update-banner");
  const updateText = document.getElementById("update-text");
  const updateHighlight = document.getElementById("update-highlight");
  const currentVersion = chrome?.runtime?.getManifest?.()?.version || "";

  if (versionBadge && currentVersion) {
    versionBadge.textContent = `v${currentVersion}`;
  }

  function showUpdateBanner(latestVersion, highlight) {
    if (!updateBanner || !updateText || !latestVersion) return;
    updateText.textContent = `Update v${latestVersion} available`;
    if (updateHighlight) {
      if (highlight) {
        updateHighlight.textContent = `New: ${highlight}`;
        updateHighlight.hidden = false;
      } else {
        updateHighlight.hidden = true;
      }
    }
    updateBanner.hidden = false;
  }

  if (chrome?.runtime?.sendMessage) {
    chrome.runtime.sendMessage({ type: "ONECLICK_CHECK_UPDATE" }, (res) => {
      if (chrome.runtime.lastError) return;
      if (res?.updateAvailable && res?.latestVersion) {
        showUpdateBanner(res.latestVersion, res.highlight);
      }
    });
  }

  function getToggleElement(id) {
    return document.getElementById(id);
  }

  function renderNewBadges(storedViews) {
    if (!currentVersion) return;
    const prev = storedViews && typeof storedViews === "object" ? storedViews : {};
    const next = {};
    let changed = false;

    for (const { key, id, since } of TOGGLE_FIELDS) {
      if (!since || since !== currentVersion) {
        if (prev[key]) changed = true;
        continue;
      }

      const entry = prev[key];
      const views = entry && entry.version === currentVersion ? Number(entry.views) || 0 : 0;

      if (views < NEW_BADGE_MAX_VIEWS) {
        const titleEl = getToggleElement(id)?.closest(".row")?.querySelector(".row-title");
        if (titleEl && !titleEl.querySelector(".new-badge")) {
          const badge = document.createElement("span");
          badge.className = "new-badge";
          badge.textContent = "NEW";
          titleEl.appendChild(badge);
        }
        next[key] = { version: currentVersion, views: views + 1 };
        changed = true;
      } else {
        next[key] = { version: currentVersion, views };
      }
    }

    if (changed && chrome?.storage?.local) {
      chrome.storage.local.set({ [NEW_BADGE_STORAGE_KEY]: next });
    }
  }

  function syncRowState(inputEl, isChecked) {
    if (!inputEl) return;
    inputEl.checked = isChecked;
    inputEl.closest(".row")?.classList.toggle("is-on", isChecked);
  }

  function applyToUI(settings) {
    for (const { key, id } of TOGGLE_FIELDS) {
      syncRowState(getToggleElement(id), settings[key] !== false);
    }
  }

  function saveSetting(key, value) {
    if (chrome?.storage?.local) {
      chrome.storage.local.set({ [key]: value });
    }
  }

  document.body.classList.add("is-initializing");

  if (chrome?.storage?.local) {
    chrome.storage.local.get({ ...DEFAULTS, [NEW_BADGE_STORAGE_KEY]: {} }, (items) => {
      applyToUI({ ...DEFAULTS, ...items });
      renderNewBadges(items[NEW_BADGE_STORAGE_KEY]);
      requestAnimationFrame(() => {
        document.body.classList.remove("is-initializing");
      });
    });
  } else {
    applyToUI(DEFAULTS);
    requestAnimationFrame(() => {
      document.body.classList.remove("is-initializing");
    });
  }

  for (const { key, id } of TOGGLE_FIELDS) {
    const el = getToggleElement(id);
    if (!el) continue;

    el.addEventListener("change", () => {
      syncRowState(el, el.checked);
      saveSetting(key, el.checked);
    });
  }

  chrome?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    for (const { key, id } of TOGGLE_FIELDS) {
      if (changes[key]) {
        syncRowState(getToggleElement(id), changes[key].newValue !== false);
      }
    }
  });
})();
