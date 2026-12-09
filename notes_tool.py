#!/usr/bin/env python3
"""
notes_tool.py — ПК-инструмент для зашифрованных заметок hidden-notes.

Файлы заметок: *.exe в папке (по умолчанию /storage/emulated/0/Uploaded/).
Формат (текст):
    MZHN1:<base64 salt>:<base64 iv>:<base64 ciphertext>
Шифр: AES-256-GCM, ключ: PBKDF2-HMAC-SHA256(PIN, salt, 150000 итераций, 256 бит).

Команды:
    python notes_tool.py list [--dir папка]              — список заметок (название + превью)
    python notes_tool.py get ФАЙЛ                  — показать заметку
    python notes_tool.py put "Заголовок" --body "Текст" [--dir папка]  — создать заметку
    python notes_tool.py put "Заголовок" --body-file f.txt [--dir папка]
    python notes_tool.py del ФАЙЛ                  — удалить заметку
    python notes_tool.py rekey --old PIN --new PIN [--dir папка]  — сменить PIN у всех заметок

PIN можно передать флагом -p, иначе запрашивается скрытым вводом.
"""

import argparse
import base64
import getpass
import os
import re
import sys
import time
from pathlib import Path

MAGIC = "MZHN1:"
ITERATIONS = 150000
SALT_LEN = 16
IV_LEN = 12
EXT = ".exe"
DEFAULT_DIRS = ["/storage/emulated/0/Uploaded", "Uploaded", "."]

try:
    from cryptography.hazmat.backends import default_backend
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
except ImportError:
    sys.exit("Не найдена библиотека cryptography. Установите: pip install cryptography")


def derive_key(pin: str, salt: bytes) -> bytes:
    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=ITERATIONS,
        backend=default_backend(),
    )
    return kdf.derive(pin.encode("utf-8"))


def encrypt(pin: str, salt: bytes, plaintext: str) -> str:
    key = derive_key(pin, salt)
    iv = os.urandom(IV_LEN)
    ct = AESGCM(key).encrypt(iv, plaintext.encode("utf-8"), None)
    b = base64.b64encode
    return MAGIC + b(salt).decode() + ":" + b(iv).decode() + ":" + b(ct).decode()


def decrypt(pin: str, blob: str) -> str | None:
    if not blob.startswith(MAGIC):
        return None
    parts = blob[len(MAGIC):].split(":")
    if len(parts) != 3:
        return None
    try:
        salt = base64.b64decode(parts[0])
        iv = base64.b64decode(parts[1])
        ct = base64.b64decode(parts[2])
        key = derive_key(pin, salt)
        return AESGCM(key).decrypt(iv, ct, None).decode("utf-8")
    except Exception:
        return None


def resolve_dir(arg: str | None) -> Path:
    if arg:
        p = Path(arg)
        p.mkdir(parents=True, exist_ok=True)
        return p
    for d in DEFAULT_DIRS:
        p = Path(d)
        if p.is_dir():
            return p
    p = Path(".")
    return p


def note_files(folder: Path) -> list[Path]:
    out = []
    for f in sorted(folder.glob("*" + EXT)):
        if not f.is_file():
            continue
        try:
            head = f.read_text(encoding="utf-8", errors="ignore")[: len(MAGIC)]
        except OSError:
            continue
        if head == MAGIC:
            out.append(f)
    return out


def get_pin(args, confirm: bool = False) -> str:
    if getattr(args, "pin", None):
        return args.pin
    pin = getpass.getpass("PIN: ")
    if confirm:
        pin2 = getpass.getpass("Повторите PIN: ")
        if pin != pin2:
            sys.exit("PIN-коды не совпадают")
    if len(pin) < 4:
        sys.exit("PIN-код должен быть не короче 4 символов")
    return pin


def split_note(plain: str) -> tuple[str, str]:
    if "\n" in plain:
        title, body = plain.split("\n", 1)
    else:
        title, body = plain, ""
    return title or "Без названия", body


