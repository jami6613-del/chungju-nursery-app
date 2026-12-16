export const staleMessage = "다른 직원이 먼저 수정했거나 삭제한 기록입니다. 덮어쓰지 않았습니다. 입력 내용을 확인한 뒤 최신 목록에서 다시 열어 주세요.";
export function saveFailure(error: unknown): string {
  const code = (error as { code?: string })?.code;
  if (code === "PGRST116" || code === "23505") return staleMessage;
  if (code === "42501") return "저장 권한을 확인해 주세요.";
  return "저장 결과를 확인하지 못했습니다. 인터넷 연결과 최신 목록을 확인해 주세요.";
}
type Quantity = { quantity_base: string; quantity_extra: string; tray_type: string; tray_custom: string };
export function amount(value: string): number {
  const raw = value.trim().replace(",", ".");
  return raw === "" || raw === "-" ? 0 : /^(?:\d+\.?\d*|\.\d+)$/.test(raw) ? Number(raw) : NaN;
}
export function confirmPlan(row: Quantity): boolean {
  const base = amount(row.quantity_base), extra = amount(row.quantity_extra);
  if (!Number.isFinite(base + extra)) {
    alert("수량은 음수 없이 숫자로 입력해 주세요.");
    return false;
  }
  const warnings = [];
  if (base + extra === 0) warnings.push("파종 수량이 비어 있거나 0판입니다.");
  if (!(row.tray_type === "직접입력" ? row.tray_custom : row.tray_type).trim()) warnings.push("트레이 규격이 비어 있습니다.");
  return !warnings.length || confirm(warnings.join("\n") + "\n이대로 저장할까요?");
}
export function confirmDates(sowing: string, shipping?: string | null, qty?: number | null, outdoor?: string | null, total?: number): boolean {
  const warnings = [];
  if (qty != null && (!Number.isFinite(qty) || qty < 0)) { alert("출하 수량을 숫자로 확인해 주세요."); return false; }
  if (shipping && sowing && shipping < sowing) warnings.push("출하일이 파종일보다 빠릅니다.");
  if (shipping && outdoor && outdoor > shipping) warnings.push("야외 경화일이 출하일보다 늦습니다.");
  if (sowing && outdoor && outdoor < sowing) warnings.push("야외 경화일이 파종일보다 빠릅니다.");
  if (qty === 0) warnings.push("출하 수량이 0판입니다.");
  if (qty != null && total != null && qty > total + 1e-8) warnings.push("출하 수량이 파종 수량을 넘습니다.");
  if (!shipping && qty != null) warnings.push("출하일이 없습니다.");
  if (shipping && qty == null) warnings.push("출하 수량이 없습니다.");
  return !warnings.length || confirm(warnings.join("\n") + "\n이대로 저장할까요?");
}
