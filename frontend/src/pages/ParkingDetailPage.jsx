import { Link, useParams } from 'react-router-dom';

// Заглушка страницы одной стоянки
export default function ParkingDetailPage() {
  const { id } = useParams();

  return (
    <section className="page">
      <div className="intro">
        <h1>Стоянка №{id}</h1>
      </div>
      <div className="card empty">Раздел в разработке</div>
      <div>
        <Link to="/parkings" className="btn btn-secondary btn-sm">
          ← К списку стоянок
        </Link>
      </div>
    </section>
  );
}
