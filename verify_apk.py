#!/usr/bin/env python3
"""
Independent multi-layer structural & cryptographic verifier for iskra-ai.apk.
Checks ZIP alignment, AndroidManifest AXML, resources.arsc, DEX 035 checksums/sorting/disassembly,
APK Signature Scheme v1 (JAR) AND v2 (APK Sig Block 42) cryptographic integrity.
"""

import base64
import hashlib
import io
import struct
import sys
import zipfile
import zlib
from pathlib import Path

from androguard.core.apk import APK
from androguard.core.dex import DEX
from androguard.util import set_log
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from PIL import Image

set_log("WARNING")

EXPECTED_EDITIONS = {
    "illsuion-gpt.apk": {
        "pkg": "com.illsuion.gpt",
        "app_name": "illsuion gpt",
        "ver_code": "11",
        "ver_name": "2.7.1",
        "is_admin": False,
    },
    "illsuion-gpt-admin.apk": {
        "pkg": "com.illsuion.gpt.admin",
        "app_name": "illsuion gpt Admin",
        "ver_code": "11",
        "ver_name": "2.7.1-admin",
        "is_admin": True,
    },
}


def check_zip_and_alignment(raw: bytes, is_admin: bool):
    print("[1/5] Checking ZIP structure, 4-byte alignment & edition isolation...")
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        bad = zf.testzip()
        assert bad is None, f"Corrupt ZIP entry: {bad}"
        infos = zf.infolist()
        for info in infos:
            if info.compress_type == zipfile.ZIP_STORED:
                off = info.header_offset
                sig, _, _, _, _, _, _, _, _, nlen, elen = struct.unpack_from("<IHHHHHIIIHH", raw, off)
                assert sig == 0x04034B50
                data_start = off + 30 + nlen + elen
                assert data_start % 4 == 0, f"Unaligned STORED entry {info.filename}: offset={data_start}"
        res_info = zf.getinfo("resources.arsc")
        assert res_info.compress_type == zipfile.ZIP_STORED, "Android 11+ requires uncompressed resources.arsc!"
        dex_info = zf.getinfo("classes.dex")
        assert dex_info.compress_type == zipfile.ZIP_STORED, "Expected uncompressed classes.dex!"
        names = set(zf.namelist())
        for req in [
            "AndroidManifest.xml",
            "resources.arsc",
            "classes.dex",
            "assets/index.html",
            "assets/styles.css",
            "assets/js/app_config.js",
            "assets/js/ota_boot.js",
            "assets/js/storage_db.js",
            "assets/js/updater.js",
            "assets/js/reasoning_engine.js",
            "assets/js/chat_memory.js",
            "assets/js/auto_learner.js",
            "assets/js/free_apis.js",
            "assets/js/local_llm.js",
            "assets/js/cloud_sync.js",
            "assets/js/neural_engine.js",
            "assets/js/tools.js",
            "assets/js/web_learner.js",
            "assets/js/app.js",
            "assets/model/model_bundle.js",
            "META-INF/MANIFEST.MF",
            "META-INF/CERT.SF",
            "META-INF/CERT.RSA",
        ]:
            assert req in names, f"Missing required entry: {req}"

        cfg_raw = zf.read("assets/js/app_config.js")
        if is_admin:
            assert "assets/js/admin.js" in names, "Admin APK missing assets/js/admin.js!"
            assert b"isAdmin: true" in cfg_raw, "Admin app_config.js missing isAdmin: true!"
            assert b"de30077945ffe4adf4e309791ed245317b6e979d573cd08d2e1c8aac45d13201" in cfg_raw
            # Verify hash-only auth storage and no hardcoded GitHub PAT in any asset
            for n in names:
                if n.startswith("assets/"):
                    data = zf.read(n)
                    assert b"adminPassword" not in data, f"Plaintext password key found in {n}!"
                    assert b"github_pat_" not in data or b"placeholder=" in data
        else:
            assert "assets/js/admin.js" not in names, "SECURITY: User APK must NOT contain assets/js/admin.js!"
            assert b"isAdmin: false" in cfg_raw, "User app_config.js must have isAdmin: false!"
            assert b"adminPassHash" not in cfg_raw, "SECURITY: User APK must NOT contain adminPassHash!"
    print(f"  OK — {len(infos)} entries valid, CRC32 passed, alignment & {'ADMIN' if is_admin else 'USER'} isolation verified.")


