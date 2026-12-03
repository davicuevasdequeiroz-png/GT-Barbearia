/**
 * ============================================================================
 * GT BARBEARIA — INTEGRAÇÃO AUTOMÁTICA GOOGLE SHEETS + RADAR DE PÓS-VENDA
 * ============================================================================
 * COMO USAR:
 * 1. Crie uma Planilha Google nova (ex: "GT Barbearia - Controle Clientes").
 * 2. No menu superior, clique em Extensões -> Apps Script.
 * 3. Apague o código padrão, cole TODO este arquivo e clique em Salvar (💾).
 * 4. Clique em "Implantar" -> "Nova implantação":
 *    - Tipo: "App da Web"
 *    - Executar como: "Eu"
 *    - Quem pode acessar: "Qualquer pessoa"
 * 5. Copie a URL gerada (terminada em /exec) e cole em recepcao/config.js
 *    no campo googleSheetsWebAppUrl.
 */

const SECRET_TOKEN = 'GT_BARBEARIA_2026_SEG'; // Mesmo valor de sheetsSecretToken em recepcao/config.js

const SHEETS = {
  ALL: 'Atendimentos_Geral',
  SEGISMUNDO: 'Unidade_Segismundo',
  GRANADA: 'Unidade_Granada',
  RADAR: 'Radar_Pos_Venda'
};

/**
 * Cria menu personalizado dentro da própria Planilha Google
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('✂️ GT Barbearia')
    .addItem(' Inicializar Abas da Planilha', 'setupSheets')
    .addItem('🔄 Recalcular Radar de Pós-Venda Agora', 'rebuildPosVendaRadar')
    .addItem('⏰ Ativar Atualização Diária Automática (08h)', 'installDailyTrigger')
    .addToUi();
}

/**
 * Recebe leituras do sistema da recepção (autocomplete + aba Pós-Venda)
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (SECRET_TOKEN && params.token !== SECRET_TOKEN) {
      return jsonResponse({ ok: false, error: 'Token inválido.' });
    }

    setupSheets();

    if (params.action === 'list') {
      const records = readAllRecords();
      return jsonResponse({ ok: true, records: records });
    }

    return jsonResponse({ ok: true, status: 'GT Barbearia Google Sheets Online' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

/**
 * Recebe cada novo atendimento registrado nas unidades Segismundo e Granada
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000); // Garante que 2 recepções enviando juntas nunca sobrescrevam linhas

  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (SECRET_TOKEN && payload.token !== SECRET_TOKEN) {
      return jsonResponse({ ok: false, error: 'Acesso não autorizado.' });
    }

    if (payload.action === 'register' && payload.record) {
      setupSheets();
      const saved = appendAttendanceRecord(payload.record);
      rebuildPosVendaRadar();
      return jsonResponse({ ok: true, duplicate: saved.duplicate });
    }

    return jsonResponse({ ok: false, error: 'Ação desconhecida.' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Garante que todas as abas existam com cabeçalhos formatados no padrão GT
 */
function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const attendanceHeaders = [
    'ID Registro',
    'Data Atendimento',
    'Unidade',
    'Nome do Cliente',
    'Celular',
    'Cliente Plano?',
    'Serviços Adquiridos',
    'Qtd Serviços',
    'Cosméticos Adquiridos',
    'Registrado Por',
    'Data/Hora Sistema'
  ];

  ensureSheetWithHeader(ss, SHEETS.ALL, attendanceHeaders);
  ensureSheetWithHeader(ss, SHEETS.SEGISMUNDO, attendanceHeaders);
  ensureSheetWithHeader(ss, SHEETS.GRANADA, attendanceHeaders);

  const radarHeaders = [
    'Nome do Cliente',
    'Celular',
    'Unidade Frequente',
    'Cliente Plano?',
    'Total Visitas',
    'Última Visita',
    'Dias Sem Voltar',
    'Status de Retorno',
    'O Que Sempre Compra',
    'Cosméticos Já Comprados',
    'Sugestão de Oferta (Cross-Sell / Retenção)',
    'Ação WhatsApp (1 Clique)'
  ];
  ensureSheetWithHeader(ss, SHEETS.RADAR, radarHeaders);
}

