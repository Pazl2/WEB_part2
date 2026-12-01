import { Link, useParams } from 'react-router-dom';

// Заглушка формы маршрута: один компонент и для создания (/routes/new),
// и для редактирования (/routes/:id/edit)
export default function RouteFormPage() {
  const { id } = useParams();

  return (
    <section className="page">
      <div className="intro">
        <h1>{id ? `Редактирование маршрута №${id}` : 'Новый маршрут'}</h1>
      </div>
      <div className="card empty">Раздел в разработке</div>
      <div>
        <Link to={id ? `/routes/${id}` : '/routes'} className="btn btn-secondary btn-sm">
          ← Назад
        </Link>
      </div>
    </section>
  );
}
