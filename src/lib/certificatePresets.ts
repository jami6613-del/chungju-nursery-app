import React from "react";
import { supabase } from "../supabaseClient";

interface Contact { address: string; birthId?: string; businessNumber?: string; contact: string }
interface Entry { name: string; orderer: string }

export function useDirectory(enabled: boolean) {
  const [entries, setEntries] = React.useState<Entry[]>([]);
  const [status, setStatus] = React.useState("loading");
  const [attempt, retry] = React.useReducer(n => n + 1, 0);
  React.useEffect(() => {
    let active = true;
    setEntries([]);
    if (!enabled) return;
    setStatus("loading");
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("certificate_directory");
        if (error || !data?.length) throw new Error();
        if (active) { setEntries(data); setStatus("ready"); }
      } catch { if (active) setStatus("failed"); }
    })();
    return () => { active = false; };
  }, [enabled, attempt]);
  const directory = React.useMemo(() => new Map(entries.map(e => [e.name, e.orderer])), [entries]);
  const presetNames = React.useMemo(() => Array.from(directory.keys()), [directory]);
  const excluded = React.useMemo(() => new Set(entries.filter(e => e.name !== e.orderer).map(e => e.orderer)), [entries]);
  return {
    directory, excluded, presetNames, retry, status: enabled ? status : "ready",
    getOrdererForCertificate: (name: string) => directory.get(name.trim()) ?? name.trim(),
  };
}

export async function loadContact(wanted: string): Promise<Contact> {
  const { data, error } = await supabase.rpc("certificate_contact", { wanted: wanted.trim() });
  if (error || !data) throw new Error("고객 정보를 불러오지 못했습니다.");
  return data;
}
export async function loadStamp(): Promise<string> {
  const { data, error } = await supabase.rpc("certificate_stamp");
  if (error || !data) throw new Error("직인을 불러오지 못했습니다. 발급 권한과 연결을 확인해 주세요.");
  return "data:image/png;base64," + data;
}
