import { useState, useId } from 'react';
import '../styles/layout.css';

// Двухколоночная раскладка страниц «Форум», «Маршруты», «Стоянки»:
// слева sticky-сайдбар с фильтрами, справа лента или карточки (children).
// На экранах до 900 px сайдбар превращается в сворачиваемую панель «Фильтры» над списком.
//   filters      — поля фильтров (поиск, списки, флажки)
//   activeCount  — сколько фильтров включено (значок на кнопке «Фильтры»)
//   onReset      — сброс всех фильтров; кнопка видна, пока что-то включено
//   scrollable   — ограничить высоту сайдбара окном и дать ему прокрутку (длинные панели;
//                  для панелей с выпадающим списком Select не нужно: меню обрезалось бы)
export default function ListLayout({ filters, activeCount = 0, onReset, scrollable = false, children }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();

  return (
    <div className="list-layout">
      <aside className={scrollable ? 'filters filters-scroll' : 'filters'} aria-label="Фильтры">
        <button
          type="button"
          className="btn btn-secondary filters-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
        >
          <span>Фильтры</span>
          {activeCount > 0 && <span className="filters-count">{activeCount}</span>}
          <svg className="filters-arrow" viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 8l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        <div id={bodyId} className={open ? 'filters-body filters-body-open' : 'filters-body'}>
          <div className="card filters-card">
            {filters}
            {activeCount > 0 && onReset && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={onReset}>
                Сбросить фильтры
              </button>
            )}
          </div>
        </div>
      </aside>

      <div className="list-main">{children}</div>
    </div>
  );
}
