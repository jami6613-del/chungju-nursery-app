import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { Routes,Route,Navigate,useNavigate,useLocation } from "react-router-dom";
import { AuthProvider,useAuth } from "./context/AuthContext";
import { isSupabaseConfigured,supabase } from "./supabaseClient";
import { TextField,PrimaryButton } from "./components/ui";
import { canOpenStatementDraft } from "./lib/permissions";
import { savePushSubscription,PUSH_CONSENT_STORAGE_KEY } from "./lib/pushApi";
import { updateMyName } from "./lib/userApi";

import { DashboardPage } from "./DashboardPage";
import { MainMenuPage } from "./MainMenuPage";
import { PlanningPage } from "./PlanningPage";
import { SeasonOrdersPage } from "./SeasonOrdersPage";
import { CertificatePage } from "./CertificatePage";
import { AdminPage,AdminApprovalsPage,AdminStaffPage } from "./AdminPage";

const TransactionStatementPage = React.lazy(() => import("./components/TransactionStatementPage").then(module => ({ default: module.TransactionStatementPage })));

const VAPID_PUBLIC_KEY = "BO0b3xr0o1aUADTaKdE1HRix8tJ-HPkkwm4CN0JhHhY2BpCj__5A7-e6UvBWLhbmwlTbhMvSQXNhd23T-lG9vCk";

/** 홈화면에 추가한 앱 아이콘에 배지 숫자 표시 (Web Badging API, iOS 16.4+ / Android Chrome PWA) */
function PushPermissionGate({
  userId,
  onSuccess,
}: {
  userId: string;
  onSuccess: () => void;
}) {
  const [status, setStatus] = React.useState<"idle" | "asking" | "denied" | "error">("idle");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const skip = () => {
    localStorage.setItem(PUSH_CONSENT_STORAGE_KEY + "_" + userId, "skip");
    onSuccess();
  };
  const requestAndSubscribe = React.useCallback(async () => {
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setErrorMessage("알림을 지원하지 않는 화면입니다. 아이폰은 Safari에서 홈 화면에 추가한 뒤 앱을 열어 주세요.");
      setStatus("error");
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
      let sub = await reg.pushManager.getSubscription();
      const oldKey = sub?.options?.applicationServerKey;
      const key = new Uint8Array(urlBase64ToArrayBuffer(VAPID_PUBLIC_KEY));
      if (sub && (!oldKey || oldKey.byteLength !== key.length || new Uint8Array(oldKey).some((b,i) => b !== key[i]))) {
        await sub.unsubscribe();
        sub = null;
      }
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
          주문 및 파종계획에 새 게시글이 등록되면 바로 알려드리려면 알림을 허용해 주세요. 나중에 메인메뉴에서 설정할 수 있습니다.
        </p>
        <PrimaryButton onClick={() => setStatus("idle")}>다시 요청</PrimaryButton>
        <button className="mt-4 underline" onClick={skip}>알림 없이 계속</button>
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
          onClick={skip}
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
        주문 및 파종계획에 새로 등록된 게시글이 있을 때 푸시 알림을 받으려면 알림을 허용해 주세요. 아이폰은 홈 화면에 추가한 앱에서 허용해 주세요.
      </p>
      <PrimaryButton onClick={requestAndSubscribe} disabled={status === "asking"}>
        {status === "asking" ? "요청 중…" : "알림 허용하고 메인메뉴로"}
      </PrimaryButton>
      <button className="mt-4 text-sm underline" onClick={skip}>나중에 설정</button>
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

function Lv0NicknameAutoSet({ onRefresh }: { onRefresh: () => Promise<void> }) {
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await updateMyName("최고관리자");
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
  const { user, isLoading } = useAuth();
  const { pathname } = useLocation();
  if (pathname !== "/") {
    if (isLoading && !user) return <div className="p-6">불러오는 중…</div>;
    if (!user?.is_approved) return <Navigate to="/" replace />;
    if (pathname.startsWith("/admin") && user.role_level !== 0) return <Navigate to="/menu" replace />;
  }
  return (
    <Routes key={user?.id ?? "guest"}>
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

