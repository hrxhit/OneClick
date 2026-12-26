#!/usr/bin/env python3
"""Package OneClick into a signed CRX3 archive and update updates.xml."""

import argparse
import hashlib
import io
import json
import os
import pathlib
import struct
import subprocess
import sys
import zipfile

REPO = "hrxhit/OneClick"
RUNTIME_FILES = [
    "manifest.json",
    "background.js",
    "content.js",
    "content.css",
    "inject.js",
    "popup.html",
    "popup.css",
    "popup.js",
]


def _pb_varint(n: int) -> bytes:
    out = bytearray()
    while True:
        byte = n & 0x7F
        n >>= 7
        if n:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            break
    return bytes(out)


def _pb_bytes(field_no: int, data: bytes) -> bytes:
    tag = (field_no << 3) | 2
    return _pb_varint(tag) + _pb_varint(len(data)) + data


def extension_id_from_pubkey(pub_der: bytes) -> str:
    digest = hashlib.sha256(pub_der).hexdigest()[:32]
    return "".join(chr(ord("a") + int(ch, 16)) for ch in digest)


def build_zip_bytes(repo_root: pathlib.Path, strip_update_url: bool = False) -> tuple[bytes, str]:
    manifest = json.loads((repo_root / "manifest.json").read_text(encoding="utf-8"))
    version = manifest["version"]

    files: list[pathlib.Path] = []
    for rel in RUNTIME_FILES:
        p = repo_root / rel
        if not p.is_file():
            raise FileNotFoundError(f"Missing runtime file: {p}")
        files.append(p)

    icons_dir = repo_root / "icons"
    if icons_dir.is_dir():
        files.extend(sorted(p for p in icons_dir.rglob("*") if p.is_file()))

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for p in files:
            arcname = p.relative_to(repo_root).as_posix()
            raw = p.read_bytes()
            if strip_update_url and arcname == "manifest.json":
                cleaned = dict(manifest)
                cleaned.pop("update_url", None)
                raw = (json.dumps(cleaned, indent=2) + "\n").encode("utf-8")
            zi = zipfile.ZipInfo(arcname, date_time=(2026, 1, 1, 0, 0, 0))
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.external_attr = (0o644 & 0xFFFF) << 16
            zf.writestr(zi, raw)

    return buf.getvalue(), version


def sign_crx3(zip_bytes: bytes, pem_path: pathlib.Path) -> tuple[bytes, str]:
    pub_der = subprocess.check_output(
        ["openssl", "rsa", "-in", str(pem_path), "-pubout", "-outform", "DER"],
        stderr=subprocess.DEVNULL,
    )
    crx_id_bytes = hashlib.sha256(pub_der).digest()[:16]
    ext_id = extension_id_from_pubkey(pub_der)

    signed_header_data = _pb_bytes(1, crx_id_bytes)
    to_sign = (
        b"CRX3 SignedData\x00"
        + struct.pack("<I", len(signed_header_data))
        + signed_header_data
        + zip_bytes
    )

    sig = subprocess.run(
        ["openssl", "dgst", "-sha256", "-sign", str(pem_path)],
        input=to_sign,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    ).stdout

    proof = _pb_bytes(1, pub_der) + _pb_bytes(2, sig)
    header = _pb_bytes(2, proof) + _pb_bytes(10000, signed_header_data)
    crx = b"Cr24" + struct.pack("<II", 3, len(header)) + header + zip_bytes
    return crx, ext_id


def write_updates_xml(xml_path: pathlib.Path, ext_id: str, version: str, highlight: str = "") -> None:
    crx_url = f"https://github.com/{REPO}/releases/latest/download/oneclick.crx"
    safe_highlight = " ".join(highlight.replace("--", "-").split())
    highlight_line = f"  <!-- highlight: {safe_highlight} -->\n" if safe_highlight else ""
    xml = (
        "<?xml version='1.0' encoding='UTF-8'?>\n"
        "<gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>\n"
        f"{highlight_line}"
        f"  <app appid='{ext_id}'>\n"
        f"    <updatecheck codebase='{crx_url}' version='{version}' />\n"
        "  </app>\n"
        "</gupdate>\n"
    )
    xml_path.write_text(xml, encoding="utf-8")


def main() -> int:
    repo_root = pathlib.Path(__file__).resolve().parent.parent
    default_key = pathlib.Path.home() / ".config" / "oneclick" / "signing.pem"

    parser = argparse.ArgumentParser(description="Build OneClick CRX3 and updates.xml.")
    parser.add_argument("--key", type=pathlib.Path, default=default_key, help="Path to RSA PEM key")
    parser.add_argument("--out-dir", type=pathlib.Path, default=repo_root / "dist", help="Output directory")
    parser.add_argument("--highlight", default="", help="Short main-feature highlight written into updates.xml")
    parser.add_argument("--webstore-zip", action="store_true", help="Also write a Web Store ZIP without update_url")
    args = parser.parse_args()

    if not args.key.is_file():
        print(f"Error: signing key not found at {args.key}", file=sys.stderr)
        return 1

    args.out_dir.mkdir(parents=True, exist_ok=True)
    crx_path = args.out_dir / "oneclick.crx"

    zip_bytes, version = build_zip_bytes(repo_root, strip_update_url=False)
    crx_bytes, ext_id = sign_crx3(zip_bytes, args.key)
    crx_path.write_bytes(crx_bytes)
    os.chmod(crx_path, 0o644)

    updates_path = repo_root / "updates.xml"
    write_updates_xml(updates_path, ext_id, version, args.highlight)

    print(f"Version:      {version}")
    print(f"Extension ID: {ext_id}")
    print(f"CRX3:         {crx_path} ({len(crx_bytes)} bytes)")
    print(f"Updates XML:  {updates_path}")

    if args.webstore_zip:
        ws_bytes, _ = build_zip_bytes(repo_root, strip_update_url=True)
        ws_path = args.out_dir / "oneclick-webstore.zip"
        ws_path.write_bytes(ws_bytes)
        print(f"WebStore ZIP: {ws_path} ({len(ws_bytes)} bytes)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
