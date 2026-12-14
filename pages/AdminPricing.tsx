import React, { useEffect, useMemo, useState } from 'react';
import { AppView } from '../types';
import { readJsonOrThrow } from '../lib/api';

interface AdminPricingProps {
  setView: (view: AppView) => void;
}

interface PricingRule {
  id?: string;
  name: string;
  min_mq: number;
  max_mq: number;
  base_price_ex_vat: number;
  priority: number;
  is_active: boolean;
}

interface PartnerRow {
  id?: string;
  code: string;
  display_name: string;
  email: string;
  commission_percent: number;
  is_active: boolean;
  payout_method?: string;
  payout_email?: string;
  bank_account_holder?: string;
  bank_iban?: string;
  stripe_account_id?: string;
}

interface PartnerReferralRow {
  id: string;
  referral_code: string;
  lead_email?: string | null;
  quote_number?: string | null;
  status: string;
  created_at: string;
  partners?: {
    code?: string | null;
    display_name?: string | null;
    email?: string | null;
  } | null;
}

interface PartnerCommissionRow {
  id: string;
  amount_eur: number;
  currency?: string;
  status: string;
  payout_reference?: string | null;
  notes?: string | null;
  created_at: string;
  partners?: {
    code?: string | null;
    display_name?: string | null;
    email?: string | null;
  } | null;
  partner_referrals?: {
    referral_code?: string | null;
    lead_email?: string | null;
    quote_number?: string | null;
  } | null;
}

const SECRET_STORAGE_KEY = 'emotive_admin_pricing_secret';

