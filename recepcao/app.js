// ============================================================================
// GT BARBEARIA — LÓGICA DO SISTEMA DE RECEPÇÃO, FILA OFFLINE & PÓS-VENDA
// ============================================================================

const CONFIG = window.GT_RECEPCAO_CONFIG;

const STORAGE_KEYS = {
  ACTIVE_UNIT: 'gt_recepcao_active_unit',
  LOCAL_RECORDS: 'gt_recepcao_records_cache_v1',
  OFFLINE_QUEUE: 'gt_recepcao_offline_queue_v1',
  DEMO_SESSION: 'gt_recepcao_demo_auth',
  DEMO_SEEDED: 'gt_recepcao_demo_seeded_v1'
};

const state = {
  user: null,
  isDemoAuth: false,
  activeUnit: null,
  activeTab: 'register',
  activeStrategy: 'crosssell',
  isManualAmount: false,
  records: [],
  offlineQueue: [],
  clientProfiles: [],
  firebaseAuth: null
};

// ─── Utilitários Financeiros & Tabelas de Preço ───
function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function formatBRL(value) {
  const n = Number(value) || 0;
  return 'R$ ' + n.toFixed(2).replace('.', ',');
}

function parseCurrencyBR(raw) {
  if (raw == null) return NaN;
  const cleaned = String(raw)
    .replace(/[R$\s]/gi, '')
    .trim();
  if (!cleaned) return NaN;
  // Se tiver vírgula (ex: "1.234,56" ou "74,99"), remove pontos de milhar e troca vírgula por ponto
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? round2(num) : NaN;
}

function getServicePriceMap() {
  const map = new Map();
  for (const item of CONFIG.serviceCatalog || []) {
    map.set(item.name, Number(item.price) || 0);
  }
  return map;
}

function getCosmeticPriceMap() {
  const map = new Map();
  for (const item of CONFIG.cosmeticCatalog || []) {
    map.set(item.name, Number(item.price) || 0);
  }
  return map;
}

function getPlanConfig(planId) {
  return (CONFIG.plans || []).find((p) => p.id === planId) || (CONFIG.plans || [])[0] || {
    id: 'fresh',
    name: 'Fresh Club',
    includedServices: ['Corte'],
    discountRate: 0.10
  };
}

/**
 * Calcula o valor financeiro exato do atendimento:
 * - Se isManualAmount = true: retorna SOMENTE o valor digitado (sem somar serviços nem cosméticos).
 * - Se isPlanClient = true: serviços inclusos no plano (Fresh/Elite/Royal) valem R$ 0,00;
 *   qualquer outro serviço ou cosmético recebe 10% de desconto.
 * - Se cliente avulso: soma integral dos preços de tabela.
 */
function calculateAttendanceFinancials({
  isPlanClient,
  planTier,
  services,
  cosmetics,
  isManualAmount,
  manualAmountRaw
}) {
  if (isManualAmount) {
    const parsed = parseCurrencyBR(manualAmountRaw);
    const valid = Number.isFinite(parsed);
    return {
      amount: valid ? parsed : 0,
      isValidManual: valid,
      modalityLabel: isPlanClient ? `Renovação ${getPlanConfig(planTier).name}` : 'Valor Manual / Assinatura',
      note: 'Valor único manual (sem acréscimo dos serviços)'
    };
  }

  const svcPrices = getServicePriceMap();
  const cosPrices = getCosmeticPriceMap();
  const plan = isPlanClient ? getPlanConfig(planTier) : null;
  const includedSet = new Set(plan ? plan.includedServices || [] : []);
  const discountFactor = plan ? 1 - (Number(plan.discountRate) || 0.10) : 1;

  let total = 0;
  let hadPlanZero = false;
  let hadPlanDiscount = false;

  const uniqueServices = [...new Set((services || []).filter(Boolean))];
  for (const svc of uniqueServices) {
    const base = svcPrices.get(svc) || 0;
    if (plan && includedSet.has(svc)) {
      hadPlanZero = true;
    } else if (plan && base > 0) {
      total += round2(base * discountFactor);
      hadPlanDiscount = true;
    } else {
      total += base;
    }
  }

  for (const cos of (cosmetics || []).filter(Boolean)) {
    const base = cosPrices.get(cos) || 0;
    if (plan && base > 0) {
      total += round2(base * discountFactor);
      hadPlanDiscount = true;
    } else {
      total += base;
    }
  }

  total = round2(total);

  let note = 'Cálculo automático pela tabela';
  if (plan) {
    if (total === 0 && hadPlanZero) {
      note = `Coberto pelo ${plan.name} (R$ 0,00 na planilha)`;
    } else if (hadPlanZero && hadPlanDiscount) {
      note = `${plan.name}: R$ 0 no plano + 10% OFF nos extras`;
    } else if (hadPlanDiscount) {
      note = `${plan.name}: 10% OFF aplicado`;
    } else {
      note = `Assinante ${plan.name}`;
    }
  }

  return {
    amount: total,
    isValidManual: true,
    modalityLabel: plan ? plan.name : 'Avulso',
    note
  };
}

// ─── Utilitários de Data (sempre fuso local para não virar o dia às 21h!) ───
function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatISOToBR(isoDate) {
  if (!isoDate || !isoDate.includes('-')) return isoDate || '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function daysBetweenISO(olderISO, newerISO) {
  if (!olderISO || !newerISO) return 0;
  const [y1, m1, d1] = olderISO.split('-').map(Number);
  const [y2, m2, d2] = newerISO.split('-').map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.max(0, Math.floor((utc2 - utc1) / 86400000));
}

