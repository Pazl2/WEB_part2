import { useState } from 'react';
import { formatRelativeTime, formatDateTime } from '../utils/profile';

// Относительное время («5 минут назад»); полная дата и время — в подсказке и атрибуте datetime.
// Момент «сейчас» фиксируется при первом показе: значение не «дёргается» при каждом рендере.
export default function RelativeTime({ value }) {
  const [now] = useState(() => Date.now());
  return (
    <time dateTime={new Date(value).toISOString()} title={formatDateTime(value)}>
      {formatRelativeTime(value, now)}
    </time>
  );
}
