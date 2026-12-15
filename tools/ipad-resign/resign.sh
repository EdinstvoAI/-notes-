#!/usr/bin/env bash
# Утилита переподписи <notes> (.ipa) для установки на iPad под личный Apple ID (#44).
# Использование:
#   ./tools/ipad-resign/resign.sh notes-ipad.ipa --profile ~/path/to/embedded.mobileprovision [--identity "Apple Development: ..."] [--bundle-id ai.edinstvo.notes.local] [--install]

set -euo pipefail

usage() {
  cat <<'EOF'
Переподпись .ipa для установки <notes> на iPad без App Store.

Использование:
  resign.sh <input.ipa> --profile <file.mobileprovision> [опции]

Опции:
  --profile <path>       Путь к .mobileprovision (из Xcode → ~/Library/Developer/Xcode/UserData/Provisioning Profiles/)
  --identity <name>      Имя сертификата в Keychain (по умолчанию берётся первый Apple Development)
  --bundle-id <id>       Заменить CFBundleIdentifier (если отличается от ai.edinstvo.notes)
  --output <path>        Куда сохранить переподписанный .ipa (по умолчанию <input>-resigned.ipa)
  --install              Сразу установить на подключённый iPad через xcrun devicectl
  -h, --help             Показать справку
EOF
}

if [[ $# -lt 1 || "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

IPA="$1"
shift

PROFILE=""
IDENTITY=""
BUNDLE_ID=""
OUTPUT=""
INSTALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --profile)   PROFILE="${2:-}"; shift 2 ;;
    --identity)  IDENTITY="${2:-}"; shift 2 ;;
    --bundle-id) BUNDLE_ID="${2:-}"; shift 2 ;;
    --output)    OUTPUT="${2:-}"; shift 2 ;;
    --install)   INSTALL=1; shift ;;
    -h|--help)   usage; exit 0 ;;
    *)           echo "Неизвестный аргумент: $1" >&2; exit 1 ;;
  esac
done

[[ -f "$IPA" ]] || { echo "Файл не найден: $IPA" >&2; exit 1; }
[[ -f "$PROFILE" ]] || { echo "Нужен --profile <file.mobileprovision>" >&2; exit 1; }

if [[ -z "$IDENTITY" ]]; then
  IDENTITY="$(security find-identity -v -p codesigning | sed -n 's/.*"Apple Development:\([^"]*\)".*/Apple Development:\1/p' | head -n 1)"
  [[ -n "$IDENTITY" ]] || { echo "Сертификат Apple Development не найден в Keychain. Открой Xcode → Settings → Accounts." >&2; exit 1; }
  echo "Сертификат: $IDENTITY"
fi

if [[ -z "$OUTPUT" ]]; then
  OUTPUT="${IPA%.ipa}-resigned.ipa"
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "Распаковка $IPA..."
unzip -q "$IPA" -d "$WORK/payload_dir"
APP="$(find "$WORK/payload_dir/Payload" -maxdepth 1 -name '*.app' | head -n 1)"
[[ -d "$APP" ]] || { echo "Внутри .ipa не найден .app бандл" >&2; exit 1; }

echo "Извлечение entitlements из профиля..."
security cms -D -i "$PROFILE" > "$WORK/profile.plist"
/usr/libexec/PlistBuddy -x -c 'Print :Entitlements' "$WORK/profile.plist" > "$WORK/entitlements.plist"

cp "$PROFILE" "$APP/embedded.mobileprovision"

if [[ -n "$BUNDLE_ID" ]]; then
  echo "Установка CFBundleIdentifier = $BUNDLE_ID"
  /usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier $BUNDLE_ID" "$APP/Info.plist"
fi

# Переподпись вложенных dylib/framework (если есть)
if [[ -d "$APP/Frameworks" ]]; then
  find "$APP/Frameworks" \( -name "*.framework" -o -name "*.dylib" \) | while read -r fw; do
    codesign --force --sign "$IDENTITY" --timestamp=none "$fw"
  done
fi

echo "Подпись бандла $(basename "$APP")..."
codesign --force --sign "$IDENTITY" --entitlements "$WORK/entitlements.plist" --timestamp=none "$APP"
codesign --verify --deep --strict "$APP"

echo "Упаковка $OUTPUT..."
ABS_OUT="$(cd "$(dirname "$OUTPUT")" && pwd)/$(basename "$OUTPUT")"
(cd "$WORK/payload_dir" && zip -qry "$ABS_OUT" Payload)
echo "Готово: $ABS_OUT"

if [[ "$INSTALL" -eq 1 ]]; then
  DEVICE="$(xcrun devicectl list devices | grep -i 'ipad' | grep -i 'available' | grep -Eo '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{16}|[0-9A-Fa-f]{8}-([0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}' | head -n 1 || true)"
  if [[ -z "$DEVICE" ]]; then
    echo "Подключённый iPad не найден. Подключи кабелем и разблокируй экран." >&2
    exit 1
  fi
  echo "Установка на iPad ($DEVICE)..."
  xcrun devicectl device install app --device "$DEVICE" "$APP"
  echo "Установлено!"
fi
