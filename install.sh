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
  curl -fsSL https://raw.githubusercontent.com/hrxhit/OneClick/main/install.sh | bash
  curl -fsSL https://raw.githubusercontent.com/hrxhit/OneClick/main/install.sh | bash -s -- --uninstall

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

install_user_browser() {
  local label="$1"
  local ext_dir="$2"
  local crx_dest="$3"
  local src_crx="$4"
  local ext_id="$5"
  local version="$6"

  mkdir -p "$(dirname "$crx_dest")"
  cp -f "$src_crx" "$crx_dest"
  chmod 644 "$crx_dest"
  write_json "${ext_dir}/${ext_id}.json" "$crx_dest" "$version" 0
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

# Brave (native .deb/.rpm)
if [ -d "$HOME/.config/BraveSoftware/Brave-Browser" ] || { command -v brave-browser >/dev/null 2>&1 && [ "$(command -v brave-browser)" != "/snap/bin/brave-browser" ]; } || { command -v brave >/dev/null 2>&1 && [ "$(command -v brave)" != "/snap/bin/brave" ]; }; then
  install_user_browser "Brave" \
    "$HOME/.config/BraveSoftware/Brave-Browser/External Extensions" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Brave (Snap)
if [ -d "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser" ] || (command -v snap >/dev/null 2>&1 && snap list brave >/dev/null 2>&1); then
  SNAP_BRAVE_DIR="$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser"
  install_user_browser "Brave (Snap)" \
    "${SNAP_BRAVE_DIR}/External Extensions" \
    "${SNAP_BRAVE_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Brave (Flatpak)
if [ -d "$HOME/.var/app/com.brave.Browser" ] || (command -v flatpak >/dev/null 2>&1 && flatpak info com.brave.Browser >/dev/null 2>&1); then
  FP_BRAVE_DIR="$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser"
  install_user_browser "Brave (Flatpak)" \
    "${FP_BRAVE_DIR}/External Extensions" \
    "${FP_BRAVE_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (native)
if [ -d "$HOME/.config/chromium" ] || { command -v chromium >/dev/null 2>&1 && [ "$(command -v chromium)" != "/snap/bin/chromium" ]; } || { command -v chromium-browser >/dev/null 2>&1 && [ "$(command -v chromium-browser)" != "/snap/bin/chromium" ]; }; then
  install_user_browser "Chromium" \
    "$HOME/.config/chromium/External Extensions" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (Snap)
if [ -d "$HOME/snap/chromium/current/.config/chromium" ] || (command -v snap >/dev/null 2>&1 && snap list chromium >/dev/null 2>&1); then
  SNAP_CHROMIUM_DIR="$HOME/snap/chromium/current/.config/chromium"
  install_user_browser "Chromium (Snap)" \
    "${SNAP_CHROMIUM_DIR}/External Extensions" \
    "${SNAP_CHROMIUM_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (Flatpak)
if [ -d "$HOME/.var/app/org.chromium.Chromium" ] || (command -v flatpak >/dev/null 2>&1 && flatpak info org.chromium.Chromium >/dev/null 2>&1); then
  FP_CHROMIUM_DIR="$HOME/.var/app/org.chromium.Chromium/config/chromium"
  install_user_browser "Chromium (Flatpak)" \
    "${FP_CHROMIUM_DIR}/External Extensions" \
    "${FP_CHROMIUM_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Vivaldi
if [ -d "$HOME/.config/vivaldi" ] || command -v vivaldi >/dev/null 2>&1; then
  install_user_browser "Vivaldi" \
    "$HOME/.config/vivaldi/External Extensions" \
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
      INSTALLED+=("Google Chrome")
    fi
    if [ "$HAS_EDGE" = "1" ]; then
      write_json "/usr/share/microsoft-edge/extensions/${EXT_ID}.json" "$SYS_CRX" "$VERSION" 1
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
  echo ""
  echo "Next: Restart your browser (close all windows and reopen), then open YouTube."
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
