#!/usr/bin/env bash
set -Eeuo pipefail

REPO="hrxhit/OneClick"
CRX_URL="${ONECLICK_CRX_URL:-https://github.com/${REPO}/releases/latest/download/oneclick.crx}"
KNOWN_ID="oopcmienlimnnkibmeekmlgcpklnjgbe"
UNINSTALL=0
DOCTOR=0
LOCAL_CRX=""
CURRENT_STAGE="initializing"

on_error() {
  local exit_code=$?
  local line_no="${1:-?}"
  if [ "${BASH_SUBSHELL:-0}" -gt 0 ]; then
    exit "$exit_code"
  fi
  echo "" >&2
  echo "Error: OneClick installer failed during '${CURRENT_STAGE}' (line ${line_no}, exit ${exit_code})." >&2
  echo "Run diagnostics to inspect your browser setup:" >&2
  echo "  curl -sL hrxhit.github.io/oneclick | bash -s -- --doctor" >&2
  exit "$exit_code"
}
trap 'on_error $LINENO' ERR

while [ $# -gt 0 ]; do
  case "$1" in
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --doctor)
      DOCTOR=1
      shift
      ;;
    --crx)
      LOCAL_CRX="${2:-}"
      if [ -z "$LOCAL_CRX" ]; then
        echo "Error: --crx requires a file path." >&2
        exit 1
      fi
      shift 2
      ;;
    -h|--help)
      cat <<'EOF'
OneClick Linux Installer

Usage:
  curl -sL hrxhit.github.io/oneclick | bash
  curl -sL hrxhit.github.io/oneclick | bash -s -- --doctor
  curl -sL hrxhit.github.io/oneclick | bash -s -- --uninstall

Options:
  --crx <path>   Install from a local signed .crx file instead of downloading
  --doctor       Print read-only diagnostics for all detected browsers
  --uninstall    Remove OneClick external extension registrations
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $1 (try --help)" >&2
      exit 1
      ;;
  esac
done

OS="$(uname -s)"
if [ "$OS" != "Linux" ]; then
  echo "Auto-install via terminal is Linux-only (detected: $OS)."
  echo "On macOS/Windows, please follow the 60-second Load Unpacked steps at:"
  echo "  https://github.com/${REPO}#install-in-60-seconds"
  exit 1
fi

for cmd in python3; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: '$cmd' is required to run this installer." >&2
    exit 1
  fi
done

CONFIG_HOME="${CHROME_CONFIG_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}}"

run_sudo() {
  if [ "${EUID:-$(id -u)}" -eq 0 ]; then
    "$@"
  elif [ -r /dev/tty ]; then
    sudo "$@" < /dev/tty
  else
    sudo -n "$@"
  fi
}

ensure_sys_dir() {
  local dir="$1"
  run_sudo mkdir -p "$dir"
  # Guarantee traversal/read access even when host umask is 0027/0077.
  local cur="$dir"
  while [ "$cur" != "/" ] && [ "$cur" != "/usr" ] && [ "$cur" != "/usr/local" ] && [ "$cur" != "/usr/share" ] && [ "$cur" != "/opt" ]; do
    run_sudo chmod 755 "$cur" 2>/dev/null || true
    cur="$(dirname "$cur")"
  done
}

write_json() {
  local target="$1"
  local crx_path="$2"
  local version="$3"
  local use_sudo="${4:-0}"
  local content
  content="$(printf '{\n  "external_crx": "%s",\n  "external_version": "%s"\n}' "$crx_path" "$version")"
  if [ "$use_sudo" = "1" ]; then
    ensure_sys_dir "$(dirname "$target")"
    printf '%s\n' "$content" | run_sudo tee "$target" >/dev/null
    run_sudo chmod 644 "$target"
  else
    mkdir -p "$(dirname "$target")"
    printf '%s\n' "$content" > "$target"
    chmod 644 "$target"
  fi
}

