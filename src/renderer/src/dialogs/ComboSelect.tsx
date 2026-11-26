/**
 * 검색형 선택 — 버튼을 누르면 목록이 열리고, 입력하면 부분일치(대소문자 무시)로 좁힌다.
 * 목업 `#dialog` 안의 필드 스타일(`div.field > label.lbl`)을 그대로 쓰므로 여기서는 동작만 담당한다.
 * 키보드: ↑↓ 이동, Enter 선택, Esc 닫기.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { SelectOption } from '../../../shared/contract/index.ts';

export function ComboSelect(props: {
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  label: string;
  /** 값이 비었을 때 버튼에 보이는 문구. */
  placeholder?: string;
  /** 목록 맨 위에 두는 '지정 안 함' 선택지. 값은 ''. */
  emptyLabel?: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  const items = useMemo<SelectOption[]>(() => {
    const all = props.emptyLabel === undefined ? [...props.options] : [{ value: '', label: props.emptyLabel }, ...props.options];
    const needle = query.trim().toLowerCase();
    if (needle === '') return all;
    return all.filter((option) => option.label.toLowerCase().includes(needle));
  }, [props.options, props.emptyLabel, query]);

  const current = props.options.find((option) => option.value === props.value);

  // 바깥 클릭이면 닫는다. 목록이 열려 있을 때만 리스너를 붙인다.
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      if (wrap.current !== null && !wrap.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  // 열 때마다 입력창에 포커스를 준다(목록을 보면서 바로 타이핑).
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const pick = (option: SelectOption): void => {
    props.onChange(option.value);
    setOpen(false);
    setQuery('');
    setActive(0);
  };

  return (
    <div className="combo" ref={wrap}>
      <button
        type="button"
        className={open ? 'combo-btn on' : 'combo-btn'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={props.label}
        onClick={() => {
          setOpen((was) => !was);
        }}
      >
        <span className="combo-val">{current?.label ?? props.placeholder ?? '선택'}</span>
        <span className="combo-caret" aria-hidden="true">
          ▾
        </span>
      </button>

      {open ? (
        <div className="combo-pop" role="listbox" aria-label={props.label}>
          <input
            ref={input}
            className="combo-input"
            value={query}
            placeholder="이름으로 검색"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setOpen(false);
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((index) => Math.min(index + 1, items.length - 1));
              }
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((index) => Math.max(index - 1, 0));
              }
              if (event.key === 'Enter') {
                event.preventDefault();
                const option = items[active];
                if (option !== undefined) pick(option);
              }
            }}
          />
          <div className="combo-list">
            {items.length === 0 ? <div className="combo-empty">일치하는 항목이 없습니다</div> : null}
            {items.map((option, index) => (
              <button
                key={`${option.value}|${option.label}`}
                type="button"
                role="option"
                aria-selected={option.value === props.value}
                className={index === active ? 'combo-item on' : 'combo-item'}
                onMouseEnter={() => {
                  setActive(index);
                }}
                onClick={() => {
                  pick(option);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
