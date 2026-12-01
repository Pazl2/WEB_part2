import './App.css';
import { Routes, Route } from 'react-router-dom';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import ForumPage from './pages/ForumPage';
import ParkingsPage from './pages/ParkingsPage';
import ParkingDetailPage from './pages/ParkingDetailPage';
import ParkingFormPage from './pages/ParkingFormPage';
import RoutesPage from './pages/RoutesPage';
import RouteDetailPage from './pages/RouteDetailPage';
import RouteFormPage from './pages/RouteFormPage';
import NotFoundPage from './pages/NotFoundPage';

// Только таблица маршрутов. Страницы создания и редактирования доступны лишь
// после входа (ProtectedRoute); «new» объявлен до «:id», чтобы не считаться идентификатором.
export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<ForumPage />} />

        <Route path="parkings" element={<ParkingsPage />} />
        <Route
          path="parkings/new"
          element={
            <ProtectedRoute>
              <ParkingFormPage />
            </ProtectedRoute>
          }
        />
        <Route path="parkings/:id" element={<ParkingDetailPage />} />
        <Route
          path="parkings/:id/edit"
          element={
            <ProtectedRoute>
              <ParkingFormPage />
            </ProtectedRoute>
          }
        />

        <Route path="routes" element={<RoutesPage />} />
        <Route
          path="routes/new"
          element={
            <ProtectedRoute>
              <RouteFormPage />
            </ProtectedRoute>
          }
        />
        <Route path="routes/:id" element={<RouteDetailPage />} />
        <Route
          path="routes/:id/edit"
          element={
            <ProtectedRoute>
              <RouteFormPage />
            </ProtectedRoute>
          }
        />

        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
