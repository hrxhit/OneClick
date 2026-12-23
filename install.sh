#!/usr/bin/env bash
set -euo pipefail

REPO="hrxhit/OneClick"
CRX_URL="${ONECLICK_CRX_URL:-https://github.com/${REPO}/releases/latest/download/oneclick.crx}"
UNINSTALL=0
LOCAL_CRX=""

while [ $# -gt 0 ]; do
  case "$1" in
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --crx)
      LOCAL_CRX="${2:-}"
      shift 2
      ;;
    -h|--help)
      cat <<'EOF'
OneClick Linux Installer

Usage:
  curl -sL hrxhit.github.io/oneclick | bash
  curl -sL hrxhit.github.io/oneclick | bash -s -- --uninstall

Options:
  --crx <path>   Install from a local signed .crx file instead of downloading
  --uninstall    Remove OneClick external extension registrations
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

OS="$(uname -s)"
if [ "$OS" != "Linux" ]; then
  echo "Auto-install via terminal is currently Linux-only (detected: $OS)."
  echo "On macOS/Windows, please follow the 60-second Load Unpacked steps at:"
  echo "  https://github.com/${REPO}#install-in-60-seconds"
  exit 1
fi

for cmd in python3; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: '$cmd' is required." >&2
    exit 1
  fi
done

run_sudo() {
  if [ "${EUID:-$(id -u)}" -eq 0 ]; then
    "$@"
  elif [ -r /dev/tty ]; then
    sudo "$@" < /dev/tty
  else
    sudo -n "$@"
  fi
}

write_json() {
  local target="$1"
  local crx_path="$2"
  local version="$3"
  local use_sudo="${4:-0}"
  local content
  content="$(printf '{\n  "external_crx": "%s",\n  "external_version": "%s"\n}' "$crx_path" "$version")"
  if [ "$use_sudo" = "1" ]; then
    run_sudo mkdir -p "$(dirname "$target")"
    printf '%s\n' "$content" | run_sudo tee "$target" >/dev/null
    run_sudo chmod 644 "$target"
  else
    mkdir -p "$(dirname "$target")"
    printf '%s\n' "$content" > "$target"
    chmod 644 "$target"
  fi
}

clear_external_blocklist() {
  local user_data_dir="$1"
  local ext_id="$2"
  local label="$3"
  [ -d "$user_data_dir" ] || return 0

  local is_running=0
  local pid=""
  local lock_path="${user_data_dir}/SingletonLock"
  if [ -L "$lock_path" ]; then
    local lock_target
    lock_target="$(readlink "$lock_path" 2>/dev/null || true)"
    pid="${lock_target##*-}"
    if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
      is_running=1
    fi
  fi

  local has_block
  has_block="$(python3 - "$user_data_dir" "$ext_id" <<'PY'
import glob, json, os, sys
udir, ext_id = sys.argv[1], sys.argv[2]
for p in glob.glob(os.path.join(udir, "*", "Preferences")):
    try:
        data = json.load(open(p, "r", encoding="utf-8"))
    except Exception:
        continue
    uninst = data.get("extensions", {}).get("external_uninstalls")
    if isinstance(uninst, list) and ext_id in uninst:
        print("1")
        raise SystemExit(0)
print("0")
PY
)"

  [ "$has_block" = "1" ] || return 0

  if [ "$is_running" = "1" ]; then
    local closed=0
    if [ -t 1 ] && [ -r /dev/tty ]; then
      local reply=""
      printf "\n%s previously had OneClick removed, so it must close once to clear that block.\n" "$label" > /dev/tty
      printf "Close %s gracefully now and finish installing? [Y/n]: " "$label" > /dev/tty
      read -r reply < /dev/tty || reply="n"
      case "${reply:-y}" in
        [Yy]|[Yy][Ee][Ss]|"")
          kill -TERM "$pid" 2>/dev/null || true
          for _ in $(seq 1 30); do
            if ! kill -0 "$pid" 2>/dev/null; then
              sleep 0.3
              closed=1
              break
            fi
            sleep 0.2
          done
          ;;
      esac
    fi

    if [ "$closed" = "0" ]; then
      WARNINGS+=("${label}: you previously removed OneClick inside the browser, so it won't auto-reinstall while ${label} is open. Close ${label} completely and re-run this command once.")
      return 0
    fi
  fi

  local cleared
  cleared="$(python3 - "$user_data_dir" "$ext_id" <<'PY'
