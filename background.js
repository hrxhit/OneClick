(() => {
  "use strict";

  const UPDATES_XML_URL = "https://raw.githubusercontent.com/hrxhit/OneClick/main/updates.xml";
  const PACKAGED_ID = "oopcmienlimnnkibmeekmlgcpklnjgbe";
  const ALARM_NAME = "oneclick-update-check";
  const CHECK_INTERVAL_MINUTES = 360;
  const BADGE_GREEN = "#30d158";
  const BASE_ICONS = {
    16: "icons/icon16.png",
    32: "icons/icon32.png",
    48: "icons/icon48.png",
    128: "icons/icon128.png",
  };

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

  function parseRemoteUpdate(xml) {
    const versionMatch = xml.match(/<updatecheck\b[^>]*\bversion\s*=\s*(['"])([^'"]+)\1/i);
    const highlightMatch = xml.match(/<!--\s*highlight:\s*(.+?)\s*-->/i);
    return {
      latestVersion: versionMatch ? versionMatch[2].trim() : null,
      highlight: highlightMatch ? highlightMatch[1].trim() : null,
    };
  }

  async function buildIconWithDot(size) {
    const res = await fetch(chrome.runtime.getURL(`icons/icon${size}.png`));
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext("2d");

    ctx.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();

    // Draw a crisp green unread dot with a dark cutout in the top-right corner.
    const cx = Math.round(size * 0.81);
    const cy = Math.round(size * 0.19);
    const dotR = size <= 16 ? 2.4 : size * 0.14;
    const ringR = dotR + (size <= 16 ? 1.0 : size * 0.055);

    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.fillStyle = "#000000";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, dotR, 0, Math.PI * 2);
    ctx.fillStyle = BADGE_GREEN;
    ctx.fill();

    return ctx.getImageData(0, 0, size, size);
  }

  async function applyToolbarState(updateAvailable, remoteVersion, highlight = null) {
    if (!chrome?.action) return;

    if (!updateAvailable) {
      await chrome.action.setIcon({ path: BASE_ICONS }).catch(() => {});
      await chrome.action.setBadgeText({ text: "" }).catch(() => {});
      await chrome.action.setTitle({ title: "OneClick" }).catch(() => {});
      return;
    }

    const title = highlight
      ? `OneClick — Update v${remoteVersion}: ${highlight}`
      : `OneClick — Update v${remoteVersion} available`;
    await chrome.action.setTitle({ title }).catch(() => {});

    try {
      const [i16, i32] = await Promise.all([buildIconWithDot(16), buildIconWithDot(32)]);
      await chrome.action.setIcon({ imageData: { 16: i16, 32: i32 } });
      await chrome.action.setBadgeText({ text: "" }).catch(() => {});
    } catch {
      await chrome.action.setBadgeBackgroundColor({ color: BADGE_GREEN }).catch(() => {});
      await chrome.action.setBadgeText({ text: " " }).catch(() => {});
    }
  }

  let inflightCheck = null;

  async function checkForUpdate() {
    if (inflightCheck) return inflightCheck;

    inflightCheck = (async () => {
      const manifest = chrome.runtime.getManifest?.();
      const currentVersion = manifest?.version || "";
      // Packaged CRX installs (Linux CLI) auto-update silently via updates.xml.
      const isPackagedCrx =
        chrome.runtime.id === PACKAGED_ID || Boolean(manifest?.key);
      if (!currentVersion || isPackagedCrx) {
        await applyToolbarState(false, null, null);
        return { updateAvailable: false, latestVersion: null, highlight: null };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch(UPDATES_XML_URL, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) return { updateAvailable: false, latestVersion: null, highlight: null };
        const xml = await res.text();
        const { latestVersion, highlight } = parseRemoteUpdate(xml);
        const updateAvailable = Boolean(
          latestVersion && isNewerVersion(latestVersion, currentVersion)
        );
        await applyToolbarState(updateAvailable, latestVersion, highlight);
        return { updateAvailable, latestVersion, highlight };
      } catch {
        return { updateAvailable: false, latestVersion: null, highlight: null };
      } finally {
        clearTimeout(timer);
        inflightCheck = null;
      }
    })();

    return inflightCheck;
  }

  function ensureAlarm() {
    if (!chrome?.alarms) return;
    chrome.alarms.get(ALARM_NAME, (existing) => {
      if (!existing) {
        chrome.alarms.create(ALARM_NAME, { periodInMinutes: CHECK_INTERVAL_MINUTES });
      }
    });
  }

  chrome.runtime.onInstalled.addListener(() => {
    ensureAlarm();
    checkForUpdate();
  });

  chrome.runtime.onStartup.addListener(() => {
    ensureAlarm();
    checkForUpdate();
  });

  chrome.alarms?.onAlarm?.addListener((alarm) => {
    if (alarm.name === ALARM_NAME) {
      checkForUpdate();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "ONECLICK_CHECK_UPDATE") return false;
    checkForUpdate().then(sendResponse);
    return true;
  });
})();
