export const EXPENSE_CATEGORIES = ["식비", "교통", "쇼핑", "운동", "기타"] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const CATEGORY_COLORS: Record<ExpenseCategory, string> = {
  식비: "#0071e3",
  교통: "#e6c200",
  쇼핑: "#34c759",
  운동: "#ff8c32",
  기타: "#8e8e93",
};

export function isExpenseCategory(value: string | null | undefined): value is ExpenseCategory {
  return EXPENSE_CATEGORIES.includes(value as ExpenseCategory);
}

export function normalizeCategory(value: string | null | undefined): ExpenseCategory {
  return isExpenseCategory(value) ? value : "기타";
}

export function classifyExpense(text: string): ExpenseCategory {
  const compact = text.replaceAll(/\s/g, "");
  if (/점심|저녁|아침|식사|밥|커피|카페|식비|분식|치킨|피자|배달|김밥|국밥|편의점|마트|간식|식당|음식|버거|라면|베이커리/.test(compact)) {
    return "식비";
  }
  if (/택시|버스|지하철|교통|주유|주차|기차|항공|우버|카카오T|KTX/.test(compact)) {
    return "교통";
  }
  if (/쇼핑|옷|패션|쿠팡|무신사|백화점|다이소/.test(compact)) {
    return "쇼핑";
  }
  if (/운동|헬스|헬스장|PT|필라테스|요가|수영|클라이밍|골프|축구|러닝|체육|짐/.test(compact)) {
    return "운동";
  }
  return "기타";
}

export function resolveCategory(modelValue: string | null | undefined, ...hints: string[]) {
  if (isExpenseCategory(modelValue)) {
    return modelValue;
  }
  return classifyExpense(hints.filter(Boolean).join(" "));
}
