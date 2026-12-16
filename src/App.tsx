import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { AutumnFriends } from "./components/AutumnFriends";
import { createPortal } from "react-dom";
import { Routes, Route, Navigate, useNavigate, Link, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { isSupabaseConfigured, supabase } from "./supabaseClient";
import type { Order, SowingPlanItem, UnprocessedOrder, SeedOwner, UserRoleLevel } from "./types";
import { getOrderStage, getOrderIndoorStartDate } from "./types";
import {
  addOrdersFromPlanItems,
  fetchPlanCountsByDate,
  fetchSowingPlanItems,
  fetchUnprocessedOrders,
  fetchUnprocessedPendingCount,
  deleteOldSoftDeletedUnprocessedOrders,
  addSowingPlanItem,
  addUnprocessedOrder,
  reflectUnprocessedToPlan,
  unreflectUnprocessedOrder,
  updateSowingPlanItem,
  deleteSowingPlanItem,
  deleteOldSowingPlanItems,
  updateUnprocessedOrder,
  deleteUnprocessedOrder,
} from "./lib/planningApi";
import { DateWheel } from "./components/DateWheel";
import { Modal } from "./components/Modal";
import { PlanOrdererSearch } from "./components/PlanOrdererSearch";
import { getKoreaPlanDate } from "./lib/pendingPlans";
import { TextField, SelectField, PrimaryButton, SecondaryButton } from "./components/ui";
import { fetchDailyTodos, saveDailyTodos, type DailyTodoItem } from "./lib/dailyTodosApi";
import {
  fetchSeasonOrderData,
  setBoardCropName,
  addSeasonOrderItem,
  updateSeasonOrderItem,
  deleteSeasonOrderItem,
  type SeasonOrderItem,
} from "./lib/seasonOrdersApi";
import { ROLE_LABEL, ROLE_LEVELS, canRequestEdits, canWriteOrders, canReflectToPlan, canAddPlanItem, canEditDailyTodos, canExportExcel, canIssueCertificate, canOpenStatementDraft } from "./lib/permissions";
import { fetchPendingApprovalUsers, approveUser, fetchApprovedUsers } from "./lib/approvalApi";
import { savePushSubscription } from "./lib/pushApi";
import { updateMyName } from "./lib/userApi";
import { useTouchScroll } from "./hooks/useTouchScroll";
import { createOrdersExcelBlob } from "./lib/excelExport";
import { createCertificatePdf, ordersToRows, type CertificateInput } from "./lib/certificatePdf";
import { CUSTOMER_PRESETS, EXCLUDED_ORDERERS_FROM_AUTOCOMPLETE, getCustomerPreset, getOrdererForCertificate } from "./lib/certificatePresets";
import { CertificateContent } from "./components/CertificateContent";

const TransactionStatementPage = React.lazy(() => import("./components/TransactionStatementPage").then(module => ({ default: module.TransactionStatementPage })));

const TRAY_OPTIONS = ["200", "406", "72", "128", "포트", "105", "164", "직접입력"];

const PUSH_CONSENT_STORAGE_KEY = "push_consent_lv1";
const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) ?? "";

/** 홈화면에 추가한 앱 아이콘에 배지 숫자 표시 (Web Badging API, iOS 16.4+ / Android Chrome PWA) */
function setAppIconBadge(count: number): void {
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
function PushPermissionGate({
  userId,
  onSuccess,
}: {
  userId: string;
  onSuccess: () => void;
}) {
  const [status, setStatus] = React.useState<"idle" | "asking" | "denied" | "error">("idle");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const requestAndSubscribe = React.useCallback(async () => {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setErrorMessage("이 기기는 푸시 알림을 지원하지 않습니다. 메인메뉴로 이동합니다.");
      setStatus("error");
      return;
    }
    if (!VAPID_PUBLIC_KEY) {
      // VAPID 미설정 시 동의 플래그만 세우고 진입 허용
      try {
        localStorage.setItem(`${PUSH_CONSENT_STORAGE_KEY}_${userId}`, "1");
        onSuccess();
      } catch {
        onSuccess();
      }
      return;
    }
    setStatus("asking");
    setErrorMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setStatus("denied");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      const subscription = sub || (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToArrayBuffer(VAPID_PUBLIC_KEY),
      }));
      await savePushSubscription(userId, subscription);
      localStorage.setItem(`${PUSH_CONSENT_STORAGE_KEY}_${userId}`, "1");
      onSuccess();
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : "알림 등록에 실패했습니다.");
      setStatus("error");
    }
  }, [userId, onSuccess]);

  if (status === "denied") {
    return (
      <div className="autumn-stage flex min-h-screen flex-col items-center justify-center bg-autumn-canvas px-6 text-center text-autumn-ink">
        <AutumnAtmosphere />
        <div className="mb-2 text-2xl font-bold">알림 허용이 필요합니다</div>
        <p className="mb-6 text-sm text-autumn-body">
          주문 및 파종계획에 새 게시글이 등록되면 바로 알려드리려면 알림을 허용해 주세요. Lv1 사용자는 알림을 허용해야 메인메뉴로 이동할 수 있습니다.
        </p>
        <PrimaryButton onClick={() => setStatus("idle")}>다시 요청</PrimaryButton>
      </div>
    );
  }

  if (status === "error" && errorMessage) {
    return (
      <div className="autumn-stage flex min-h-screen flex-col items-center justify-center bg-autumn-canvas px-6 text-center text-autumn-ink">
        <AutumnAtmosphere />
        <div className="mb-2 text-2xl font-bold">알림 설정 실패</div>
        <p className="mb-6 text-sm text-autumn-body">{errorMessage}</p>
        <PrimaryButton onClick={() => { setStatus("idle"); setErrorMessage(null); }}>다시 시도</PrimaryButton>
        <button
          type="button"
          className="mt-3 text-sm text-autumn-secondary underline"
          onClick={() => { localStorage.setItem(`${PUSH_CONSENT_STORAGE_KEY}_${userId}`, "1"); onSuccess(); }}
        >
          알림 없이 메인메뉴로
        </button>
      </div>
    );
  }

  return (
    <div className="autumn-stage flex min-h-screen flex-col items-center justify-center bg-autumn-canvas px-6 text-center text-autumn-ink">
      <AutumnAtmosphere />
      <div className="mb-2 text-2xl font-bold">푸시 알림 허용</div>
      <p className="mb-6 text-sm text-autumn-body">
        주문 및 파종계획에 새로 등록된 게시글이 있을 때 푸시 알림을 받으려면 알림을 허용해 주세요. Lv1 사용자는 앱 사용을 위해 알림 허용이 필요합니다.
      </p>
      <PrimaryButton onClick={requestAndSubscribe} disabled={status === "asking"}>
        {status === "asking" ? "요청 중…" : "알림 허용하고 메인메뉴로"}
      </PrimaryButton>
    </div>
  );
}

/** VAPID 공개키(URL-safe base64)를 Push API용 ArrayBuffer로 변환 */
function urlBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

function isUserRoleLevel(value: number): value is UserRoleLevel {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];

