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

export function parseQuickCertificateCommand(command: string, availableYears: readonly number[]) {
  // 한 해 전체·전체 품목만 지원한다. 모호한 자연어는 자동으로 추측하지 않는다.
  const match = /^\s*(\d{4})년?\s*\|\s*([^|\r\n]{1,100})\s*$/u.exec(command);
  if (!match) throw new Error("입력 형식: 연도 | 고객명 (예: 2026 | 예시농가)");
  const year = Number(match[1]);
  const customerName = match[2].trim();
  if (!customerName || !availableYears.includes(year)) throw new Error("고객명과 조회 가능한 연도를 확인해 주세요.");
  return { year, customerName, dateFrom: `${year}-01-01`, dateTo: `${year}-12-31`, cropAll: true, selectedCrops: [] as string[] };
}

export function hasCompleteCertificateContact(contact: { address?: string; birthId?: string; businessNumber?: string; contact?: string }) {
  return Boolean(contact.address?.trim() && contact.contact?.trim() && (contact.businessNumber ? contact.businessNumber.length >= 10 : (contact.birthId?.length ?? 0) >= 8));
}