function ensureSheetWithHeader(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    const headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange
      .setBackground('#111111')
      .setFontColor('#FF6A00')
      .setFontWeight('bold')
      .setFontFamily('Arial');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * Grava o atendimento na aba Geral e também na aba específica da Unidade
 */
function appendAttendanceRecord(r) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const mainSheet = ss.getSheetByName(SHEETS.ALL);

  // Evita duplicidade caso a fila offline reenvie um ID já gravado
  const lastRow = mainSheet.getLastRow();
  if (lastRow > 1 && r.id) {
    const existingIds = mainSheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
    if (existingIds.indexOf(r.id) !== -1) {
      return { duplicate: true };
    }
  }

  const servicesArr = Array.isArray(r.services) ? r.services : [];
  const cosmeticsArr = Array.isArray(r.cosmetics) ? r.cosmetics : [];

  const rowValues = [
    r.id || Utilities.getUuid(),
    r.date || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'),
    r.unitName || r.unitId || '',
    r.clientName || '',
    r.phone || '',
    r.isPlanClient ? 'Sim' : 'Não',
    servicesArr.join(', ') || r.servicesText || '',
    servicesArr.length || 1,
    cosmeticsArr.join(', ') || r.cosmeticsText || '',
    r.registeredBy || '',
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss')
  ];

  mainSheet.appendRow(rowValues);

  // Grava também na aba exclusiva da unidade correspondente
  const unitId = String(r.unitId || '').toLowerCase();
  if (unitId.indexOf('segismundo') !== -1) {
    ss.getSheetByName(SHEETS.SEGISMUNDO).appendRow(rowValues);
  } else if (unitId.indexOf('granada') !== -1) {
    ss.getSheetByName(SHEETS.GRANADA).appendRow(rowValues);
  }

  return { duplicate: false };
}

/**
 * Lê os registros da aba Geral para sincronizar com o painel da recepção
 */
