import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { createPortal } from 'react-dom';
import '../styles/modal.css';

// Элементы, на которые можно перейти клавишей Tab
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const getFocusable = (root) =>
  root ? [...root.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement) : [];

// Блокировка прокрутки страницы. Счётчик нужен, чтобы вложенные окна не снимали блокировку
// раньше времени; отступ справа компенсирует исчезнувшую полосу прокрутки (страница не «прыгает»).
let lockCount = 0;
let savedStyle = null;

function lockScroll() {
  lockCount += 1;
  if (lockCount > 1) return;
  const scrollbar = window.innerWidth - document.documentElement.clientWidth;
  savedStyle = { overflow: document.body.style.overflow, paddingRight: document.body.style.paddingRight };
  document.body.style.overflow = 'hidden';
  if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
}

function unlockScroll() {
  lockCount = Math.max(0, lockCount - 1);
  if (lockCount > 0 || !savedStyle) return;
  document.body.style.overflow = savedStyle.overflow;
  document.body.style.paddingRight = savedStyle.paddingRight;
  savedStyle = null;
}

// Модальное окно в портале (document.body).
//  - закрывается по Esc, клику по фону и крестику;
//  - блокирует прокрутку страницы, держит фокус внутри (фокус-ловушка) и возвращает его
//    на элемент, открывший окно; role="dialog" и aria-modal="true";
//  - на экранах до 640 px занимает весь экран (стили в styles/modal.css);
//  - если форма сообщила о несохранённых изменениях (setDirty(true)), закрытие требует
//    подтверждения.
// children — содержимое или функция ({ requestClose, setDirty }) => содержимое:
// requestClose закрывает окно с учётом подтверждения (для кнопки «Отмена»),
// setDirty сообщает о несохранённых изменениях.
// size: 'md' (по умолчанию) | 'lg' (широкие формы стоянки и маршрута).
export default function Modal({ title, onClose, size = 'md', children }) {
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const dialogRef = useRef(null);
  const confirmRef = useRef(null);
  const confirmBoxRef = useRef(null);
  const pressedOnBackdrop = useRef(false);
  const titleId = useId();
  const confirmTitleId = useId();
  const confirmTextId = useId();

  // Закрытие по инициативе пользователя: при несохранённых изменениях — через подтверждение
  const requestClose = useCallback(() => {
    if (dirty) setConfirming(true);
    else onClose();
  }, [dirty, onClose]);

  // Блокировка прокрутки и возврат фокуса на элемент, открывший окно
  useEffect(() => {
    const opener = document.activeElement;
    lockScroll();
    return () => {
      unlockScroll();
      if (opener && typeof opener.focus === 'function' && document.contains(opener)) opener.focus();
    };
  }, []);

  // Начальный фокус: на телефоне — на само окно (чтобы не открывать экранную клавиатуру),
  // иначе — на первое поле формы, а если полей нет — на первый доступный элемент
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const compact = window.matchMedia('(max-width: 640px)').matches;
    const body = dialog.querySelector('.dialog-body');
    const target = compact ? dialog : getFocusable(body)[0] || getFocusable(dialog)[0] || dialog;
    target.focus();
  }, []);

  // Подтверждение закрытия: фокус на безопасную кнопку «Продолжить редактирование»
  useEffect(() => {
    if (confirming && confirmRef.current) confirmRef.current.focus();
  }, [confirming]);

  // Если фокус ушёл за пределы окна (например, кликом по чату), возвращаем его внутрь
  useEffect(() => {
    const onFocusIn = (e) => {
      const dialog = dialogRef.current;
      if (dialog && !dialog.contains(e.target)) {
        (getFocusable(dialog)[0] || dialog).focus();
      }
    };
    document.addEventListener('focusin', onFocusIn);
    return () => document.removeEventListener('focusin', onFocusIn);
  }, []);

  // Предупреждение браузера при закрытии вкладки с несохранёнными изменениями
  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      // Esc в открытом списке Select закрывает только список (Select гасит событие сам)
      if (e.defaultPrevented) return;
      e.stopPropagation();
      if (confirming) setConfirming(false);
      else requestClose();
      return;
    }
    if (e.key !== 'Tab') return;

    // Фокус-ловушка: Tab и Shift+Tab ходят по кругу внутри окна
    // (пока открыто подтверждение — только внутри него)
    const scope = confirming ? confirmBoxRef.current : dialogRef.current;
    const items = getFocusable(scope);
    if (!scope || items.length === 0) {
      e.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !scope.contains(active) || active === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  // Клик по фону закрывает окно, только если и нажатие, и отпускание были на фоне
  // (выделение текста мышью с выходом за край окна его не закрывает)
  const handleBackdropMouseDown = (e) => {
    pressedOnBackdrop.current = e.target === e.currentTarget;
  };
  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget && pressedOnBackdrop.current && !confirming) requestClose();
    pressedOnBackdrop.current = false;
  };

  const content = typeof children === 'function' ? children({ requestClose, setDirty }) : children;

  return createPortal(
    <div className="dialog-backdrop" onMouseDown={handleBackdropMouseDown} onClick={handleBackdropClick}>
      <div
        ref={dialogRef}
        className={`dialog dialog-${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
      >
        <div className="dialog-head" inert={confirming}>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="dialog-close" aria-label="Закрыть окно" onClick={requestClose}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="dialog-body module-page" inert={confirming}>
          {content}
        </div>

        {confirming && (
          <div className="dialog-confirm-layer">
            <div
              ref={confirmBoxRef}
              className="dialog-confirm"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={confirmTitleId}
              aria-describedby={confirmTextId}
            >
              <h3 id={confirmTitleId}>Закрыть без сохранения?</h3>
              <p id={confirmTextId}>В форме есть несохранённые изменения. Если закрыть окно, они будут потеряны.</p>
              <div className="form-actions">
                <button ref={confirmRef} type="button" className="btn btn-primary" onClick={() => setConfirming(false)}>
                  Продолжить редактирование
                </button>
                <button type="button" className="btn btn-danger-outline" onClick={onClose}>
                  Закрыть без сохранения
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