function shiftDaysISO(baseISO, deltaDays) {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

// ─── Utilitários de Texto, Telefone e Segurança ───
function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function onlyDigits(str) {
  return String(str || '').replace(/\D/g, '');
}

function formatPhoneBR(value) {
  let digits = onlyDigits(value);
  if (digits.startsWith('55') && digits.length > 11) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function escapeHTML(str) {
  const div = document.createElement('div');
  div.textContent = str == null ? '' : String(str);
  return div.innerHTML;
}

function isFirebaseConfigured() {
  const apiKey = CONFIG?.firebaseConfig?.apiKey || '';
  return Boolean(apiKey && !apiKey.includes('COLE_SUA_') && !apiKey.includes('YOUR_'));
}

function isSheetsConfigured() {
  const url = CONFIG?.googleSheetsWebAppUrl || '';
  return Boolean(url && url.startsWith('https://script.google.com/'));
}

// ─── Armazenamento Local & Semente de Demonstração ───
function loadLocalState() {
  try {
    state.records = JSON.parse(localStorage.getItem(STORAGE_KEYS.LOCAL_RECORDS) || '[]');
  } catch {
    state.records = [];
  }
  try {
    state.offlineQueue = JSON.parse(localStorage.getItem(STORAGE_KEYS.OFFLINE_QUEUE) || '[]');
  } catch {
    state.offlineQueue = [];
  }

  // Se o Google Sheets real já estiver configurado, remove eventuais registros "demo-*" antigos do cache
  if (isSheetsConfigured()) {
    const cleaned = state.records.filter((r) => !String(r.id || '').startsWith('demo-'));
    if (cleaned.length !== state.records.length) {
      state.records = cleaned;
      saveLocalRecords();
    }
  }

  // Se ainda estiver sem Google Sheets conectado, popula exemplos realistas uma única vez
  // para demonstrar o caso do "Joãozinho" e o radar de clientes sem voltar.
  if (!isSheetsConfigured() && !localStorage.getItem(STORAGE_KEYS.DEMO_SEEDED) && state.records.length === 0) {
    const today = getTodayISO();
    state.records = [
      {
        id: 'demo-1',
        date: shiftDaysISO(today, -62),
        unitId: 'segismundo',
        unitName: 'Segismundo Pereira',
        clientName: 'Joãozinho Almeida',
        phone: '(34) 99811-2233',
        phoneDigits: '34998112233',
        isPlanClient: false,
        services: ['Corte', 'Barba'],
        cosmetics: []
      },
      {
        id: 'demo-2',
        date: shiftDaysISO(today, -36),
        unitId: 'segismundo',
        unitName: 'Segismundo Pereira',
        clientName: 'Joãozinho Almeida',
        phone: '(34) 99811-2233',
        phoneDigits: '34998112233',
        isPlanClient: false,
        services: ['Corte', 'Barba'],
        cosmetics: []
      },
      {
        id: 'demo-3',
        date: shiftDaysISO(today, -14),
        unitId: 'segismundo',
        unitName: 'Segismundo Pereira',
        clientName: 'Joãozinho Almeida',
        phone: '(34) 99811-2233',
        phoneDigits: '34998112233',
        isPlanClient: false,
        services: ['Corte', 'Barba'],
        cosmetics: []
      },
      {
        id: 'demo-4',
        date: shiftDaysISO(today, -38),
        unitId: 'granada',
        unitName: 'Granada',
        clientName: 'Matheus Ribeiro',
        phone: '(34) 99744-5566',
        phoneDigits: '34997445566',
        isPlanClient: false,
        services: ['Corte'],
        cosmetics: ['Pomada Modeladora']
      },
      {
        id: 'demo-5',
        date: shiftDaysISO(today, -25),
        unitId: 'segismundo',
        unitName: 'Segismundo Pereira',
        clientName: 'Lucas Ferreira',
        phone: '(34) 99622-8899',
        phoneDigits: '34996228899',
        isPlanClient: false,
        services: ['Corte', 'Sobrancelha'],
        cosmetics: []
      },
      {
        id: 'demo-6',
        date: shiftDaysISO(today, -29),
        unitId: 'granada',
        unitName: 'Granada',
        clientName: 'Rafael Costa',
        phone: '(34) 99912-3400',
        phoneDigits: '34999123400',
        isPlanClient: false,
        services: ['Corte'],
        cosmetics: []
      },
      {
        id: 'demo-7',
        date: shiftDaysISO(today, -11),
        unitId: 'granada',
        unitName: 'Granada',
        clientName: 'Rafael Costa',
        phone: '(34) 99912-3400',
        phoneDigits: '34999123400',
        isPlanClient: false,
        services: ['Corte'],
        cosmetics: []
      }
    ];
    saveLocalRecords();
    localStorage.setItem(STORAGE_KEYS.DEMO_SEEDED, '1');
  }

  rebuildClientIntelligence();
}

function saveLocalRecords() {
  localStorage.setItem(STORAGE_KEYS.LOCAL_RECORDS, JSON.stringify(state.records));
}

function saveOfflineQueue() {
  localStorage.setItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(state.offlineQueue));
  updateSyncIndicator();
}

// ─── Motor de Inteligência de Pós-Venda & Hábito de Compra ───
function rebuildClientIntelligence() {
  const today = getTodayISO();
  const map = new Map();

  // Ordena do mais antigo para o mais recente para consolidar histórico fielmente
  const sorted = [...state.records].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  for (const rec of sorted) {
    const digits = onlyDigits(rec.phoneDigits || rec.phone);
    const key = digits.length >= 10 ? `tel:${digits}` : `nome:${normalizeText(rec.clientName)}`;
    if (!key || key === 'nome:') continue;

    if (!map.has(key)) {
      map.set(key, {
        key,
        clientName: rec.clientName,
        phone: rec.phone || '',
        phoneDigits: digits,
        isPlanClient: Boolean(rec.isPlanClient),
        planTier: rec.planTier || '',
        totalVisits: 0,
        visitsLast45Days: 0,
        lastVisitDate: rec.date,
        lastUnitId: rec.unitId,
        lastUnitName: rec.unitName,
        lastBarber: rec.barber || '',
        serviceCounts: {},
        cosmeticCounts: {},
        lastCosmeticDate: null,
        lastCosmeticName: null,
        lastServices: []
      });
    }

    const profile = map.get(key);
    profile.clientName = rec.clientName || profile.clientName;
    if (rec.phone) profile.phone = rec.phone;
    if (digits.length >= 10) profile.phoneDigits = digits;
    profile.totalVisits += 1;

    if (daysBetweenISO(rec.date, today) <= 45) {
      profile.visitsLast45Days += 1;
    }

    const uniqueServices = [...new Set((rec.services || []).filter(Boolean))];
    const uniqueCosmetics = [...new Set((rec.cosmetics || []).filter(Boolean))];

    if (!profile.lastVisitDate || rec.date >= profile.lastVisitDate) {
      profile.lastVisitDate = rec.date;
      profile.lastUnitId = rec.unitId || profile.lastUnitId;
      profile.lastUnitName = rec.unitName || profile.lastUnitName;
      profile.lastBarber = rec.barber || profile.lastBarber;
      profile.lastServices = uniqueServices;
      profile.isPlanClient = Boolean(rec.isPlanClient) || uniqueServices.some((s) => /plano/i.test(s));
      if (rec.planTier) profile.planTier = rec.planTier;
    }

    for (const svc of uniqueServices) {
      profile.serviceCounts[svc] = (profile.serviceCounts[svc] || 0) + 1;
    }

    for (const cos of uniqueCosmetics) {
      profile.cosmeticCounts[cos] = (profile.cosmeticCounts[cos] || 0) + 1;
      if (!profile.lastCosmeticDate || rec.date >= profile.lastCosmeticDate) {
        profile.lastCosmeticDate = rec.date;
        profile.lastCosmeticName = cos;
      }
    }
  }

  const rules = CONFIG.retentionRules || {};
  const minVisits = rules.minVisitsForCrossSell || 2;
  const warningDays = rules.warningDays || 21;
  const inactiveDays = rules.inactiveDays || 32;
  const restockDays = rules.cosmeticRestockDays || 35;

  state.clientProfiles = Array.from(map.values()).map((p) => {
    const daysSinceLastVisit = daysBetweenISO(p.lastVisitDate, today);
    const daysSinceCosmetic = p.lastCosmeticDate ? daysBetweenISO(p.lastCosmeticDate, today) : null;

    // Serviços habituais (presentes em pelo menos metade das idas)
    const habitServices = Object.entries(p.serviceCounts)
      .filter(([, count]) => count >= Math.max(1, Math.ceil(p.totalVisits * 0.5)))
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);

    const serviceNames = Object.keys(p.serviceCounts);
    const hasCorte =
      Boolean(p.serviceCounts['Corte']) ||
      serviceNames.some((s) => /fresh|elite|royal/i.test(s));
    const hasBarba =
      Boolean(p.serviceCounts['Barba']) ||
      serviceNames.some((s) => /royal/i.test(s));
    const hasSobrancelha =
      Boolean(p.serviceCounts['Sobrancelha']) ||
      serviceNames.some((s) => /elite/i.test(s));
    const hasHidratacao =
      Boolean(p.serviceCounts['Hidratação']) ||
      Boolean(p.serviceCounts['Selagem']) ||
      Boolean(p.serviceCounts['Botox']) ||
      Boolean(p.serviceCounts['Hidratação / Selagem']);
    const hasPigmentacao =
      Boolean(p.serviceCounts['Pigmentação']) ||
      Boolean(p.serviceCounts['Camuflagem']) ||
      Boolean(p.serviceCounts['Limpeza de pele (esfoliação e argila)']);
    const totalCosmeticsBought = Object.values(p.cosmeticCounts).reduce((s, n) => s + n, 0);

    // Lógica de Cross-Sell: NUNCA dar desconto no que ele já compra sempre!
    let suggestedAddOn = null;
    let crossSellReason = '';

    if (p.totalVisits >= minVisits) {
      if (hasCorte && hasBarba && !hasSobrancelha) {
        suggestedAddOn = 'Sobrancelha';
        crossSellReason = `Sempre faz Corte + Barba (${p.totalVisits} visitas) e ainda nunca incluiu Sobrancelha.`;
      } else if (hasCorte && !hasSobrancelha && !hasBarba) {
        suggestedAddOn = 'Sobrancelha (ou Barba)';
        crossSellReason = `Vem há ${p.totalVisits} visitas fazendo apenas Corte — excelente margem p/ testar Sobrancelha.`;
      } else if (hasCorte && hasSobrancelha && !hasBarba && !hasHidratacao) {
        suggestedAddOn = 'Hidratação ou Limpeza de Pele';
        crossSellReason = `Já é fiel em Corte + Sobrancelha (${p.totalVisits} visitas), mas nunca fez Hidratação/Limpeza.`;
      } else if (hasBarba && totalCosmeticsBought === 0) {
        suggestedAddOn = 'Óleo para Barba ou Balm 120ml';
        crossSellReason = `Cuida da barba há ${p.totalVisits} visitas, mas nunca levou linha home-care de barba.`;
      } else if (hasCorte && hasBarba && hasSobrancelha && !hasPigmentacao && !hasHidratacao) {
        suggestedAddOn = 'Hidratação, Limpeza de Pele ou Pigmentação';
        crossSellReason = `Já faz o combo triplo (${p.totalVisits} visitas) — próximo degrau de ticket é tratamento/pigmentação.`;
      }
    }

    // Dica enxuta de 1 linha para o balcão na hora da recepção
    let counterTipHTML = '';
    if (p.isPlanClient && totalCosmeticsBought === 0) {
      counterTipHTML = `${p.totalVisits}ª visita registrada • Assinante Club GT: como hoje não desembolsa pelo plano, ofereça <strong>Pomada</strong> ou <strong>Sobrancelha/Barba avulsa</strong> no caixa.`;
    } else if (suggestedAddOn) {
      counterTipHTML = `${p.totalVisits} visitas (${habitServices.join(' + ')}) • Nunca fez <strong>${escapeHTML(suggestedAddOn)}</strong> — ofereça hoje com condição especial!`;
    } else if (!p.isPlanClient && p.visitsLast45Days >= 2) {
      const idealPlan = hasBarba ? 'Royal Club (R$ 139,99)' : hasSobrancelha ? 'Elite Club (R$ 104,99)' : 'Fresh Club (R$ 74,99)';
      counterTipHTML = `Veio ${p.visitsLast45Days}x nos últimos 45 dias no avulso • Perfil quente para assinar o <strong>${idealPlan}</strong>!`;
    } else {
      counterTipHTML = `Última visita há ${daysSinceLastVisit} dia(s) (${escapeHTML((p.lastServices || []).join(', '))}).`;
    }

    // Classificação de Inatividade / Retorno
    const isInactive = !p.isPlanClient && daysSinceLastVisit >= warningDays;
    const isUrgentInactive = !p.isPlanClient && daysSinceLastVisit >= inactiveDays;

    // Classificação de Reposição de Cosmético ou Upgrade para Assinatura
    const needsCosmeticRestock = Boolean(p.lastCosmeticName && daysSinceCosmetic >= restockDays);
    const isPlanCandidate = !p.isPlanClient && p.visitsLast45Days >= 2;
    const recommendedPlanName = hasBarba
      ? 'Royal Club GT (Corte + Barba ilimitados por R$ 139,99/mês)'
      : hasSobrancelha
        ? 'Elite Club GT (Corte + Sobrancelha ilimitados por R$ 104,99/mês)'
        : 'Fresh Club GT (Corte ilimitado por R$ 74,99/mês)';

    return {
      ...p,
      daysSinceLastVisit,
      daysSinceCosmetic,
      habitServices,
      suggestedAddOn,
      crossSellReason,
      counterTipHTML,
      isInactive,
      isUrgentInactive,
      needsCosmeticRestock,
      isPlanCandidate,
      recommendedPlanName
    };
  });

  updatePosVendaCounters();
}

