# Утилита переподписи `<notes>` для iPad (`tools/ipad-resign`)

Позволяет переподписать собранный `.ipa` под личный Apple ID (бесплатный или платный аккаунт разработчика) и установить на свой iPad без App Store.

## Что нужно один раз
1. macOS с установленным Xcode и выполненным входом в `Xcode → Settings → Accounts` (подойдёт бесплатный Apple ID).
2. На iPad включить **Настройки → Конфиденциальность и безопасность → Режим разработчика**.
3. Получить `.mobileprovision` (создаётся автоматически при первом открытии проекта в Xcode с твоим Team).

## Использование

```bash
chmod +x tools/ipad-resign/resign.sh
./tools/ipad-resign/resign.sh notes-ipad.ipa \
  --profile ~/Library/Developer/Xcode/UserData/Provisioning\ Profiles/<id>.mobileprovision \
  --install
```

Без флага `--install` утилита просто сохранит переподписанный `notes-ipad-resigned.ipa` рядом с исходным файлом — его можно установить через Xcode Devices & Simulators, Apple Configurator или AltStore/SideStore.
