import './App.css';
import { Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import ForumPage from './pages/ForumPage';
import ParkingsPage from './pages/ParkingsPage';
import ParkingDetailPage from './pages/ParkingDetailPage';
import RoutesPage from './pages/RoutesPage';
import RouteDetailPage from './pages/RouteDetailPage';
import NotFoundPage from './pages/NotFoundPage';

// Создание и редактирование стоянок и маршрутов выполняется в модальных окнах прямо
// на страницах списка и деталей (только админ), поэтому отдельных адресов /new и /edit нет.
// Компонент ProtectedRoute остаётся в components/ — он понадобится для страницы /profile.
export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ForumPage />} />

        <Route path="parkings" element={<ParkingsPage />} />
        <Route path="parkings/:id" element={<ParkingDetailPage />} />

        <Route path="routes" element={<RoutesPage />} />
        <Route path="routes/:id" element={<RouteDetailPage />} />

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
