import './App.css';
import { Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import ForumPage from './pages/ForumPage';
import ParkingsPage from './pages/ParkingsPage';
import ParkingDetailPage from './pages/ParkingDetailPage';
import RoutesPage from './pages/RoutesPage';
import RouteDetailPage from './pages/RouteDetailPage';
import ProfilePage from './pages/ProfilePage';
import UserPage from './pages/UserPage';
import NotFoundPage from './pages/NotFoundPage';

// Создание и редактирование стоянок и маршрутов выполняется в модальных окнах прямо
// на страницах списка и деталей (только админ), поэтому отдельных адресов /new и /edit нет.
// Мой профиль (/profile) доступен только после входа (ProtectedRoute), публичный профиль
// (/users/:id) — всем.
export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ForumPage />} />

        <Route path="parkings" element={<ParkingsPage />} />
        <Route path="parkings/:id" element={<ParkingDetailPage />} />

        <Route path="routes" element={<RoutesPage />} />
        <Route path="routes/:id" element={<RouteDetailPage />} />

        <Route
          path="profile"
          element={
            <ProtectedRoute>
              <ProfilePage />
            </ProtectedRoute>
          }
        />
        <Route path="users/:id" element={<UserPage />} />

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
