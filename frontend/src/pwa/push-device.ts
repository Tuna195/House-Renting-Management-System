export const PUSH_DEVICE_CACHE = 'hrms-push-device';
export const PUSH_DEVICE_PATH = '/push-device';

export async function clearPushDevice() {
  if (!('caches' in globalThis)) return;
  await caches.delete(PUSH_DEVICE_CACHE);
  const registration = await navigator.serviceWorker?.getRegistration();
  const notifications = await registration?.getNotifications();
  notifications?.forEach((notification) => notification.close());
  const subscription = await registration?.pushManager?.getSubscription();
  if (subscription) await subscription.unsubscribe();
}
