import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export type ShowcaseImage = {
  url: string;
  fullUrl?: string;
  filename?: string | null;
  type?: string | null;
  isVideo?: boolean;
};

export type ShowcaseProject = {
  id: string;
  name: string;
  subtitle?: string;
  category?: string;
  description?: string;
  imageUrl?: string | null;
  images?: ShowcaseImage[];
  videoUrl?: string | null;
  status?: string | null;
  typology?: string[];
  socialUrl?: string | null;
  kind?: 'format_originale' | 'concept_in_sviluppo' | 'realizzazione' | string;
  kindLabel?: string;
  classification?: string;
  formatId?: string;
  materials?: { id?: string; element?: string; proposal?: string }[];
  characteristics?: string[];
};

const KIND_TABS: { id: string; label: string }[] = [
  { id: 'all', label: 'Tutti' },
  { id: 'format_originale', label: 'Format originali personalizzabili' },
  { id: 'concept_in_sviluppo', label: 'Concept in sviluppo' },
  { id: 'realizzazione', label: 'Realizzazioni eseguite' },
];

function requestQuoteFor(project: ShowcaseProject | null) {
  if (!project) return;
  try {
    const payload = { id: project.formatId || project.id, name: displayName(project.name) };
    sessionStorage.setItem('emotive_selected_format', JSON.stringify(payload));
  } catch { /* sessionStorage non disponibile: il preventivatore resta comunque raggiungibile */ }
  window.location.hash = `create-quote?format=${encodeURIComponent(project.formatId || project.id)}`;
}

function toEmbedVideoUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const url = String(raw).trim();
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname.includes('youtube.com')) {
      const id = u.searchParams.get('v');
      if (id) return `https://www.youtube.com/embed/${id}`;
      if (u.pathname.startsWith('/embed/')) return url;
    }
    if (u.hostname === 'youtu.be') {
      const id = u.pathname.replace('/', '');
      if (id) return `https://www.youtube.com/embed/${id}`;
    }
    if (u.hostname.includes('vimeo.com')) {
      const id = u.pathname.split('/').filter(Boolean).pop();
      if (id && /^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
    }
  } catch {
    /* plain attachment / file url */
  }
  return url;
}

function projectGallery(project: ShowcaseProject | null): ShowcaseImage[] {
  if (!project) return [];
  if (Array.isArray(project.images) && project.images.length > 0) return project.images;
  if (project.imageUrl) return [{ url: project.imageUrl, fullUrl: project.imageUrl }];
  return [];
}

// Normalize decorative mathematical Unicode for consistent typography and screen readers.
function displayName(value?: string | null): string {
  return String(value || '').normalize('NFKC').replace(/[✨✧✦]/gu, '').replace(/\s+/g, ' ').trim();
}

function ShowcasePhoto({ src, alt, className = '', eager = false }: { src?: string | null; alt: string; className?: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) return <div className={`flex items-center justify-center bg-[#171511] text-center text-xs text-[#c8bdab] ${className}`}><span className="px-2">Immagine non disponibile</span></div>;
  return <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" className={className} onError={() => setFailed(true)} />;
}

