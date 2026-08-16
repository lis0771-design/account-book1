import { GoogleGenerativeAI, SchemaType } from "@google/generative-ai";
import { EXPENSE_CATEGORIES, resolveCategory } from "@/lib/category";
import { insertExpense, type ExpenseDraft } from "@/lib/expenses";
import { supabase } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash-latest", "gemini-1.5-flash"];

type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

type ModelExpense = ExpenseDraft & {
  category?: string;
};

type ModelResponse = {
  reply: string;
  missing: "date" | "amount" | "description" | null;
  expense: ModelExpense | null;
};

function seoulYmd(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function formatSavedReply(expense: ExpenseDraft) {
  const dateLabel = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "long",
    day: "numeric",
  }).format(new Date(`${expense.date}T00:00:00+09:00`));
  const amountLabel = new Intl.NumberFormat("ko-KR").format(expense.amount);
  return `${dateLabel} ${expense.description} ${amountLabel}원을 ${expense.category}로 저장했어요!`;
}

async function saveExpense(draft: ExpenseDraft) {
  const { data, error } = await insertExpense(draft);

  if (error || !data) {
    const blockedByTrigger = error?.includes("WHERE clause");
    return {
      reply: blockedByTrigger
        ? "지출 내용은 파악했지만, 총지출 자동 업데이트 설정 때문에 저장이 막혔어요. SQL Editor에서 트리거를 고친 뒤 다시 보내 주세요."
        : `내용은 파악했는데 저장하지 못했어요. ${error ?? "다시 한번 보내 주세요."}`,
      expense: null as null,
    };
  }

  return {
    reply: formatSavedReply(draft),
    expense: data,
  };
}

function parseModelJson(text: string): ModelResponse {
  const trimmed = text.trim();
  const jsonText = trimmed.startsWith("{")
    ? trimmed
    : (trimmed.match(/\{[\s\S]*\}/)?.[0] ?? "");

  if (!jsonText) {
    throw new Error("Gemini 응답을 해석하지 못했습니다.");
  }

  const parsed = JSON.parse(jsonText) as Partial<ModelResponse> & {
    expense?: Partial<ExpenseDraft> | null;
  };
  const missing =
    parsed.missing === "date" || parsed.missing === "amount" || parsed.missing === "description"
      ? parsed.missing
      : null;
  const amount = Number(parsed.expense?.amount);
  const date = parsed.expense?.date?.trim() ?? "";
  const description = parsed.expense?.description?.trim() ?? "";
  const hasExpense =
    !missing &&
    Boolean(parsed.expense) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(amount) &&
    amount > 0 &&
    description.length > 0;

  return {
    reply:
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "조금 더 알려 주세요.",
    missing,
    expense: hasExpense
      ? {
          date,
          amount: Math.round(amount),
          description,
          category: resolveCategory(parsed.expense?.category, description),
        }
      : null,
  };
}

function extractAmount(text: string) {
  const compact = text.replaceAll(",", "").replaceAll(/\s/g, "");

  const manCheon = compact.match(/(\d+)만(\d+)천/);
  if (manCheon) {
    return Number(manCheon[1]) * 10000 + Number(manCheon[2]) * 1000;
  }

  const manRest = compact.match(/(\d+)만(\d{1,4})원?/);
  if (manRest) {
    const rest = manRest[2];
    const restValue = rest.length === 1 ? Number(rest) * 1000 : Number(rest);
    return Number(manRest[1]) * 10000 + restValue;
  }

  const manOnly = compact.match(/(\d+)만(?:원)?/);
  if (manOnly) {
    return Number(manOnly[1]) * 10000;
  }

  const withWon = compact.match(/(\d+)원/);
  if (withWon) {
    return Number(withWon[1]);
  }

  const candidates = [...compact.matchAll(/(\d{3,})/g)]
    .map((match) => Number(match[1]))
    .filter((value) => value >= 100 && value <= 100_000_000 && (value < 1900 || value > 2100));

  return candidates.length === 1 ? candidates[0] : null;
}

function looksLikeQuestion(text: string) {
  return /얼마야|얼마나 썼|총지출|총 지출|\?|인가요|알려줘|보여줘|궁금해|일까|더라/.test(text);
}

function isExpenseIntent(text: string) {
  if (looksLikeQuestion(text)) {
    return false;
  }
  return extractAmount(text) != null;
}