const AdminPricing: React.FC<AdminPricingProps> = ({ setView }) => {
  const [secret, setSecret] = useState('');
  const [loadingRules, setLoadingRules] = useState(false);
  const [rules, setRules] = useState<PricingRule[]>([]);
  const [partners, setPartners] = useState<PartnerRow[]>([]);
  const [referrals, setReferrals] = useState<PartnerReferralRow[]>([]);
  const [commissions, setCommissions] = useState<PartnerCommissionRow[]>([]);
  const [status, setStatus] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [payingCommissionId, setPayingCommissionId] = useState<string>('');

  const [ruleForm, setRuleForm] = useState<PricingRule>({
    name: 'Listino personalizzato',
    min_mq: 0,
    max_mq: 0,
    base_price_ex_vat: 0,
    priority: 100,
    is_active: true,
  });

  const [discountForm, setDiscountForm] = useState({
    code: '',
    type: 'percentage',
    value: 10,
    max_uses: '',
    visible_to_client: true,
    is_active: true,
    notes_internal: '',
  });

  const [referralForm, setReferralForm] = useState({
    referral_code: '',
    reward_type: 'customer_discount',
    reward_value: 10,
    is_active: true,
    notes_internal: '',
  });

  const [partnerForm, setPartnerForm] = useState<PartnerRow>({
    code: '',
    display_name: '',
    email: '',
    commission_percent: 7,
    is_active: true,
    payout_method: '',
    payout_email: '',
    bank_account_holder: '',
    bank_iban: '',
    stripe_account_id: '',
  });

  const [commissionPaymentForm, setCommissionPaymentForm] = useState({
    commission_id: '',
    payout_method: 'bank_transfer',
    payout_reference: '',
    notes: '',
  });

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      'x-admin-pricing-secret': secret,
    }),
    [secret]
  );

  useEffect(() => {
    const savedSecret = localStorage.getItem(SECRET_STORAGE_KEY) || '';
    if (savedSecret) {
      setSecret(savedSecret);
    }
  }, []);

  const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());

  const loadRules = async () => {
    if (!secret.trim()) {
      setError('Inserisci prima la chiave admin.');
      return;
    }
    setLoadingRules(true);
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/admin/pricing/rules', { headers: authHeaders });
      const data = await readJsonOrThrow<any>(response, 'Errore caricamento regole.');
      if (!data?.ok) {
        throw new Error(data?.message || 'Errore caricamento regole.');
      }
      setRules(Array.isArray(data.rules) ? data.rules : []);
      const partnersResponse = await fetch('/api/admin/partners', { headers: authHeaders });
      const partnersData = await readJsonOrThrow<any>(partnersResponse, 'Errore caricamento partner.');
      if (!partnersData?.ok) {
        throw new Error(partnersData?.message || 'Errore caricamento partner.');
      }
      setPartners(Array.isArray(partnersData.partners) ? partnersData.partners : []);
      const referralsResponse = await fetch('/api/admin/partner-referrals', { headers: authHeaders });
      const referralsData = await readJsonOrThrow<any>(referralsResponse, 'Errore caricamento referral partner.');
      if (!referralsData?.ok) {
        throw new Error(referralsData?.message || 'Errore caricamento referral partner.');
      }
      setReferrals(Array.isArray(referralsData.referrals) ? referralsData.referrals : []);
      const commissionsResponse = await fetch('/api/admin/partner-commissions', { headers: authHeaders });
      const commissionsData = await readJsonOrThrow<any>(commissionsResponse, 'Errore caricamento commissioni partner.');
      if (!commissionsData?.ok) {
        throw new Error(commissionsData?.message || 'Errore caricamento commissioni partner.');
      }
      setCommissions(Array.isArray(commissionsData.commissions) ? commissionsData.commissions : []);
      setStatus('Regole pricing caricate.');
    } catch (err: any) {
      setError(err?.message || 'Errore caricamento regole.');
    } finally {
      setLoadingRules(false);
    }
  };

  const saveSecret = () => {
    localStorage.setItem(SECRET_STORAGE_KEY, secret.trim());
    setStatus('Chiave admin salvata localmente su questo browser.');
    setError('');
  };

  const savePricingRule = async () => {
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/admin/pricing/rules/upsert', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(ruleForm),
      });
      const data = await readJsonOrThrow<any>(response, 'Errore salvataggio fascia prezzo.');
      if (!data?.ok) {
        throw new Error(data?.message || 'Errore salvataggio fascia.');
      }
      setStatus('Fascia prezzo salvata correttamente.');
      await loadRules();
      setRuleForm({
        name: 'Listino personalizzato',
        min_mq: 0,
        max_mq: 0,
        base_price_ex_vat: 0,
        priority: 100,
        is_active: true,
      });
    } catch (err: any) {
      setError(err?.message || 'Errore salvataggio fascia.');
    }
  };

  const saveDiscountCode = async () => {
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/admin/discount-codes/upsert', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(discountForm),
      });
      const data = await readJsonOrThrow<any>(response, 'Errore salvataggio codice sconto.');
      if (!data?.ok) {
        throw new Error(data?.message || 'Errore salvataggio codice sconto.');
      }
      setStatus(`Codice sconto ${discountForm.code.toUpperCase()} salvato.`);
    } catch (err: any) {
      setError(err?.message || 'Errore salvataggio codice sconto.');
    }
  };

  const saveReferralRule = async () => {
    setError('');
    setStatus('');
    try {
      const response = await fetch('/api/admin/referral-rules/upsert', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(referralForm),
      });
      const data = await readJsonOrThrow<any>(response, 'Errore salvataggio regola referral.');
      if (!data?.ok) {
        throw new Error(data?.message || 'Errore salvataggio referral.');
      }
      setStatus(`Referral ${referralForm.referral_code.toUpperCase()} salvato.`);
    } catch (err: any) {
      setError(err?.message || 'Errore salvataggio referral.');
    }
  };

  const savePartner = async () => {
    setError('');
    setStatus('');
    const cleanCode = partnerForm.code.trim().toUpperCase();
    const cleanEmail = partnerForm.email.trim();
    if (!cleanCode) {
      setError('Codice partner obbligatorio.');
      return;
    }
    if (!partnerForm.display_name.trim()) {
      setError('Nome partner obbligatorio.');
      return;
    }
    if (partnerForm.is_active && !isValidEmail(cleanEmail)) {
      setError('Email partner obbligatoria e valida se il partner è attivo.');
      return;
    }
    try {
      const response = await fetch('/api/admin/partners/upsert', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          ...partnerForm,
          code: cleanCode,
          email: cleanEmail,
        }),
      });
      const data = await readJsonOrThrow<any>(response, 'Errore salvataggio partner.');
      if (!data?.ok) {
        throw new Error(data?.message || 'Errore salvataggio partner.');
      }
      setStatus(`Partner ${cleanCode} salvato.`);
      await loadRules();
      setPartnerForm({
        code: '',
        display_name: '',
        email: '',
        commission_percent: 7,
        is_active: true,
        payout_method: '',
        payout_email: '',
        bank_account_holder: '',
        bank_iban: '',
        stripe_account_id: '',
      });
    } catch (err: any) {
      setError(err?.message || 'Errore salvataggio partner.');
    }
  };

  const payCommission = async () => {
    if (!commissionPaymentForm.commission_id) {
      setError('Seleziona prima una commissione da pagare.');
      return;
    }
    setError('');
    setStatus('');
    setPayingCommissionId(commissionPaymentForm.commission_id);
    try {
      const response = await fetch('/api/admin/partner-commissions/pay', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(commissionPaymentForm),
      });
      const data = await readJsonOrThrow<any>(response, 'Errore pagamento commissione.');
      if (!data?.ok) {
        throw new Error(data?.message || 'Errore pagamento commissione.');
      }
      setStatus('Commissione aggiornata come pagata.');
      setCommissionPaymentForm({
        commission_id: '',
        payout_method: 'bank_transfer',
        payout_reference: '',
        notes: '',
      });
      await loadRules();
    } catch (err: any) {
      setError(err?.message || 'Errore pagamento commissione.');
    } finally {
      setPayingCommissionId('');
    }
  };

  const totalPendingCommissions = commissions
    .filter((row) => row.status === 'pending')
    .reduce((sum, row) => sum + Number(row.amount_eur || 0), 0);
  const totalApprovedCommissions = commissions
    .filter((row) => row.status === 'approved')
    .reduce((sum, row) => sum + Number(row.amount_eur || 0), 0);
  const totalPaidCommissions = commissions
    .filter((row) => row.status === 'paid')
    .reduce((sum, row) => sum + Number(row.amount_eur || 0), 0);

  return (
    <div className="min-h-screen bg-[#050505] pt-24 md:pt-32 pb-16 px-4 sm:px-6">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="bg-[#0a0a0a] border border-brand-gold/30 p-6 md:p-8">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <p className="text-[10px] uppercase tracking-[0.25em] text-brand-gold font-black">Portale Interno</p>
              <h1 className="text-2xl md:text-4xl text-white font-black serif italic">Preventivatore, partner e listino</h1>
              <p className="text-sm text-gray-400 mt-3">
                Qui governi prezzi, codici, referral, partner venditori e configurazione payout. Il CRM operativo resta disponibile dal portale interno.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                onClick={() => setView(AppView.INTERNAL_PORTAL)}
                className="border border-brand-gold text-brand-gold px-4 py-2 text-xs uppercase tracking-wider"
              >
                Torna al portale interno
              </button>
              <button
                onClick={() => setView(AppView.CREATE_QUOTE)}
                className="border border-white/20 text-white px-4 py-2 text-xs uppercase tracking-wider"
              >
                Torna al preventivatore
              </button>
            </div>
          </div>
        </div>

        <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
          <label className="text-[10px] uppercase tracking-[0.2em] text-brand-gold font-black block">
            Chiave Admin (ADMIN_PRICING_SECRET)
          </label>
          <div className="flex flex-col md:flex-row gap-3">
            <input
              type="password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder="Inserisci la chiave admin"
              className="w-full bg-white/5 border-b border-white/20 p-4 text-white outline-none"
            />
            <button onClick={saveSecret} className="btn-emotive-primary !py-3 !px-6 !text-[10px]">
              Salva chiave
            </button>
            <button
              onClick={loadRules}
              disabled={loadingRules}
              className="border border-brand-gold text-brand-gold px-6 py-3 text-[10px] uppercase tracking-wider disabled:opacity-50"
            >
              {loadingRules ? 'Carico...' : 'Aggiorna fasce'}
            </button>
          </div>
          {status && <p className="text-green-400 text-xs">{status}</p>}
          {error && <p className="text-red-300 text-xs">{error}</p>}
        </div>

        <div className="grid md:grid-cols-3 gap-4">
          <div className="bg-[#0a0a0a] border border-white/10 p-5">
            <p className="text-xs text-gray-400 uppercase tracking-wider">Commissioni pending</p>
            <p className="text-3xl text-brand-gold font-black mt-2">EUR {totalPendingCommissions.toFixed(2)}</p>
          </div>
          <div className="bg-[#0a0a0a] border border-white/10 p-5">
            <p className="text-xs text-gray-400 uppercase tracking-wider">Commissioni approved</p>
            <p className="text-3xl text-sky-300 font-black mt-2">EUR {totalApprovedCommissions.toFixed(2)}</p>
          </div>
          <div className="bg-[#0a0a0a] border border-white/10 p-5">
            <p className="text-xs text-gray-400 uppercase tracking-wider">Commissioni paid</p>
            <p className="text-3xl text-green-400 font-black mt-2">EUR {totalPaidCommissions.toFixed(2)}</p>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <h2 className="text-white text-lg font-black">Nuova / Modifica Fascia MQ</h2>
            <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Nome regola" value={ruleForm.name} onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })} />
            <div className="grid grid-cols-2 gap-3">
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" type="number" placeholder="Min MQ" value={ruleForm.min_mq} onChange={(e) => setRuleForm({ ...ruleForm, min_mq: Number(e.target.value) })} />
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" type="number" placeholder="Max MQ" value={ruleForm.max_mq} onChange={(e) => setRuleForm({ ...ruleForm, max_mq: Number(e.target.value) })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" type="number" step="0.01" placeholder="Prezzo +IVA esclusa" value={ruleForm.base_price_ex_vat} onChange={(e) => setRuleForm({ ...ruleForm, base_price_ex_vat: Number(e.target.value) })} />
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" type="number" placeholder="Priority" value={ruleForm.priority} onChange={(e) => setRuleForm({ ...ruleForm, priority: Number(e.target.value) })} />
            </div>
            <button onClick={savePricingRule} className="btn-emotive-primary !py-3 !px-6 !text-[10px]">Salva fascia</button>
          </div>

          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <h2 className="text-white text-lg font-black">Fasce Correnti</h2>
            <div className="max-h-80 overflow-auto space-y-2">
              {rules.map((rule) => (
                <button
                  key={rule.id || `${rule.min_mq}-${rule.max_mq}`}
                  onClick={() => setRuleForm(rule)}
                  className="w-full text-left bg-white/5 border border-white/10 p-3 text-white hover:border-brand-gold/50"
                >
                  <p className="text-xs font-bold">{rule.min_mq} - {rule.max_mq} mq</p>
                  <p className="text-xs text-brand-gold">€ {Number(rule.base_price_ex_vat).toFixed(2)} + IVA</p>
                </button>
              ))}
              {rules.length === 0 && <p className="text-xs text-gray-500">Nessuna regola caricata.</p>}
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <h2 className="text-white text-lg font-black">Partner Venditori</h2>
            <div className="grid grid-cols-2 gap-3">
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Codice (es. LUIGI23)" value={partnerForm.code} onChange={(e) => setPartnerForm({ ...partnerForm, code: e.target.value.toUpperCase() })} />
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Nome partner" value={partnerForm.display_name} onChange={(e) => setPartnerForm({ ...partnerForm, display_name: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Email partner" value={partnerForm.email} onChange={(e) => setPartnerForm({ ...partnerForm, email: e.target.value })} />
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" type="number" step="0.01" placeholder="Commissione %" value={partnerForm.commission_percent} onChange={(e) => setPartnerForm({ ...partnerForm, commission_percent: Number(e.target.value) })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select className="w-full bg-white/5 border-b border-white/20 p-3 text-white" value={partnerForm.payout_method || ''} onChange={(e) => setPartnerForm({ ...partnerForm, payout_method: e.target.value })}>
                <option value="">Metodo payout</option>
                <option value="bank_transfer">Bonifico</option>
                <option value="stripe_connect">Stripe Connect</option>
                <option value="manual_card">Carta manuale</option>
              </select>
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Email payout (opzionale)" value={partnerForm.payout_email || ''} onChange={(e) => setPartnerForm({ ...partnerForm, payout_email: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Intestatario conto" value={partnerForm.bank_account_holder || ''} onChange={(e) => setPartnerForm({ ...partnerForm, bank_account_holder: e.target.value })} />
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="IBAN partner" value={partnerForm.bank_iban || ''} onChange={(e) => setPartnerForm({ ...partnerForm, bank_iban: e.target.value.toUpperCase() })} />
            </div>
            <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Stripe account ID" value={partnerForm.stripe_account_id || ''} onChange={(e) => setPartnerForm({ ...partnerForm, stripe_account_id: e.target.value })} />
            <label className="flex items-center gap-2 text-xs text-gray-300">
              <input type="checkbox" checked={partnerForm.is_active} onChange={(e) => setPartnerForm({ ...partnerForm, is_active: e.target.checked })} />
              Partner attivo (richiede email valida)
            </label>
            <button onClick={savePartner} className="btn-emotive-primary !py-3 !px-6 !text-[10px]">Salva partner</button>
            <p className="text-[11px] text-gray-500">
              Se scegli bonifico servono intestatario e IBAN. Se scegli Stripe Connect serve una email payout valida.
            </p>
          </div>

          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <h2 className="text-white text-lg font-black">Elenco Partner</h2>
            <div className="max-h-72 overflow-auto space-y-2">
              {partners.map((partner) => (
                <button
                  key={partner.id || partner.code}
                  onClick={() => setPartnerForm(partner)}
                  className="w-full text-left bg-white/5 border border-white/10 p-3 text-white hover:border-brand-gold/50"
                >
                  <p className="text-xs font-bold">{partner.code} - {partner.display_name}</p>
                  <p className="text-[11px] text-gray-400">{partner.email || 'email non impostata'}</p>
                  <p className="text-[11px] text-brand-gold">Commissione: {Number(partner.commission_percent || 0).toFixed(2)}%</p>
                  <p className="text-[11px] text-gray-500">
                    Payout: {partner.payout_method ? partner.payout_method.replaceAll('_', ' ') : 'non impostato'}
                  </p>
                </button>
              ))}
              {partners.length === 0 && <p className="text-xs text-gray-500">Nessun partner caricato.</p>}
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <h2 className="text-white text-lg font-black">Codice Sconto</h2>
            <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Codice (es. WELCOME10)" value={discountForm.code} onChange={(e) => setDiscountForm({ ...discountForm, code: e.target.value.toUpperCase() })} />
            <div className="grid grid-cols-2 gap-3">
              <select className="w-full bg-white/5 border-b border-white/20 p-3 text-white" value={discountForm.type} onChange={(e) => setDiscountForm({ ...discountForm, type: e.target.value })}>
                <option value="percentage">Percentuale</option>
                <option value="fixed">Fisso</option>
              </select>
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" type="number" step="0.01" value={discountForm.value} onChange={(e) => setDiscountForm({ ...discountForm, value: Number(e.target.value) })} />
            </div>
            <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Max usi (opzionale)" value={discountForm.max_uses} onChange={(e) => setDiscountForm({ ...discountForm, max_uses: e.target.value })} />
            <button onClick={saveDiscountCode} className="btn-emotive-primary !py-3 !px-6 !text-[10px]">Salva codice sconto</button>
          </div>

          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <h2 className="text-white text-lg font-black">Referral / Premio</h2>
            <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" placeholder="Referral code (es. PARTNER10)" value={referralForm.referral_code} onChange={(e) => setReferralForm({ ...referralForm, referral_code: e.target.value.toUpperCase() })} />
            <div className="grid grid-cols-2 gap-3">
              <select className="w-full bg-white/5 border-b border-white/20 p-3 text-white" value={referralForm.reward_type} onChange={(e) => setReferralForm({ ...referralForm, reward_type: e.target.value })}>
                <option value="customer_discount">Sconto % cliente</option>
                <option value="customer_discount_fixed">Sconto fisso cliente</option>
                <option value="cash_commission">Commissione cash</option>
                <option value="credit">Credito</option>
              </select>
              <input className="w-full bg-white/5 border-b border-white/20 p-3 text-white" type="number" step="0.01" value={referralForm.reward_value} onChange={(e) => setReferralForm({ ...referralForm, reward_value: Number(e.target.value) })} />
            </div>
            <button onClick={saveReferralRule} className="btn-emotive-primary !py-3 !px-6 !text-[10px]">Salva referral</button>
            <p className="text-[11px] text-gray-500">
              Se il referral è attivo, deve esistere un partner attivo con lo stesso codice e email valida.
            </p>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-white text-lg font-black">Referral attivi</h2>
              <span className="text-[10px] uppercase tracking-wider text-gray-500">{referrals.length} record</span>
            </div>
            <div className="max-h-80 overflow-auto space-y-2">
              {referrals.map((row) => (
                <div key={row.id} className="border border-white/10 bg-white/5 p-3 text-white">
                  <p className="text-xs font-bold">
                    {row.partners?.display_name || 'Partner'} · {row.referral_code}
                  </p>
                  <p className="text-[11px] text-gray-400">{row.lead_email || 'lead email non disponibile'}</p>
                  <p className="text-[11px] text-gray-500">
                    Quote: {row.quote_number || 'n/d'} · Stato: {row.status}
                  </p>
                </div>
              ))}
              {referrals.length === 0 && <p className="text-xs text-gray-500">Nessun referral caricato.</p>}
            </div>
          </div>

          <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
            <h2 className="text-white text-lg font-black">Paga commissione partner</h2>
            <select
              className="w-full bg-white/5 border-b border-white/20 p-3 text-white"
              value={commissionPaymentForm.commission_id}
              onChange={(e) => setCommissionPaymentForm({ ...commissionPaymentForm, commission_id: e.target.value })}
            >
              <option value="">Seleziona commissione</option>
              {commissions
                .filter((row) => row.status !== 'paid')
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {(row.partners?.display_name || row.partners?.code || 'Partner')} - EUR {Number(row.amount_eur || 0).toFixed(2)} - {row.status}
                  </option>
                ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <select
                className="w-full bg-white/5 border-b border-white/20 p-3 text-white"
                value={commissionPaymentForm.payout_method}
                onChange={(e) => setCommissionPaymentForm({ ...commissionPaymentForm, payout_method: e.target.value })}
              >
                <option value="bank_transfer">Bonifico</option>
                <option value="manual_card">Carta manuale</option>
                <option value="stripe_connect">Stripe Connect</option>
              </select>
              <input
                className="w-full bg-white/5 border-b border-white/20 p-3 text-white"
                placeholder="Riferimento pagamento"
                value={commissionPaymentForm.payout_reference}
                onChange={(e) => setCommissionPaymentForm({ ...commissionPaymentForm, payout_reference: e.target.value })}
              />
            </div>
            <textarea
              rows={3}
              className="w-full bg-white/5 border border-white/10 p-3 text-white"
              placeholder="Note interne pagamento"
              value={commissionPaymentForm.notes}
              onChange={(e) => setCommissionPaymentForm({ ...commissionPaymentForm, notes: e.target.value })}
            />
            <button
              onClick={payCommission}
              disabled={Boolean(payingCommissionId)}
              className="btn-emotive-primary !py-3 !px-6 !text-[10px] disabled:opacity-50"
            >
              {payingCommissionId ? 'PAGAMENTO IN CORSO...' : 'Segna commissione pagata'}
            </button>
            <p className="text-[11px] text-gray-500">
              Usa bonifico o carta manuale con riferimento obbligatorio. Stripe Connect trasferisce direttamente se il partner è configurato.
            </p>
          </div>
        </div>

        <div className="bg-[#0a0a0a] border border-white/10 p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-white text-lg font-black">Coda commissioni</h2>
            <span className="text-[10px] uppercase tracking-wider text-gray-500">{commissions.length} record</span>
          </div>
          <div className="max-h-96 overflow-auto space-y-2">
            {commissions.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() =>
                  setCommissionPaymentForm((prev) => ({
                    ...prev,
                    commission_id: row.id,
                    payout_method: prev.payout_method,
                    payout_reference: row.payout_reference || '',
                    notes: row.notes || '',
                  }))
                }
                className="w-full text-left border border-white/10 bg-white/5 p-4 text-white hover:border-brand-gold/50"
              >
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold">
                      {row.partners?.display_name || row.partners?.code || 'Partner'} · EUR {Number(row.amount_eur || 0).toFixed(2)}
                    </p>
                    <p className="text-[11px] text-gray-400">
                      Referral: {row.partner_referrals?.referral_code || 'n/d'} · Lead: {row.partner_referrals?.lead_email || 'n/d'}
                    </p>
                    <p className="text-[11px] text-gray-500">
                      Quote: {row.partner_referrals?.quote_number || 'n/d'} · Riferimento payout: {row.payout_reference || 'n/d'}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={`text-[10px] uppercase tracking-wider font-bold ${
                      row.status === 'paid' ? 'text-green-400' : row.status === 'approved' ? 'text-sky-300' : 'text-brand-gold'
                    }`}>
                      {row.status}
                    </p>
                    <p className="text-[11px] text-gray-500">{new Date(row.created_at).toLocaleString('it-IT')}</p>
                  </div>
                </div>
              </button>
            ))}
            {commissions.length === 0 && <p className="text-xs text-gray-500">Nessuna commissione caricata.</p>}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminPricing;
