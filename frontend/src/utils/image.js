import { PROFILE_LIMITS, dataUrlBytes } from './profile';

// Сжатие аватара на клиенте: картинка вписывается в квадрат 256×256 (по центру, лишнее по краям
// обрезается) и сохраняется в JPEG. Сервер принимает аватар до 150 КБ.

export const AVATAR_SIZE = 256;
const START_QUALITY = 0.85;
const MIN_QUALITY = 0.5;
const MAX_SOURCE_BYTES = 10 * 1024 * 1024; // исходный файл больше 10 МБ даже не разбираем

// Загрузка файла как изображения (createImageBitmap, а при его отсутствии — через <img>)
function loadImage(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file).catch(() => {
      throw new Error('Не удалось прочитать изображение: файл повреждён или не является картинкой');
    });
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось прочитать изображение: файл повреждён или не является картинкой'));
    };
    img.src = url;
  });
}

// Возвращает data URL готового JPEG 256×256. Ошибки — Error с русским текстом.
export async function compressAvatar(file) {
  if (!file.type.startsWith('image/')) throw new Error('Выберите файл изображения (JPEG, PNG или WebP)');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('Файл слишком большой: максимум 10 МБ');

  const image = await loadImage(file);
  const width = image.width;
  const height = image.height;
  if (!width || !height) throw new Error('Не удалось определить размер изображения');

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_SIZE;
  canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не поддерживает обработку изображений');

  // JPEG не хранит прозрачность: подкладываем белый фон
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  // Берём центральный квадрат исходной картинки
  const side = Math.min(width, height);
  ctx.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  if (typeof image.close === 'function') image.close();

  // Обычно 256×256 при качестве 0.85 весит 20–40 КБ; если картинка сложная — снижаем качество
  for (let quality = START_QUALITY; quality >= MIN_QUALITY - 0.001; quality -= 0.1) {
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (!dataUrl.startsWith('data:image/jpeg')) break;
    if (dataUrlBytes(dataUrl) <= PROFILE_LIMITS.AVATAR_MAX_BYTES) return dataUrl;
  }
  throw new Error(`Не удалось сжать изображение до ${PROFILE_LIMITS.AVATAR_MAX_BYTES / 1024} КБ: выберите другое`);
}