// ─── Sincronização com Google Sheets (Envio + Leitura + Fila Offline) ───
async function sendRecordToSheets(record) {
  if (!isSheetsConfigured()) {
    return { ok: true, simulated: true };
  }

  const response = await fetch(CONFIG.googleSheetsWebAppUrl, {
    method: 'POST',
    redirect: 'follow',
    // text/plain evita preflight OPTIONS (CORS) no Google Apps Script permitindo ler o JSON real de retorno!
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: 'register',
      token: CONFIG.sheetsSecretToken || '',
      record
    })
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  if (response.url && response.url.includes('accounts.google.com')) {
    const authErr = new Error('PERMISSAO_APPS_SCRIPT');
    authErr.code = 'PERMISSAO_APPS_SCRIPT';
    throw authErr;
  }
  const rawText = await response.text();
  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    const parseErr = new Error('PERMISSAO_APPS_SCRIPT');
    parseErr.code = 'PERMISSAO_APPS_SCRIPT';
    throw parseErr;
  }
  if (!data.ok) {
    throw new Error(data.error || 'Erro retornado pela planilha');
  }
  return data;
}

async function fetchRecordsFromSheets() {
  if (!isSheetsConfigured()) {
    updateSyncIndicator();
    return;
  }

  const dot = document.getElementById('sync-dot');
  const label = document.getElementById('sync-label');
  if (dot) dot.className = 'sync-dot is-pending';
  if (label) label.textContent = 'SINCRONIZANDO...';

  try {
    await flushOfflineQueue();

    const url = new URL(CONFIG.googleSheetsWebAppUrl);
    url.searchParams.set('action', 'list');
    url.searchParams.set('token', CONFIG.sheetsSecretToken || '');

    const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (data.ok && Array.isArray(data.records)) {
      const sheetIds = new Set(data.records.map((r) => r.id));
      state.offlineQueue = state.offlineQueue.filter((q) => !sheetIds.has(q.id));
      saveOfflineQueue();

      const merged = [...data.records, ...state.offlineQueue];
      state.records = merged;
      saveLocalRecords();
      rebuildClientIntelligence();
      updateTodayCounter();
      if (state.activeTab === 'posvenda') renderPosVenda();
    }
  } catch (err) {
    console.warn('Falha ao buscar histórico da planilha (usando cache local):', err);
  } finally {
    updateSyncIndicator();
  }
}

async function flushOfflineQueue() {
  if (!isSheetsConfigured() || state.offlineQueue.length === 0 || !navigator.onLine) return;

  const remaining = [];
  for (const item of state.offlineQueue) {
    try {
      await sendRecordToSheets(item);
    } catch {
      remaining.push(item);
    }
  }
  state.offlineQueue = remaining;
  saveOfflineQueue();
}

