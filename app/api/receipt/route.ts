import { GoogleGenerativeAI, SchemaType, type Part } from "@google/generative-ai";
import { EXPENSE_CATEGORIES, resolveCategory } from "@/lib/category";
import { insertExpense, type ExpenseDraft } from "@/lib/expenses";

export const dynamic = "force-dynamic";

const GEMINI_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash-latest", "gemini-1.5-flash"];
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

type ModelResponse = {
  reply: string;
  missing: "date" | "amount" | "description" | null;
  expense: ExpenseDraft | null;
};

function seoulYmd() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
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
        : "영수증에서 정보를 찾지 못했어요.",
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

async function analyzeReceipt(apiKey: string, parts: Part[]) {
  const genAI = new GoogleGenerativeAI(apiKey);
  let lastError: unknown;

  for (const useSchema of [true, false]) {
    for (const modelName of GEMINI_MODELS) {
      try {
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
            : { responseMimeType: "application/json" },
        });
        const result = await model.generateContent(parts);
        return parseModelJson(result.response.text());
      } catch (error) {
        lastError = error;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Gemini Vision API 호출에 실패했습니다.");
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "GEMINI_API_KEY가 없습니다." }, { status: 500 });
  }

  let body: { mimeType?: string; data?: string };
  try {
    body = (await request.json()) as { mimeType?: string; data?: string };
  } catch {
    return Response.json({ error: "요청 형식이 올바르지 않습니다." }, { status: 400 });
  }

  const mimeType = body.mimeType?.trim() ?? "";
  const data = body.data?.replace(/^data:image\/\w+;base64,/, "") ?? "";
  if (!ALLOWED_TYPES.has(mimeType) || !data) {
    return Response.json({ error: "JPEG, PNG, WEBP 사진만 올릴 수 있어요." }, { status: 400 });
  }

  const today = seoulYmd();
  const prompt = `이 이미지는 영수증입니다. 텍스트를 읽고 결제 정보를 JSON으로만 추출하세요.

오늘 날짜(한국) = ${today}

규칙:
- amount: 총 결제 금액(합계, 받을금액, 결제금액, Total). 개별 메뉴 가격이 아닙니다. 정수 원.
- date: 영수증 날짜 YYYY-MM-DD. 없으면 ${today}.
- description: 가게 이름(상호). 없으면 브랜드나 매장명.
- category: 반드시 식비, 교통, 쇼핑, 운동, 기타 중 하나. 식당·카페는 식비, 헬스장은 운동.
- 금액이나 가게 이름을 못 찾으면 expense는 null, missing은 "amount" 또는 "description".
- reply는 짧은 한국어. 아직 저장 전이므로 저장했다고 말하지 마세요.
- JSON 외 텍스트는 출력하지 마세요.

형식: {"reply":"...","missing":null,"expense":{"date":"YYYY-MM-DD","amount":12000,"description":"가게이름","category":"식비"}}`;

  try {
    const parsed = await analyzeReceipt(apiKey, [
      { text: prompt },
      { inlineData: { mimeType, data } },
    ]);

    if (!parsed.expense) {
      return Response.json({
        reply:
          parsed.missing === "amount"
            ? "영수증에서 결제 금액을 찾지 못했어요. 사진이 흐릿하면 다시 찍어 주세요."
            : parsed.missing === "description"
              ? "가게 이름을 찾지 못했어요. 상호가 보이게 다시 찍어 주세요."
              : parsed.reply,
        expense: null,
      });
    }

    const draft: ExpenseDraft = {
      date: parsed.expense.date,
      amount: parsed.expense.amount,
      description: parsed.expense.description,
      category: resolveCategory(parsed.expense.category, parsed.expense.description),
    };

    const { data: saved, error } = await insertExpense(draft);

    if (error || !saved) {
      const blockedByTrigger = error?.includes("WHERE clause");
      return Response.json({
        reply: blockedByTrigger
          ? "영수증은 읽었지만 저장이 막혔어요. SQL Editor에서 트리거를 고친 뒤 다시 올려 주세요."
          : `영수증은 읽었지만 저장하지 못했어요. ${error ?? "다시 한번 올려 주세요."}`,
        expense: null,
      });
    }

    return Response.json({
      reply: formatSavedReply(draft),
      expense: saved,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    return Response.json(
      {
        error: "영수증을 읽지 못했어요. 잠시 후 다시 시도해 주세요.",
        detail,
      },
      { status: 500 },
    );
  }
}
