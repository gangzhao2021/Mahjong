import { createContext, useCallback, useContext, useEffect, useRef, type RefObject } from 'react';
import { ScrollView, TextInput, type ScrollViewProps, type TextInputProps } from 'react-native';
import { keyboardDismissMode } from './useKeyboardHeight';
import { focusDelta } from './inputLayout';

const Focus = createContext<(input: TextInput | null) => void>(() => {});

/** Remeasure after the panel resizes or an inline error moves the active field. */
export function FormScroll({ children, ...props }: Pick<ScrollViewProps, 'children' | 'contentContainerStyle'>) {
  const scroll = useRef<ScrollView>(null);
  const active = useRef<TextInput | null>(null);
  const offset = useRef(0);
  const revision = useRef(0);
  const reveal = useCallback(() => {
    const field = active.current;
    const id = ++revision.current;
    if (!field) return;
    requestAnimationFrame(() => {
      if (id !== revision.current) return;
      scroll.current?.getNativeScrollRef()?.measureInWindow((_, y, _width, height) => {
        field.measureInWindow((_x, top, _w, fieldHeight) => {
          if (id !== revision.current || !field.isFocused()) return;
          const delta = focusDelta(height, top - y, fieldHeight);
          if (Math.abs(delta) >= 1) scroll.current?.scrollTo({ y: Math.max(0, offset.current + delta), animated: false });
        });
      });
    });
  }, []);
  const focus = useCallback((field: TextInput | null) => {
    active.current = field;
    reveal();
  }, [reveal]);
  useEffect(() => () => { revision.current++; }, []);
  return (
    <ScrollView {...props} ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode={keyboardDismissMode}
      onLayout={reveal} onContentSizeChange={reveal} scrollEventThrottle={16}
      onScrollBeginDrag={() => { revision.current++; }}
      onScroll={event => { offset.current = event.nativeEvent.contentOffset.y; }}>
      <Focus.Provider value={focus}>{children}</Focus.Provider>
    </ScrollView>
  );
}

export function FormInput({ inputRef, onFocus, onBlur, ...props }: TextInputProps & { inputRef?: RefObject<TextInput | null> }) {
  const own = useRef<TextInput>(null);
  const ref = inputRef ?? own;
  const focus = useContext(Focus);
  return (
    <TextInput disableFullscreenUI {...props} ref={ref}
      onFocus={event => { focus(ref.current); onFocus?.(event); }}
      onBlur={event => { focus(null); onBlur?.(event); }} />
  );
}
