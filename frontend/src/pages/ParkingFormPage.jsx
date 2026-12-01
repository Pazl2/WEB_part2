import { Link, useParams } from 'react-router-dom';

// Заглушка формы стоянки: один компонент и для создания (/parkings/new),
// и для редактирования (/parkings/:id/edit)
export default function ParkingFormPage() {
  const { id } = useParams();

  return (
    <section className="page">
      <div className="intro">
        <h1>{id ? `Редактирование стоянки №${id}` : 'Новая стоянка'}</h1>
      </div>
      <div className="card empty">Раздел в разработке</div>
      <div>
        <Link to={id ? `/parkings/${id}` : '/parkings'} className="btn btn-secondary btn-sm">
          ← Назад
        </Link>
      </div>
    </section>
  );
}
