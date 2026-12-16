import { saveFailure } from "./lib/workChecks";
import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { AutumnFriends } from "./components/AutumnFriends";
import { Navigate,useNavigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { isSupabaseConfigured } from "./supabaseClient";
import type { Order,SowingPlanItem } from "./types";
import { getOrderIndoorStartDate } from "./types";
import {
fetchSowingPlanItems,fetchUnprocessedPendingCount
} from "./lib/planningApi";
import { Modal } from "./components/Modal";
import { PrimaryButton,SecondaryButton } from "./components/ui";
import { fetchDailyTodos,saveDailyTodos,type DailyTodoItem } from "./lib/dailyTodosApi";
import { ROLE_LABEL,ROLE_LEVELS,canEditDailyTodos,canOpenStatementDraft } from "./lib/permissions";
import { PUSH_CONSENT_STORAGE_KEY,disableOrderPush } from "./lib/pushApi";
import { updateMyName } from "./lib/userApi";
import { fetchOrders } from "./hooks/useOrders";

import { setAppIconBadge,getLocalDateString,planQuantityToParts,addPlanQuantity } from "./shared";

function trayPreparation(plans: SowingPlanItem[]) {
  const groups = new Map<string, { base: number; extra: number }>();
  let total = 0, missing = 0;
  for (const row of plans) {
    const tray = (row.tray_type === "직접입력" ? row.tray_custom : row.tray_type).trim().replace(/^(\d+)\s*구$/, "$1") || "규격 미정";
    const { base, extra } = planQuantityToParts(row.quantity);
    if (base + extra === 0) missing++;
    const g = groups.get(tray) ?? { base: 0, extra: 0 };
    groups.set(tray, { base: addPlanQuantity(g.base, base), extra: addPlanQuantity(g.extra, extra) });
    total = addPlanQuantity(total, addPlanQuantity(base, extra));
  }
  return { groups, total, missing };
}

function TomorrowTrays({ plans }: { plans: SowingPlanItem[] }) {
  const { groups, total, missing } = trayPreparation(plans);
  return <details className="rounded-xl border border-emerald-700/20 bg-emerald-50 px-4 py-2 text-sm text-emerald-950">
    <summary className="cursor-pointer font-semibold">내일 트레이 준비 · {plans.length ? "총 " + total + "판" : "파종 계획 없음"}{missing > 0 && " · 수량 확인 " + missing + "건"}</summary>
    {Array.from(groups, ([name, value]) => <div key={name} className="mt-2 flex justify-between gap-2 border-t border-emerald-700/10 pt-1">
      <strong>{/^\d+$/.test(name) ? name + "구" : name}</strong>
      <span>기본 {value.base} + 추가 {value.extra} = <b>{addPlanQuantity(value.base, value.extra)}판</b></span>
    </div>)}
  </details>;
}

export function MainMenuPage() {
  const { user, signOut, refresh } = useAuth();
  const navigate = useNavigate();
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  React.useEffect(() => {
    if (user?.role_level === 0 && !user.name?.trim()) {
      updateMyName("최고관리자").then(() => refresh()).catch(() => refresh());
    }
  }, [user?.role_level, user?.name, refresh]);

  const todayStr = getLocalDateString();
  const tomorrowStr = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return getLocalDateString(d);
  })();

  const [todayPlanItems, setTodayPlanItems] = React.useState<SowingPlanItem[]>([]);
  const [ordersAll, setOrdersAll] = React.useState<Order[]>([]);
  const [dailyTodoLines, setDailyTodoLines] = React.useState<DailyTodoItem[]>([]);
  const [dailyTodoLinesTomorrow, setDailyTodoLinesTomorrow] = React.useState<DailyTodoItem[]>([]);
  const [billboardError, setBillboardError] = React.useState(false);
  const [attempt, retryMenu] = React.useReducer(n => n+1, 0);
  const versions = React.useRef<Record<string, number | null>>({});
  const editVersion = React.useRef<number | null>(null);
  const [tomorrowPlans, setTomorrowPlans] = React.useState<SowingPlanItem[]>([]);
  const [billboardsLoading, setBillboardsLoading] = React.useState(true);
  const [dailyTodoEditOpen, setDailyTodoEditOpen] = React.useState(false);
  const [dailyTodoEditDate, setDailyTodoEditDate] = React.useState<string>(todayStr);
  const [dailyTodoEditItems, setDailyTodoEditItems] = React.useState<DailyTodoItem[]>([]);
  const [dailyTodoCompleteIndex, setDailyTodoCompleteIndex] = React.useState<{ panel: "today" | "tomorrow"; index: number } | null>(null);
  const [dailyTodoSaving, setDailyTodoSaving] = React.useState(false);
  const [dailyTodoSaveError, setDailyTodoSaveError] = React.useState<string | null>(null);
  const [billboardExpanded, setBillboardExpanded] = React.useState<[boolean, boolean, boolean, boolean]>([true, true, false, false]);
  const [unprocessedPendingCount, setUnprocessedPendingCount] = React.useState(0);
  const hasAutoExpandedTodayTodo = React.useRef(false);
  const hasAutoExpandedTomorrowTodo = React.useRef(false);
  const lastTodoDateRef = React.useRef<string | undefined>(undefined);

  React.useEffect(() => {
    if (dailyTodoLines.length > 0 && !hasAutoExpandedTodayTodo.current) {
      hasAutoExpandedTodayTodo.current = true;
      setBillboardExpanded((prev) => [prev[0], prev[1], true, prev[3]]);
    }
  }, [dailyTodoLines.length]);
  React.useEffect(() => {
    if (dailyTodoLinesTomorrow.length > 0 && !hasAutoExpandedTomorrowTodo.current) {
      hasAutoExpandedTomorrowTodo.current = true;
      setBillboardExpanded((prev) => [prev[0], prev[1], prev[2], true]);
    }
  }, [dailyTodoLinesTomorrow.length]);

  const toggleBillboard = (index: 0 | 1 | 2 | 3) => {
    setBillboardExpanded((prev) => {
      const next = [...prev] as [boolean, boolean, boolean, boolean];
      next[index] = !next[index];
      return next;
    });
  };

  React.useEffect(() => {
    if (!isSupabaseConfigured) {
      setBillboardsLoading(false);
      return;
    }
    let cancelled = false;
    setBillboardsLoading(true);
    (async () => {
      try {
        const [planRes, ordersRes, todosTodayRes, todosTomorrowRes, pendingCount] = await Promise.all([
          fetchSowingPlanItems(todayStr, tomorrowStr),
          fetchOrders(),
          fetchDailyTodos(todayStr),
          fetchDailyTodos(tomorrowStr),
          fetchUnprocessedPendingCount(),
        ]);
        if (cancelled) return;
        setBillboardError(false);
        setTodayPlanItems(planRes.filter(row => row.plan_date === todayStr));
        setTomorrowPlans(planRes.filter(row => row.plan_date === tomorrowStr));
        setOrdersAll(ordersRes);
        versions.current = { [todayStr]: todosTodayRes.revision, [tomorrowStr]: todosTomorrowRes.revision };
        const todayItems = todosTodayRes.items;
        const tomorrowItems = todosTomorrowRes.items;
        const dateRolledOver = lastTodoDateRef.current !== undefined && lastTodoDateRef.current !== todayStr;
        if (dateRolledOver && canEditDailyTodos(user) && todayItems.some((item) => item.completed) && user?.id) {
          const todayFiltered = todayItems.filter((item) => !item.completed);
          versions.current[todayStr] = await saveDailyTodos(todayStr, todayFiltered, user.id, todosTodayRes.revision);
          if (cancelled) return;
          setDailyTodoLines(todayFiltered);
        } else {
          setDailyTodoLines(todayItems);
        }
        setDailyTodoLinesTomorrow(tomorrowItems);
        lastTodoDateRef.current = todayStr;
        const count = typeof pendingCount === "number" ? pendingCount : 0;
        setUnprocessedPendingCount(count);
        setAppIconBadge(count);
      } catch {
        if (!cancelled) setBillboardError(true);
      } finally {
        if (!cancelled) setBillboardsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [todayStr, tomorrowStr, user?.id, attempt]);

  const ordersMovedToIndoorToday = React.useMemo(() => {
    return ordersAll.filter((o) => getOrderIndoorStartDate(o) === todayStr);
  }, [ordersAll, todayStr]);

  const canEditTodos = canEditDailyTodos(user) && !billboardError && !billboardsLoading;

  const openDailyTodoEdit = (date: string, items: DailyTodoItem[]) => {
    editVersion.current = versions.current[date];
    setDailyTodoEditDate(date);
    setDailyTodoEditItems(items.length > 0 ? items.map((i) => ({ ...i })) : [{ text: "", completed: false }]);
    setDailyTodoSaveError(null);
    setDailyTodoEditOpen(true);
  };
  const saveDailyTodoEdit = async () => {
    if (!user) return;
    if (!isSupabaseConfigured) {
      setDailyTodoSaveError("Supabase가 연결되지 않아 저장할 수 없습니다.");
      return;
    }
    const saved = dailyTodoEditItems.filter((i) => i.text.trim() !== "").map((i) => ({ text: i.text.trim(), completed: i.completed }));
    setDailyTodoSaving(true);
    setDailyTodoSaveError(null);
    try {
      versions.current[dailyTodoEditDate] = await saveDailyTodos(dailyTodoEditDate, saved, user.id, editVersion.current);
      if (dailyTodoEditDate === todayStr) {
        setDailyTodoLines(saved);
      } else {
        setDailyTodoLinesTomorrow(saved);
      }
      setDailyTodoEditOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "저장에 실패했습니다.";
      setDailyTodoSaveError(saveFailure(e)); retryMenu();
    } finally {
      setDailyTodoSaving(false);
    }
  };

  const setTodoItemCompleted = async (panel: "today" | "tomorrow", index: number) => {
    if (!user || !isSupabaseConfigured) return;
    const items = panel === "today" ? dailyTodoLines : dailyTodoLinesTomorrow;
    const date = panel === "today" ? todayStr : tomorrowStr;
    if (index < 0 || index >= items.length) return;
    const next = items.map((item, i) => (i === index ? { ...item, completed: true } : item));
    try {
      versions.current[date] = await saveDailyTodos(date, next, user.id, versions.current[date]);
      if (panel === "today") setDailyTodoLines(next);
      else setDailyTodoLinesTomorrow(next);
      setDailyTodoCompleteIndex(null);
    } catch (e) {
      alert(saveFailure(e)); retryMenu();
    }
  };

  if (!user) return <Navigate to="/" replace />;

  const isAdmin = user.role_level === 0;

  const tiles = [
    {
      key: "status",
      title: "파종 및 출하현황",
      to: "/dashboard",
      icon: (
        <svg viewBox="0 0 40 40" className="h-11 w-11 text-emerald-700">
          <rect x="4" y="8" width="32" height="24" rx="4" className="fill-emerald-500/20" />
          <path
            d="M10 22l5-6 5 4 6-8 4 4"
            className="stroke-emerald-700"
            strokeWidth="2.2"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ),
    },
    {
      key: "plan",
      title: "주문 및 파종계획",
      to: "/planning",
      icon: (
        <svg viewBox="0 0 40 40" className="h-11 w-11 text-sky-700">
          <rect x="8" y="9" width="24" height="24" rx="4" className="fill-sky-500/15" />
          <path
            d="M14 13h12M14 18h9M14 23h6"
            className="stroke-sky-700"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
          />
          <circle cx="27" cy="24" r="4" className="fill-sky-400/80" />
        </svg>
      ),
    },
    {
      key: "certificate",
      title: "육묘확인서 발급",
      to: "/certificate",
      icon: (
        <svg viewBox="0 0 40 40" className="h-11 w-11 text-amber-700">
          <rect x="10" y="6" width="20" height="28" rx="3" className="fill-amber-500/15" />
          <path
            d="M14 14h12M14 19h10M14 24h8"
            className="stroke-amber-800"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
          />
          <circle cx="29" cy="29" r="4" className="fill-amber-400/80" />
        </svg>
      ),
    },
    {
      key: "statements",
      title: "거래명세서 출력",
      to: "/statements",
      disabled: !canOpenStatementDraft(user),
      icon: (
        <svg viewBox="0 0 40 40" className="h-11 w-11 text-orange-800" aria-hidden="true">
          <rect x="8" y="5" width="24" height="30" rx="3" fill="currentColor" opacity="0.15" />
          <path d="M13 12h14M13 18h14M13 24h7M13 29h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="27" cy="25" r="4" fill="currentColor" opacity="0.6" />
        </svg>
      ),
    },
    {
      key: "seasonOrders",
      title: "시즌 작물 주문현황",
      to: "/season-orders",
      icon: (
        <svg viewBox="0 0 40 40" className="h-11 w-11 text-teal-700">
          <rect x="6" y="8" width="28" height="24" rx="3" className="fill-teal-500/20" />
          <path
            d="M12 16h8M12 22h12M12 28h6"
            className="stroke-teal-700"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
          />
          <circle cx="28" cy="28" r="5" className="fill-teal-400/80" />
        </svg>
      ),
    },
    {
      key: "admin",
      title: "관리자 메뉴",
      to: "/admin",
      icon: (
        <svg viewBox="0 0 40 40" className="h-11 w-11 text-rose-700">
          <circle cx="20" cy="14" r="5" className="fill-rose-400/80" />
          <path
            d="M10 30c1.8-4 5.2-6 10-6s8.2 2 10 6"
            className="stroke-rose-700"
            strokeWidth="2"
            fill="none"
            strokeLinecap="round"
          />
          <circle cx="10" cy="12" r="2" className="fill-rose-500/40" />
          <circle cx="30" cy="12" r="2" className="fill-rose-500/40" />
        </svg>
      ),
      disabled: !isAdmin,
    },
  ];

  const billboardBase =
    "rounded-xl border-2 border-autumn-line/80 bg-autumn-surface/95 shadow-[0_3px_14px_rgba(90,57,36,0.06)] overflow-hidden sm:rounded-2xl";

  return (
    <div className="autumn-stage autumn-menu autumn-shell flex h-[100dvh] min-h-0 flex-col overflow-hidden bg-gradient-to-b from-autumn-canvas via-autumn-canvas to-autumn-surface text-autumn-ink">
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-canvas/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-0">
          <div className="autumn-menu-title min-w-0 flex-1 sm:min-w-0">
            <AutumnFriends variant="friends" className="autumn-title-friends" />
            <div className="break-words text-[1.35rem] font-extrabold leading-tight tracking-tight sm:text-[2.06rem] md:text-[2.35rem]">
              충주 친환경 육묘장
            </div>
            <div className="hidden text-xs text-autumn-secondary sm:block">
              앱 관련 문의는 최고관리자에게 문의해 주세요.
            </div>
          </div>
          <div className="autumn-menu-account flex flex-shrink-0 items-center justify-end gap-1.5 text-right text-xs sm:gap-3 sm:text-base">
            <AutumnFriends variant="moon" className="autumn-account-friends" />
            <span className="max-w-[8rem] truncate text-autumn-secondary sm:max-w-none">{user.name || user.email}</span>
            <button
              type="button"
              onClick={() => setRoleInfoOpen(true)}
              className="rounded-lg bg-autumn-soft px-2 py-1 text-autumn-ink hover:bg-autumn-muted sm:px-4 sm:py-2"
            >
              {ROLE_LABEL[user.role_level]}
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-lg bg-autumn-soft px-2 py-1 text-autumn-ink hover:bg-autumn-muted sm:px-4 sm:py-2"
            >
              로그아웃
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

      <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-3 sm:px-4 sm:py-4" style={{ WebkitOverflowScrolling: "touch" }}>
        {/* 전광판 + 메뉴: 내용이 많으면 아래로 스크롤하여 메뉴 버튼까지 볼 수 있음 */}
        <section className="flex flex-col gap-2 pb-2 sm:gap-3 sm:pb-3">
          {billboardError && <button onClick={retryMenu} className="rounded-xl bg-white p-3 text-red-700 underline">현황 확인 실패 · 다시 불러오기</button>}
          {!billboardsLoading && !billboardError && <TomorrowTrays plans={tomorrowPlans} />}
          {/* 1. 오늘의 파종 */}
          <div className={billboardBase}>
            <button
              type="button"
              onClick={() => toggleBillboard(0)}
              className="flex w-full items-center justify-center gap-1.5 border-b border-amber-500/50 bg-amber-100/60 px-3 py-1.5 text-center sm:px-4 sm:py-2"
            >
              <span className="text-sm font-bold tracking-widest text-amber-800 drop-shadow-none sm:text-lg">
                ▼ 오늘의 파종 ▼
              </span>
              <span className="text-[10px] text-amber-800/80 sm:text-xs">
                {billboardExpanded[0] ? "접기" : "펼치기"}
              </span>
            </button>
            {billboardExpanded[0] && (
            <div className="min-h-[3rem] px-3 py-2 sm:min-h-[4rem] sm:px-4 sm:py-3">
              {billboardError ? <p className="text-center text-xs">조회 실패</p> : billboardsLoading ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">불러오는 중...</p>
              ) : todayPlanItems.length === 0 ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">오늘 예정된 파종이 없습니다.</p>
              ) : (
                <ul className="space-y-1.5 sm:space-y-2">
                  {todayPlanItems.map((item) => {
                    const trayDisplay =
                      item.tray_type === "직접입력" ? item.tray_custom || "-" : item.tray_type || "-";
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-lg bg-autumn-soft/60 px-3 py-2 text-left text-sm text-autumn-ink sm:gap-x-2 sm:gap-y-1 sm:px-4 sm:py-2.5 sm:text-lg"
                      >
                        <span className="text-autumn-body">{item.orderer || "-"}</span>
                        <span className="text-autumn-secondary">│</span>
                        <span className="font-medium text-autumn-ink">{item.crop || "(작물명 없음)"}</span>
                        <span className="text-autumn-secondary">│</span>
                        <span className="text-autumn-body">{item.seed_owner || "-"}</span>
                        <span className="text-autumn-secondary">│</span>
                        <span className="text-autumn-body">{trayDisplay}</span>
                        <span className="text-autumn-secondary">│</span>
                        <span className="font-mono text-amber-700">{item.quantity || "-"}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            )}
          </div>

          {/* 2. 발아실 -> 실내 육묘 */}
          <div className={billboardBase}>
            <button
              type="button"
              onClick={() => toggleBillboard(1)}
              className="flex w-full items-center justify-center gap-1.5 border-b border-emerald-500/50 bg-emerald-100/60 px-3 py-1.5 text-center sm:px-4 sm:py-2"
            >
              <span className="text-sm font-bold tracking-widest text-emerald-800 drop-shadow-none sm:text-lg">
                ▼ 발아실 → 실내 육묘 ▼
              </span>
              <span className="text-[10px] text-emerald-800/80 sm:text-xs">
                {billboardExpanded[1] ? "접기" : "펼치기"}
              </span>
            </button>
            {billboardExpanded[1] && (
            <div className="min-h-[3rem] px-3 py-2 sm:min-h-[4rem] sm:px-4 sm:py-3">
              {billboardError ? <p className="text-center text-xs">조회 실패</p> : billboardsLoading ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">불러오는 중...</p>
              ) : ordersMovedToIndoorToday.length === 0 ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">오늘 실내 육묘로 전환된 작물이 없습니다.</p>
              ) : (
                <ul className="space-y-1.5 sm:space-y-2">
                  {ordersMovedToIndoorToday.map((o) => {
                    const [y, m, d] = (o.sowing_date || "").split("-");
                    const dateLabel = m && d ? `${m}월 ${d}일` : "";
                    return (
                      <li
                        key={o.id}
                        className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-lg bg-autumn-soft/60 px-3 py-2 text-left text-sm text-autumn-ink sm:gap-x-2 sm:gap-y-1 sm:px-4 sm:py-2.5 sm:text-lg"
                      >
                        <span className="text-autumn-body">{dateLabel} 파종</span>
                        <span className="text-autumn-secondary">│</span>
                        <span className="text-autumn-body">{o.customer_name}</span>
                        <span className="text-autumn-secondary">│</span>
                        <span className="font-medium text-autumn-ink">{o.crop_name}</span>
                        <span className="text-autumn-secondary">│</span>
                        <span className="font-mono text-emerald-700">
                          {o.quantity_base}+{o.quantity_extra}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            )}
          </div>

          {/* 3. 오늘의 할 일 */}
          <div className={billboardBase}>
            <div className="flex items-center justify-between border-b border-sky-500/50 bg-sky-100/60 px-3 py-1.5 sm:px-4 sm:py-2">
              <button
                type="button"
                onClick={() => toggleBillboard(2)}
                className="flex flex-1 items-center justify-center gap-1.5"
              >
                <span className="text-sm font-bold tracking-widest text-sky-800 drop-shadow-none sm:text-lg">
                  ▼ 오늘의 할 일 ▼
                </span>
                <span className="text-[10px] text-sky-800/80 sm:text-xs">
                  {billboardExpanded[2] ? "접기" : "펼치기"}
                </span>
              </button>
              {canEditTodos && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); openDailyTodoEdit(todayStr, dailyTodoLines); }}
                  className="rounded-lg bg-sky-700/80 px-2 py-1 text-xs font-medium text-white hover:bg-sky-600 sm:px-3 sm:py-1.5 sm:text-sm"
                >
                  편집
                </button>
              )}
            </div>
            {billboardExpanded[2] && (
            <div className="min-h-[3rem] px-3 py-2 sm:min-h-[4rem] sm:px-4 sm:py-3">
              {billboardError ? <p className="text-center text-xs">조회 실패</p> : billboardsLoading ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">불러오는 중...</p>
              ) : dailyTodoLines.length === 0 ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">
                  {canEditTodos ? "편집 버튼으로 할 일을 추가해 보세요." : "등록된 할 일이 없습니다."}
                </p>
              ) : (
                <ul className="space-y-1 sm:space-y-1.5">
                  {dailyTodoLines.map((item, i) => (
                    <li key={i} className="rounded-lg bg-autumn-soft/60 px-2.5 py-1.5 sm:px-3 sm:py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!canEditTodos} onClick={() => setDailyTodoCompleteIndex((prev) => (prev?.panel === "today" && prev?.index === i ? null : { panel: "today", index: i }))}
                          className={`min-w-0 flex-1 text-left text-sm text-autumn-ink sm:text-base ${item.completed ? "line-through opacity-75" : ""}`}
                        >
                          {item.text}
                        </button>
                        {dailyTodoCompleteIndex?.panel === "today" && dailyTodoCompleteIndex?.index === i && canEditTodos && !item.completed && (
                          <button
                            type="button"
                            onClick={() => void setTodoItemCompleted("today", i)}
                            className="shrink-0 rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 sm:py-1.5 sm:text-sm"
                          >
                            완료
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            )}
          </div>

          {/* 4. 내일의 할 일 */}
          <div className={billboardBase}>
            <div className="flex items-center justify-between border-b border-violet-500/50 bg-violet-100/60 px-3 py-1.5 sm:px-4 sm:py-2">
              <button
                type="button"
                onClick={() => toggleBillboard(3)}
                className="flex flex-1 items-center justify-center gap-1.5"
              >
                <span className="text-sm font-bold tracking-widest text-violet-800 drop-shadow-none sm:text-lg">
                  ▼ 내일의 할 일 ▼
                </span>
                <span className="text-[10px] text-violet-800/80 sm:text-xs">
                  {billboardExpanded[3] ? "접기" : "펼치기"}
                </span>
              </button>
              {canEditTodos && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); openDailyTodoEdit(tomorrowStr, dailyTodoLinesTomorrow); }}
                  className="rounded-lg bg-violet-700/80 px-2 py-1 text-xs font-medium text-white hover:bg-violet-600 sm:px-3 sm:py-1.5 sm:text-sm"
                >
                  편집
                </button>
              )}
            </div>
            {billboardExpanded[3] && (
            <div className="min-h-[3rem] px-3 py-2 sm:min-h-[4rem] sm:px-4 sm:py-3">
              {billboardError ? <p className="text-center text-xs">조회 실패</p> : billboardsLoading ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">불러오는 중...</p>
              ) : dailyTodoLinesTomorrow.length === 0 ? (
                <p className="text-center text-xs text-autumn-secondary sm:text-sm">
                  {canEditTodos ? "편집 버튼으로 할 일을 추가해 보세요." : "등록된 할 일이 없습니다."}
                </p>
              ) : (
                <ul className="space-y-1 sm:space-y-1.5">
                  {dailyTodoLinesTomorrow.map((item, i) => (
                    <li key={i} className="rounded-lg bg-autumn-soft/60 px-2.5 py-1.5 sm:px-3 sm:py-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!canEditTodos} onClick={() => setDailyTodoCompleteIndex((prev) => (prev?.panel === "tomorrow" && prev?.index === i ? null : { panel: "tomorrow", index: i }))}
                          className={`min-w-0 flex-1 text-left text-sm text-autumn-ink sm:text-base ${item.completed ? "line-through opacity-75" : ""}`}
                        >
                          {item.text}
                        </button>
                        {dailyTodoCompleteIndex?.panel === "tomorrow" && dailyTodoCompleteIndex?.index === i && canEditTodos && !item.completed && (
                          <button
                            type="button"
                            onClick={() => void setTodoItemCompleted("tomorrow", i)}
                            className="shrink-0 rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 sm:py-1.5 sm:text-sm"
                          >
                            완료
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            )}
          </div>
        </section>

        {/* 하단: 2열 메뉴. 전광판이 많아도 마지막 메뉴까지 스크롤 가능 */}
        <section className="shrink-0 pb-4 pt-1" style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom, 0px))" }}>
          <div className="grid w-full max-w-3xl mx-auto grid-cols-2 gap-3 sm:gap-4">
            {tiles.map((tile) => {
              const disabled = tile.disabled;
              const content = (
                <div
                  className={`autumn-menu-tile relative flex min-h-[5.5rem] sm:min-h-40 flex-col justify-center overflow-hidden rounded-2xl border border-autumn-border/80 bg-gradient-to-br from-autumn-surface via-autumn-surface to-autumn-canvas px-3 py-3 sm:px-5 sm:py-4 shadow-[0_8px_24px_rgba(90,57,36,0.08)] transition-transform transition-shadow ${
                    disabled
                      ? "opacity-50"
                      : "hover:-translate-y-0.5 hover:shadow-[0_12px_28px_rgba(90,57,36,0.14)]"
                  }`}
                >
                  <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,_rgba(199,138,67,0.14),transparent_65%)] opacity-80" />
                  {tile.key === "plan" && unprocessedPendingCount > 0 && (
                    <span
                      className="absolute right-1.5 top-1.5 flex min-w-[1.1rem] items-center justify-center rounded-full bg-red-600 px-1 py-0.5 text-[0.65rem] font-bold leading-none text-white shadow-md sm:right-2 sm:top-2 sm:min-w-[1.25rem] sm:px-1.5 sm:py-0.5 sm:text-xs"
                      aria-label={`미반영 주문 ${unprocessedPendingCount}건`}
                    >
                      {unprocessedPendingCount > 99 ? "99+" : unprocessedPendingCount}
                    </span>
                  )}
                  <div className="relative flex items-center gap-2 sm:gap-4">
                    <div className="shrink-0 rounded-xl bg-autumn-surface/80 p-2 sm:p-3 shadow-inner [&_svg]:h-8 [&_svg]:w-8 sm:[&_svg]:h-11 sm:[&_svg]:w-11">
                      {tile.icon}
                    </div>
                    <div
                      className={`min-w-0 text-base font-semibold text-autumn-ink/95 leading-tight sm:text-2xl ${
                        tile.key === "plan"
                          ? "whitespace-nowrap tracking-[-0.04em] sm:tracking-[-0.02em]"
                          : "tracking-tight"
                      }`}
                    >
                      {tile.title}
                    </div>
                  </div>
                </div>
              );

              if (disabled && tile.key === "statements") {
                return (
                  <button key={tile.key} type="button" disabled title="준비 중" className="cursor-not-allowed text-left grayscale">
                    {content}
                  </button>
                );
              }
              if (disabled) {
                return (
                  <div key={tile.key} className="cursor-not-allowed">
                    {content}
                  </div>
                );
              }
              return (
                <button
                  key={tile.key}
                  type="button"
                  onClick={() => navigate(tile.to)}
                  className="text-left"
                >
                  {content}
                </button>
              );
            })}
            <AutumnFriends variant="garden" className="autumn-menu-garden" />
          </div>
          {user.role_level === 1 && <button type="button" className="py-2 text-sm text-autumn-secondary underline"
            onClick={async () => {
              const key = PUSH_CONSENT_STORAGE_KEY + "_" + user.id;
              if (localStorage.getItem(key) === "1" && !confirm("현재 기기의 알림 설정을 다시 열까요? 기존 등록은 해제됩니다.")) return;
              try { await disableOrderPush(user.id); navigate("/"); }
              catch { alert("알림 설정을 변경하지 못했습니다."); }
            }}>이 기기의 새 주문 알림 설정</button>}
        </section>
      </main>

      {/* 오늘/내일의 할 일 편집 모달 */}
      <Modal
        open={dailyTodoEditOpen}
        title={dailyTodoEditDate === tomorrowStr ? "내일의 할 일 편집" : "오늘의 할 일 편집"}
        onClose={() => {
            if (dailyTodoSaving) return;
            setDailyTodoSaveError(null);
            setDailyTodoEditOpen(false);
          }}
      >
        <div className="space-y-2">
          {dailyTodoSaveError && (
            <p className="rounded-lg bg-red-100/50 px-3 py-2 text-sm text-red-800">
              {dailyTodoSaveError}
            </p>
          )}
          <p className="text-sm text-autumn-secondary">한 줄씩 입력하세요. 빈 줄은 저장 시 제외됩니다.</p>
          {dailyTodoEditItems.map((item, i) => (
            <div key={i} className="flex gap-2">
              <input
                type="text"
                value={item.text}
                onChange={(e) => {
                  const next = [...dailyTodoEditItems];
                  next[i] = { ...next[i], text: e.target.value };
                  setDailyTodoEditItems(next);
                }}
                className="flex-1 rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink placeholder-autumn-secondary"
                placeholder="할 일 한 줄"
              />
              <button
                type="button"
                onClick={() =>
                  setDailyTodoEditItems(dailyTodoEditItems.filter((_, j) => j !== i))
                }
                className="rounded-lg bg-autumn-muted px-3 py-2 text-autumn-body hover:bg-autumn-hover"
              >
                삭제
              </button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDailyTodoEditItems([...dailyTodoEditItems, { text: "", completed: false }])}
              className="rounded-lg border border-autumn-line bg-autumn-soft px-4 py-2 text-sm text-autumn-ink hover:bg-autumn-muted"
            >
              + 줄 추가
            </button>
            <button
              type="button"
              onClick={() => setDailyTodoEditItems([])}
              disabled={dailyTodoSaving || dailyTodoEditItems.length === 0}
              className="rounded-lg border border-red-300 bg-red-100/50 px-4 py-2 text-sm text-red-800 hover:bg-red-200/80 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              전체삭제
            </button>
            <SecondaryButton onClick={() => !dailyTodoSaving && setDailyTodoEditOpen(false)}>
              취소
            </SecondaryButton>
            <PrimaryButton onClick={() => void saveDailyTodoEdit()} disabled={dailyTodoSaving}>
              {dailyTodoSaving ? "저장 중…" : "저장"}
            </PrimaryButton>
          </div>
        </div>
      </Modal>
    </div>
  );
}