const ProjectShowcase: React.FC = () => {
  const [projects, setProjects] = useState<ShowcaseProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [portalReady, setPortalReady] = useState(false);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  const fetchProjects = useCallback(async (opts?: { quiet?: boolean }) => {
    if (!opts?.quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await fetch("/api/projects/showcase", { headers: { Accept: "application/json" } });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.message || 'Impossibile caricare la vetrina.');
      }
      const list: ShowcaseProject[] = Array.isArray(data.projects) ? data.projects : [];
      setProjects(list);
      setActiveId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0]?.id || null;
      });
      return list;
    } catch (e) {
      if (!opts?.quiet) {
        setError(e instanceof Error ? e.message : 'Errore caricamento vetrina.');
      }
      return null;
    } finally {
      if (!opts?.quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  useEffect(() => {
    if (!detailId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailId(null);
      if (e.key === 'ArrowRight') setGalleryIndex((i) => i + 1);
      if (e.key === 'ArrowLeft') setGalleryIndex((i) => i - 1);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [detailId]);

  /** Dettaglio usa la galleria già caricata: non genera una seconda richiesta. */
  const openDetail = (id: string) => {
    setDetailId(id);
    setGalleryIndex(0);
    setActiveId(id);

  };

  const closeDetail = () => setDetailId(null);

  const filtered = projects.filter((p) => kindFilter === 'all' || (p.kind || 'format_originale') === kindFilter);
  const active = filtered.find((p) => p.id === activeId) || filtered[0] || null;
  const detail = projects.find((p) => p.id === detailId) || null;
  const kindCounts = projects.reduce<Record<string, number>>((acc, p) => {
    const k = p.kind || 'format_originale';
    acc[k] = (acc[k] || 0) + 1;
    return acc;
  }, {});
  const gallery = projectGallery(detail);
  const safeGalleryIndex = gallery.length
    ? ((galleryIndex % gallery.length) + gallery.length) % gallery.length
    : 0;
  const currentImage = gallery[safeGalleryIndex] || null;
  const videoEmbed = toEmbedVideoUrl(detail?.videoUrl || null);
  const isDirectVideo =
    !!detail?.videoUrl &&
    (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(detail.videoUrl) ||
      String(detail.videoUrl).startsWith('https://dl.airtable.com') ||
      String(detail.videoUrl).includes('airtableusercontent'));

  const modal =
    portalReady && detail
      ? createPortal(
          <div
            className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/90 p-0 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby="showcase-detail-title"
            onClick={closeDetail}
          >
            <div
              className="relative flex max-h-[100dvh] sm:max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden border border-white/10 bg-[#0b0b0b] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4 md:px-8">
                <div className="min-w-0 space-y-1">
                  <p className="text-[9px] font-black uppercase tracking-[0.28em] text-brand-gold">
                    Concept Emotive
                  </p>
                  <h3
                    id="showcase-detail-title"
                    className="serif break-words text-2xl md:text-4xl font-bold text-white leading-tight"
                  >
                    {displayName(detail.name)}
                  </h3>
                  {(detail.subtitle || detail.category) && (
                    <p className="break-words text-xs tracking-[0.06em] text-white/75">
                      {[detail.subtitle, detail.category].filter(Boolean).map(displayName).join(' · ')}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={closeDetail}
                  className="shrink-0 border border-white/20 px-3 py-2 text-[9px] font-black uppercase tracking-[0.2em] text-white/70 hover:border-brand-gold/50 hover:text-brand-gold"
                  aria-label="Chiudi"
                >
                  Chiudi
                </button>
              </div>

              <div className="grid flex-1 overflow-y-auto lg:grid-cols-[1.2fr_0.8fr]">
                <div className="space-y-3 bg-black p-4 md:p-6">
                  <div className="relative aspect-[4/3] overflow-hidden border border-white/10 bg-[#111]">
                    {currentImage ? (
                      currentImage.isVideo ? (
                        <video
                          key={currentImage.fullUrl || currentImage.url}
                          src={currentImage.fullUrl || currentImage.url}
                          controls
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <ShowcasePhoto key={currentImage.url} src={currentImage.fullUrl || currentImage.url} alt={`${displayName(detail.name)} — foto ${safeGalleryIndex + 1}`} className="h-full w-full object-contain" eager />
                      )
                    ) : (
                      <div className="flex h-full items-center justify-center text-sm text-white/40">
                        Nessuna immagine
                      </div>
                    )}
                    {gallery.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="absolute left-2 top-1/2 -translate-y-1/2 border border-white/20 bg-black/60 px-3 py-2 text-white hover:border-brand-gold/50"
                          onClick={() =>
                            setGalleryIndex((i) => (i - 1 + gallery.length) % gallery.length)
                          }
                          aria-label="Foto precedente"
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          className="absolute right-2 top-1/2 -translate-y-1/2 border border-white/20 bg-black/60 px-3 py-2 text-white hover:border-brand-gold/50"
                          onClick={() => setGalleryIndex((i) => (i + 1) % gallery.length)}
                          aria-label="Foto successiva"
                        >
                          ›
                        </button>
                        <p className="absolute bottom-2 right-2 bg-black/70 px-2 py-1 text-[10px] uppercase tracking-wider text-white/70">
                          {safeGalleryIndex + 1} / {gallery.length}
                        </p>
                      </>
                    )}
                  </div>

                  {gallery.length > 1 && (
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {gallery.map((img, idx) => (
                        <button
                          key={`${img.url}-${idx}`}
                          type="button"
                          onClick={() => setGalleryIndex(idx)}
                          className={`h-16 w-16 shrink-0 overflow-hidden border ${
                            idx === safeGalleryIndex
                              ? 'border-brand-gold'
                              : 'border-white/15 opacity-70 hover:opacity-100'
                          }`}
                        >
                          {img.isVideo ? (
                            <div className="flex h-full w-full items-center justify-center bg-[#1a1a1a] text-[9px] text-brand-gold">
                              VIDEO
                            </div>
                          ) : (
                            <ShowcasePhoto src={img.url} alt="" className="h-full w-full object-cover" />
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-5 border-t border-white/10 p-5 md:border-t-0 md:border-l md:p-8">
                  {Array.isArray(detail.typology) && detail.typology.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {detail.typology.map((t) => (
                        <span
                          key={t}
                          className="border border-brand-gold/30 px-2 py-1 text-[9px] font-black uppercase tracking-[0.16em] text-brand-gold/90"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}

                  {detail.description && (
                    <p className="text-sm md:text-base leading-relaxed text-white/75">
                      {detail.description}
                    </p>
                  )}

                  {videoEmbed && (
                    <div className="space-y-2">
                      <p className="text-[9px] font-black uppercase tracking-[0.24em] text-white/40">
                        Video
                      </p>
                      {isDirectVideo ? (
                        <video
                          src={detail.videoUrl!}
                          controls
                          className="w-full border border-white/10"
                        />
                      ) : videoEmbed.includes('youtube.com/embed') ||
                        videoEmbed.includes('player.vimeo.com') ? (
                        <div className="aspect-video overflow-hidden border border-white/10">
                          <iframe
                            title={`Video ${detail.name}`}
                            src={videoEmbed}
                            className="h-full w-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                          />
                        </div>
                      ) : (
                        <a
                          href={detail.videoUrl!}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex text-[10px] font-black uppercase tracking-[0.2em] text-brand-gold underline underline-offset-4"
                        >
                          Apri video
                        </a>
                      )}
                    </div>
                  )}

                  {Array.isArray(detail.characteristics) && detail.characteristics.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[9px] font-black uppercase tracking-[0.24em] text-white/40">Caratteristiche</p>
                      <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-white/75">
                        {detail.characteristics.map((c, i) => <li key={i}>{c}</li>)}
                      </ul>
                    </div>
                  )}

                  {Array.isArray(detail.materials) && detail.materials.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[9px] font-black uppercase tracking-[0.24em] text-white/40">Materiali</p>
                      <ul className="space-y-1.5 text-xs leading-relaxed text-white/75">
                        {detail.materials.map((m, i) => (
                          <li key={m.id || i}><span className="font-semibold text-brand-gold/90">{m.element}:</span> {m.proposal}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {detail.socialUrl && (
                    <a
                      href={detail.socialUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex text-[10px] font-black uppercase tracking-[0.24em] text-white/80 underline decoration-brand-gold/50 underline-offset-4 hover:text-brand-gold"
                    >
                      Apri riferimento
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => { closeDetail(); requestQuoteFor(detail); }}
                    className="btn-emotive-primary w-full !px-5 !py-3 !text-[10px]"
                  >
                    Richiedi preventivo
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <section id="vetrina-progetti" className="relative overflow-hidden bg-[#050505] px-4 sm:px-6 py-16 md:py-28 scroll-mt-24">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 top-10 h-72 w-72 rounded-full bg-brand-gold/10 blur-3xl" />
        <div className="absolute right-0 bottom-0 h-96 w-96 rounded-full bg-[#c5a059]/5 blur-3xl" />
        <div
          className="absolute inset-0 opacity-[0.07]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(197,160,89,0.35) 1px, transparent 1px), linear-gradient(90deg, rgba(197,160,89,0.25) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl">
        <div className="mb-10 md:mb-16 max-w-3xl space-y-4">
          <p className="text-[10px] font-black uppercase tracking-[0.32em] text-brand-gold">Vetrina progetti</p>
          <h2 className="serif text-3xl sm:text-5xl md:text-6xl font-black italic leading-tight text-white tracking-tight">
            Progetti e concept. <span className="text-brand-gold">Atmosfere che restano.</span>
          </h2>
          <p className="text-sm md:text-lg text-white/70 leading-relaxed max-w-2xl">
            Format originali personalizzabili, concept in sviluppo e realizzazioni eseguite: clicca una scheda per
            galleria, materiali e caratteristiche, oppure richiedi direttamente un preventivo.
          </p>
        </div>

        <div className="mb-8 flex flex-wrap gap-2" role="tablist" aria-label="Categorie vetrina">
          {KIND_TABS.map((tab) => {
            const count = tab.id === 'all' ? projects.length : (kindCounts[tab.id] || 0);
            const selected = kindFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setKindFilter(tab.id)}
                className={`rounded-full border px-4 py-2 text-[10px] font-black uppercase tracking-[0.16em] transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-gold ${
                  selected ? 'border-brand-gold bg-brand-gold text-black' : 'border-white/20 text-white/75 hover:border-brand-gold/60 hover:text-brand-gold'
                }`}
              >
                {tab.label} <span className="opacity-70">({count})</span>
              </button>
            );
          })}
        </div>

        {loading && (
          <p className="text-sm text-white/50 uppercase tracking-[0.2em]">Caricamento progetti...</p>
        )}
        {error && !loading && (
          <div role="alert" className="rounded border border-red-500/30 bg-red-950/40 px-4 py-3 text-sm text-red-200">
            <p>{error}</p>
            <button type="button" className="mt-3 btn-emotive-gold-soft" onClick={() => void fetchProjects()}>
              Riprova
            </button>
          </div>
        )}

        {!loading && !error && projects.length === 0 && (
          <p className="text-sm text-white/50">Nessun progetto disponibile in vetrina al momento.</p>
        )}
        {!loading && !error && projects.length > 0 && filtered.length === 0 && (
          <p className="text-sm text-white/50">Nessun format in questa categoria al momento.</p>
        )}

        {!loading && projects.length > 0 && filtered.length > 0 && (
          <div className="grid gap-5 lg:gap-8 lg:grid-cols-[1.15fr_0.85fr]">
            <article
              className="group relative min-h-[360px] lg:min-h-[480px] overflow-hidden rounded-xl border border-white/15 bg-[#0c0c0c] cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-gold"
              onClick={() => {
                if (active) openDetail(active.id);
              }}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && active) {
                  e.preventDefault();
                  openDetail(active.id);
                }
              }}
              role="button"
              tabIndex={0}
              aria-label={active ? `Apri dettaglio ${active.name}` : 'Apri dettaglio'}
            >
              {active?.imageUrl ? (
                <ShowcasePhoto key={active.id} src={active.imageUrl} alt={displayName(active.name)} className="absolute inset-0 h-full w-full object-cover opacity-90 transition duration-700 motion-safe:group-hover:scale-[1.03]" eager />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-[#1a1510] via-[#0a0a0a] to-[#2a2116]" aria-hidden="true" />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black via-black/55 to-transparent" />
              <div className="relative z-10 flex h-full min-h-[360px] lg:min-h-[480px] flex-col justify-end p-5 sm:p-8 lg:p-10 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex w-fit border border-white/30 bg-black/50 px-3 py-1 text-[9px] font-black uppercase tracking-[0.24em] text-white/85">
                    {active?.kindLabel || 'Format originale personalizzabile'}
                  </span>
                  {active?.status && (
                    <span className="inline-flex w-fit border border-brand-gold/40 bg-black/50 px-3 py-1 text-[9px] font-black uppercase tracking-[0.28em] text-brand-gold">
                      {active.status}
                    </span>
                  )}
                </div>
                <h3 className="serif text-3xl md:text-5xl font-bold text-white leading-tight break-words">
                  {displayName(active?.name)}
                </h3>
                {active?.subtitle && (
                  <p className="text-sm md:text-base font-medium tracking-[0.04em] text-brand-gold">
                    {displayName(active.subtitle)}
                  </p>
                )}
                {active?.description && (
                  <p className="max-w-2xl text-sm md:text-base text-white/75 leading-relaxed line-clamp-4">
                    {active.description}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-4">
                  <span className="inline-flex w-fit text-[10px] font-black uppercase tracking-[0.24em] text-brand-gold">
                    {projectGallery(active).length ? 'Apri galleria →' : 'Scopri il concept →'}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); requestQuoteFor(active); }}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="btn-emotive-primary !px-5 !py-2.5 !text-[9px]"
                  >
                    Richiedi preventivo
                  </button>
                </div>
              </div>
            </article>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 content-start lg:max-h-[640px] lg:overflow-y-auto lg:pr-1">
              {filtered.map((project) => {
                const selected = project.id === active?.id;
                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => openDetail(project.id)}
                    className={`text-left rounded-lg border p-3 sm:p-4 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-gold ${
                      selected
                        ? 'border-brand-gold bg-brand-gold/10'
                        : 'border-white/10 bg-white/[0.03] hover:border-brand-gold/40 hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-20 w-20 shrink-0 overflow-hidden rounded-md border border-white/10 bg-black">
                        {project.imageUrl ? (
                          <ShowcasePhoto src={project.imageUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-[#171511] px-1 text-center text-[10px] text-[#c8bdab]">Foto non disponibile</div>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <p className="break-words text-sm font-semibold leading-snug text-white">{displayName(project.name)}</p>
                        {project.subtitle && (
                          <p className="break-words text-xs leading-relaxed text-brand-gold">
                            {displayName(project.subtitle)}
                          </p>
                        )}
                        {Array.isArray(project.typology) && project.typology.length > 0 && (
                          <p className="truncate text-[10px] text-white/45">{project.typology.join(' · ')}</p>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {modal}
    </section>
  );
};

export default ProjectShowcase;
