import { classifyExpense, type ExpenseCategory } from "@/lib/category";
import { supabase, type Expense } from "@/lib/supabase";

const FULL_SELECT = "id, created_at, date, amount, description, category";
const BASIC_SELECT = "id, created_at, date, amount, description";

export type ExpenseDraft = {
  date: string;
  amount: number;
  description: string;
  category: ExpenseCategory;
};

function withFallbackCategory(row: Omit<Expense, "category"> & { category?: string | null }): Expense {
  return {
    ...row,
    category: row.category || classifyExpense(row.description),
  };
}

function missingCategoryColumn(message: string) {
  return /category/i.test(message) || message.includes("PGRST204");
}

export async function insertExpense(draft: ExpenseDraft) {
  const payload = {
    date: draft.date,
    amount: draft.amount,
    description: draft.description,
    category: draft.category,
  };

  const inserted = await supabase.from("expenses").insert(payload).select(FULL_SELECT).single();
  if (!inserted.error && inserted.data) {
    return { data: withFallbackCategory(inserted.data), error: null };
  }

  if (inserted.error && missingCategoryColumn(inserted.error.message)) {
    const retry = await supabase
      .from("expenses")
      .insert({
        date: draft.date,
        amount: draft.amount,
        description: draft.description,
      })
      .select(BASIC_SELECT)
      .single();

    if (!retry.error && retry.data) {
      return { data: withFallbackCategory({ ...retry.data, category: draft.category }), error: null };
    }

    return { data: null, error: retry.error?.message ?? inserted.error.message };
  }

  return { data: null, error: inserted.error?.message ?? "저장에 실패했습니다." };
}

export async function listExpenses() {
  const withCategory = await supabase
    .from("expenses")
    .select(FULL_SELECT)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (!withCategory.error) {
    const raw = withCategory.data ?? [];
    void backfillEmptyCategories(raw);
    return { data: raw.map((row) => withFallbackCategory(row)), error: null };
  }

  if (!missingCategoryColumn(withCategory.error.message)) {
    return { data: [] as Expense[], error: withCategory.error.message };
  }

  const basic = await supabase
    .from("expenses")
    .select(BASIC_SELECT)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });

  if (basic.error) {
    return { data: [] as Expense[], error: basic.error.message };
  }

  return {
    data: (basic.data ?? []).map((row) => withFallbackCategory(row)),
    error: null,
  };
}

async function backfillEmptyCategories(rows: Array<{ id: number; description: string; category?: string | null }>) {
  const targets = rows.filter((row) => !row.category);
  await Promise.all(
    targets.map((row) =>
      supabase
        .from("expenses")
        .update({ category: classifyExpense(row.description) })
        .eq("id", row.id),
    ),
  );
}
