import React from "react";
import { supabase } from "../supabaseClient";
import type { Order } from "../types";
import { fetchPaged } from "../lib/pagination";

export function fetchOrders(year?: number) {
  return fetchPaged<Order>((from, to) => {
    const query = supabase.from("orders").select("*", { count: "exact" });
    if (year) query.gte("sowing_date", year + "-01-01").lt("sowing_date", (year + 1) + "-01-01");
    return query.order("sowing_date", { ascending: false }).order("id").range(from, to);
  });
}

export function useOrders() {
  const [orders, setOrders] = React.useState<Order[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState(false);
  const seq = React.useRef(0);
  const reload = React.useCallback(async () => {
    const request = ++seq.current;
    setLoading(true);
    try {
      const rows = await fetchOrders();
      if (request !== seq.current) return;
      setOrders(rows);
      setLoadError(false);
    } catch {
      if (request === seq.current) setLoadError(true);
    } finally {
      if (request === seq.current) setLoading(false);
    }
  }, []);
  React.useEffect(() => { void reload(); return () => { ++seq.current; }; }, [reload]);
  return { orders, loading, reload, setOrders, loadError };
}
