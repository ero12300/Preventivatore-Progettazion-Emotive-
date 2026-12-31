// Express routes for EMOTIVE Format Factory (mounted by server/index.cjs).
// On Vercel every /api/* request is served by the Express app exported from api/index.mjs.
const path = require('node:path');
const { pathToFileURL } = require('node:url');

module.exports = function mountFormatFactoryRoutes(app, deps) {
  const { isAdminAuthorized, DRY_RUN_MODE, getFirebaseDb, firebaseSelect, FIREBASE_QUOTES_COLLECTION } = deps;
  const repoRoot = path.resolve(__dirname, '..');
  const toUrl = (rel) => pathToFileURL(path.join(repoRoot, rel)).href;
  let modulesPromise = null;
  const load = () => (modulesPromise ||= (app.locals && app.locals.formatFactoryModules
    ? Promise.resolve(app.locals.formatFactoryModules)
    : Promise.all([
      import(toUrl('lib/format-factory/catalog.mjs')),
      import(toUrl('lib/format-factory/estimator.mjs')),
      import(toUrl('lib/format-factory/dxf.mjs')),
      import(toUrl('lib/format-factory/rights.mjs')),
      import(toUrl('lib/format-factory/store.mjs')),
      import(toUrl('lib/format-factory/workflow.mjs')),
    ]).then(([catalog, estimator, dxf, rights, store, workflow]) => ({ catalog, estimator, dxf, rights, store, workflow }))));

  let storePromise = null;
  async function getStore() {
    if (!storePromise) {
      storePromise = (async () => {
        const { store } = await load();
        const runtimeDir = runtimeBase(store);
        let db = null;
        if (!DRY_RUN_MODE && process.env.FIREBASE_PROJECT_ID === 'emotive-main' && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
          try { db = getFirebaseDb(); } catch { db = null; }
        }
        return store.createFormatFactoryStore({ runtimeDir, db });
      })();
    }
    return storePromise;
  }
  // On Vercel the deployment filesystem is read-only: job archives go to /tmp.
  // Note: .env.local pulled with Vercel CLI may contain VERCEL=1 locally, so an
  // explicit FORMAT_FACTORY_RUNTIME_DIR always wins and dry-run uses the repo runtime dir.
  function runtimeBase(storeMod) {
    const explicit = process.env.FORMAT_FACTORY_RUNTIME_DIR;
    if (explicit && explicit !== 'undefined') return explicit;
    if (process.env.VERCEL === '1' && !DRY_RUN_MODE) return path.join(require('node:os').tmpdir(), 'format-factory');
    return (storeMod && storeMod.DEFAULT_RUNTIME_DIR) || path.join(repoRoot, 'data', 'format-factory', 'runtime');
  }

  const requireAdmin = (req, res, next) => {
    if (isAdminAuthorized(req)) return next();
    return res.status(401).json({ ok: false, code: 'ADMIN_UNAUTHORIZED', message: 'Chiave admin mancante o non valida.' });
  };
  const safe = (fn) => async (req, res) => {
    try { await fn(req, res); }
    catch (err) {
      const status = err?.name === 'EstimatorError' ? 400 : err?.name === 'PublicationGateError' ? 409 : err?.name === 'FormatValidationError' ? 400 : 500;
      if (status >= 500) console.error('Format Factory API error:', String(err?.message || err).slice(0, 200));
      res.status(status).json({ ok: false, code: err?.name || 'ERROR', message: String(err?.message || 'Errore Format Factory').slice(0, 400), blockers: err?.blockers || undefined });
    }
  };

  app.get('/api/format-factory/health', safe(async (_req, res) => {
    const store = await getStore();
    const formats = await store.listFormats();
    res.json({ ok: true, service: 'emotive-format-factory', version: '1.0', store: DRY_RUN_MODE ? 'file-dry-run' : (process.env.FIREBASE_PROJECT_ID === 'emotive-main' ? 'firestore' : 'file'), formats: formats.map(f => f.id) });
  }));

  app.get('/api/format-factory/public/formats', safe(async (_req, res) => {
    const store = await getStore();
    const formats = await store.getPublishedFormats();
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    res.json({ ok: true, count: formats.length, formats });
  }));

  app.get('/api/format-factory/formats', requireAdmin, safe(async (_req, res) => {
    const store = await getStore();
    const { rights } = await load();
    const formats = await store.listFormats();
    res.json({
      ok: true,
      formats: formats.map(f => ({
        id: f.id, name: f.name, workingTitle: f.workingTitle, kind: f.kind, status: f.status, statusLabel: f.statusLabel,
        publication: f.publication, designStatus: f.designStatus, designGate: f.designGate,
        counts: { palette: (f.palette || []).length, materials: (f.materials || []).length, details: (f.details || []).length, bom: (f.bom?.items || []).length, suppliers: (f.suppliers?.suppliers || []).length, assets: (f.assets || []).length },
        gate: rights.evaluatePublication(f, f.assets || []).blockers,
        updatedAt: f.updatedAt, versions: (f.versions || []).length,
      })),
    });
  }));

  app.get('/api/format-factory/formats/:id', requireAdmin, safe(async (req, res) => {
    const store = await getStore();
    const { rights, catalog } = await load();
    const format = await store.getFormat(req.params.id);
    if (!format) return res.status(404).json({ ok: false, code: 'FORMAT_NOT_FOUND' });
    const rateCard = await store.getRateCard(req.params.id);
    res.json({
      ok: true, format, rateCard,
      gate: rights.evaluatePublication(format, format.assets || []),
      validationErrors: catalog.validateFormat(format),
      dossierMarkdown: catalog.renderDossierMarkdown(format),
    });
  }));

  app.patch('/api/format-factory/formats/:id', requireAdmin, safe(async (req, res) => {
    const store = await getStore();
    const saved = await store.saveFormat(req.params.id, req.body || {}, { author: 'admin' });
    res.json({ ok: true, format: saved });
  }));

  app.post('/api/format-factory/formats/:id/assets', requireAdmin, safe(async (req, res) => {
    const store = await getStore();
    const assets = Array.isArray(req.body?.assets) ? req.body.assets : [];
    if (!assets.length) return res.status(400).json({ ok: false, code: 'NO_ASSETS' });
    const result = await store.registerAssets(req.params.id, assets);
    res.json({ ok: true, ...result });
  }));

  app.get('/api/format-factory/formats/:id/ratecard', requireAdmin, safe(async (req, res) => {
    const store = await getStore();
    res.json({ ok: true, rateCard: await store.getRateCard(req.params.id) });
  }));

  app.put('/api/format-factory/formats/:id/ratecard', requireAdmin, safe(async (req, res) => {
    const store = await getStore();
    const rateCard = await store.saveRateCard(req.params.id, req.body?.rateCard || req.body || {}, { author: 'admin' });
    res.json({ ok: true, rateCard });
  }));

  // Existing documented EMOTIVE design fee (pricing_rules_emotive) for admin estimates only.
  async function resolveDesignPrice(mq) {
    try {
      const rules = await firebaseSelect('pricing_rules_emotive', '');
      const match = (Array.isArray(rules) ? rules : []).find(r => r && r.is_active !== false && Number(r.min_mq) <= mq && (r.max_mq == null || mq <= Number(r.max_mq)));
      const price = Number(match?.base_price_ex_vat);
      return Number.isFinite(price) && price > 0 ? { price, rule: match.name || match.id || null } : null;
    } catch { return null; }
  }

  app.post('/api/format-factory/formats/:id/estimate', safe(async (req, res) => {
    const store = await getStore();
    const { estimator } = await load();
    const format = await store.getFormat(req.params.id);
    if (!format) return res.status(404).json({ ok: false, code: 'FORMAT_NOT_FOUND' });
    const admin = isAdminAuthorized(req);
    const options = {};
    if (admin) {
      const rateCard = await store.getRateCard(req.params.id);
      const normalized = estimator.normalizeInput(req.body || {});
      const design = normalized.progettazione ? await resolveDesignPrice(normalized.superficieMq) : null;
      options.rateCard = rateCard;
      options.designPrice = design?.price ?? null;
    }
    const result = estimator.estimate(format, req.body || {}, options);
    result.scope = admin ? 'admin_con_tariffe_interne' : 'pubblico_senza_prezzi_interni';
    res.json({ ok: true, estimate: result });
  }));

  app.get('/api/format-factory/formats/:id/cad', requireAdmin, safe(async (req, res) => {
    const { dxf } = await load();
    const preview = dxf.buildDetail('D01', Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, Number(v) || v])));
    res.json({ ok: true, formatId: req.params.id, details: dxf.DETAIL_META.map(d => ({ ...d, entityCount: dxf.buildDetail(d.id).entityCount })), preview: { detailId: preview.detailId, entityCount: preview.entityCount, params: preview.params } });
  }));

  app.get('/api/format-factory/formats/:id/cad/:file', requireAdmin, safe(async (req, res) => {
    const { dxf } = await load();
    const detailId = path.basename(String(req.params.file)).replace(/\.dxf$/i, '').toUpperCase();
    const detail = dxf.buildDetail(detailId, Object.fromEntries(Object.entries(req.query || {}).map(([k, v]) => [k, Number(v) || v])));
    res.setHeader('Content-Type', 'application/dxf; charset=ascii');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.id}-${detail.file}"`);
    res.send(dxf.renderDxf(detail));
  }));

  app.post('/api/format-factory/jobs', requireAdmin, safe(async (req, res) => {
    const store = await getStore();
    const { workflow } = await load();
    const body = req.body || {};
    const storeMod = await load();
    const archiveDir = path.join(runtimeBase(storeMod.store), 'archives', `${body.formatId || 'new'}-${Date.now()}`);
    const depsWf = { archiveDir, onJob: (job) => store.saveJob(job) };
    if (body.mode === 'existing') {
      const format = await store.getFormat(body.formatId);
      if (!format) return res.status(404).json({ ok: false, code: 'FORMAT_NOT_FOUND' });
      const job = await workflow.runWorkflowForExistingFormat(format, depsWf);
      return res.json({ ok: true, job: { ...job, draft: undefined }, stored: true });
    }
    const job = await workflow.runWorkflow(body.input || {}, depsWf);
    res.json({ ok: true, job: { ...job, draft: undefined }, stored: true });
  }));

  app.get('/api/format-factory/jobs', requireAdmin, safe(async (_req, res) => {
    const store = await getStore();
    res.json({ ok: true, jobs: await store.listJobs() });
  }));

  app.get('/api/format-factory/jobs/:id', requireAdmin, safe(async (req, res) => {
    const store = await getStore();
    const job = await store.getJob(req.params.id);
    if (!job) return res.status(404).json({ ok: false, code: 'JOB_NOT_FOUND' });
    res.json({ ok: true, job });
  }));

  app.get('/api/format-factory/formats/:id/requests', requireAdmin, safe(async (req, res) => {
    let rows = [];
    try { rows = await firebaseSelect(FIREBASE_QUOTES_COLLECTION, ''); } catch { rows = []; }
    const list = (Array.isArray(rows) ? rows : [])
      .filter(r => String(r?.formatId || r?.format_id || '') === req.params.id)
      .map(r => ({ id: r.id || r.app_id || null, created_at: r.created_at || r.timestamp || null, clientName: r.clientName || [r.firstName, r.lastName].filter(Boolean).join(' '), email: r.email || null, phone: r.phone || null, status: r.status || null, formatId: r.formatId || r.format_id, businessType: r.businessType || null, location: r.location || null, squareMeters: r.squareMeters || null, projectDescription: r.projectDescription || null }))
      .slice(0, 100);
    res.json({ ok: true, count: list.length, requests: list });
  }));
};

