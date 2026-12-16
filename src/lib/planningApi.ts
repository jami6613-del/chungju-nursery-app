import { fetchPaged } from "./pagination";
import { saveFailure } from "./workChecks";
import { supabase } from "../supabaseClient";
import type { Order, SowingPlanItem, UnprocessedOrder } from "../types";
import type { SeedOwner } from "../types";

import { getPendingPlans } from "./pendingPlans";

const DEFAULT_SEED_OWNER: SeedOwner = "육묘장";

/** 새 컬럼(tray_type, tray_custom, seed_owner)이 테이블에 없을 때 true */
function isMissingNewColumnsError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    (m.includes("schema cache") && m.includes("column")) ||
    (m.includes("could not find") && (m.includes("seed_owner") || m.includes("tray_type") || m.includes("tray_custom"))) ||
    (m.includes("column") && m.includes("does not exist"))
  );
}

/** unprocessed_orders 선택 컬럼이 아직 없을 때 true */
function isMissingUnprocessedOptionalColumnError(message: string): boolean {
  const m = message.toLowerCase();
  return (
    (m.includes("schema cache") && m.includes("column")) ||
    (m.includes("could not find") &&
      (m.includes("created_by_email") ||
        m.includes("created_by_role_level") ||
        m.includes("deleted_at"))) ||
    (m.includes("column") && m.includes("does not exist"))
  );
}

function mapPlanRow(row: Record<string, unknown>): SowingPlanItem {
  const seed = row.seed_owner as string | undefined;
  return {
    id: row.id as string,
    revision: Number(row.revision),
    plan_date: (row.plan_date as string).slice(0, 10),
    orderer: (row.orderer as string) ?? "",
    crop: (row.crop as string) ?? "",
    quantity: (row.quantity as string) ?? "",
    tray_type: (row.tray_type as string) ?? "",
    tray_custom: (row.tray_custom as string) ?? "",
    seed_owner: seed === "주문자" ? "주문자" : "육묘장",
    created_by: row.created_by as string,
    created_at: row.created_at as string,
    source_unprocessed_id: (row.source_unprocessed_id as string) ?? null,
  };
}

function mapUnprocessedRow(row: Record<string, unknown>): UnprocessedOrder {
  return {
    id: row.id as string,
    revision: Number(row.revision),
    content: row.content as string,
    created_by: row.created_by as string,
    created_by_email: (row.created_by_email as string) ?? null,
    created_by_role_level: row.created_by_role_level != null ? (row.created_by_role_level as number) : null,
    created_at: row.created_at as string,
    reflected_at: (row.reflected_at as string) ?? null,
    reflected_plan_date: row.reflected_plan_date
      ? (row.reflected_plan_date as string).slice(0, 10)
      : null,
    deleted_at: (row.deleted_at as string) ?? null,
  };
}

export async function fetchSowingPlanItems(
  dateFrom: string,
  dateTo: string,
): Promise<SowingPlanItem[]> {
  const data = await fetchPaged((start,end) => supabase
    .from("sowing_plan_items")
    .select("*", {count:"exact"})
    .gte("plan_date", dateFrom)
    .lte("plan_date", dateTo)
    .order("plan_date", { ascending: true })
    .order("created_at", { ascending: true }).order("id").range(start,end));
  return ((data as Record<string, unknown>[]) ?? []).map(mapPlanRow);
}