function localExpenseDraft(text: string, today: string, yesterday: string, dayBefore: string): ExpenseDraft | null {
  const amount = extractAmount(text);
  if (amount == null) {
    return null;
  }

  const date = /그제|그저께/.test(text) ? dayBefore : /어제/.test(text) ? yesterday : today;
  const description = text
    .replaceAll(/오늘|어제|그제|그저께/g, " ")
    .replaceAll(/\d[\d,]*\s*만\s*\d*\s*천?\s*원?/g, " ")
    .replaceAll(/\d[\d,]*\s*원/g, " ")
    .replaceAll(/\d{3,}/g, " ")
    .replaceAll(/썼어(?:요)?|썼다|나왔어(?:요)?|사용|지출/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, 40);

  return {
    date,
    amount,
    description: description || "지출",
    category: resolveCategory(null, description || text),
  };
}

function mondayOf(ymd: string) {
  const date = new Date(`${ymd}T12:00:00+09:00`);
  const weekday = date.getDay();
  const diff = weekday === 0 ? -6 : 1 - weekday;
  date.setDate(date.getDate() + diff);
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Seoul" });
}

function monthStart(ymd: string) {
  return `${ymd.slice(0, 7)}-01`;
}

function askAgainMessage(missing: ModelResponse["missing"]) {
  if (missing === "amount") {
    return "금액을 파악하지 못했어요. 얼마를 쓰셨는지 숫자로 알려 주세요.";
  }
  if (missing === "date") {
    return "날짜를 파악하지 못했어요. 오늘인지, 어제인지 알려 주세요.";
  }
  if (missing === "description") {
    return "어디에 쓰신 돈인지 내용을 알려 주세요. 예: 점심, 택시";
  }
  return "날짜나 금액을 정확히 파악하지 못했어요. 예: 오늘 점심 15,000원";
}

async function generateWithModel(
  genAI: GoogleGenerativeAI,
  modelName: string,
  prompt: string,
  useSchema: boolean,
) {
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: useSchema
      ? {
          responseMimeType: "application/json",
          responseSchema: {
            type: SchemaType.OBJECT,
            properties: {
              reply: { type: SchemaType.STRING },
              missing: { type: SchemaType.STRING, nullable: true },
                  expense: {
                    type: SchemaType.OBJECT,
                    nullable: true,
                    properties: {
                      date: { type: SchemaType.STRING },
                      amount: { type: SchemaType.INTEGER },
                      description: { type: SchemaType.STRING },
                      category: {
                        type: SchemaType.STRING,
                        format: "enum" as const,
                        enum: [...EXPENSE_CATEGORIES],
                      },
                    },
                    required: ["date", "amount", "description", "category"],
                  },
            },
            required: ["reply", "expense"],
          },
        }
      : {
          responseMimeType: "application/json",
        },
  });
  const result = await model.generateContent(prompt);
  return parseModelJson(result.response.text());
}