def cmd_list(args) -> None:
    folder = resolve_dir(args.folder)
    files = note_files(folder)
    if not files:
        print(f"Заметок нет ({folder})")
        return
    pin = get_pin(args)
    print(f"Папка: {folder}\n")
    ok = 0
    for i, f in enumerate(files, 1):
        plain = decrypt(pin, f.read_text(encoding="utf-8"))
        if plain is None:
            print(f"{i:3}. [не расшифровывается] {f.name}")
            continue
        ok += 1
        title, body = split_note(plain)
        preview = " ".join(body.split())[:70]
        mtime = time.strftime("%d.%m.%Y %H:%M", time.localtime(f.stat().st_mtime))
        line = f"{i:3}. {title}  ({mtime}, {f.name})"
        if preview:
            line += f"\n      {preview}"
        print(line)
    print(f"\nВсего: {ok}/{len(files)} расшифровано")


def cmd_get(args) -> None:
    f = Path(args.file)
    if not f.is_file():
        sys.exit(f"Файл не найден: {f}")
    pin = get_pin(args)
    plain = decrypt(pin, f.read_text(encoding="utf-8"))
    if plain is None:
        sys.exit("Не удалось расшифровать: неверный PIN или файл повреждён")
    title, body = split_note(plain)
    print(f"== {title} ==")
    print(body)


def cmd_put(args) -> None:
    folder = resolve_dir(args.folder)
    if args.body_file:
        body = Path(args.body_file).read_text(encoding="utf-8")
    elif args.body is not None:
        body = args.body
    else:
        body = sys.stdin.read() if not sys.stdin.isatty() else ""
    title = args.title.replace("\n", " ").strip()
    if not title and not body.strip():
        sys.exit("Пустая заметка: укажите заголовок и текст")
    if not title:
        title = body.strip().split("\n", 1)[0][:40] or "Без названия"
    pin = get_pin(args, confirm=not args.pin)
    salt = os.urandom(SALT_LEN)
    blob = encrypt(pin, salt, title + "\n" + body)
    name = f"note_{int(time.time() * 1000)}{EXT}"
    path = folder / name
    n = 1
    while path.exists():
        path = folder / f"note_{int(time.time() * 1000)}_{n}{EXT}"
        n += 1
    path.write_text(blob, encoding="utf-8")
    print(f"Сохранено: {path}")


def cmd_del(args) -> None:
    f = Path(args.file)
    if not f.is_file():
        sys.exit(f"Файл не найден: {f}")
    f.unlink()
    print(f"Удалено: {f}")


def cmd_rekey(args) -> None:
    folder = resolve_dir(args.folder)
    files = note_files(folder)
    if not files:
        sys.exit("Заметок нет")
    changed, failed = 0, 0
    salt = os.urandom(SALT_LEN)
    for f in files:
        plain = decrypt(args.old, f.read_text(encoding="utf-8"))
        if plain is None:
            failed += 1
            print(f"  пропущен (неверный старый PIN): {f.name}")
            continue
        f.write_text(encrypt(args.new, salt, plain), encoding="utf-8")
        changed += 1
    print(f"Готово: {changed} заметок переключено на новый PIN, пропущено: {failed}")


def main() -> None:
    p = argparse.ArgumentParser(description="Заметки hidden-notes (расшифровка/запись на ПК)")
    sub = p.add_subparsers(dest="cmd", required=True)

    sp = sub.add_parser("list", help="список заметок")
    sp.add_argument("--dir", dest="folder", help="папка с файлами .exe")
    sp.add_argument("-p", "--pin", help="PIN-код")
    sp.set_defaults(fn=cmd_list)

    sp = sub.add_parser("get", help="показать заметку")
    sp.add_argument("file", help="путь к файлу .exe")
    sp.add_argument("-p", "--pin", help="PIN-код")
    sp.set_defaults(fn=cmd_get)

    sp = sub.add_parser("put", help="создать заметку")
    sp.add_argument("title", help="заголовок")
    sp.add_argument("--body", help="текст заметки")
    sp.add_argument("--body-file", help="файл с текстом заметки")
    sp.add_argument("--dir", dest="folder", help="папка для файла .exe")
    sp.add_argument("-p", "--pin", help="PIN-код")
    sp.set_defaults(fn=cmd_put)

    sp = sub.add_parser("del", help="удалить заметку")
    sp.add_argument("file", help="путь к файлу .exe")
    sp.set_defaults(fn=cmd_del)

    sp = sub.add_parser("rekey", help="сменить PIN у всех заметок")
    sp.add_argument("--dir", dest="folder", help="папка с файлами .exe")
    sp.add_argument("--old", required=True, help="текущий PIN")
    sp.add_argument("--new", required=True, help="новый PIN")
    sp.set_defaults(fn=cmd_rekey)

    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
