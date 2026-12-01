// Подключение JavaScript API Яндекс Карт 3.0 (глобальный объект ymaps3).
// Скрипт добавляется на страницу один раз: промис кэшируется, повторные вызовы
// возвращают тот же результат и второй <script> не создают. При ошибке кэш сбрасывается,
// чтобы можно было повторить попытку. Ключ берётся из VITE_YANDEX_MAPS_KEY
// (вшивается в сборку, в репозитории его нет). Все ошибки — Error с русским текстом.

const API_URL = 'https://api-maps.yandex.ru/v3/';
const LOAD_TIMEOUT_MS = 15000;

let ymapsPromise = null;

// Добавляет <script> и ждёт его загрузки; возвращает глобальный ymaps3
function injectScript(key) {
  return new Promise((resolve, reject) => {
    // Скрипт уже подключён (например, другим кодом или до горячей перезагрузки Vite)
    if (window.ymaps3) {
      resolve(window.ymaps3);
      return;
    }

    const script = document.createElement('script');
    script.src = `${API_URL}?apikey=${encodeURIComponent(key)}&lang=ru_RU`;
    script.async = true;

    const fail = (message) => {
      clearTimeout(timer);
      script.remove();
      reject(new Error(message));
    };
    const timer = setTimeout(
      () => fail('сервер Яндекс Карт не ответил вовремя'),
      LOAD_TIMEOUT_MS
    );

    script.onload = () => {
      clearTimeout(timer);
      if (window.ymaps3) resolve(window.ymaps3);
      else fail('скрипт Яндекс Карт загружен, но объект ymaps3 не найден');
    };
    script.onerror = () =>
      fail('не удалось загрузить скрипт Яндекс Карт (проверьте подключение к интернету)');

    document.head.appendChild(script);
  });
}

// Возвращает промис с готовым ymaps3 (после ymaps3.ready)
export function loadYmaps() {
  if (ymapsPromise) return ymapsPromise;

  const key = (import.meta.env.VITE_YANDEX_MAPS_KEY || '').trim();
  if (!key) {
    // Не кэшируем: после добавления ключа и перезапуска всё заработает без обновления кода
    return Promise.reject(new Error('не задан ключ Яндекс Карт (переменная VITE_YANDEX_MAPS_KEY)'));
  }

  ymapsPromise = injectScript(key)
    .then((ymaps3) =>
      ymaps3.ready.then(
        () => ymaps3,
        () => {
          throw new Error('Яндекс Карты не удалось инициализировать (проверьте ключ API)');
        }
      )
    )
    .catch((err) => {
      ymapsPromise = null;
      throw err;
    });
  return ymapsPromise;
}