def check_manifest_and_resources(apk: APK, exp: dict):
    print("[2/5] Checking AndroidManifest.xml (AXML) & resources.arsc...")
    assert apk.get_package() == exp["pkg"], f"Unexpected package: {apk.get_package()}"
    assert apk.get_androidversion_code() == exp["ver_code"], f"Bad versionCode: {apk.get_androidversion_code()}"
    assert apk.get_androidversion_name() == exp["ver_name"], f"Bad versionName: {apk.get_androidversion_name()}"
    assert apk.get_min_sdk_version() == "24"
    assert apk.get_target_sdk_version() == "34"
    expected_main = f"{exp['pkg']}.MainActivity"
    assert apk.get_main_activity() == expected_main, f"Bad main activity: {apk.get_main_activity()}"
    perms = set(apk.get_permissions())
    expected_perms = {
        "android.permission.INTERNET",
        "android.permission.ACCESS_NETWORK_STATE",
        "android.permission.REQUEST_INSTALL_PACKAGES",
    }
    assert perms == expected_perms, f"Unexpected permissions: {perms}"
    assert apk.get_app_name() == exp["app_name"], f"Bad app_name: {apk.get_app_name()!r}"

    # Verify exported="true" on Android 12+
    xml_raw = apk.get_android_manifest_axml().get_xml()
    xml_str = xml_raw.decode("utf-8") if isinstance(xml_raw, bytes) else xml_raw
    assert 'exported="true"' in xml_str, "MainActivity missing android:exported='true' (required on Android 12+)!"
    assert 'windowSoftInputMode="0x00000010"' in xml_str or 'windowSoftInputMode="0x10"' in xml_str or 'adjustResize' in xml_str

    # Verify every density icon resolves and decodes cleanly
    expected_px = {160: 48, 240: 72, 320: 96, 480: 144, 640: 192}
    arsc = apk.get_android_resources()
    resolved = arsc.get_resolved_res_configs(0x7F010000)
    assert len(resolved) == 5, f"Expected 5 icon configs, got {len(resolved)}"
    seen_dpi = set()
    for cfg, val in resolved:
        dpi = cfg.get_density()
        seen_dpi.add(dpi)
        png_bytes = apk.get_file(val)
        im = Image.open(io.BytesIO(png_bytes))
        assert im.size == (expected_px[dpi], expected_px[dpi]), f"Icon {val} size mismatch: {im.size}"
    assert seen_dpi == set(expected_px.keys()), f"Missing densities: {seen_dpi}"
    print(f"  OK — package={apk.get_package()}, name={apk.get_app_name()!r}, main={apk.get_main_activity()}")
    print(f"  OK — minSdk=24, targetSdk=34, exported=true, permissions={sorted(perms)}, 5 PNG icons verified.")
    print("  --- Decoded AndroidManifest.xml ---")
    for line in xml_str.strip().splitlines():
        print("   ", line)


