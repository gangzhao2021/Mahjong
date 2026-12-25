/** One short entrance per mount. Never replay it when motion is re-enabled. */
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { useSettings } from '../settings';

// Share a single system subscription across all visible tiles and callouts.
let reduced: boolean | undefined;
const listeners = new Set<() => void>();
function setReduced(value: boolean) {
  reduced = value;
  listeners.forEach(notify => notify());
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
const isReduced = () => reduced ?? true;
AccessibilityInfo.addEventListener?.('reduceMotionChanged', setReduced);
void AccessibilityInfo.isReduceMotionEnabled()
  .then(value => { if (reduced === undefined) setReduced(value); })
  .catch(() => undefined);

export function PopIn({ children, style, from = 0.94, pointerEvents }: { children: ReactNode; style?: StyleProp<ViewStyle>; from?: number; pointerEvents?: 'none' | 'auto' }) {
  const { animations } = useSettings();
  const reduceMotion = useSyncExternalStore(subscribe, isReduced, isReduced);
  const still = reduceMotion || !animations;
  const [progress] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    if (still) {
      progress.setValue(1);
      return;
    }
    const entrance = Animated.timing(progress, {
      toValue: 1, duration: 160, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web',
    });
    entrance.start();
    return () => entrance.stop();
  }, [progress, still]);
  return (
    <Animated.View
      pointerEvents={pointerEvents}
      style={[style, { opacity: progress, transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [from, 1] }) }] }]}
    >
      {children}
    </Animated.View>
  );
}
