import { supabase } from "../supabaseClient";

export const PUSH_CONSENT_STORAGE_KEY = "nursery_order_push_v2";

export async function savePushSubscription(userId: string, subscription: PushSubscription) {
  const { error } = await supabase.from("push_subscriptions").upsert({
    user_id: userId,
    endpoint: subscription.endpoint,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,endpoint" });
  if (error) throw new Error("알림 등록에 실패했습니다. 연결을 확인해 주세요.");
}

export async function disableOrderPush(userId: string) {
  if ("serviceWorker" in navigator) {
    const reg = await navigator.serviceWorker.getRegistration();
    const subscription = await reg?.pushManager?.getSubscription();
    if (subscription) {
      await subscription.unsubscribe();
      await supabase.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", subscription.endpoint);
    }
  }
  localStorage.removeItem(PUSH_CONSENT_STORAGE_KEY + "_" + userId);
}

export async function notifyOrder(orderId: string) {
  const { data, error } = await supabase.functions.invoke("nursery-order-push", { body: { orderId } });
  if (error || !data?.accepted || data.failed) throw new Error("알림 전송 확인 실패");
}
