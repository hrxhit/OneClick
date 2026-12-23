(() => {
  "use strict";

  const TOGGLE_FIELDS = [
    { key: "showTranscriptButton", id: "toggle-transcript" },
    { key: "showSpeedControl", id: "toggle-speed" },
    { key: "showQualityControl", id: "toggle-quality" },
    { key: "showVolumeControl", id: "toggle-volume-glider" },
    { key: "enableVideoZoneGestures", id: "toggle-video-zones" },
    { key: "enableVideoScrollSpeed", id: "toggle-video-scroll-speed" },
    { key: "enableVideoScrollVolume", id: "toggle-video-scroll-volume" },
  ];

  const DEFAULTS = Object.fromEntries(TOGGLE_FIELDS.map(({ key }) => [key, true]));
  const versionBadge = document.getElementById("ext-version");
  const updateBanner = document.getElementById("update-banner");
  const updateText = document.getElementById("update-text");
  const currentVersion = chrome?.runtime?.getManifest?.()?.version || "";

  if (versionBadge && currentVersion) {
    versionBadge.textContent = `v${currentVersion}`;
  }

  function showUpdateBanner(latestVersion) {
    if (!updateBanner || !updateText || !latestVersion) return;
    updateText.textContent = `Update v${latestVersion} available`;
    updateBanner.hidden = false;
  }

  if (chrome?.runtime?.sendMessage) {
    chrome.runtime.sendMessage({ type: "ONECLICK_CHECK_UPDATE" }, (res) => {
      if (chrome.runtime.lastError) return;
      if (res?.updateAvailable && res?.latestVersion) {
        showUpdateBanner(res.latestVersion);
      }
    });
  }

  function getToggleElement(id) {
    return document.getElementById(id);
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
    chrome.storage.local.get(DEFAULTS, (items) => {
      applyToUI({ ...DEFAULTS, ...items });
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
