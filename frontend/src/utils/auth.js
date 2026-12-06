// Вспомогательные функции окна входа.

// Частично скрывает адрес почты: petrov@gmail.com → p***@gmail.com
export function maskEmail(email) {
  const value = String(email || '').trim();
  const at = value.lastIndexOf('@');
  if (at < 1) return value;
  return `${value[0]}***${value.slice(at)}`;
}

// Текст под формой после запроса кода: зависит от способа доставки,
// который сообщил backend (delivery: 'email' | 'console')
export function codeSentMessage(delivery, email) {
  if (delivery === 'console') return 'Код выведен в консоль сервера (режим разработки)';
  return `Код отправлен на почту ${maskEmail(email)}. Проверьте также папку «Спам»`;
}
