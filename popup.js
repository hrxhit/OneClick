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
  const UPDATES_XML_URL = "https://raw.githubusercontent.com/hrxhit/OneClick/main/updates.xml";
  const versionBadge = document.getElementById("ext-version");
  const updateBanner = document.getElementById("update-banner");
  const updateText = document.getElementById("update-text");
  const currentVersion = chrome?.runtime?.getManifest?.()?.version || "";

  if (versionBadge && currentVersion) {
    versionBadge.textContent = `v${currentVersion}`;
  }

  function isNewerVersion(remote, local) {
    if (!remote || !local) return false;
    const a = remote.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const b = local.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i += 1) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av !== bv) return av > bv;
    }
    return false;
  }

  async function checkForUpdate() {
    if (!currentVersion || !updateBanner || !updateText) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(UPDATES_XML_URL, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) return;
      const xml = await res.text();
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      const remoteVersion = doc.querySelector("updatecheck")?.getAttribute("version")?.trim();
      if (remoteVersion && isNewerVersion(remoteVersion, currentVersion)) {
        updateText.textContent = `Update v${remoteVersion} available`;
        updateBanner.hidden = false;
      }
    } catch {
      // Fail silently when offline or timed out.
    } finally {
      clearTimeout(timer);
    }
  }

  checkForUpdate();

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
