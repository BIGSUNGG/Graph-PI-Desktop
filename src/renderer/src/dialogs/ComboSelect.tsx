/**
 * 검색형 선택 — 버튼을 누르면 목록이 열리고, 입력하면 부분일치(대소문자 무시)로 좁힌다.
 * 목업 `#dialog` 안의 필드 스타일(`div.field > label.lbl`)을 그대로 쓰므로 여기서는 동작만 담당한다.
 * 키보드: ↑↓ 이동, Enter 선택, Esc 는 **팝업만** 닫는다.
 */
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { cx } from '../styles/cx.ts';
import { dlg } from '../styles/dialog.stylex.ts';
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
  /** 버튼의 `aria-describedby`(칸 아래 상태·오류 문구 id, 공백으로 여럿). */
  describedBy?: string;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  /** Esc 로 닫았을 때만 참 — 팝업 안 입력이 사라지므로 포커스를 트리거 버튼으로 되돌린다. */
  const refocus = useRef(false);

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

  // Esc 로 닫혔으면 포커스를 트리거 버튼으로 되돌린다(팝업 안 입력·항목이 사라져 포커스가 body 로 떨어지지 않게).
  useEffect(() => {
    if (open) return;
    if (!refocus.current) return;
    refocus.current = false;
    button.current?.focus();
  }, [open]);

  const pick = (option: SelectOption): void => {
    props.onChange(option.value);
    setOpen(false);
    setQuery('');
    setActive(0);
  };

  return (
    <div
      className={cx('combo', dlg.combo)}
      ref={wrap}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        // 팝업만 닫는다. DialogHost 의 window keydown 은 defaultPrevented 를 보고 다이얼로그를 닫지 않는다.
        // (React 합성 이벤트는 #root 에서 돌아 window 리스너보다 먼저 실행된다.)
        event.preventDefault();
        refocus.current = true;
        setOpen(false);
      }}
    >
      <button
        type="button"
        ref={button}
        className={cx('combo-btn', dlg.comboButton, open && dlg.comboButtonOpen)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={props.label}
        aria-describedby={props.describedBy}
        onClick={() => {
          setOpen((was) => !was);
        }}
      >
        <span className={cx('combo-val', dlg.comboValue)}>{current?.label ?? props.placeholder ?? '선택'}</span>
        <span className={cx('combo-caret', dlg.comboCaret)} aria-hidden="true">
          ▾
        </span>
      </button>

      {open ? (
        <div className={cx('combo-pop', dlg.comboPopover)} role="listbox" aria-label={props.label}>
          <input
            ref={input}
            className={cx('combo-input', dlg.comboInput)}
            // 목록 검색 입력의 접근 가능한 이름(placeholder 는 이름이 아니다).
            aria-label={`${props.label} 검색`}
            value={query}
            placeholder="이름으로 검색"
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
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
          <div className={cx('combo-list', dlg.comboList)}>
            {items.length === 0 ? <div className={cx('combo-empty', dlg.comboEmpty)}>일치하는 항목이 없습니다</div> : null}
            {items.map((option, index) => (
              <button
                key={`${option.value}|${option.label}`}
                type="button"
                role="option"
                aria-selected={option.value === props.value}
                className={cx('combo-item', dlg.comboItem, index === active && dlg.comboItemActive, option.value === props.value && dlg.comboItemSelected)}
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
