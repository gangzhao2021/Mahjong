# Mahjong mobile client

Paths below are relative to `apps/mobile`. Run pnpm commands from the repository root.

## Screens and copy

- `index.ts` registers the root and remounts `App` on language changes. `Main` in `App.tsx` selects screens and handles Back. Follow the existing state and callback pattern in `src/screens/`. This app does not use Expo Router.
- Preserve the consent, sign-in and identity checks when changing screen order. Keep the offline tutorial accessible before sign-in.
- Use `T` from `src/strings.ts` for shared UI text. Update Chinese and English together. The mainland China build is Chinese-only.

## Expo and native changes

- Before changing an Expo, EAS or React Native API, read the Expo major in `package.json` here and consult the matching `https://docs.expo.dev/versions/v<major>.0.0/` docs. Use the [Expo index](https://docs.expo.dev/llms.txt) for topics outside the SDK reference.
- Prefer Expo modules. Install compatible dependencies with `pnpm --dir apps/mobile exec expo install <package>`.
- Native folders `ios/` and `android/` are generated even when present locally. Change `app.json`, `app.config.ts` or config plugins. Keep Google Sign-In excluded from the China build in both `app.config.ts` and `react-native.config.js`.

## Verification

Run `pnpm typecheck` and `pnpm lint`. For rendered changes, verify the changed flow in the browser.

1. Metro can serve stale code. Restart your Expo task with `CI=1 pnpm --dir apps/mobile exec expo start --web --port 8081 --offline --clear`. Leave unrelated processes running.
2. Open http://localhost:8081. If edits appear missing, look for a new identifier in the served bundle. Test portrait and short landscape, including both languages for text or layout changes.

For native modules outside Expo Go, use a development build. Follow [device testing](../../docs/device-testing.md) and distinguish browser results from checks that still need a device.
