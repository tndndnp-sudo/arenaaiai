# illsuion gpt (v2.2.0) — Локальный ИИ + Бесплатные LLM API для Android (User + Admin APK)

Две локальные нейросети (**1,33M параметров**, квантование Int8, обучены с нуля в Python + NumPy) **+ выбор бесплатных внешних LLM API (без ключа и с бесплатным ключом без карты)**, **фоновое автономное самообучение из интернета**, **общая облачная база знаний на GitHub** (`db/knowledge_base.json`), **до 10 000 токенов на сообщение** и команда `/Learn_how`.

---

## Два подписанных APK (устанавливаются рядом на один телефон)

| Файл | Package ID | Название | Для кого |
|---|---|---|---|
| `illsuion-gpt.apk` | `com.illsuion.gpt` | **illsuion gpt** | Для обычных пользователей (без админ-панели и без `admin.js`). Автоматически и по кнопке «Обновить базу» загружает `db/knowledge_base.json` с GitHub и кэширует офлайн. |
| `illsuion-gpt-admin.apk` | `com.illsuion.gpt.admin` | **illsuion gpt Admin** | Для администратора. Тёмная иконка, вход по паролю (проверка через солёный SHA-256), редактор облачной и встроенной (194 тем) базы знаний + загрузка на GitHub. |

Оба APK выровнены по 4 байтам (`zipalign`), подписаны **JAR v1 + APK Signature Scheme v2** и проверяются официальными утилитами Android SDK (`zipalign`, `apksigner`, `aapt2`) и Gradle 8.7 в GitHub Actions.

---

## Возможности v2.2.0

