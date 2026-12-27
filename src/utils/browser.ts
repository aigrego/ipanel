import { DEFAULT_PAGES_BASE } from './releases';

export function resolvePagesBase(): string {
  try {
    return new URL(import.meta.env.BASE_URL, window.location.origin).href.replace(/\/+$/, '');
  } catch {
    return DEFAULT_PAGES_BASE;
  }
}