import glob, json, os, sys

udir, ext_id = sys.argv[1], sys.argv[2]
cleared = False

for p in glob.glob(os.path.join(udir, "*", "Preferences")):
    try:
        with open(p, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        continue
    changed = False
    exts = data.get("extensions", {})
    uninst = exts.get("external_uninstalls")
    if isinstance(uninst, list) and ext_id in uninst:
        exts["external_uninstalls"] = [x for x in uninst if x != ext_id]
        changed = True
    settings = exts.get("settings")
    if isinstance(settings, dict) and settings.get(ext_id) == {}:
        del settings[ext_id]
        changed = True
    if changed:
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, separators=(",", ":"))
        os.replace(tmp, p)
        cleared = True

print("1" if cleared else "0")
PY
)"

  if [ "$cleared" = "1" ]; then
    CLEARED_NOTES+=("${label} (cleared previous manual uninstall block)")
  fi
}

install_user_browser() {
  local label="$1"
  local user_data_dir="$2"
  local crx_dest="$3"
  local src_crx="$4"
  local ext_id="$5"
  local version="$6"

  mkdir -p "$(dirname "$crx_dest")"
  cp -f "$src_crx" "$crx_dest"
  chmod 644 "$crx_dest"
  write_json "${user_data_dir}/External Extensions/${ext_id}.json" "$crx_dest" "$version" 0
  clear_external_blocklist "$user_data_dir" "$ext_id" "$label"
  INSTALLED+=("$label")
}

KNOWN_ID="oopcmienlimnnkibmeekmlgcpklnjgbe"

if [ "$UNINSTALL" = "1" ]; then
  echo "Removing OneClick..."
  for f in \
    "$HOME/.config/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" \
    "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" \
    "$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" \
    "$HOME/.config/chromium/External Extensions/${KNOWN_ID}.json" \
    "$HOME/snap/chromium/current/.config/chromium/External Extensions/${KNOWN_ID}.json" \
    "$HOME/.var/app/org.chromium.Chromium/config/chromium/External Extensions/${KNOWN_ID}.json" \
    "$HOME/.config/vivaldi/External Extensions/${KNOWN_ID}.json" \
    "$HOME/.local/share/oneclick/oneclick.crx" \
    "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser/OneClick/oneclick.crx" \
    "$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser/OneClick/oneclick.crx" \
    "$HOME/snap/chromium/current/.config/chromium/OneClick/oneclick.crx" \
    "$HOME/.var/app/org.chromium.Chromium/config/chromium/OneClick/oneclick.crx"; do
    rm -f "$f"
  done

  for sysf in \
    "/usr/share/google-chrome/extensions/${KNOWN_ID}.json" \
    "/opt/google/chrome/extensions/${KNOWN_ID}.json" \
    "/usr/share/microsoft-edge/extensions/${KNOWN_ID}.json" \
    "/usr/local/share/oneclick/oneclick.crx"; do
    if [ -e "$sysf" ]; then
      run_sudo rm -f "$sysf" || true
    fi
  done

  echo "Done. Restart your browser to finish removing OneClick."
  exit 0
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
CRX_TMP="${TMP_DIR}/oneclick.crx"

if [ -n "$LOCAL_CRX" ]; then
  if [ ! -f "$LOCAL_CRX" ]; then
    echo "Error: local CRX not found: $LOCAL_CRX" >&2
    exit 1
  fi
  cp -f "$LOCAL_CRX" "$CRX_TMP"
else
  if ! command -v curl >/dev/null 2>&1; then
    echo "Error: 'curl' is required to download OneClick." >&2
    exit 1
  fi
  echo "Downloading OneClick..."
  curl -fsSL "$CRX_URL" -o "$CRX_TMP"
fi

# Extract Extension ID and version directly from the signed CRX3 package.
META="$(python3 - "$CRX_TMP" <<'PY'
import hashlib, io, json, struct, sys, zipfile

data = open(sys.argv[1], "rb").read()
if data[:4] != b"Cr24":
    raise SystemExit("Invalid CRX magic header")