/** 현재 달이나 3일 표시 범위와 관계없이 오늘 이후 미반영 계획을 모두 조회. */
export async function fetchPendingSowingPlans(today: string): Promise<SowingPlanItem[]> {
  async function fetchAll(table: string, dateColumn: string): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    const pageSize = 500;
    for (let start = 0; ; start += pageSize) {
      let query = supabase.from(table).select("*");
      query = table === "orders"
        ? query.or(`sowing_date.gte.${today},source_sowing_plan_id.not.is.null`)
        : query.gte(dateColumn, today);
      const { data, error } = await query.order(dateColumn, { ascending: true })
        .order("created_at", { ascending: true }).order("id", { ascending: true })
        .range(start, start + pageSize - 1);
      if (error) throw new Error(error.code === "PGRST116" ? saveFailure(error) : error.message);
      const page = (data as Record<string, unknown>[]) ?? [];
      rows.push(...page);
      if (page.length < pageSize) return rows;
    }
  }
  const [plans, orders] = await Promise.all([
    fetchAll("sowing_plan_items", "plan_date"), fetchAll("orders", "sowing_date"),
  ]);
  return getPendingPlans(plans.map(mapPlanRow), orders as unknown as Order[], today);
}

export async function fetchUnprocessedOrders(): Promise<UnprocessedOrder[]> {
  const { data, error } = await supabase
    .from("unprocessed_orders")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.code === "PGRST116" ? saveFailure(error) : error.message);
  return ((data as Record<string, unknown>[]) ?? []).map(mapUnprocessedRow);
}

/** 파종계획 미반영 + 미삭제 게시글 개수 (메인메뉴 배지용) */
export async function fetchUnprocessedPendingCount(): Promise<number> {
  const { count, error } = await supabase
    .from("unprocessed_orders")
    .select("*", { count: "exact", head: true })
    .is("deleted_at", null)
    .is("reflected_at", null);
  if (error || count == null) throw error ?? new Error("미처리 주문 수를 확인할 수 없습니다.");
  return count;
}

export async function addSowingPlanItem(
  planDate: string,
  orderer: string,
  crop: string,
  quantity: string,
  createdBy: string,
  sourceUnprocessedId?: string,
  trayType: string = "",
  trayCustom: string = "",
  seedOwner: SeedOwner = DEFAULT_SEED_OWNER,
): Promise<SowingPlanItem | null> {
  const fullPayload: Record<string, unknown> = {
    plan_date: planDate,
    orderer: orderer.trim() || "",
    crop: crop.trim() || "",
    quantity: quantity.trim() || "",
    tray_type: trayType || "",
    tray_custom: trayCustom || "",
    seed_owner: seedOwner,
    created_by: createdBy,
    ...(sourceUnprocessedId && { source_unprocessed_id: sourceUnprocessedId }),
  };
  let result = await supabase
    .from("sowing_plan_items")
    .insert(fullPayload)
    .select()
    .single();
  if (result.error && isMissingNewColumnsError(result.error.message)) {
    const legacyPayload: Record<string, unknown> = {
      plan_date: planDate,
      orderer: orderer.trim() || "",
      crop: crop.trim() || "",
      quantity: quantity.trim() || "",
      created_by: createdBy,
      ...(sourceUnprocessedId && { source_unprocessed_id: sourceUnprocessedId }),
    };
    result = await supabase
      .from("sowing_plan_items")
      .insert(legacyPayload)
      .select()
      .single();
  }
  if (result.error) throw new Error(result.error.code === "PGRST116" ? saveFailure(result.error) : result.error.message);
  return result.data ? mapPlanRow(result.data as Record<string, unknown>) : null;
}

export async function addUnprocessedOrder(
  content: string,
  createdBy: string,
  createdByEmail: string | null,
  createdByRoleLevel: number,
): Promise<UnprocessedOrder> {
  const fullPayload: Record<string, unknown> = {
    content: content.trim(),
    created_by: createdBy,
    created_by_email: createdByEmail ?? null,
    created_by_role_level: createdByRoleLevel,
  };
  let result = await supabase.from("unprocessed_orders").insert(fullPayload).select().single();
  if (result.error && isMissingUnprocessedOptionalColumnError(result.error.message)) {
    const legacyPayload: Record<string, unknown> = {
      content: content.trim(),
      created_by: createdBy,
    };
    if (createdByEmail) legacyPayload.created_by_email = createdByEmail;
    result = await supabase.from("unprocessed_orders").insert(legacyPayload).select().single();
  }
  if (result.error) throw new Error(result.error.code === "PGRST116" ? saveFailure(result.error) : result.error.message);
  if (!result.data) throw new Error("등록 결과를 받지 못했습니다.");
  const row = mapUnprocessedRow(result.data as Record<string, unknown>);
  if (!row.created_at) row.created_at = new Date().toISOString();
  if (row.created_by_role_level == null) row.created_by_role_level = createdByRoleLevel;
  if (!row.created_by_email && createdByEmail) row.created_by_email = createdByEmail;
  return row;
}

