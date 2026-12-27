import type { AppUser } from "../types";
import { canIssueCertificate } from "./permissions";

// 공개 저장소에 이메일이나 실제 계정 UUID를 남기지 않는다. 이 값은 UI 표시용이며 권한은 기존 서버 RLS/RPC가 검증한다.
const QUICK_ACTOR_DIGEST = "0e157fb672ddfce7822bf1e91957389490c352a730a93993a1ac131226338ca8";

export async function isQuickCertificateActor(id: string, expectedDigest = QUICK_ACTOR_DIGEST): Promise<boolean> {
  if (!id || !globalThis.crypto?.subtle) return false;
  try {
    const hash = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(id));
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("") === expectedDigest;
  } catch { return false; }
}

/** 기존 승인된 실무자 권한을 확대하지 않는 전용 빠른 발급 화면 표시 조건. */
export function canUseQuickCertificate(user: AppUser | null, verifiedActorId: string | null): boolean {
  return canIssueCertificate(user) && verifiedActorId !== null && user?.id === verifiedActorId;
}

export type QuickCertificateRequest = {
  year: number; customerName: string; dateFrom: string; dateTo: string;
  cropAll: boolean; selectedCrops: string[];
};

function isValidCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseQuickCertificateCommand(command: string, availableYears: readonly number[]): QuickCertificateRequest {
  // 명령은 연도 또는 같은 연도 안의 날짜 범위 | 고객명 | 선택 품목(생략 가능).
  // 모호한 자연어·잘못된 날짜는 추측하지 않고 중단한다.
  const syntaxError = "입력 형식: 연도 또는 시작일..종료일 | 고객명 | 품목(선택)";
  if (/[\r\n]/.test(command) || command.length > 600) throw new Error(syntaxError);
  const parts = command.split("|").map(part => part.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some(part => !part)) throw new Error(syntaxError);
  const [period, customerName, crops] = parts;
  if (customerName.length > 100) throw new Error(syntaxError);
  const fullYear = /^(\d{4})년?$/.exec(period);
  const range = /^(\d{4}-\d{2}-\d{2})\s*\.\.\s*(\d{4}-\d{2}-\d{2})$/.exec(period);
  if (!fullYear && !range) throw new Error(syntaxError);
  const year = Number(fullYear?.[1] ?? range![1].slice(0, 4));
  const dateFrom = fullYear ? `${year}-01-01` : range![1];
  const dateTo = fullYear ? `${year}-12-31` : range![2];
  if (!availableYears.includes(year)) throw new Error("조회 가능한 연도를 확인해 주세요.");
  if (!isValidCalendarDate(dateFrom) || !isValidCalendarDate(dateTo) ||
      dateFrom.slice(0, 4) !== dateTo.slice(0, 4) || dateFrom > dateTo) {
    throw new Error("같은 연도 안에서 올바른 시작일과 종료일을 입력해 주세요.");
  }
  const allNames = ["전체", "작물 전체", "전체 작물"];
  const cropAll = !crops || allNames.includes(crops);
  const selected = cropAll ? [] : crops.split(",").map(c => c.trim());
  if (selected.some(c => !c || c.length > 100 || allNames.includes(c))) throw new Error("품목명을 쉼표로 구분해 입력해 주세요.");
  return { year, customerName, dateFrom, dateTo, cropAll, selectedCrops: Array.from(new Set(selected)) };
}

/** 요청 품목이 일부만 발급되는 사고를 막기 위해 모든 선택 품목이 실제로 존재해야 한다. */
export function assertQuickCropsPresent(request: QuickCertificateRequest, rows: readonly { crop_name: string }[]) {
  if (request.cropAll) return;
  const present = new Set(rows.map(row => row.crop_name?.trim()));
  const missing = request.selectedCrops.filter(c => !present.has(c));
  if (missing.length) throw new Error(`선택 기간에 주문이 없는 품목: ${missing.join(", ")}. 기간 또는 품목명을 확인해 주세요.`);
}

export function hasCompleteCertificateContact(contact: { address?: string; birthId?: string; businessNumber?: string; contact?: string }) {
  return Boolean(contact.address?.trim() && contact.contact?.trim() && (contact.businessNumber ? contact.businessNumber.length >= 10 : (contact.birthId?.length ?? 0) >= 8));
}
