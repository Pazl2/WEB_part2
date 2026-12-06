import { useState, useRef, useEffect, useId } from 'react';
import { searchPlace } from '../utils/osm';
import { isCanceled } from '../utils/parkings';

// Поиск места по названию (Nominatim). Запрос уходит только по Enter или кнопке «Найти»,
// а не на каждое нажатие клавиши (требование политики сервиса). Результаты — список кнопок;
// клик по результату вызывает onSelect(place), place = { lat, lng, city, street, country, countryCode, displayName }.
// Компонент не <form>: он используется внутри форм, поэтому Enter здесь не отправляет внешнюю форму.
//   label       — подпись поля
//   placeholder — подсказка в поле
export default function PlaceSearch({ label = 'Поиск места', placeholder = 'Например: Минск, Берлин или адрес', onSelect }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null); // null — поиск ещё не запускался
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const controllerRef = useRef(null);
  const listId = useId();

  useEffect(
    () => () => {
      if (controllerRef.current) controllerRef.current.abort();
    },
    []
  );

  const runSearch = async () => {
    if (busy) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError(null);
    try {
      const found = await searchPlace(query, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setResults(found);
    } catch (err) {
      if (isCanceled(err) || controller.signal.aborted) return;
      setResults(null);
      setError(err.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault(); // Enter запускает поиск, а не отправляет форму вокруг
      runSearch();
    }
  };

  const handleSelect = (place) => {
    setResults(null);
    setQuery('');
    onSelect(place);
  };

  return (
    <div className="place-search">
      <label className="field">
        <span>{label}</span>
        <div className="place-search-row">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            aria-controls={results ? listId : undefined}
            autoComplete="off"
          />
          <button type="button" className="btn btn-secondary" onClick={runSearch} disabled={busy}>
            {busy ? 'Поиск...' : 'Найти'}
          </button>
        </div>
      </label>
      <small className="field-hint">Нажмите Enter или «Найти», затем выберите результат. Можно просто кликнуть по карте.</small>

      {error && (
        <small className="form-error" role="alert">
          {error}
        </small>
      )}

      {results && results.length === 0 && (
        <small className="field-hint" role="status">
          Ничего не найдено. Уточните запрос или выберите точку кликом по карте.
        </small>
      )}

      {results && results.length > 0 && (
        <ul id={listId} className="place-results">
          {results.map((place, index) => (
            <li key={`${place.lat},${place.lng},${index}`}>
              <button type="button" className="place-result" onClick={() => handleSelect(place)}>
                {place.displayName}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