ver, hlen = struct.unpack("<II", data[4:12])
if ver != 3:
    raise SystemExit(f"Unsupported CRX version: {ver}")

hdr = data[12:12 + hlen]

def read_varint(buf, i):
    val = shift = 0
    while True:
        b = buf[i]; i += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, i
        shift += 7

def iter_fields(buf):
    i = 0
    while i < len(buf):
        tag, i = read_varint(buf, i)
        fno, wtype = tag >> 3, tag & 7
        if wtype == 2:
            ln, i = read_varint(buf, i)
            yield fno, buf[i:i + ln]
            i += ln
        elif wtype == 0:
            val, i = read_varint(buf, i)
            yield fno, val
        elif wtype == 1:
            yield fno, buf[i:i + 8]; i += 8
        elif wtype == 5:
            yield fno, buf[i:i + 4]; i += 4
        else:
            raise SystemExit(f"Unsupported protobuf wire type {wtype}")

crx_id_bytes = None
pubkey = None
for fno, val in iter_fields(hdr):
    if fno == 10000:
        for sfno, sval in iter_fields(val):
            if sfno == 1:
                crx_id_bytes = sval
    elif fno == 2 and pubkey is None:
        for sfno, sval in iter_fields(val):
            if sfno == 1:
                pubkey = sval

if pubkey is not None:
    crx_id_bytes = hashlib.sha256(pubkey).digest()[:16]
if not crx_id_bytes or len(crx_id_bytes) != 16:
    raise SystemExit("Could not determine Extension ID from CRX3 header")

ext_id = "".join(chr(ord("a") + (b >> 4)) + chr(ord("a") + (b & 0xF)) for b in crx_id_bytes)
with zipfile.ZipFile(io.BytesIO(data[12 + hlen:])) as zf:
    manifest = json.loads(zf.read("manifest.json"))
print(f"{ext_id} {manifest['version']}")
PY
)"

EXT_ID="${META%% *}"
VERSION="${META##* }"
USER_CRX="${HOME}/.local/share/oneclick/oneclick.crx"
INSTALLED=()
FAILED=()
WARNINGS=()
CLEARED_NOTES=()

# Brave (native .deb/.rpm)
if [ -d "$HOME/.config/BraveSoftware/Brave-Browser" ] || { command -v brave-browser >/dev/null 2>&1 && [ "$(command -v brave-browser)" != "/snap/bin/brave-browser" ]; } || { command -v brave >/dev/null 2>&1 && [ "$(command -v brave)" != "/snap/bin/brave" ]; }; then
  install_user_browser "Brave" \
    "$HOME/.config/BraveSoftware/Brave-Browser" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Brave (Snap)
if [ -d "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser" ] || (command -v snap >/dev/null 2>&1 && snap list brave >/dev/null 2>&1); then
  SNAP_BRAVE_DIR="$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser"
  install_user_browser "Brave (Snap)" \
    "$SNAP_BRAVE_DIR" \
    "${SNAP_BRAVE_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Brave (Flatpak)
if [ -d "$HOME/.var/app/com.brave.Browser" ] || (command -v flatpak >/dev/null 2>&1 && flatpak info com.brave.Browser >/dev/null 2>&1); then
  FP_BRAVE_DIR="$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser"
  install_user_browser "Brave (Flatpak)" \
    "$FP_BRAVE_DIR" \
    "${FP_BRAVE_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (native)
if [ -d "$HOME/.config/chromium" ] || { command -v chromium >/dev/null 2>&1 && [ "$(command -v chromium)" != "/snap/bin/chromium" ]; } || { command -v chromium-browser >/dev/null 2>&1 && [ "$(command -v chromium-browser)" != "/snap/bin/chromium" ]; }; then
  install_user_browser "Chromium" \
    "$HOME/.config/chromium" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (Snap)
if [ -d "$HOME/snap/chromium/current/.config/chromium" ] || (command -v snap >/dev/null 2>&1 && snap list chromium >/dev/null 2>&1); then
  SNAP_CHROMIUM_DIR="$HOME/snap/chromium/current/.config/chromium"
  install_user_browser "Chromium (Snap)" \
    "$SNAP_CHROMIUM_DIR" \
    "${SNAP_CHROMIUM_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (Flatpak)
