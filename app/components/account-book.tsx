"use client";

import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { CATEGORY_COLORS, EXPENSE_CATEGORIES, type ExpenseCategory } from "@/lib/category";
import { listExpenses } from "@/lib/expenses";
import { supabase, type Expense } from "@/lib/supabase";
import ExpenseCharts from "./expense-charts";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  imageUrl?: string;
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

function fileToCompressedDataUrl(file: File) {
  return new Promise<{ mimeType: string; data: string; previewUrl: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("사진을 읽지 못했어요."));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const longest = Math.max(image.width, image.height);
        const scale = longest > 1600 ? 1600 / longest : 1;
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new Error("사진을 처리하지 못했어요."));
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.84);
        resolve({
          mimeType: "image/jpeg",
          data: dataUrl.split(",")[1] ?? "",
          previewUrl: dataUrl,
        });
      };
      image.onerror = () => reject(new Error("이미지 형식은 JPEG, PNG, WEBP만 지원해요."));
      image.src = typeof reader.result === "string" ? reader.result : "";
    };
    reader.readAsDataURL(file);
  });
}

type SpeechRecognitionResultLike = {
  isFinal: boolean;
  0: { transcript: string };
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike> & { length: number };
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function getSpeechRecognitionConstructor() {
  if (typeof window === "undefined") {
    return null;
  }

  const speechWindow = window as Window & {
    SpeechRecognition?: new () => BrowserSpeechRecognition;
    webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  };

  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

export default function AccountBook() {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "안녕하세요. 쓴 돈을 편하게 말씀해 주세요. 예: 오늘 점심 8,000원\n이번 달 총 지출이 얼마야? 처럼 질문도 할 수 있고, 영수증 사진도 올릴 수 있어요.",
    },
  ]);
  const [draft, setDraft] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [panel, setPanel] = useState<"list" | "chart">("list");
  const [categoryFilter, setCategoryFilter] = useState<"전체" | ExpenseCategory>("전체");
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const finalTranscriptRef = useRef("");
  const shouldSendVoiceRef = useRef(false);

  const visibleExpenses = useMemo(
    () => (categoryFilter === "전체" ? expenses : expenses.filter((expense) => expense.category === categoryFilter)),
    [categoryFilter, expenses],
  );

  const total = useMemo(
    () => visibleExpenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
    [visibleExpenses],
  );

  const grandTotal = useMemo(
    () => expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0),
    [expenses],
  );

  async function refreshExpenses() {
    const { data, error } = await listExpenses();
    if (error) {
      setErrorMessage(error);
      return;
    }
    setExpenses(data);
  }

  useEffect(() => {
    let cancelled = false;

    async function loadExpenses() {
      const { data, error } = await listExpenses();

      if (cancelled) {
        return;
      }

      if (error) {
        setErrorMessage(error);
        setIsLoading(false);
        return;
      }

      setExpenses(data);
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

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
    };
  }, []);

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
      setExpenses((current) => current.filter((expense) => expense.id !== id));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "삭제에 실패했습니다.");
    } finally {
      setDeletingId(null);
    }
  }

  async function sendMessage(rawText: string) {
    const text = rawText.trim();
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

      if (payload.expense?.id) {
        await refreshExpenses();
        setPanel("list");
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

  async function sendReceipt(file: File) {
    if (isSending) {
      return;
    }

    setErrorMessage("");
    setIsSending(true);

    try {
      const image = await fileToCompressedDataUrl(file);
      const userMessage: ChatMessage = {
        id: createId(),
        role: "user",
        content: "영수증 사진을 올렸어요.",
        imageUrl: image.previewUrl,
      };
      setMessages((current) => [...current, userMessage]);

      const response = await fetch("/api/receipt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mimeType: image.mimeType,
          data: image.data,
        }),
      });
      const payload = (await response.json()) as {
        reply?: string;
        expense?: Expense | null;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(payload.error || "영수증을 읽지 못했어요.");
      }

      setMessages((current) => [
        ...current,
        {
          id: createId(),
          role: "assistant",
          content: payload.reply || "확인했어요.",
        },
      ]);

      if (payload.expense?.id) {
        await refreshExpenses();
        setPanel("list");
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : "영수증 처리에 실패했습니다.";
      setErrorMessage(text);
      setMessages((current) => [
        ...current,
        {
          id: createId(),
          role: "assistant",
          content: text,
        },
      ]);
    } finally {
      setIsSending(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  async function handleSubmit(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    await sendMessage(draft);
  }

  function speechErrorMessage(code: string) {
    if (code === "not-allowed") {
      return "마이크 권한이 필요해요. 브라우저에서 마이크를 허용해 주세요.";
    }
    if (code === "no-speech") {
      return "음성이 들리지 않았어요. 다시 말씀해 주세요.";
    }
    if (code === "audio-capture") {
      return "마이크를 찾을 수 없어요.";
    }
    return "음성 인식 중 문제가 생겼어요. 다시 시도해 주세요.";
  }

  function toggleVoiceInput() {
    if (isSending) {
      return;
    }

    if (isListening) {
      shouldSendVoiceRef.current = true;
      recognitionRef.current?.stop();
      return;
    }

    const Recognition = getSpeechRecognitionConstructor();
    if (!Recognition) {
      setErrorMessage("이 브라우저는 음성 인식을 지원하지 않아요. Chrome에서 이용해 주세요.");
      return;
    }

    setErrorMessage("");
    finalTranscriptRef.current = draft.trim();
    shouldSendVoiceRef.current = true;

    const recognition = new Recognition();
    recognition.lang = "ko-KR";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognitionRef.current = recognition;

    recognition.onresult = (event) => {
      let interim = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) {
          finalTranscriptRef.current = `${finalTranscriptRef.current} ${result[0].transcript}`.trim();
        } else {
          interim += result[0].transcript;
        }
      }
      setDraft(`${finalTranscriptRef.current} ${interim}`.trim());
    };

    recognition.onerror = (event) => {
      shouldSendVoiceRef.current = false;
      if (event.error !== "aborted") {
        setErrorMessage(speechErrorMessage(event.error));
      }
      setIsListening(false);
    };

    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
      const spoken = finalTranscriptRef.current.trim();
      if (shouldSendVoiceRef.current && spoken) {
        shouldSendVoiceRef.current = false;
        setDraft("");
        void sendMessage(spoken);
      }
    };

    try {
      recognition.start();
      setIsListening(true);
    } catch {
      setErrorMessage("음성 인식을 시작하지 못했어요. 다시 눌러 주세요.");
      setIsListening(false);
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
        <div className="mb-2 flex items-center justify-between gap-3 px-1">
          <div className="flex rounded-full bg-white p-1">
            <button
              type="button"
              onClick={() => setPanel("list")}
              className={`rounded-full px-3 py-1 text-[13px] font-medium ${
                panel === "list" ? "bg-[#fee500] text-foreground" : "text-muted"
              }`}
            >
              내역
            </button>
            <button
              type="button"
              onClick={() => setPanel("chart")}
              className={`rounded-full px-3 py-1 text-[13px] font-medium ${
                panel === "chart" ? "bg-[#fee500] text-foreground" : "text-muted"
              }`}
            >
              차트
            </button>
          </div>
          <p className="font-[family-name:var(--font-amount)] text-[13px] tabular-nums text-muted">
            총 {formatAmount(panel === "list" && categoryFilter !== "전체" ? total : grandTotal)}원
          </p>
        </div>
        {panel === "list" ? (
          <div className="mb-2 flex gap-1 overflow-x-auto px-1 pb-1">
            {(["전체", ...EXPENSE_CATEGORIES] as const).map((category) => {
              const selected = categoryFilter === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setCategoryFilter(category)}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium ${
                    selected ? "bg-[#fee500] text-foreground" : "bg-white text-muted"
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className={panel === "chart" ? "max-h-72 overflow-y-auto overscroll-contain" : "max-h-40 overflow-y-auto overscroll-contain"}>
          {panel === "chart" ? (
            isLoading ? (
              <p className="py-6 text-center text-[13px] text-muted">차트를 불러오는 중입니다.</p>
            ) : (
              <ExpenseCharts expenses={expenses} />
            )
          ) : isLoading ? (
            <p className="py-6 text-center text-[13px] text-muted">내역을 불러오는 중입니다.</p>
          ) : visibleExpenses.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted">
              {expenses.length === 0 ? "아직 저장된 지출이 없습니다." : "이 카테고리의 지출이 없습니다."}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {visibleExpenses.map((expense) => (
                <li
                  key={expense.id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium text-foreground">{expense.description}</p>
                    <p className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
                      <span>{formatDate(expense.date)}</span>
                      <span
                        className="inline-flex items-center gap-1 rounded-full bg-[#f2f2f7] px-1.5 py-0.5 text-[11px]"
                        style={{ color: CATEGORY_COLORS[expense.category as keyof typeof CATEGORY_COLORS] ?? "#8e8e93" }}
                      >
                        {expense.category || "기타"}
                      </span>
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <p className="font-[family-name:var(--font-amount)] text-[16px] font-medium tabular-nums tracking-tight">
                      {formatAmount(expense.amount)}원
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleDelete(expense.id)}
                      disabled={deletingId === expense.id}
                      className="min-h-8 px-1 text-[13px] text-muted transition hover:text-foreground disabled:cursor-not-allowed disabled:text-[#c7c7cc]"
                    >
                      {deletingId === expense.id ? "삭제 중..." : "삭제"}
                    </button>
                  </div>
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
              <div
                className={`max-w-[78%] whitespace-pre-wrap break-words px-3.5 py-2.5 text-[16px] leading-relaxed ${
                  message.role === "user"
                    ? "rounded-[18px] rounded-br-sm bg-[#fee500] text-foreground"
                    : "rounded-[18px] rounded-bl-sm bg-white text-foreground"
                }`}
              >
                {message.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={message.imageUrl}
                    alt="올린 영수증"
                    className="mb-2 max-h-40 w-full rounded-xl object-cover"
                  />
                ) : null}
                {message.content}
              </div>
            </li>
          ))}
          {isSending ? (
            <li className="flex justify-start">
              <p className="rounded-[18px] rounded-bl-sm bg-white px-3.5 py-2.5 text-[16px] text-muted">
                {messages.at(-1)?.imageUrl ? "영수증을 읽고 있어요..." : "입력 중..."}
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
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            capture="environment"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void sendReceipt(file);
              }
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            aria-label="영수증 사진 올리기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#fee500] text-foreground transition disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-current">
              <path d="M4 5a2 2 0 0 1 2-2h3.2a1 1 0 0 1 .8.4l1 1.2A1 1 0 0 0 12 5h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5Zm8 4.5A3.5 3.5 0 1 0 15.5 13 3.5 3.5 0 0 0 12 9.5Z" />
            </svg>
          </button>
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
            placeholder={isListening ? "듣고 있어요..." : "메시지를 입력하세요"}
            disabled={isSending}
            style={{ imeMode: "active" }}
            className="min-h-11 min-w-0 flex-1 rounded-[22px] bg-field px-4 py-2.5 text-[16px] text-foreground outline-none placeholder:text-muted [ime-mode:active]"
          />
          <button
            type="button"
            onClick={toggleVoiceInput}
            disabled={isSending}
            aria-label={isListening ? "음성 인식 중지" : "음성 인식 시작"}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition disabled:cursor-not-allowed disabled:opacity-50 ${
              isListening ? "bg-[#ff5a5a] text-white" : "bg-[#fee500] text-foreground"
            }`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-current">
              <path d="M12 14a3 3 0 0 0 3-3V7a3 3 0 1 0-6 0v4a3 3 0 0 0 3 3Zm7-3a1 1 0 1 0-2 0 5 5 0 1 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.93V20H8a1 1 0 1 0 0 2h8a1 1 0 1 0 0-2h-3v-2.07A7 7 0 0 0 19 11Z" />
            </svg>
          </button>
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
