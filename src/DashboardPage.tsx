import { confirmPlan,confirmDates,amount,saveFailure,staleMessage } from "./lib/workChecks";
import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { AutumnFriends } from "./components/AutumnFriends";
import { createPortal } from "react-dom";
import { Navigate,useNavigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { supabase } from "./supabaseClient";
import type { Order,SeedOwner } from "./types";
import { getOrderStage } from "./types";
import { DateWheel } from "./components/DateWheel";
import { Modal } from "./components/Modal";
import { getKoreaPlanDate } from "./lib/pendingPlans";
import { TextField,SelectField,PrimaryButton,SecondaryButton } from "./components/ui";
import { ROLE_LABEL,ROLE_LEVELS,canRequestEdits,canWriteOrders,canExportExcel } from "./lib/permissions";
import { createOrdersExcelBlob } from "./lib/excelExport";
import { useOrders,fetchOrders } from "./hooks/useOrders";

import { TRAY_OPTIONS,getLocalDateString,formatDateTimeKO } from "./shared";

type OrderFormState = {
  revision?: number;
  id?: string;
  customer_name: string;
  crop_name: string;
  seed_owner: SeedOwner;
  sowing_date: string;
  shipping_date: string;
  tray_type: string;
  tray_custom: string;
  quantity_base: string;
  quantity_extra: string;
  shipping_quantity: string;
  note: string;
};

const emptyForm: OrderFormState = {
  customer_name: "",
  crop_name: "",
  seed_owner: "육묘장",
  sowing_date: "",
  shipping_date: "",
  tray_type: "",
  tray_custom: "",
  quantity_base: "",
  quantity_extra: "",
  shipping_quantity: "",
  note: "",
};

export function DashboardPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { orders, loading, reload, setOrders, loadError } = useOrders();
  const [now, setNow] = React.useState(new Date());
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchConditions, setSearchConditions] = React.useState({
    sowing_date: "",
    customer_name: "",
    crop_name: "",
    seed_owner: "",
    quantity: "",
    tray_type: "",
    shipping_date: "",
    shipping_quantity: "",
    note: "",
  });
  const emptySearchConditions = {
    sowing_date: "",
    customer_name: "",
    crop_name: "",
    seed_owner: "",
    quantity: "",
    tray_type: "",
    shipping_date: "",
    shipping_quantity: "",
    note: "",
  };

  const [formOpen, setFormOpen] = React.useState(false);
  const [formState, setFormState] = React.useState<OrderFormState>(emptyForm);
  const [formBusy, setFormBusy] = React.useState(false);
  const [popupOrder, setPopupOrder] = React.useState<Order | null>(null);
  const [shippingOnlyOrder, setShippingOnlyOrder] = React.useState<Order | null>(null);
  const [shippingOnlyDate, setShippingOnlyDate] = React.useState("");
  const [shippingOnlyQty, setShippingOnlyQty] = React.useState("");
  const [shippingOnlyBusy, setShippingOnlyBusy] = React.useState(false);
  const [noShippingToast, setNoShippingToast] = React.useState<{
    x: number;
    y: number;
    visible: boolean;
  } | null>(null);
  const [outdoorConfirmOrder, setOutdoorConfirmOrder] = React.useState<Order | null>(null);
  const [outdoorConfirmBusy, setOutdoorConfirmBusy] = React.useState(false);
  const [outdoorCancelConfirmOrder, setOutdoorCancelConfirmOrder] = React.useState<Order | null>(null);
  const [outdoorCancelConfirmBusy, setOutdoorCancelConfirmBusy] = React.useState(false);
  const [outdoorDayEditOrder, setOutdoorDayEditOrder] = React.useState<Order | null>(null);
  const [outdoorDayEditValue, setOutdoorDayEditValue] = React.useState("");
  const [outdoorDayEditBusy, setOutdoorDayEditBusy] = React.useState(false);
  const outdoorDayLongPressTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const outdoorDaySuppressClickRef = React.useRef(false);
  const [shippingCancelConfirmOrder, setShippingCancelConfirmOrder] = React.useState<Order | null>(null);
  const [shippingCancelConfirmBusy, setShippingCancelConfirmBusy] = React.useState(false);
  const [deleteConfirmOrder, setDeleteConfirmOrder] = React.useState<Order | null>(null);
  const [deleteOrderBusy, setDeleteOrderBusy] = React.useState(false);
  const [deleteOrderError, setDeleteOrderError] = React.useState<string | null>(null);
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  const [yearSelectOpen, setYearSelectOpen] = React.useState(false);
  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = React.useState(currentYear);
  const [exportYearModalOpen, setExportYearModalOpen] = React.useState(false);
  const [exportConfirmModalOpen, setExportConfirmModalOpen] = React.useState(false);
  const [exportYearToUse, setExportYearToUse] = React.useState(currentYear);
  const [exportBlob, setExportBlob] = React.useState<Blob | null>(null);

  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  React.useEffect(() => {
    if (!noShippingToast || noShippingToast.visible) return;
    const t = setTimeout(() => setNoShippingToast(null), 350);
    return () => clearTimeout(t);
  }, [noShippingToast?.visible]);

  const handleNew = () => {
    setFormState({
      ...emptyForm,
      sowing_date: getLocalDateString(),
    });
    setFormOpen(true);
  };

  const handleExportYearSubmit = React.useCallback(async () => {
    try {
      const blob = await createOrdersExcelBlob(await fetchOrders(exportYearToUse), exportYearToUse);
      setExportBlob(blob);
      setExportYearModalOpen(false);
      setExportConfirmModalOpen(true);
    } catch (e) {
      alert("전체 주문을 확인할 수 없어 엑셀 생성을 중단했습니다. 다시 시도해 주세요.");
    }
  }, [orders, exportYearToUse]);

  const handleExportConfirm = React.useCallback(() => {
    if (!exportBlob) return;
    const filename = `파종출하현황_${exportYearToUse}년.xlsx`;
    const file = new File([exportBlob], filename, {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    if (typeof navigator !== "undefined" && navigator.share && navigator.canShare?.({ files: [file] })) {
      navigator.share({
        title: filename,
        files: [file],
      }).finally(() => {
        setExportConfirmModalOpen(false);
        setExportBlob(null);
      });
    } else {
      const url = URL.createObjectURL(exportBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setExportConfirmModalOpen(false);
      setExportBlob(null);
    }
  }, [exportBlob, exportYearToUse]);

  const handleExportCancel = React.useCallback(() => {
    setExportYearModalOpen(false);
    setExportConfirmModalOpen(false);
    setExportBlob(null);
  }, []);

  const autocompleteCustomers = Array.from(new Set(orders.map((o) => o.customer_name)));
  const autocompleteCrops = Array.from(new Set(orders.map((o) => o.crop_name)));

  const hasAnySearchCondition = Object.values(searchConditions).some(
    (v) => typeof v === "string" && v.trim() !== "",
  );

  const filteredOrders = orders.filter((o) => {
    const s = searchConditions;
    if (s.sowing_date.trim() && !o.sowing_date.includes(s.sowing_date.trim())) return false;
    if (s.customer_name.trim() && !o.customer_name.includes(s.customer_name.trim())) return false;
    if (s.crop_name.trim() && !o.crop_name.includes(s.crop_name.trim())) return false;
    if (s.seed_owner.trim() && o.seed_owner !== s.seed_owner.trim()) return false;
    if (s.quantity.trim()) {
      const display = `${o.quantity_base}+${o.quantity_extra}`;
      if (!display.includes(s.quantity.trim())) return false;
    }
    if (s.tray_type.trim() && !o.tray_type.includes(s.tray_type.trim())) return false;
    if (s.shipping_date.trim()) {
      const sd = o.shipping_date ?? "";
      if (!sd.includes(s.shipping_date.trim())) return false;
    }
    if (s.shipping_quantity.trim()) {
      const sq = o.shipping_quantity != null ? String(o.shipping_quantity) : "";
      if (!sq.includes(s.shipping_quantity.trim())) return false;
    }
    if (s.note.trim()) {
      const n = o.note ?? "";
      if (!n.includes(s.note.trim())) return false;
    }
    return true;
  });

  // 연도별: 파종일자 YYYY 기준. 데이터 있는 연도만 목록에 포함, 없으면 현재 연도
  const availableYears = React.useMemo(() => {
    const years = new Set<number>();
    filteredOrders.forEach((o) => {
      const y = o.sowing_date ? parseInt(o.sowing_date.slice(0, 4), 10) : NaN;
      if (!isNaN(y)) years.add(y);
    });
    if (years.size === 0) years.add(currentYear);
    return Array.from(years).sort((a, b) => b - a);
  }, [filteredOrders, currentYear]);

  React.useEffect(() => {
    if (!availableYears.includes(selectedYear)) {
      setSelectedYear(availableYears.includes(currentYear) ? currentYear : availableYears[0] ?? currentYear);
    }
  }, [availableYears, selectedYear, currentYear]);

  // 선택한 연도 기준으로 필터 + 파종일자 순 내림차순
  const displayOrders = React.useMemo(
    () =>
      [...filteredOrders]
        .filter((o) => (o.sowing_date || "").startsWith(String(selectedYear)))
        .sort((a, b) =>
          (b.sowing_date || "").localeCompare(a.sowing_date || ""),
        ),
    [filteredOrders, selectedYear],
  );

  const stageCounts = React.useMemo(() => {
    const todayStr = getLocalDateString();
    let germination = 0;
    let indoor = 0;
    let outdoor = 0;
    displayOrders.forEach((o) => {
      const stage = getOrderStage(o, todayStr);
      const qty = Number(o.quantity_base) + Number(o.quantity_extra);
      if (stage === "germination") germination += qty;
      else if (stage === "indoor") indoor += qty;
      else if (stage === "outdoor") outdoor += qty;
      // shipped 제외
    });
    return { germination, indoor, outdoor };
  }, [displayOrders]);

  const handleFormChange = (patch: Partial<OrderFormState>) => {
    setFormState((prev) => ({ ...prev, ...patch }));
  };

  const trayValue =
    formState.tray_type === "직접입력" ? formState.tray_custom : formState.tray_type || "";

  const handleSaveOrder = async () => {
    if (!user || !confirmPlan(formState)) return;
    setFormBusy(true);
    try {
      const payload = {
        customer_name: formState.customer_name,
        crop_name: formState.crop_name,
        seed_owner: formState.seed_owner,
        sowing_date: formState.sowing_date,
        shipping_date: formState.shipping_date || null,
        tray_type: trayValue,
        quantity_base: amount(formState.quantity_base),
        quantity_extra: amount(formState.quantity_extra),
        shipping_quantity: formState.shipping_quantity
          ? amount(formState.shipping_quantity)
          : null,
        note: formState.note || null,
        ...(formState.id ? {} : { created_by: user.id }),
      };
      const checkDates = (outdoor?: string | null) => confirmDates(payload.sowing_date, payload.shipping_date, payload.shipping_quantity, outdoor, payload.quantity_base + payload.quantity_extra);
      if (formState.id) {
        const originalOrder = orders.find((order) => order.id === formState.id);
        if (
          originalOrder?.shipping_quantity != null &&
          payload.shipping_quantity != null &&
          payload.shipping_quantity > Number(originalOrder.shipping_quantity)
        ) {
          // 추가 출하분을 저장하는 날을 최종 출하일로 기록한다.
          payload.shipping_date = getKoreaPlanDate();
        }
        if (!checkDates(originalOrder?.outdoor_hardening_at)) return;
        const { data, error } = await supabase
          .from("orders")
          .update(payload)
          .eq("id", formState.id).eq("revision", formState.revision)
          .select()
          .single();
        if (error) throw error;
        if (data) {
          setOrders((prev) => prev.map((o) => (o.id === data.id ? (data as Order) : o)));
        }
      } else {
        if (!checkDates()) return;
        const { data, error } = await supabase.from("orders").insert(payload).select().single();
        if (error) throw error;
        if (data)
          setOrders((prev) =>
            [...prev, data as Order].sort((a, b) =>
              (b.sowing_date || "").localeCompare(a.sowing_date || ""),
            ),
          );
      }
      setFormOpen(false);
      setFormState(emptyForm);
    } catch (e) {
      alert(saveFailure(e)); void reload();
    } finally {
      setFormBusy(false);
    }
  };

  const openEditPopup = (order: Order) => {
    setPopupOrder(order);
  };

  const handleMarkShippingSame = () => {
    if (!popupOrder) return;
    const total = popupOrder.quantity_base + popupOrder.quantity_extra;
    setFormState((prev) => ({ ...prev, shipping_quantity: String(total) }));
  };

  const startEditFromPopup = () => {
    if (!popupOrder) return;
    setFormState({
      id: popupOrder.id,
      revision: popupOrder.revision,
      customer_name: popupOrder.customer_name,
      crop_name: popupOrder.crop_name,
      seed_owner: popupOrder.seed_owner,
      sowing_date: popupOrder.sowing_date,
      shipping_date: popupOrder.shipping_date ?? "",
      tray_type: TRAY_OPTIONS.includes(popupOrder.tray_type) ? popupOrder.tray_type : "직접입력",
      tray_custom: TRAY_OPTIONS.includes(popupOrder.tray_type) ? "" : popupOrder.tray_type,
      quantity_base: String(popupOrder.quantity_base),
      quantity_extra: String(popupOrder.quantity_extra),
      shipping_quantity: popupOrder.shipping_quantity != null
        ? String(popupOrder.shipping_quantity)
        : "",
      note: popupOrder.note ?? "",
    });
    setPopupOrder(null);
    setFormOpen(true);
  };

  const openShippingOnly = (order: Order) => {
    setShippingOnlyOrder(order);
    setShippingOnlyDate(getLocalDateString());
    setShippingOnlyQty("");
    setPopupOrder(null);
  };

  const handleSaveShippingOnly = async () => {
    if (!shippingOnlyOrder || !user) return;
    const qty = shippingOnlyQty ? amount(shippingOnlyQty) : null;
    if (!confirmDates(shippingOnlyOrder.sowing_date, shippingOnlyDate, qty, shippingOnlyOrder.outdoor_hardening_at, Number(shippingOnlyOrder.quantity_base) + Number(shippingOnlyOrder.quantity_extra))) return;
    setShippingOnlyBusy(true);
    try {
      const { data, error } = await supabase
        .from("orders")
        .update({
          shipping_date: shippingOnlyDate || null,
          shipping_quantity: qty,
        })
        .eq("id", shippingOnlyOrder.id).eq("revision", shippingOnlyOrder.revision)
        .select()
        .single();
      if (error) throw error;
      if (data) {
        setOrders((prev) => prev.map((o) => (o.id === data.id ? (data as Order) : o)));
      }
      setShippingOnlyOrder(null);
    } catch (e) {
      alert(saveFailure(e)); void reload();
    } finally {
      setShippingOnlyBusy(false);
    }
  };

  const handleConfirmOutdoorHardening = async () => {
    if (!outdoorConfirmOrder || !user) return;
    setOutdoorConfirmBusy(true);
    const orderId = outdoorConfirmOrder.id;
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    try {
      if (!confirmDates(outdoorConfirmOrder.sowing_date, outdoorConfirmOrder.shipping_date, outdoorConfirmOrder.shipping_quantity, todayStr)) return;
      const { data, error } = await supabase
        .from("orders")
        .update({ outdoor_hardening: true, outdoor_hardening_at: todayStr })
        .eq("id", orderId).eq("revision", outdoorConfirmOrder.revision).select().single();
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? (data as Order) : o,
        ),
      );
      setOutdoorConfirmOrder(null);
      setPopupOrder(null);
    } catch (e) {
      alert(saveFailure(e)); void reload();
    } finally {
      setOutdoorConfirmBusy(false);
    }
  };

  const handleCancelShipping = async () => {
    if (!shippingCancelConfirmOrder || !user) return;
    setShippingCancelConfirmBusy(true);
    const orderId = shippingCancelConfirmOrder.id;
    try {
      const { data, error } = await supabase
        .from("orders")
        .update({ shipping_date: null, shipping_quantity: null })
        .eq("id", orderId).eq("revision", shippingCancelConfirmOrder.revision).select().single();
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? (data as Order) : o,
        ),
      );
      setShippingCancelConfirmOrder(null);
      setPopupOrder(null);
    } catch (e) {
      alert(saveFailure(e)); void reload();
    } finally {
      setShippingCancelConfirmBusy(false);
    }
  };

  const handleCancelOutdoorHardening = async () => {
    if (!outdoorCancelConfirmOrder || !user) return;
    setOutdoorCancelConfirmBusy(true);
    const orderId = outdoorCancelConfirmOrder.id;
    try {
      const { data, error } = await supabase
        .from("orders")
        .update({ outdoor_hardening: false, outdoor_hardening_at: null })
        .eq("id", orderId).eq("revision", outdoorCancelConfirmOrder.revision).select().single();
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? (data as Order) : o,
        ),
      );
      setOutdoorCancelConfirmOrder(null);
      setPopupOrder(null);
    } catch (e) {
      alert(saveFailure(e)); void reload();
    } finally {
      setOutdoorCancelConfirmBusy(false);
    }
  };

  const clearOutdoorDayLongPressTimer = React.useCallback(() => {
    if (outdoorDayLongPressTimerRef.current) {
      clearTimeout(outdoorDayLongPressTimerRef.current);
      outdoorDayLongPressTimerRef.current = null;
    }
  }, []);

  const handleOutdoorDayEditSubmit = async () => {
    if (!outdoorDayEditOrder || !user) return;
    const n = parseInt(outdoorDayEditValue.trim(), 10);
    if (Number.isNaN(n) || n < 1) {
      alert("1 이상의 숫자를 입력해 주세요.");
      return;
    }
    setOutdoorDayEditBusy(true);
    const orderId = outdoorDayEditOrder.id;
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const d = new Date(todayStr + "T00:00:00");
    d.setDate(d.getDate() - (n - 1));
    const newDateStr =
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0");
    try {
      if (!confirmDates(outdoorDayEditOrder.sowing_date, outdoorDayEditOrder.shipping_date, outdoorDayEditOrder.shipping_quantity, newDateStr)) return;
      const { data, error } = await supabase
        .from("orders")
        .update({ outdoor_hardening: true, outdoor_hardening_at: newDateStr })
        .eq("id", orderId).eq("revision", outdoorDayEditOrder.revision).select().single();
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? (data as Order) : o,
        ),
      );
      setOutdoorDayEditOrder(null);
      setOutdoorDayEditValue("");
    } catch (e) {
      alert(saveFailure(e)); void reload();
    } finally {
      setOutdoorDayEditBusy(false);
    }
  };

  const handleDeleteOrderConfirm = async () => {
    if (!deleteConfirmOrder) return;
    setDeleteOrderError(null);
    setDeleteOrderBusy(true);
    try {
      const { data, error } = await supabase
        .from("orders")
        .delete()
        .eq("id", deleteConfirmOrder.id).eq("revision", deleteConfirmOrder.revision)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        throw new Error(staleMessage);
      }
      setOrders((prev) => prev.filter((o) => o.id !== deleteConfirmOrder.id));
      setDeleteConfirmOrder(null);
      setPopupOrder(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "삭제에 실패했습니다.";
      setDeleteOrderError(msg); void reload();
    } finally {
      setDeleteOrderBusy(false);
    }
  };

  if (!user) {
    return <Navigate to="/" replace />;
  }

  const readOnly = !canWriteOrders(user);

  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

  const rowBgByStage: Record<string, string> = {
    germination: "bg-yellow-200/90 text-autumn-ink",   // 발아실: 연노랑
    indoor: "bg-green-700 text-white",         // 실내 육묘: 녹색
    outdoor: "bg-orange-400/90 text-autumn-ink",       // 야외 경화: 주황색
    shipped: "bg-slate-800 text-white",                // 출하 완료: 남색(범례와 동일)
  };


  return (
    <div className="autumn-stage order-list-page flex h-[100dvh] flex-col overflow-hidden bg-autumn-canvas text-autumn-ink">
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-surface/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-extrabold tracking-tight sm:text-2xl md:text-3xl">충주 친환경 육묘장</div>
            <div className="text-xs text-autumn-secondary sm:text-base">파종 및 출하현황</div>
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

      <Modal
        open={roleInfoOpen}
        title="권한 등급 안내"
        onClose={() => setRoleInfoOpen(false)}
      >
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

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-3 pb-3">
        {user.is_approved ? null : (
          <div className="mb-3 shrink-0 rounded-xl border border-yellow-300 bg-yellow-100/40 px-4 py-3 text-base text-yellow-800">
            관리자 승인 대기 중입니다. 읽기 전용으로만 이용 가능합니다.
          </div>
        )}

        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 sm:mb-3">
          <div className="autumn-export-group flex items-center gap-2">
            {canExportExcel(user) && (
              <button
                type="button"
                onClick={() => {
                  setExportYearToUse(selectedYear);
                  setExportYearModalOpen(true);
                }}
                className="rounded-lg border border-pink-400/60 bg-pink-400/30 px-3 py-2 text-sm font-medium text-pink-800 shadow-[0_4px_14px_rgba(90,57,36,0.1)] hover:bg-pink-400/50 sm:rounded-xl sm:px-5 sm:py-3 sm:text-base"
              >
                엑셀로 추출
              </button>
            )}
            <AutumnFriends variant="acorn" className="autumn-export-friend" />
          </div>
          <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setYearSelectOpen(true)}
            className="rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-sm font-medium text-autumn-ink hover:bg-autumn-soft sm:rounded-xl sm:px-5 sm:py-3 sm:text-base"
          >
            연도선택
          </button>
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-sm font-medium text-autumn-ink hover:bg-autumn-soft sm:rounded-xl sm:px-5 sm:py-3 sm:text-base"
          >
            검색
          </button>
          <button
            type="button"
            onClick={() => void reload()}
            className="rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-sm text-autumn-ink hover:bg-autumn-soft sm:rounded-xl sm:px-4 sm:py-3 sm:text-base"
          >
            새로고침
          </button>
          </div>
        </div>

        {createPortal(
        <Modal
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          title="검색 조건"
          titleSize="lg"
        >
          <div className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto sm:gap-3 sm:text-base">
            <TextField
              label="파종일자"
              value={searchConditions.sowing_date}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, sowing_date: v }))
              }
              size="lg"
            />
            <TextField
              label="주문자"
              value={searchConditions.customer_name}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, customer_name: v }))
              }
              size="lg"
            />
            <TextField
              label="파종작물"
              value={searchConditions.crop_name}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, crop_name: v }))
              }
              size="lg"
            />
            <SelectField
              label="종자 소유자"
              value={searchConditions.seed_owner}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, seed_owner: v }))
              }
              options={[
                { value: "", label: "전체" },
                { value: "육묘장", label: "육묘장" },
                { value: "주문자", label: "주문자" },
              ]}
              size="lg"
            />
            <TextField
              label="파종수량 (예: 300+14)"
              value={searchConditions.quantity}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, quantity: v }))
              }
              size="lg"
            />
            <TextField
              label="트레이(구)"
              value={searchConditions.tray_type}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, tray_type: v }))
              }
              size="lg"
            />
            <TextField
              label="출하일자"
              value={searchConditions.shipping_date}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, shipping_date: v }))
              }
              size="lg"
            />
            <TextField
              label="출하수량"
              value={searchConditions.shipping_quantity}
              onChange={(v) =>
                setSearchConditions((prev) => ({
                  ...prev,
                  shipping_quantity: v,
                }))
              }
              size="lg"
            />
            <TextField
              label="비고"
              value={searchConditions.note}
              onChange={(v) =>
                setSearchConditions((prev) => ({ ...prev, note: v }))
              }
              size="lg"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <SecondaryButton
                onClick={() => {
                  setSearchConditions(emptySearchConditions);
                }}
                size="lg"
              >
                초기화
              </SecondaryButton>
              <PrimaryButton
                onClick={() => setSearchOpen(false)}
                disabled={!hasAnySearchCondition}
                size="lg"
              >
                검색
              </PrimaryButton>
            </div>
            {!hasAnySearchCondition && (
              <p className="text-sm text-autumn-secondary">
                하나 이상의 조건을 입력한 뒤 검색하세요.
              </p>
            )}
          </div>
        </Modal>,
        document.body,
        )}

        {createPortal(
        <Modal
          open={yearSelectOpen}
          onClose={() => setYearSelectOpen(false)}
          title="연도선택"
          titleSize="lg"
        >
          <div className="flex flex-wrap gap-2 sm:gap-3">
            {availableYears.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => {
                  setSelectedYear(y);
                  setYearSelectOpen(false);
                }}
                className={`rounded-xl px-4 py-3 text-base font-semibold sm:px-5 sm:py-3 sm:text-lg ${
                  selectedYear === y
                    ? "border-2 border-brand bg-brand/20 text-brand-dark"
                    : "border border-autumn-border bg-autumn-surface text-autumn-ink hover:bg-autumn-soft"
                }`}
              >
                {y}년
              </button>
            ))}
          </div>
          <p className="mt-4 text-sm text-autumn-secondary">
            파종일자 기준 해당 연도 데이터만 표시됩니다.
          </p>
        </Modal>,
        document.body,
        )}

        {createPortal(
        <Modal
          open={exportYearModalOpen}
          onClose={() => setExportYearModalOpen(false)}
          title="엑셀 추출"
          titleSize="lg"
        >
          <p className="mb-4 text-base text-autumn-ink">몇년도 데이터를 추출하시겠습니까?</p>
          <div className="mb-4 flex flex-wrap gap-2 sm:gap-3">
            {availableYears.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setExportYearToUse(y)}
                className={`rounded-xl px-4 py-3 text-base font-semibold sm:px-5 sm:py-3 sm:text-lg ${
                  exportYearToUse === y
                    ? "border-2 border-pink-400 bg-pink-400/30 text-pink-800"
                    : "border border-autumn-border bg-autumn-surface text-autumn-ink hover:bg-autumn-soft"
                }`}
              >
                {y}년
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <SecondaryButton onClick={() => setExportYearModalOpen(false)} size="lg">
              취소
            </SecondaryButton>
            <PrimaryButton onClick={handleExportYearSubmit} size="lg">
              추출
            </PrimaryButton>
          </div>
        </Modal>,
        document.body,
        )}

        {createPortal(
        <Modal
          open={exportConfirmModalOpen}
          onClose={handleExportCancel}
          title="엑셀 추출 완료"
          titleSize="lg"
        >
          <p className="mb-4 text-base text-autumn-ink">추출이 완료되었습니다 파일로 저장하시겠습니까?</p>
          <div className="flex gap-2">
            <SecondaryButton onClick={handleExportCancel} size="lg">
              취소
            </SecondaryButton>
            <PrimaryButton onClick={handleExportConfirm} size="lg">
              확인
            </PrimaryButton>
          </div>
        </Modal>,
        document.body,
        )}

        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 text-xs text-autumn-secondary sm:gap-3 sm:text-sm">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-3">
            <span className="flex items-center gap-1">
              <span className="h-3 w-4 rounded border border-autumn-line bg-yellow-200/90 sm:h-4 sm:w-6" />
              연노랑: 발아실
            </span>
            <span className="flex items-center gap-1">
              <span className="h-3 w-4 rounded border border-autumn-line bg-green-700 sm:h-4 sm:w-6" />
              녹색: 실내 육묘
            </span>
            <span className="flex items-center gap-1">
              <span className="h-3 w-4 rounded border border-autumn-line bg-orange-400/90 sm:h-4 sm:w-6" />
              주황: 야외 경화
            </span>
            <span className="flex items-center gap-1">
              <span className="h-3 w-4 rounded border border-autumn-line bg-slate-800 sm:h-4 sm:w-6" />
              남색: 출하완료
            </span>
          </div>
          {hasAnySearchCondition && (
            <button
              type="button"
              onClick={() => setSearchConditions(emptySearchConditions)}
              className="rounded-lg border border-autumn-line bg-autumn-soft px-2.5 py-1.5 text-xs font-medium text-autumn-ink hover:bg-autumn-muted sm:rounded-xl sm:px-4 sm:py-2 sm:text-sm"
            >
              전체리스트 보기
            </button>
          )}
        </div>

        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-0.5 text-sm font-medium sm:gap-x-6 sm:text-base">
          <span>
            <span className="text-yellow-700">발아실</span>
            <span className="ml-1 text-autumn-ink">: {stageCounts.germination}판</span>
          </span>
          <span>
            <span className="text-green-700">실내</span>
            <span className="ml-1 text-autumn-ink">: {stageCounts.indoor}판</span>
          </span>
          <span className="autumn-outdoor-summary">
            <span className="text-orange-700">야외</span>
            <span className="ml-1 text-autumn-ink">: {stageCounts.outdoor}판</span>
            <AutumnFriends variant="moon" className="autumn-summary-friends" />
          </span>
        </div>

        <div
          className="order-list-scroll-area min-h-0 flex-1 overflow-auto rounded-xl border border-autumn-border bg-autumn-surface sm:rounded-2xl"
        >
          <div className="pb-[max(3rem,env(safe-area-inset-bottom)+2rem)] min-h-full">
          <table className="order-list-table min-w-full text-[0.75rem] sm:text-base sm:table-auto">
            <colgroup>
              <col className="order-col-fit" />
              <col className="order-col-fit" />
              <col className="order-col-crop" />
              <col className="order-col-fit" />
              <col className="order-col-fit" />
              <col className="order-col-fit" />
              <col className="order-col-fit" />
              <col className="order-col-fit" />
              <col className="order-col-note" />
            </colgroup>
            <thead className="order-list-thead sticky top-0 z-10 bg-autumn-canvas/95 text-[0.7rem] uppercase tracking-tight text-autumn-secondary backdrop-blur sm:text-sm sm:tracking-normal">
              <tr>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">파종일</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">주문자</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">파종작물</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">종자</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">수량</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">트레이</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">출하일</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">출하수량</th>
                <th className="whitespace-nowrap px-1.5 py-2 text-left sm:px-3 sm:py-3">비고</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={9} className="px-1.5 py-3 text-center text-autumn-secondary sm:px-3 sm:py-6">
                    불러오는 중...
                  </td>
                </tr>
              )}
              {!loading && loadError && <tr><td colSpan={9} className="p-3 text-center text-red-700">목록을 갱신하지 못했습니다. <button type="button" className="underline" onClick={reload}>다시 불러오기</button></td></tr>}
              {!loading && !loadError && displayOrders.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-1.5 py-3 text-center text-autumn-secondary sm:px-3 sm:py-6">
                    데이터가 없습니다.
                  </td>
                </tr>
              )}
              {displayOrders.map((o, idx) => {
                const prev = displayOrders[idx - 1];
                const prevDate = prev?.sowing_date ?? "";
                const prevMonth = prevDate.length >= 7 ? prevDate.slice(0, 7) : "";
                const currDate = o.sowing_date ?? "";
                const currMonth = currDate.length >= 7 ? currDate.slice(0, 7) : "";
                const isMonthBreak = prev && currMonth !== prevMonth;
                const isDateBreak = prev && currDate !== prevDate;
                const stage = getOrderStage(o, todayStr);
                const sowingShort = o.sowing_date && o.sowing_date.length >= 10 ? o.sowing_date.slice(5, 10) : (o.sowing_date || "-");
                const shippingShort = o.shipping_date && o.shipping_date.length >= 10 ? o.shipping_date.slice(5, 10) : (o.shipping_date ? o.shipping_date : "-");
                const outdoorDays =
                  stage === "outdoor"
                    ? o.outdoor_hardening_at
                      ? Math.max(
                          1,
                          Math.floor(
                            (new Date(todayStr).getTime() - new Date(o.outdoor_hardening_at).getTime()) / 86400000,
                          ) + 1,
                        )
                      : 1
                    : null;
                const sowingTotal = (o.quantity_base ?? 0) + (o.quantity_extra ?? 0);
                const shippingNum = o.shipping_quantity != null ? Number(o.shipping_quantity) : null;
                const quantityMismatch =
                  stage === "shipped" && shippingNum != null && sowingTotal !== shippingNum;
                return (
                  <React.Fragment key={o.id}>
                    {isMonthBreak && (
                      <tr aria-hidden="true" className="pointer-events-none">
                        <td colSpan={9} className="border-t border-autumn-line/40 py-1.5 sm:py-2" />
                      </tr>
                    )}
                    {!isMonthBreak && isDateBreak && (
                      <tr aria-hidden="true" className="pointer-events-none">
                        <td colSpan={9} className="py-0.5 sm:py-1" />
                      </tr>
                    )}
                    <tr
                      className={`cursor-pointer border-t border-autumn-border hover:opacity-90 ${rowBgByStage[stage]}`}
                      style={
                        quantityMismatch
                          ? {
                              backgroundImage:
                                "repeating-linear-gradient(135deg, transparent 0, transparent 4px, rgba(220,38,38,0.75) 4px, rgba(220,38,38,0.75) 5px)",
                            }
                          : undefined
                      }
                      onClick={() => {
                        if (outdoorDaySuppressClickRef.current) {
                          outdoorDaySuppressClickRef.current = false;
                          return;
                        }
                        openEditPopup(o);
                      }}
                    >
                      <td className="whitespace-nowrap px-1.5 py-1.5 sm:px-3 sm:py-2">{sowingShort}</td>
                      <td className="min-w-0 max-w-[3.5rem] truncate px-1.5 py-1.5 sm:max-w-none sm:px-3 sm:py-2">{o.customer_name}</td>
                      <td className="order-td-crop overflow-hidden whitespace-nowrap px-1.5 py-1.5 sm:max-w-none sm:px-3 sm:py-2">{o.crop_name}</td>
                      <td className="whitespace-nowrap px-1.5 py-1.5 sm:px-3 sm:py-2">{o.seed_owner}</td>
                      <td className="whitespace-nowrap px-1.5 py-1.5 sm:px-3 sm:py-2">
                        {o.quantity_base}+{o.quantity_extra}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-1.5 sm:px-3 sm:py-2">{o.tray_type}</td>
                      <td className="whitespace-nowrap px-1.5 py-1.5 sm:px-3 sm:py-2">
                        {outdoorDays != null ? (
                          <span
                            role="button"
                            tabIndex={0}
                            className="inline-flex h-5 min-w-5 cursor-pointer items-center justify-center rounded-full bg-orange-700 px-1 text-xs font-bold leading-none text-white"
                            title={`야외경화 ${outdoorDays}일째 (2초 길게 누르면 일차 수정)`}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              clearOutdoorDayLongPressTimer();
                              outdoorDayLongPressTimerRef.current = setTimeout(() => {
                                outdoorDayLongPressTimerRef.current = null;
                                outdoorDaySuppressClickRef.current = true;
                                setOutdoorDayEditOrder(o);
                                setOutdoorDayEditValue(String(outdoorDays));
                              }, 2000);
                            }}
                            onPointerUp={clearOutdoorDayLongPressTimer}
                            onPointerLeave={clearOutdoorDayLongPressTimer}
                            onPointerCancel={clearOutdoorDayLongPressTimer}
                          >
                            {outdoorDays}
                          </span>
                        ) : (
                          shippingShort
                        )}
                      </td>
                      <td className="whitespace-nowrap px-1.5 py-1.5 sm:px-3 sm:py-2">{o.shipping_quantity ?? "-"}</td>
                      <td className="min-w-0 whitespace-normal px-1.5 py-1.5 text-left sm:max-w-none sm:px-3 sm:py-2 sm:truncate sm:max-w-[4rem]">{o.note ?? ""}</td>
                    </tr>
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      </main>

      {createPortal(
        <>
          {canRequestEdits(user) && user.role_level === 2 && (
            <div className="fixed bottom-4 left-1/2 z-[90] w-[90%] max-w-md -translate-x-1/2 rounded-lg border border-blue-300 bg-blue-100/80 px-3 py-2 text-xs text-blue-800 shadow-lg shadow-autumn-shadow/5 sm:rounded-xl sm:px-4 sm:py-3 sm:text-base">
              일반 실무자는 읽기 전용입니다. 수정이 필요하면 별도 게시판에 &quot;입력/수정 요청&quot; 글을
              남겨주세요.
            </div>
          )}
          {canWriteOrders(user) && (
            <div className="fixed bottom-5 right-4 z-[90] flex flex-col items-center sm:bottom-6 sm:right-6">
              <span className="mb-1 rounded-lg bg-autumn-sand/85 px-2 py-0.5 text-[10px] font-semibold text-autumn-ink sm:mb-1.5 sm:px-2.5 sm:py-1 sm:text-xs">
                파종입력
              </span>
              <button
                type="button"
                onClick={handleNew}
                className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-brand text-2xl font-bold leading-none text-white shadow-xl shadow-autumn-shadow/5 sm:h-14 sm:w-14 sm:text-3xl"
              >
                <span className="inline-flex items-center justify-center leading-none">+</span>
              </button>
            </div>
          )}
        </>,
        document.body,
      )}

      {createPortal(
        <Modal
        open={formOpen}
        onClose={() => {
          if (!formBusy) {
            setFormOpen(false);
            setFormState(emptyForm);
          }
        }}
        title={formState.id ? "파종 정보 수정" : "파종입력"}
        titleSize="lg"
      >
        <div className="flex min-w-0 max-w-full flex-col gap-4 text-base">
          <div className="flex min-w-0 gap-2">
            <div className="relative min-w-0 flex-1 max-w-[50%]">
              <TextField
                label="주문자"
                value={formState.customer_name}
                onChange={(v) => handleFormChange({ customer_name: v })}
                size="lg"
              />
              {formState.customer_name && !autocompleteCustomers.includes(formState.customer_name) && (
                <div className="absolute left-0 right-0 top-full z-10 max-h-40 overflow-auto rounded-xl bg-autumn-surface text-base shadow-lg">
                  {autocompleteCustomers
                    .filter((c) => c.includes(formState.customer_name))
                    .slice(0, 5)
                    .map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => handleFormChange({ customer_name: c })}
                        className="block w-full px-4 py-2 text-left hover:bg-autumn-soft"
                      >
                        {c}
                      </button>
                    ))}
                </div>
              )}
            </div>
            <div className="relative min-w-0 flex-1 max-w-[50%]">
              <TextField
                label="파종작물"
                value={formState.crop_name}
                onChange={(v) => handleFormChange({ crop_name: v })}
                size="lg"
              />
              {formState.crop_name && !autocompleteCrops.includes(formState.crop_name) && (
                <div className="absolute left-0 right-0 top-full z-10 max-h-40 overflow-auto rounded-xl bg-autumn-surface text-base shadow-lg">
                  {autocompleteCrops
                    .filter((c) => c.includes(formState.crop_name))
                    .slice(0, 5)
                    .map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => handleFormChange({ crop_name: c })}
                        className="block w-full px-4 py-2 text-left hover:bg-autumn-soft"
                      >
                        {c}
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex min-w-0 gap-2">
            <DateWheel
              label="파종일자"
              value={formState.sowing_date}
              onChange={(v) => handleFormChange({ sowing_date: v })}
              size="lg"
            />
            {formState.id &&
              (() => {
                const hasShipping = !!(
                  formState.shipping_date ||
                  (formState.shipping_quantity && formState.shipping_quantity.trim() !== "")
                );
                if (hasShipping) {
                  return (
                    <DateWheel
                      label="출하일자"
                      value={formState.shipping_date}
                      onChange={(v) => handleFormChange({ shipping_date: v })}
                      size="lg"
                    />
                  );
                }
                return (
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      setNoShippingToast({
                        x: e.clientX,
                        y: e.clientY,
                        visible: true,
                      });
                      setTimeout(
                        () =>
                          setNoShippingToast((prev) =>
                            prev ? { ...prev, visible: false } : null,
                          ),
                        2000,
                      );
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        (e.target as HTMLElement).click();
                      }
                    }}
                    className="flex flex-col gap-1 cursor-not-allowed rounded-xl border border-autumn-border bg-autumn-surface/60 px-4 py-3 text-base text-autumn-secondary"
                  >
                    <span className="text-autumn-secondary">출하일자</span>
                    <span className="text-autumn-secondary">출하정보 없음</span>
                  </div>
                );
              })()}
          </div>

          <div className="flex gap-4 text-base">
            <div className="flex items-center gap-3">
              <span className="text-autumn-ink">종자 소유자</span>
              {(["육묘장", "주문자"] as SeedOwner[]).map((v) => (
                <label key={v} className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={formState.seed_owner === v}
                    onChange={() => handleFormChange({ seed_owner: v })}
                    className="h-4 w-4 accent-brand"
                  />
                  <span className="text-autumn-body">{v}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex min-w-0 items-end gap-4">
            <div className="min-w-0 max-w-[7rem] flex-1">
              <TextField
                label="파종수량"
                value={formState.quantity_base}
                onChange={(v) => handleFormChange({ quantity_base: v })}
                type="number"
                size="lg"
              />
            </div>
            <div className="min-w-0 max-w-[5.5rem] flex-shrink-0">
              <TextField
                label="추가 판"
                value={formState.quantity_extra}
                onChange={(v) => handleFormChange({ quantity_extra: v })}
                type="text"
                inputMode="decimal"
                pattern="[0-9]*[\\.,]?[0-9]*"
                size="lg"
              />
            </div>
          </div>

          <div className="flex min-w-0 gap-2">
            <SelectField
              label="트레이(구)"
              value={formState.tray_type}
              onChange={(v) => handleFormChange({ tray_type: v })}
              options={[
                { value: "", label: "선택" },
                ...TRAY_OPTIONS.map((t) => ({ value: t, label: t })),
              ]}
              size="lg"
            />
            <TextField
              label="직접입력"
              value={formState.tray_custom}
              onChange={(v) => handleFormChange({ tray_custom: v })}
              disabled={formState.tray_type !== "직접입력"}
              size="lg"
            />
          </div>

          {formState.id &&
            (() => {
              const hasShipping = !!(
                formState.shipping_date ||
                (formState.shipping_quantity && formState.shipping_quantity.trim() !== "")
              );
              if (hasShipping) {
                return (
                  <div className="flex gap-2">
                    <TextField
                      label="출하수량"
                      value={formState.shipping_quantity}
                      onChange={(v) => handleFormChange({ shipping_quantity: v })}
                      type="number"
                      size="lg"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const total =
                          amount(formState.quantity_base) +
                          Number(formState.quantity_extra || "0");
                        handleFormChange({ shipping_quantity: String(total) });
                      }}
                      className="mt-6 flex-1 rounded-xl border border-autumn-border bg-autumn-surface px-4 py-3 text-base text-autumn-ink hover:bg-autumn-soft"
                    >
                      출하수량 = 파종수량과 동일
                    </button>
                  </div>
                );
              }
              return (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    setNoShippingToast({
                      x: e.clientX,
                      y: e.clientY,
                      visible: true,
                    });
                    setTimeout(
                      () =>
                        setNoShippingToast((prev) =>
                          prev ? { ...prev, visible: false } : null,
                        ),
                      2000,
                    );
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      (e.target as HTMLElement).click();
                    }
                  }}
                  className="flex flex-col gap-1 cursor-not-allowed rounded-xl border border-autumn-border bg-autumn-surface/60 px-4 py-3 text-base text-autumn-secondary"
                >
                  <span className="text-autumn-secondary">출하수량</span>
                  <span className="text-autumn-secondary">출하정보 없음</span>
                </div>
              );
            })()}

          <TextField
            label="비고"
            value={formState.note}
            onChange={(v) => handleFormChange({ note: v })}
            size="lg"
          />

          <div className="mt-4 flex justify-end gap-3">
            <SecondaryButton
              onClick={() => {
                if (!formBusy) {
                  setFormOpen(false);
                  setFormState(emptyForm);
                }
              }}
              size="lg"
            >
              취소
            </SecondaryButton>
            <PrimaryButton onClick={handleSaveOrder} disabled={formBusy} size="lg">
              저장
            </PrimaryButton>
          </div>
        </div>
      </Modal>,
        document.body,
      )}

      {createPortal(
        <>
      <Modal
        open={popupOrder !== null}
        onClose={() => setPopupOrder(null)}
        title="현황 편집"
        titleSize="lg"
      >
        {popupOrder && (
          <div className="flex flex-col gap-4 text-base">
            <div className="text-base text-autumn-body">
              {popupOrder.customer_name} / {popupOrder.crop_name}
            </div>
            <div className="text-base text-autumn-secondary">
              파종일자: {popupOrder.sowing_date} · 파종수량: {popupOrder.quantity_base}+
              {popupOrder.quantity_extra}
            </div>
            <div className="flex flex-wrap gap-3">
              <SecondaryButton onClick={startEditFromPopup} disabled={!canWriteOrders(user)} size="lg">
                수정
              </SecondaryButton>
              {popupOrder.shipping_date && popupOrder.shipping_quantity != null && String(popupOrder.shipping_quantity).trim() !== "" ? (
                <button
                  type="button"
                  onClick={() => setShippingCancelConfirmOrder(popupOrder)}
                  disabled={!canWriteOrders(user)}
                  className="rounded-xl border border-autumn-line/70 bg-autumn-soft/80 px-5 py-3 text-base font-semibold text-autumn-ink hover:bg-autumn-sand/80 disabled:opacity-50"
                >
                  출하 취소
                </button>
              ) : (
                <PrimaryButton
                  size="lg"
                  onClick={() => openShippingOnly(popupOrder)}
                  disabled={!canWriteOrders(user)}
                >
                  출하
                </PrimaryButton>
              )}
              {!popupOrder.outdoor_hardening ? (
                <button
                  type="button"
                  onClick={() => setOutdoorConfirmOrder(popupOrder)}
                  disabled={!canWriteOrders(user)}
                  className="rounded-xl border border-amber-500/70 bg-amber-100/80 px-5 py-3 text-base font-semibold text-autumn-ink hover:bg-amber-200/80 disabled:opacity-50"
                >
                  야외 경화
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setOutdoorCancelConfirmOrder(popupOrder)}
                  disabled={!canWriteOrders(user)}
                  className="rounded-xl border border-autumn-line/70 bg-autumn-soft/80 px-5 py-3 text-base font-semibold text-autumn-ink hover:bg-autumn-sand/80 disabled:opacity-50"
                >
                  야외경화 취소
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmOrder(popupOrder);
                  setPopupOrder(null);
                }}
                disabled={!canWriteOrders(user)}
                className="rounded-xl border border-red-500/80 bg-red-600 px-5 py-3 text-base font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                삭제
              </button>
            </div>
            {!canWriteOrders(user) && (
              <div className="text-base text-autumn-secondary">
                현재 권한에서는 직접 수정/출하할 수 없습니다.
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={shippingCancelConfirmOrder !== null}
        onClose={() => {
          if (!shippingCancelConfirmBusy) setShippingCancelConfirmOrder(null);
        }}
        title="출하 취소"
        titleSize="lg"
      >
        {shippingCancelConfirmOrder && (
          <div className="flex flex-col gap-4 text-base">
            <p className="text-autumn-ink">
              출하 완료 상태를 취소하고 이전 상태로 되돌리시겠습니까? 출하일과 출하수량이 삭제됩니다.
            </p>
            <div className="flex justify-end gap-3">
              <SecondaryButton
                onClick={() => {
                  if (!shippingCancelConfirmBusy) setShippingCancelConfirmOrder(null);
                }}
                size="lg"
              >
                취소
              </SecondaryButton>
              <PrimaryButton
                onClick={handleCancelShipping}
                disabled={shippingCancelConfirmBusy}
                size="lg"
              >
                확인
              </PrimaryButton>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={outdoorCancelConfirmOrder !== null}
        onClose={() => {
          if (!outdoorCancelConfirmBusy) setOutdoorCancelConfirmOrder(null);
        }}
        title="야외경화 취소"
        titleSize="lg"
      >
        {outdoorCancelConfirmOrder && (
          <div className="flex flex-col gap-4 text-base">
            <p className="text-autumn-ink">
              야외 경화 상태를 취소하고 이전 상태로 되돌리시겠습니까?
            </p>
            <div className="flex justify-end gap-3">
              <SecondaryButton
                onClick={() => {
                  if (!outdoorCancelConfirmBusy) setOutdoorCancelConfirmOrder(null);
                }}
                size="lg"
              >
                취소
              </SecondaryButton>
              <PrimaryButton
                onClick={handleCancelOutdoorHardening}
                disabled={outdoorCancelConfirmBusy}
                size="lg"
              >
                확인
              </PrimaryButton>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={outdoorConfirmOrder !== null}
        onClose={() => {
          if (!outdoorConfirmBusy) setOutdoorConfirmOrder(null);
        }}
        title="야외 경화"
        titleSize="lg"
      >
        {outdoorConfirmOrder && (
          <div className="flex flex-col gap-4 text-base">
            <p className="text-autumn-ink">
              야외 경화 상태로 변경하시겠습니까?
            </p>
            <div className="flex justify-end gap-3">
              <SecondaryButton
                onClick={() => {
                  if (!outdoorConfirmBusy) setOutdoorConfirmOrder(null);
                }}
                size="lg"
              >
                취소
              </SecondaryButton>
              <PrimaryButton
                onClick={handleConfirmOutdoorHardening}
                disabled={outdoorConfirmBusy}
                size="lg"
              >
                확인
              </PrimaryButton>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={outdoorDayEditOrder !== null}
        onClose={() => {
          if (!outdoorDayEditBusy) {
            setOutdoorDayEditOrder(null);
            setOutdoorDayEditValue("");
          }
        }}
        title="야외경화 일차 수정"
      >
        <div className="flex flex-col gap-4">
          <p className="text-autumn-ink">야외 경화 일차를 몇 일차로 변경할까요?</p>
          <input
            type="number"
            min={1}
            inputMode="numeric"
            value={outdoorDayEditValue}
            onChange={(e) => setOutdoorDayEditValue(e.target.value.replace(/\D/g, "").slice(0, 4))}
            className="w-24 rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
            placeholder="일차"
          />
          <div className="flex justify-end gap-2">
            <SecondaryButton
              onClick={() => {
                if (!outdoorDayEditBusy) {
                  setOutdoorDayEditOrder(null);
                  setOutdoorDayEditValue("");
                }
              }}
            >
              취소
            </SecondaryButton>
            <PrimaryButton onClick={handleOutdoorDayEditSubmit} disabled={outdoorDayEditBusy}>
              확인
            </PrimaryButton>
          </div>
        </div>
      </Modal>

      <Modal
        open={deleteConfirmOrder !== null}
        onClose={() => {
          if (!deleteOrderBusy) {
            setDeleteConfirmOrder(null);
            setDeleteOrderError(null);
          }
        }}
        title="파종 기록 삭제"
        titleSize="lg"
      >
        {deleteConfirmOrder && (
          <div className="flex flex-col gap-4 text-base">
            <p className="text-autumn-ink">
              이 파종 기록을 삭제하시겠습니까? 삭제 후에는 복구할 수 없습니다.
            </p>
            <div className="rounded-xl border border-autumn-border bg-autumn-surface/50 px-4 py-2 text-autumn-body">
              {deleteConfirmOrder.customer_name} / {deleteConfirmOrder.crop_name} · 파종일:{" "}
              {deleteConfirmOrder.sowing_date}
            </div>
            {deleteOrderError && (
              <p className="rounded-lg bg-red-100/40 px-3 py-2 text-sm text-red-800">
                {deleteOrderError}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <SecondaryButton
                onClick={() => {
                  if (!deleteOrderBusy) {
                    setDeleteConfirmOrder(null);
                    setDeleteOrderError(null);
                  }
                }}
                size="lg"
              >
                취소
              </SecondaryButton>
              <button
                type="button"
                onClick={() => void handleDeleteOrderConfirm()}
                disabled={deleteOrderBusy}
                className="rounded-xl border border-red-500/80 bg-red-600 px-5 py-3 text-base font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                삭제
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={shippingOnlyOrder !== null}
        onClose={() => {
          if (!shippingOnlyBusy) setShippingOnlyOrder(null);
        }}
        title="출하 정보 입력"
        titleSize="lg"
      >
        {shippingOnlyOrder && (
          <div className="flex flex-col gap-4 text-base">
            <div className="rounded-xl border border-autumn-border bg-autumn-surface/50 px-4 py-2 text-autumn-body">
              {shippingOnlyOrder.customer_name} / {shippingOnlyOrder.crop_name} · 파종수량:{" "}
              {shippingOnlyOrder.quantity_base}+{shippingOnlyOrder.quantity_extra}
            </div>
            <DateWheel
              label="출하일자"
              value={shippingOnlyDate}
              onChange={setShippingOnlyDate}
              size="lg"
            />
            <div className="flex items-end gap-2">
              <div className="w-1/2 min-w-0 shrink-0">
                <TextField
                  label="출하수량"
                  value={shippingOnlyQty}
                  onChange={setShippingOnlyQty}
                  type="number"
                  size="lg"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  setShippingOnlyQty(
                    String(
                      shippingOnlyOrder.quantity_base + shippingOnlyOrder.quantity_extra,
                    ),
                  )
                }
                className="shrink-0 rounded-xl border border-autumn-border bg-autumn-surface px-3 py-2.5 text-sm text-autumn-ink hover:bg-autumn-soft"
              >
                파종수량과 동일
              </button>
            </div>
            <div className="mt-2 flex justify-end gap-3">
              <SecondaryButton
                onClick={() => {
                  if (!shippingOnlyBusy) setShippingOnlyOrder(null);
                }}
                size="lg"
              >
                취소
              </SecondaryButton>
              <PrimaryButton onClick={handleSaveShippingOnly} disabled={shippingOnlyBusy} size="lg">
                저장
              </PrimaryButton>
            </div>
          </div>
        )}
      </Modal>
        </>,
        document.body,
      )}

      {noShippingToast && (
        <div
          className="pointer-events-none fixed z-[70] rounded-xl border border-autumn-line bg-autumn-soft px-4 py-3 text-base text-autumn-ink shadow-xl transition-opacity duration-300"
          style={{
            left: noShippingToast.x,
            top: noShippingToast.y,
            transform: "translate(-50%, -100%)",
            opacity: noShippingToast.visible ? 1 : 0,
          }}
          aria-live="polite"
        >
          출하정보가 없어서 수정이 불가합니다
        </div>
      )}
    </div>
  );
}