export async function updateUnprocessedOrder(id: string, content: string, revision: number): Promise<UnprocessedOrder> {
  const { data, error } = await supabase
    .from("unprocessed_orders")
    .update({ content: content.trim() })
    .eq("id", id).eq("revision", revision)
    .select()
    .single();
  if (error) throw new Error(error.code === "PGRST116" ? saveFailure(error) : error.message);
  if (!data) throw new Error("수정 결과를 받지 못했습니다.");
  return mapUnprocessedRow(data as Record<string, unknown>);
}

/** 영구 삭제: DB에서 즉시 삭제, 목록에 표시되지 않음 */
export async function deleteUnprocessedOrder(id: string, revision: number): Promise<void> {
  const { error } = await supabase.from("unprocessed_orders").delete().eq("id", id).eq("revision", revision).select("id").single();
  if (error) throw new Error(error.code === "PGRST116" ? saveFailure(error) : error.message);
}

/** 삭제된 지 24시간 지난 게시글을 DB에서 완전 삭제 */
export async function deleteOldSoftDeletedUnprocessedOrders(): Promise<void> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { error } = await supabase
    .from("unprocessed_orders")
    .delete()
    .not("deleted_at", "is", null)
    .lt("deleted_at", cutoff);
  if (error) throw new Error(error.code === "PGRST116" ? saveFailure(error) : error.message);
}

export async function reflectUnprocessedToPlan(
  unprocessedId: string,
  planDate: string,
  createdBy: string,
  orderer: string,
  crop: string,
  quantity: string,
  trayType: string = "",
  trayCustom: string = "",
  seedOwner: SeedOwner = DEFAULT_SEED_OWNER,
): Promise<{ planItem: SowingPlanItem | null; ok: boolean }> {
  const planItem = await addSowingPlanItem(
    planDate,
    orderer.trim() || "",
    crop.trim() || "",
    quantity.trim() || "",
    createdBy,
    unprocessedId,
    trayType,
    trayCustom,
    seedOwner,
  );
  if (!planItem) return { planItem: null, ok: false };
  const { error } = await supabase
    .from("unprocessed_orders")
    .update({
      reflected_at: new Date().toISOString(),
      reflected_plan_date: planDate,
    })
    .eq("id", unprocessedId);
  if (error) throw new Error("계획은 저장됐지만 주문 표시를 바꾸지 못했습니다. 파종계획을 확인해 주세요.");
  return { planItem, ok: true };
}

/** 반영 취소: 파종계획에서 제거하고 미처리 주문을 반영 전 상태로 복구 */
export async function unreflectUnprocessedOrder(
  unprocessedId: string,
): Promise<boolean> {
  const { error: delError } = await supabase
    .from("sowing_plan_items")
    .delete()
    .eq("source_unprocessed_id", unprocessedId);
  if (delError) throw new Error(delError.code === "PGRST116" ? saveFailure(delError) : delError.message);
  const { error: updError } = await supabase
    .from("unprocessed_orders")
    .update({ reflected_at: null, reflected_plan_date: null })
    .eq("id", unprocessedId);
  if (updError) throw new Error(updError.message);
  return true;
}

