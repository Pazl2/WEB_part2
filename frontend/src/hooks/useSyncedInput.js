import { useState, useRef, useEffect, useCallback } from 'react';

// Текстовое поле, значение которого живёт в адресной строке. Ввод показывается сразу,
// а в адрес (commit) попадает с задержкой — как раньше работал debounce поиска.
// Если адрес изменился снаружи (кнопка «Назад», сброс фильтров), поле берёт новое значение.
export default function useSyncedInput(urlValue, commit, delay = 500) {
  const [value, setValue] = useState(urlValue);
  const [seenUrl, setSeenUrl] = useState(urlValue);
  const timer = useRef(null);

  // Синхронизация с адресом прямо во время рендера (штатный приём React вместо эффекта)
  if (urlValue !== seenUrl) {
    setSeenUrl(urlValue);
    setValue(urlValue);
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  const onChange = useCallback(
    (next) => {
      setValue(next);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => commit(next), delay);
    },
    [commit, delay]
  );

  return [value, onChange];
}
