// Кроссплатформенное описание статуса доступа к календарю для macOS и Windows (#63).

export interface CalendarAccessState {
  supported: boolean;
  access: string; // "full" | "write-only" | "denied" | "not-determined" | "unsupported"
}

export interface CalendarStatusView {
  title: string;
  description: string;
  badgeText: string;
  badgeKind: "granted" | "action" | "retry" | "pending";
  actionId?: "calendar-access" | "calendar-retry";
  unavailableNote?: string;
}

export function describeCalendarAccess(
  isMac: boolean,
  access: CalendarAccessState | null,
  hasError: boolean,
): CalendarStatusView {
  if (!isMac) {
    return {
      title: "системный доступ к календарю",
      description: "на Windows системное разрешение не требуется — задачи с датой работают внутри Notes и выгружаются в .ics для Календаря Windows и Outlook",
      badgeText: "не требуется",
      badgeKind: "granted",
    };
  }
  if (!access) {
    if (hasError) {
      return {
        title: "календарь apple",
        description: "не удалось проверить системное разрешение macOS — статус доступа неизвестен",
        badgeText: "повторить проверку",
        badgeKind: "retry",
        actionId: "calendar-retry",
        unavailableNote: "синхронизация с Apple Calendar приостановлена до успешной проверки доступа",
      };
    }
    return {
      title: "календарь apple",
      description: "проверяем системное разрешение…",
      badgeText: "проверяем…",
      badgeKind: "pending",
    };
  }
  if (access.access === "full") {
    return {
      title: "календарь apple",
      description: "события и задачи со сроком синхронизируются с Apple Calendar",
      badgeText: "доступ есть",
      badgeKind: "granted",
    };
  }
  if (access.access === "denied") {
    return {
      title: "календарь apple",
      description: "доступ отклонён — включи его в «Системные настройки → Конфиденциальность и безопасность → Календари»",
      badgeText: "открыть настройки",
      badgeKind: "action",
      actionId: "calendar-access",
      unavailableNote: "без доступа события Apple Calendar не отображаются и задачи не синхронизируются с системой; встроенный календарь задач продолжает работать",
    };
  }
  return {
    title: "календарь apple",
    description: "разреши приложению читать и создавать события в Apple Calendar",
    badgeText: "дать доступ",
    badgeKind: "action",
    actionId: "calendar-access",
    unavailableNote: "пока доступ не выдан, синхронизация с Apple Calendar отключена",
  };
}