function updateSyncIndicator() {
  const dot = document.getElementById('sync-dot');
  const label = document.getElementById('sync-label');
  const queueInfo = document.getElementById('offline-queue-info');
  if (!dot || !label) return;

  if (!isSheetsConfigured()) {
    dot.className = 'sync-dot is-demo';
    label.textContent = 'MODO LOCAL (SHEETS PENDENTE)';
    if (queueInfo) queueInfo.hidden = true;
    return;
  }

  if (state.offlineQueue.length > 0) {
    dot.className = 'sync-dot is-pending';
    label.textContent = `${state.offlineQueue.length} PENDENTE(S) P/ ENVIAR`;
    if (queueInfo) {
      queueInfo.hidden = false;
      queueInfo.textContent = `${state.offlineQueue.length} registro(s) aguardando conexão para subir ao Google Sheets.`;
    }
  } else {
    dot.className = 'sync-dot';
    label.textContent = 'GOOGLE SHEETS CONECTADO';
    if (queueInfo) queueInfo.hidden = true;
  }
}

// ─── Navegação de Telas (Login -> Unidade -> Painel) ───
function showScreen(screenName) {
  document.getElementById('view-login').hidden = screenName !== 'login';
  document.getElementById('view-unit').hidden = screenName !== 'unit';
  document.getElementById('view-workspace').hidden = screenName !== 'workspace';
}

function showAuthError(msg) {
  const box = document.getElementById('auth-error');
  if (!msg) {
    box.hidden = true;
    box.textContent = '';
    return;
  }
  box.textContent = msg;
  box.hidden = false;
}

function onAuthenticated(userObj, isDemo = false) {
  state.user = userObj;
  state.isDemoAuth = isDemo;
  showAuthError('');

  renderUnitSelector();

  const savedUnitId = sessionStorage.getItem(STORAGE_KEYS.ACTIVE_UNIT);
  const foundUnit = (CONFIG.units || []).find((u) => u.id === savedUnitId);

  if (foundUnit) {
    selectUnit(foundUnit.id);
  } else {
    showScreen('unit');
  }

  fetchRecordsFromSheets();
}

async function handleLogout() {
  sessionStorage.removeItem(STORAGE_KEYS.ACTIVE_UNIT);
  sessionStorage.removeItem(STORAGE_KEYS.DEMO_SESSION);
  state.user = null;
  state.activeUnit = null;

  if (state.firebaseAuth) {
    const { signOut } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js');
    await signOut(state.firebaseAuth);
  }
  showScreen('login');
}

// ─── Inicialização do Firebase Auth ───
async function initAuth() {
  const demoBanner = document.getElementById('demo-banner');

  if (!isFirebaseConfigured()) {
    demoBanner.hidden = false;
    if (sessionStorage.getItem(STORAGE_KEYS.DEMO_SESSION) === '1') {
      onAuthenticated({ email: 'modo-demo' }, true);
    } else {
      showScreen('login');
    }
    return;
  }

  demoBanner.hidden = true;

  try {
    const { initializeApp } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js');
    const {
      getAuth,
      onAuthStateChanged
    } = await import('https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js');

    const app = initializeApp(CONFIG.firebaseConfig);
    const auth = getAuth(app);
    state.firebaseAuth = auth;

    onAuthStateChanged(auth, (user) => {
      if (!user) {
        showScreen('login');
        return;
      }

      onAuthenticated(user, false);
    });
  } catch (err) {
    console.error('Erro ao iniciar Firebase:', err);
    showAuthError('Erro ao carregar configuração do Firebase. Verifique os dados em recepcao/config.js.');
    showScreen('login');
  }
}

// ─── Tela 2: Seleção de Unidade ───
function renderUnitSelector() {
  const grid = document.getElementById('unit-cards-grid');
  grid.innerHTML = '';

  for (const unit of CONFIG.units || []) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'unit-card';
    btn.innerHTML = `
      <span class="unit-card__badge">${escapeHTML(unit.badge)} • RECEPÇÃO</span>
      <strong class="unit-card__title">${escapeHTML(unit.name.toUpperCase())}</strong>
      <span class="unit-card__address">${escapeHTML(unit.address)}</span>
      <span class="unit-card__cta">
        <span>ACESSAR UNIDADE</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      </span>
    `;
    btn.addEventListener('click', () => selectUnit(unit.id));
    grid.appendChild(btn);
  }
}

function selectUnit(unitId) {
  const unit = (CONFIG.units || []).find((u) => u.id === unitId);
  if (!unit) return;

  state.activeUnit = unit;
  sessionStorage.setItem(STORAGE_KEYS.ACTIVE_UNIT, unit.id);

  document.getElementById('active-unit-name').textContent = unit.shortName;
  document.getElementById('form-unit-eyebrow').textContent = `UNIDADE ${unit.name.toUpperCase()}`;
  document.getElementById('posvenda-unit-filter').value = unit.id;

  populateBarberSelect(unit);
  updatePosVendaCounters();
  updateTodayCounter();
  updateSyncIndicator();
  resetAttendanceForm(false);
  switchTab('register');
  showScreen('workspace');
}

function populateBarberSelect(unit) {
  const select = document.getElementById('barber-select');
  if (!select) return;
  select.innerHTML = '<option value="">Selecione o barbeiro...</option>';
  for (const barber of unit.barbers || []) {
    const opt = document.createElement('option');
    opt.value = barber;
    opt.textContent = barber;
    select.appendChild(opt);
  }
  const shopOpt = document.createElement('option');
  shopOpt.value = 'Recepção (Sem corte)';
  shopOpt.textContent = 'Recepção (Apenas Plano / Cosmético)';
  select.appendChild(shopOpt);
}

function updateTodayCounter() {
  if (!state.activeUnit) return;
  const today = getTodayISO();
  const count = state.records.filter(
    (r) => r.unitId === state.activeUnit.id && r.date === today
  ).length;
  document.getElementById('today-counter').textContent = `${count} HOJE`;
}

// ─── Alternância entre REGISTRAR e PÓS-VENDA ───
function switchTab(tabName) {
  state.activeTab = tabName;
  document.getElementById('tab-register').hidden = tabName !== 'register';
  document.getElementById('tab-posvenda').hidden = tabName !== 'posvenda';

  document.getElementById('tab-trigger-register').classList.toggle('is-active', tabName === 'register');
  document.getElementById('tab-trigger-posvenda').classList.toggle('is-active', tabName === 'posvenda');

  if (tabName === 'posvenda') {
    renderPosVenda();
  } else {
    document.getElementById('client-name').focus();
  }
}

// ─── Linhas Dinâmicas de Serviços (+) e Cosméticos (Opcional) ───
function createDynamicRow({ catalogItems, placeholder, selectedValue = '', allowRemove = false, onChange }) {
  const wrapper = document.createElement('div');
  wrapper.className = 'dynamic-row';

  const mainRow = document.createElement('div');
  mainRow.className = 'dynamic-row__main';

  const select = document.createElement('select');
  select.className = 'field__input dynamic-select';

  const emptyOpt = document.createElement('option');
  emptyOpt.value = '';
  emptyOpt.textContent = placeholder;
  select.appendChild(emptyOpt);

  for (const entry of catalogItems) {
    const name = typeof entry === 'string' ? entry : entry.name;
    const price = typeof entry === 'object' && entry.price != null ? ` — ${formatBRL(entry.price)}` : '';
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = `${name}${price}`;
    if (name === selectedValue) opt.selected = true;
    select.appendChild(opt);
  }

  select.addEventListener('change', () => {
    if (onChange) onChange(select.value);
    refreshFinancialPreview();
  });

  mainRow.appendChild(select);

  if (allowRemove) {
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'btn-remove-row';
    removeBtn.title = 'Remover item';
    removeBtn.setAttribute('aria-label', 'Remover item');
    removeBtn.innerHTML = '&times;';
    removeBtn.addEventListener('click', () => {
      wrapper.remove();
      if (onChange) onChange('');
      refreshFinancialPreview();
    });
    mainRow.appendChild(removeBtn);
  }

  wrapper.appendChild(mainRow);
  return wrapper;
}

