import { confirmPlan,saveFailure,staleMessage } from "./lib/workChecks";
import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { AutumnFriends } from "./components/AutumnFriends";
import { Navigate,useNavigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { isSupabaseConfigured } from "./supabaseClient";
import type { SowingPlanItem,UnprocessedOrder,SeedOwner } from "./types";
import {
reflectBatch,
fetchPlanCountsByDate,
fetchSowingPlanItems,
fetchUnprocessedOrders,deleteOldSoftDeletedUnprocessedOrders,
addSowingPlanItem,
addUnprocessedOrder,
reflectUnprocessedToPlan,
unreflectUnprocessedOrder,
updateSowingPlanItem,
deleteSowingPlanItem,
deleteOldSowingPlanItems,
updateUnprocessedOrder,
deleteUnprocessedOrder
} from "./lib/planningApi";
import { DateWheel } from "./components/DateWheel";
import { Modal } from "./components/Modal";
import { PlanOrdererSearch } from "./components/PlanOrdererSearch";
import { TextField,SelectField,PrimaryButton,SecondaryButton } from "./components/ui";
import { ROLE_LABEL,ROLE_LEVELS,canRequestEdits,canWriteOrders,canReflectToPlan,canAddPlanItem } from "./lib/permissions";
import { notifyOrder } from "./lib/pushApi";
import { useTouchScroll } from "./hooks/useTouchScroll";

import { TRAY_OPTIONS,setAppIconBadge,getLocalDateString,formatDateTimeKO,planQuantityDisplay,planQuantityParse,planQuantityToParts,addPlanQuantity } from "./shared";

const PLAN_WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
const PLAN_MONTH_KO = "1월,2월,3월,4월,5월,6월,7월,8월,9월,10월,11월,12월".split(",");
function planDateHeader(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const w = PLAN_WEEKDAY_KO[d.getDay()];
  return `${String(m).padStart(2, "0")}월 ${String(day).padStart(2, "0")}일 ${w}`;
}
function getThreeDaysFrom(focusDate: string): string[] {
  const d = new Date(focusDate + "T00:00:00");
  const out: string[] = [];
  for (let i = 0; i < 3; i++) {
    const x = new Date(d);
    x.setDate(d.getDate() + i);
    out.push(
      `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`,
    );
  }
  return out;
}
const UNPROCESSED_PAGE_SIZE = 10;
const UNPROCESSED_MAX_PAGES = 10;
const MAX_UNPROCESSED = UNPROCESSED_PAGE_SIZE * UNPROCESSED_MAX_PAGES; // 100
const PLAN_DATE_DAYS_AGO = 60;
const PLAN_DATE_DAYS_AHEAD = 60;

function getPlanAllowedRange(): { min: string; max: string } {
  const t = new Date();
  const minD = new Date(t);
  minD.setDate(minD.getDate() - PLAN_DATE_DAYS_AGO);
  const maxD = new Date(t);
  maxD.setDate(maxD.getDate() + PLAN_DATE_DAYS_AHEAD);
  return {
    min: getLocalDateString(minD),
    max: getLocalDateString(maxD),
  };
}
function clampPlanDate(dateStr: string): string {
  const { min, max } = getPlanAllowedRange();
  if (dateStr < min) return min;
  if (dateStr > max) return max;
  return dateStr;
}

/** 본인 글이거나, 상위 등급(숫자 작음)이 하위 등급 작성자 글일 때 수정/삭제 가능 */
function canEditDeleteUnprocessedOrder(
  user: { id: string; role_level: number } | null,
  order: UnprocessedOrder,
): boolean {
  if (!user) return false;
  if (order.deleted_at || user.role_level > 2) return false;
  if (user.role_level === 2) return order.created_by === user.id && !order.reflected_at;
  if (order.created_by === user.id) return true;
  const authorLevel = order.created_by_role_level ?? 3;
  return user.role_level < authorLevel; // 숫자 작을수록 상위 등급
}

export function PlanningPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [now, setNow] = React.useState(() => new Date());
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const [focusDate, setFocusDate] = React.useState(() =>
    clampPlanDate(getLocalDateString()),
  );
  const [planItems, setPlanItems] = React.useState<SowingPlanItem[]>([]);
  const [unprocessed, setUnprocessed] = React.useState<UnprocessedOrder[]>([]);
  const [unprocessedPage, setUnprocessedPage] = React.useState(1);
  const planSequence = React.useRef(0);
  const memoSequence = React.useRef(0);
  const [planFailed,setPlanFailed] = React.useState(false);
  const [memoFailed,setMemoFailed] = React.useState(false);
  const [calendarFailed,setCalendarFailed] = React.useState(false);
  const [batch, setBatch] = React.useState<Awaited<ReturnType<typeof reflectBatch>> | null>(null);
  const [planLoading, setPlanLoading] = React.useState(false);
  const [unprocessedLoading, setUnprocessedLoading] = React.useState(false);
  const [addPlanOpen, setAddPlanOpen] = React.useState<string | null>(null);
  const [addPlanForm, setAddPlanForm] = React.useState({
    orderer: "",
    crop: "",
    quantity_base: "",
    quantity_extra: "",
    tray_type: "200",
    tray_custom: "",
    seed_owner: "육묘장" as SeedOwner,
  });
  const [addPlanBusy, setAddPlanBusy] = React.useState(false);
  const [addPlanError, setAddPlanError] = React.useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = React.useState(false);
  const [planOrdererSearchOpen, setPlanOrdererSearchOpen] = React.useState(false);
  const [calendarYear, setCalendarYear] = React.useState(new Date().getFullYear());
  const [calendarMonth, setCalendarMonth] = React.useState(new Date().getMonth() + 1);
  const [planCounts, setPlanCounts] = React.useState<Record<string, number>>({});
  const [addUnprocessedOpen, setAddUnprocessedOpen] = React.useState(false);
  const [addUnprocessedText, setAddUnprocessedText] = React.useState("");
  const [addUnprocessedBusy, setAddUnprocessedBusy] = React.useState(false);
  const [addUnprocessedError, setAddUnprocessedError] = React.useState<string | null>(null);
  const [reflectOrder, setReflectOrder] = React.useState<UnprocessedOrder | null>(null);
  const [reflectDate, setReflectDate] = React.useState("");
  const [reflectForm, setReflectForm] = React.useState({
    orderer: "",
    crop: "",
    quantity_base: "",
    quantity_extra: "",
    tray_type: "200",
    tray_custom: "",
    seed_owner: "육묘장" as SeedOwner,
  });
  const [reflectDateOpen, setReflectDateOpen] = React.useState(false);
  const [reflectBusy, setReflectBusy] = React.useState(false);
  const [unreflectOrder, setUnreflectOrder] = React.useState<UnprocessedOrder | null>(null);
  const [unreflectBusy, setUnreflectBusy] = React.useState(false);
  const [postActionOrder, setPostActionOrder] = React.useState<UnprocessedOrder | null>(null);
  const [editOrder, setEditOrder] = React.useState<UnprocessedOrder | null>(null);
  const [editOrderContent, setEditOrderContent] = React.useState("");
  const [editOrderBusy, setEditOrderBusy] = React.useState(false);
  const [deleteOrder, setDeleteOrder] = React.useState<UnprocessedOrder | null>(null);
  const [deleteOrderBusy, setDeleteOrderBusy] = React.useState(false);
  const [noReflectToast, setNoReflectToast] = React.useState<{
    show: boolean;
    x: number;
    y: number;
    fading?: boolean;
  } | null>(null);
  const [planItemPopup, setPlanItemPopup] = React.useState<SowingPlanItem | null>(null);
  const [planItemEditForm, setPlanItemEditForm] = React.useState({
    plan_date: "",
    orderer: "",
    crop: "",
    quantity_base: "",
    quantity_extra: "",
    tray_type: "200",
    tray_custom: "",
    seed_owner: "육묘장" as SeedOwner,
  });
  const [planItemSaveBusy, setPlanItemSaveBusy] = React.useState(false);
  const [planItemSaveError, setPlanItemSaveError] = React.useState<string | null>(null);
  const [planItemDeleteBusy, setPlanItemDeleteBusy] = React.useState(false);
  const [reflectPlanToOrdersDate, setReflectPlanToOrdersDate] = React.useState<string | null>(null);
  const [reflectPlanToOrdersBusy, setReflectPlanToOrdersBusy] = React.useState(false);
  const planDateLongPressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const unprocessedListScrollRef = React.useRef<HTMLDivElement>(null);
  useTouchScroll(unprocessedListScrollRef);
  const unprocessedTouchStartRef = React.useRef<{ x: number; y: number } | null>(null);
  const unprocessedTouchMovedRef = React.useRef(false);

  const scrollUnprocessedToTop = React.useCallback(() => {
    const el = unprocessedListScrollRef.current;
    if (!el) return;
    // 페이지를 바꿀 때, 항상 상단부터 보이도록 강제
    requestAnimationFrame(() => {
      try {
        el.scrollTo({ top: 0, left: 0, behavior: "auto" });
      } catch {
        el.scrollTop = 0;
      }
    });
  }, []);

  const threeDays = React.useMemo(() => getThreeDaysFrom(focusDate), [focusDate]);

  React.useEffect(() => {
    const el = unprocessedListScrollRef.current;
    if (!el) return;
    const THRESHOLD = 10;
    const onStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        unprocessedTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        unprocessedTouchMovedRef.current = false;
      }
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || !unprocessedTouchStartRef.current) return;
      const dx = e.touches[0].clientX - unprocessedTouchStartRef.current.x;
      const dy = e.touches[0].clientY - unprocessedTouchStartRef.current.y;
      if (Math.abs(dx) > THRESHOLD || Math.abs(dy) > THRESHOLD) unprocessedTouchMovedRef.current = true;
    };
    const onEnd = () => {
      unprocessedTouchStartRef.current = null;
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  const clearPlanDateLongPressTimer = React.useCallback(() => {
    if (planDateLongPressTimerRef.current) {
      clearTimeout(planDateLongPressTimerRef.current);
      planDateLongPressTimerRef.current = null;
    }
  }, []);

  const handlePlanDateLongPressEnd = React.useCallback(() => {
    clearPlanDateLongPressTimer();
  }, [clearPlanDateLongPressTimer]);

  React.useEffect(() => {
    const clamped = clampPlanDate(focusDate);
    if (clamped !== focusDate) setFocusDate(clamped);
  }, [focusDate]);

  const loadPlan = React.useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const request = ++planSequence.current;
    setPlanLoading(true);
    try {
      const t = new Date();
      const beforeD = new Date(t);
      beforeD.setDate(beforeD.getDate() - PLAN_DATE_DAYS_AGO);
      const beforeDate = getLocalDateString(beforeD);
      if (canWriteOrders(user)) await deleteOldSowingPlanItems(beforeDate);
      const items = await fetchSowingPlanItems(threeDays[0], threeDays[2]);
      if (request !== planSequence.current) return;
      setPlanItems(items);
      setPlanFailed(false);
    } catch {
      if (request === planSequence.current) setPlanFailed(true);
    } finally {
      if (request === planSequence.current) setPlanLoading(false);
    }
  }, [threeDays[0], threeDays[2], user?.role_level]);

  const loadUnprocessed = React.useCallback(async () => {
    if (!isSupabaseConfigured) return;
    const request = ++memoSequence.current;
    setUnprocessedLoading(true);
    try {
      try {
        if (canWriteOrders(user)) await deleteOldSoftDeletedUnprocessedOrders();
      } catch {
        // deleted_at 컬럼 미적용 등으로 실패해도 목록 로드는 계속
      }
      const list = await fetchUnprocessedOrders();
      if (request !== memoSequence.current) return;
      setUnprocessed(list);
      setMemoFailed(false);
    } catch {
      if (request === memoSequence.current) setMemoFailed(true);
    } finally {
      if (request === memoSequence.current) setUnprocessedLoading(false);
    }
  }, [user?.role_level]);

  const loadCalendarCounts = React.useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const counts = await fetchPlanCountsByDate(calendarYear, calendarMonth);
      setPlanCounts(counts); setCalendarFailed(false);
    } catch {
      setCalendarFailed(true);
    }
  }, [calendarYear, calendarMonth]);

  React.useEffect(() => {
    void loadPlan();
  }, [loadPlan]);
  React.useEffect(() => {
    void loadUnprocessed();
  }, [loadUnprocessed]);

  const visibleUnprocessed = React.useMemo(
    () => unprocessed.filter((o) => !o.deleted_at),
    [unprocessed],
  );

  const unprocessedPendingCount = React.useMemo(
    () => visibleUnprocessed.filter((o) => !o.reflected_at).length,
    [visibleUnprocessed],
  );
  React.useEffect(() => {
    setAppIconBadge(unprocessedPendingCount);
  }, [unprocessedPendingCount]);

  const totalUnprocessedPages = Math.min(
    UNPROCESSED_MAX_PAGES,
    Math.max(1, Math.ceil(visibleUnprocessed.length / UNPROCESSED_PAGE_SIZE)),
  );
  React.useEffect(() => {
    if (unprocessedPage > totalUnprocessedPages)
      setUnprocessedPage(Math.max(1, totalUnprocessedPages));
  }, [totalUnprocessedPages, unprocessedPage]);
  React.useEffect(() => {
    if (calendarOpen) void loadCalendarCounts();
  }, [calendarOpen, loadCalendarCounts]);

  React.useEffect(() => {
    if (!noReflectToast?.show || noReflectToast.fading) return;
    const t = setTimeout(() => {
      setNoReflectToast((prev) => (prev ? { ...prev, fading: true } : null));
    }, 2000);
    return () => clearTimeout(t);
  }, [noReflectToast?.show, noReflectToast?.fading]);
  React.useEffect(() => {
    if (!noReflectToast?.fading) return;
    const t = setTimeout(() => setNoReflectToast(null), 300);
    return () => clearTimeout(t);
  }, [noReflectToast?.fading]);

  const handleAddPlanSubmit = async () => {
    if (!user || !addPlanOpen || !confirmPlan(addPlanForm)) return;
    setAddPlanBusy(true);
    setAddPlanError(null);
    try {
      const quantity = planQuantityDisplay(addPlanForm.quantity_base, addPlanForm.quantity_extra);
      const item = await addSowingPlanItem(
        addPlanOpen,
        addPlanForm.orderer,
        addPlanForm.crop,
        quantity,
        user.id,
        undefined,
        addPlanForm.tray_type,
        addPlanForm.tray_type === "직접입력" ? addPlanForm.tray_custom : "",
        addPlanForm.seed_owner,
      );
      if (item) {
        setPlanItems((prev) => [...prev, item].sort((a, b) => a.plan_date.localeCompare(b.plan_date) || a.created_at.localeCompare(b.created_at)));
        setAddPlanOpen(null);
        setAddPlanForm({
          orderer: "",
          crop: "",
          quantity_base: "",
          quantity_extra: "",
          tray_type: "200",
          tray_custom: "",
          seed_owner: "육묘장",
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "등록에 실패했습니다.";
      const hint = /column.*does not exist|tray_type|tray_custom|seed_owner/i.test(msg)
        ? " Supabase에서 supabase-sowing-plan-tray-seed.sql 을 실행했는지 확인하세요."
        : "";
      setAddPlanError(msg + hint);
    } finally {
      setAddPlanBusy(false);
    }
  };

  const handleAddUnprocessedSubmit = async () => {
    if (!user || !canRequestEdits(user) || !addUnprocessedText.trim()) return;
    setAddUnprocessedError(null);
    setAddUnprocessedBusy(true);
    try {
      const order = await addUnprocessedOrder(
        addUnprocessedText.trim(),
        user.id,
        (user.name || user.email) ?? null,
        user.role_level,
      );
      void notifyOrder(order.id).catch(() => alert("주문은 저장됐습니다. 일부 실무자 알림 발송을 확인하지 못했습니다. 주문을 다시 등록하지 마세요."));
      const withoutDup = unprocessed.filter((o) => o.id !== order.id);
      let next = [order, ...withoutDup];
      const toDelete: UnprocessedOrder[] = [];
      if (next.length > MAX_UNPROCESSED) {
        const sorted = [...next]
          .filter((o) => !o.reflected_at && o.id !== order.id)
          .sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));
        const overflow = next.length - MAX_UNPROCESSED;
        toDelete.push(...sorted.slice(0, overflow));
        const deleteIds = new Set(toDelete.map((o) => o.id));
        next = next.filter((x) => !deleteIds.has(x.id));
      }
      setUnprocessed(next);
      setUnprocessedPage(1);
      scrollUnprocessedToTop();
      setAddUnprocessedOpen(false);
      setAddUnprocessedText("");
      for (const o of toDelete) {
        try {
          await deleteUnprocessedOrder(o.id, o.revision);
        } catch {
          // 삭제 실패해도 새 주문 등록은 유지
        }
      }
      try {
        const list = await fetchUnprocessedOrders();
        setUnprocessed(list);
      } catch {
        // 낙관적 갱신은 이미 반영됨
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "등록에 실패했습니다.";
      setAddUnprocessedError(msg);
    } finally {
      setAddUnprocessedBusy(false);
    }
  };

  const handleReflectConfirm = () => {
    if (!reflectOrder) return;
    setReflectForm({
      orderer: "",
      crop: "",
      quantity_base: "",
      quantity_extra: "",
      tray_type: "200",
      tray_custom: "",
      seed_owner: "육묘장",
    });
    setReflectDate(focusDate);
    setReflectDateOpen(true);
  };

  const handleReflectDateSubmit = async () => {
    if (!user || !reflectOrder || !reflectDate || !confirmPlan(reflectForm)) return;
    setReflectBusy(true);
    try {
      const quantity = planQuantityDisplay(reflectForm.quantity_base, reflectForm.quantity_extra);
      const { ok } = await reflectUnprocessedToPlan(
        reflectOrder.id,
        reflectDate,
        user.id,
        reflectForm.orderer,
        reflectForm.crop,
        quantity,
        reflectForm.tray_type,
        reflectForm.tray_type === "직접입력" ? reflectForm.tray_custom : "",
        reflectForm.seed_owner,
      );
      if (ok) {
        setUnprocessed((prev) =>
          prev.map((o) =>
            o.id === reflectOrder.id
              ? {
                  ...o,
                  reflected_at: new Date().toISOString(),
                  reflected_plan_date: reflectDate,
                }
              : o,
          ),
        );
        void loadPlan(); void loadUnprocessed();
        setReflectDateOpen(false);
        setReflectOrder(null);
        setReflectForm({
          orderer: "",
          crop: "",
          quantity_base: "",
          quantity_extra: "",
          tray_type: "200",
          tray_custom: "",
          seed_owner: "육묘장",
        });
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : saveFailure(e));
      void loadPlan(); void loadUnprocessed();
    } finally {
      setReflectBusy(false);
    }
  };

  const handleEditOrderSubmit = async () => {
    if (!editOrder) return;
    setEditOrderBusy(true);
    try {
      const updated = await updateUnprocessedOrder(editOrder.id, editOrderContent, editOrder.revision);
      setUnprocessed((prev) => prev.map((o) => (o.id === editOrder.id ? updated : o)));
      setEditOrder(null);
      setEditOrderContent("");
      setPostActionOrder(null);
    } catch (e) {
      alert(e instanceof Error ? e.message : saveFailure(e));
      void loadPlan(); void loadUnprocessed();
    } finally {
      setEditOrderBusy(false);
    }
  };

  const handleDeleteOrderConfirm = async () => {
    if (!deleteOrder) return;
    setDeleteOrderBusy(true);
    try {
      await deleteUnprocessedOrder(deleteOrder.id, deleteOrder.revision);
      setUnprocessed((prev) => prev.filter((o) => o.id !== deleteOrder.id));
      setDeleteOrder(null);
      setPostActionOrder(null);
    } catch (e) {
      alert(e instanceof Error ? e.message : saveFailure(e));
      void loadPlan(); void loadUnprocessed();
    } finally {
      setDeleteOrderBusy(false);
    }
  };

  const handleUnreflectSubmit = async () => {
    if (!unreflectOrder) return;
    setUnreflectBusy(true);
    try {
      await unreflectUnprocessedOrder(unreflectOrder.id);
      setUnprocessed((prev) =>
        prev.map((o) =>
          o.id === unreflectOrder.id
            ? { ...o, reflected_at: null, reflected_plan_date: null }
            : o,
        ),
      );
      void loadPlan(); void loadUnprocessed();
      setUnreflectOrder(null);
    } catch (e) {
      alert(e instanceof Error ? e.message : saveFailure(e));
      void loadPlan(); void loadUnprocessed();
    } finally {
      setUnreflectBusy(false);
    }
  };

  const handlePlanItemSave = async () => {
    if (!planItemPopup) return;
    const newPlanDate = planItemEditForm.plan_date?.trim() || planItemPopup.plan_date;
    if (!newPlanDate || !confirmPlan(planItemEditForm)) return;
    setPlanItemSaveBusy(true);
    setPlanItemSaveError(null);
    try {
      const quantity = planQuantityDisplay(planItemEditForm.quantity_base, planItemEditForm.quantity_extra);
      const updated = await updateSowingPlanItem(planItemPopup.id, planItemPopup.revision, {
        plan_date: newPlanDate,
        orderer: planItemEditForm.orderer,
        crop: planItemEditForm.crop,
        quantity,
        tray_type: planItemEditForm.tray_type,
        tray_custom: planItemEditForm.tray_type === "직접입력" ? planItemEditForm.tray_custom : "",
        seed_owner: planItemEditForm.seed_owner,
      });
      if (updated) {
        const merged: SowingPlanItem = {
          ...updated,
          plan_date: newPlanDate,
          tray_type: planItemEditForm.tray_type,
          tray_custom: planItemEditForm.tray_type === "직접입력" ? planItemEditForm.tray_custom : "",
          seed_owner: planItemEditForm.seed_owner,
        };
        setPlanItems((prev) => {
          const isInRange = [threeDays[0], threeDays[1], threeDays[2]].includes(newPlanDate);
          if (isInRange) {
            return prev.map((p) => (p.id === planItemPopup.id ? merged : p));
          }
          return prev.filter((p) => p.id !== planItemPopup.id);
        });
        if (planItemPopup.source_unprocessed_id) {
          setUnprocessed((prev) =>
            prev.map((o) =>
              o.id === planItemPopup.source_unprocessed_id
                ? { ...o, reflected_plan_date: newPlanDate }
                : o,
            ),
          );
        }
        setPlanItemPopup(null);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "수정에 실패했습니다.";
      const hint = /column.*does not exist|tray_type|tray_custom|seed_owner/i.test(msg)
        ? " Supabase에서 supabase-sowing-plan-tray-seed.sql 을 실행했는지 확인하세요."
        : "";
      setPlanItemSaveError(msg + hint);
    } finally {
      void loadUnprocessed(); void loadPlan(); setPlanItemSaveBusy(false);
    }
  };

  const handlePlanItemDelete = async () => {
    if (!planItemPopup) return;
    const msg = planItemPopup.source_unprocessed_id
      ? "이 파종계획을 삭제하면 연결된 미처리 주문도 반영 전 상태로 돌아갑니다. 삭제하시겠습니까?"
      : "이 파종계획을 삭제하시겠습니까?";
    if (!window.confirm(msg)) return;
    setPlanItemDeleteBusy(true);
    try {
      const { sourceUnprocessedId } = await deleteSowingPlanItem(planItemPopup.id, planItemPopup.revision);
      setPlanItems((prev) => prev.filter((p) => p.id !== planItemPopup.id));
      if (sourceUnprocessedId) {
        setUnprocessed((prev) =>
          prev.map((o) =>
            o.id === sourceUnprocessedId
              ? { ...o, reflected_at: null, reflected_plan_date: null }
              : o,
          ),
        );
      }
      setPlanItemPopup(null);
    } catch (e) {
      alert(e instanceof Error ? e.message : saveFailure(e));
      void loadPlan(); void loadUnprocessed();
    } finally {
      void loadUnprocessed(); setPlanItemDeleteBusy(false);
    }
  };

  const calendarDays = React.useMemo(() => {
    const first = new Date(calendarYear, calendarMonth - 1, 1);
    const last = new Date(calendarYear, calendarMonth, 0);
    const firstDay = first.getDay();
    const days: (number | null)[] = [];
    for (let i = 0; i < firstDay; i++) days.push(null);
    for (let i = 1; i <= last.getDate(); i++) days.push(i);
    return days;
  }, [calendarYear, calendarMonth]);

  if (!user) return <Navigate to="/" replace />;

  return (
    <div className="autumn-stage flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-autumn-canvas text-autumn-ink">
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-surface/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-extrabold tracking-tight sm:text-2xl">충주 친환경 육묘장</div>
            <div className="text-xs text-autumn-secondary sm:text-sm">주문 및 파종계획</div>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2.5 text-right text-[0.825rem] sm:gap-3 sm:text-[1.1rem]">
            <button
              type="button"
              onClick={() => setRoleInfoOpen(true)}
              className="rounded-full bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5"
            >
              {ROLE_LABEL[user.role_level]}
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5"
            >
              로그아웃
            </button>
            <span className="hidden text-autumn-secondary sm:inline">{formatDateTimeKO(now)}</span>
            <button
              type="button"
              onClick={() => navigate("/menu")}
              className="rounded-lg bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5"
            >
              메인메뉴
            </button>
          </div>
        </div>
      </header>

      <Modal open={roleInfoOpen} title="권한 등급 안내" onClose={() => setRoleInfoOpen(false)}>
        <div className="space-y-2 text-sm text-autumn-ink">
          {ROLE_LEVELS.map((level) => (
            <div key={level}>
              {ROLE_LABEL[level]}
              {level === user.role_level && (
                <span className="ml-1 text-amber-700">* 현재 나의 등급입니다.</span>
              )}
            </div>
          ))}
        </div>
        <p className="mt-4 border-t border-autumn-border pt-3 text-xs text-autumn-secondary">
          권한에 관해서는 최고관리자에게 문의해 주세요.
        </p>
      </Modal>

      {/* 권한 없음 토스트 (Lv2/Lv3이 + 버튼 클릭 시) - 화면 안에 고정 표시 */}
      {noReflectToast && (
        <div
          className="pointer-events-none fixed left-4 right-4 top-20 z-[100] mx-auto max-w-[min(20rem,calc(100vw-2rem))] rounded-lg bg-autumn-soft px-4 py-3 text-center text-sm font-medium leading-snug text-autumn-ink shadow-lg ring-1 ring-autumn-border transition-opacity duration-300"
          style={{
            opacity: noReflectToast.fading ? 0 : 1,
          }}
        >
          권한이 없습니다. 최고관리자에게 문의하세요.
        </div>
      )}

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* 상단 절반: 일자별 파종계획 화이트보드 (메뉴 영역 상하 50%) */}
        <section className="flex min-h-0 shrink-0 flex-col overflow-hidden border-b border-autumn-border bg-autumn-surface/50" style={{ height: "50%" }}>
          <div className="flex items-center justify-end gap-1.5 px-2 py-1 sm:gap-2 sm:px-3 sm:pr-4">
            <AutumnFriends variant="friends" className="autumn-planning-friends" />
            {focusDate !== getLocalDateString() && (
              <button
                type="button"
                onClick={() => setFocusDate(clampPlanDate(getLocalDateString()))}
                className="rounded-lg bg-lime-500 px-2 py-1.5 text-xs font-medium text-lime-950 hover:bg-lime-400 sm:px-3 sm:py-2 sm:text-sm"
              >
                오늘 날짜로 다시 이동
              </button>
            )}
            <button
              type="button"
              onClick={() => setCalendarOpen(true)}
              className="rounded-lg bg-autumn-soft px-3 py-2 text-sm font-medium text-autumn-ink hover:bg-autumn-muted sm:rounded-xl sm:px-5 sm:py-2.5 sm:text-base"
            >
              전체 파종계획 보기
            </button>
          </div>
          <div className="flex flex-1 min-h-0 overflow-x-auto overflow-y-hidden px-2 pt-1 pb-2 snap-x snap-mandatory sm:overflow-visible sm:snap-none sm:px-3 sm:pb-3">
            {planFailed ? <button className="m-auto text-red-700 underline" onClick={loadPlan}>파종계획 조회 실패 · 다시 불러오기</button> : planLoading ? (
              <div className="flex flex-1 items-center justify-center text-autumn-secondary">로딩 중...</div>
            ) : (
              <div className="flex min-h-full flex-1 flex-nowrap gap-3 sm:min-w-0 sm:gap-4">
                {threeDays.map((dateStr) => {
                  const items = planItems.filter((i) => i.plan_date === dateStr);
                  const trayTotals: Record<string, { base: number; extra: number }> = {};
                  for (const item of items) {
                    const trayKey =
                      (item.tray_type === "직접입력" ? (item.tray_custom || "").trim() : (item.tray_type || "").trim()) || "미지정";
                    const quantity = planQuantityToParts(item.quantity || "");
                    const current = trayTotals[trayKey] ?? { base: 0, extra: 0 };
                    trayTotals[trayKey] = {
                      base: addPlanQuantity(current.base, quantity.base),
                      extra: addPlanQuantity(current.extra, quantity.extra),
                    };
                  }
                  const traySummaryEntries = Object.entries(trayTotals)
                    .filter(([, quantity]) => quantity.base > 0 || quantity.extra > 0)
                    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
                  return (
                    <div
                      key={dateStr}
                      className="flex w-[calc(100vw-1rem)] min-w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] flex-shrink-0 snap-start flex-col overflow-hidden rounded-xl border-4 border-autumn-line bg-autumn-soft/40 sm:w-auto sm:min-w-0 sm:max-w-none sm:flex-1 sm:rounded-2xl"
                      style={{
                        boxShadow:
                          "0 4px 6px -1px rgba(0,0,0,0.12), 0 8px 20px -4px rgba(0,0,0,0.14), 0 0 0 1px rgba(0,0,0,0.06) inset",
                      }}
                    >
                      {/* 화이트보드 프레임(상단) */}
                      <div className="flex items-center justify-between border-b-2 border-autumn-line bg-gradient-to-b from-autumn-sand to-autumn-sand px-3 py-2.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3)] sm:px-3 sm:py-3">
                        <span
                          role="button"
                          tabIndex={0}
                          onPointerDown={() => {
                            if (!canReflectToPlan(user) || items.length === 0) return;
                            clearPlanDateLongPressTimer();
                            planDateLongPressTimerRef.current = setTimeout(
                              () => {
                                planDateLongPressTimerRef.current = null;
                                setBatch(null); setReflectPlanToOrdersDate(dateStr);
                              },
                              1300,
                            );
                          }}
                          onPointerUp={handlePlanDateLongPressEnd}
                          onPointerLeave={handlePlanDateLongPressEnd}
                          onPointerCancel={handlePlanDateLongPressEnd}
                          className="flex-1 cursor-default select-none text-center text-lg font-bold leading-tight text-autumn-ink drop-shadow-sm sm:text-xl [font-size:clamp(0.75rem,5vw,1.75rem)]"
                        >
                          {planDateHeader(dateStr)}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            if (!canAddPlanItem(user)) {
                              setNoReflectToast({ show: true, x: e.clientX, y: e.clientY });
                              return;
                            }
                            setAddPlanOpen(dateStr);
                            setAddPlanError(null);
                            setAddPlanForm({
                              orderer: "",
                              crop: "",
                              quantity_base: "",
                              quantity_extra: "",
                              tray_type: "200",
                              tray_custom: "",
                              seed_owner: "육묘장",
                            });
                          }}
                          className="disabled:opacity-30 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-brand text-white shadow-md hover:bg-brand-dark sm:h-8 sm:w-8"
                        >
                          +
                        </button>
                      </div>
                      {/* 쓰기 면: 파종 내용만 스크롤, 트레이 합계는 하단 고정 */}
                      <div className="flex min-h-0 flex-1 flex-col bg-gradient-to-b from-autumn-surface/95 to-white">
                        <div
                          className="plan-whiteboard-scroll min-h-0 flex-1 space-y-1 p-2 sm:space-y-1 sm:p-2"
                          style={{
                            boxShadow: "inset 0 2px 8px rgba(0,0,0,0.04)",
                          }}
                        >
                          {items.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                if (!canWriteOrders(user)) return;
                                setPlanItemPopup(item);
                                setPlanItemSaveError(null);
                                const { base, extra } = planQuantityParse(item.quantity || "");
                                const isDirect = item.tray_type === "직접입력";
                                setPlanItemEditForm({
                                  plan_date: item.plan_date || "",
                                  orderer: item.orderer,
                                  crop: item.crop,
                                  quantity_base: base,
                                  quantity_extra: extra,
                                  tray_type: item.tray_type || "200",
                                  tray_custom: isDirect ? item.tray_custom || "" : "",
                                  seed_owner: item.seed_owner || "육묘장",
                                });
                              }}
                              className="flex w-full flex-nowrap items-center gap-x-1 overflow-hidden rounded-lg bg-autumn-soft/40 px-2 py-1.5 text-left hover:bg-autumn-soft/60 sm:rounded-lg"
                              style={{
                                fontFamily: "'Malgun Gothic', '맑은 고딕', sans-serif",
                                fontSize: "clamp(1.125rem, 3.75vw, 1.425rem)",
                                letterSpacing: "-0.03em",
                              }}
                            >
                              <span className="min-w-0 shrink font-medium text-autumn-ink">{item.orderer || "-"}</span>
                              <span className="shrink-0 text-autumn-secondary">│</span>
                              <span className="min-w-0 shrink font-medium text-autumn-ink">{item.crop || "-"}</span>
                              <span className="shrink-0 text-autumn-secondary">│</span>
                              <span className="min-w-0 shrink font-medium text-autumn-ink">{item.seed_owner || "-"}</span>
                              <span className="shrink-0 text-autumn-secondary">│</span>
                              <span className="min-w-0 shrink font-medium text-autumn-ink">
                                {item.tray_type === "직접입력" ? item.tray_custom || "-" : item.tray_type || "-"}
                              </span>
                              <span className="shrink-0 text-autumn-secondary">│</span>
                              <span className="shrink-0 font-medium text-autumn-ink">{item.quantity || "-"}</span>
                            </button>
                          ))}
                        </div>
                        {traySummaryEntries.length > 0 && (
                          <div className="shrink-0 border-t-2 border-autumn-line bg-gradient-to-b from-autumn-soft to-autumn-sand px-2 py-2 text-center font-bold text-autumn-ink text-[0.9625rem] shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)]">
                            {traySummaryEntries.map(([tray, quantity]) => (
                              <div key={tray} className="flex flex-wrap items-baseline justify-center gap-x-1">
                                <span className="break-all">{tray}구:</span>
                                <span>총 {addPlanQuantity(quantity.base, quantity.extra)}판</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* 하단 절반: 주문 추가 버튼 + 게시글 영역(나머지 전부 스크롤) */}
        <section className="flex min-h-0 flex-1 flex-col border-t border-autumn-border bg-autumn-canvas">
          <div className="shrink-0 border-b border-autumn-border px-3 py-3 sm:px-4 sm:py-4">
            <button
              type="button"
              disabled={!canRequestEdits(user)} onClick={() => setAddUnprocessedOpen(true)}
              className="disabled:opacity-40 w-full rounded-xl bg-autumn-muted py-4 text-xl font-bold leading-none text-autumn-ink hover:bg-autumn-hover sm:rounded-2xl sm:py-5 sm:text-[2.5rem]"
              style={{ letterSpacing: "0.15em" }}
            >
              주문 추가
            </button>
          </div>
          {/* 게시글 목록: 하단 절반에서 버튼 제외한 나머지 전부 사용, 상하 스크롤 */}
          <div
            ref={unprocessedListScrollRef}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-2 sm:p-3"
            style={{
              WebkitOverflowScrolling: "touch",
              paddingBottom: "max(1.5rem, env(safe-area-inset-bottom, 0px) + 1rem)",
            }}
          >
            {memoFailed ? <button className="m-auto text-red-700 underline" onClick={loadUnprocessed}>주문 조회 실패 · 다시 불러오기</button> : unprocessedLoading ? (
              <div className="py-3 text-center text-xs text-autumn-secondary sm:py-4 sm:text-sm">로딩 중...</div>
            ) : (
              <>
                <ul className="space-y-1.5 sm:space-y-2">
                  {(() => {
                    const visible = visibleUnprocessed;
                    const totalPages = Math.min(
                      UNPROCESSED_MAX_PAGES,
                      Math.max(1, Math.ceil(visible.length / UNPROCESSED_PAGE_SIZE)),
                    );
                    const page = Math.max(1, Math.min(unprocessedPage, totalPages));
                    const start = (page - 1) * UNPROCESSED_PAGE_SIZE;
                    const pageList = visible.slice(start, start + UNPROCESSED_PAGE_SIZE);
                    return pageList.map((order) => (
                      <li key={order.id} className="flex gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            if (unprocessedTouchMovedRef.current) {
                              unprocessedTouchMovedRef.current = false;
                              return;
                            }
                            setPostActionOrder(order);
                          }}
                          onTouchEnd={() => {
                            if (unprocessedTouchMovedRef.current) return;
                          }}
                          style={{ touchAction: "pan-y" }}
                          className={`autumn-order-post min-w-0 flex-1 rounded-lg border px-3 py-2 text-left transition-colors sm:px-4 sm:py-3 ${
                            order.reflected_at
                              ? "autumn-order-post--done border-autumn-border/40 bg-autumn-soft/30 opacity-75 hover:bg-autumn-soft/40"
                              : "border-violet-400/35 bg-violet-400/15 hover:bg-violet-400/20"
                          }`}
                        >
                          <div className="flex flex-wrap items-baseline gap-1.5 text-xs sm:gap-2 sm:text-sm">
                            <span
                              className={`min-w-0 flex-1 ${order.reflected_at ? "text-autumn-secondary" : ""}`}
                              style={
                                order.reflected_at
                                  ? { textDecoration: "line-through", textDecorationStyle: "double" }
                                  : undefined
                              }
                            >
                              <span className={order.reflected_at ? "text-autumn-secondary" : "text-autumn-secondary"}>
                                {order.created_by_email || "등록자"}
                              </span>
                              <span className={`ml-2 whitespace-pre-wrap break-words ${order.reflected_at ? "text-autumn-secondary" : "text-autumn-ink"}`}>
                                {order.content}
                              </span>
                            </span>
                            {order.reflected_at && (
                              <span className="shrink-0 rounded bg-autumn-muted/50 px-2 py-0.5 text-xs font-medium text-autumn-secondary">
                                반영완료
                              </span>
                            )}
                          </div>
                        </button>
                      </li>
                    ));
                  })()}
                </ul>
                {visibleUnprocessed.length > UNPROCESSED_PAGE_SIZE && (
                  <div className="sticky bottom-0 z-10 mt-2 flex flex-wrap items-center justify-center gap-1.5 border-t border-autumn-border bg-autumn-canvas/95 p-2 backdrop-blur sm:gap-2 sm:p-3">
                    <button
                      type="button"
                      disabled={unprocessedPage <= 1}
                      onClick={() => {
                        setUnprocessedPage((p) => Math.max(1, p - 1));
                        scrollUnprocessedToTop();
                      }}
                      className="rounded-lg bg-autumn-soft px-2 py-1 text-xs text-autumn-ink disabled:opacity-50 hover:bg-autumn-muted sm:px-3 sm:py-1.5 sm:text-sm"
                    >
                      이전
                    </button>
                    {Array.from(
                      {
                        length: Math.min(
                          UNPROCESSED_MAX_PAGES,
                          Math.ceil(visibleUnprocessed.length / UNPROCESSED_PAGE_SIZE),
                        ),
                      },
                      (_, i) => i + 1,
                    ).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          setUnprocessedPage(p);
                          scrollUnprocessedToTop();
                        }}
                        className={`min-w-[1.75rem] rounded-lg px-1.5 py-1 text-xs sm:min-w-[2rem] sm:px-2 sm:py-1.5 sm:text-sm ${
                          p === unprocessedPage
                            ? "bg-amber-600 text-white"
                            : "bg-autumn-soft text-autumn-ink hover:bg-autumn-muted"
                        }`}
                      >
                        <span className="relative inline-flex items-start justify-center">
                        {p}
                        {(() => {
                          const visible = visibleUnprocessed;
                          const maxPages = Math.min(UNPROCESSED_MAX_PAGES, Math.ceil(visible.length / UNPROCESSED_PAGE_SIZE));
                          if (p > maxPages) return null;
                          // 이 페이지에 '미반영(reflected_at 없음)' 글이 하나라도 있으면 빨간 점 표시
                          const startIdx = (p - 1) * UNPROCESSED_PAGE_SIZE;
                          const endIdx = Math.min(visible.length, startIdx + UNPROCESSED_PAGE_SIZE);
                          let hasPending = false;
                          for (let i = startIdx; i < endIdx; i++) {
                            if (!visible[i].reflected_at) {
                              hasPending = true;
                              break;
                            }
                          }
                          if (!hasPending) return null;
                          return (
                            <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-red-600 shadow-[0_0_0_2px_rgba(255,252,247,0.95)]" />
                          );
                        })()}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={
                        unprocessedPage >=
                        Math.min(
                          UNPROCESSED_MAX_PAGES,
                          Math.ceil(visibleUnprocessed.length / UNPROCESSED_PAGE_SIZE),
                        )
                      }
                      onClick={() => {
                        setUnprocessedPage((p) =>
                          Math.min(
                            UNPROCESSED_MAX_PAGES,
                            Math.ceil(visibleUnprocessed.length / UNPROCESSED_PAGE_SIZE),
                            p + 1,
                          ),
                        );
                        scrollUnprocessedToTop();
                      }}
                      className="rounded-lg bg-autumn-soft px-2 py-1 text-xs text-autumn-ink disabled:opacity-50 hover:bg-autumn-muted sm:px-3 sm:py-1.5 sm:text-sm"
                    >
                      다음
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </main>

      {/* 파종계획 추가 팝업 */}
      <Modal
        open={addPlanOpen !== null}
        title="파종계획 추가"
        onClose={() => {
          setAddPlanOpen(null);
          setAddPlanError(null);
          setAddPlanForm({
            orderer: "",
            crop: "",
            quantity_base: "",
            quantity_extra: "",
            tray_type: "200",
            tray_custom: "",
            seed_owner: "육묘장",
          });
        }}
      >
        <div className="space-y-3">
          {addPlanError && (
            <div className="rounded-lg border border-red-300 bg-red-100/50 px-3 py-2 text-sm text-red-800">
              {addPlanError}
            </div>
          )}
          <TextField
            label="주문자"
            value={addPlanForm.orderer}
            onChange={(v) => setAddPlanForm((f) => ({ ...f, orderer: v }))}
          />
          <TextField
            label="작물"
            value={addPlanForm.crop}
            onChange={(v) => setAddPlanForm((f) => ({ ...f, crop: v }))}
          />
          <SelectField
            label="종자소유자"
            value={addPlanForm.seed_owner}
            onChange={(v) => setAddPlanForm((f) => ({ ...f, seed_owner: v as SeedOwner }))}
            options={(["육묘장", "주문자"] as SeedOwner[]).map((o) => ({ value: o, label: o }))}
          />
          <SelectField
            label="트레이(구)"
            value={addPlanForm.tray_type}
            onChange={(v) => setAddPlanForm((f) => ({ ...f, tray_type: v }))}
            options={TRAY_OPTIONS.map((t) => ({ value: t, label: t }))}
          />
          {addPlanForm.tray_type === "직접입력" && (
            <TextField
              label="트레이 직접입력"
              value={addPlanForm.tray_custom}
              onChange={(v) => setAddPlanForm((f) => ({ ...f, tray_custom: v }))}
            />
          )}
          <div className="flex gap-3">
            <div className="min-w-0 flex-1">
              <TextField
                label="기본판 수량"
                value={addPlanForm.quantity_base}
                onChange={(v) => setAddPlanForm((f) => ({ ...f, quantity_base: v }))}
              />
            </div>
            <div className="min-w-0 flex-1">
              <TextField
                label="추가판 수량"
                value={addPlanForm.quantity_extra}
                onChange={(v) => setAddPlanForm((f) => ({ ...f, quantity_extra: v }))}
              />
            </div>
          </div>
          <div className="flex gap-2 pt-2">
            <PrimaryButton
              onClick={() => void handleAddPlanSubmit()}
              disabled={addPlanBusy}
            >
              등록
            </PrimaryButton>
            <SecondaryButton onClick={() => setAddPlanOpen(null)}>
              취소
            </SecondaryButton>
          </div>
        </div>
      </Modal>

      {/* 주문 추가 팝업 */}
      <Modal
        open={addUnprocessedOpen}
        title="주문 추가"
        onClose={() => {
          setAddUnprocessedOpen(false);
          setAddUnprocessedText("");
          setAddUnprocessedError(null);
        }}
      >
        <div className="space-y-3">
          {addUnprocessedError && (
            <div className="rounded-lg bg-red-100/50 border border-red-300 px-3 py-2 text-sm text-red-800">
              {addUnprocessedError}
            </div>
          )}
          <div>
            <label className="mb-1 block text-sm text-autumn-body">내용</label>
            <textarea
              value={addUnprocessedText}
              onChange={(e) => setAddUnprocessedText(e.target.value)}
              placeholder="전화/문자/구두 주문 내용을 입력하세요. 붙여넣기 가능합니다."
              className="w-full rounded-xl border border-autumn-border bg-autumn-surface px-4 py-3 text-autumn-ink placeholder-autumn-secondary min-h-[120px]"
              rows={4}
            />
          </div>
          <div className="flex gap-2 pt-2">
            <PrimaryButton
              onClick={() => void handleAddUnprocessedSubmit()}
              disabled={addUnprocessedBusy || !addUnprocessedText.trim()}
            >
              등록
            </PrimaryButton>
            <SecondaryButton onClick={() => setAddUnprocessedOpen(false)}>
              취소
            </SecondaryButton>
          </div>
        </div>
      </Modal>

      {/* 게시글 액션 (수정/삭제/반영) */}
      <Modal
        open={postActionOrder !== null && editOrder === null && deleteOrder === null}
        title="게시글"
        onClose={() => setPostActionOrder(null)}
      >
        {postActionOrder && user && (
          <div className="flex flex-col gap-2">
            {canEditDeleteUnprocessedOrder(user, postActionOrder) && (
              <>
                <PrimaryButton
                  onClick={() => {
                    setEditOrder(postActionOrder);
                    setEditOrderContent(postActionOrder.content);
                    setPostActionOrder(null);
                  }}
                >
                  수정
                </PrimaryButton>
                <SecondaryButton
                  onClick={() => {
                    setDeleteOrder(postActionOrder);
                    setPostActionOrder(null);
                  }}
                >
                  삭제
                </SecondaryButton>
              </>
            )}
            {canReflectToPlan(user) && (
              <>
                {!postActionOrder.reflected_at && (
                  <PrimaryButton
                    onClick={() => {
                      setReflectOrder(postActionOrder);
                      setPostActionOrder(null);
                    }}
                  >
                    파종계획 반영
                  </PrimaryButton>
                )}
                {postActionOrder.reflected_at && (
                  <SecondaryButton
                    onClick={() => {
                      setUnreflectOrder(postActionOrder);
                      setPostActionOrder(null);
                    }}
                  >
                    반영 취소
                  </SecondaryButton>
                )}
              </>
            )}
          </div>
        )}
      </Modal>

      {/* 미처리 주문 수정 팝업 */}
      <Modal
        open={editOrder !== null}
        title="게시글 수정"
        onClose={() => {
          setEditOrder(null);
          setEditOrderContent("");
        }}
      >
        {editOrder && (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-sm text-autumn-body">내용</label>
              <textarea
                value={editOrderContent}
                onChange={(e) => setEditOrderContent(e.target.value)}
                className="w-full rounded-xl border border-autumn-border bg-autumn-surface px-4 py-3 text-autumn-ink min-h-[100px]"
                rows={4}
              />
            </div>
            <div className="flex gap-2">
              <PrimaryButton onClick={() => void handleEditOrderSubmit()} disabled={editOrderBusy}>
                저장
              </PrimaryButton>
              <SecondaryButton onClick={() => setEditOrder(null)}>취소</SecondaryButton>
            </div>
          </div>
        )}
      </Modal>

      {/* 미처리 주문 삭제 확인 (영구 삭제) */}
      <Modal
        open={deleteOrder !== null}
        title="게시글 삭제"
        onClose={() => setDeleteOrder(null)}
      >
        {deleteOrder && (
          <div className="space-y-3">
            <p className="text-autumn-ink">정말로 삭제하시겠습니까?</p>
            <div className="flex gap-2">
              <PrimaryButton onClick={() => void handleDeleteOrderConfirm()} disabled={deleteOrderBusy}>
                삭제
              </PrimaryButton>
              <SecondaryButton onClick={() => setDeleteOrder(null)}>취소</SecondaryButton>
            </div>
          </div>
        )}
      </Modal>

      {/* 파종계획 반영 확인 팝업 */}
      <Modal
        open={reflectOrder !== null && !reflectDateOpen}
        title="파종계획 반영"
        onClose={() => setReflectOrder(null)}
      >
        <p className="text-autumn-ink">파종계획에 반영 하시겠습니까?</p>
        <div className="mt-4 flex gap-2">
          <PrimaryButton onClick={handleReflectConfirm}>확인</PrimaryButton>
          <SecondaryButton onClick={() => setReflectOrder(null)}>취소</SecondaryButton>
        </div>
      </Modal>

      {/* 파종 현황 반영 확인 팝업 (날짜 헤더 1.3초 롱프레스 후) */}
      <Modal
        open={reflectPlanToOrdersDate !== null}
        title="파종 현황 반영"
        onClose={() => { if (!reflectPlanToOrdersBusy) setReflectPlanToOrdersDate(null); }}
      >
        {batch ? <div aria-live="polite" className="text-autumn-ink">
          <p className="font-bold">신규 {batch.added}건 · 이미 반영 {batch.skipped}건 · 실패 {batch.failed.length}건</p>
          {batch.failed.length > 0 && <p className="mt-2 break-words text-red-700">확인 필요 · {batch.failed.map(x => [x.orderer,x.crop].join(" ")).join(", ")}</p>}
        </div> : <p className="text-autumn-ink">파종 현황에 반영하시겠습니까?</p>}
        <div className="mt-4 flex flex-col gap-2">
          <div className="flex gap-2">
            <PrimaryButton
              onClick={async () => {
                if (!reflectPlanToOrdersDate || !user) return;
                setReflectPlanToOrdersBusy(true);
                try {
                  if (batch && !batch.failed.length) { setReflectPlanToOrdersDate(null); return; }
                  const date = reflectPlanToOrdersDate;
                  const wanted = batch?.failed ?? planItems.filter(i => i.plan_date === date);
                  const latest = await fetchSowingPlanItems(date,date);
                  const index = new Map(latest.map(i => [i.id,i]));
                  if (wanted.some(item => index.get(item.id)?.revision !== item.revision) || (!batch && wanted.length !== latest.length)) {
                    void loadPlan(); setReflectPlanToOrdersDate(null); alert(staleMessage); return;
                  }
                  const missing = wanted.filter(i => !(i.tray_type === "직접입력" ? i.tray_custom : i.tray_type).trim() ||
                    !Object.values(planQuantityToParts(i.quantity)).some(n => n > 0));
                  if (missing.length && !confirm("수량 또는 규격 확인이 필요한 계획 " + missing.length + "건이 있습니다. 빈 규격은 200구로 반영됩니다. 계속할까요?")) return;
                  const result = await reflectBatch(wanted, user.id);
                  setBatch({ added: (batch?.added ?? 0) + result.added, skipped: (batch?.skipped ?? 0) + result.skipped, failed: result.failed });
                } catch (e) {
                  alert(e instanceof Error ? e.message : "반영에 실패했습니다.");
                } finally {
                  setReflectPlanToOrdersBusy(false);
                }
              }}
              disabled={reflectPlanToOrdersBusy}
            >
              {batch?.failed.length ? "실패 건만 재시도" : "확인"}
            </PrimaryButton>
            {(!batch || !!batch.failed.length) && <SecondaryButton disabled={reflectPlanToOrdersBusy} onClick={() => setReflectPlanToOrdersDate(null)}>{batch ? "닫기" : "취소"}</SecondaryButton>}
          </div>
          {reflectPlanToOrdersBusy && (
            <p className="animate-fade-in text-center text-sm text-amber-700">
              잠시만 기다려주십시오.. 반영중입니다
            </p>
          )}
        </div>
      </Modal>

      {/* 반영 취소 팝업 */}
      <Modal
        open={unreflectOrder !== null}
        title="반영 취소"
        onClose={() => setUnreflectOrder(null)}
      >
        <p className="text-autumn-ink">
          이 게시글의 파종계획 반영을 취소하시겠습니까? 파종계획에서도 해당 항목이 제거됩니다.
        </p>
        <div className="mt-4 flex gap-2">
          <PrimaryButton onClick={() => void handleUnreflectSubmit()} disabled={unreflectBusy}>
            반영 취소
          </PrimaryButton>
          <SecondaryButton onClick={() => setUnreflectOrder(null)}>닫기</SecondaryButton>
        </div>
      </Modal>

      {/* 파종계획 수정/삭제 팝업 */}
      <Modal
        open={planItemPopup !== null}
        title={planItemPopup ? `${planDateHeader(planItemPopup.plan_date)} 파종계획` : ""}
        onClose={() => {
          setPlanItemPopup(null);
          setPlanItemSaveError(null);
        }}
      >
        {planItemPopup && (
          <div className="space-y-3">
            {planItemSaveError && (
              <div className="rounded-lg border border-red-300 bg-red-100/50 px-3 py-2 text-sm text-red-800">
                {planItemSaveError}
              </div>
            )}
            <DateWheel
              label="일자"
              value={planItemEditForm.plan_date}
              onChange={(v) => setPlanItemEditForm((f) => ({ ...f, plan_date: v }))}
            />
            <TextField
              label="주문자"
              value={planItemEditForm.orderer}
              onChange={(v) => setPlanItemEditForm((f) => ({ ...f, orderer: v }))}
            />
            <TextField
              label="작물"
              value={planItemEditForm.crop}
              onChange={(v) => setPlanItemEditForm((f) => ({ ...f, crop: v }))}
            />
            <SelectField
              label="종자소유자"
              value={planItemEditForm.seed_owner}
              onChange={(v) => setPlanItemEditForm((f) => ({ ...f, seed_owner: v as SeedOwner }))}
              options={(["육묘장", "주문자"] as SeedOwner[]).map((o) => ({ value: o, label: o }))}
            />
            <SelectField
              label="트레이(구)"
              value={planItemEditForm.tray_type}
              onChange={(v) => setPlanItemEditForm((f) => ({ ...f, tray_type: v }))}
              options={TRAY_OPTIONS.map((t) => ({ value: t, label: t }))}
            />
            {planItemEditForm.tray_type === "직접입력" && (
              <TextField
                label="트레이 직접입력"
                value={planItemEditForm.tray_custom}
                onChange={(v) => setPlanItemEditForm((f) => ({ ...f, tray_custom: v }))}
              />
            )}
            <div className="flex gap-3">
              <div className="min-w-0 flex-1">
                <TextField
                  label="기본판 수량"
                  value={planItemEditForm.quantity_base}
                  onChange={(v) => setPlanItemEditForm((f) => ({ ...f, quantity_base: v }))}
                />
              </div>
              <div className="min-w-0 flex-1">
                <TextField
                  label="추가판 수량"
                  value={planItemEditForm.quantity_extra}
                  onChange={(v) => setPlanItemEditForm((f) => ({ ...f, quantity_extra: v }))}
                />
              </div>
            </div>
            {planItemPopup.source_unprocessed_id && (
              <p className="text-xs text-amber-700">
                미처리 주문에서 반영된 항목입니다. 삭제 시 해당 게시글은 반영 전 상태로 돌아갑니다.
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-2">
              <PrimaryButton onClick={() => void handlePlanItemSave()} disabled={planItemSaveBusy}>
                수정
              </PrimaryButton>
              <button
                type="button"
                onClick={() => void handlePlanItemDelete()}
                disabled={planItemDeleteBusy}
                className="rounded-lg bg-red-600 px-4 py-2.5 font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                삭제
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* 파종계획 반영 팝업 (일자·주문자·작물·수량·트레이·종자소유자 입력) */}
      <Modal
        open={reflectDateOpen}
        title="파종계획 반영"
        onClose={() => {
          setReflectDateOpen(false);
          setReflectOrder(null);
          setReflectForm({
            orderer: "",
            crop: "",
            quantity_base: "",
            quantity_extra: "",
            tray_type: "200",
            tray_custom: "",
            seed_owner: "육묘장",
          });
        }}
      >
        <div className="space-y-3">
          {reflectOrder && (
            <div className="rounded-lg border border-autumn-border bg-autumn-soft/50 px-3 py-2 text-sm text-autumn-ink">
              <div className="mb-1 text-xs text-autumn-secondary">게시글 내용</div>
              <div className="whitespace-pre-wrap break-words">{reflectOrder.content}</div>
            </div>
          )}
          <DateWheel
            label="일자 선택"
            value={reflectDate}
            onChange={setReflectDate}
          />
          <TextField
            label="주문자"
            value={reflectForm.orderer}
            onChange={(v) => setReflectForm((f) => ({ ...f, orderer: v }))}
          />
          <TextField
            label="작물명"
            value={reflectForm.crop}
            onChange={(v) => setReflectForm((f) => ({ ...f, crop: v }))}
          />
          <SelectField
            label="종자소유자"
            value={reflectForm.seed_owner}
            onChange={(v) => setReflectForm((f) => ({ ...f, seed_owner: v as SeedOwner }))}
            options={(["육묘장", "주문자"] as SeedOwner[]).map((o) => ({ value: o, label: o }))}
          />
          <SelectField
            label="트레이(구)"
            value={reflectForm.tray_type}
            onChange={(v) => setReflectForm((f) => ({ ...f, tray_type: v }))}
            options={TRAY_OPTIONS.map((t) => ({ value: t, label: t }))}
          />
          {reflectForm.tray_type === "직접입력" && (
            <TextField
              label="트레이 직접입력"
              value={reflectForm.tray_custom}
              onChange={(v) => setReflectForm((f) => ({ ...f, tray_custom: v }))}
            />
          )}
          <div className="flex gap-3">
            <div className="min-w-0 flex-1">
              <TextField
                label="기본판 수량"
                value={reflectForm.quantity_base}
                onChange={(v) => setReflectForm((f) => ({ ...f, quantity_base: v }))}
              />
            </div>
            <div className="min-w-0 flex-1">
              <TextField
                label="추가판 수량"
                value={reflectForm.quantity_extra}
                onChange={(v) => setReflectForm((f) => ({ ...f, quantity_extra: v }))}
              />
            </div>
          </div>
          <div className="flex gap-2 pt-2">
            <PrimaryButton
              onClick={() => void handleReflectDateSubmit()}
              disabled={reflectBusy}
            >
              등록
            </PrimaryButton>
            <SecondaryButton
              onClick={() => {
                setReflectDateOpen(false);
                setReflectOrder(null);
                setReflectForm({
                  orderer: "",
                  crop: "",
                  quantity_base: "",
                  quantity_extra: "",
                  tray_type: "200",
                  tray_custom: "",
                  seed_owner: "육묘장",
                });
              }}
            >
              취소
            </SecondaryButton>
          </div>
        </div>
      </Modal>

      {planOrdererSearchOpen && <PlanOrdererSearch onClose={() => setPlanOrdererSearchOpen(false)} />}

      {/* 전체일정 캘린더 */}
      {calendarOpen && (
        <div className="modal-safe-area fixed inset-0 z-50 flex items-center justify-center bg-autumn-overlay/55">
          <button
            type="button"
            onClick={() => setCalendarOpen(false)}
            className="absolute inset-0"
            aria-label="닫기"
          />
          <div
            className="relative max-h-[90vh] w-full max-w-md overflow-auto rounded-xl border border-autumn-border bg-autumn-canvas shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-autumn-border px-3 py-2 sm:px-4 sm:py-3">
              <button
                type="button"
                onClick={() => {
                  if (calendarMonth === 1) {
                    setCalendarYear((y) => y - 1);
                    setCalendarMonth(12);
                  } else setCalendarMonth((m) => m - 1);
                }}
                className="rounded-lg px-2 py-1.5 text-autumn-body hover:bg-autumn-soft sm:px-3 sm:py-2"
              >
                ‹
              </button>
              <div className="text-base font-semibold text-autumn-ink sm:text-lg">
                {calendarYear}년 {PLAN_MONTH_KO[calendarMonth - 1]}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (calendarMonth === 12) {
                    setCalendarYear((y) => y + 1);
                    setCalendarMonth(1);
                  } else setCalendarMonth((m) => m + 1);
                }}
                className="rounded-lg px-2 py-1.5 text-autumn-body hover:bg-autumn-soft sm:px-3 sm:py-2"
              >
                ›
              </button>
            </div>
            <div className="border-b border-autumn-border px-3 py-2 sm:px-4">
              <button type="button" onClick={() => {
                setCalendarOpen(false);
                setPlanOrdererSearchOpen(true);
              }} className="w-full rounded-lg bg-brand px-3 py-2.5 text-sm font-medium text-white hover:bg-brand-dark">
                주문자 이름으로 예정 파종 검색
              </button>
            </div>
            <div className="grid grid-cols-7 gap-0.5 p-2 sm:gap-1 sm:p-4">
              {PLAN_WEEKDAY_KO.map((w) => (
                <div
                  key={w}
                  className="flex h-7 items-center justify-center text-xs font-medium text-autumn-secondary sm:h-9 sm:text-sm"
                >
                  {w}
                </div>
              ))}
              {calendarFailed && <button className="col-span-7 text-red-700 underline" onClick={loadCalendarCounts}>건수 확인 실패 · 다시 불러오기</button>}
            {!calendarFailed && calendarDays.map((d, i) =>
                d === null ? (
                  <div key={`e-${i}`} className="h-12" />
                ) : (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      const dateStr = `${calendarYear}-${String(calendarMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
                      setFocusDate(clampPlanDate(dateStr));
                      setCalendarOpen(false);
                    }}
                    className="flex h-9 w-full flex-col items-center justify-center rounded-lg text-xs text-autumn-ink hover:bg-autumn-soft sm:h-12 sm:rounded-xl sm:text-sm"
                  >
                    <span
                      aria-current={`${calendarYear}-${String(calendarMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}` === getLocalDateString(now) ? "date" : undefined}
                      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full sm:h-6 sm:w-6 ${`${calendarYear}-${String(calendarMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}` === getLocalDateString(now) ? "border border-amber-300/70 bg-amber-100/70" : ""}`}
                    >
                      {d}
                    </span>
                    {planCounts[
                      `${calendarYear}-${String(calendarMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`
                    ] != null && (
                      <span className="text-xs text-amber-700">
                        {planCounts[
                          `${calendarYear}-${String(calendarMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`
                        ]}
                        건
                      </span>
                    )}
                  </button>
                ),
              )}
            </div>
            <div className="border-t border-autumn-border p-3">
              <button
                type="button"
                onClick={() => setCalendarOpen(false)}
                className="w-full rounded-lg bg-autumn-soft py-2 text-autumn-ink hover:bg-autumn-muted"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
