#!/bin/sh
# Собирает и запускает интероп-тест Python <-> Java (ECJ + jdk4py, без Android SDK).
set -e
cd "$(dirname "$0")"

PY="${PY:-../../../.venv/bin/python}"
ECJ="${ECJ:-../../../.tools/ecj.jar}"
ANDROID_JAR="${ANDROID_JAR:-../../../.tools/android-34.jar}"
if [ ! -f "$ECJ" ]; then ECJ="$(dirname "$0")/../../../.tools/ecj.jar"; fi
if [ ! -f "$ANDROID_JAR" ]; then ANDROID_JAR="$(dirname "$0")/../../../.tools/android-34.jar"; fi

JP=$("$PY" - <<'EOF'
import jdk4py, pathlib
print(pathlib.Path(jdk4py.JAVA_HOME) / "bin" / "java")
EOF
)
JP=${JP%/java}

echo "== компиляция (ECJ) =="
rm -rf classes
mkdir -p classes
"$JP/java" -cp "$ECJ" org.eclipse.jdt.internal.compiler.batch.Main \
    -nowarn -1.7 -d classes -cp "$ANDROID_JAR" \
    android/util/Base64.java \
    ../../app/src/main/java/com/mobile/tools/Crypto.java \
    InteropTest.java

echo "== запуск =="
"$PY" interop_test.py
