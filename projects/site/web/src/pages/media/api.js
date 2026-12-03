import { getUrl } from '@/api';

export async function mediaRequest(token, path, { method = 'GET', body, signal } = {}) {
  const response = await fetch(`${getUrl().replace(/\/$/, '')}/api/media${path}`, {
    method,
    signal,
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body && { 'Content-Type': 'application/json' }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw Object.assign(new Error('Media request failed'), { status: response.status });
  return response.status === 204 ? null : response.json();
}

export function assetPath(id) {
  return `/assets/${encodeURIComponent(id)}`;
}

export function editPath(id) {
  return `/edits/${encodeURIComponent(id)}`;
}

export function presignedUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}
