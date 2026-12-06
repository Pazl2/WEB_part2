// Права на клиенте — только для показа кнопок. Реальные права проверяет сервер
// (backend/utils/permissions.js и middleware/requireAdmin.js).

export const isAdmin = (user) => Boolean(user) && user.role === 'admin';

// Создавать, редактировать и удалять стоянки и маршруты может только админ
export const canManageParkings = isAdmin;
export const canManageRoutes = isAdmin;
