import { useState, useEffect, useRef, useCallback } from 'react';
import { getErrorMessage } from '../api';
import { useAuth } from '../context/useAuth';
import { isCanceled } from '../utils/parkings';

// Загрузка данных с защитой от гонок: при смене key старый запрос отменяется
// (AbortController), устаревший ответ не применяется.
// fetcher(signal) возвращает промис с данными (не с ответом axios).
// Возвращает { data, loading, error, notFound, reload, refresh }:
//   reload  — повторить запрос со спиннером (кнопка «Повторить»);
//   refresh — тихо обновить данные без спиннера (после сохранения в модальном окне).
// 401 — токен недействителен, выходим из аккаунта; 404 — notFound.
// enabled = false — запрос не выполняется (например, некорректный id в адресе).
export default function useAsyncData(fetcher, key, { enabled = true } = {}) {
  const { logout } = useAuth();
  const [result, setResult] = useState({ requestKey: null, data: null, error: null, notFound: false });
  const [reloadTick, setReloadTick] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);

  const fetcherRef = useRef(fetcher);
  const lastRefreshTick = useRef(0);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  // Спиннер показывается, пока ответ получен не для текущего ключа и «повтора»;
  // тихое обновление (refreshTick) в ключ не входит, поэтому данные остаются на экране
  const requestKey = JSON.stringify([key, reloadTick]);

  useEffect(() => {
    if (!enabled) return undefined;
    const silent = refreshTick !== lastRefreshTick.current;
    lastRefreshTick.current = refreshTick;
    const controller = new AbortController();
    let cancelled = false;
    fetcherRef
      .current(controller.signal)
      .then((data) => {
        if (!cancelled) setResult({ requestKey, data, error: null, notFound: false });
      })
      .catch((err) => {
        if (isCanceled(err) || cancelled) return;
        const status = err.response && err.response.status;
        if (status === 401) logout();
        // При тихом обновлении ошибку не показываем: на экране остаются прежние данные
        if (silent) return;
        setResult((prev) => ({
          requestKey,
          data: prev.data,
          error: status === 404 ? null : getErrorMessage(err),
          notFound: status === 404,
        }));
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [requestKey, refreshTick, enabled, logout]);

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);
  const refresh = useCallback(() => setRefreshTick((n) => n + 1), []);

  const loading = enabled && result.requestKey !== requestKey;
  return { data: result.data, loading, error: result.error, notFound: result.notFound, reload, refresh };
}
