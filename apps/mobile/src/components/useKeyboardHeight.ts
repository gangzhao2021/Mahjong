import { useEffect, useState } from 'react';
import { Keyboard, Platform, useWindowDimensions, type KeyboardEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { keyboardOverlap } from './inputLayout';

// React Native Web also fires on-drag dismissal for programmatic scrollTo calls.
export const keyboardDismissMode = Platform.OS === 'web' ? 'none' : 'on-drag';

/** The part of this window still covered by the keyboard. */
export function useKeyboardHeight(): number {
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  const [frame, setFrame] = useState(() => Keyboard.metrics?.());
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const update = (event: KeyboardEvent) => setFrame(event.endCoordinates);
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', update);
    const change = ios ? Keyboard.addListener('keyboardWillChangeFrame', update) : null;
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setFrame(undefined));
    return () => {
      show.remove();
      change?.remove();
      hide.remove();
    };
  }, []);
  return keyboardOverlap(height, frame, Platform.OS === 'android' ? bottom : 0);
}
