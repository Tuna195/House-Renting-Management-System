import { useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, Button } from 'antd';

function subscribeOnline(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}

export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine);

interface InstallPrompt extends Event {
  prompt: () => Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function PwaStatus() {
  const [installer, setInstaller] = useState<InstallPrompt>();
  const [showIOSHelp, setShowIOSHelp] = useState(false);
  const [installed, setInstalled] = useState(false);
  const online = useOnline();
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = matchMedia('(display-mode: standalone)').matches
    || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);

  useEffect(() => {
    const available = (event: Event) => {
      event.preventDefault();
      setInstaller(event as InstallPrompt);
    };
    const completed = () => {
      setInstalled(true);
      setInstaller(undefined);
    };
    window.addEventListener('beforeinstallprompt', available);
    window.addEventListener('appinstalled', completed);
    return () => {
      window.removeEventListener('beforeinstallprompt', available);
      window.removeEventListener('appinstalled', completed);
    };
  }, []);

  if (!online) return <Alert type="warning" banner title="Đang ngoại tuyến" />;
  if (standalone || installed || !import.meta.env.PROD || (!installer && !ios)) return null;
  return <Alert type="info" banner title={showIOSHelp
    ? 'Trong Safari, chọn Chia sẻ → Thêm vào MH chính → Thêm.'
    : 'Mở ứng dụng từ màn hình chính'}
    action={<Button size="small" onClick={async () => {
      if (!installer) {
        setShowIOSHelp((value) => !value);
        return;
      }
      try {
        const outcome = await installer.prompt();
        if (outcome.outcome === 'accepted') setInstalled(true);
      } finally {
        setInstaller(undefined);
      }
    }}>{showIOSHelp ? 'Đóng' : 'Cài ứng dụng'}</Button>} />;
}
