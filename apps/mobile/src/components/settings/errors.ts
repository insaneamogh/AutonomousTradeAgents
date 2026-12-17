import { ApiError } from '@/lib/api';

export function detailFromError(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return typeof err.body === 'object' && err.body && 'detail' in err.body
      ? String(err.body.detail)
      : err.message;
  }
  return fallback;
}
