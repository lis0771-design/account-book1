"use client";

import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { supabase, type Expense } from "@/lib/supabase";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

function formatAmount(value: number) {
  return new Intl.NumberFormat("ko-KR").format(value);
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    month: "short",
    day: "numeric",
    weekday: "short",
  }).format(new Date(`${value}T00:00:00`));
}

function createId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function AccountBook() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "안녕하세요. 쓴 돈을 편하게 말씀해 주세요. 예: 오늘 점심 8,000원\n이번 달 총 지출이 얼마야? 처럼 질문도 할 수 있어요.",
    },
  ]);
  const [draft, setDraft] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const total = useMemo(
    () => expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
    [expenses],
  );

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

      setExpenses(data ?? []);
      setIsLoading(false);
    }

    void loadExpenses();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const element = listRef.current;
    if (!element) {
      return;
    }
    element.scrollTop = element.scrollHeight;
  }, [messages, isSending]);

  async function handleSubmit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || isSending) {
      return;
    }

    const userMessage: ChatMessage = {
      id: createId(),
      role: "user",
      content: text,
    };
    const nextMessages = [...messages, userMessage];

    setDraft("");
    setErrorMessage("");
    setMessages(nextMessages);
    setIsSending(true);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: text,
          history: nextMessages.slice(0, -1).map(({ role, content }) => ({ role, content })),
        }),
      });
      const payload = (await response.json()) as {
        reply?: string;
        expense?: Expense | null;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(payload.error || "Gemini API에 연결하지 못했습니다.");
      }

      setMessages((current) => [
        ...current,
        {
          id: createId(),
          role: "assistant",
          content: payload.reply || "확인했어요.",
        },
      ]);

      if (payload.expense) {
        setExpenses((current) => [payload.expense as Expense, ...current]);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "전송에 실패했습니다.");
      setMessages((current) => [
        ...current,
        {
          id: createId(),
          role: "assistant",
          content: error instanceof Error ? error.message : "지금은 답을 만들지 못했어요. 잠시 후 다시 보내 주세요.",
        },
      ]);
    } finally {
      setIsSending(false);
      inputRef.current?.focus();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void handleSubmit();
    }
  }

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#b9d0e1]">
      <header className="flex h-14 shrink-0 items-center justify-center bg-white/90 px-4 backdrop-blur">
        <h1 className="text-[17px] font-semibold tracking-tight text-foreground">AI 가계부 챗봇</h1>
      </header>

      <section className="shrink-0 border-b border-black/5 bg-white/70 px-3 py-3">
        <div className="mb-2 flex items-baseline justify-between px-1">
          <p className="text-[13px] font-medium text-muted">저장된 지출 내역</p>
          <p className="font-[family-name:var(--font-amount)] text-[13px] tabular-nums text-muted">
            총 {formatAmount(total)}원
          </p>
        </div>
        <div className="max-h-40 overflow-y-auto overscroll-contain">
          {isLoading ? (
            <p className="py-6 text-center text-[13px] text-muted">내역을 불러오는 중입니다.</p>
          ) : expenses.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted">아직 저장된 지출이 없습니다.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {expenses.map((expense) => (
                <li
                  key={expense.id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium text-foreground">{expense.description}</p>
                    <p className="mt-0.5 text-[12px] text-muted">{formatDate(expense.date)}</p>
                  </div>
                  <p className="shrink-0 font-[family-name:var(--font-amount)] text-[16px] font-medium tabular-nums tracking-tight">
                    {formatAmount(expense.amount)}원
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4">
        <ul className="mx-auto flex w-full max-w-lg flex-col gap-3">
          {messages.map((message) => (
            <li
              key={message.id}
              className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <p
                className={`max-w-[78%] whitespace-pre-wrap break-words px-3.5 py-2.5 text-[16px] leading-relaxed ${
                  message.role === "user"
                    ? "rounded-[18px] rounded-br-sm bg-[#fee500] text-foreground"
                    : "rounded-[18px] rounded-bl-sm bg-white text-foreground"
                }`}
              >
                {message.content}
              </p>
            </li>
          ))}
          {isSending ? (
            <li className="flex justify-start">
              <p className="rounded-[18px] rounded-bl-sm bg-white px-3.5 py-2.5 text-[16px] text-muted">
                입력 중...
              </p>
            </li>
          ) : null}
        </ul>
      </div>

      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="shrink-0 bg-white px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        {errorMessage ? <p className="mb-2 px-1 text-[13px] text-muted">{errorMessage}</p> : null}
        <div className="mx-auto flex w-full max-w-lg items-end gap-2">
          <input
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleKeyDown}
            lang="ko"
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="메시지를 입력하세요"
            disabled={isSending}
            style={{ imeMode: "active" }}
            className="min-h-11 min-w-0 flex-1 rounded-[22px] bg-field px-4 py-2.5 text-[16px] text-foreground outline-none placeholder:text-muted [ime-mode:active]"
          />
          <button
            type="submit"
            disabled={isSending || !draft.trim()}
            className="h-11 min-w-16 shrink-0 rounded-[22px] bg-[#fee500] px-4 text-[15px] font-medium text-foreground transition disabled:cursor-not-allowed disabled:bg-[#f3ecc0]"
          >
            전송
          </button>
        </div>
      </form>
    </div>
  );
}
