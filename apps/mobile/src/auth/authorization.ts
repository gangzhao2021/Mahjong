export class SignInUnavailable extends Error {}
export class AuthorizationError extends Error {
  constructor(readonly reason: 'timeout' | 'failed' | 'denied' | 'wechatMissing') {
    super(reason);
  }
}

// Native UI can disappear without delivering a result. Ignore any late callback.
export async function authorize<T>(request: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void;
  const end = new Promise<null>((resolve, reject) => {
    cancel = () => resolve(null);
    signal?.addEventListener('abort', cancel);
    timer = setTimeout(() => reject(new AuthorizationError('timeout')), 90_000);
  });
  try {
    return await Promise.race([request(controller.signal), end]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel!);
    controller.abort();
  }
}

type Wechat = typeof import('expo-wechat').default;

export function wechatRequest(sdk: Wechat, state: string, signal: AbortSignal): Promise<{ code: string } | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const subscription = sdk.addListener('onAuthResult', (result) => {
      if (result.state !== state && (result.state || result.errorCode === 0)) return;
      if (result.errorCode === -2) resolve(null);
      else if (result.errorCode === -4) reject(new AuthorizationError('denied'));
      else if (result.errorCode !== 0 || !result.code) reject(new AuthorizationError('failed'));
      else resolve({ code: result.code });
    });
    signal.addEventListener('abort', () => {
      subscription.remove();
      resolve(null);
    }, { once: true });
    sdk.sendAuthRequest('snsapi_userinfo', state).then((sent) => {
      if (!sent) reject(new AuthorizationError('failed'));
    }, reject);
  });
}
