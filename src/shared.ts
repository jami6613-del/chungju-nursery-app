import type { UserRoleLevel } from "./types";
export const TRAY_OPTIONS = ["200", "406", "72", "128", "포트", "105", "164", "직접입력"];

export function setAppIconBadge(count: number): void {
  if (typeof navigator === "undefined") return;
  const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
  try {
    if (count <= 0) {
      nav.clearAppBadge?.();
    } else {
      nav.setAppBadge?.(count > 99 ? 99 : count);
    }
  } catch {
    // ignore
  }
}

/** Lv1 사용자 전용: 푸시 알림 허용 후에만 메인메뉴 진입 가능 */
export function isUserRoleLevel(value: number): value is UserRoleLevel {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];

/** 로컬 날짜 기준 YYYY-MM-DD (UTC가 아닌 사용자 시간대) */
export function getLocalDateString(d?: Date): string {
  const t = d ?? new Date();
  const y = t.getFullYear();
  const m = String(t.getMonth() + 1).padStart(2, "0");
  const day = String(t.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDateTimeKO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const w = WEEKDAY_KO[d.getDay()];
  const ampm = d.getHours() < 12 ? "오전" : "오후";
  const h = String(d.getHours() % 12 || 12).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${y}년 ${m}월 ${day}일 ${w}요일, ${ampm} ${h}:${min}`;
}

export function planQuantityDisplay(base: string, extra: string): string {
  const b = base.trim();
  const e = extra.trim();
  return e ? `${b || "-"}+${e}` : (b || "-");
}
export function planQuantityParse(quantity: string): { base: string; extra: string } {
  const i = quantity.indexOf("+");
  if (i >= 0)
    return { base: quantity.slice(0, i).trim(), extra: quantity.slice(i + 1).trim() };
  return { base: quantity.trim(), extra: "" };
}
/** 기본판과 추가판은 각각 소수 수량으로 유지합니다. */
export function planQuantityToParts(quantity: string): { base: number; extra: number } {
  const { base, extra } = planQuantityParse(quantity || "");
  return {
    base: parseFloat(base.replace(",", ".")) || 0,
    extra: parseFloat(extra.replace(",", ".")) || 0,
  };
}

/** 0.1 + 0.2 같은 부동소수점 표시 오차만 입력 소수 자릿수 기준으로 정리합니다. */
export function addPlanQuantity(current: number, next: number): number {
  const decimalPlaces = (value: number) => {
    const [coefficient, exponent = "0"] = String(value).toLowerCase().split("e");
    return Math.max(0, (coefficient.split(".")[1]?.length ?? 0) - Number(exponent));
  };
  const precision = Math.max(decimalPlaces(current), decimalPlaces(next));
  const sum = current + next;
  return precision <= 100 ? Number(sum.toFixed(precision)) : sum;
}

