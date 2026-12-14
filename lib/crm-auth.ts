import type { CrmSession } from '../types';

const DEFAULT_CRM_APP_URL = 'https://crm-next-app-two.vercel.app';

export function getCrmAppUrl(): string {
  const fromEnv = (import.meta.env.VITE_CRM_APP_URL || '').trim().replace(/\r?\n/g, '');
  if (fromEnv && /^https?:\/\//i.test(fromEnv)) {
    return fromEnv;
  }
  return DEFAULT_CRM_APP_URL;
}

export function buildCrmLaunchUrl(session: CrmSession | null | undefined): string {
  const crmAppUrl = getCrmAppUrl();
  if (!session?.access_token) {
    return crmAppUrl;
  }

  const hash = new URLSearchParams({
    access_token: session.access_token,
    token_type: 'bearer',
    type: 'magiclink',
  });

  return `${crmAppUrl}#${hash.toString()}`;
}
