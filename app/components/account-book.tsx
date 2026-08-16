"use client";

import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { supabase, type Expense } from "@/lib/supabase";

function formatAmount(value: number) {
  return new Intl.NumberFormat("ko-KR").format(value);
}

function Amount({
  value,
  size = "md",
}: {
  value: number;
  size?: "md" | "xl";
}) {
  const numberClass =
    size === "xl"
      ? "text-[40px] leading-none sm:text-5xl"
      : "text-[26px] leading-none sm:text-[28px]";

  return (
    <span className="inline-flex items-baseline gap-1 text-foreground">
      <span
        className={`font-[family-name:var(--font-amount)] font-medium tabular-nums tracking-tight ${numberClass}`}
      >
        {formatAmount(value)}
      </span>
      <span className={size === "xl" ? "text-lg text-muted" : "text-sm text-muted"}>원</span>
    </span>
  );
}

function getErrorMessage(error: unknown, fallback: string) {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message
  ) {
    return error.message;
  }

  return fallback;
}

function isMissingTotalsTable(error: unknown) {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "PGRST205",
  );
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date(`${value}T00:00:00`));
}

export default function AccountBook() {
  const [date, setDate] = useState("");
  const [amount, setAmount] = useState("");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const descriptionRef = useRef<HTMLInputElement>(null);

  const total = useMemo(
    () => expenses.reduce((sum, expense) => sum + expense.amount, 0),
    [expenses],
  );

  async function syncTotalToSupabase(nextExpenses: Expense[]) {
    const totalAmount = nextExpenses.reduce((sum, expense) => sum + expense.amount, 0);
    const { error } = await supabase.from("expense_totals").upsert({
      id: 1,
      total_amount: totalAmount,
      updated_at: new Date().toISOString(),
    });

    return error;
  }

  useEffect(() => {
    let cancelled = false;

    async function loadExpenses() {
      const { data, error } = await supabase
        .from("expenses")
        .select("id, created_at, date, amount, description")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });

      if (cancelled) {
        return;
      }

      if (error) {
        setErrorMessage(error.message);
        setIsLoading(false);
        return;
      }

      const nextExpenses = data ?? [];
      setExpenses(nextExpenses);

      const syncError = await syncTotalToSupabase(nextExpenses);
      if (syncError && !isMissingTotalsTable(syncError) && !cancelled) {
        setErrorMessage(getErrorMessage(syncError, "총 지출을 Supabase에 저장하지 못했습니다."));
      }

      if (!cancelled) {
        setIsLoading(false);
      }
    }

    void loadExpenses();

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");

    const parsedAmount = Number(amount.replaceAll(",", ""));
    const description = descriptionRef.current?.value.trim() ?? "";
    if (!date || !description || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMessage("날짜, 금액, 내용을 모두 입력해 주세요.");
      return;
    }

    setIsSaving(true);

    try {
      const { data, error } = await supabase
        .from("expenses")
        .insert({
          date,
          amount: parsedAmount,
          description,
        })
        .select("id, created_at, date, amount, description")
        .single();

      if (error) {
        throw error;
      }

      if (data) {
        const nextExpenses = [data, ...expenses];
        setExpenses(nextExpenses);
        await syncTotalToSupabase(nextExpenses);
      }

      setDate("");
      setAmount("");
      if (descriptionRef.current) {
        descriptionRef.current.value = "";
      }
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "저장에 실패했습니다."));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(id: number) {
    if (!window.confirm("이 내역을 삭제할까요?")) {
      return;
    }

    setErrorMessage("");
    setDeletingId(id);

    try {
      const { error } = await supabase.from("expenses").delete().eq("id", id);

      if (error) {
        throw error;
      }

      const nextExpenses = expenses.filter((expense) => expense.id !== id);
      setExpenses(nextExpenses);
      await syncTotalToSupabase(nextExpenses);
    } catch (error) {
      setErrorMessage(getErrorMessage(error, "삭제에 실패했습니다."));
    } finally {
      setDeletingId(null);
    }
  }

  const fieldClassName =
    "hover-field h-14 w-full min-w-0 rounded-xl bg-field px-4 text-[17px] text-foreground outline-none transition-colors duration-200 placeholder:text-muted focus:bg-[#e4e4ea] sm:h-12";

  return (
    <div className="flex w-full min-w-0 max-w-lg flex-col gap-14 sm:gap-16">
      <form onSubmit={handleSubmit} className="w-full">
        <div className="mb-8">
          <p className="text-[13px] font-medium tracking-wide text-muted">지출 입력</p>
          <h2 className="mt-2 text-[22px] font-semibold leading-snug tracking-tight text-foreground sm:text-2xl">
            오늘의 소비를 기록해 보세요
          </h2>
        </div>

        <div className="flex flex-col gap-6 rounded-2xl bg-white px-5 py-6 sm:gap-7 sm:px-6 sm:py-7">
          <label className="flex min-w-0 flex-col gap-2.5">
            <span className="text-[13px] font-medium text-muted">날짜</span>
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
              className={fieldClassName}
            />
          </label>

          <label className="flex min-w-0 flex-col gap-2.5">
            <span className="text-[13px] font-medium text-muted">금액</span>
            <div className="relative">
              <input
                type="text"
                lang="ko"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="off"
                value={amount}
                onChange={(event) => setAmount(event.target.value.replace(/\D/g, ""))}
                placeholder="0"
                required
                className={`${fieldClassName} pr-12 font-[family-name:var(--font-amount)] text-2xl font-medium tabular-nums tracking-tight`}
              />
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-[15px] text-muted">
                원
              </span>
            </div>
          </label>

          <label className="flex min-w-0 flex-col gap-2.5">
            <span className="text-[13px] font-medium text-muted">내용</span>
            <input
              ref={descriptionRef}
              type="text"
              lang="ko"
              inputMode="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="예: 점심식사, 교통비"
              required
              style={{ imeMode: "active" }}
              className={`${fieldClassName} [ime-mode:active]`}
            />
          </label>
        </div>

        {errorMessage ? (
          <p className="mt-5 text-[15px] leading-relaxed text-muted">{errorMessage}</p>
        ) : null}

        <button
          type="submit"
          disabled={isSaving}
          className="hover-press mt-8 h-14 w-full cursor-pointer touch-manipulation rounded-xl bg-accent text-[17px] font-medium text-white transition-colors duration-200 hover:bg-[#004fa3] focus:outline-none active:bg-[#003e82] disabled:cursor-not-allowed disabled:bg-[#9ec9f5] disabled:hover:bg-[#9ec9f5] sm:h-12"
        >
          {isSaving ? "저장 중..." : "저장하기"}
        </button>
      </form>

      <section className="w-full min-w-0">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[13px] font-medium tracking-wide text-muted">총 지출</p>
            <div className="mt-3">
              {expenses.length > 0 ? (
                <Amount value={total} size="xl" />
              ) : (
                <p className="text-[22px] font-medium tracking-tight text-muted">아직 기록이 없습니다</p>
              )}
            </div>
          </div>
          <p className="shrink-0 pb-1 text-[15px] text-muted">{expenses.length}건</p>
        </div>

        {isLoading ? (
          <p className="py-12 text-center text-[15px] text-muted">지출 내역을 불러오는 중입니다.</p>
        ) : expenses.length === 0 ? (
          <p className="py-12 text-center text-[15px] leading-relaxed text-muted">
            날짜, 금액, 내용을 입력하고 저장하면 여기에 표시됩니다.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {expenses.map((expense) => (
              <li
                key={expense.id}
                className="hover-card rounded-2xl bg-white px-5 py-5 transition-colors duration-200 hover:bg-[#e8e8ed] sm:px-6"
              >
                <div className="flex items-start justify-between gap-6">
                  <div className="min-w-0">
                    <p className="truncate text-[17px] font-medium tracking-tight text-foreground">
                      {expense.description}
                    </p>
                    <p className="mt-1 text-[13px] text-muted">{formatDate(expense.date)}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-3">
                    <Amount value={expense.amount} />
                    <button
                      type="button"
                      onClick={() => void handleDelete(expense.id)}
                      disabled={deletingId === expense.id}
                      className="hover-ghost min-h-11 cursor-pointer touch-manipulation rounded-lg px-3 py-1.5 text-[15px] text-muted transition-colors duration-200 hover:bg-field hover:text-foreground focus:outline-none disabled:cursor-not-allowed disabled:text-[#c7c7cc] disabled:hover:bg-transparent sm:min-h-0"
                    >
                      {deletingId === expense.id ? "삭제 중..." : "삭제"}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
