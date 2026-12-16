// Action: daily sales for one day: totals + top orders. Plain code, no AI.
import { fetchWooOrders } from "../woo/orders.js";
import { settings } from "../agent-config.js";

const round = (n: number) => Math.round(n * 100) / 100;

// "today" / "yesterday" in the store's time zone (WOO_TIMEZONE, default UTC), or a YYYY-MM-DD date.
function resolveDay(value: string): string | null {
  const v = value.trim().toLowerCase();
  const timeZone = process.env.WOO_TIMEZONE || "UTC";
  const dayIn = (offsetDays: number) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date(Date.now() + offsetDays * 86_400_000));
  if (v === "today") return dayIn(0);
  if (v === "yesterday") return dayIn(-1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))) return v;
  return null;
}

export async function getDailySales(input: Record<string, unknown>) {
  const date = resolveDay(String(input.day ?? ""));
  if (!date) return { ok: false, message: "Please enter a date as YYYY-MM-DD, for example 2026-12-15." };

  const orders = await fetchWooOrders(date, date);
  const total = orders.reduce((s, o) => s + Number(o.total), 0);
  const refunds = orders.reduce((s, o) => s + o.refunds.reduce((r, x) => r + Math.abs(Number(x.total)), 0), 0);
  const items = orders.reduce((s, o) => s + o.line_items.reduce((q, li) => q + li.quantity, 0), 0);
  const limit = settings.limits?.maxTableRows ?? 10;

  return {
    ok: true,
    date,
    currency: orders[0]?.currency ?? "",
    summary: {
      revenue: round(total),
      orders: orders.length,
      items,
      averageOrder: orders.length ? round(total / orders.length) : 0,
      refunds: round(refunds),
    },
    topOrders: orders
      .map((o) => ({
        id: o.id,
        status: o.status,
        total: round(Number(o.total)),
        payment: o.payment_method_title || "Unknown",
        items: o.line_items.reduce((s, li) => s + li.quantity, 0),
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, limit),
  };
}