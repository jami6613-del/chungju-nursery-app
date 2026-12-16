import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { Navigate,useNavigate,Link } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { isSupabaseConfigured } from "./supabaseClient";
import { Modal } from "./components/Modal";
import { ROLE_LABEL,ROLE_LEVELS } from "./lib/permissions";
import { fetchPendingApprovalUsers,approveUser,fetchApprovedUsers } from "./lib/approvalApi";

import { isUserRoleLevel,formatDateTimeKO } from "./shared";

export function AdminPage() {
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

export function AdminApprovalsPage() {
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

export function AdminStaffPage() {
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