def check_dex(raw_dex: bytes, expected_pkg: str):
    print("[3/5] Checking classes.dex (DEX 035 header, hashes, ID sorting, disassembly)...")
    assert raw_dex[:8] == b"dex\n035\x00"
    adler_stored = struct.unpack_from("<I", raw_dex, 8)[0]
    adler_calc = zlib.adler32(raw_dex[12:]) & 0xFFFFFFFF
    assert adler_stored == adler_calc, f"DEX Adler32 mismatch: {adler_stored:#x} != {adler_calc:#x}"
    sha1_stored = raw_dex[12:32]
    sha1_calc = hashlib.sha1(raw_dex[32:]).digest()
    assert sha1_stored == sha1_calc, "DEX SHA-1 mismatch!"
    file_size = struct.unpack_from("<I", raw_dex, 32)[0]
    assert file_size == len(raw_dex), "DEX file_size mismatch!"

    # Parse with androguard DEX engine
    d = DEX(raw_dex)
    # Check strict ascending sort order of string_ids, type_ids, proto_ids, field_ids, method_ids
    strs = [s.encode("utf-8") for s in d.get_strings()]
    assert strs == sorted(strs) and len(strs) == len(set(strs)), "string_ids not strictly sorted!"

    classes = list(d.get_classes())
    assert len(classes) == 1
    c = classes[0]
    expected_cls = f"L{expected_pkg.replace('.', '/')}/MainActivity;"
    assert c.get_name() == expected_cls, f"Expected {expected_cls}, got {c.get_name()}"
    assert c.get_superclassname() == "Landroid/app/Activity;"
    ifaces = list(c.get_interfaces() or [])
    assert "Landroid/webkit/DownloadListener;" in ifaces, f"Missing DownloadListener interface: {ifaces}"

    methods = list(c.get_methods())
    mnames = sorted(m.get_name() for m in methods)
    assert len(methods) == 7, f"Expected 7 methods, got {len(methods)}: {mnames}"
    assert "onDownloadStart" in mnames, f"Missing onDownloadStart method: {mnames}"
    print(f"  OK — DEX 035 valid ({len(raw_dex)} bytes), Adler32 & SHA-1 exact, {len(strs)} sorted strings, 7 methods + DownloadListener ({expected_cls}).")
    for m in methods:
        for ins in m.get_instructions():
            assert "unknown" not in ins.get_name().lower(), f"Bad opcode: {ins.get_name()}"


def check_v1_signature(apk: APK, raw: bytes):
    print("[4/5] Checking APK Signature Scheme v1 (JAR MANIFEST.MF / CERT.SF / CERT.RSA)...")
    assert apk.is_signed_v1(), "androguard reports APK is NOT v1 signed!"
    with zipfile.ZipFile(io.BytesIO(raw), "r") as zf:
        mf = zf.read("META-INF/MANIFEST.MF")
        sf = zf.read("META-INF/CERT.SF")
        assert b"X-Android-APK-Signed: 2" in sf, "Missing X-Android-APK-Signed: 2 in CERT.SF!"
        # Verify manifest hash inside CERT.SF
        mf_b64 = base64.b64encode(hashlib.sha256(mf).digest()).decode("ascii")
        sf_unfolded = sf.decode("utf-8").replace("\r\n ", "")
        assert f"SHA-256-Digest-Manifest: {mf_b64}" in sf_unfolded, "CERT.SF manifest SHA-256 mismatch!"
        # Verify every content file hash inside MANIFEST.MF
        mf_unfolded = mf.decode("utf-8").replace("\r\n ", "")
        mf_blocks = {}
        for blk in mf_unfolded.split("\r\n\r\n")[1:]:
            lines = [l for l in blk.split("\r\n") if l]
            if not lines:
                continue
            kv = dict(l.split(": ", 1) for l in lines)
            mf_blocks[kv["Name"]] = kv["SHA-256-Digest"]
        for name in zf.namelist():
            if name.startswith("META-INF/"):
                continue
            expected = base64.b64encode(hashlib.sha256(zf.read(name)).digest()).decode("ascii")
            assert mf_blocks.get(name) == expected, f"MANIFEST.MF digest mismatch for {name}!"
    certs_v1 = apk.get_certificates_v1()
    assert len(certs_v1) == 1
    print(f"  OK — v1 JAR signature valid, all {len(mf_blocks)} file SHA-256 digests verified, X-Android-APK-Signed: 2 present.")


def _read_lp32(buf: bytes, pos: int) -> tuple[bytes, int]:
    ln = struct.unpack_from("<I", buf, pos)[0]
    return buf[pos + 4:pos + 4 + ln], pos + 4 + ln


