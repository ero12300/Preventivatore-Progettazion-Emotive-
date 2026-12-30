import React from 'react';
import { AppView, CrmSession, UserRole } from '../types';
import { buildCrmLaunchUrl, getCrmAppUrl } from '../lib/crm-auth';

interface InternalPortalProps {
  setView: (view: AppView) => void;
  role: UserRole;
  userEmail: string;
  crmSession: CrmSession | null;
}

const InternalPortal: React.FC<InternalPortalProps> = ({ setView, role, userEmail, crmSession }) => {
  const crmBaseUrl = getCrmAppUrl();

  const openCrm = () => {
    if (typeof window === 'undefined') return;
    window.open(buildCrmLaunchUrl(crmSession), '_blank', 'noopener');
  };

  if (role !== 'admin') {
    return (
      <div className="min-h-screen bg-[#050505] pt-24 md:pt-32 pb-16 px-4 sm:px-6">
        <div className="max-w-4xl mx-auto bg-[#0a0a0a] border border-white/10 p-6 md:p-8 space-y-4">
          <p className="text-[10px] uppercase tracking-[0.25em] text-brand-gold font-black">Area Interna</p>
          <h1 className="text-3xl md:text-4xl text-white font-black serif italic">Portale Interno</h1>
          <p className="text-sm text-gray-400">
            Questa area è riservata al tuo account admin. Entra dal portale auth con il profilo corretto per gestire prezzi, partner e CRM.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => setView(AppView.AUTH_PORTAL)}
              className="btn-emotive-primary !py-3 !px-6 !text-[10px]"
            >
              Vai ad Auth Portal
            </button>
            <button
              onClick={() => setView(AppView.CREATE_QUOTE)}
              className="border border-white/20 text-white px-6 py-3 text-[10px] uppercase tracking-wider"
            >
              Torna al funnel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050505] pt-24 md:pt-32 pb-16 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="bg-[#0a0a0a] border border-brand-gold/30 p-6 md:p-8">
          <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div className="space-y-3">
              <p className="text-[10px] uppercase tracking-[0.25em] text-brand-gold font-black">Portale Interno</p>
              <h1 className="text-3xl md:text-5xl text-white font-black serif italic">
                Preventivatore, partner e CRM sotto un solo controllo
              </h1>
              <p className="text-sm text-gray-400 max-w-3xl">
                Il funnel cliente resta stabile. Da qui gestisci prezzi, provvigioni partner e CRM delle fasi operative senza toccare il progetto online che già funziona.
              </p>
            </div>
            <div className="border border-white/10 bg-white/5 px-4 py-3 text-xs text-gray-300">
              <p className="uppercase tracking-[0.2em] text-brand-gold font-black">Sessione</p>
              <p className="mt-2 text-white font-semibold">{userEmail || 'admin'}</p>
              <p className="mt-1 uppercase tracking-[0.12em] text-gray-500">Ruolo: {role}</p>
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-6">
          <article className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <p className="text-[10px] uppercase tracking-[0.24em] text-brand-gold font-black">Modulo 01</p>
            <h2 className="text-white text-2xl font-black serif italic">Pricing e partner</h2>
            <p className="text-sm text-gray-400 min-h-[96px]">
              Gestisci fasce mq, sconti, referral, partner venditori e configurazione payout da un unico pannello.
            </p>
            <button
              onClick={() => setView(AppView.ADMIN_PRICING)}
              className="btn-emotive-primary !py-3 !px-6 !text-[10px]"
            >
              Apri gestione interna
            </button>
          </article>

          <article className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <p className="text-[10px] uppercase tracking-[0.24em] text-brand-gold font-black">Modulo 02</p>
            <h2 className="text-white text-2xl font-black serif italic">CRM operativo</h2>
            <p className="text-sm text-gray-400 min-h-[96px]">
              Apri il CRM per seguire pratiche, documenti, fasi progettuali e stato clienti con la sessione già collegata quando disponibile.
            </p>
            <button onClick={openCrm} className="btn-emotive-primary !py-3 !px-6 !text-[10px]">
              Apri CRM
            </button>
          </article>

          <article className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <p className="text-[10px] uppercase tracking-[0.24em] text-brand-gold font-black">Modulo 04</p>
            <h2 className="text-white text-2xl font-black serif italic">Format Factory</h2>
            <p className="text-sm text-gray-400 min-h-[96px]">
              Dossier format (AMBRA), distinta base, fornitori, diritti immagini, stima parametrica, libreria CAD/DXF e workflow nuovi format.
            </p>
            <button
              onClick={() => setView(AppView.FORMAT_FACTORY)}
              className="btn-emotive-primary !py-3 !px-6 !text-[10px]"
            >
              Apri Format Factory
            </button>
          </article>

          <article className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <p className="text-[10px] uppercase tracking-[0.24em] text-brand-gold font-black">Modulo 03</p>
            <h2 className="text-white text-2xl font-black serif italic">Accessi e ruoli</h2>
            <p className="text-sm text-gray-400 min-h-[96px]">
              Controlla login, magic link, passaggio partner/admin e accesso rapido alle aree riservate.
            </p>
            <button
              onClick={() => setView(AppView.AUTH_PORTAL)}
              className="border border-brand-gold text-brand-gold px-6 py-3 text-[10px] uppercase tracking-wider"
            >
              Apri Auth Portal
            </button>
          </article>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          <section className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <p className="text-[10px] uppercase tracking-[0.22em] text-brand-gold font-black">Obiettivo</p>
            <h3 className="text-white text-xl font-black">Struttura operativa ordinata</h3>
            <div className="space-y-3 text-sm text-gray-300">
              <p><span className="text-white font-semibold">Cliente:</span> funnel aggiornato per lead e preventivo.</p>
              <p><span className="text-white font-semibold">Partner:</span> area dedicata per provvigioni sulle vendite progetto.</p>
              <p><span className="text-white font-semibold">Interno:</span> listino con override prezzo e CRM fasi nello stesso perimetro.</p>
            </div>
          </section>

          <section className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <p className="text-[10px] uppercase tracking-[0.22em] text-brand-gold font-black">CRM collegato</p>
            <h3 className="text-white text-xl font-black">Nessun rischio sul deploy corrente</h3>
            <div className="space-y-3 text-sm text-gray-300">
              <p>URL CRM configurato: <span className="text-white">{crmBaseUrl}</span></p>
              <p>Il CRM resta su progetto separato ma viene governato dal portale interno del funnel.</p>
              <p>Questo assetto evita di rompere il sito già online mentre ordiniamo il sistema.</p>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

export default InternalPortal;
