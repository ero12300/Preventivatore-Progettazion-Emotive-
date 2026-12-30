
import React from 'react';
import { NavProps, AppView } from '../types';
import { buildCrmLaunchUrl } from '../lib/crm-auth';

const Header: React.FC<NavProps> = ({ currentView, setView, crmSession }) => {
  const logoLetters = ['E', 'M', 'O', 'T', 'I', 'V', 'E'];

  const openCrm = () => {
    if (typeof window === 'undefined') return;
    window.open(buildCrmLaunchUrl(crmSession), '_blank', 'noopener');
  };

  const scrollToPartner = () => {
    if (typeof window === 'undefined') return;
    if (currentView !== AppView.HOME) {
      setView(AppView.HOME);
      window.setTimeout(() => {
        document.getElementById('diventa-partner')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return;
    }
    document.getElementById('diventa-partner')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const scrollToShowcase = () => {
    if (typeof window === 'undefined') return;
    if (currentView !== AppView.HOME) {
      setView(AppView.HOME);
      window.setTimeout(() => {
        document.getElementById('vetrina-progetti')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return;
    }
    document.getElementById('vetrina-progetti')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <header className="fixed top-0 left-0 right-0 z-[100] h-20 md:h-24 border-b border-brand-gold/35 bg-[#050505]/95 backdrop-blur-md shadow-[0_4px_20px_rgba(0,0,0,0.25)]">
      <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-brand-gold/80 to-transparent" />
      <div className="max-w-7xl mx-auto h-full flex justify-between items-center px-3 sm:px-4 md:px-12">
        
        {/* Branding Group */}
        <button type="button" aria-label="EMOTIVE — Homepage"
          className="cursor-pointer flex items-center gap-3 sm:gap-5 md:gap-8 group shrink-0 h-full py-0 text-left focus-visible:outline focus-visible:outline-brand-gold"
          onClick={() => setView(AppView.HOME)}
        >
          <div className="flex flex-col shrink-0 items-center justify-center gap-[3px]">
            <div className="flex flex-col items-center">
              {logoLetters.map((char, i) => (
                <span 
                  key={i} 
                  className="text-[8px] md:text-[10px] font-black leading-none text-white group-hover:text-brand-gold transition-colors duration-300 select-none"
                >
                  {char}
                </span>
              ))}
            </div>
            <div className="w-1.5 h-1.5 bg-brand-gold"></div>
          </div>
          
          <div className="h-10 w-px bg-white/10 hidden sm:block"></div>
          
          <div className="hidden sm:flex flex-col justify-center">
            <p className="text-[10px] font-black tracking-[0.6em] uppercase text-white group-hover:text-brand-gold transition-all duration-500">
              Format — Concept
            </p>
            <p className="text-[7px] font-medium tracking-[0.3em] uppercase text-brand-gold/70 mt-1">
              Architectural Strategy
            </p>
          </div>
        </button>
        
        <nav aria-label="Navigazione principale" className="flex items-center gap-1 sm:gap-4 md:gap-8 min-w-0">
          <button
            type="button"
            onClick={scrollToShowcase}
            className="px-2 py-3 text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.08em] sm:tracking-[0.14em] text-white/85 hover:text-brand-gold transition-colors focus-visible:outline focus-visible:outline-brand-gold"
          >
            Vetrina
          </button>
          <button
            type="button"
            onClick={scrollToPartner}
            className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] sm:tracking-[0.2em] text-brand-gold hover:text-white transition-all hidden md:block"
          >
            Diventa Partner
          </button>
          <button
            type="button"
            onClick={openCrm}
            className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] sm:tracking-[0.2em] text-white/70 hover:text-white transition-all hidden lg:block"
          >
            CRM
          </button>
          <button
            onClick={() => setView(AppView.INTERNAL_PORTAL)}
            className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] sm:tracking-[0.2em] text-white/60 hover:text-white transition-all hidden lg:block"
          >
            Interno
          </button>
          {currentView !== AppView.HOME && (
            <button 
              onClick={() => setView(AppView.HOME)}
              className="text-[9px] sm:text-[10px] font-black uppercase tracking-[0.14em] sm:tracking-[0.2em] text-white/60 hover:text-white transition-all hidden md:block"
            >
              Home
            </button>
          )}
          
          <button 
            onClick={() => setView(AppView.CREATE_QUOTE)}
            className="btn-emotive-primary shrink-0 whitespace-nowrap !px-3 sm:!px-7 md:!px-10 !py-3 md:!py-4 !text-[9px] sm:!text-[11px] !tracking-[0.1em] sm:!tracking-[0.16em] md:!tracking-[0.2em]"
          >
            Crea Preventivo
          </button>
        </nav>
      </div>
    </header>
  );
};

export default Header;
