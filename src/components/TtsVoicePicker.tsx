import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isImeComposing } from "../lib/ime";
import type { TtsVoice } from "../lib/tts/client";
import { IconChevronDown } from "./icons";

interface Props {
  id: string;
  defaultValue?: string;
  placeholder?: string;
  voices: TtsVoice[];
  toggleLabel: string;
  showDetails?: boolean;
  onCommit?: (value: string) => void;
}

interface MenuPosition {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

function optionId(id: string, index: number) {
  return `${id}-option-${index}`;
}

function measureMenu(anchor: HTMLElement): MenuPosition {
  const rect = anchor.getBoundingClientRect();
  const edge = 8;
  const gap = 4;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(Math.max(rect.width, 460), Math.max(0, viewportWidth - edge * 2));
  const left = Math.max(edge, Math.min(rect.left, viewportWidth - width - edge));
  const below = Math.max(0, viewportHeight - rect.bottom - gap - edge);
  const above = Math.max(0, rect.top - gap - edge);
  const openUp = below < 220 && above > below;
  const available = openUp ? above : below;
  return {
    left,
    width,
    maxHeight: Math.min(340, available),
    ...(openUp
      ? { bottom: viewportHeight - rect.top + gap }
      : { top: rect.bottom + gap })
  };
}

export default function TtsVoicePicker({
  id,
  defaultValue = "",
  placeholder,
  voices,
  toggleLabel,
  showDetails = true,
  onCommit
}: Props) {
  const [value, setValue] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const lastCommittedRef = useRef(defaultValue);

  const visible = useMemo(() => {
    const query = filtering ? value.trim().toLowerCase() : "";
    if (!query) return voices;
    return voices.filter((voice) =>
      [voice.id, voice.name, voice.locale, voice.gender]
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [filtering, value, voices]);

  const commit = (next = value) => {
    if (lastCommittedRef.current === next) return;
    lastCommittedRef.current = next;
    onCommit?.(next);
  };

  const openAll = () => {
    if (voices.length === 0) return;
    setFiltering(false);
    setOpen(true);
    const selected = voices.findIndex((voice) => voice.id === value);
    setActiveIndex(selected);
  };

  const choose = (voice: TtsVoice) => {
    setValue(voice.id);
    if (lastCommittedRef.current !== voice.id) {
      lastCommittedRef.current = voice.id;
      onCommit?.(voice.id);
    }
    setOpen(false);
    setFiltering(false);
    setActiveIndex(-1);
  };

  useEffect(() => {
    if (voices.length === 0) setOpen(false);
  }, [voices.length]);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      commit();
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isImeComposing(event) || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      commit();
      setOpen(false);
      inputRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const anchor = rootRef.current;
    if (!anchor) return;
    setPosition(measureMenu(anchor));
  }, [open, visible.length]);

  useEffect(() => {
    if (!open) return;
    const update = (event?: Event) => {
      if (event?.type === "scroll" && menuRef.current?.contains(event.target as Node)) return;
      const anchor = rootRef.current;
      if (anchor) setPosition(measureMenu(anchor));
    };
    window.addEventListener("resize", update);
    document.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      document.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    document.getElementById(optionId(id, activeIndex))?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, id, open]);

  const moveActive = (direction: 1 | -1) => {
    if (!open) {
      openAll();
      return;
    }
    if (visible.length === 0) return;
    setActiveIndex((current) => {
      if (current < 0) return direction === 1 ? 0 : visible.length - 1;
      return Math.max(0, Math.min(visible.length - 1, current + direction));
    });
  };

  const listboxId = `${id}-listbox`;
  const showMenu = open && voices.length > 0 && visible.length > 0 && position;

  return (
    <div className={`tts-voice-picker${voices.length > 0 ? " has-toggle" : ""}`} ref={rootRef}>
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={Boolean(showMenu)}
        aria-controls={showMenu ? listboxId : undefined}
        aria-activedescendant={showMenu && activeIndex >= 0 ? optionId(id, activeIndex) : undefined}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onFocus={() => {
          openAll();
        }}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          setFiltering(true);
          setOpen(voices.length > 0);
          setActiveIndex(0);
        }}
        onBlur={(event) => {
          const next = event.relatedTarget as Node | null;
          if (next && (rootRef.current?.contains(next) || menuRef.current?.contains(next))) return;
          commit();
          setOpen(false);
        }}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            moveActive(1);
            return;
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            moveActive(-1);
            return;
          }
          if (event.key === "Enter" && open && visible.length > 0) {
            const index =
              activeIndex >= 0 && activeIndex < visible.length
                ? activeIndex
                : visible.length === 1
                  ? 0
                  : -1;
            if (index >= 0) {
              event.preventDefault();
              choose(visible[index]);
            }
            return;
          }
          if (event.key === "Tab") {
            commit();
            setOpen(false);
          }
        }}
      />
      {voices.length > 0 && (
        <button
          type="button"
          className="tts-voice-picker-toggle"
          tabIndex={-1}
          aria-expanded={Boolean(showMenu)}
          aria-label={toggleLabel}
          title={toggleLabel}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            inputRef.current?.focus({ preventScroll: true });
            if (open) setOpen(false);
            else openAll();
          }}
        >
          <IconChevronDown size={12} className="dd-caret" />
        </button>
      )}
      {showMenu
        ? createPortal(
            <div
              ref={menuRef}
              id={listboxId}
              className="dd-menu voice-picker-menu"
              data-ui="menu"
              role="listbox"
              style={{
                position: "fixed",
                left: position.left,
                right: "auto",
                top: position.top ?? "auto",
                bottom: position.bottom ?? "auto",
                width: position.width,
                maxHeight: position.maxHeight
              }}
            >
              <div className="voice-picker-list">
                {visible.map((voice, index) => {
                  const selected = voice.id === value;
                  return (
                    <button
                      key={`${voice.id}-${index}`}
                      id={optionId(id, index)}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`dd-item voice-picker-option${selected ? " dd-item-on" : ""}${index === activeIndex ? " is-active" : ""}`}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => choose(voice)}
                    >
                      <span className="voice-picker-id">{voice.id}</span>
                      {showDetails && <span className="voice-picker-meta">{[voice.name, voice.locale, voice.gender].filter(Boolean).join(" · ")}</span>}
                    </button>
                  );
                })}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