- **⚡ Выбор бесплатных внешних LLM API (режим `API` / команда `/api`, `js/free_apis.js`):**
  - **Без регистрации и без ключа (работают сразу из коробки):**
    - **Kilo Gateway** (`api.kilo.ai/api/gateway`, ~200 запр./час на IP): `kilo-auto/free`, `openrouter/free`, Nemotron 3 Ultra 550B / 3.5 Lightning / 3.5 Super VL, ERNIE 5.5 Flash, Cohere North Mini Code, Particle-1, LFM3 1.7B.
    - **OVHcloud AI (ЕС)** (`oai.endpoints.kepler.ai.cloud.ovh.net/v1`, 2 RPM на IP): `Qwen3.8-27B`, `Qwen3.5-397B-A17B`, `gpt-oss-120b`, `gpt-oss-20b`, `Meta-Llama-3_3-70B-Instruct`, `Qwen3.5-9B`.
    - **LLM7.io** (`api.llm7.io/v1`): `gpt-oss`, `gpt-oss:20b`, `gemma4:31b`, `codestral-latest`, `minimax-m2.7`, `default`, `fast`.
    - **Pollinations.AI** (`text.pollinations.ai/openai` без ключа, ~100 отв./день; с личным ключом `sk_` автоматически переходит на `gen.pollinations.ai/v1`).
  - **Официальные бесплатные тарифы (бесплатный ключ без карты — хранится только в `localStorage` телефона):**
    - **Groq** (`console.groq.com/keys`, 30 RPM / 1 000 RPD): `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`.
    - **Google Gemini** (`aistudio.google.com/apikey`, контекст 1M): `gemini-3.8-flash`, `gemini-4-hydrogen`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemma-4-31b-it`.
    - **OpenRouter `:free`** (`openrouter.ai/keys`, 20 RPM / 50 RPD): `openrouter/free`, Gemma 4 31B/26B, Nemotron 3/3.5, ERNIE 5.5 Flash, Flint 1.1, Particle-1.
    - **NVIDIA NIM** (`build.nvidia.com`, ~40 RPM): DeepSeek V4.1 Flash, Nemotron 3 Ultra / 3.5, GLM 5.3 Flash, Kimi K3.1 Pro, MiniMax M3.1 Flash, Gemma 4 31B.
    - **SambaNova Cloud** (`cloud.sambanova.ai`, RDU): `DeepSeek-V3.1`, `gpt-oss-120b`, `Meta-Llama-3.3-70B-Instruct`, `DeepSeek-V3.2`, `gemma-4-31B-it`.
  - **Свой OpenAI-совместимый HTTPS API** (`custom`): любой сервер (DeepSeek, Together, Cerebras, Ollama/VPS).
  - Поддержка **SSE-стриминга** с кнопкой «Стоп» (`■`) и авто-фоллбэком на JSON, **живого обновления каталога `GET /models` (`↻`)**, ручного ввода ID модели, **авто-резерва между безключевыми провайдерами** при `429/503`, сворачивания `<think>` / `reasoning_content` в X-Ray и кнопки **«✦ Запомнить офлайн»** для дообучения локальной нейросети на ответе облачной модели!
  - *Безопасность:* ни один API-ключ не зашит в APK или репозиторий. При необходимости полной приватности или без сети переключайтесь на **«Гибрид»** или **«GPT»**.

- **Фоновое авто-обучение (`Авто-обучение` / `/auto`):**
  - Пока приложение открыто и включена «Сеть», нейросеть сама по расписанию (по умолчанию каждые **45 с**, настраивается: `15 с / 45 с / 2 мин / 5 мин`) ищет и читает материалы по HTTPS, дообучается **28 шагами Adam на `ℝ⁹⁶`** и сохраняет знания офлайн.
  - Источники тем: ваша личная очередь тем/URL, неотвеченные вопросы из чата (`tier=low`), 100+ практических тем по 7 категориям, популярные статьи дня и случайные/связанные статьи русской Википедии, IT-библиотеки (PyPI / npm / GitHub).
  - Автоматически ставится на паузу во время генерации, `/Learn_how`, в офлайн-режиме, при заблокированном Admin-экране или свёрнутом приложении. Ручные записи, `/Learn_how` и база GitHub **никогда** не затираются при достижении лимита памяти (`50–500` авто-тем).
  - В Admin APK выученные фоном знания можно в 1 клик перенести в общую базу и загрузить на GitHub.

- **Две нейросети с нуля (`1 333 358` параметров, Int8):**
  - `SemanticBiEncoder` (`893 550` пар.): `Val Top-1 = 82.2%`, `Top-3 = 88.6%`, устойчив к опечаткам (`79.2%`), отсев неизвестных OOD (`83.3%`).
  - `MiniGPT` (`439 808` пар.): BPE `768` токенов, 2 слоя / 4 головы / `d=128`, **генерация до 10 000 токенов на сообщение** (через скользящее окно внимания `max_seq=76`, штраф за повторы и опцию «Без стоп-токена `<EOS>`»).
- **Общая база знаний GitHub (`db/knowledge_base.json`):**
  - Администратор добавляет/редактирует/удаляет темы, переносит в 1 клик выученные через `/Learn_how` заметки, переопределяет или скрывает любой из 194 встроенных ответов и публикует на GitHub.
  - И пользовательский, и админский APK автоматически подтягивают свежую версию при запуске (или вручную кнопкой **«Обновить базу»** в боковом меню) и сохраняют её офлайн. Локальные заметки пользователей хранятся отдельно и не затираются.
- **Безопасность токена GitHub:**
  - В APK и репозитории **нет** встроенного GitHub-токена и открытого пароля.
  - В Admin APK откройте **«Админ: База GitHub» → вкладка «GitHub»** и вставьте Fine-grained PAT с правом `Contents: Read and write` только для этого репозитория — токен хранится исключительно локально на вашем телефоне (`localStorage`).
- **Интернет-обучение (`/Learn_how`, `/web`):**
  - HTTPS-поиск и чтение страниц (Википедия, wikiHow, Stack Overflow, GitHub, PyPI, npm и прямые `https://` ссылки), дообучение 32 шагами Adam прямо на телефоне, отключаемый офлайн-режим.
- **Исправленная сетка ползунков Mini-GPT** на узких экранах смартфонов + ручной ввод числа токенов (`16..10000`).

---

## Сборка и проверка локально

```bash
# Собрать оба подписанных APK (illsuion-gpt.apk + illsuion-gpt-admin.apk)
.venv/bin/python build_apk.py

# Проверить оба APK (ZIP-выравнивание, AXML, resources.arsc, DEX 035, v1 + v2 подписи, изоляция admin.js)
.venv/bin/python verify_apk.py

# Локальный веб-предпросмотр (обычный: /, админский: /?admin=1)
python3 server.py 8000
```

Через Android Gradle (JDK 17 + Android SDK 34):

```bash
cd android
gradle assembleUserDebug assembleAdminDebug
```