if [ -d "$HOME/.var/app/org.chromium.Chromium" ] || (command -v flatpak >/dev/null 2>&1 && flatpak info org.chromium.Chromium >/dev/null 2>&1); then
  FP_CHROMIUM_DIR="$HOME/.var/app/org.chromium.Chromium/config/chromium"
  install_user_browser "Chromium (Flatpak)" \
    "$FP_CHROMIUM_DIR" \
    "${FP_CHROMIUM_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Vivaldi
if [ -d "$HOME/.config/vivaldi" ] || command -v vivaldi >/dev/null 2>&1; then
  install_user_browser "Vivaldi" \
    "$HOME/.config/vivaldi" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Google Chrome & Microsoft Edge require system-wide extension dir (sudo).
NEED_SYS_CRX=0
HAS_CHROME=0
HAS_EDGE=0
if command -v google-chrome >/dev/null 2>&1 || command -v google-chrome-stable >/dev/null 2>&1 || [ -d /opt/google/chrome ]; then
  HAS_CHROME=1
  NEED_SYS_CRX=1
fi
if command -v microsoft-edge >/dev/null 2>&1 || [ -d /opt/microsoft/msedge ]; then
  HAS_EDGE=1
  NEED_SYS_CRX=1
fi

if [ "$NEED_SYS_CRX" = "1" ]; then
  SYS_CRX="/usr/local/share/oneclick/oneclick.crx"
  echo "System browser detected (Chrome/Edge) — sudo needed to register external extension."
  if run_sudo mkdir -p /usr/local/share/oneclick && run_sudo cp -f "$CRX_TMP" "$SYS_CRX" && run_sudo chmod 644 "$SYS_CRX"; then
    if [ "$HAS_CHROME" = "1" ]; then
      write_json "/usr/share/google-chrome/extensions/${EXT_ID}.json" "$SYS_CRX" "$VERSION" 1
      clear_external_blocklist "$HOME/.config/google-chrome" "$EXT_ID" "Google Chrome"
      INSTALLED+=("Google Chrome")
    fi
    if [ "$HAS_EDGE" = "1" ]; then
      write_json "/usr/share/microsoft-edge/extensions/${EXT_ID}.json" "$SYS_CRX" "$VERSION" 1
      clear_external_blocklist "$HOME/.config/microsoft-edge" "$EXT_ID" "Microsoft Edge"
      INSTALLED+=("Microsoft Edge")
    fi
  else
    [ "$HAS_CHROME" = "1" ] && FAILED+=("Google Chrome (sudo cancelled or unavailable)")
    [ "$HAS_EDGE" = "1" ] && FAILED+=("Microsoft Edge (sudo cancelled or unavailable)")
  fi
fi

if [ -d "$HOME/.var/app/com.google.Chrome" ] || (command -v flatpak >/dev/null 2>&1 && flatpak info com.google.Chrome >/dev/null 2>&1); then
  FAILED+=("Google Chrome (Flatpak blocks external CRX installs; use Load unpacked or native .deb/.rpm Chrome)")
fi

echo ""
if [ "${#INSTALLED[@]}" -gt 0 ]; then
  echo "OneClick v${VERSION} (${EXT_ID}) installed for:"
  for b in "${INSTALLED[@]}"; do
    echo "  - $b"
  done
  if [ "${#CLEARED_NOTES[@]}" -gt 0 ]; then
    echo ""
    for n in "${CLEARED_NOTES[@]}"; do
      echo "  * $n"
    done
  fi
  if [ "${#WARNINGS[@]}" -gt 0 ]; then
    echo ""
    for w in "${WARNINGS[@]}"; do
      echo "WARNING: $w"
    done
  else
    echo ""
    echo "Next: Restart your browser (close all windows and reopen), then open YouTube."
  fi
else
  echo "No supported browser found (checked Google Chrome, Brave, Chromium, Vivaldi, Edge)." >&2
  exit 1
fi

if [ "${#FAILED[@]}" -gt 0 ]; then
  echo ""
  echo "Skipped:"
  for f in "${FAILED[@]}"; do
    echo "  - $f"
  done
fi
