import { useEffect } from 'react';
import { Link } from 'react-router-dom';

// Страница 404: любой адрес, которого нет в списке маршрутов
export default function NotFoundPage() {
  // Заголовок вкладки в едином формате «Раздел — EuroTruck»
  useEffect(() => {
    document.title = 'Страница не найдена — EuroTruck';
  }, []);

  return (
    <section className="page">
      <div className="intro">
        <h1>404 — страница не найдена</h1>
        <p>Такого адреса нет или страница была перемещена</p>
      </div>
      <div>
        <Link to="/" className="btn btn-primary">
          На главную
        </Link>
      </div>
    </section>
  );
}