function addServiceRow(initialValue = '') {
  const list = document.getElementById('services-list');
  const allowRemove = list.children.length > 0;
  const catalog = CONFIG.serviceCatalog || (CONFIG.services || []).map((name) => ({ name }));
  const row = createDynamicRow({
    catalogItems: catalog,
    placeholder: 'Selecione o serviço realizado...',
    selectedValue: initialValue,
    allowRemove
  });
  list.appendChild(row);
  refreshFinancialPreview();
}

function addCosmeticRow(initialValue = '') {
  const list = document.getElementById('cosmetics-list');
  const allowRemove = list.children.length > 0;
  const catalog = CONFIG.cosmeticCatalog || (CONFIG.cosmetics || []).map((name) => ({ name }));
  const row = createDynamicRow({
    catalogItems: catalog,
    placeholder: 'Nenhum cosmético adquirido (opcional)',
    selectedValue: initialValue,
    allowRemove,
    onChange: updateAddCosmeticVisibility
  });
  list.appendChild(row);
  updateAddCosmeticVisibility();
  refreshFinancialPreview();
}

function updateAddCosmeticVisibility() {
  const selects = [...document.querySelectorAll('#cosmetics-list .dynamic-select')];
  const anyChosen = selects.some((s) => s.value !== '');
  document.getElementById('btn-add-cosmetic').hidden = !anyChosen;
}

function collectDynamicValues(containerSelector) {
  const rows = [...document.querySelectorAll(`${containerSelector} .dynamic-row`)];
  const values = [];
  for (const row of rows) {
    const sel = row.querySelector('.dynamic-select');
    if (sel && sel.value) {
      values.push(sel.value);
    }
  }
  return values;
}

function setManualAmountMode(active, presetValue = '') {
  state.isManualAmount = Boolean(active);
  const box = document.getElementById('manual-amount-box');
  const toggleBtn = document.getElementById('btn-toggle-manual-amount');
  const input = document.getElementById('manual-amount-input');

  box.hidden = !state.isManualAmount;
  toggleBtn.hidden = state.isManualAmount;

  if (state.isManualAmount) {
    if (presetValue) input.value = presetValue;
    input.focus();
  } else {
    input.value = '';
  }
  refreshFinancialPreview();
}

function refreshFinancialPreview() {
  const isPlanClient = document.getElementById('is-plan-client')?.checked || false;
  const planTier = document.getElementById('plan-tier-select')?.value || 'fresh';
  const services = collectDynamicValues('#services-list');
  const cosmetics = collectDynamicValues('#cosmetics-list');
  const manualRaw = document.getElementById('manual-amount-input')?.value || '';

  const calc = calculateAttendanceFinancials({
    isPlanClient,
    planTier,
    services,
    cosmetics,
    isManualAmount: state.isManualAmount,
    manualAmountRaw: manualRaw
  });

  const valEl = document.getElementById('amount-preview-value');
  const noteEl = document.getElementById('amount-preview-note');
  if (valEl) valEl.textContent = formatBRL(calc.amount);
  if (noteEl) noteEl.textContent = calc.note;

  // Se o atendimento for 100% coberto pelo plano (R$ 0,00) e não estiver em renovação manual,
  // dispensa exigir Pix/Cartão/Dinheiro!
  const paySelect = document.getElementById('payment-method');
  const payTag = document.getElementById('payment-req-tag');
  if (paySelect && payTag) {
    const isZeroCoveredByPlan = isPlanClient && !state.isManualAmount && calc.amount === 0 && services.length > 0;
    if (isZeroCoveredByPlan) {
      payTag.textContent = 'COBERTO PELO PLANO (R$ 0)';
      payTag.classList.add('field__req--muted');
      paySelect.required = false;
    } else {
      payTag.textContent = 'OBRIGATÓRIO';
      payTag.classList.remove('field__req--muted');
      paySelect.required = true;
    }
  }

  // Se estiver lançando renovação manual ou comprando cosmético avulso, serviço fica opcional
  const svcTag = document.getElementById('service-req-tag');
  if (svcTag) {
    const serviceOptional = state.isManualAmount || cosmetics.length > 0;
    svcTag.textContent = serviceOptional ? 'OPCIONAL' : 'OBRIGATÓRIO';
    svcTag.classList.toggle('field__req--muted', serviceOptional);
  }

  return calc;
}

function updatePlanToggleUI() {
  const isPlan = document.getElementById('is-plan-client').checked;
  const phoneInput = document.getElementById('client-phone');
  const phoneTag = document.getElementById('phone-req-tag');
  const tierWrap = document.getElementById('plan-tier-wrap');

  if (tierWrap) tierWrap.hidden = !isPlan;
  phoneInput.required = !isPlan;
  if (isPlan) {
    phoneTag.textContent = 'OPCIONAL (PLANO)';
    phoneTag.classList.add('field__req--muted');
    phoneInput.placeholder = '(34) 99999-9999 (opcional)';
  } else {
    phoneTag.textContent = 'OBRIGATÓRIO';
    phoneTag.classList.remove('field__req--muted');
    phoneInput.placeholder = '(34) 99999-9999';
  }
  refreshFinancialPreview();
}

function resetAttendanceForm(keepFeedback = true) {
  const form = document.getElementById('attendance-form');
  form.reset();

  document.getElementById('visit-date').value = getTodayISO();
  document.getElementById('is-plan-client').checked = false;
  document.getElementById('plan-tier-select').value = 'fresh';
  document.getElementById('payment-method').value = '';
  state.isManualAmount = false;
  document.getElementById('manual-amount-box').hidden = true;
  document.getElementById('btn-toggle-manual-amount').hidden = false;
  document.getElementById('manual-amount-input').value = '';

  document.getElementById('services-list').innerHTML = '';
  addServiceRow('');

  document.getElementById('cosmetics-list').innerHTML = '';
  addCosmeticRow('');

  updatePlanToggleUI();

  document.getElementById('client-suggestions').hidden = true;
  document.getElementById('counter-tip').hidden = true;
  document.getElementById('form-error').hidden = true;

  if (!keepFeedback) {
    document.getElementById('register-feedback').hidden = true;
  }
}

// ─── Autocomplete de Cliente + Dica de Balcão ───
function updateCounterTipForMatch(profile) {
  const tipBox = document.getElementById('counter-tip');
  const tipText = document.getElementById('counter-tip-text');
  if (!profile || !profile.counterTipHTML) {
    tipBox.hidden = true;
    return;
  }
  tipText.innerHTML = profile.counterTipHTML;
  tipBox.hidden = false;
}

function handleClientNameInput() {
  const nameInput = document.getElementById('client-name');
  const listEl = document.getElementById('client-suggestions');
  const query = normalizeText(nameInput.value);

  if (query.length < 2) {
    listEl.hidden = true;
    document.getElementById('counter-tip').hidden = true;
    return;
  }

  const digitsQuery = onlyDigits(nameInput.value);
  const matches = state.clientProfiles
    .filter(
      (p) =>
        normalizeText(p.clientName).includes(query) ||
        (digitsQuery.length >= 3 && p.phoneDigits.includes(digitsQuery))
    )
    .slice(0, 5);

  if (matches.length === 0) {
    listEl.hidden = true;
    document.getElementById('counter-tip').hidden = true;
    return;
  }

  // Se digitou exatamente o nome de alguém que já existe, mostra a dica mesmo sem clicar
  const exact = matches.find((p) => normalizeText(p.clientName) === query);
  updateCounterTipForMatch(exact || null);

  listEl.innerHTML = '';
  for (const profile of matches) {
    const li = document.createElement('li');
    li.className = 'suggestion-item';
    li.setAttribute('role', 'option');
    li.innerHTML = `
      <span class="suggestion-item__name">${escapeHTML(profile.clientName)}</span>
      <span class="suggestion-item__meta">${escapeHTML(profile.phone || 'Cliente Plano')} • ${profile.totalVisits} visita(s)</span>
    `;
    li.addEventListener('mousedown', (e) => {
      e.preventDefault(); // Evita perder o foco antes do preenchimento
      applyClientSuggestion(profile);
    });
    listEl.appendChild(li);
  }
  listEl.hidden = false;
}

