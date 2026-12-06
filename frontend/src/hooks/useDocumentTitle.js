import { useEffect } from 'react';

// Заголовок вкладки в едином формате «Раздел — EuroTruck».
// Вызывается на каждой странице; пустое значение оставляет просто «EuroTruck».
export default function useDocumentTitle(section) {
  useEffect(() => {
    document.title = section ? `${section} — EuroTruck` : 'EuroTruck';
  }, [section]);
}
