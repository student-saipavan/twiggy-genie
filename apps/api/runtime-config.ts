import { configuredInterpreter } from './genie/model.js';

export function runtimeApiConfig(env: NodeJS.ProcessEnv, secureCookies = env.NODE_ENV === 'production') {
  const publicUrl = env.TWIGGY_WEB_ORIGIN ?? env.RENDER_EXTERNAL_URL;
  const webOrigins = publicUrl ? [new URL(publicUrl).origin] : undefined;
  if (secureCookies && !webOrigins?.[0].startsWith('https://')) {
    throw new Error('Set TWIGGY_WEB_ORIGIN to the HTTPS Genie URL in production.');
  }

  const trustProxyHops = Number(env.TWIGGY_TRUST_PROXY_HOPS ?? 0);
  if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0) {
    throw new Error('TWIGGY_TRUST_PROXY_HOPS must be a non-negative integer.');
  }
  return { secureCookies, webOrigins, trustProxyHops, interpretGenie: configuredInterpreter(env) };
}
