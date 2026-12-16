// Actions registry: the "action" name in a botflow JSON maps to a function here.
import { getDailySales } from "./daily-sales.js";

export type ActionFn = (input: Record<string, unknown>) => Promise<unknown>;

export const actions: Record<string, ActionFn> = {
  getDailySales,
};