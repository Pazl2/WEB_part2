import { useState, useRef, useCallback, useEffect } from 'react';
import { reverseGeocode } from '../utils/osm';
import { isCanceled } from '../utils/parkings';

// Определение адреса точки по координатам (Nominatim) для форм стоянки и маршрута.
// resolve(lat, lng) возвращает { lat, lng, city, street, country, countryCode, displayName }
// или null: при ошибке (текст в error) и если запрос заменён более новым или отменён.
// Новый запрос отменяет предыдущий.
export default function useReverseGeocode() {
  const [state, setState] = useState({ busy: false, error: null });
  const controllerRef = useRef(null);

  const resolve = useCallback(async (lat, lng) => {
    if (controllerRef.current) controllerRef.current.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setState({ busy: true, error: null });
    try {
      const info = await reverseGeocode(lat, lng, { signal: controller.signal });
      if (controller.signal.aborted) return null;
      setState({ busy: false, error: null });
      return { lat, lng, ...info };
    } catch (err) {
      if (isCanceled(err) || controller.signal.aborted) return null;
      setState({ busy: false, error: err.message });
      return null;
    }
  }, []);

  const clearError = useCallback(() => setState((prev) => ({ ...prev, error: null })), []);

  // При закрытии окна незавершённый запрос отменяется
  useEffect(
    () => () => {
      if (controllerRef.current) controllerRef.current.abort();
    },
    []
  );

  return { resolve, busy: state.busy, error: state.error, clearError };
}
