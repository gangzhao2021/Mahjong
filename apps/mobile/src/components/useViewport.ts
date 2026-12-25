import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usableWindow } from './viewport';

export function useViewport(keyboard = 0) {
  return usableWindow(useWindowDimensions(), useSafeAreaInsets(), keyboard);
}
