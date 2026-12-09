#!/usr/bin/env python3
"""Интероп-тест: Python <-> Java (Crypto.java) — ключи и взаимное шифрование."""

import base64
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]  # корень репозитория (notes_tool.py)

sys.path.insert(0, str(ROOT))
from notes_tool import derive_key, decrypt, encrypt  # noqa: E402

JAVA = str(Path(sys.prefix) / "lib" / "python3.11" / "site-packages" / "jdk4py" / "java-runtime" / "bin" / "java")
if not Path(JAVA).exists():
    # fallback: ищем jdk4py через python
    import jdk4py
    JAVA = str(Path(jdk4py.JAVA_HOME) / "bin" / "java")

CLASSES = HERE / "classes"


def run_java(args):
    r = subprocess.run([JAVA, "-cp", str(CLASSES), "InteropTest"] + args,
                       capture_output=True, text=True, check=True)
    return r.stdout.strip()


def main():
    # 0) компиляция (ECJ, уже должна быть выполнена скриптом run.sh / вручную)
    if not (CLASSES / "InteropTest.class").exists():
        sys.exit("Сначала скомпилируйте: tools/interop/run.sh")

    failures = 0

    # 1) одинаковый ключ (PBKDF2)
    pin = "5678"
    salt = bytes(range(16))
    py_key = derive_key(pin, salt).hex()
    java_key = run_java(["key", pin, salt.hex()])
    if py_key == java_key:
        print(f"OK  ключ PBKDF2 совпадает ({py_key[:16]}…)")
    else:
        print(f"FAIL ключ: python={py_key} java={java_key}")
        failures += 1

    # 2) python шифрует -> java расшифровывает
    plains = [
        "Привет, мир!",
        "Многострочная\nзаметка\tс табом и юникодом: ёЁü€",
        "A" * 500,
        "1234567890",
        "",
    ]
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        enc_in = td / "plain.b64"
        enc_out = td / "blobs.txt"
        dec_out = td / "plain2.b64"
        enc_in.write_text(
            "\n".join(base64.b64encode(p.encode()).decode() for p in plains) + "\n",
            encoding="utf-8",
        )

        run_java(["enc", pin, str(enc_in), str(enc_out)])
        run_java(["dec", pin, str(enc_out), str(dec_out)])
        got = [base64.b64decode(s).decode() for s in dec_out.read_text(encoding="utf-8").splitlines()]
        if got == plains:
            print(f"OK  java enc/dec round-trip ({len(plains)} заметок)")
        else:
            print(f"FAIL round-trip: {got!r} != {plains!r}")
            failures += 1

        # 3) python шифрует -> java расшифровывает (отдельно, своим salt на файл)
        blobs = [encrypt(pin, os.urandom(16), p) for p in plains]
        pyblobs = td / "pyblobs.txt"
        pyblobs.write_text("\n".join(blobs) + "\n", encoding="utf-8")
        run_java(["dec", pin, str(pyblobs), str(dec_out)])
        got = [base64.b64decode(s).decode() for s in dec_out.read_text(encoding="utf-8").splitlines()]
        if got == plains:
            print(f"OK  python enc -> java dec ({len(plains)} заметок)")
        else:
            print(f"FAIL py->java: {got!r}")
            failures += 1

        # 4) java шифрует -> python расшифровывает
        run_java(["enc", pin, str(enc_in), str(enc_out)])
        ok = True
        for blob, expect in zip(enc_out.read_text(encoding="utf-8").splitlines(), plains):
            got = decrypt(pin, blob)
            if got != expect:
                ok = False
                print(f"FAIL java->py: {got!r} != {expect!r}")
                break
        if ok:
            print(f"OK  java enc -> python dec ({len(plains)} заметок)")

    if failures:
        sys.exit(f"{failures} проверок провалено")
    print("\nВсе интероп-проверки пройдены ✓")


if __name__ == "__main__":
    main()
