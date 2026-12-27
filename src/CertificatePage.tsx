import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { createPortal } from "react-dom";
import { Navigate,useNavigate,Link } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { DateWheel } from "./components/DateWheel";
import { Modal } from "./components/Modal";
import { TextField,PrimaryButton,SecondaryButton } from "./components/ui";
import { ROLE_LABEL,ROLE_LEVELS,canIssueCertificate } from "./lib/permissions";
import { createCertificatePdf,ordersToRows,type CertificateInput } from "./lib/certificatePdf";
import { useOrders } from "./hooks/useOrders";
import { useDirectory,loadContact,loadStamp } from "./lib/certificatePresets";
import { CertificateContent } from "./components/CertificateContent";
import { canUseQuickCertificate,isQuickCertificateActor,parseQuickCertificateCommand,assertQuickCropsPresent,hasCompleteCertificateContact } from "./lib/quickCertificate";

import { formatDateTimeKO } from "./shared";

function matchesCertificate(row: { sowing_date: string; customer_name: string; crop_name: string },
  form: { year: number; dateFrom: string; dateTo: string; cropAll: boolean; selectedCrops: string[] }, orderer: string) {
  const date = row.sowing_date ?? "";
  if (!date.startsWith(String(form.year)) || date < form.dateFrom || date > form.dateTo) return false;
  if (!orderer || row.customer_name?.trim() !== orderer.trim()) return false;
  return form.cropAll || form.selectedCrops.some(c => row.crop_name?.trim() === c.trim());
}

