import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error("Supabase URL 또는 API Key가 설정되지 않았습니다.");
}

export const supabase = createClient(supabaseUrl, supabaseKey);

export type Expense = {
  id: number;
  created_at: string;
  date: string;
  amount: number;
  description: string;
};

export type ExpenseTotal = {
  id: number;
  total_amount: number;
  updated_at: string;
};
