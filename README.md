# pspwlkMT (v1.0.0) — Root File Explorer, Multi-Language IDE & Privacy Vault for Android

Продвинутый двухпанельный **Android Root-проводник + IDE** (нативный Java-бэкенд `com.pspwlk.mt` с R8-минификацией + анимированный UI с 6 живыми темами и автообновлением прямо внутри APK).

## Возможности

### 📂 Двухпанельный Root-проводник (работает и с Root, и без него)
- **Панели `A | B`** (1-панельный режим и сплит `◫` как в MT Manager), мультивыбор, закладки, быстрая фильтрация, сортировка.
- **Полный Root (`su` — Magisk / KernelSU / APatch):** доступ к `/`, `/system`, `/data/data`, `/vendor`, `/proc`, **`Remount RW/RO`**, интерактивный **`chmod`** (матрица R/W/X + `SUID/SGID/Sticky`), **`chown`**, **`chcon` (SELinux)**, симлинки, автобэкап `.bak` при записи.
- **Архивы & APK/AXML/DEX Inspector:** просмотр/распаковка/создание ZIP/APK/JAR (с защитой от Zip-Slip), нативный декодер бинарного **`AndroidManifest.xml` (AXML → XML)**, сертификат подписи (SHA-256/SHA-1/MD5), статистика `classes.dex` и **поиск строк внутри DEX**.

### 🚀 Чего нет в обычном MT Manager
- **🗺 Disk Usage Treemap** — визуальная карта занятого места на диске.
- **👯 Поиск дубликатов** — сравнение файлов по размеру + SHA-256 и удаление копий.
- **📡 Встроенный Wi-Fi HTTP File Server** — обмен файлами с ПК/iPhone через браузер с опциональным PIN.
- **🗄 SQLite Studio** — просмотр таблиц и выполнение SQL-запросов (включая `/data/data/.../databases` через Root).
- **🔀 Code Diff (LCS) & Folder Diff / Sync** — сравнение файлов и синхронизация папок `A ⇄ B`.
- **📊 System Monitor + Live Logcat + `getprop`** — RAM, CPU, батарея/температура, `df -h`, `ps` + `kill -9`, фильтр логов.
- **📱 App Manager** — список приложений, извлечение APK, freeze/unfreeze (`pm disable/enable`), очистка кэша, быстрый переход в `/data/data/<pkg>`.
- **🔢 HEX-редактор** — постраничное чтение, детектор magic bytes (ELF, DEX, AXML, SQLite, APK, PNG…), запись бинарных патчей.
- **#️⃣ Multi-Hash** — CRC32, MD5, SHA-1, SHA-256, SHA-512 + мгновенная сверка.
- **🔍 Поиск & Grep + RegExp Batch Rename** — поиск текста внутри файлов и пакетное переименование.

### ⚡ Встроенный IDE / Редактор кода (100% офлайн)
- Подсветка синтаксиса для **22+ языков**: Python, JavaScript, TypeScript, HTML, CSS, Java, Kotlin, C, C++, C#, Go, Rust, Bash/Shell, Smali, XML, JSON, YAML, SQL, Markdown, INI/`build.prop`, Lua, PHP, Diff, Log.
- Вкладки, нумерация строк, автоотступ, автозакрытие скобок, панель символов программиста, поиск/замена с RegExp, переход к строке, Diff изменений, выбор кодировки (`UTF-8`, `UTF-16`, `Win-1251`, `Latin-1`), форматирование кода, **Live Preview** (HTML/SVG/Markdown), **▶ Run** (JS встроенно; `sh`/`python3`/`lua`/`clang` через систему/Termux), 12 шаблонов.

### 🎨 6 живых анимированных тем с уникальными фишками
- **🌌 Vibe Neon** *(по умолчанию)* — aurora-орбы, glassmorphism + **офлайн Lo-Fi ambient синтезатор**.
- **💻 Hacker Matrix** — падающий Matrix-дождь, CRT scanlines, glitch-логотип + **звуки мех. клавиш**.
- **🎃 Halloween** — летучие мыши, паутина, туман, кнопка **«🦇 Стая»** со вспышкой молнии.
- **❄️ Новый год** — снегопад, мерцающая гирлянда, **таймер обратного отсчёта до НГ** + кнопка **«🎆 Салют»**.
- **🌸 Sakura Tokyo** — падающие лепестки сакуры и порыв ветра.
- **🖤 Minimal OLED** — чистый `#000000` без анимаций для AMOLED.

### 🛡️ Приватность и защита файлов
- **PIN / пароль** (salted iterative SHA-256) + автоблокировка при сворачивании.
- **Режим маскировки «Калькулятор»** — экран блокировки выглядит и работает как обычный калькулятор; ввод вашего цифрового PIN + `=` открывает `pspwlkMT`.
- **AES-256-GCM Сейф (`.pmtv`)** — нативное шифрование `PBKDF2-HMAC-SHA256` (120 000 итераций) + GCM auth tag.
- **Скрытие приватных папок/файлов** + опция `FLAG_SECURE` (запрет скриншотов и превью в недавних).
- **R8 / ProGuard минификация** релизной сборки.

> **Как скрыть репозиторий на GitHub (сделать Private):** откройте `Settings → General → Danger Zone → Change repository visibility → Change to private`.

### ⚡ Обновления прямо внутри APK (In-App OTA)
- **UI / темы / IDE / инструменты** обновляются мгновенно внутри приложения (`db/ota_bundle.json`, SHA-256, аварийный rollback).
- **Нативные обновления APK** скачиваются внутри `pspwlkMT` и ставятся через **Root (`pm install -r`)** или **`PackageInstaller.Session`** без перехода в браузер.
- Для **приватного** GitHub-репозитория один раз укажите свой read-only GitHub PAT в **«🎨 Стиль → Автообновления»** (хранится локально на устройстве).
- *(Опционально)* Для собственного постоянного ключа подписи в CI добавьте в *Settings → Secrets → Actions*: `PSPWLK_KEYSTORE_B64`, `PSPWLK_KEYSTORE_PASS`, `PSPWLK_KEY_ALIAS`, `PSPWLK_KEY_PASS`.

## Локальное превью и OTA-сборка
```bash
python3 ota_build.py
python3 server.py 8000
```