export function CertificatePage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const { orders, loading, loadError, reload } = useOrders();
  const { directory, getOrdererForCertificate, excluded, presetNames, status, retry } = useDirectory(canIssueCertificate(user));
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
    year: number;
    quick?: boolean;
    quickPeriod?: { dateFrom: string; dateTo: string };
  } | null>(null);
  const previewCertRef = React.useRef<HTMLDivElement | null>(null);
  const previewWrapRef = React.useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = React.useState(1);
  const [verifiedQuickActorId, setVerifiedQuickActorId] = React.useState<string | null>(null);
  const [quickCommand, setQuickCommand] = React.useState("");
  const [quickBusy, setQuickBusy] = React.useState(false);
  const [quickError, setQuickError] = React.useState("");
  const quickPendingRef = React.useRef(false);
  const A4_MM = { w: 210, h: 297 };
  const MM_TO_PX = 3.7795275591;
  const [issueDateOpen, setIssueDateOpen] = React.useState(false);
  const [cropDropdownOpen, setCropDropdownOpen] = React.useState(false);
  const cropContainerRef = React.useRef<HTMLDivElement>(null);
  const cropDropdownRef = React.useRef<HTMLDivElement>(null);
  const stampDataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="52" height="52"><circle cx="26" cy="26" r="24" fill="none" stroke="#aaa"/><text x="26" y="31" font-size="15" text-anchor="middle" fill="#777">견본</text></svg>');

  React.useEffect(() => {
    let active = true;
    setVerifiedQuickActorId(null);
    if (!user?.id || !canIssueCertificate(user)) return;
    const id = user.id;
    void isQuickCertificateActor(id).then(allowed => { if (active && allowed) setVerifiedQuickActorId(id); });
    return () => { active = false; };
  }, [user?.id, user?.is_approved, user?.role_level]);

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

  const [contactStatus, setContactStatus] = React.useState("ready");
  const changeCustomer = (name: string) => {
    setForm(p => ({ ...p, customerName: name, address: "", contact: "", birthId: "", businessNumber: "",
      selectedCrops: [], cropAll: false, cropPrices: {}, addAmountInfo: false }));
    setAmountInputs({});
  };
  React.useEffect(() => {
    let active = true;
    const name = form.customerName.trim();
    if (!directory.has(name) || !canIssueCertificate(user)) { setContactStatus("ready"); return; }
    setContactStatus("loading");
    void loadContact(name).then(info => {
      if (!active) return;
      setForm(p => p.customerName.trim() !== name ? p : ({ ...p, address: p.address || info.address || "",
        birthId: p.businessNumber ? "" : p.birthId || info.birthId || "",
        businessNumber: p.birthId ? "" : p.businessNumber || info.businessNumber || "", contact: p.contact || info.contact || "" }));
      setContactStatus("ready");
    }).catch(() => { if (active) setContactStatus("failed"); });
    return () => { active = false; };
  }, [directory, form.customerName, user?.id, user?.role_level]);

  const availableYears = React.useMemo(() => {
    const yrs = new Set(orders.map((o) => (o.sowing_date ?? "").slice(0, 4)).filter(Boolean));
    const arr = Array.from(yrs).map(Number).filter((n) => !isNaN(n)).sort((a, b) => b - a);
    return arr.length ? arr : [new Date().getFullYear()];
  }, [orders]);

  const ordererForFilter = getOrdererForCertificate(form.customerName);

  const filteredOrders = React.useMemo(() => orders.filter(o => matchesCertificate(o, form, ordererForFilter))
    .sort((a, b) => (b.sowing_date ?? "").localeCompare(a.sowing_date ?? "")), [orders, form, ordererForFilter]);

  const autocompleteCustomers = React.useMemo(() => {
    const fromOrders = orders
      .map((o) => o.customer_name)
      .filter((c): c is string => !!c && typeof c === "string" && !excluded.has(c));
    return Array.from(new Set([...presetNames, ...fromOrders]));
  }, [orders, presetNames, excluded]);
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
          return (o.customer_name ?? "").trim() === ordererForFilter;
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
    if (!filteredOrders.length || loading || loadError || status !== "ready" || contactStatus !== "ready") return;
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
    setPreviewCertData({ input, rows, year: form.year });
    setIssueConfirmOpen(false);
    setFormOpen(false);
    setPreviewOpen(true);
  }, [form, filteredOrders, loading, loadError, status, contactStatus]);

  const handleQuickCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUseQuickCertificate(user, verifiedQuickActorId) || quickPendingRef.current || loading || loadError || status !== "ready") return;
    quickPendingRef.current = true;
    setQuickBusy(true);
    setQuickError("");
    try {
      const request = parseQuickCertificateCommand(quickCommand, availableYears);
      // 등록된 발급 대상 이름을 정확히 확인해 다른 주문자의 기록이 섞이지 않도록 한다.
      if (!directory.has(request.customerName)) throw new Error("등록된 고객명이 아닙니다. 일반 발급 화면에서 고객정보를 확인해 주세요.");
      const orderer = getOrdererForCertificate(request.customerName);
      const matches = orders.filter(o => matchesCertificate(o, request, orderer));
      assertQuickCropsPresent(request, matches);
      if (!matches.length) throw new Error("선택 기간에 일치하는 주문이 없습니다.");
      const info = await loadContact(request.customerName);
      if (!hasCompleteCertificateContact(info)) throw new Error("고객정보가 불완전합니다. 일반 발급 화면에서 확인해 주세요.");
      const issueDate = getInitialFormState().issueDate;
      const input: CertificateInput = {
        customerName: request.customerName,
        address: info.address.trim(),
        birthId: info.businessNumber ? "" : (info.birthId ?? ""),
        businessNumber: info.businessNumber || undefined,
        contact: info.contact.trim(),
        cropName: request.cropAll ? null : request.selectedCrops.join(", "),
        issueDate,
      };
      setPreviewCertData({ input, rows: ordersToRows(matches), year: request.year, quick: true, quickPeriod: { dateFrom: request.dateFrom, dateTo: request.dateTo } });
      setPreviewOpen(true);
    } catch (error) {
      setQuickError(error instanceof Error ? error.message : "빠른 발급 준비에 실패했습니다.");
    } finally {
      quickPendingRef.current = false;
      setQuickBusy(false);
    }
  };

  const handleIssueConfirm = () => {
    setIssueConfirmOpen(true);
  };

  const handleIssue = React.useCallback(async () => {
    if (!canIssueCertificate(user) || (previewCertData?.quick && !canUseQuickCertificate(user, verifiedQuickActorId))) {
      alert("권한이 없습니다. 최고관리자에게 문의하세요");
      return;
    }
    const el = previewCertRef.current;
    if (!el || !previewCertData || !stampDataUrl) return;
    setIssueInProgress(true);
    try {
      const stamp = el.querySelector<HTMLImageElement>('img[alt="도장"]');
      if (!stamp) throw new Error();
      const source = await loadStamp();
      const blob = await (async () => {
        try {
          stamp.src = source;
          await stamp.decode();
          return await createCertificatePdf(el, previewCertData.quick === true);
        } finally { stamp.src = stampDataUrl; }
      })();
      const filename = `${previewCertData.year}_${previewCertData.input.customerName}_육묘확인서.pdf`;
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
      if ((e as Error)?.name !== "AbortError") alert("발급하지 못했습니다. 권한 및 인터넷 연결을 확인해 주세요.");
    }
  }, [user, previewCertData, stampDataUrl, verifiedQuickActorId]);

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
          disabled={quickBusy}
          className="rounded-xl border-2 border-lime-400/80 bg-lime-400/30 px-6 py-4 text-lg font-bold text-lime-800 shadow-[0_4px_14px_rgba(90,57,36,0.1)] hover:bg-lime-400/50 sm:rounded-2xl sm:px-8 sm:py-5 sm:text-xl"
        >
          육묘확인서 발급
        </button>
        {canUseQuickCertificate(user, verifiedQuickActorId) && (
          <form onSubmit={handleQuickCertificate} className="mt-5 w-full max-w-sm rounded-xl border border-autumn-border bg-autumn-surface p-4 text-autumn-ink">
            <h2 className="mb-1 font-bold">글라도스 빠른 발급</h2>
            <p className="mb-3 text-xs text-autumn-secondary">등록된 고객의 전체 작물, 지정 품목 또는 지정 기간 내역서. 연도 또는 날짜 범위와 고객명, 선택 품목을 입력하세요.</p>
            <p className="mb-2 text-xs text-autumn-secondary">연간 전체: 2026 | 예시농가<br />특정 품목: 2026 | 예시농가 | 골드, 아욱<br />기간 지정: 2026-04-01..2026-06-30 | 예시농가 | 골드</p>
            <label htmlFor="quick-certificate-command" className="mb-1 block text-sm font-medium">발급 명령</label>
            <input id="quick-certificate-command" className="w-full rounded-lg border border-autumn-border bg-autumn-surface px-3 py-2 text-autumn-ink" value={quickCommand} placeholder="2026 | 예시농가" autoComplete="off" maxLength={600} disabled={quickBusy} onChange={e => { setQuickCommand(e.target.value); setQuickError(""); }} />
            <button type="submit" className="mt-3 w-full rounded-lg bg-lime-700 px-3 py-2 font-semibold text-white hover:bg-lime-800 disabled:opacity-50" disabled={quickBusy || loading || loadError || status !== "ready" || !quickCommand.trim()}>{quickBusy ? "내역서 준비 중…" : "조건별 미리보기"}</button>
            {quickError && <p role="alert" className="mt-2 text-sm text-red-700">{quickError}</p>}
            {(loadError || status === "failed") && <button type="button" className="mt-2 text-sm text-red-700 underline" onClick={() => { retry(); void reload(); }}>조회 실패 · 다시 불러오기</button>}
            {(loading || status === "loading") && <p role="status" className="mt-2 text-sm text-autumn-secondary">주문 및 고객정보 확인 중…</p>}
          </form>
        )}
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
              {(loadError || status === "failed" || contactStatus === "failed") && <button type="button" className="text-red-700 underline" onClick={() => { retry(); void reload(); }}>조회 실패 · 다시 불러오기</button>}
              {(loading || status === "loading" || contactStatus === "loading") && <div>주문 및 고객정보 확인 중…</div>}
              <div className="flex flex-col gap-2">
                <div className="relative">
                  <span className="text-xs text-autumn-secondary">성명</span>
                  <input
                    value={form.customerName}
                    onChange={(e) => changeCustomer(e.target.value)}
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
                            onClick={() => changeCustomer(c)}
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
          <p className="mb-4 text-base text-autumn-ink">{form.customerName.trim()} · 주문자 {ordererForFilter} · {filteredOrders.length}건 미리보기</p>
          {!loading && !loadError && !filteredOrders.length && <p>일치하는 주문이 없습니다. 이름과 기간, 작물을 확인하세요.</p>}
          <div className="flex gap-2">
            <SecondaryButton onClick={() => setIssueConfirmOpen(false)} size="lg">취소</SecondaryButton>
            <PrimaryButton
              onClick={handleGenerate}
              disabled={!filteredOrders.length || loading || loadError || status !== "ready" || contactStatus !== "ready"}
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
            {previewCertData?.quick && <p role="status" className="mb-2 min-h-[3rem] break-words pr-24 text-xs text-autumn-secondary">{previewCertData.year}년 · {previewCertData.input.customerName} · {previewCertData.rows.length}건<br />{previewCertData.quickPeriod?.dateFrom}부터 {previewCertData.quickPeriod?.dateTo}까지 · {previewCertData.input.cropName || "전체 작물"}</p>}
            <div className="absolute right-0 top-0 z-10">
              <button
                type="button"
                onClick={handleIssue}
                disabled={issueInProgress || !canIssueCertificate(user)}
                className="rounded-xl border-2 border-lime-400/80 bg-lime-400/40 px-5 py-2.5 font-bold text-lime-950 shadow-[0_4px_14px_rgba(90,57,36,0.1)] hover:bg-lime-400/60 disabled:opacity-50"
              >
                {canIssueCertificate(user) ? "발급" : "미리보기 전용"}
              </button>
            </div>
            <div className={`flex max-h-[70vh] justify-center overflow-auto pb-4 ${previewCertData?.quick ? "pt-2" : "pt-12"}`}>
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
