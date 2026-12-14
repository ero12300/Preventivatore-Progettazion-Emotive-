import React, { useEffect, useState } from 'react';
import { isSignInWithEmailLink, sendSignInLinkToEmail, signInWithEmailLink, signOut as firebaseSignOut } from 'firebase/auth';
import { AppView, CrmSession, UserRole } from '../types';
import { firebaseAuth, isFirebaseAuthConfigured } from '../lib/firebase';
import { buildCrmLaunchUrl, getCrmAppUrl } from '../lib/crm-auth';

/** Dopo il magic link Firebase reindirizza qui: deve coincidere con gli authorized domains del progetto Firebase. */
function getMagicLinkRedirectUrl(): string {
  const fromEnv = (import.meta.env.VITE_AUTH_REDIRECT_URL || '').trim().replace(/\r?\n/g, '');
  if (fromEnv && /^https?:\/\//i.test(fromEnv)) {
    return fromEnv;
  }
  if (typeof window !== 'undefined') {
    return `${window.location.origin}${window.location.pathname}#auth-portal`;
  }
  return '';
}

interface AuthPortalProps {
  setView: (view: AppView) => void;
  role: UserRole;
  userEmail: string;
  crmSession: CrmSession | null;
  onRefreshSession: () => Promise<void>;
}

const AuthPortal: React.FC<AuthPortalProps> = ({ setView, role, userEmail, crmSession, onRefreshSession }) => {
  const [email, setEmail] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const crmAppUrl = getCrmAppUrl();

  const openCrm = () => {
    if (typeof window === 'undefined') return;
    window.open(buildCrmLaunchUrl(crmSession), '_blank', 'noopener');
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!crmSession?.access_token) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('open-crm') !== '1') return;
    window.location.replace(buildCrmLaunchUrl(crmSession));
  }, [crmSession]);

  useEffect(() => {
    const completeEmailLinkSignIn = async () => {
      if (!firebaseAuth || typeof window === 'undefined') return;
      if (!isSignInWithEmailLink(firebaseAuth, window.location.href)) return;
      const storedEmail = window.localStorage.getItem('emotive_firebase_email_for_signin') || '';
      const emailForSignIn = storedEmail || window.prompt('Conferma la tua email per completare il login') || '';
      if (!emailForSignIn) return;
      try {
        await signInWithEmailLink(firebaseAuth, emailForSignIn, window.location.href);
        window.localStorage.removeItem('emotive_firebase_email_for_signin');
        setMessage('Accesso completato.');
        await onRefreshSession();
        const url = new URL(window.location.href);
        url.search = '';
        url.hash = '#auth-portal';
        window.history.replaceState({}, '', url.toString());
      } catch (err: any) {
        setError(err?.message || 'Errore completamento login Firebase.');
      }
    };
    void completeEmailLinkSignIn();
  }, [onRefreshSession]);

  const sendMagicLink = async () => {
    if (!firebaseAuth || !isFirebaseAuthConfigured) {
      setError('Auth non configurata: imposta VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN e VITE_FIREBASE_PROJECT_ID.');
      return;
    }
    if (!email.includes('@')) {
      setError('Inserisci una email valida.');
      return;
    }

    setIsSending(true);
    setError('');
    setMessage('');
    try {
      const redirectTo = getMagicLinkRedirectUrl();
      if (!redirectTo) {
        throw new Error('URL di redirect non disponibile. In produzione imposta VITE_AUTH_REDIRECT_URL.');
      }
      const normalizedEmail = email.trim().toLowerCase();
      await sendSignInLinkToEmail(firebaseAuth, normalizedEmail, {
        url: redirectTo,
        handleCodeInApp: true,
      });
      window.localStorage.setItem('emotive_firebase_email_for_signin', normalizedEmail);
      setMessage('Magic link inviato. Apri la tua email e clicca il link.');
    } catch (err: any) {
      setError(err?.message || 'Errore invio magic link.');
    } finally {
      setIsSending(false);
    }
  };

  const signOut = async () => {
    if (!firebaseAuth) return;
    await firebaseSignOut(firebaseAuth);
    setMessage('Logout eseguito.');
    setError('');
    await onRefreshSession();
  };

  return (
    <div className="min-h-screen bg-[#050505] pt-24 md:pt-32 pb-16 px-4 sm:px-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="bg-[#0a0a0a] border border-brand-gold/30 p-6 md:p-8">
          <p className="text-[10px] uppercase tracking-[0.25em] text-brand-gold font-black">Accesso Sicuro</p>
          <h1 className="text-3xl md:text-4xl text-white font-black serif italic">Auth Portal</h1>
          <p className="text-sm text-gray-400 mt-3">
            Accesso admin/partner con email magic link. Nessuna password da ricordare.
          </p>
        </div>

        <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
          <p className="text-xs text-gray-300">
            Stato accesso: <span className="text-brand-gold font-bold uppercase">{role}</span>
            {userEmail ? ` (${userEmail})` : ''}
          </p>
          {crmSession?.access_token ? (
            <p className="text-[11px] text-emerald-300">
              Sessione attiva: il pulsante CRM aprira` il gestionale gia` autenticato.
            </p>
          ) : (
            <p className="text-[11px] text-gray-400">
              Se non hai una sessione attiva, puoi usare questo portale oppure entrare nel CRM e richiedere il magic link direttamente da li`.
            </p>
          )}
          <div className="flex flex-col md:flex-row gap-3">
            <input
              type="email"
              placeholder="admin@dominio.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-white/5 border-b border-white/20 p-4 text-white outline-none"
            />
            <button
              onClick={sendMagicLink}
              disabled={isSending}
              className="btn-emotive-primary !py-3 !px-6 !text-[10px] disabled:opacity-50"
            >
              {isSending ? 'INVIO...' : 'Invia Magic Link'}
            </button>
          </div>
          {message && <p className="text-green-400 text-xs">{message}</p>}
          {error && <p className="text-red-300 text-xs">{error}</p>}
        </div>

        <div className="bg-[#0a0a0a] border border-white/10 p-6 flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={openCrm}
            className="btn-emotive-primary !py-3 !px-6 !text-[10px] text-center"
          >
            {crmSession?.access_token ? 'Apri CRM con sessione' : 'Apri CRM Operativo'}
          </button>
          <button onClick={() => setView(AppView.INTERNAL_PORTAL)} className="btn-emotive-primary !py-3 !px-6 !text-[10px]">
            Vai al Portale Interno
          </button>
          <button onClick={() => setView(AppView.PARTNER_DASHBOARD)} className="border border-brand-gold text-brand-gold px-6 py-3 text-[10px] uppercase tracking-wider">
            Vai a Dashboard Partner
          </button>
          <button onClick={signOut} className="border border-white/20 text-white px-6 py-3 text-[10px] uppercase tracking-wider">
            Logout
          </button>
        </div>
        <p className="text-[11px] text-gray-500 px-2">
          URL CRM configurato: {crmAppUrl}
        </p>
      </div>
    </div>
  );
};

export default AuthPortal;