get_running_pid() {
  local user_data_dir="$1"
  local lock_path="${user_data_dir}/SingletonLock"
  if [ -L "$lock_path" ]; then
    local lock_target pid
    lock_target="$(readlink "$lock_path" 2>/dev/null || true)"
    pid="${lock_target##*-}"
    if [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null; then
      printf '%s' "$pid"
      return 0
    fi
  fi
  return 1
}

clear_external_blocklist() {
  local user_data_dir="$1"
  local ext_id="$2"
  local label="$3"
  [ -d "$user_data_dir" ] || return 0

  local pid=""
  local is_running=0
  if pid="$(get_running_pid "$user_data_dir")"; then
    is_running=1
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
      WARNINGS+=("${label}: OneClick was previously removed in the browser UI, so it won't auto-reinstall while ${label} is open (PID ${pid}). Close ${label} completely and re-run this command once.")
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

verify_registration() {
  local json_path="$1"
  local crx_path="$2"
  if [ ! -r "$json_path" ]; then
    echo "descriptor unreadable: $json_path"
    return 1
  fi
  if [ ! -r "$crx_path" ] || [ ! -s "$crx_path" ]; then
    echo "CRX unreadable or empty: $crx_path"
    return 1
  fi
  if ! python3 - "$json_path" <<'PY'
import json, sys
d = json.load(open(sys.argv[1], "r", encoding="utf-8"))
assert d.get("external_crx") and d.get("external_version")
PY
  then
    echo "invalid JSON descriptor: $json_path"
    return 1
  fi
  return 0
}

note_running_browser() {
  local user_data_dir="$1"
  local label="$2"
  local pid=""
  if pid="$(get_running_pid "$user_data_dir")"; then
    RUNNING_BROWSERS+=("${label} (PID ${pid})")
  fi
}

install_user_browser() {
  local label="$1"
  local user_data_dir="$2"
  local crx_dest="$3"
  local src_crx="$4"
  local ext_id="$5"
  local version="$6"
  local json_path="${user_data_dir}/External Extensions/${ext_id}.json"

  mkdir -p "$(dirname "$crx_dest")"
  cp -f "$src_crx" "$crx_dest"
  chmod 644 "$crx_dest"
  write_json "$json_path" "$crx_dest" "$version" 0

  local err=""
  if ! err="$(verify_registration "$json_path" "$crx_dest")"; then
    FAILED+=("${label} (${err})")
    return 0
  fi

  clear_external_blocklist "$user_data_dir" "$ext_id" "$label"
  note_running_browser "$user_data_dir" "$label"
  INSTALLED+=("$label")
}

is_non_snap_cmd() {
  local name="$1"
  local p=""
  p="$(command -v "$name" 2>/dev/null || true)"
  [ -n "$p" ] || return 1
  case "$p" in
    /snap/*) return 1 ;;
  esac
  if [ -r "$p" ] && head -c 512 "$p" 2>/dev/null | grep -q '/snap/'; then
    return 1
  fi
  return 0
}

snap_installed() {
  local name="$1"
  command -v snap >/dev/null 2>&1 && snap list "$name" >/dev/null 2>&1
}

flatpak_installed() {
  local app_id="$1"
  command -v flatpak >/dev/null 2>&1 && flatpak info "$app_id" >/dev/null 2>&1
}

inspect_profile_state() {
  local label="$1"
  local json_path="$2"
  local user_data_dir="$3"
  local ext_id="$4"

  echo "[$label]"
  if [ -r "$json_path" ]; then
    local crx_ref
    crx_ref="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("external_crx","?"))' "$json_path" 2>/dev/null || echo "invalid json")"
    echo "  descriptor : OK ($json_path)"
    if [ -r "$crx_ref" ] && [ -s "$crx_ref" ]; then
      echo "  crx file   : OK ($crx_ref)"
    else
      echo "  crx file   : MISSING/UNREADABLE ($crx_ref)"
    fi
  else
    echo "  descriptor : MISSING ($json_path)"
  fi

  local pid=""
  if pid="$(get_running_pid "$user_data_dir")"; then
    echo "  process    : RUNNING (PID $pid)"
  else
    echo "  process    : closed"
  fi

  if [ -d "$user_data_dir" ]; then
    python3 - "$user_data_dir" "$ext_id" <<'PY'
import glob, json, os, sys
udir, ext_id = sys.argv[1], sys.argv[2]
prefs = sorted(glob.glob(os.path.join(udir, "*", "Preferences")))
if not prefs:
    print("  profiles   : none initialized yet")
for p in prefs:
    prof = os.path.basename(os.path.dirname(p))
    try:
        d = json.load(open(p, "r", encoding="utf-8"))
    except Exception as e:
        print(f"  profile {prof}: unreadable Preferences ({e})")
        continue
    exts = d.get("extensions", {})
    uninst = exts.get("external_uninstalls") or []
    blocked = ext_id in uninst
    entry = (exts.get("settings") or {}).get(ext_id)
    if isinstance(entry, dict) and entry.get("manifest"):
        ver = entry["manifest"].get("version", "?")
        dis = entry.get("disable_reasons")
        print(f"  profile {prof}: INSTALLED v{ver} (disable_reasons={dis}, blocked={blocked})")
    else:
        print(f"  profile {prof}: NOT INSTALLED (blocked_by_external_uninstalls={blocked})")
PY
  else
    echo "  profiles   : directory not created yet ($user_data_dir)"
  fi
}

if [ "$DOCTOR" = "1" ]; then
  CURRENT_STAGE="running diagnostics"
  echo "OneClick Linux Diagnostics"
  echo "  OS           : $(uname -srm)"
  echo "  umask        : $(umask)"
  echo "  CONFIG_HOME  : $CONFIG_HOME"
  echo "  Extension ID : $KNOWN_ID"
  echo ""

  found_any=0
  [ -d "$CONFIG_HOME/BraveSoftware/Brave-Browser" ] && { found_any=1; inspect_profile_state "Brave" "$CONFIG_HOME/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" "$CONFIG_HOME/BraveSoftware/Brave-Browser" "$KNOWN_ID"; }
  [ -d "$CONFIG_HOME/BraveSoftware/Brave-Browser-Beta" ] && { found_any=1; inspect_profile_state "Brave Beta" "$CONFIG_HOME/BraveSoftware/Brave-Browser-Beta/External Extensions/${KNOWN_ID}.json" "$CONFIG_HOME/BraveSoftware/Brave-Browser-Beta" "$KNOWN_ID"; }
  [ -d "$CONFIG_HOME/BraveSoftware/Brave-Browser-Nightly" ] && { found_any=1; inspect_profile_state "Brave Nightly" "$CONFIG_HOME/BraveSoftware/Brave-Browser-Nightly/External Extensions/${KNOWN_ID}.json" "$CONFIG_HOME/BraveSoftware/Brave-Browser-Nightly" "$KNOWN_ID"; }
  [ -d "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser" ] && { found_any=1; inspect_profile_state "Brave (Snap)" "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser" "$KNOWN_ID"; }
  [ -d "$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser" ] && { found_any=1; inspect_profile_state "Brave (Flatpak)" "$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" "$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser" "$KNOWN_ID"; }
  [ -d "$CONFIG_HOME/chromium" ] && { found_any=1; inspect_profile_state "Chromium" "$CONFIG_HOME/chromium/External Extensions/${KNOWN_ID}.json" "$CONFIG_HOME/chromium" "$KNOWN_ID"; }
  [ -d "$HOME/snap/chromium/current/.config/chromium" ] && { found_any=1; inspect_profile_state "Chromium (Snap)" "$HOME/snap/chromium/current/.config/chromium/External Extensions/${KNOWN_ID}.json" "$HOME/snap/chromium/current/.config/chromium" "$KNOWN_ID"; }
  [ -d "$HOME/.var/app/org.chromium.Chromium/config/chromium" ] && { found_any=1; inspect_profile_state "Chromium (Flatpak)" "$HOME/.var/app/org.chromium.Chromium/config/chromium/External Extensions/${KNOWN_ID}.json" "$HOME/.var/app/org.chromium.Chromium/config/chromium" "$KNOWN_ID"; }
  [ -d "$CONFIG_HOME/vivaldi" ] && { found_any=1; inspect_profile_state "Vivaldi" "$CONFIG_HOME/vivaldi/External Extensions/${KNOWN_ID}.json" "$CONFIG_HOME/vivaldi" "$KNOWN_ID"; }
  if [ -d "$CONFIG_HOME/google-chrome" ] || is_non_snap_cmd google-chrome || is_non_snap_cmd google-chrome-stable; then
    found_any=1
    inspect_profile_state "Google Chrome" "/usr/share/google-chrome/extensions/${KNOWN_ID}.json" "$CONFIG_HOME/google-chrome" "$KNOWN_ID"
  fi
  if [ -d "$CONFIG_HOME/microsoft-edge" ] || is_non_snap_cmd microsoft-edge || is_non_snap_cmd microsoft-edge-stable; then
    found_any=1
    inspect_profile_state "Microsoft Edge" "/usr/share/microsoft-edge/extensions/${KNOWN_ID}.json" "$CONFIG_HOME/microsoft-edge" "$KNOWN_ID"
  fi

  if [ "$found_any" = "0" ]; then
    echo "No supported Chromium browser profile directories found."
  fi
  exit 0
fi

if [ "$UNINSTALL" = "1" ]; then
  CURRENT_STAGE="uninstalling"
  echo "Removing OneClick..."
  for f in \
    "$CONFIG_HOME/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" \
    "$CONFIG_HOME/BraveSoftware/Brave-Browser-Beta/External Extensions/${KNOWN_ID}.json" \
    "$CONFIG_HOME/BraveSoftware/Brave-Browser-Nightly/External Extensions/${KNOWN_ID}.json" \
    "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" \
    "$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser/External Extensions/${KNOWN_ID}.json" \
    "$CONFIG_HOME/chromium/External Extensions/${KNOWN_ID}.json" \
    "$HOME/snap/chromium/current/.config/chromium/External Extensions/${KNOWN_ID}.json" \
    "$HOME/.var/app/org.chromium.Chromium/config/chromium/External Extensions/${KNOWN_ID}.json" \
    "$CONFIG_HOME/vivaldi/External Extensions/${KNOWN_ID}.json" \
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
      run_sudo rm -f "$sysf" || echo "Warning: could not remove $sysf (sudo required)." >&2
    fi
  done

  echo "Done. Restart your browser to finish removing OneClick."
  exit 0
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
CRX_TMP="${TMP_DIR}/oneclick.crx"

if [ -n "$LOCAL_CRX" ]; then
  CURRENT_STAGE="reading local CRX"
  if [ ! -f "$LOCAL_CRX" ]; then
    echo "Error: local CRX not found: $LOCAL_CRX" >&2
    exit 1
  fi
  cp -f "$LOCAL_CRX" "$CRX_TMP"
else
  CURRENT_STAGE="downloading CRX"
  if ! command -v curl >/dev/null 2>&1; then
    echo "Error: 'curl' is required to download OneClick." >&2
    exit 1
  fi
  echo "Downloading OneClick..."
  if ! curl -fsSL --connect-timeout 10 --max-time 60 "$CRX_URL" -o "$CRX_TMP"; then
    echo "Error: failed to download OneClick from:" >&2
    echo "  $CRX_URL" >&2
    echo "Check your internet connection or GitHub access and retry." >&2
    exit 1
  fi
fi

CURRENT_STAGE="verifying CRX3 package"
META="$(python3 - "$CRX_TMP" <<'PY'
import hashlib, io, json, struct, sys, zipfile

data = open(sys.argv[1], "rb").read()
if len(data) < 16 or data[:4] != b"Cr24":
    raise SystemExit("Downloaded file is not a valid CRX3 archive")
ver, hlen = struct.unpack("<II", data[4:12])
if ver != 3 or 12 + hlen >= len(data):
    raise SystemExit(f"Unsupported or truncated CRX archive (version {ver})")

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
RUNNING_BROWSERS=()

CURRENT_STAGE="registering user browsers"

# Brave (native .deb/.rpm & Beta/Nightly)
if [ -d "$CONFIG_HOME/BraveSoftware/Brave-Browser" ] || is_non_snap_cmd brave-browser || is_non_snap_cmd brave; then
  install_user_browser "Brave" \
    "$CONFIG_HOME/BraveSoftware/Brave-Browser" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi
if [ -d "$CONFIG_HOME/BraveSoftware/Brave-Browser-Beta" ] || is_non_snap_cmd brave-browser-beta; then
  install_user_browser "Brave Beta" \
    "$CONFIG_HOME/BraveSoftware/Brave-Browser-Beta" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi
if [ -d "$CONFIG_HOME/BraveSoftware/Brave-Browser-Nightly" ] || is_non_snap_cmd brave-browser-nightly; then
  install_user_browser "Brave Nightly" \
    "$CONFIG_HOME/BraveSoftware/Brave-Browser-Nightly" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Brave (Snap) — never create ~/snap/brave/current before Snap's first run.
if [ -d "$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser" ] || [ -L "$HOME/snap/brave/current" ]; then
  SNAP_BRAVE_DIR="$HOME/snap/brave/current/.config/BraveSoftware/Brave-Browser"
  install_user_browser "Brave (Snap)" \
    "$SNAP_BRAVE_DIR" \
    "${SNAP_BRAVE_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
elif snap_installed brave; then
  FAILED+=("Brave (Snap): open Brave once first so Snap creates its profile folder, then re-run")
fi

# Brave (Flatpak)
if [ -d "$HOME/.var/app/com.brave.Browser" ] || flatpak_installed com.brave.Browser; then
  FP_BRAVE_DIR="$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser"
  install_user_browser "Brave (Flatpak)" \
    "$FP_BRAVE_DIR" \
    "${FP_BRAVE_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (native)
if [ -d "$CONFIG_HOME/chromium" ] || is_non_snap_cmd chromium || is_non_snap_cmd chromium-browser; then
  install_user_browser "Chromium" \
    "$CONFIG_HOME/chromium" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Chromium (Snap) — never create ~/snap/chromium/current before Snap's first run.
if [ -d "$HOME/snap/chromium/current/.config/chromium" ] || [ -L "$HOME/snap/chromium/current" ]; then
  SNAP_CHROMIUM_DIR="$HOME/snap/chromium/current/.config/chromium"
  install_user_browser "Chromium (Snap)" \
    "$SNAP_CHROMIUM_DIR" \
    "${SNAP_CHROMIUM_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
elif snap_installed chromium; then
  FAILED+=("Chromium (Snap): open Chromium once first so Snap creates its profile folder, then re-run")
fi

# Chromium (Flatpak)
if [ -d "$HOME/.var/app/org.chromium.Chromium" ] || flatpak_installed org.chromium.Chromium; then
  FP_CHROMIUM_DIR="$HOME/.var/app/org.chromium.Chromium/config/chromium"
  install_user_browser "Chromium (Flatpak)" \
    "$FP_CHROMIUM_DIR" \
    "${FP_CHROMIUM_DIR}/OneClick/oneclick.crx" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

# Vivaldi
if [ -d "$CONFIG_HOME/vivaldi" ] || is_non_snap_cmd vivaldi || is_non_snap_cmd vivaldi-stable; then
  install_user_browser "Vivaldi" \
    "$CONFIG_HOME/vivaldi" \
    "$USER_CRX" "$CRX_TMP" "$EXT_ID" "$VERSION"
fi

CURRENT_STAGE="registering system browsers"

# Google Chrome & Microsoft Edge require system-wide extension dir (sudo).
NEED_SYS_CRX=0
HAS_CHROME=0
HAS_EDGE=0
if is_non_snap_cmd google-chrome || is_non_snap_cmd google-chrome-stable || is_non_snap_cmd google-chrome-beta || is_non_snap_cmd google-chrome-unstable || [ -d /opt/google/chrome ] || [ -d "$CONFIG_HOME/google-chrome" ]; then
  HAS_CHROME=1
  NEED_SYS_CRX=1
fi
if is_non_snap_cmd microsoft-edge || is_non_snap_cmd microsoft-edge-stable || is_non_snap_cmd microsoft-edge-beta || [ -d /opt/microsoft/msedge ] || [ -d "$CONFIG_HOME/microsoft-edge" ]; then
  HAS_EDGE=1
  NEED_SYS_CRX=1
fi

if [ "$NEED_SYS_CRX" = "1" ]; then
  SYS_CRX="/usr/local/share/oneclick/oneclick.crx"
  echo "System browser detected (Chrome/Edge) — sudo needed to register external extension."
  if ensure_sys_dir /usr/local/share/oneclick && run_sudo cp -f "$CRX_TMP" "$SYS_CRX" && run_sudo chmod 644 "$SYS_CRX"; then
    if [ "$HAS_CHROME" = "1" ]; then
      CHROME_JSON="/usr/share/google-chrome/extensions/${EXT_ID}.json"
      write_json "$CHROME_JSON" "$SYS_CRX" "$VERSION" 1
      if err="$(verify_registration "$CHROME_JSON" "$SYS_CRX")"; then
        for udir in "$CONFIG_HOME/google-chrome" "$CONFIG_HOME/google-chrome-beta" "$CONFIG_HOME/google-chrome-unstable"; do
          clear_external_blocklist "$udir" "$EXT_ID" "Google Chrome"
          note_running_browser "$udir" "Google Chrome"
        done
        INSTALLED+=("Google Chrome")
      else
        FAILED+=("Google Chrome (${err})")
      fi
    fi
    if [ "$HAS_EDGE" = "1" ]; then
      EDGE_JSON="/usr/share/microsoft-edge/extensions/${EXT_ID}.json"
      write_json "$EDGE_JSON" "$SYS_CRX" "$VERSION" 1
      if err="$(verify_registration "$EDGE_JSON" "$SYS_CRX")"; then
        for udir in "$CONFIG_HOME/microsoft-edge" "$CONFIG_HOME/microsoft-edge-beta"; do
          clear_external_blocklist "$udir" "$EXT_ID" "Microsoft Edge"
          note_running_browser "$udir" "Microsoft Edge"
        done
        INSTALLED+=("Microsoft Edge")
      else
        FAILED+=("Microsoft Edge (${err})")
      fi
    fi
  else
    [ "$HAS_CHROME" = "1" ] && FAILED+=("Google Chrome (sudo failed or cancelled; re-run with sudo access)")
    [ "$HAS_EDGE" = "1" ] && FAILED+=("Microsoft Edge (sudo failed or cancelled; re-run with sudo access)")
  fi
fi

if [ -d "$HOME/.var/app/com.google.Chrome" ] || flatpak_installed com.google.Chrome; then
  FAILED+=("Google Chrome (Flatpak blocks external CRX installs; use Load unpacked from GitHub ZIP or native .deb/.rpm Chrome)")
fi

echo ""
if [ "${#INSTALLED[@]}" -gt 0 ]; then
  echo "OneClick v${VERSION} installed for:"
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
  elif [ "${#RUNNING_BROWSERS[@]}" -gt 0 ]; then
    echo ""
    echo "Action needed — these browsers are still running:"
    for rb in "${RUNNING_BROWSERS[@]}"; do
      echo "  ! $rb"
    done
    echo "Fully quit them (Ctrl+Q or close background tray apps) and reopen so OneClick loads."
  else
    echo ""
    echo "Next: Open your browser and visit YouTube."
    echo "Tip: Look inside the puzzle-piece Extensions menu if the icon isn't pinned yet."
  fi
else
  echo "Error: OneClick was not installed for any browser." >&2
  if [ "${#FAILED[@]}" -gt 0 ]; then
    for f in "${FAILED[@]}"; do
      echo "  - $f" >&2
    done
  else
    echo "  No supported Chromium browser found (checked Google Chrome, Brave, Chromium, Vivaldi, Edge)." >&2
    echo "  If you use another browser or custom path, use Load unpacked: https://github.com/${REPO}#install-in-60-seconds" >&2
  fi
  exit 1
fi

if [ "${#FAILED[@]}" -gt 0 ]; then
  echo ""
  echo "Skipped / Failed:"
  for f in "${FAILED[@]}"; do
    echo "  - $f"
  done
fi