function applyClientSuggestion(profile) {
  document.getElementById('client-name').value = profile.clientName;
  if (profile.phone) {
    document.getElementById('client-phone').value = formatPhoneBR(profile.phone);
  }
  if (profile.isPlanClient) {
    document.getElementById('is-plan-client').checked = true;
    if (profile.planTier) {
      document.getElementById('plan-tier-select').value = profile.planTier;
    }
    updatePlanToggleUI();
  }
  document.getElementById('client-suggestions').hidden = true;
  updateCounterTipForMatch(profile);
}

// ─── Submissão do Atendimento ───
async function handleAttendanceSubmit(e) {
  e.preventDefault();
  const errorBox = document.getElementById('form-error');
  errorBox.hidden = true;
  document.getElementById('register-feedback').hidden = true;

  const clientName = document.getElementById('client-name').value.trim();
  const isPlanClient = document.getElementById('is-plan-client').checked;
  const planTier = isPlanClient ? document.getElementById('plan-tier-select').value : '';
  const phoneRaw = document.getElementById('client-phone').value.trim();
  const phoneDigits = onlyDigits(phoneRaw);
  const visitDate = document.getElementById('visit-date').value || getTodayISO();
  const barber = document.getElementById('barber-select').value;
  const services = [...new Set(collectDynamicValues('#services-list'))];
  const cosmetics = collectDynamicValues('#cosmetics-list');
  const paymentSelected = document.getElementById('payment-method').value;
  const manualRaw = document.getElementById('manual-amount-input').value;

  if (!clientName) {
    errorBox.textContent = 'Informe o nome do cliente.';
    errorBox.hidden = false;
    document.getElementById('client-name').focus();
    return;
  }

  if (!isPlanClient && phoneDigits.length < 10) {
    errorBox.textContent = 'Informe o número de celular com DDD (ou marque Cliente do Plano).';
    errorBox.hidden = false;
    document.getElementById('client-phone').focus();
    return;
  }

  if (!barber) {
    errorBox.textContent = 'Selecione qual barbeiro realizou o atendimento.';
    errorBox.hidden = false;
    document.getElementById('barber-select').focus();
    return;
  }

  if (services.length === 0 && cosmetics.length === 0 && !state.isManualAmount) {
    errorBox.textContent = 'Selecione pelo menos um serviço, cosmético ou informe um valor de renovação (+).';
    errorBox.hidden = false;
    return;
  }

  const financials = calculateAttendanceFinancials({
    isPlanClient,
    planTier,
    services,
    cosmetics,
    isManualAmount: state.isManualAmount,
    manualAmountRaw: manualRaw
  });

  if (state.isManualAmount && (!financials.isValidManual || financials.amount <= 0)) {
    errorBox.textContent = 'Informe um valor válido em R$ para a renovação / lançamento manual.';
    errorBox.hidden = false;
    document.getElementById('manual-amount-input').focus();
    return;
  }

  if (financials.amount > 0 && !paymentSelected) {
    errorBox.textContent = 'Selecione a forma de pagamento (Pix, Cartão ou Dinheiro).';
    errorBox.hidden = false;
    document.getElementById('payment-method').focus();
    return;
  }

  const finalPaymentMethod =
    financials.amount === 0 ? paymentSelected || 'Plano (R$ 0,00)' : paymentSelected;

  const effectiveServices =
    services.length > 0
      ? services
      : state.isManualAmount
        ? ['Renovação de Assinatura']
        : ['Compra de Cosmético'];

  const submitBtn = document.getElementById('btn-submit-attendance');
  const submitLabel = document.getElementById('btn-submit-label');
  submitBtn.disabled = true;
  submitLabel.textContent = 'SALVANDO NA PLANILHA...';

  const record = {
    id: `gt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    date: visitDate,
    dateBR: formatISOToBR(visitDate),
    unitId: state.activeUnit.id,
    unitName: state.activeUnit.name,
    barber,
    clientName,
    phone: phoneDigits ? formatPhoneBR(phoneDigits) : '',
    phoneDigits,
    isPlanClient,
    planTier,
    modality: financials.modalityLabel,
    paymentMethod: finalPaymentMethod,
    totalAmount: financials.amount,
    isManualAmount: state.isManualAmount,
    services: effectiveServices,
    servicesText: effectiveServices.join(', '),
    cosmetics,
    cosmeticsText: cosmetics.join(', '),
    registeredBy: state.user?.email || 'recepcao'
  };

  let savedOffline = false;
  let syncErrorReason = '';

  try {
    await sendRecordToSheets(record);
  } catch (err) {
    console.warn('Sem resposta imediata do Google Sheets — guardando na fila segura:', err);
    savedOffline = true;
    syncErrorReason = err?.code || '';
    state.offlineQueue.push(record);
    saveOfflineQueue();
  }

  state.records.push(record);
  saveLocalRecords();
  rebuildClientIntelligence();
  updateTodayCounter();
  updateSyncIndicator();

  // Mostra confirmação clara e já deixa limpo para o próximo atendimento
  const banner = document.getElementById('register-feedback');
  const titleEl = document.getElementById('feedback-title');
  const detailEl = document.getElementById('feedback-detail');

  banner.classList.toggle('is-offline', savedOffline);
  if (savedOffline) {
    titleEl.textContent = `Atendimento de ${clientName} guardado na fila local!`;
    detailEl.textContent =
      syncErrorReason === 'PERMISSAO_APPS_SCRIPT' || navigator.onLine
        ? 'A planilha pediu permissão de acesso: no Apps Script, mude "Quem pode acessar" para "Qualquer pessoa" e clique em Sincronizar no topo.'
        : 'Oscilação na internet: guardado na fila local e enviará ao Google Sheets automaticamente.';
  } else if (!isSheetsConfigured()) {
    titleEl.textContent = `Atendimento de ${clientName} registrado! (${formatBRL(record.totalAmount)} • ${record.paymentMethod})`;
    detailEl.textContent = `${record.services.join(' + ')} • Pronto para o próximo cliente.`;
  } else {
    titleEl.textContent = `Atendimento de ${clientName} registrado! (${formatBRL(record.totalAmount)} • ${record.paymentMethod})`;
    detailEl.textContent = `${record.services.join(' + ')}${cosmetics.length ? ` • Cosmético: ${cosmetics.join(', ')}` : ''} • Salvo na planilha.`;
  }
  banner.hidden = false;

  submitBtn.disabled = false;
  submitLabel.textContent = 'REGISTRAR ATENDIMENTO';

  resetAttendanceForm(true);
  document.getElementById('client-name').focus();
}

// ─── Renderização da Aba de Pós-Venda & Geração de Mensagens WhatsApp ───
function buildWhatsAppLink(phoneDigits, message) {
  if (!phoneDigits || phoneDigits.length < 10) return null;
  const fullPhone = phoneDigits.startsWith('55') ? phoneDigits : `55${phoneDigits}`;
  return `https://wa.me/${fullPhone}?text=${encodeURIComponent(message)}`;
}

function getFirstName(fullName) {
  return String(fullName || '').trim().split(/\s+/)[0] || 'amigo';
}

function updatePosVendaCounters() {
  const unitFilter = document.getElementById('posvenda-unit-filter')?.value || state.activeUnit?.id || 'all';
  const list = state.clientProfiles.filter((p) => unitFilter === 'all' || p.lastUnitId === unitFilter);

  const crossCount = list.filter((p) => Boolean(p.suggestedAddOn) && p.phoneDigits.length >= 10).length;
  const inactiveCount = list.filter((p) => p.isInactive && p.phoneDigits.length >= 10).length;
  const upsellCount = list.filter((p) => (p.needsCosmeticRestock || p.isPlanCandidate) && p.phoneDigits.length >= 10).length;

  const setTxt = (id, n) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(n);
  };
  setTxt('count-crosssell', crossCount);
  setTxt('count-inactive', inactiveCount);
  setTxt('count-upsell', upsellCount);

  const totalActionable = crossCount + inactiveCount + upsellCount;
  const badge = document.getElementById('posvenda-badge');
  if (badge) {
    badge.textContent = String(totalActionable);
    badge.hidden = totalActionable === 0;
  }
}

