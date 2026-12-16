import { amount,saveFailure } from "./lib/workChecks";
import React from "react";
import { AutumnAtmosphere } from "./components/AutumnAtmosphere";
import { Navigate,useNavigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { Modal } from "./components/Modal";
import { getKoreaPlanDate } from "./lib/pendingPlans";
import { PrimaryButton,SecondaryButton } from "./components/ui";
import {
fetchSeasonOrderData,
setBoardCropName,
addSeasonOrderItem,
updateSeasonOrderItem,
deleteSeasonOrderItem,
type SeasonOrderItem,
} from "./lib/seasonOrdersApi";
import { ROLE_LABEL,ROLE_LEVELS,canWriteOrders } from "./lib/permissions";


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

export function SeasonOrdersPage() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [roleInfoOpen, setRoleInfoOpen] = React.useState(false);
  const [data, setData] = React.useState<{ boards: Record<number, string>; revisions: Record<number,number>; items: SeasonOrderItem[] }>({ boards: {}, revisions: {}, items: [] });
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

  const boardVersion = React.useRef(0);
  const seasonBusy = React.useRef(false);
  const commitSeason = async (action: () => Promise<void>) => {
    if (seasonBusy.current || !canWriteOrders(user)) return;
    seasonBusy.current = true;
    try { await action(); }
    catch (e) { alert(saveFailure(e)); }
    finally { await loadData(); seasonBusy.current = false; }
  };
  const validSeason = (q: string) => {
    if (!Number.isFinite(amount(q))) { alert("수량은 숫자로 입력해 주세요."); return false; }
    return amount(q) > 0 || confirm("주문 수량이 비어 있거나 0입니다. 그대로 저장할까요?");
  };
  const handleCropNameOpen = (boardIndex: number) => {
    boardVersion.current = data.revisions[boardIndex];
    setCropNameBoardIndex(boardIndex);
    setCropNameInput(data.boards[boardIndex] ?? "");
  };

  const [savingCropName, setSavingCropName] = React.useState(false);
  const handleCropNameSave = async () => {
    if (cropNameBoardIndex === null || savingCropName) return;
    setSavingCropName(true);
    try {
      await setBoardCropName(cropNameBoardIndex, cropNameInput, boardVersion.current, user?.id);
      setCropNameBoardIndex(null);
      await loadData();
    } catch (e) {
      alert(saveFailure(e)); void loadData();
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
    if (addBoardIndex === null || !validSeason(addForm.quantity)) return;
    void commitSeason(async () => {
      await addSeasonOrderItem(
        addBoardIndex,
        addForm.orderer,
        addForm.variety,
        addForm.quantity,
        addForm.quantity_unit,
        addForm.contact,
        user?.id,
      );
      setAddBoardIndex(null);
      setVarietySuggestOpen(false);
    });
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
    if (!editItem || !validSeason(editForm.quantity)) return;
    void commitSeason(async () => {
      await updateSeasonOrderItem(editItem.id, editItem.revision, editForm, user?.id);
      setEditItem(null);
    });
  };

  const handleDeleteItem = (item: SeasonOrderItem) => {
    if (!window.confirm("이 주문을 삭제하시겠습니까?")) return;
    void commitSeason(async () => {
      await deleteSeasonOrderItem(item.id, item.revision);
      setEditItem(null);
    });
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
                  disabled={!canWriteOrders(user)} onClick={() => canWriteOrders(user) && handleCropNameOpen(boardIndex)}
                  className="flex-1 cursor-pointer select-none text-center text-lg font-bold leading-tight text-autumn-ink drop-shadow-sm sm:text-xl [font-size:clamp(0.75rem,5vw,1.75rem)]"
                >
                  {data.boards[boardIndex] || (canWriteOrders(user) ? "작물명을 터치하여 입력" : "작물 미등록")}
                </button>
                <button
                  type="button"
                  disabled={!canWriteOrders(user)} onClick={() => canWriteOrders(user) && handleAddOpen(boardIndex)}
                  className="disabled:opacity-30 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-brand text-white shadow-md hover:bg-brand-dark sm:h-8 sm:w-8"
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
                      disabled={!canWriteOrders(user)} onClick={() => canWriteOrders(user) && handleEditOpen(item)}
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
                    void commitSeason(async () => {
                      const updated = await updateSeasonOrderItem(editItem.id, editItem.revision, { sold: next }, user?.id);
                      setEditItem(old => old?.id === updated.id ? updated : old);
                      setEditForm(p => ({ ...p, sold: next }));
                    });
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