async function analyzeMessage(apiKey: string, prompt: string) {
  const genAI = new GoogleGenerativeAI(apiKey);
  let lastError: unknown;

  for (const useSchema of [true, false]) {
    for (const modelName of GEMINI_MODELS) {
      try {
        return await generateWithModel(genAI, modelName, prompt, useSchema);
      } catch (error) {
        lastError = error;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Gemini API 호출에 실패했습니다.");
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "GEMINI_API_KEY가 없습니다. .env.local을 확인하고 개발 서버를 재시작해 주세요." },
      { status: 500 },
    );
  }

  let body: { message?: string; history?: ChatTurn[] };
  try {
    body = (await request.json()) as { message?: string; history?: ChatTurn[] };
  } catch {
    return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }

  const message = body.message?.trim() ?? "";
  if (!message) {
    return Response.json({ error: "메시지를 입력해 주세요." }, { status: 400 });
  }

  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  const today = seoulYmd(0);
  const yesterday = seoulYmd(-1);
  const dayBefore = seoulYmd(-2);
  const thisMonthStart = monthStart(today);
  const thisWeekStart = mondayOf(today);

  const loaded = await supabase
    .from("expenses")
    .select("date, amount, description, category")
    .order("date", { ascending: false })
    .order("id", { ascending: false });

  let loadError = loaded.error;
  let expenseRows: Array<{
    date: string;
    amount: number;
    description: string;
    category?: string | null;
  }> = loaded.data ?? [];

  if (loadError && /category/i.test(loadError.message)) {
    const fallbackLoad = await supabase
      .from("expenses")
      .select("date, amount, description")
      .order("date", { ascending: false })
      .order("id", { ascending: false });
    loadError = fallbackLoad.error;
    expenseRows = fallbackLoad.data ?? [];
  }

  if (loadError) {
    return Response.json({
      reply: `지출 내역을 불러오지 못했어요. ${loadError.message}`,
      expense: null,
    });
  }

  if (!isExpenseIntent(message)) {
    const questionPrompt = `당신은 친근한 한국어 가계부 챗봇입니다. 저장된 지출 데이터를 보고 사용자 질문에 답하세요.

오늘(한국) = ${today}
어제 = ${yesterday}
그제 = ${dayBefore}
이번 주(월요일부터) = ${thisWeekStart} ~ ${today}
이번 달 = ${thisMonthStart} ~ ${today}

저장된 지출 데이터(JSON):
${JSON.stringify(expenseRows, null, 2)}

규칙:
- 숫자는 천 단위 쉼표를 넣고 "원"을 붙이세요. 예: 20,000원
- 데이터가 없으면 아직 기록이 없다고 알려 주세요.
- 추측으로 없는 지출을 만들지 마세요.
- 답변은 자연스럽고 친근한 한국어 2~4문장으로 하세요.
- JSON만 출력하세요. 형식: {"reply":"...","expense":null,"missing":null}

대화:
${history.map((turn) => `${turn.role === "user" ? "사용자" : "챗봇"}: ${turn.content}`).join("\n")}
사용자 질문: ${message}`;

    try {
      const parsed = await analyzeMessage(apiKey, questionPrompt);
      return Response.json({
        reply: /저장했어요/.test(parsed.reply)
          ? "아직 새 내역을 저장하지 않았어요. 저장하려면 '오늘 점심 8,000원'처럼 보내 주세요."
          : parsed.reply,
        expense: null,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "";
      return Response.json(
        {
          error: "질문을 분석하지 못했어요. 잠시 후 다시 시도해 주세요.",
          detail,
        },
        { status: 500 },
      );
    }
  }

  const prompt = `당신은 한국어 가계부 비서입니다. 사용자의 말에서 지출을 찾아 JSON으로만 답하세요.

날짜 기준(한국):
- 오늘 = ${today}
- 어제 = ${yesterday}
- 그제 = ${dayBefore}

반드시 지킬 규칙:
1. 지출이면 expense에 date(YYYY-MM-DD), amount(정수), description(짧은 내용), category를 넣으세요.
2. "2만 원"은 20000, "1만5천원"은 15000으로 변환하세요.
3. 날짜 표현이 없으면 date는 ${today} 를 사용하세요.
4. 날짜 또는 금액을 모르면 expense는 null, missing은 "date" 또는 "amount"로 두고 다시 물어보세요.
5. 내용만 없으면 missing은 "description"입니다.
6. category는 반드시 다음 중 하나만 고르세요: 식비, 교통, 쇼핑, 운동, 기타
   - 식비: 식사, 카페, 식당, 배달, 간식
   - 교통: 택시, 버스, 지하철, 주유, 주차
   - 쇼핑: 옷, 생필품, 온라인 주문
   - 운동: 헬스, PT, 필라테스, 수영
   - 그 외는 기타
7. 지출이 아닌 일상 대화면 expense=null, missing=null 로 짧게 답하세요.
8. reply는 한국어 한두 문장입니다. 아직 저장 전이므로 "저장했어요"라고 말하지 마세요.
9. JSON 외의 텍스트는 출력하지 마세요.

대화:
${history.map((turn) => `${turn.role === "user" ? "사용자" : "챗봇"}: ${turn.content}`).join("\n")}
사용자: ${message}`;

  try {
    const parsed = await analyzeMessage(apiKey, prompt);
    const fallback = localExpenseDraft(message, today, yesterday, dayBefore);
    const source = parsed.expense ?? fallback;

    if (!source) {
      return Response.json({
        reply: parsed.missing
          ? askAgainMessage(parsed.missing)
          : /저장했어요/.test(parsed.reply)
            ? "아직 저장하지 못했어요. 예: 오늘 점심 8,000원"
            : parsed.reply,
        expense: null,
      });
    }

    const draft: ExpenseDraft = {
      date: source.date,
      amount: source.amount,
      description: source.description,
      category: resolveCategory(parsed.expense?.category, message, source.description),
    };

    const saved = await saveExpense(draft);
    return Response.json(saved);
  } catch (error) {
    const fallback = localExpenseDraft(message, today, yesterday, dayBefore);
    if (fallback) {
      const saved = await saveExpense(fallback);
      return Response.json(saved);
    }

    const detail = error instanceof Error ? error.message : "";
    return Response.json(
      {
        error: "Gemini 연결에 문제가 있어요. 잠시 후 다시 시도해 주세요.",
        detail,
      },
      { status: 500 },
    );
  }
}