export async function updateSowingPlanItem(
  id: string,
  revision: number,
  data: {
    plan_date?: string;
    orderer: string;
    crop: string;
    quantity: string;
    tray_type?: string;
    tray_custom?: string;
    seed_owner?: SeedOwner;
  },
): Promise<SowingPlanItem | null> {
  const fullPayload: Record<string, unknown> = {
    orderer: data.orderer.trim() || "",
    crop: data.crop.trim() || "",
    quantity: data.quantity.trim() || "",
  };
  if (data.plan_date !== undefined) fullPayload.plan_date = data.plan_date;
  if (data.tray_type !== undefined) fullPayload.tray_type = data.tray_type;
  if (data.tray_custom !== undefined) fullPayload.tray_custom = data.tray_custom;
  if (data.seed_owner !== undefined) fullPayload.seed_owner = data.seed_owner;

  let result = await supabase
    .from("sowing_plan_items")
    .update(fullPayload)
    .eq("id", id).eq("revision", revision)
    .select()
    .single();
  if (result.error && isMissingNewColumnsError(result.error.message)) {
    const legacyPayload = {
      orderer: data.orderer.trim() || "",
      crop: data.crop.trim() || "",
      quantity: data.quantity.trim() || "",
    };
    result = await supabase
      .from("sowing_plan_items")
      .update(legacyPayload)
      .eq("id", id).eq("revision", revision)
      .select()
      .single();
  }
  if (result.error) throw new Error(result.error.code === "PGRST116" ? saveFailure(result.error) : result.error.message);

  if (data.plan_date && result.data) {
    const row = result.data as { source_unprocessed_id?: string | null };
    const sourceId = row?.source_unprocessed_id ?? null;
    if (sourceId) {
      const { error: updError } = await supabase
        .from("unprocessed_orders")
        .update({ reflected_plan_date: data.plan_date })
        .eq("id", sourceId);
      if (updError) throw new Error(updError.message);
    }
  }

  return result.data ? mapPlanRow(result.data as Record<string, unknown>) : null;
}

/** 파종계획 삭제. source_unprocessed_id가 있으면 해당 미처리 주문도 반영 전 상태로 복구 */
export async function deleteSowingPlanItem(id: string, revision: number): Promise<{
  ok: boolean;
  sourceUnprocessedId: string | null;
}> {
  const { data: existing, error: readError } = await supabase
    .from("sowing_plan_items")
    .select("source_unprocessed_id")
    .eq("id", id).eq("revision", revision)
    .single();
  if (readError) throw new Error(saveFailure(readError));
  const sourceId = (existing as { source_unprocessed_id: string | null } | null)
    ?.source_unprocessed_id ?? null;

  const { error: delError } = await supabase
    .from("sowing_plan_items")
    .delete()
    .eq("id", id).eq("revision", revision).select("id").single();
  if (delError) throw new Error(delError.code === "PGRST116" ? saveFailure(delError) : delError.message);

  if (sourceId) {
    const { error: updError } = await supabase
      .from("unprocessed_orders")
      .update({ reflected_at: null, reflected_plan_date: null })
      .eq("id", sourceId);
    if (updError) throw new Error(updError.message);
  }
  return { ok: true, sourceUnprocessedId: sourceId };
}

/** plan_date가 beforeDate 이전인 파종계획 삭제.
 *  연동된 미처리 주문(게시글)이 있으면 함께 영구 삭제하여,
 *  자동 삭제 후 게시글이 "미반영" 상태로 되살아나 빨간점/배지가 다시 켜지는 현상을 방지한다. */
