"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CATEGORY_COLORS, classifyExpense } from "@/lib/category";
import type { Expense } from "@/lib/supabase";

function formatAmount(value: number) {
  return new Intl.NumberFormat("ko-KR").format(value);
}

function expenseCategory(expense: Expense) {
  return expense.category || classifyExpense(expense.description);
}

function lastSixMonths() {
  const months: string[] = [];
  const now = new Date();
  for (let offset = 5; offset >= 0; offset -= 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    months.push(`${year}-${month}`);
  }
  return months;
}

function monthLabel(value: string) {
  return `${Number(value.slice(5, 7))}월`;
}

export default function ExpenseCharts({ expenses }: { expenses: Expense[] }) {
  const monthlyData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const expense of expenses) {
      const key = expense.date.slice(0, 7);
      totals.set(key, (totals.get(key) ?? 0) + Number(expense.amount || 0));
    }
    return lastSixMonths().map((month) => ({
      month,
      label: monthLabel(month),
      total: totals.get(month) ?? 0,
    }));
  }, [expenses]);

  const categoryData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const expense of expenses) {
      const category = expenseCategory(expense);
      totals.set(category, (totals.get(category) ?? 0) + Number(expense.amount || 0));
    }
    const total = [...totals.values()].reduce((sum, value) => sum + value, 0);
    return [...totals.entries()]
      .map(([name, value]) => ({
        name,
        value,
        percent: total > 0 ? Math.round((value / total) * 100) : 0,
      }))
      .filter((item) => item.value > 0)
      .sort((left, right) => right.value - left.value);
  }, [expenses]);

  if (expenses.length === 0) {
    return <p className="py-6 text-center text-[13px] text-muted">차트를 그릴 지출이 아직 없습니다.</p>;
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl bg-white px-3 py-3">
        <p className="mb-2 px-1 text-[13px] font-medium text-muted">월별 총 지출</p>
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthlyData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#ececee" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#86868b" }} axisLine={false} tickLine={false} />
              <YAxis
                tick={{ fontSize: 11, fill: "#86868b" }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(value: number) => (value >= 10000 ? `${Math.round(value / 10000)}만` : `${value}`)}
              />
              <Tooltip
                formatter={(value) => [`${formatAmount(Number(value ?? 0))}원`, "총 지출"]}
                contentStyle={{ borderRadius: 12, border: "none", boxShadow: "0 8px 24px rgba(0,0,0,0.08)" }}
              />
              <Bar dataKey="total" fill="#0071e3" radius={[8, 8, 0, 0]} maxBarSize={28} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-2xl bg-white px-3 py-3">
        <p className="mb-2 px-1 text-[13px] font-medium text-muted">카테고리별 지출</p>
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={categoryData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={36}
                outerRadius={62}
                paddingAngle={2}
              >
                {categoryData.map((item) => (
                  <Cell key={item.name} fill={CATEGORY_COLORS[item.name as keyof typeof CATEGORY_COLORS] ?? "#8e8e93"} />
                ))}
              </Pie>
              <Tooltip
                formatter={(value, _name, item) => {
                  const percent = Number(item?.payload?.percent ?? 0);
                  return `${formatAmount(Number(value ?? 0))}원 (${percent}%)`;
                }}
                contentStyle={{ borderRadius: 12, border: "none", boxShadow: "0 8px 24px rgba(0,0,0,0.08)" }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 px-1">
          {categoryData.map((item) => (
            <li key={item.name} className="flex items-center gap-1.5 text-[13px] text-muted">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: CATEGORY_COLORS[item.name as keyof typeof CATEGORY_COLORS] ?? "#8e8e93" }}
              />
              {item.name}{" "}
              <span className="text-[15px] font-extrabold tabular-nums text-foreground">{item.percent}%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
