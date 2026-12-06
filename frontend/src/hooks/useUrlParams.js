import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

// Разбор одного параметра адресной строки по типу значения по умолчанию:
// число — целое ≥ 1, boolean — «true»/«1», строка — как есть.
function parseValue(raw, def) {
  if (typeof def === 'number') {
    const n = Number(raw);
    return raw !== null && Number.isInteger(n) && n >= 1 ? n : def;
  }
  if (typeof def === 'boolean') return raw === 'true' || raw === '1';
  return raw === null ? def : raw;
}

// Состояние списка в адресной строке (?search=...&page=2), чтобы после обновления
// страницы и по ссылке фильтры и номер страницы не терялись.
// defaults — объект «ключ → значение по умолчанию» (объявлять вне компонента, чтобы он был
// стабильным). Значения, равные значению по умолчанию, в адрес не попадают.
// Возвращает [values, update]; update(patch) сбрасывает страницу на первую,
// если среди изменений нет самого page.
export default function useUrlParams(defaults) {
  const [searchParams, setSearchParams] = useSearchParams();
  // setSearchParams в react-router меняется при каждом изменении адреса; хранить его в ref
  // нужно, чтобы update оставался стабильным и не перезапускал эффекты загрузки списков
  const setRef = useRef(setSearchParams);
  useEffect(() => {
    setRef.current = setSearchParams;
  });

  const values = useMemo(() => {
    const result = {};
    for (const [key, def] of Object.entries(defaults)) {
      result[key] = parseValue(searchParams.get(key), def);
    }
    return result;
  }, [searchParams, defaults]);

  const update = useCallback(
    (patch, { replace = true } = {}) => {
      setRef.current(
        (prev) => {
          const next = new URLSearchParams(prev);
          const merged = 'page' in defaults && !('page' in patch) ? { ...patch, page: 1 } : patch;
          for (const [key, value] of Object.entries(merged)) {
            if (value === defaults[key] || value === '' || value === false || value == null) {
              next.delete(key);
            } else {
              next.set(key, String(value));
            }
          }
          return next;
        },
        { replace }
      );
    },
    [defaults]
  );

  return [values, update];
}