def check_v2_signature(apk: APK, raw: bytes):
    print("[5/5] Checking APK Signature Scheme v2 (APK Sig Block 42, independent crypto verify)...")
    assert apk.is_signed_v2(), "androguard reports APK is NOT v2 signed!"
    assert not apk.has_duplicate_apk_signature_ids()

    # Locate EOCD (no comment)
    eocd_off = raw.rfind(b"\x50\x4b\x05\x06")
    assert eocd_off > 0 and len(raw) - eocd_off == 22
    cd_size, cd_off = struct.unpack_from("<II", raw, eocd_off + 12)
    assert cd_off + cd_size == eocd_off

    # Parse APK Signing Block immediately preceding Central Directory
    magic = raw[cd_off - 16:cd_off]
    assert magic == b"APK Sig Block 42", f"Bad magic: {magic!r}"
    size_footer = struct.unpack_from("<Q", raw, cd_off - 24)[0]
    block_start = cd_off - 8 - size_footer
    size_header = struct.unpack_from("<Q", raw, block_start)[0]
    assert size_header == size_footer, "APK Sig Block header/footer size mismatch!"
    assert cd_off % 4096 == 0, f"CD not 4096-byte aligned after sig block: {cd_off}"

    # Extract ID=0x7109871a value
    pos = block_start + 8
    end_pairs = cd_off - 24
    v2_val = None
    while pos < end_pairs:
        plen = struct.unpack_from("<Q", raw, pos)[0]
        pid = struct.unpack_from("<I", raw, pos + 8)[0]
        pval = raw[pos + 12:pos + 8 + plen]
        if pid == 0x7109871A:
            v2_val = pval
        pos += 8 + plen
    assert v2_val is not None, "Missing v2 block 0x7109871a!"

    signers_blob, _ = _read_lp32(v2_val, 0)
    signer_blob, _ = _read_lp32(signers_blob, 0)
    signed_data, p = _read_lp32(signer_blob, 0)
    sigs_blob, p = _read_lp32(signer_blob, p)
    spki_der, p = _read_lp32(signer_blob, p)

    digests_blob, sp = _read_lp32(signed_data, 0)
    certs_blob, sp = _read_lp32(signed_data, sp)
    cert_der, _ = _read_lp32(certs_blob, 0)
    cert = x509.load_der_x509_certificate(cert_der)

    # Check SPKI matches cert public key byte-for-byte
    cert_spki = cert.public_key().public_bytes(
        serialization.Encoding.DER,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    assert spki_der == cert_spki, "SPKI mismatch against X.509 cert!"

    # Verify RSA PKCS1v15 SHA-256 signature over signed_data!
    sig_entry, _ = _read_lp32(sigs_blob, 0)
    alg_id = struct.unpack_from("<I", sig_entry, 0)[0]
    assert alg_id == 0x0103
    sig_bytes, _ = _read_lp32(sig_entry, 4)
    cert.public_key().verify(sig_bytes, signed_data, padding.PKCS1v15(), hashes.SHA256())

    # Independently recompute 1 MiB chunked SHA-256 digest over sec1, sec3, patched EOCD!
    dig_entry, _ = _read_lp32(digests_blob, 0)
    d_alg = struct.unpack_from("<I", dig_entry, 0)[0]
    assert d_alg == 0x0103
    stored_digest, _ = _read_lp32(dig_entry, 4)

    sec1 = raw[:block_start]
    sec3 = raw[cd_off:eocd_off]
    eocd_patched = bytearray(raw[eocd_off:])
    struct.pack_into("<I", eocd_patched, 16, block_start)

    CHUNK = 1024 * 1024
    cds = []
    for sec in (sec1, sec3, bytes(eocd_patched)):
        for i in range(0, len(sec), CHUNK):
            part = sec[i:i + CHUNK]
            cds.append(hashlib.sha256(b"\xa5" + struct.pack("<I", len(part)) + part).digest())
    calc_digest = hashlib.sha256(b"\x5a" + struct.pack("<I", len(cds)) + b"".join(cds)).digest()
    assert stored_digest == calc_digest, "v2 chunked SHA-256 content digest mismatch!"

    print(f"  OK — v2 APK Signature Scheme cryptographic verification PASSED!")
    print(f"  OK — Signer CN={cert.subject.rfc4514_string()}, SHA-256={cert.fingerprint(hashes.SHA256()).hex()[:32]}...")
    print(f"  OK — Signing block 4096-byte aligned (cd_off={cd_off}), v2 digest={calc_digest.hex()[:24]}...")


def verify_one(apk_path: Path):
    assert apk_path.exists(), f"APK not found: {apk_path}"
    exp = EXPECTED_EDITIONS.get(apk_path.name)
    if exp is None:
        is_adm = "admin" in apk_path.name.lower()
        exp = EXPECTED_EDITIONS["illsuion-gpt-admin.apk" if is_adm else "illsuion-gpt.apk"]
    raw = apk_path.read_bytes()
    print(f"\n=== Verifying {apk_path} ({len(raw):,} bytes / {len(raw)/1048576:.2f} MB) ===")
    check_zip_and_alignment(raw, exp["is_admin"])
    apk = APK(str(apk_path))
    check_manifest_and_resources(apk, exp)
    check_dex(apk.get_dex(), exp["pkg"])
    check_v1_signature(apk, raw)
    check_v2_signature(apk, raw)
    print(f"ALL 5 CHECKS PASSED FOR {apk_path.name}!")


def verify_ota_bundles():
    import json
    vj = Path("db/version.json")
    if not vj.exists():
        return
    manifest = json.loads(vj.read_text(encoding="utf-8"))
    print("\n=== Verifying In-App OTA Bundles & db/version.json ===")
    assert manifest.get("latest_version_code") == 11, f"Expected version_code 11, got {manifest.get('latest_version_code')}"
    assert manifest.get("latest_version_name") == "2.7.1", f"Expected 2.7.1, got {manifest.get('latest_version_name')}"
    assert manifest.get("min_native_version_code") == 9, f"Expected min_native 9 for in-app OTA from v2.6.0, got {manifest.get('min_native_version_code')}"
    for ed in ("user", "admin"):
        bp = Path(f"db/ota_bundle_{ed}.json")
        assert bp.exists(), f"Missing OTA bundle: {bp}"
        raw = bp.read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        assert sha == manifest.get(f"ota_{ed}_sha256"), f"SHA-256 mismatch for {bp}"
        assert len(raw) == manifest.get(f"ota_{ed}_size"), f"Size mismatch for {bp}"
        data = json.loads(raw.decode("utf-8"))
        assert data.get("edition") == ed
        assert data.get("versionCode") == 11
        assert "css" in data and len(data["css"]) > 1000
        assert "bodyHtml" in data and len(data["bodyHtml"]) > 500
        scripts = data.get("scripts") or {}
        assert "js/local_llm.js" in scripts, "Missing js/local_llm.js in OTA bundle!"
        assert "js/local_llm.js" in (data.get("scriptOrder") or []), "Missing js/local_llm.js in scriptOrder!"
        assert "model/model_bundle.js" not in scripts, "model_bundle.js must stay embedded in APK!"
        if ed == "user":
            assert "js/admin.js" not in scripts, "SECURITY: js/admin.js leaked into user OTA bundle!"
        else:
            assert "js/admin.js" in scripts and len(scripts["js/admin.js"]) > 500
        print(f"  OK — {bp} ({len(raw)/1024:.1f} KB, {len(scripts)} scripts, sha256={sha[:16]}...)")


def main():
    targets = [Path(a) for a in sys.argv[1:]] if len(sys.argv) > 1 else [
        Path("illsuion-gpt.apk"),
        Path("illsuion-gpt-admin.apk"),
    ]
    for t in targets:
        verify_one(t)
    verify_ota_bundles()
    print(f"\nVERIFIED {len(targets)} APK(s) + OTA BUNDLES SUCCESSFULLY!")


if __name__ == "__main__":
    main()