function renderPosVenda() {
  updatePosVendaCounters();

  const unitFilter = document.getElementById('posvenda-unit-filter').value;
  const searchQuery = normalizeText(document.getElementById('posvenda-search').value);
  const benefit = (document.getElementById('discount-offer-input').value || '20% OFF').trim();
  const container = document.getElementById('posvenda-list');

  const isSearching = searchQuery.length > 0;

  let filtered = state.clientProfiles.filter((p) => {
    if (unitFilter !== 'all' && p.lastUnitId !== unitFilter) return false;
    if (isSearching) {
      const searchDigits = onlyDigits(searchQuery);
      const matchName = normalizeText(p.clientName).includes(searchQuery);
      const matchPhone = searchDigits.length > 0 && p.phoneDigits.includes(searchDigits);
      // Ao pesquisar no campo de busca, encontra QUALQUER cliente cadastrado (mesmo recém-atendido)
      return matchName || matchPhone;
    }
    if (state.activeStrategy === 'crosssell') {
      return Boolean(p.suggestedAddOn);
    }
    if (state.activeStrategy === 'inactive') {
      return p.isInactive;
    }
    return p.needsCosmeticRestock || p.isPlanCandidate;
  });

  // Ordenação inteligente por impacto financeiro
  if (state.activeStrategy === 'inactive') {
    filtered.sort((a, b) => b.daysSinceLastVisit - a.daysSinceLastVisit);
  } else {
    filtered.sort((a, b) => b.totalVisits - a.totalVisits);
  }

  container.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Nenhum cliente nesta lista com os filtros atuais.';
    container.appendChild(empty);
  } else {
    for (const p of filtered) {
      const firstName = getFirstName(p.clientName);
      const unitLabel = p.lastUnitName ? `GT Barbearia (${p.lastUnitName})` : 'GT Barbearia';

      let badgeHTML = '';
      let habitLine = '';
      let recLine = '';
      let waMessage = '';
      let ctaText = 'CHAMAR NO WHATSAPP';
      const barberInfo = p.lastBarber ? ` • Barbeiro: ${p.lastBarber}` : '';

      if (isSearching && !p.suggestedAddOn && !p.isInactive && !p.needsCosmeticRestock && !p.isPlanCandidate) {
        badgeHTML = `<span class="pill pill--orange">${p.totalVisits} VISITA(S)</span>`;
        habitLine = `Último atendimento em ${formatISOToBR(p.lastVisitDate)}${barberInfo}: ${(p.lastServices || []).join(', ')}`;
        recLine = p.isPlanClient
          ? `Status: <strong>Assinante Club GT</strong> • Em dia (${p.daysSinceLastVisit} dia(s) desde a última vinda)`
          : `Status: <strong>Cliente em dia</strong> (${p.daysSinceLastVisit} dia(s) desde a última visita)`;
        ctaText = 'FALAR NO WHATSAPP';
        waMessage = `Fala ${firstName}, tudo certo? Aqui é da ${unitLabel}! Como posso te ajudar hoje?`;
      } else if (state.activeStrategy === 'crosssell' || (isSearching && p.suggestedAddOn)) {
        badgeHTML = `<span class="pill pill--orange">${p.totalVisits} VISITAS</span>`;
        habitLine = `Costuma adquirir: ${p.habitServices.join(' + ')} • Última ida: ${formatISOToBR(p.lastVisitDate)}${barberInfo}`;
        recLine = `Oferta cirúrgica: <strong>${escapeHTML(p.suggestedAddOn)} com ${escapeHTML(benefit)}</strong> (não dar desconto em ${escapeHTML(p.habitServices[0] || 'Corte')})`;
        ctaText = `OFERECER ${p.suggestedAddOn.toUpperCase()}`;
        waMessage = `Fala ${firstName}, tudo certo? Aqui é da ${unitLabel}! Vi que você sempre manda ${p.habitServices.join(' e ')} com a gente. Na sua próxima vinda, separei ${benefit} exclusivo pra você experimentar ${p.suggestedAddOn} junto! Bora deixar agendado?`;
      } else if (state.activeStrategy === 'inactive' || (isSearching && p.isInactive)) {
        const pillClass = p.isUrgentInactive ? 'pill pill--danger' : 'pill pill--orange';
        badgeHTML = `<span class="${pillClass}">${p.daysSinceLastVisit} DIAS SEM VIR</span>`;
        habitLine = `Último atendimento em ${formatISOToBR(p.lastVisitDate)}: ${(p.lastServices || []).join(', ')}`;
        const bonusPart = p.suggestedAddOn
          ? `Aproveite p/ oferecer <strong>${escapeHTML(p.suggestedAddOn)} (${escapeHTML(benefit)})</strong> na volta`
          : 'Convidar para renovar o visual antes do fim de semana';
        recLine = bonusPart;
        ctaText = 'REATIVAR CLIENTE';
        waMessage = p.suggestedAddOn
          ? `Fala ${firstName}, beleza? Aqui é da ${unitLabel}! Já faz ${p.daysSinceLastVisit} dias do seu último trato no visual. Bora agendar seu horário essa semana? Inclusive liberei ${benefit} em ${p.suggestedAddOn} pra você conhecer!`
          : `Fala ${firstName}, tudo certo? Aqui é da ${unitLabel}! Passando pra lembrar que já faz ${p.daysSinceLastVisit} dias da sua última visita. Quer garantir seu horário pra essa semana?`;
      } else {
        if (p.needsCosmeticRestock) {
          badgeHTML = `<span class="pill pill--orange">COSMÉTICO HÁ ${p.daysSinceCosmetic} DIAS</span>`;
          habitLine = `Levou "${p.lastCosmeticName}" em ${formatISOToBR(p.lastCosmeticDate)}`;
          recLine = `Potinho chegando ao fim: oferecer reposição de <strong>${escapeHTML(p.lastCosmeticName)}</strong>`;
          ctaText = 'OFERECER REPOSIÇÃO';
          waMessage = `Fala ${firstName}, tudo tranquilo? Aqui é da ${unitLabel}! Como já faz uns ${p.daysSinceCosmetic} dias que você levou ${p.lastCosmeticName}, imagino que já esteja chegando no fim. Quer que eu deixe uma unidade reservada pra sua próxima vinda?`;
        } else {
          badgeHTML = `<span class="pill pill--orange">${p.visitsLast45Days}X EM 45 DIAS</span>`;
          habitLine = `Cliente avulso frequente (${p.habitServices.join(' + ')})`;
          recLine = `Travar receita recorrente: apresentar <strong>${escapeHTML(p.recommendedPlanName)}</strong>`;
          ctaText = 'APRESENTAR CLUB GT';
          waMessage = `Fala ${firstName}! Aqui é da ${unitLabel}. Como você está sempre mantendo o visual alinhado com a gente, o ${p.recommendedPlanName} compensa demais pro seu perfil — você corta quantas vezes quiser no mês economizando. Quer que te explique rapidinho como ativar?`;
        }
      }

      const waLink = buildWhatsAppLink(p.phoneDigits, waMessage);
      const row = document.createElement('article');
      row.className = `client-row${state.activeStrategy === 'inactive' && p.isUrgentInactive ? ' client-row--urgent' : ''}`;
      row.innerHTML = `
        <div class="client-row__info">
          <div class="client-row__top">
            <strong class="client-row__name">${escapeHTML(p.clientName)}</strong>
            ${badgeHTML}
            <span class="pill">${escapeHTML(p.lastUnitName || '')}</span>
          </div>
          <p class="client-row__habit">${escapeHTML(habitLine)}</p>
          <p class="client-row__recommendation">${recLine}</p>
        </div>
        <div class="client-row__actions">
          ${
            waLink
              ? `<a href="${waLink}" target="_blank" rel="noopener noreferrer" class="btn btn--primary btn--compact">
                  <span>${escapeHTML(ctaText)}</span>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M6 18L18 6M6 6h12v12" />
                  </svg>
                </a>`
              : `<span class="pill">SEM CELULAR CADASTRADO</span>`
          }
        </div>
      `;
      container.appendChild(row);
    }
  }

  renderRecentRecords();
}

