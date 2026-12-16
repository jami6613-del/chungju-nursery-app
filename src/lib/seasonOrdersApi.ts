import { fetchPaged } from "./pagination";
/** 시즌 작물 주문현황: 5개 화이트보드, 각 보드별 작물명 + 주문 항목들 (Supabase 공용 저장) */

import { supabase } from "../supabaseClient";

export interface SeasonOrderItem {
  id: string;
  revision: number;
  boardIndex: number;
  orderer: string;
  variety: string;
  quantity: string;
  quantity_unit: "판" | "포기";
  contact: string;
  note: string;
  sold: boolean;
}

export interface SeasonOrderData {
  revisions: Record<number, number>;
  boards: Record<number, string>; // boardIndex -> crop name
  items: SeasonOrderItem[];
}

function mapItem(row: Record<string, unknown>): SeasonOrderItem {
  const unit = row.quantity_unit === "포기" ? "포기" : "판";
  return {
    revision: Number(row.revision),
    id: row.id as string,
    boardIndex: row.board_index as number,
    orderer: (row.orderer as string) ?? "",
    variety: (row.variety as string) ?? "",
    quantity: row.quantity != null ? String(row.quantity) : "",
    quantity_unit: unit,
    contact: (row.contact as string) ?? "",
    note: (row.note as string) ?? "",
    sold: row.sold === true,
  };
}

function normalizeKoreanMobile(contact: string): string {
  const digits = String(contact || "").replace(/\D/g, "");
  if (!digits) return "";

  // 8자리만 입력하면 010을 붙여서 처리 (12345678 / 1234-5678)
  const full = digits.length === 8 ? `010${digits}` : digits;

  if (full.length >= 11) return `${full.slice(0, 3)}-${full.slice(3, 7)}-${full.slice(7, 11)}`;
  if (full.length >= 7) return `${full.slice(0, 3)}-${full.slice(3, 7)}-${full.slice(7)}`;
  if (full.length >= 4) return `${full.slice(0, 3)}-${full.slice(3)}`;
  return full;
}

export async function fetchSeasonOrderData(): Promise<SeasonOrderData> {
  const { data: boardsData, error: boardsError } = await supabase
    .from("season_orders_boards")
    .select("board_index,crop_name,revision");
  if (boardsError) throw boardsError;
  const revisions: Record<number,number> = {};
  const boards: Record<number, string> = {};
  for (const row of (boardsData as { board_index: number; crop_name: string; revision: number }[]) ?? []) {
    revisions[row.board_index] = row.revision;
    boards[row.board_index] = row.crop_name ?? "";
  }

  const items = await fetchPaged((start,end) => supabase.from("season_orders_items")
    .select("*", { count: "exact" }).order("created_at").order("id").range(start,end));
  return { boards, revisions, items: items.map(mapItem) };
}

export async function setBoardCropName(
  boardIndex: number,
  cropName: string,
  revision: number,
  userId?: string,
): Promise<void> {
  // The five boards persist through rollover. No client should re-create them.
  const { error } = await supabase
    .from("season_orders_boards")
    .update({ crop_name: cropName.trim(), updated_at: new Date().toISOString(), updated_by: userId ?? null })
    .eq("board_index", boardIndex).eq("revision", revision)
    .select("board_index")
    .single();
  if (error) throw error;
}

export async function addSeasonOrderItem(
  boardIndex: number,
  orderer: string,
  variety: string,
  quantity: string,
  quantityUnit: "판" | "포기",
  contact: string,
  userId?: string,
): Promise<SeasonOrderItem> {
  const payload = {
    board_index: boardIndex,
    orderer: orderer.trim(),
    variety: variety.trim(),
    quantity: Number(String(quantity || "0").replace(",", ".")) || 0,
    quantity_unit: quantityUnit === "포기" ? "포기" : "판",
    contact: normalizeKoreanMobile(contact.trim()),
    note: "",
    sold: false,
    created_by: userId ?? null,
    updated_by: userId ?? null,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await supabase.from("season_orders_items").insert(payload).select().single();
  if (error || !data) throw error ?? new Error();
  return mapItem(data);
}

export async function updateSeasonOrderItem(
  id: string,
  revision: number,
  updates: Partial<Pick<SeasonOrderItem, "orderer" | "variety" | "quantity" | "quantity_unit" | "contact" | "note" | "sold">>,
  userId?: string,
): Promise<SeasonOrderItem> {
  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    updated_by: userId ?? null,
  };
  if (updates.orderer != null) payload.orderer = String(updates.orderer);
  if (updates.variety != null) payload.variety = String(updates.variety);
  if (updates.quantity != null) payload.quantity = Number(String(updates.quantity).replace(",", ".")) || 0;
  if (updates.quantity_unit != null) payload.quantity_unit = updates.quantity_unit === "포기" ? "포기" : "판";
  if (updates.contact != null) payload.contact = normalizeKoreanMobile(String(updates.contact));
  if (updates.note != null) payload.note = String(updates.note);
  if (updates.sold != null) payload.sold = updates.sold === true;

  const { data, error } = await supabase.from("season_orders_items").update(payload).eq("id", id).eq("revision", revision).select().single();
  if (error || !data) throw error ?? new Error();
  return mapItem(data as Record<string, unknown>);
}

export async function deleteSeasonOrderItem(id: string, revision: number): Promise<boolean> {
  const { error } = await supabase.from("season_orders_items").delete().eq("id", id).eq("revision", revision).select("id").single();
  if (error) throw error;
  return !error;
}