function readAllRecords() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.ALL);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const values = sheet.getRange(2, 1, lastRow - 1, 11).getValues();
  const tz = Session.getScriptTimeZone();

  return values.map(function (row) {
    let dateISO = '';
    if (row[1] instanceof Date) {
      dateISO = Utilities.formatDate(row[1], tz, 'yyyy-MM-dd');
    } else {
      dateISO = String(row[1] || '').slice(0, 10);
    }

    const unitName = String(row[2] || '');
    const unitId = unitName.toLowerCase().indexOf('granada') !== -1 ? 'granada' : 'segismundo';
    const phone = String(row[4] || '');
    const phoneDigits = phone.replace(/\D/g, '');
    const services = String(row[6] || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    const cosmetics = String(row[8] || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    return {
      id: String(row[0] || ''),
      date: dateISO,
      unitId: unitId,
      unitName: unitName,
      clientName: String(row[3] || ''),
      phone: phone,
      phoneDigits: phoneDigits,
      isPlanClient: String(row[5] || '').toLowerCase() === 'sim',
      services: services,
      cosmetics: cosmetics,
      registeredBy: String(row[9] || '')
    };
  });
}

/**
 * Reconstrói automaticamente a aba "Radar_Pos_Venda" consolidando o perfil de
 * cada cliente, dias sem voltar e qual serviço oferecer com desconto!
 */
function rebuildPosVendaRadar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  setupSheets();
  const radarSheet = ss.getSheetByName(SHEETS.RADAR);
  const records = readAllRecords();

  if (radarSheet.getLastRow() > 1) {
    radarSheet.getRange(2, 1, radarSheet.getLastRow() - 1, 12).clearContent();
  }
  if (records.length === 0) return;

  // Ordena cronologicamente
  records.sort(function (a, b) {
    return (a.date || '').localeCompare(b.date || '');
  });

  const todayISO = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const map = {};

  records.forEach(function (r) {
    const key = r.phoneDigits.length >= 10
      ? 'tel:' + r.phoneDigits
      : 'nome:' + r.clientName.toLowerCase().trim();
    if (!key || key === 'nome:') return;

    if (!map[key]) {
      map[key] = {
        clientName: r.clientName,
        phone: r.phone,
        phoneDigits: r.phoneDigits,
        unitName: r.unitName,
        isPlan: r.isPlanClient,
        visits: 0,
        lastDate: r.date,
        serviceCounts: {},
        cosmeticsSet: {}
      };
    }

    const p = map[key];
    p.clientName = r.clientName || p.clientName;
    if (r.phone) p.phone = r.phone;
    if (r.phoneDigits.length >= 10) p.phoneDigits = r.phoneDigits;
    p.isPlan = p.isPlan || r.isPlanClient;
    p.visits += 1;
    if (r.date >= p.lastDate) {
      p.lastDate = r.date;
      p.unitName = r.unitName || p.unitName;
    }

    (r.services || []).forEach(function (s) {
      p.serviceCounts[s] = (p.serviceCounts[s] || 0) + 1;
    });
    (r.cosmetics || []).forEach(function (c) {
      p.cosmeticsSet[c] = true;
    });
  });

  const rows = Object.keys(map).map(function (k) {
    const p = map[k];
    const daysAway = diffDays(p.lastDate, todayISO);

    let status = '🟢 Em dia';
    if (p.isPlan) {
      status = '🔵 Assinante Plano';
    } else if (daysAway >= 32) {
      status = '🔴 Sumido (32+ dias)';
    } else if (daysAway >= 21) {
      status = '🟡 Atenção (21+ dias)';
    }

    const habits = Object.keys(p.serviceCounts).filter(function (svc) {
      return p.serviceCounts[svc] >= Math.max(1, Math.ceil(p.visits * 0.5));
    });

    const hasCorte = Boolean(p.serviceCounts['Corte']);
    const hasBarba = Boolean(p.serviceCounts['Barba']);
    const hasSobrancelha = Boolean(p.serviceCounts['Sobrancelha']);
    const cosmeticsBought = Object.keys(p.cosmeticsSet);

    let suggestion = 'Manter relacionamento padrão';
    let offerTarget = '';

    if (p.visits >= 2) {
      if (hasCorte && hasBarba && !hasSobrancelha) {
        offerTarget = 'Sobrancelha';
        suggestion = 'Oferecer SOBRANCELHA c/ desconto (já paga Corte + Barba cheio)';
      } else if (hasCorte && !hasSobrancelha && !hasBarba) {
        offerTarget = 'Sobrancelha';
        suggestion = 'Oferecer SOBRANCELHA ou BARBA c/ desconto (só faz Corte)';
      } else if (hasCorte && hasSobrancelha && !hasBarba) {
        offerTarget = 'Hidratação / Selagem';
        suggestion = 'Oferecer HIDRATAÇÃO ou POMADA (já faz Corte + Sobrancelha)';
      } else if (hasBarba && cosmeticsBought.length === 0) {
        offerTarget = 'Óleo ou Balm para Barba';
        suggestion = 'Oferecer ÓLEO/BALM DE BARBA (faz barba sempre e nunca levou cosmético)';
      }
    } else if (!p.isPlan && daysAway >= 21) {
      suggestion = 'Convidar p/ renovar o corte nesta semana';
    }

    const firstName = String(p.clientName || '').trim().split(/\s+/)[0] || 'amigo';
    let waUrl = '';
    if (p.phoneDigits.length >= 10) {
      const fullPhone = p.phoneDigits.indexOf('55') === 0 ? p.phoneDigits : '55' + p.phoneDigits;
      const msg = offerTarget
        ? 'Fala ' + firstName + ', tudo certo? Aqui é da GT Barbearia (' + p.unitName + ')! Vi que você sempre faz ' + habits.join(' e ') + ' com a gente. Na sua próxima vinda liberei 20% OFF pra você experimentar ' + offerTarget + ' junto! Bora agendar?'
        : 'Fala ' + firstName + ', tudo certo? Aqui é da GT Barbearia (' + p.unitName + ')! Já faz ' + daysAway + ' dias do seu último corte. Bora garantir seu horário pra essa semana?';
      waUrl = 'https://wa.me/' + fullPhone + '?text=' + encodeURIComponent(msg);
    }

    return {
      daysAway: daysAway,
      waUrl: waUrl,
      values: [
        p.clientName,
        p.phone,
        p.unitName,
        p.isPlan ? 'Sim' : 'Não',
        p.visits,
        p.lastDate,
        daysAway,
        status,
        habits.join(', '),
        cosmeticsBought.join(', ') || 'Nenhum',
        suggestion,
        waUrl ? '📲 Chamar no WhatsApp' : 'Sem celular'
      ]
    };
  });

  // Clientes há mais dias sem voltar aparecem no topo da planilha
  rows.sort(function (a, b) {
    return b.daysAway - a.daysAway;
  });

  const matrix = rows.map(function (r) { return r.values; });
  radarSheet.getRange(2, 1, matrix.length, 12).setValues(matrix);

  // Aplica links clicáveis nativos (funciona em qualquer idioma de planilha e sem limite curto de caracteres)
  const richLinks = rows.map(function (r) {
    const builder = SpreadsheetApp.newRichTextValue().setText(
      r.waUrl ? '📲 Chamar no WhatsApp' : 'Sem celular'
    );
    if (r.waUrl) {
      builder.setLinkUrl(r.waUrl);
    }
    return [builder.build()];
  });
  radarSheet.getRange(2, 12, richLinks.length, 1).setRichTextValues(richLinks);
}

function diffDays(olderISO, newerISO) {
  if (!olderISO || !newerISO) return 0;
  const p1 = olderISO.split('-').map(Number);
  const p2 = newerISO.split('-').map(Number);
  const d1 = Date.UTC(p1[0], p1[1] - 1, p1[2]);
  const d2 = Date.UTC(p2[0], p2[1] - 1, p2[2]);
  return Math.max(0, Math.floor((d2 - d1) / 86400000));
}

function installDailyTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function (t) {
    if (t.getHandlerFunction() === 'rebuildPosVendaRadar') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('rebuildPosVendaRadar')
    .timeBased()
    .everyDays(1)
    .atHour(8)
    .create();
  SpreadsheetApp.getUi().alert('Gatilho diário ativado! Todo dia às 08h o Radar de Pós-Venda atualizará os dias sem voltar automaticamente.');
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