/** 로컬 날짜 기준 YYYY-MM-DD (UTC가 아닌 사용자 시간대) */
function getLocalDateString(d?: Date): string {
  const t = d ?? new Date();
  const y = t.getFullYear();
  const m = String(t.getMonth() + 1).padStart(2, "0");
  const day = String(t.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDateTimeKO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const w = WEEKDAY_KO[d.getDay()];
  const ampm = d.getHours() < 12 ? "오전" : "오후";
  const h = String(d.getHours() % 12 || 12).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${y}년 ${m}월 ${day}일 ${w}요일, ${ampm} ${h}:${min}`;
}

/** Lv0 최고관리자: 닉네임 없을 때 자동으로 '정효조' 설정 */
function Lv0NicknameAutoSet({ onRefresh }: { onRefresh: () => Promise<void> }) {
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await updateMyName("정효조");
        if (!cancelled) await onRefresh();
      } catch {
        if (!cancelled) await onRefresh();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onRefresh]);
  return (
    <div className="autumn-stage flex min-h-screen flex-col items-center justify-center bg-autumn-canvas text-autumn-ink">
      <AutumnAtmosphere />
      <div className="mb-2 text-lg font-semibold">충주 친환경 육묘장</div>
      <div className="text-sm text-autumn-secondary">닉네임 설정 중...</div>
    </div>
  );
}

/** 가입 승인 후 첫 로그인 시 닉네임 설정 (3~8글자 한글) */
function NicknameGate({
  onSuccess,
  onSave,
  onRefresh,
}: {
  onSuccess: () => void;
  onSave: (nickname: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [nickname, setNickname] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const t = nickname.trim();
    if (!/^[가-힣]{3,8}$/.test(t)) {
      setError("닉네임은 3~8글자 한글로 입력해 주세요.");
      return;
    }
    setBusy(true);
    try {
      await onSave(t);
      await onRefresh();
      onSuccess();
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장에 실패했습니다.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="autumn-stage flex min-h-screen flex-col items-center justify-center bg-autumn-canvas px-6 text-autumn-ink">
      <AutumnAtmosphere />
      <div className="mb-2 text-2xl font-bold">닉네임 설정</div>
      <p className="mb-6 text-sm text-autumn-body">
        메인화면에 표시할 닉네임을 3~8글자 한글로 입력해 주세요.
      </p>
      <form onSubmit={handleSubmit} className="flex w-full max-w-xs flex-col gap-3">
        <TextField
          label="닉네임"
          value={nickname}
          onChange={setNickname}
          type="text"
          placeholder="예: 홍길동"
        />
        {error && <div className="text-xs text-red-700">{error}</div>}
        <PrimaryButton type="submit" disabled={busy}>
          {busy ? "저장 중..." : "확인"}
        </PrimaryButton>
      </form>
    </div>
  );
}

function SupabaseSetupPage() {
  return (
    <div className="autumn-stage flex min-h-screen flex-col items-center justify-center bg-autumn-canvas px-6 text-center text-autumn-ink">
      <AutumnAtmosphere />
      <div className="mb-2 text-2xl font-extrabold">충주 친환경 육묘장</div>
      <div className="mb-6 text-sm text-autumn-body">
        Supabase 환경변수가 설정되지 않아 앱을 시작할 수 없습니다.
      </div>
      <div className="w-full max-w-md rounded-2xl border border-autumn-border bg-autumn-surface/80 p-5 text-left text-sm">
        <div className="mb-2 font-semibold">설정 방법</div>
        <ol className="list-decimal space-y-1 pl-5 text-autumn-ink">
          <li>
            <code className="rounded bg-autumn-soft px-1">.env.example</code>을 복사해{" "}
            <code className="rounded bg-autumn-soft px-1">.env</code> 생성
          </li>
          <li>
            <code className="rounded bg-autumn-soft px-1">VITE_SUPABASE_URL</code>,{" "}
            <code className="rounded bg-autumn-soft px-1">VITE_SUPABASE_ANON_KEY</code> 입력
          </li>
          <li>개발 서버 재시작</li>
        </ol>
      </div>
    </div>
  );
}

const LAST_LOGIN_EMAIL_KEY = "last_login_email";

function LoginPage() {
  const { user, isLoading, refresh, signOut, touchActivity } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = React.useState(() => {
    try {
      return localStorage.getItem(LAST_LOGIN_EMAIL_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [password, setPassword] = React.useState("");
  const [mode, setMode] = React.useState<"login" | "register">("login");
  const [pendingMessage, setPendingMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!user?.is_approved) return;
    if (user.role_level === 1 && !localStorage.getItem(`${PUSH_CONSENT_STORAGE_KEY}_${user.id}`)) return;
    if (!user.name?.trim()) return;
    navigate("/menu", { replace: true });
  }, [user, navigate]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (!isSupabaseConfigured) {
        setError("Supabase 설정이 필요합니다. (.env 확인)");
        return;
      }
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (signInError || !data.user) {
        setError("로그인에 실패했습니다. 아이디/비밀번호를 확인해주세요.");
        return;
      }
      try {
        localStorage.setItem(LAST_LOGIN_EMAIL_KEY, email.trim());
      } catch {
        // ignore
      }
      touchActivity();
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const idTrimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(idTrimmed)) {
      setError("이메일 형식으로 입력해 주세요. (예: name@example.com)");
      return;
    }
    if (password.length < 4 || password.length > 16) {
      setError("비밀번호는 4~16자로 입력해 주세요.");
      return;
    }
    setBusy(true);
    try {
      if (!isSupabaseConfigured) {
        setError("Supabase 설정이 필요합니다. (.env 확인)");
        return;
      }
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: idTrimmed,
        password,
      });
      if (signUpError || !data.user) {
        setError("가입 신청에 실패했습니다. 잠시 후 다시 시도해주세요.");
        return;
      }
      setPendingMessage("가입 신청이 완료되었습니다. 관리자 승인 후 로그인할 수 있습니다.");
    } finally {
      setBusy(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-autumn-canvas text-autumn-ink">
        <div className="mb-4 text-lg font-semibold">충주 친환경 육묘장</div>
        <div className="text-sm text-autumn-secondary">로딩 중...</div>
      </div>
    );
  }

  if (pendingMessage && !user?.is_approved) {
    return (
      <div className="autumn-stage flex h-screen flex-col items-center justify-center bg-autumn-canvas px-6 text-center text-autumn-ink">
        <AutumnAtmosphere />
        <div className="mb-2 text-2xl font-bold">가입 신청 완료</div>
        <p className="mb-6 text-sm text-autumn-body">{pendingMessage}</p>
        <PrimaryButton
          onClick={() => {
            void signOut();
            setMode("login");
            setPendingMessage(null);
          }}
        >
          로그인 화면으로
        </PrimaryButton>
      </div>
    );
  }

  if (user && !user.is_approved) {
    return (
      <div className="autumn-stage flex h-screen flex-col items-center justify-center bg-autumn-canvas px-6 text-center text-autumn-ink">
        <AutumnAtmosphere />
        <div className="mb-2 text-2xl font-bold">승인 대기 중</div>
        <p className="mb-6 text-sm text-autumn-body">
          관리자 승인 후 로그인할 수 있습니다. 최고관리자에게 문의하세요.
        </p>
        <PrimaryButton onClick={() => void signOut()}>
          로그아웃
        </PrimaryButton>
      </div>
    );
  }

  if (user && user.is_approved && user.role_level === 1 && !localStorage.getItem(`${PUSH_CONSENT_STORAGE_KEY}_${user.id}`)) {
    return (
      <PushPermissionGate
        userId={user.id}
        onSuccess={async () => {
          await refresh();
        }}
      />
    );
  }

  if (user && user.is_approved && (user.role_level !== 1 || localStorage.getItem(`${PUSH_CONSENT_STORAGE_KEY}_${user.id}`)) && !user.name?.trim()) {
    if (user.role_level === 0) {
      return <Lv0NicknameAutoSet onRefresh={refresh} />;
    }
    return (
      <NicknameGate
        onSuccess={() => navigate("/menu", { replace: true })}
        onSave={updateMyName}
        onRefresh={refresh}
      />
    );
  }

  return (
    <div className="autumn-stage autumn-shell flex min-h-screen flex-col bg-autumn-canvas px-4 py-6 text-autumn-ink sm:px-6 sm:py-10 autumn-welcome">
      <AutumnAtmosphere />
      <div className="mb-6 sm:mb-10">
        <div className="text-2xl font-extrabold tracking-tight sm:text-3xl">충주 친환경 육묘장</div>
        <div className="mt-1 text-sm text-autumn-secondary">사내 전용 파종·출하 관리</div>
      </div>

      <div className="mx-auto w-full max-w-md rounded-2xl border border-autumn-border bg-autumn-surface/80 p-4 shadow-xl shadow-autumn-shadow/10 sm:p-6">
        <div className="mb-4 flex gap-2 text-sm">
          <button
            type="button"
            onClick={() => setMode("login")}
            className={`flex-1 rounded-xl px-3 py-2 font-semibold ${
              mode === "login"
                ? "bg-brand text-white"
                : "bg-autumn-soft text-autumn-body hover:bg-autumn-muted"
            }`}
          >
            로그인
          </button>
          <button
            type="button"
            onClick={() => setMode("register")}
            className={`flex-1 rounded-xl px-3 py-2 font-semibold ${
              mode === "register"
                ? "bg-brand text-white"
                : "bg-autumn-soft text-autumn-body hover:bg-autumn-muted"
            }`}
          >
            직원인증 및 등록
          </button>
        </div>

        <form
          className="flex flex-col gap-3"
          onSubmit={mode === "login" ? handleLogin : handleRegister}
        >
          <TextField
            label="이메일"
            value={email}
            onChange={setEmail}
            type="email"
            placeholder={mode === "login" ? "이메일 주소" : "예: name@example.com"}
            inputClassName={mode === "login" ? "placeholder-opacity-50" : undefined}
            autoComplete={mode === "login" ? "username" : "off"}
          />
          <TextField
            label="비밀번호"
            value={password}
            onChange={setPassword}
            type="password"
            placeholder={mode === "register" ? "4~16자" : ""}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
          />

          {error && <div className="text-xs text-red-700">{error}</div>}

          <PrimaryButton type="submit" disabled={busy}>
            {mode === "login" ? "로그인" : "가입 신청"}
          </PrimaryButton>

          {mode === "register" && (
            <p className="mt-1 text-xs text-autumn-secondary">
              이메일 형식으로 가입해 주세요. 가입 신청 후 관리자 승인 시 로그인할 수 있습니다.
            </p>
          )}
        </form>
      </div>
    </div>
  );
}

function useOrders() {
  const [orders, setOrders] = React.useState<Order[]>([]);
  const [loading, setLoading] = React.useState(false);

  const load = React.useCallback(async () => {
    if (!isSupabaseConfigured) {
      setOrders([]);
      return;
    }
    setLoading(true);
    try {
      const { data } = await supabase
        .from("orders")
        .select("*")
        .order("sowing_date", { ascending: false });
      setOrders((data as Order[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  return { orders, loading, reload: load, setOrders };
}

type OrderFormState = {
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

function DashboardPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { orders, loading, reload, setOrders } = useOrders();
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
      const blob = await createOrdersExcelBlob(orders, exportYearToUse);
      setExportBlob(blob);
      setExportYearModalOpen(false);
      setExportConfirmModalOpen(true);
    } catch (e) {
      console.error("Excel export error:", e);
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
    if (!user) return;
    setFormBusy(true);
    try {
      const payload = {
        customer_name: formState.customer_name,
        crop_name: formState.crop_name,
        seed_owner: formState.seed_owner,
        sowing_date: formState.sowing_date,
        shipping_date: formState.shipping_date || null,
        tray_type: trayValue,
        quantity_base: Number(formState.quantity_base || "0"),
        quantity_extra: Number(String(formState.quantity_extra || "0").replace(",", ".")) || 0,
        shipping_quantity: formState.shipping_quantity
          ? Number(formState.shipping_quantity)
          : null,
        note: formState.note || null,
        created_by: user.id,
      };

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
        const { data, error } = await supabase
          .from("orders")
          .update(payload)
          .eq("id", formState.id)
          .select()
          .single();
        if (error) throw error;
        if (data) {
          setOrders((prev) => prev.map((o) => (o.id === data.id ? (data as Order) : o)));
        }
      } else {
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
      const msg = e instanceof Error ? e.message : "저장에 실패했습니다.";
      alert(msg + "\n\n소수점 저장이 안 되면 Supabase에서 supabase-orders-allow-decimal.sql 을 실행해 주세요.");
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
    setShippingOnlyBusy(true);
    try {
      const { data, error } = await supabase
        .from("orders")
        .update({
          shipping_date: shippingOnlyDate || null,
          shipping_quantity: shippingOnlyQty ? Number(shippingOnlyQty) : null,
        })
        .eq("id", shippingOnlyOrder.id)
        .select()
        .single();
      if (error) throw error;
      if (data) {
        setOrders((prev) => prev.map((o) => (o.id === data.id ? (data as Order) : o)));
      }
      setShippingOnlyOrder(null);
    } catch {
      alert("출하 정보 저장에 실패했습니다. 네트워크 연결과 권한을 확인해 주세요.");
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
      const { error } = await supabase
        .from("orders")
        .update({ outdoor_hardening: true, outdoor_hardening_at: todayStr })
        .eq("id", orderId);
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, outdoor_hardening: true, outdoor_hardening_at: todayStr } : o,
        ),
      );
      setOutdoorConfirmOrder(null);
      setPopupOrder(null);
    } catch {
      setOutdoorConfirmOrder(null);
      alert("야외 경화 저장에 실패했습니다. Supabase SQL 에디터에서 supabase-orders-outdoor-hardening.sql 을 실행했는지 확인해 주세요.");
    } finally {
      setOutdoorConfirmBusy(false);
    }
  };

  const handleCancelShipping = async () => {
    if (!shippingCancelConfirmOrder || !user) return;
    setShippingCancelConfirmBusy(true);
    const orderId = shippingCancelConfirmOrder.id;
    try {
      const { error } = await supabase
        .from("orders")
        .update({ shipping_date: null, shipping_quantity: null })
        .eq("id", orderId);
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, shipping_date: null, shipping_quantity: null } : o,
        ),
      );
      setShippingCancelConfirmOrder(null);
      setPopupOrder(null);
    } catch {
      setShippingCancelConfirmOrder(null);
      alert("출하 취소에 실패했습니다.");
    } finally {
      setShippingCancelConfirmBusy(false);
    }
  };

  const handleCancelOutdoorHardening = async () => {
    if (!outdoorCancelConfirmOrder || !user) return;
    setOutdoorCancelConfirmBusy(true);
    const orderId = outdoorCancelConfirmOrder.id;
    try {
      const { error } = await supabase
        .from("orders")
        .update({ outdoor_hardening: false, outdoor_hardening_at: null })
        .eq("id", orderId);
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, outdoor_hardening: false, outdoor_hardening_at: null } : o,
        ),
      );
      setOutdoorCancelConfirmOrder(null);
      setPopupOrder(null);
    } catch {
      setOutdoorCancelConfirmOrder(null);
      alert("야외경화 취소 저장에 실패했습니다.");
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
      const { error } = await supabase
        .from("orders")
        .update({ outdoor_hardening: true, outdoor_hardening_at: newDateStr })
        .eq("id", orderId);
      if (error) throw error;
      setOrders((prev) =>
        prev.map((o) =>
          o.id === orderId ? { ...o, outdoor_hardening: true, outdoor_hardening_at: newDateStr } : o,
        ),
      );
      setOutdoorDayEditOrder(null);
      setOutdoorDayEditValue("");
    } catch {
      alert("야외경화 일차 수정에 실패했습니다.");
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
        .eq("id", deleteConfirmOrder.id)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        throw new Error("삭제할 수 없습니다. 권한(RLS) 설정을 확인해 주세요.");
      }
      setOrders((prev) => prev.filter((o) => o.id !== deleteConfirmOrder.id));
      setDeleteConfirmOrder(null);
      setPopupOrder(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "삭제에 실패했습니다.";
      setDeleteOrderError(msg);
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
              {!loading && displayOrders.length === 0 && (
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
                          Number(formState.quantity_base || "0") +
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

function MainMenuPage() {
  const { user, signOut, refresh } = useAuth();
  const navigate = useNavigate();
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  React.useEffect(() => {
    if (user?.role_level === 0 && !user.name?.trim()) {
      updateMyName("정효조").then(() => refresh()).catch(() => refresh());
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
          fetchSowingPlanItems(todayStr, todayStr),
          supabase.from("orders").select("*"),
          fetchDailyTodos(todayStr).catch(() => []),
          fetchDailyTodos(tomorrowStr).catch(() => []),
          fetchUnprocessedPendingCount().catch(() => 0),
        ]);
        if (cancelled) return;
        setTodayPlanItems(planRes ?? []);
        setOrdersAll((ordersRes.data as Order[]) ?? []);
        const todayItems = Array.isArray(todosTodayRes) ? todosTodayRes : [];
        const tomorrowItems = Array.isArray(todosTomorrowRes) ? todosTomorrowRes : [];
        const dateRolledOver = lastTodoDateRef.current !== undefined && lastTodoDateRef.current !== todayStr;
        if (dateRolledOver && todayItems.some((item) => item.completed) && user?.id) {
          const todayFiltered = todayItems.filter((item) => !item.completed);
          try {
            await saveDailyTodos(todayStr, todayFiltered, user.id);
          } catch {
            // ignore rollover save error
          }
          setDailyTodoLines(todayFiltered);
        } else {
          setDailyTodoLines(todayItems);
        }
        setDailyTodoLinesTomorrow(tomorrowItems);
        lastTodoDateRef.current = todayStr;
        const count = typeof pendingCount === "number" ? pendingCount : 0;
        setUnprocessedPendingCount(count);
        setAppIconBadge(count);
      } finally {
        if (!cancelled) setBillboardsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [todayStr, tomorrowStr, user?.id]);

  const ordersMovedToIndoorToday = React.useMemo(() => {
    return ordersAll.filter((o) => getOrderIndoorStartDate(o) === todayStr);
  }, [ordersAll, todayStr]);

  const canEditTodos = canEditDailyTodos(user);

  const openDailyTodoEdit = (date: string, items: DailyTodoItem[]) => {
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
      await saveDailyTodos(dailyTodoEditDate, saved, user.id);
      if (dailyTodoEditDate === todayStr) {
        setDailyTodoLines(saved);
      } else {
        setDailyTodoLinesTomorrow(saved);
      }
      setDailyTodoEditOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "저장에 실패했습니다.";
      setDailyTodoSaveError(msg);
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
      await saveDailyTodos(date, next, user.id);
      if (panel === "today") setDailyTodoLines(next);
      else setDailyTodoLinesTomorrow(next);
      setDailyTodoCompleteIndex(null);
    } catch {
      // ignore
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
              {billboardsLoading ? (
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
              {billboardsLoading ? (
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
              {billboardsLoading ? (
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
                          onClick={() => setDailyTodoCompleteIndex((prev) => (prev?.panel === "today" && prev?.index === i ? null : { panel: "today", index: i }))}
                          className={`min-w-0 flex-1 text-left text-sm text-autumn-ink sm:text-base ${item.completed ? "line-through opacity-75" : ""}`}
                        >
                          {item.text}
                        </button>
                        {dailyTodoCompleteIndex?.panel === "today" && dailyTodoCompleteIndex?.index === i && !item.completed && (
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
              {billboardsLoading ? (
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
                          onClick={() => setDailyTodoCompleteIndex((prev) => (prev?.panel === "tomorrow" && prev?.index === i ? null : { panel: "tomorrow", index: i }))}
                          className={`min-w-0 flex-1 text-left text-sm text-autumn-ink sm:text-base ${item.completed ? "line-through opacity-75" : ""}`}
                        >
                          {item.text}
                        </button>
                        {dailyTodoCompleteIndex?.panel === "tomorrow" && dailyTodoCompleteIndex?.index === i && !item.completed && (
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
function planQuantityDisplay(base: string, extra: string): string {
  const b = base.trim();
  const e = extra.trim();
  return e ? `${b || "-"}+${e}` : (b || "-");
}
function planQuantityParse(quantity: string): { base: string; extra: string } {
  const i = quantity.indexOf("+");
  if (i >= 0)
    return { base: quantity.slice(0, i).trim(), extra: quantity.slice(i + 1).trim() };
  return { base: quantity.trim(), extra: "" };
}
/** 기본판과 추가판은 각각 소수 수량으로 유지합니다. */
function planQuantityToParts(quantity: string): { base: number; extra: number } {
  const { base, extra } = planQuantityParse(quantity || "");
  return {
    base: parseFloat(base.replace(",", ".")) || 0,
    extra: parseFloat(extra.replace(",", ".")) || 0,
  };
}

/** 0.1 + 0.2 같은 부동소수점 표시 오차만 입력 소수 자릿수 기준으로 정리합니다. */
function addPlanQuantity(current: number, next: number): number {
  const decimalPlaces = (value: number) => {
    const [coefficient, exponent = "0"] = String(value).toLowerCase().split("e");
    return Math.max(0, (coefficient.split(".")[1]?.length ?? 0) - Number(exponent));
  };
  const precision = Math.max(decimalPlaces(current), decimalPlaces(next));
  const sum = current + next;
  return precision <= 100 ? Number(sum.toFixed(precision)) : sum;
}

const UNPROCESSED_PAGE_SIZE = 10;
const UNPROCESSED_MAX_PAGES = 10;
const MAX_UNPROCESSED = UNPROCESSED_PAGE_SIZE * UNPROCESSED_MAX_PAGES; // 200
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
  if (order.deleted_at) return false;
  if (order.created_by === user.id) return true;
  const authorLevel = order.created_by_role_level ?? 3;
  return user.role_level < authorLevel; // 숫자 작을수록 상위 등급
}

const SEASON_ORDER_BOARD_COUNT = 5;

function parseQuantityToNumber(q: string): number {
  const s = String(q || "").replace(",", ".");
  const m = s.match(/-?\d+(\.\d+)?/);
  const n = m ? parseFloat(m[0]) : NaN;
  return Number.isNaN(n) ? 0 : n;
}

function formatQty(n: number): string {
  if (!Number.isFinite(n)) return "0";
  if (Number.isInteger(n)) return String(n);
  // 소수는 최대 2자리까지만 (0.5 / 1.25 등)
  return String(parseFloat(n.toFixed(2)));
}

/** 연락처: 숫자만 or 하이픈 포함 입력 → 000-0000-0000 형식 표시 */
function formatContactDisplay(contact: string): string {
  const digits = String(contact || "").replace(/\D/g, "");
  if (digits.length === 0) return "-";
  if (digits.length >= 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7, 11)}`;
  if (digits.length >= 7) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length >= 4) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  return digits;
}

function SeasonOrdersPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  const [data, setData] = React.useState<{ boards: Record<number, string>; items: SeasonOrderItem[] }>({ boards: {}, items: [] });
  const [cropNameBoardIndex, setCropNameBoardIndex] = React.useState<number | null>(null);
  const [cropNameInput, setCropNameInput] = React.useState("");
  const [addBoardIndex, setAddBoardIndex] = React.useState<number | null>(null);
  const [addForm, setAddForm] = React.useState({
    orderer: "",
    variety: "",
    quantity: "",
    quantity_unit: "판" as "판" | "포기",
    contact: "",
  });
  const [editItem, setEditItem] = React.useState<SeasonOrderItem | null>(null);
  const [editForm, setEditForm] = React.useState({ orderer: "", variety: "", quantity: "", quantity_unit: "판" as "판" | "포기", contact: "", note: "", sold: false });

  const [sortKey, setSortKey] = React.useState<"variety" | "orderer">("variety");
  const [ordererFilter, setOrdererFilter] = React.useState("");

  const varietyOptions = React.useMemo(() => {
    const set = new Set<string>();
    for (const it of data.items) {
      const v = (it.variety || "").trim();
      if (v) set.add(v);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [data.items]);

  const [varietySuggestOpen, setVarietySuggestOpen] = React.useState(false);

  const loadSequence = React.useRef(0);
  const [seasonLoadError, setSeasonLoadError] = React.useState(false);
  const loadData = React.useCallback(async () => {
    const request = ++loadSequence.current;
    try {
      const next = await fetchSeasonOrderData();
      if (request !== loadSequence.current) return;
      setData(next);
      setSeasonLoadError(false);
    } catch {
      if (request === loadSequence.current) setSeasonLoadError(true);
    }
  }, []);

  React.useEffect(() => {
    if (!user?.id) return;
    // 공용 보드가 비어 있는 것도 정상이다. 과거 기기 자료를 다시 올리지 않는다.
    void loadData();
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadData();
    };
    let lastDate = getKoreaPlanDate();
    const checkDate = window.setInterval(() => {
      const date = getKoreaPlanDate();
      if (date === lastDate) return;
      lastDate = date;
      onVisible();
    }, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      loadSequence.current++;
      window.clearInterval(checkDate);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user?.id, loadData]);

  const handleCropNameOpen = (boardIndex: number) => {
    setCropNameBoardIndex(boardIndex);
    setCropNameInput(data.boards[boardIndex] ?? "");
  };

  const [savingCropName, setSavingCropName] = React.useState(false);
  const handleCropNameSave = async () => {
    if (cropNameBoardIndex === null || savingCropName) return;
    setSavingCropName(true);
    try {
      await setBoardCropName(cropNameBoardIndex, cropNameInput, user?.id);
      setCropNameBoardIndex(null);
      await loadData();
    } catch {
      alert("작물명을 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setSavingCropName(false);
    }
  };

  const handleAddOpen = (boardIndex: number) => {
    setAddBoardIndex(boardIndex);
    setAddForm({ orderer: "", variety: "", quantity: "", quantity_unit: "판", contact: "" });
    setVarietySuggestOpen(false);
  };

  const handleAddSave = () => {
    if (addBoardIndex === null) return;
    void (async () => {
      await addSeasonOrderItem(
        addBoardIndex,
        addForm.orderer,
        addForm.variety,
        addForm.quantity,
        addForm.quantity_unit,
        addForm.contact,
        user?.id,
      );
      await loadData();
    })();
    setAddBoardIndex(null);
    setVarietySuggestOpen(false);
  };

  const handleEditOpen = (item: SeasonOrderItem) => {
    setEditItem(item);
    setEditForm({
      orderer: item.orderer,
      variety: item.variety,
      quantity: item.quantity,
      quantity_unit: (item.quantity_unit as "판" | "포기") ?? "판",
      contact: item.contact,
      note: item.note ?? "",
      sold: item.sold === true,
    });
  };

  const handleEditSave = () => {
    if (!editItem) return;
    void (async () => {
      await updateSeasonOrderItem(editItem.id, editForm, user?.id);
      await loadData();
    })();
    setEditItem(null);
  };

  const handleDeleteItem = (item: SeasonOrderItem) => {
    if (!window.confirm("이 주문을 삭제하시겠습니까?")) return;
    void (async () => {
      await deleteSeasonOrderItem(item.id);
      await loadData();
    })();
    setEditItem(null);
  };

  const [visibleBoardIndex, setVisibleBoardIndex] = React.useState(0);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const varietyByBoard = React.useMemo(() => {
    const out: Array<Array<{ name: string; label: string }>> = [];
    for (let boardIndex = 0; boardIndex < SEASON_ORDER_BOARD_COUNT; boardIndex++) {
      const items = data.items
        .filter((i) => i.boardIndex === boardIndex)
        .filter((i) => !i.sold)
        .filter((i) => (ordererFilter.trim() ? (i.orderer || "").includes(ordererFilter.trim()) : true));
      const varietyTotals: Record<string, { pan: number; pogi: number }> = {};
      for (const it of items) {
        const v = it.variety || "미지정";
        const qty = parseQuantityToNumber(it.quantity);
        if (!varietyTotals[v]) varietyTotals[v] = { pan: 0, pogi: 0 };
        if (it.quantity_unit === "포기") varietyTotals[v].pogi += qty;
        else varietyTotals[v].pan += qty;
      }
      const entries = Object.entries(varietyTotals)
        .filter(([, t]) => (t.pan || 0) > 0 || (t.pogi || 0) > 0)
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
      out.push(
        entries.map(([name, t]) => {
          const parts: string[] = [];
          if ((t.pan || 0) > 0) parts.push(`${formatQty(t.pan)}판`);
          if ((t.pogi || 0) > 0) parts.push(`${formatQty(t.pogi)}포기`);
          return { name, label: parts.join(", ") };
        }),
      );
    }
    return out;
  }, [data.items, ordererFilter]);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const w = el.clientWidth;
      const index = Math.round(el.scrollLeft / w);
      setVisibleBoardIndex(Math.max(0, Math.min(SEASON_ORDER_BOARD_COUNT - 1, index)));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  if (!user) return <Navigate to="/" replace />;

  return (
    <div
      className="autumn-stage flex flex-col overflow-hidden bg-autumn-canvas text-autumn-ink"
      style={{
        height: "100dvh",
        maxHeight: "100vh",
        minHeight: "-webkit-fill-available",
      }}
    >
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-surface/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-extrabold tracking-tight sm:text-2xl">충주 친환경 육묘장</div>
            <div className="text-xs text-autumn-secondary sm:text-sm">시즌 작물 주문현황</div>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2.5 text-right text-[0.825rem] sm:gap-3 sm:text-[1.1rem]">
            <button type="button" onClick={() => setRoleInfoOpen(true)} className="rounded-full bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5">
              {ROLE_LABEL[user.role_level]}
            </button>
            <button type="button" onClick={() => void signOut()} className="rounded-lg bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5">
              로그아웃
            </button>
            <button type="button" onClick={() => navigate("/menu")} className="rounded-lg bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5">
              메인메뉴
            </button>
          </div>
        </div>
        {seasonLoadError && (
          <div role="alert" className="mt-2 text-sm text-red-800">
            최신 시즌 주문을 불러오지 못했습니다.
            <button type="button" onClick={() => void loadData()} className="ml-2 font-semibold underline">다시 시도</button>
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              value={ordererFilter}
              onChange={(e) => setOrdererFilter(e.target.value)}
              placeholder="주문자 검색"
              className="min-w-0 flex-1 rounded-lg border border-autumn-border bg-autumn-canvas/60 px-3 py-2 text-sm text-autumn-ink placeholder:text-autumn-secondary"
            />
            {ordererFilter.trim() && (
              <button
                type="button"
                onClick={() => setOrdererFilter("")}
                className="shrink-0 rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-lime-950 hover:bg-lime-300"
              >
                전체주문 보기
              </button>
            )}
          </div>
          <div className="flex shrink-0 gap-1.5">
            <button
              type="button"
              onClick={() => setSortKey("orderer")}
              className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                sortKey === "orderer" ? "bg-amber-600 text-white" : "bg-autumn-soft text-autumn-ink hover:bg-autumn-muted"
              }`}
            >
              주문자별
            </button>
            <button
              type="button"
              onClick={() => setSortKey("variety")}
              className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                sortKey === "variety" ? "bg-amber-600 text-white" : "bg-autumn-soft text-autumn-ink hover:bg-autumn-muted"
              }`}
            >
              품종별
            </button>
          </div>
        </div>
      </header>
      <Modal open={roleInfoOpen} title="권한 등급 안내" onClose={() => setRoleInfoOpen(false)}>
        <div className="space-y-2 text-sm text-autumn-ink">
          {ROLE_LEVELS.map((level) => (
            <div key={level}>{ROLE_LABEL[level]}{level === user.role_level && <span className="ml-1 text-amber-700">* 현재 나의 등급입니다.</span>}</div>
          ))}
        </div>
        <p className="mt-4 border-t border-autumn-border pt-3 text-xs text-autumn-secondary">권한에 관해서는 최고관리자에게 문의해 주세요.</p>
      </Modal>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-2 pt-2 pb-2">
        <div
          ref={scrollRef}
          className="flex min-h-0 flex-row overflow-x-auto overflow-y-hidden snap-x snap-mandatory sm:px-1"
          style={{
            WebkitOverflowScrolling: "touch",
            height: "78%",
            minHeight: 0,
          }}
        >
        {Array.from({ length: SEASON_ORDER_BOARD_COUNT }, (_, boardIndex) => {
          const items = data.items
            .filter((i) => i.boardIndex === boardIndex)
            .filter((i) => (ordererFilter.trim() ? (i.orderer || "").includes(ordererFilter.trim()) : true))
            .sort((a, b) => {
              const ka = sortKey === "orderer" ? (a.orderer || "") : (a.variety || "");
              const kb = sortKey === "orderer" ? (b.orderer || "") : (b.variety || "");
              return ka.localeCompare(kb, undefined, { numeric: true }) || (a.variety || "").localeCompare(b.variety || "", undefined, { numeric: true });
            });

          return (
            <div
              key={boardIndex}
              className="grid h-full w-[calc(100vw-1rem)] min-w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] flex-shrink-0 snap-start overflow-hidden rounded-xl border-4 border-autumn-line bg-autumn-soft/40 sm:w-[calc((100vw-2rem)/2)] sm:min-w-[calc((100vw-2rem)/2)] sm:max-w-[calc((100vw-2rem)/2)] lg:w-[calc((100vw-4rem)/3)] lg:min-w-[calc((100vw-4rem)/3)] lg:max-w-[calc((100vw-4rem)/3)]"
              style={{
                boxShadow: "0 4px 6px -1px rgba(0,0,0,0.12), 0 8px 20px -4px rgba(0,0,0,0.14), 0 0 0 1px rgba(0,0,0,0.06) inset",
                gridTemplateRows: "auto 1fr",
                minHeight: 0,
              }}
            >
              <div className="flex min-h-0 shrink-0 items-center justify-between border-b-2 border-autumn-line bg-gradient-to-b from-autumn-sand to-autumn-sand px-3 py-2.5 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.3)] sm:px-3 sm:py-3">
                <button
                  type="button"
                  onClick={() => handleCropNameOpen(boardIndex)}
                  className="flex-1 cursor-pointer select-none text-center text-lg font-bold leading-tight text-autumn-ink drop-shadow-sm sm:text-xl [font-size:clamp(0.75rem,5vw,1.75rem)]"
                >
                  {data.boards[boardIndex] || "작물명을 터치하여 입력"}
                </button>
                <button
                  type="button"
                  onClick={() => handleAddOpen(boardIndex)}
                  className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-brand text-white shadow-md hover:bg-brand-dark sm:h-8 sm:w-8"
                >
                  +
                </button>
              </div>
              <div
                className="min-h-0 overflow-y-auto overflow-x-hidden bg-gradient-to-b from-autumn-surface/95 to-white p-2 sm:p-2"
                style={{
                  boxShadow: "inset 0 2px 8px rgba(0,0,0,0.04)",
                  WebkitOverflowScrolling: "touch",
                }}
              >
                <div className="space-y-1">
                  {items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleEditOpen(item)}
                      className={`flex w-full flex-nowrap items-center gap-x-1 overflow-hidden rounded-lg px-2 py-1.5 text-left sm:rounded-lg ${
                        item.sold
                          ? "bg-autumn-surface/20 text-autumn-secondary opacity-60"
                          : "bg-autumn-soft/40 hover:bg-autumn-soft/60"
                      }`}
                      style={{
                        fontFamily: "'Malgun Gothic', '맑은 고딕', sans-serif",
                        fontSize: "clamp(1.2rem, 4.2vw, 1.62rem)",
                        letterSpacing: "-0.03em",
                      }}
                    >
                      <span className="min-w-0 shrink font-medium text-autumn-ink">{item.orderer || "-"}</span>
                      <span className="shrink-0 text-autumn-secondary">│</span>
                      <span className="min-w-0 shrink font-medium text-autumn-ink">{item.variety || "-"}</span>
                      <span className="shrink-0 text-autumn-secondary">│</span>
                        <span className="min-w-0 shrink font-medium text-autumn-ink">
                          {item.quantity || "-"}{item.quantity_unit === "포기" ? " 포기" : ""}
                        </span>
                          <span className="shrink-0 text-autumn-secondary">│</span>
                          <span className="min-w-0 shrink font-medium text-autumn-ink">{formatContactDisplay(item.contact)}</span>
                          {(item.note ?? "").trim() ? (
                            <span className="ml-1 shrink-0 rounded bg-fuchsia-600/80 px-1 py-0.5 text-[0.7rem] font-bold leading-none text-white">비고</span>
                          ) : null}
                        </button>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
        </div>
        <div
          className="flex min-h-0 shrink-0 items-start justify-center border-t-2 border-autumn-line bg-gradient-to-b from-autumn-soft to-autumn-sand px-3 py-2 text-center font-bold text-autumn-ink shadow-[inset_0_1px_0_0_rgba(255,255,255,0.25)]"
          style={{ fontSize: "clamp(0.9rem, 3.5vw, 1.1rem)", height: "23%", minHeight: "5rem" }}
        >
          {varietyByBoard[visibleBoardIndex]?.length ? (
            <div className="flex w-full flex-wrap justify-center gap-x-3 gap-y-1 overflow-hidden leading-tight">
              {varietyByBoard[visibleBoardIndex].map((x) => (
                <span key={x.name} className="whitespace-nowrap">
                  {x.name} : {x.label}
                </span>
              ))}
            </div>
          ) : (
            "품종별 수량 합계"
          )}
        </div>
      </main>

      <Modal
        open={cropNameBoardIndex !== null}
        title="작물명 입력"
        onClose={() => { if (!savingCropName) setCropNameBoardIndex(null); }}
      >
        <p className="mb-3 text-sm text-autumn-secondary">작물명을 입력하세요</p>
        <input
          type="text"
          value={cropNameInput}
          onChange={(e) => setCropNameInput(e.target.value)}
          placeholder="작물명"
          className="mb-4 w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink placeholder-autumn-secondary"
          autoFocus
        />
        <div className="flex justify-end gap-2">
          <SecondaryButton disabled={savingCropName} onClick={() => setCropNameBoardIndex(null)}>취소</SecondaryButton>
          <PrimaryButton disabled={savingCropName} onClick={handleCropNameSave}>저장</PrimaryButton>
        </div>
      </Modal>

      <Modal
        open={addBoardIndex !== null}
        title="주문 추가"
        onClose={() => setAddBoardIndex(null)}
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs text-autumn-secondary">주문자</label>
            <input
              value={addForm.orderer}
              onChange={(e) => setAddForm((p) => ({ ...p, orderer: e.target.value }))}
              className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
              placeholder="주문자"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-autumn-secondary">품종</label>
            <div className="relative">
              <input
                value={addForm.variety}
                onChange={(e) => {
                  const v = e.target.value;
                  setAddForm((p) => ({ ...p, variety: v }));
                  setVarietySuggestOpen(true);
                }}
                onFocus={() => setVarietySuggestOpen(true)}
                onBlur={() => setTimeout(() => setVarietySuggestOpen(false), 120)}
                className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
                placeholder="품종"
                autoComplete="off"
              />
              {varietySuggestOpen && addForm.variety.trim() && (
                <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-40 overflow-auto rounded-lg border border-autumn-border bg-autumn-surface shadow-xl">
                  {varietyOptions
                    .filter((x) => x.includes(addForm.variety.trim()))
                    .slice(0, 8)
                    .map((x) => (
                      <button
                        key={x}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setAddForm((p) => ({ ...p, variety: x }));
                          setVarietySuggestOpen(false);
                        }}
                        className="block w-full px-3 py-2 text-left text-autumn-ink hover:bg-autumn-soft"
                      >
                        {x}
                      </button>
                    ))}
                </div>
              )}
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-autumn-secondary">수량</label>
            <div className="flex items-center gap-2">
              <input
                value={addForm.quantity}
                onChange={(e) => setAddForm((p) => ({ ...p, quantity: e.target.value }))}
                inputMode="decimal"
                className="w-[6.5rem] rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
                placeholder="예: 2.5"
              />
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setAddForm((p) => ({ ...p, quantity_unit: "판" }))}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                    addForm.quantity_unit === "판" ? "bg-amber-600 text-white" : "bg-autumn-muted text-autumn-ink hover:bg-autumn-hover"
                  }`}
                >
                  판
                </button>
                <button
                  type="button"
                  onClick={() => setAddForm((p) => ({ ...p, quantity_unit: "포기" }))}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                    addForm.quantity_unit === "포기" ? "bg-amber-600 text-white" : "bg-autumn-muted text-autumn-ink hover:bg-autumn-hover"
                  }`}
                >
                  포기
                </button>
              </div>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs text-autumn-secondary">연락처</label>
            <input
              value={addForm.contact}
              onChange={(e) => setAddForm((p) => ({ ...p, contact: e.target.value }))}
              className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
              placeholder="연락처"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <SecondaryButton onClick={() => setAddBoardIndex(null)}>취소</SecondaryButton>
            <PrimaryButton onClick={handleAddSave}>등록</PrimaryButton>
          </div>
        </div>
      </Modal>

      <Modal
        open={editItem !== null}
        title="주문 수정/삭제"
        onClose={() => setEditItem(null)}
      >
        {editItem && (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs text-autumn-secondary">주문자</label>
              <input
                value={editForm.orderer}
                onChange={(e) => setEditForm((p) => ({ ...p, orderer: e.target.value }))}
                className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
                placeholder="주문자"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-autumn-secondary">품종</label>
              <input
                value={editForm.variety}
                onChange={(e) => setEditForm((p) => ({ ...p, variety: e.target.value }))}
                className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
                placeholder="품종"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-autumn-secondary">수량</label>
              <div className="flex items-center gap-2">
                <input
                  value={editForm.quantity}
                  onChange={(e) => setEditForm((p) => ({ ...p, quantity: e.target.value }))}
                  inputMode="decimal"
                  className="w-[6.5rem] rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
                  placeholder="예: 2.5"
                />
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setEditForm((p) => ({ ...p, quantity_unit: "판" }))}
                    className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                      editForm.quantity_unit === "판" ? "bg-amber-600 text-white" : "bg-autumn-muted text-autumn-ink hover:bg-autumn-hover"
                    }`}
                  >
                    판
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditForm((p) => ({ ...p, quantity_unit: "포기" }))}
                    className={`rounded-lg px-3 py-2 text-sm font-semibold ${
                      editForm.quantity_unit === "포기" ? "bg-amber-600 text-white" : "bg-autumn-muted text-autumn-ink hover:bg-autumn-hover"
                    }`}
                  >
                    포기
                  </button>
                </div>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs text-autumn-secondary">연락처</label>
              <input
                value={editForm.contact}
                onChange={(e) => setEditForm((p) => ({ ...p, contact: e.target.value }))}
                className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
                placeholder="연락처"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-autumn-secondary">비고</label>
              <input
                value={editForm.note}
                onChange={(e) => setEditForm((p) => ({ ...p, note: e.target.value }))}
                className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-autumn-ink"
                placeholder="비고 (터치 후 수정 시에만 입력)"
              />
            </div>
            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => handleDeleteItem(editItem)}
                className="rounded-lg bg-red-100/60 px-4 py-2 text-sm text-red-800 hover:bg-red-200/80"
              >
                삭제
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const next = !editForm.sold;
                    setEditForm((p) => ({ ...p, sold: next }));
                    void (async () => {
                      await updateSeasonOrderItem(editItem.id, { sold: next }, user?.id);
                      await loadData();
                    })();
                  }}
                  className={`rounded-lg px-3 py-2 text-sm font-bold ${
                    editForm.sold
                      ? "bg-autumn-muted text-autumn-ink hover:bg-autumn-hover"
                      : "bg-indigo-600 text-white hover:bg-indigo-500"
                  }`}
                >
                  {editForm.sold ? "판매완료 취소" : "판매완료"}
                </button>
                <SecondaryButton onClick={() => setEditItem(null)}>취소</SecondaryButton>
                <PrimaryButton onClick={handleEditSave}>저장</PrimaryButton>
              </div>
            </div>
          </div>
        )}
      </Modal>

    </div>
  );
}

function PlanningPage() {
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
    setPlanLoading(true);
    try {
      const t = new Date();
      const beforeD = new Date(t);
      beforeD.setDate(beforeD.getDate() - PLAN_DATE_DAYS_AGO);
      const beforeDate = getLocalDateString(beforeD);
      await deleteOldSowingPlanItems(beforeDate);
      const items = await fetchSowingPlanItems(threeDays[0], threeDays[2]);
      setPlanItems(items);
    } catch {
      setPlanItems([]);
    } finally {
      setPlanLoading(false);
    }
  }, [threeDays[0], threeDays[2]]);

  const loadUnprocessed = React.useCallback(async () => {
    if (!isSupabaseConfigured) return;
    setUnprocessedLoading(true);
    try {
      try {
        await deleteOldSoftDeletedUnprocessedOrders();
      } catch {
        // deleted_at 컬럼 미적용 등으로 실패해도 목록 로드는 계속
      }
      const list = await fetchUnprocessedOrders();
      setUnprocessed(list);
    } catch {
      // 기존 목록 유지 (에러 시 빈 목록으로 덮어쓰지 않음)
    } finally {
      setUnprocessedLoading(false);
    }
  }, []);

  const loadCalendarCounts = React.useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const counts = await fetchPlanCountsByDate(calendarYear, calendarMonth);
      setPlanCounts(counts);
    } catch {
      setPlanCounts({});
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
    if (!user || !addPlanOpen) return;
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
    if (!user || !addUnprocessedText.trim()) return;
    setAddUnprocessedError(null);
    setAddUnprocessedBusy(true);
    try {
      const order = await addUnprocessedOrder(
        addUnprocessedText.trim(),
        user.id,
        (user.name || user.email) ?? null,
        user.role_level,
      );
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
          await deleteUnprocessedOrder(o.id);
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
    if (!user || !reflectOrder || !reflectDate) return;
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
        void loadPlan();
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
    } finally {
      setReflectBusy(false);
    }
  };

  const handleEditOrderSubmit = async () => {
    if (!editOrder) return;
    setEditOrderBusy(true);
    try {
      const updated = await updateUnprocessedOrder(editOrder.id, editOrderContent);
      setUnprocessed((prev) => prev.map((o) => (o.id === editOrder.id ? updated : o)));
      setEditOrder(null);
      setEditOrderContent("");
      setPostActionOrder(null);
    } finally {
      setEditOrderBusy(false);
    }
  };

  const handleDeleteOrderConfirm = async () => {
    if (!deleteOrder) return;
    setDeleteOrderBusy(true);
    try {
      await deleteUnprocessedOrder(deleteOrder.id);
      setUnprocessed((prev) => prev.filter((o) => o.id !== deleteOrder.id));
      setDeleteOrder(null);
      setPostActionOrder(null);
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
      void loadPlan();
      setUnreflectOrder(null);
    } finally {
      setUnreflectBusy(false);
    }
  };

  const handlePlanItemSave = async () => {
    if (!planItemPopup) return;
    const newPlanDate = planItemEditForm.plan_date?.trim() || planItemPopup.plan_date;
    if (!newPlanDate) return;
    setPlanItemSaveBusy(true);
    setPlanItemSaveError(null);
    try {
      const quantity = planQuantityDisplay(planItemEditForm.quantity_base, planItemEditForm.quantity_extra);
      const updated = await updateSowingPlanItem(planItemPopup.id, {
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
      setPlanItemSaveBusy(false);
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
      const { sourceUnprocessedId } = await deleteSowingPlanItem(planItemPopup.id);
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
    } finally {
      setPlanItemDeleteBusy(false);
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
            {planLoading ? (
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
                                setReflectPlanToOrdersDate(dateStr);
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
                          className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-brand text-white shadow-md hover:bg-brand-dark sm:h-8 sm:w-8"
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
              onClick={() => setAddUnprocessedOpen(true)}
              className="w-full rounded-xl bg-autumn-muted py-4 text-xl font-bold leading-none text-autumn-ink hover:bg-autumn-hover sm:rounded-2xl sm:py-5 sm:text-[2.5rem]"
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
            {unprocessedLoading ? (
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
        onClose={() => setReflectPlanToOrdersDate(null)}
      >
        <p className="text-autumn-ink">파종 현황에 반영하시겠습니까?</p>
        <div className="mt-4 flex flex-col gap-2">
          <div className="flex gap-2">
            <PrimaryButton
              onClick={async () => {
                if (!reflectPlanToOrdersDate || !user) return;
                setReflectPlanToOrdersBusy(true);
                try {
                  const items = planItems.filter((i) => i.plan_date === reflectPlanToOrdersDate);
                  await addOrdersFromPlanItems(items, user.id);
                  setReflectPlanToOrdersDate(null);
                } catch (e) {
                  alert(e instanceof Error ? e.message : "반영에 실패했습니다.");
                } finally {
                  setReflectPlanToOrdersBusy(false);
                }
              }}
              disabled={reflectPlanToOrdersBusy}
            >
              확인
            </PrimaryButton>
            <SecondaryButton onClick={() => setReflectPlanToOrdersDate(null)}>취소</SecondaryButton>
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
              {calendarDays.map((d, i) =>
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

function CertificatePage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { orders } = useOrders();
  const [now, setNow] = React.useState(() => new Date());
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  const [formOpen, setFormOpen] = React.useState(false);
  const getInitialFormState = React.useCallback(() => {
    const t = new Date();
    const y = t.getFullYear();
    const m = String(t.getMonth() + 1).padStart(2, "0");
    const d = String(t.getDate()).padStart(2, "0");
    const today = `${y}-${m}-${d}`;
    return {
      year: y,
      dateFrom: today,
      dateTo: today,
      customerName: "",
      address: "",
      birthId: "",
      businessNumber: "",
      contact: "",
      cropAll: false,
      selectedCrops: [] as string[],
      issueDate: today,
      addAmountInfo: false,
      cropPrices: {} as Record<string, number>,
    };
  }, []);
  const [form, setForm] = React.useState(getInitialFormState);
  const [issueConfirmOpen, setIssueConfirmOpen] = React.useState(false);
  const [amountPopupOpen, setAmountPopupOpen] = React.useState(false);
  const [amountInputs, setAmountInputs] = React.useState<Record<string, string>>({});
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [issueInProgress, setIssueInProgress] = React.useState(false);
  const [previewCertData, setPreviewCertData] = React.useState<{
    input: CertificateInput;
    rows: ReturnType<typeof ordersToRows>;
  } | null>(null);
  const previewCertRef = React.useRef<HTMLDivElement | null>(null);
  const previewWrapRef = React.useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = React.useState(1);
  const A4_MM = { w: 210, h: 297 };
  const MM_TO_PX = 3.7795275591;
  const [issueDateOpen, setIssueDateOpen] = React.useState(false);
  const [cropDropdownOpen, setCropDropdownOpen] = React.useState(false);
  const cropContainerRef = React.useRef<HTMLDivElement>(null);
  const cropDropdownRef = React.useRef<HTMLDivElement>(null);
  const [stampDataUrl, setStampDataUrl] = React.useState<string>("");

  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  React.useEffect(() => {
    if (!previewOpen || !previewWrapRef.current) return;
    const el = previewWrapRef.current;
    const updateScale = () => {
      if (!el) return;
      const w = el.getBoundingClientRect().width;
      const basePx = A4_MM.w * MM_TO_PX;
      setPreviewScale(w / basePx);
    };
    updateScale();
    const ro = new ResizeObserver(updateScale);
    ro.observe(el);
    return () => ro.disconnect();
  }, [previewOpen, previewCertData]);

  React.useEffect(() => {
    fetch("/stamp.png")
      .then((r) => r.blob())
      .then((blob) => {
        const reader = new FileReader();
        reader.onloadend = () => setStampDataUrl(reader.result as string);
        reader.readAsDataURL(blob);
      })
      .catch(() => {});
  }, []);

  const availableYears = React.useMemo(() => {
    const yrs = new Set(orders.map((o) => (o.sowing_date ?? "").slice(0, 4)).filter(Boolean));
    const arr = Array.from(yrs).map(Number).filter((n) => !isNaN(n)).sort((a, b) => b - a);
    return arr.length ? arr : [new Date().getFullYear()];
  }, [orders]);

  const ordererForFilter = getOrdererForCertificate(form.customerName);

  const filteredOrders = React.useMemo(() => {
    let list = orders.filter((o) => {
      const sd = o.sowing_date ?? "";
      if (!sd.startsWith(String(form.year))) return false;
      if (sd < form.dateFrom || sd > form.dateTo) return false;
      if (form.customerName.trim() && !o.customer_name.includes(ordererForFilter)) return false;
      if (form.cropAll) return true;
      if (form.selectedCrops.length === 0) return true;
      return form.selectedCrops.some((c) => (o.crop_name ?? "").includes(c));
    });
    return list.sort((a, b) => (b.sowing_date ?? "").localeCompare(a.sowing_date ?? ""));
  }, [orders, form.year, form.dateFrom, form.dateTo, form.customerName, form.cropAll, form.selectedCrops, ordererForFilter]);

  const presetNames = React.useMemo(() => Object.keys(CUSTOMER_PRESETS), []);

  const autocompleteCustomers = React.useMemo(() => {
    const fromOrders = orders
      .map((o) => o.customer_name)
      .filter((c): c is string => !!c && typeof c === "string" && !EXCLUDED_ORDERERS_FROM_AUTOCOMPLETE.has(c));
    return Array.from(new Set([...presetNames, ...fromOrders]));
  }, [orders, presetNames]);
  React.useEffect(() => {
    if (!cropDropdownOpen) return;
    const handler = (e: MouseEvent) => {
      const el = cropContainerRef.current;
      if (!el) return;
      const target = e.target as Node;
      if (!el.contains(target)) setCropDropdownOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [cropDropdownOpen]);

  React.useEffect(() => {
    if (cropDropdownOpen && cropDropdownRef.current) {
      requestAnimationFrame(() => {
        cropDropdownRef.current?.scrollIntoView({ behavior: "smooth", block: "end", inline: "nearest" });
      });
    }
  }, [cropDropdownOpen]);

  const autocompleteCrops = React.useMemo(() => {
    const cropOrders = ordererForFilter
      ? orders.filter((o) => {
          const sd = o.sowing_date ?? "";
          if (!sd.startsWith(String(form.year))) return false;
          if (sd < form.dateFrom || sd > form.dateTo) return false;
          return (o.customer_name ?? "").includes(ordererForFilter);
        })
      : orders.filter((o) => {
          const sd = o.sowing_date ?? "";
          return sd.startsWith(String(form.year)) && sd >= form.dateFrom && sd <= form.dateTo;
        });
    return Array.from(new Set(cropOrders.map((o) => o.crop_name).filter((c): c is string => !!c && typeof c === "string")));
  }, [orders, ordererForFilter, form.year, form.dateFrom, form.dateTo]);

  /** 금액 입력 대상: 선택된 기간·주문자·작물 기준 고유 작물명 (일자 무관 1회만) */
  const uniqueCropsForAmount = React.useMemo(() => {
    return Array.from(new Set(filteredOrders.map((o) => o.crop_name).filter((c): c is string => !!c && typeof c === "string"))).sort();
  }, [filteredOrders]);

  const handleBirthIdChange = (v: string) => {
    const digits = v.replace(/\D/g, "").slice(0, 7);
    if (digits.length <= 6) setForm((p) => ({ ...p, birthId: digits }));
    else setForm((p) => ({ ...p, birthId: `${digits.slice(0, 6)}-${digits[6]}` }));
  };

  const handleGenerate = React.useCallback(() => {
    if (!stampDataUrl) return;
    const cropPrices =
      form.addAmountInfo && Object.keys(form.cropPrices).length > 0 ? form.cropPrices : undefined;
    const input: CertificateInput = {
      customerName: form.customerName.trim(),
      address: form.address.trim(),
      birthId: form.businessNumber ? "" : form.birthId,
      businessNumber: form.businessNumber || undefined,
      contact: form.contact.trim(),
      cropName: form.cropAll ? null : (form.selectedCrops.join(", ") || null),
      issueDate: form.issueDate,
      cropPrices,
    };
    const rows = ordersToRows(filteredOrders, cropPrices);
    setPreviewCertData({ input, rows });
    setIssueConfirmOpen(false);
    setFormOpen(false);
    setPreviewOpen(true);
  }, [form, filteredOrders, stampDataUrl]);

  const handleIssueConfirm = () => {
    setIssueConfirmOpen(true);
  };

  const handleIssue = React.useCallback(async () => {
    if (!canIssueCertificate(user)) {
      alert("권한이 없습니다. 최고관리자에게 문의하세요");
      return;
    }
    const el = previewCertRef.current;
    if (!el || !previewCertData || !stampDataUrl) return;
    setIssueInProgress(true);
    try {
      const blob = await createCertificatePdf(el);
      const filename = `${form.year}_${form.customerName.trim()}_육묘확인서.pdf`;
      const file = new File([blob], filename, { type: "application/pdf" });
      setIssueInProgress(false);
      if (typeof navigator !== "undefined" && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: filename, files: [file] });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
      }
      setPreviewOpen(false);
      setPreviewCertData(null);
    } catch (e) {
      setIssueInProgress(false);
      console.error("Certificate PDF error:", e);
    }
  }, [user, previewCertData, stampDataUrl, form.year, form.customerName]);

  if (!user) return <Navigate to="/" replace />;
  return (
    <div className="autumn-stage flex min-h-screen flex-col bg-autumn-canvas text-autumn-ink">
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-surface/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-extrabold tracking-tight sm:text-2xl">충주 친환경 육묘장</div>
            <div className="text-xs text-autumn-secondary sm:text-sm">육묘확인서 발급</div>
          </div>
          <div className="flex flex-shrink-0 items-center gap-2.5 text-right text-[0.825rem] sm:gap-3 sm:text-[1.1rem]">
            <button type="button" onClick={() => setRoleInfoOpen(true)} className="rounded-full bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5">
              {ROLE_LABEL[user.role_level]}
            </button>
            <button type="button" onClick={() => void signOut()} className="rounded-lg bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5">
              로그아웃
            </button>
            <span className="hidden text-autumn-secondary sm:inline">{formatDateTimeKO(now)}</span>
            <button type="button" onClick={() => navigate("/menu")} className="rounded-lg bg-autumn-soft px-2.5 py-2 text-autumn-ink hover:bg-autumn-muted sm:px-3.5 sm:py-2.5">
              메인메뉴
            </button>
          </div>
        </div>
      </header>
      <Modal open={roleInfoOpen} title="권한 등급 안내" onClose={() => setRoleInfoOpen(false)}>
        <div className="space-y-2 text-sm text-autumn-ink">
          {ROLE_LEVELS.map((level) => (
            <div key={level}>{ROLE_LABEL[level]}{level === user.role_level && <span className="ml-1 text-amber-700">* 현재 나의 등급입니다.</span>}</div>
          ))}
        </div>
        <p className="mt-4 border-t border-autumn-border pt-3 text-xs text-autumn-secondary">권한에 관해서는 최고관리자에게 문의해 주세요.</p>
      </Modal>
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-8">
        <button
          type="button"
          onClick={() => setFormOpen(true)}
          className="rounded-xl border-2 border-lime-400/80 bg-lime-400/30 px-6 py-4 text-lg font-bold text-lime-800 shadow-[0_4px_14px_rgba(90,57,36,0.1)] hover:bg-lime-400/50 sm:rounded-2xl sm:px-8 sm:py-5 sm:text-xl"
        >
          육묘확인서 발급
        </button>
        <Link to="/menu" className="mt-6 rounded-xl border border-autumn-border bg-autumn-surface px-4 py-2 text-sm text-autumn-ink hover:bg-autumn-soft">
          메인메뉴로 돌아가기
        </Link>
      </main>

      {createPortal(
        <Modal
          open={formOpen}
          onClose={() => {
            setFormOpen(false);
            setForm(getInitialFormState());
            setCropDropdownOpen(false);
            setAmountPopupOpen(false);
            setAmountInputs({});
          }}
          title="육묘확인서 발급"
          titleSize="lg"
        >
          <div className="relative flex max-h-[70vh] flex-col gap-3 overflow-y-auto sm:gap-4">
            <div>
              <span className="mb-2 block text-sm font-semibold text-autumn-body">1. 기간 설정</span>
              <div className="mb-3 flex w-full gap-2">
                <span className="text-xs text-autumn-secondary">연도</span>
                <select
                  value={form.year}
                  onChange={(e) => setForm((p) => ({ ...p, year: Number(e.target.value) }))}
                  className="flex-1 rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-autumn-ink"
                >
                  {availableYears.map((y) => (
                    <option key={y} value={y}>{y}년</option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <div className="flex-1 min-w-0">
                  <DateWheel label="시작일" value={form.dateFrom} onChange={(v) => setForm((p) => ({ ...p, dateFrom: v }))} size="lg" />
                </div>
                <div className="flex-1 min-w-0">
                  <DateWheel label="종료일" value={form.dateTo} onChange={(v) => setForm((p) => ({ ...p, dateTo: v }))} size="lg" />
                </div>
              </div>
            </div>
            <div>
              <span className="mb-2 block text-sm font-semibold text-autumn-body">2. 고객정보</span>
              <div className="flex flex-col gap-2">
                <div className="relative">
                  <span className="text-xs text-autumn-secondary">성명</span>
                  <input
                    value={form.customerName}
                    onChange={(e) => setForm((p) => ({ ...p, customerName: e.target.value }))}
                    onFocus={(e) => e.target.select?.()}
                    className="mt-0.5 w-full rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-autumn-ink placeholder:text-autumn-secondary placeholder:opacity-50"
                    placeholder="육묘확인서에 실제 발급될 이름 or 법인명 입력"
                    autoComplete="off"
                  />
                  {form.customerName.trim().length >= 1 &&
                    !autocompleteCustomers.includes(form.customerName.trim()) && (
                    <div className="absolute left-0 right-0 top-full z-20 mt-0.5 max-h-40 overflow-auto rounded-lg border border-autumn-border bg-autumn-surface shadow-xl">
                      {autocompleteCustomers
                        .filter((c) => c.includes(form.customerName.trim()))
                        .slice(0, 10)
                        .map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => {
                              const preset = getCustomerPreset(c);
                              if (preset) {
                                setForm((p) => ({
                                  ...p,
                                  customerName: c,
                                  address: preset.address,
                                  birthId: preset.birthId ?? "",
                                  businessNumber: preset.businessNumber ?? "",
                                  contact: preset.contact,
                                }));
                              } else {
                                setForm((p) => ({ ...p, customerName: c }));
                              }
                            }}
                            className="block w-full px-3 py-2 text-left text-autumn-ink hover:bg-autumn-soft"
                          >
                            {c}
                          </button>
                        ))}
                    </div>
                  )}
                </div>
                <TextField label="주소" value={form.address} onChange={(v) => setForm((p) => ({ ...p, address: v }))} size="lg" />
                <div>
                  <span className="text-xs text-autumn-secondary">생년월일 (YYYYMMDD-0******) / 사업자번호 (000-00-00000)</span>
                  <input
                    value={form.businessNumber || form.birthId}
                    onChange={(e) => {
                      const v = e.target.value;
                      if ((v.match(/-/g)?.length ?? 0) >= 2 || (v.includes("-") && v.replace(/\D/g, "").length >= 10)) {
                        setForm((p) => ({ ...p, businessNumber: v, birthId: "" }));
                      } else {
                        handleBirthIdChange(v);
                        setForm((p) => ({ ...p, businessNumber: "" }));
                      }
                    }}
                    className="mt-0.5 w-full rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-autumn-ink"
                    placeholder="000000-0****** 또는 000-00-00000"
                    inputMode="numeric"
                  />
                </div>
                <TextField label="연락처" value={form.contact} onChange={(v) => setForm((p) => ({ ...p, contact: v }))} size="lg" />
              </div>
            </div>
            <div>
              <span className="mb-2 block text-sm font-semibold text-autumn-body">3. 작물정보</span>
              <div ref={cropContainerRef} className="relative">
                <span className="text-xs text-autumn-secondary">품목 (작물 전체 또는 특정 작물 다중 선택)</span>
                <button
                  type="button"
                  onClick={() => setCropDropdownOpen((o) => !o)}
                  className="mt-0.5 w-full cursor-pointer rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-left text-autumn-ink hover:bg-autumn-soft"
                >
                  {form.cropAll ? (
                    "작물 전체"
                  ) : form.selectedCrops.length > 0 ? (
                    form.selectedCrops.join(", ")
                  ) : (
                    <span className="text-autumn-secondary">작물 선택</span>
                  )}
                </button>
                {cropDropdownOpen && (
                  <div ref={cropDropdownRef} className="absolute left-0 right-0 top-full z-30 mt-0.5 w-full min-w-[12rem] rounded-lg border border-autumn-border bg-autumn-surface shadow-xl">
                    <div className="max-h-[calc(40px*5+2px)] overflow-y-auto overscroll-contain">
                      <label className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-autumn-ink hover:bg-autumn-soft">
                        <input
                          type="checkbox"
                          checked={form.cropAll}
                          onChange={(e) => {
                            setForm((p) => ({
                              ...p,
                              cropAll: e.target.checked,
                              selectedCrops: e.target.checked ? [] : p.selectedCrops,
                            }));
                          }}
                          className="h-4 w-4 rounded border-autumn-line bg-autumn-soft text-amber-700"
                        />
                        작물 전체
                      </label>
                      {autocompleteCrops.map((c) => (
                        <label
                          key={c}
                          className="flex cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-autumn-ink hover:bg-autumn-soft"
                        >
                          <input
                            type="checkbox"
                            checked={!form.cropAll && form.selectedCrops.includes(c)}
                            disabled={form.cropAll}
                            onChange={(e) => {
                              if (form.cropAll) return;
                              setForm((p) => ({
                                ...p,
                                selectedCrops: e.target.checked
                                  ? [...p.selectedCrops, c]
                                  : p.selectedCrops.filter((x) => x !== c),
                              }));
                            }}
                            className="h-4 w-4 rounded border-autumn-line bg-autumn-soft text-amber-700 disabled:opacity-50"
                          />
                          {c}
                        </label>
                      ))}
                    </div>
                    <div className="shrink-0 border-t border-autumn-border p-2">
                      <button
                        type="button"
                        onClick={() => setCropDropdownOpen(false)}
                        disabled={!form.cropAll && form.selectedCrops.length === 0}
                        className="w-full rounded-lg bg-amber-600 py-2.5 text-sm font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                      >
                        선택완료
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div>
              <span className="mb-2 block text-sm font-semibold text-autumn-body">4. 발급일자</span>
              <DateWheel
                label="발급일"
                value={form.issueDate}
                onChange={(v) => setForm((p) => ({ ...p, issueDate: v }))}
                size="lg"
                disabled={!form.cropAll && form.selectedCrops.length === 0}
              />
            </div>
            <div>
              <label className="flex cursor-pointer items-center gap-2 text-autumn-ink">
                <input
                  type="checkbox"
                  checked={form.addAmountInfo}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm((p) => (checked ? { ...p, addAmountInfo: true } : { ...p, addAmountInfo: false, cropPrices: {} }));
                    if (checked) {
                      setAmountInputs(
                        uniqueCropsForAmount.reduce(
                          (acc, c) => ({ ...acc, [c]: form.cropPrices[c] ? String(form.cropPrices[c]) : "" }),
                          {},
                        ),
                      );
                      setAmountPopupOpen(true);
                    }
                  }}
                  disabled={!form.cropAll && form.selectedCrops.length === 0}
                  className="h-4 w-4 rounded border-autumn-line bg-autumn-soft text-amber-700 disabled:opacity-50"
                />
                <span className="text-sm font-medium">금액정보 추가하기</span>
              </label>
              {form.addAmountInfo && uniqueCropsForAmount.every((c) => (form.cropPrices[c] ?? 0) > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    setAmountInputs(
                      uniqueCropsForAmount.reduce(
                        (acc, c) => ({ ...acc, [c]: form.cropPrices[c] ? String(form.cropPrices[c]) : "" }),
                        {},
                      ),
                    );
                    setAmountPopupOpen(true);
                  }}
                  className="mt-1 text-xs text-emerald-700 underline hover:text-emerald-700"
                >
                  가격정보 반영완료 (클릭 시 수정)
                </button>
              )}
            </div>
            {amountPopupOpen && (
              <div className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-autumn-overlay/55 p-4">
                <div className="w-full max-w-sm rounded-xl border border-autumn-border bg-autumn-surface p-4 shadow-xl">
                  <p className="mb-3 text-center text-sm font-medium text-autumn-ink">작물 가격을 입력하세요</p>
                  <div className="mb-4 space-y-2">
                    {uniqueCropsForAmount.map((crop) => (
                      <div key={crop} className="flex items-center justify-between gap-2">
                        <span className="shrink-0 text-sm text-autumn-body">{crop}</span>
                        <div className="flex flex-1 items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step={1}
                            value={amountInputs[crop] ?? ""}
                            onChange={(e) => setAmountInputs((p) => ({ ...p, [crop]: e.target.value }))}
                            placeholder="0"
                            className="w-full rounded-lg border border-autumn-line bg-autumn-soft px-3 py-2 text-right text-autumn-ink"
                          />
                          <span className="text-sm text-autumn-secondary">원</span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <SecondaryButton
                      onClick={() => setAmountPopupOpen(false)}
                      className="flex-1"
                    >
                      취소
                    </SecondaryButton>
                    <PrimaryButton
                      onClick={() => {
                        const prices: Record<string, number> = {};
                        for (const c of uniqueCropsForAmount) {
                          const v = Number(amountInputs[c]);
                          if (!Number.isFinite(v) || v < 0) return;
                          prices[c] = Math.round(v);
                        }
                        setForm((p) => ({ ...p, cropPrices: prices }));
                        setAmountPopupOpen(false);
                      }}
                      disabled={uniqueCropsForAmount.some((c) => {
                        const v = Number(amountInputs[c]);
                        return !Number.isFinite(v) || v < 0;
                      })}
                      className="flex-1"
                    >
                      입력완료
                    </PrimaryButton>
                  </div>
                </div>
              </div>
            )}
            <div className="mt-4 flex gap-2">
              <SecondaryButton
                onClick={() => {
                  setFormOpen(false);
                  setForm(getInitialFormState());
                  setCropDropdownOpen(false);
                }}
                size="lg"
              >
                취소
              </SecondaryButton>
              <PrimaryButton
                onClick={() => {
                  const idOk = form.birthId.length >= 8 || (form.businessNumber && form.businessNumber.length >= 10);
                  const ok =
                    form.customerName.trim() &&
                    form.address.trim() &&
                    idOk &&
                    form.contact.trim() &&
                    (form.cropAll || form.selectedCrops.length > 0);
                  if (!ok) return;
                  setIssueConfirmOpen(true);
                }}
                disabled={
                  !form.customerName.trim() ||
                  !form.address.trim() ||
                  (form.birthId.length < 8 && !(form.businessNumber && form.businessNumber.length >= 10)) ||
                  !form.contact.trim() ||
                  (!form.cropAll && form.selectedCrops.length === 0) ||
                  (form.addAmountInfo && uniqueCropsForAmount.some((c) => !(form.cropPrices[c] > 0)))
                }
                size="lg"
              >
                발급
              </PrimaryButton>
            </div>
          </div>
        </Modal>,
        document.body,
      )}

      {createPortal(
        <Modal open={issueConfirmOpen} onClose={() => setIssueConfirmOpen(false)} title="육묘확인서 발급">
          <p className="mb-4 text-base text-autumn-ink">육묘확인서를 발급합니다</p>
          <div className="flex gap-2">
            <SecondaryButton onClick={() => setIssueConfirmOpen(false)} size="lg">취소</SecondaryButton>
            <PrimaryButton
              onClick={handleGenerate}
              disabled={!stampDataUrl}
              size="lg"
            >
              확인
            </PrimaryButton>
          </div>
        </Modal>,
        document.body,
      )}

      {createPortal(
        <Modal open={previewOpen} onClose={() => { setPreviewOpen(false); setPreviewCertData(null); setIssueInProgress(false); }} title="육묘확인서 미리보기" titleSize="lg">
          <div className="relative">
            {issueInProgress && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-autumn-overlay/45">
                <div
                  className="rounded-xl px-6 py-4 text-center font-bold shadow-[0_4px_14px_rgba(90,57,36,0.1)]"
                  style={{
                    backgroundColor: "#fff2ce",
                    border: "3px solid #b78739",
                    color: "#6f4b18",
                    fontSize: "1.125rem",
                  }}
                >
                  발급중입니다, 잠시 기다려주세요
                </div>
              </div>
            )}
            <div className="absolute right-0 top-0 z-10">
              <button
                type="button"
                onClick={handleIssue}
                disabled={issueInProgress}
                className="rounded-xl border-2 border-lime-400/80 bg-lime-400/40 px-5 py-2.5 font-bold text-lime-950 shadow-[0_4px_14px_rgba(90,57,36,0.1)] hover:bg-lime-400/60 disabled:opacity-50"
              >
                발급
              </button>
            </div>
            <div className="flex max-h-[70vh] justify-center overflow-auto pt-12 pb-4">
              {previewCertData && stampDataUrl && (
                <div
                  ref={previewWrapRef}
                  className="relative shrink-0 overflow-hidden bg-autumn-soft p-2"
                  style={{
                    aspectRatio: `${A4_MM.w} / ${A4_MM.h}`,
                    maxHeight: "70vh",
                    width: "100%",
                    maxWidth: `calc(70vh * ${A4_MM.w} / ${A4_MM.h})`,
                  }}
                >
                  <div
                    className="absolute left-0 top-0"
                    style={{
                      transform: `scale(${previewScale})`,
                      transformOrigin: "top left",
                      width: `${A4_MM.w}mm`,
                      minHeight: `${A4_MM.h}mm`,
                    }}
                  >
                    <CertificateContent
                      input={previewCertData.input}
                      rows={previewCertData.rows}
                      stampDataUrl={stampDataUrl}
                      containerRef={previewCertRef}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </Modal>,
        document.body,
      )}
    </div>
  );
}

function AdminPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [now, setNow] = React.useState(() => new Date());
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  React.useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!user) return <Navigate to="/" replace />;
  if (user.role_level !== 0) return <Navigate to="/menu" replace />;

  return (
    <div className="autumn-stage flex min-h-screen flex-col bg-autumn-canvas text-autumn-ink">
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-surface/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-extrabold tracking-tight sm:text-2xl">충주 친환경 육묘장</div>
            <div className="text-xs text-autumn-secondary sm:text-sm">관리자 메뉴</div>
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
      <main className="flex flex-1 flex-col items-center justify-center px-6 py-8">
        <div className="flex flex-col gap-3">
          <Link
            to="/admin/approvals"
            className="rounded-xl border border-autumn-border bg-autumn-surface px-6 py-4 text-center text-autumn-ink hover:bg-autumn-soft"
          >
            가입승인
          </Link>
          <Link
            to="/admin/staff"
            className="rounded-xl border border-autumn-border bg-autumn-surface px-6 py-4 text-center text-autumn-ink hover:bg-autumn-soft"
          >
            직원관리
          </Link>
        </div>
      </main>
    </div>
  );
}

function AdminApprovalsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = React.useState<Awaited<ReturnType<typeof fetchPendingApprovalUsers>>>([]);
  const [loading, setLoading] = React.useState(true);
  const [approvingId, setApprovingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [roleByUserId, setRoleByUserId] = React.useState<Record<string, number>>({});

  const load = React.useCallback(async () => {
    if (!isSupabaseConfigured) {
      setPending([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await fetchPendingApprovalUsers();
      setPending(list);
      setRoleByUserId((prev) => {
        const next = { ...prev };
        list.forEach((u) => {
          if (next[u.id] === undefined) next[u.id] = 3;
        });
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "목록을 불러올 수 없습니다.");
      setPending([]);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleApprove = async (userId: string) => {
    const roleLevel = roleByUserId[userId] ?? 3;
    setError(null);
    setApprovingId(userId);
    try {
      await approveUser(userId, roleLevel);
      setPending((prev) => prev.filter((u) => u.id !== userId));
      setRoleByUserId((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "승인 처리에 실패했습니다.");
    } finally {
      setApprovingId(null);
    }
  };

  if (!user) return <Navigate to="/" replace />;
  if (user.role_level !== 0) return <Navigate to="/menu" replace />;

  return (
    <div className="autumn-stage flex min-h-screen flex-col bg-autumn-canvas text-autumn-ink">
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-surface/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-extrabold tracking-tight sm:text-2xl">충주 친환경 육묘장</div>
            <div className="text-xs text-autumn-secondary sm:text-sm">가입승인</div>
          </div>
          <button
            type="button"
            onClick={() => navigate("/admin")}
            className="flex-shrink-0 rounded-lg bg-autumn-soft px-2 py-1 text-xs text-autumn-ink hover:bg-autumn-muted sm:px-3 sm:py-1.5 sm:text-base"
          >
            관리자 메뉴
          </button>
        </div>
      </header>
      <main className="flex-1 overflow-auto px-4 py-6">
        {error && (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-100/50 px-4 py-2 text-sm text-red-800">
            {error}
          </div>
        )}
        {loading ? (
          <p className="text-center text-autumn-secondary">로딩 중...</p>
        ) : pending.length === 0 ? (
          <p className="text-center text-autumn-secondary">승인 대기 중인 가입 요청이 없습니다.</p>
        ) : (
          <>
            <p className="mb-3 text-xs text-autumn-secondary">
              각 사용자에 대해 부여할 등급을 선택한 뒤 승인하세요. Lv1으로 승인된 사용자는 다음 로그인 시 푸시 알림 허용 안내를 받습니다.
            </p>
            <ul className="space-y-3">
            {pending.map((u) => (
              <li
                key={u.id}
                className="flex flex-col gap-3 rounded-xl border border-autumn-border bg-autumn-surface/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0 shrink-0">
                  <div className="truncate font-medium text-autumn-ink" title={u.email || u.name || ""}>
                    {u.email || u.name || "(이메일/이름 없음)"}
                  </div>
                  {u.email && u.name && (
                    <div className="mt-0.5 truncate text-xs text-autumn-secondary" title={`${u.email} · ${u.name}`}>
                      {u.email} · {u.name}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-autumn-border pt-3 sm:border-t-0 sm:pt-0">
                  <span className="text-xs text-autumn-secondary">등급:</span>
                  <select
                    value={roleByUserId[u.id] ?? 3}
                    onChange={(e) =>
                      setRoleByUserId((prev) => ({ ...prev, [u.id]: Number(e.target.value) }))
                    }
                    disabled={approvingId !== null}
                    className="min-w-[10rem] rounded-lg border border-autumn-line bg-autumn-soft px-2 py-1.5 text-sm text-autumn-ink focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand disabled:opacity-50"
                  >
                    {ROLE_LEVELS.map((lv) => (
                      <option key={lv} value={lv}>
                        {ROLE_LABEL[lv]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={approvingId !== null}
                    onClick={() => void handleApprove(u.id)}
                    className="shrink-0 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {approvingId === u.id ? "처리 중..." : "승인"}
                  </button>
                </div>
              </li>
            ))}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}

function AdminStaffPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [list, setList] = React.useState<Awaited<ReturnType<typeof fetchApprovedUsers>>>([]);
  const [loading, setLoading] = React.useState(true);
  const [savingId, setSavingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [roleByUserId, setRoleByUserId] = React.useState<Record<string, number>>({});

  const load = React.useCallback(async () => {
    if (!isSupabaseConfigured) {
      setList([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchApprovedUsers();
      setList(data);
      setRoleByUserId((prev) => {
        const next = { ...prev };
        data.forEach((u) => {
          next[u.id] = u.role_level;
        });
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "목록을 불러올 수 없습니다.");
      setList([]);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleSaveRole = async (userId: string) => {
    const newLevel = roleByUserId[userId];
    if (newLevel === undefined) return;
    setError(null);
    setSavingId(userId);
    try {
      await approveUser(userId, newLevel);
      setList((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, role_level: newLevel } : u))
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "등급 변경에 실패했습니다.");
    } finally {
      setSavingId(null);
    }
  };

  if (!user) return <Navigate to="/" replace />;
  if (user.role_level !== 0) return <Navigate to="/menu" replace />;

  return (
    <div className="autumn-stage flex min-h-screen flex-col bg-autumn-canvas text-autumn-ink">
      <AutumnAtmosphere />
      <header className="shrink-0 border-b border-autumn-border bg-autumn-surface/80 px-3 py-2 backdrop-blur sm:px-4 sm:py-3">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-0">
          <div className="min-w-0">
            <div className="truncate text-lg font-extrabold tracking-tight sm:text-2xl">충주 친환경 육묘장</div>
            <div className="text-xs text-autumn-secondary sm:text-sm">직원관리</div>
          </div>
          <button
            type="button"
            onClick={() => navigate("/admin")}
            className="flex-shrink-0 rounded-lg bg-autumn-soft px-2 py-1 text-xs text-autumn-ink hover:bg-autumn-muted sm:px-3 sm:py-1.5 sm:text-base"
          >
            관리자 메뉴
          </button>
        </div>
      </header>
      <main className="flex-1 overflow-auto px-4 py-6">
        {error && (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-100/50 px-4 py-2 text-sm text-red-800">
            {error}
          </div>
        )}
        {loading ? (
          <p className="text-center text-autumn-secondary">로딩 중...</p>
        ) : list.filter((u) => u.id !== user.id).length === 0 ? (
          <p className="text-center text-autumn-secondary">승인된 직원이 없습니다. (본인 제외)</p>
        ) : (
          <ul className="space-y-3">
            {list.filter((u) => u.id !== user.id).map((u) => (
              <li
                key={u.id}
                className="flex flex-col gap-3 rounded-xl border border-autumn-border bg-autumn-surface/80 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <div className="min-w-0 shrink-0">
                  <div className="truncate font-medium text-autumn-ink" title={u.email || u.name || ""}>
                    {u.email || u.name || "(이메일/이름 없음)"}
                  </div>
                  {u.email && u.name && (
                    <div className="mt-0.5 truncate text-xs text-autumn-secondary" title={`${u.email} · ${u.name}`}>
                      {u.email} · {u.name}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-autumn-border pt-3 sm:border-t-0 sm:pt-0">
                  <span className="text-xs text-autumn-secondary">현재 등급:</span>
                  <span className="text-sm text-autumn-body">{isUserRoleLevel(u.role_level) ? ROLE_LABEL[u.role_level] : "등급 확인 필요"}</span>
                  <span className="text-xs text-autumn-secondary">변경:</span>
                  <select
                    value={roleByUserId[u.id] ?? u.role_level}
                    onChange={(e) =>
                      setRoleByUserId((prev) => ({ ...prev, [u.id]: Number(e.target.value) }))
                    }
                    disabled={savingId !== null}
                    className="min-w-[10rem] rounded-lg border border-autumn-line bg-autumn-soft px-2 py-1.5 text-sm text-autumn-ink focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand disabled:opacity-50"
                  >
                    {ROLE_LEVELS.map((lv) => (
                      <option key={lv} value={lv}>
                        {ROLE_LABEL[lv]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={savingId !== null || (roleByUserId[u.id] ?? u.role_level) === u.role_level}
                    onClick={() => void handleSaveRole(u.id)}
                    className="shrink-0 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {savingId === u.id ? "저장 중..." : "저장"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

function StatementDraftRoute() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <div className="p-6">불러오는 중…</div>;
  if (!user?.is_approved) return <Navigate to="/" replace />;
  if (!canOpenStatementDraft(user)) return <Navigate to="/menu" replace />;
  return (
    <React.Suspense fallback={<div className="p-6">거래명세서 기능을 여는 중…</div>}>
      <TransactionStatementPage />
    </React.Suspense>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<LoginPage />} />
      <Route path="/menu" element={<MainMenuPage />} />
      <Route path="/dashboard" element={<DashboardPage />} />
      <Route path="/planning" element={<PlanningPage />} />
      <Route path="/certificate" element={<CertificatePage />} />
      <Route path="/statements" element={<StatementDraftRoute />} />
      <Route path="/season-orders" element={<SeasonOrdersPage />} />
      <Route path="/admin" element={<AdminPage />} />
      <Route path="/admin/approvals" element={<AdminApprovalsPage />} />
      <Route path="/admin/staff" element={<AdminStaffPage />} />
      <Route path="*" element={<Navigate to="/menu" replace />} />
    </Routes>
  );
}

export default function App() {
  if (!isSupabaseConfigured) return <SupabaseSetupPage />;
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}