function renderRecentRecords() {
  const box = document.getElementById('recent-records-list');
  const recent = [...state.records]
    .sort((a, b) => (b.createdAt || b.date || '').localeCompare(a.createdAt || a.date || ''))
    .slice(0, 6);

  box.innerHTML = '';
  for (const r of recent) {
    const div = document.createElement('div');
    div.className = 'recent-item';
    div.innerHTML = `
      <div class="recent-item__top">
        <span>${escapeHTML(r.clientName)}${r.isPlanClient ? ' (Plano)' : ''}</span>
        <span>${r.totalAmount != null ? `${escapeHTML(formatBRL(r.totalAmount))} • ` : ''}${escapeHTML(formatISOToBR(r.date))}</span>
      </div>
      <div class="recent-item__sub">
        ${escapeHTML(r.unitName || '')}${r.barber ? ` • ${escapeHTML(r.barber)}` : ''}${r.paymentMethod ? ` • ${escapeHTML(r.paymentMethod)}` : ''} • ${escapeHTML((r.services || []).join(', '))}${
          r.cosmetics && r.cosmetics.length ? ` + ${escapeHTML(r.cosmetics.join(', '))}` : ''
        }
      </div>
    `;
    box.appendChild(div);
  }
}

// ─── Eventos da Interface ───
function bindEvents() {
  // Login com Email e Senha
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showAuthError('');

    if (!isFirebaseConfigured()) {
      showAuthError(
        'Para login real, cole o firebaseConfig do seu projeto em recepcao/config.js — ou clique abaixo em "Testar Sistema Agora (Modo Demo)".'
      );
      return;
    }

    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    if (!email || !password) {
      showAuthError('Preencha o e-mail da barbearia e a senha.');
      return;
    }

    const btn = document.getElementById('btn-login-email');
    btn.disabled = true;
    try {
      const { signInWithEmailAndPassword } = await import(
        'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js'
      );
      await signInWithEmailAndPassword(state.firebaseAuth, email, password);
    } catch (err) {
      console.error(err);
      showAuthError('E-mail ou senha incorretos.');
    } finally {
      btn.disabled = false;
    }
  });

  // Botão Modo Demo (só existe quando o Firebase ainda não foi configurado)
  document.getElementById('btn-login-demo').addEventListener('click', () => {
    if (isFirebaseConfigured()) return;
    sessionStorage.setItem(STORAGE_KEYS.DEMO_SESSION, '1');
    onAuthenticated({ email: 'modo-demo' }, true);
  });

  // Logout & Trocar unidade
  document.getElementById('btn-logout-unit').addEventListener('click', handleLogout);
  document.getElementById('btn-logout-main').addEventListener('click', handleLogout);
  document.getElementById('btn-switch-unit').addEventListener('click', () => {
    showScreen('unit');
  });

  // Abas principais (Registrar / Pós-Venda)
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Campos do formulário
  document.getElementById('is-plan-client').addEventListener('change', updatePlanToggleUI);
  document.getElementById('plan-tier-select').addEventListener('change', refreshFinancialPreview);

  document.getElementById('btn-toggle-manual-amount').addEventListener('click', () => {
    setManualAmountMode(true);
  });
  document.getElementById('btn-cancel-manual-amount').addEventListener('click', () => {
    setManualAmountMode(false);
  });
  document.getElementById('manual-amount-input').addEventListener('input', refreshFinancialPreview);
  document.querySelectorAll('.preset-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      document.getElementById('manual-amount-input').value = pill.dataset.amount;
      refreshFinancialPreview();
    });
  });

  const phoneInput = document.getElementById('client-phone');
  phoneInput.addEventListener('input', () => {
    phoneInput.value = formatPhoneBR(phoneInput.value);
    // Se digitou um telefone já existente, puxa dica de balcão mesmo que o nome tenha variação
    const digits = onlyDigits(phoneInput.value);
    if (digits.length >= 10) {
      const match = state.clientProfiles.find((p) => p.phoneDigits === digits);
      if (match) updateCounterTipForMatch(match);
    }
  });

  const nameInput = document.getElementById('client-name');
  nameInput.addEventListener('input', handleClientNameInput);
  nameInput.addEventListener('blur', () => {
    setTimeout(() => {
      document.getElementById('client-suggestions').hidden = true;
    }, 150);
  });

  document.getElementById('btn-add-service').addEventListener('click', () => addServiceRow(''));
  document.getElementById('btn-add-cosmetic').addEventListener('click', () => addCosmeticRow(''));

  document.getElementById('feedback-close').addEventListener('click', () => {
    document.getElementById('register-feedback').hidden = true;
  });

  document.getElementById('attendance-form').addEventListener('submit', handleAttendanceSubmit);

  // Pós-venda filtros & estratégias
  document.querySelectorAll('.strategy-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.activeStrategy = card.dataset.strategy;
      document.querySelectorAll('.strategy-card').forEach((c) =>
        c.classList.toggle('is-active', c === card)
      );
      renderPosVenda();
    });
  });

  document.getElementById('posvenda-unit-filter').addEventListener('change', renderPosVenda);
  document.getElementById('posvenda-search').addEventListener('input', renderPosVenda);
  document.getElementById('discount-offer-input').addEventListener('input', renderPosVenda);
  document.getElementById('btn-refresh-sheets').addEventListener('click', fetchRecordsFromSheets);
  document.getElementById('sync-status-btn').addEventListener('click', fetchRecordsFromSheets);

  // Assim que a internet voltar na barbearia, descarrega fila pendente sozinho
  window.addEventListener('online', () => {
    flushOfflineQueue();
  });
}

// ─── Boot ───
loadLocalState();
bindEvents();
initAuth();