export async function deleteOldSowingPlanItems(beforeDate: string): Promise<void> {
  const { data: oldItems, error: oldError } = await supabase
    .from("sowing_plan_items")
    .select("id, source_unprocessed_id")
    .lt("plan_date", beforeDate);
  if (oldError) throw oldError;
  const rows = (oldItems as { id: string; source_unprocessed_id: string | null }[]) ?? [];
  const sourceIds = Array.from(
    new Set(rows.map((r) => r.source_unprocessed_id).filter((id): id is string => !!id)),
  );

  const { error: delPlanError } = await supabase
    .from("sowing_plan_items")
    .delete()
    .lt("plan_date", beforeDate);
  if (delPlanError) throw new Error(delPlanError.message);

  if (sourceIds.length > 0) {
    const { error: delUnprocError } = await supabase
      .from("unprocessed_orders")
      .delete()
      .in("id", sourceIds);
    if (delUnprocError) throw new Error(delUnprocError.message);
  }
}

/** 파종계획 항목들을 파종 및 출하현황(orders)에 일괄 등록 */
export async function addOrdersFromPlanItems(
  planItems: SowingPlanItem[],
  createdBy: string,
): Promise<Order[]> {
  if (planItems.length === 0) return [];
  const { data: existing, error: existingError } = await supabase.from("orders")
    .select("source_sowing_plan_id").in("source_sowing_plan_id", planItems.map((item) => item.id));
  if (existingError) throw new Error(existingError.message);
  const reflected = new Set((existing ?? []).map((row) => row.source_sowing_plan_id));
  const results: Order[] = [];
  for (const item of planItems) {
    if (reflected.has(item.id)) continue;
    const i = (item.quantity || "").indexOf("+");
    const baseStr = i >= 0 ? (item.quantity || "").slice(0, i).trim() : (item.quantity || "").trim();
    const extraStr = i >= 0 ? (item.quantity || "").slice(i + 1).trim() : "";
    const quantity_base = parseFloat(baseStr.replace(",", ".")) || 0;
    const quantity_extra = parseFloat(extraStr.replace(",", ".")) || 0;
    const trayType = item.tray_type === "직접입력" ? (item.tray_custom || "").trim() : (item.tray_type || "").trim();
    const payload = {
      source_sowing_plan_id: item.id,
      customer_name: (item.orderer || "").trim(),
      crop_name: (item.crop || "").trim(),
      seed_owner: item.seed_owner === "주문자" ? "주문자" : "육묘장",
      sowing_date: (item.plan_date || "").slice(0, 10),
      shipping_date: null,
      tray_type: trayType || "200",
      quantity_base,
      quantity_extra,
      shipping_quantity: null,
      note: null,
      created_by: createdBy,
    };
    const { data, error } = await supabase.from("orders").insert(payload).select().single();
    if (error?.code === "23505") continue;
    if (error) throw new Error(error.code === "PGRST116" ? saveFailure(error) : error.message);
    if (!data) throw new Error("현황 반영 결과를 확인할 수 없습니다.");
    results.push(data as Order);
  }
  return results;
}

/** 전체 일자별 파종 건수 (캘린더용) */
export async function fetchPlanCountsByDate(
  year: number,
  month: number,
): Promise<Record<string, number>> {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  const last = new Date(year, month, 0);
  const lastStr = `${year}-${String(month).padStart(2, "0")}-${String(last.getDate()).padStart(2, "0")}`;
  const data = await fetchPaged<{id:string;plan_date:string}>((start,end) => supabase
    .from("sowing_plan_items")
    .select("id,plan_date", {count:"exact"})
    .gte("plan_date", first)
    .lte("plan_date", lastStr).order("id").range(start,end));
  const rows = (data as { plan_date: string }[]) ?? [];
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const d = r.plan_date.slice(0, 10);
    counts[d] = (counts[d] ?? 0) + 1;
  }
  return counts;
}


/** Check each write separately so a failed item can be retried independently. */
export async function reflectBatch(items: SowingPlanItem[], userId: string) {
  const failed: SowingPlanItem[] = [];
  let added = 0, skipped = 0;
  for (const item of items) {
    try {
      const result = await addOrdersFromPlanItems([item], userId);
      if (result.length) added++;
      else skipped++;
    } catch { failed.push(item); }
  }
  return { added, skipped, failed };
}
