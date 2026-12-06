import { useState, useCallback, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

// Состояние уведомления для компонента Notification: { type, text }.
// notify и closeNotice стабильны (useCallback), поэтому таймер в Notification
// не перезапускается при каждом рендере страницы.
// Уведомление можно передать с другой страницы через navigate(path, { state: { notice } }):
// например, «Стоянка удалена» после перехода со страницы стоянки к списку.
export default function useNotice() {
  const location = useLocation();
  const navigate = useNavigate();
  const [notice, setNotice] = useState(() =>
    location.state && location.state.notice ? location.state.notice : null
  );

  // Переданное уведомление убираем из состояния истории, чтобы оно не вернулось при обновлении
  const hasPassedNotice = Boolean(location.state && location.state.notice);
  useEffect(() => {
    if (hasPassedNotice) navigate(location.pathname + location.search, { replace: true, state: null });
  }, [hasPassedNotice, navigate, location.pathname, location.search]);

  const notify = useCallback((text, type = 'error') => setNotice({ text, type }), []);
  const closeNotice = useCallback(() => setNotice(null), []);

  return { notice, notify, closeNotice };
}
