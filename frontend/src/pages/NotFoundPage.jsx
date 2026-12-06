import { Link } from 'react-router-dom';
import useDocumentTitle from '../hooks/useDocumentTitle';

// Страница 404: любой адрес, которого нет в списке маршрутов
// (в том числе удалённые /parkings/new, /routes/:id/edit и подобные)
export default function NotFoundPage() {
  useDocumentTitle('Страница не найдена');

  return (
    <section className="page page-detail">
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
