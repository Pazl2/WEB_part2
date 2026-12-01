import { Link, useParams } from 'react-router-dom';

// Заглушка страницы одного маршрута
export default function RouteDetailPage() {
  const { id } = useParams();

  return (
    <section className="page">
      <div className="intro">
        <h1>Маршрут №{id}</h1>
      </div>
      <div className="card empty">Раздел в разработке</div>
      <div>
        <Link to="/routes" className="btn btn-secondary btn-sm">
          ← К списку маршрутов
        </Link>
      </div>
    </section>
  );
}
