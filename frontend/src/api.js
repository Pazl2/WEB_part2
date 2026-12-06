import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  timeout: 10000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Ответ: { items, total, page, limit, totalPages, categoryCounts }
export const fetchPosts = (
  { search = '', tag = '', category = '', userId = '', sort = 'new', page = 1, limit } = {},
  config = {}
) =>
  api.get('/posts', {
    ...config,
    params: {
      ...(search ? { search } : {}),
      ...(tag ? { tag } : {}),
      ...(category ? { category } : {}),
      ...(userId !== '' && userId != null ? { userId } : {}),
      sort,
      page,
      ...(limit ? { limit } : {}),
    },
  });
export const addPost = (post) => api.post('/posts', post);
export const updatePost = (id, updated) => api.put(`/posts/${id}`, updated);
export const deletePost = (id) => api.delete(`/posts/${id}`);

// Стоянки. Ответ списка: { items, total, page, limit, totalPages, countries }.
// config — необязательные настройки axios (например, signal для отмены запроса).
export const fetchParkings = (
  { search = '', country = '', hasShower = false, hasSecurity = false, hasCafe = false, maxPrice = '', sort = 'new', page = 1, limit } = {},
  config = {}
) =>
  api.get('/parkings', {
    ...config,
    params: {
      ...(search ? { search } : {}),
      ...(country ? { country } : {}),
      ...(hasShower ? { hasShower: 'true' } : {}),
      ...(hasSecurity ? { hasSecurity: 'true' } : {}),
      ...(hasCafe ? { hasCafe: 'true' } : {}),
      ...(maxPrice !== '' ? { maxPrice } : {}),
      sort,
      page,
      ...(limit ? { limit } : {}),
    },
  });
// Маркеры для карты: массив { id, name, city, country, pricePerNight, latitude, longitude }
// только по стоянкам с координатами (не больше 500). Работают фильтры страны и удобств.
export const fetchParkingsMap = (
  { country = '', hasShower = false, hasSecurity = false, hasCafe = false } = {},
  config = {}
) =>
  api.get('/parkings/map', {
    ...config,
    params: {
      ...(country ? { country } : {}),
      ...(hasShower ? { hasShower: 'true' } : {}),
      ...(hasSecurity ? { hasSecurity: 'true' } : {}),
      ...(hasCafe ? { hasCafe: 'true' } : {}),
    },
  });
export const fetchParking = (id, config = {}) => api.get(`/parkings/${id}`, config);
export const createParking = (data) => api.post('/parkings', data);
export const updateParking = (id, data) => api.put(`/parkings/${id}`, data);
export const deleteParking = (id) => api.delete(`/parkings/${id}`);

// Маршруты. Ответ списка: { items, total, page, limit, totalPages, countries }.
// В каждом маршруте: user { id, username } и parkings [{ id, name, city, country, latitude, longitude }]
// (координаты — числа или null).
export const fetchRoutes = (
  { search = '', country = '', difficulty = '', sort = 'new', page = 1, limit } = {},
  config = {}
) =>
  api.get('/routes', {
    ...config,
    params: {
      ...(search ? { search } : {}),
      ...(country ? { country } : {}),
      ...(difficulty ? { difficulty } : {}),
      sort,
      page,
      ...(limit ? { limit } : {}),
    },
  });
export const fetchRoute = (id, config = {}) => api.get(`/routes/${id}`, config);
export const createRoute = (data) => api.post('/routes', data);
export const updateRoute = (id, data) => api.put(`/routes/${id}`, data);
export const deleteRoute = (id) => api.delete(`/routes/${id}`);

// Стоянки вдоль маршрута (только админ). path — [[широта, долгота], …] не длиннее 2000 точек
// (форма прореживает до 500), radiusKm — от 1 до 50. Ответ: [{ id, name, city, country, latitude,
// longitude, pricePerNight, distanceToRouteKm, positionKm }] по возрастанию positionKm.
export const fetchNearbyParkings = (path, radiusKm, config = {}) =>
  api.post('/routes/nearby-parkings', { path, radiusKm }, config);

export const addComment = (postId, text) =>
  api.post(`/posts/${postId}/comments`, { text });
export const likeComment = (postId, commentId) =>
  api.put(`/posts/${postId}/comments/${commentId}/like`);
export const unlikeComment = (postId, commentId) =>
  api.delete(`/posts/${postId}/comments/${commentId}/like`);
export const deleteComment = (postId, commentId) =>
  api.delete(`/posts/${postId}/comments/${commentId}`);

export const registerUser = (email, username, password) =>
  api.post('/auth/register', { email, username, password });
export const loginUser = (email, password) =>
  api.post('/auth/login', { email, password });
export const verifyCode = (email, code) =>
  api.post('/auth/verify-2fa', { email, code });
export const getMe = () => api.get('/auth/me');

// Профили. Публичный: { id, username, role, avatar, status, age, drivingExperience, karma,
// lastMessage: { text, createdAt } | null, createdAt }. Свой — то же плюс email и birthDate.
export const getUserProfile = (id, config = {}) => api.get(`/users/${id}/profile`, config);
export const getMyProfile = () => api.get('/users/me/profile');
// data: любые из avatar (data URL), status, birthDate («ГГГГ-ММ-ДД»), drivingExperience;
// null сбрасывает поле. Ответ — обновлённый личный профиль.
export const updateMyProfile = (data) => api.put('/users/me/profile', data);

export const getErrorMessage = (err) => {
  if (err.response) {
    const serverMessage = err.response.data && err.response.data.error;
    if (err.response.status >= 500) {
      return serverMessage || 'Ошибка сервера (500). Попробуйте позже';
    }
    return serverMessage || `Ошибка запроса (${err.response.status})`;
  }
  if (err.request) {
    return 'Сервер недоступен. Повторите попытку позже';
  }
  return err.message;
};
