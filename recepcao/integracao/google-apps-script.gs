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
const SPREADSHEET_ID = '1vTlcSljIux0cutRNKImEcRZ29wnnIzE0_bJFOcALXAk'; // ID direto da planilha oficial GT Barbearia

const SHEETS = {
  DASHBOARD: 'Dashboard',
  ALL: 'Atendimentos_Geral',
  SEGISMUNDO: 'Unidade_Segismundo',
  GRANADA: 'Unidade_Granada',
  CAIXA_SEG: 'Caixa_Segismundo',
  REL_SEG: 'Relatorio_Segismundo',
  CAIXA_GRA: 'Caixa_Granada',
  REL_GRA: 'Relatorio_Granada',
  RADAR: 'Radar_Pos_Venda'
};

function getSpreadsheet() {
  if (SPREADSHEET_ID) {
    return SpreadsheetApp.openById(SPREADSHEET_ID);
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

/**
 * Cria menu personalizado dentro da própria Planilha Google.
 * Se clicarem em "Executar" direto pelo editor do Apps Script, inicializa as abas sem erro!
 */
function onOpen() {
  setupSheets();
  try {
    SpreadsheetApp.getUi()
      .createMenu('✂️ GT Barbearia')
      .addItem('Inicializar Abas da Planilha', 'setupSheets')
      .addItem('🔄 Recalcular Radar de Pós-Venda Agora', 'rebuildPosVendaRadar')
      .addItem('📅 Adicionar Próximo Mês no Caixa (Segismundo e Granada)', 'promptGenerateFinancialMonth')
      .addItem('⏰ Ativar Atualização Diária Automática (08h)', 'installDailyTrigger')
      .addToUi();
  } catch (err) {
    Logger.log('Abas criadas/verificadas com sucesso na planilha!');
  }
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
  const ss = getSpreadsheet();

  const attendanceHeaders = [
    'ID Registro',
    'Data Atendimento',
    'Unidade',
    'Barbeiro',
    'Nome do Cliente',
    'Celular',
    'Cliente Plano?',
    'Serviços Adquiridos',
    'Qtd Serviços',
    'Cosméticos Adquiridos',
    'Registrado Por',
    'Registrado no Sistema em',
    'Modalidade / Plano',
    'Forma de Pagamento',
    'Valor (R$)'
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
  ensureExecutiveDashboard(ss);
  ensureUnitFinancialTabs(ss, SHEETS.CAIXA_SEG, SHEETS.REL_SEG, SHEETS.SEGISMUNDO, 'SEGISMUNDO PEREIRA');
  ensureUnitFinancialTabs(ss, SHEETS.CAIXA_GRA, SHEETS.REL_GRA, SHEETS.GRANADA, 'GRANADA');
}

/**
 * Cria as abas Caixa_<Unidade> e Relatorio_<Unidade> APENAS se ainda não existirem.
 * NUNCA apaga nem sobrescreve valores manuais (CashBarber / Observações) lançados pelo gestor!
 */
function ensureUnitFinancialTabs(ss, caixaName, relName, sourceUnitSheet, unitLabel) {
  let caixa = ss.getSheetByName(caixaName);
  let rel = ss.getSheetByName(relName);
  if (caixa && caixa.getLastRow() > 1 && rel && rel.getLastRow() > 1) {
    return;
  }

  const now = new Date();
  if (!caixa) caixa = ss.insertSheet(caixaName);
  if (!rel) rel = ss.insertSheet(relName);

  if (caixa.getLastRow() === 0) {
    const headers = [
      'Data',
      'Forma de Pagamento',
      'Recepção (Automático)',
      'CashBarber / Externo (Manual)',
      'Valor Total',
      'Observações',
      'Semana'
    ];
    caixa.getRange(1, 1, 1, headers.length).setValues([headers])
      .setBackground('#111111')
      .setFontColor('#FF6A00')
      .setFontWeight('bold')
      .setFontFamily('Roboto');
    caixa.setFrozenRows(1);
    appendMonthToCaixaAndRelatorio(caixa, rel, sourceUnitSheet, unitLabel, now.getFullYear(), now.getMonth() + 1);
  }
}

function appendMonthToCaixaAndRelatorio(caixa, rel, sourceUnitSheet, unitLabel, year, month1Based) {
  const monthNames = [
    'JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO',
    'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'
  ];
  const mName = monthNames[month1Based - 1];
  const daysInMonth = new Date(year, month1Based, 0).getDate();
  const methods = ['Dinheiro', 'Pix', 'Cartão'];

  let weekNum = 1;
  const weeks = [];
  let currentWeekDates = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const dt = new Date(year, month1Based - 1, d, 12, 0, 0);
    const dow = dt.getDay(); // 0 = Domingo
    if (dow === 0) {
      if (currentWeekDates.length > 0) {
        weeks.push({ label: mName + ' ' + weekNum, dates: currentWeekDates });
        weekNum++;
        currentWeekDates = [];
      }
      continue;
    }
    currentWeekDates.push(dt);
  }
  if (currentWeekDates.length > 0) {
    weeks.push({ label: mName + ' ' + weekNum, dates: currentWeekDates });
  }

  let startRow = Math.max(2, caixa.getLastRow() + (caixa.getLastRow() > 1 ? 2 : 1));
  if (caixa.getLastRow() === 1) startRow = 2;

  weeks.forEach(function (wk, wIdx) {
    wk.dates.forEach(function (dt) {
      methods.forEach(function (method) {
        const r = startRow++;
        caixa.getRange(r, 1).setValue(dt).setNumberFormat('dd/MM/yyyy').setBackground('#FFE8D6').setFontWeight('bold');
        caixa.getRange(r, 2).setValue(method);
        caixa.getRange(r, 3).setFormula(
          '=SUMIFS(' + sourceUnitSheet + '!$O$2:$O; ' + sourceUnitSheet + '!$B$2:$B; A' + r + '; ' + sourceUnitSheet + '!$N$2:$N; B' + r + ')'
        ).setNumberFormat('R$ #,##0.00');
        caixa.getRange(r, 4).setNumberFormat('R$ #,##0.00').setBackground('#FFFDF9');
        caixa.getRange(r, 5).setFormula('=C' + r + '+D' + r).setNumberFormat('R$ #,##0.00').setFontWeight('bold');
        caixa.getRange(r, 6).setBackground('#F5F5F5');
        caixa.getRange(r, 7).setValue(wk.label).setHorizontalAlignment('center');
      });
    });
    if (wIdx < weeks.length - 1) startRow++; // linha em branco separando cada semana, igual planilha original
  });

  // Monta blocos semanais no Relatório Dinâmico da unidade
  if (rel.getLastRow() === 0) {
    rel.setHiddenGridlines(true);
    rel.getRange('B2:F2').merge().setValue('RELATÓRIO FINANCEIRO — UNIDADE ' + unitLabel)
      .setBackground('#111111').setFontColor('#FF6A00').setFontWeight('bold').setFontSize(13);
  }

  let relRow = Math.max(4, rel.getLastRow() + 2);
  weeks.forEach(function (wk) {
    rel.getRange(relRow, 2, 1, 2).merge().setValue(wk.label)
      .setBackground('#FF6A00').setFontColor('#FFFFFF').setFontWeight('bold').setHorizontalAlignment('center');
    relRow++;
    rel.getRange(relRow, 2, 1, 2).setValues([['Data', 'Faturamento Total']])
      .setBackground('#111111').setFontColor('#FFFFFF').setFontWeight('bold').setHorizontalAlignment('center');
    relRow++;
    const firstDayRow = relRow;
    wk.dates.forEach(function (dt) {
      rel.getRange(relRow, 2).setValue(dt).setNumberFormat('dd/MM/yyyy').setHorizontalAlignment('center');
      rel.getRange(relRow, 3).setFormula('=SUMIF(' + caixa.getName() + '!$A$2:$A; B' + relRow + '; ' + caixa.getName() + '!$E$2:$E)')
        .setNumberFormat('R$ #,##0.00');
      relRow++;
    });
    rel.getRange(relRow, 2).setValue('Total geral').setFontWeight('bold').setBackground('#E8E6E3').setHorizontalAlignment('center');
    rel.getRange(relRow, 3).setFormula('=SUM(C' + firstDayRow + ':C' + (relRow - 1) + ')')
      .setNumberFormat('R$ #,##0.00').setFontWeight('bold').setBackground('#E8E6E3');
    relRow += 2;
  });
}

function promptGenerateFinancialMonth() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt(
    'Adicionar Mês no Financeiro',
    'Digite MÊS/ANO (exemplo: 01/2027) para adicionar as semanas em Caixa e Relatório de Segismundo e Granada:',
    ui.ButtonSet.OK_CANCEL
  );
  if (resp.getSelectedButton() !== ui.Button.OK) return;
  const parts = String(resp.getResponseText() || '').trim().split('/');
  const m = Number(parts[0]);
  const y = Number(parts[1]);
  if (!m || m < 1 || m > 12 || !y || y < 2025) {
    ui.alert('Formato inválido. Use MM/AAAA (ex.: 01/2027).');
    return;
  }
  const ss = getSpreadsheet();
  ensureUnitFinancialTabs(ss, SHEETS.CAIXA_SEG, SHEETS.REL_SEG, SHEETS.SEGISMUNDO, 'SEGISMUNDO PEREIRA');
  ensureUnitFinancialTabs(ss, SHEETS.CAIXA_GRA, SHEETS.REL_GRA, SHEETS.GRANADA, 'GRANADA');
  appendMonthToCaixaAndRelatorio(ss.getSheetByName(SHEETS.CAIXA_SEG), ss.getSheetByName(SHEETS.REL_SEG), SHEETS.SEGISMUNDO, 'SEGISMUNDO PEREIRA', y, m);
  appendMonthToCaixaAndRelatorio(ss.getSheetByName(SHEETS.CAIXA_GRA), ss.getSheetByName(SHEETS.REL_GRA), SHEETS.GRANADA, 'GRANADA', y, m);
  ui.alert('Mês ' + m + '/' + y + ' adicionado com sucesso nas abas de Segismundo e Granada (sem apagar nenhum dado existente)!');
}

/**
 * Constrói a aba executiva "Dashboard" com fórmulas dinâmicas e gráficos nativos,
 * usando nomenclatura executiva discreta (sem termos sensíveis explícitos).
 */
function ensureExecutiveDashboard(ss) {
  let dash = ss.getSheetByName(SHEETS.DASHBOARD);
  if (dash && dash.getLastRow() > 0) return dash;
  if (!dash) {
    dash = ss.insertSheet(SHEETS.DASHBOARD, 0);
  }
  dash.setHiddenGridlines(true);

  const now = new Date();
  const curMonth = now.getMonth() + 1;
  const curYear = now.getFullYear();

  // Título e filtro de período
  dash.getRange('B2:K2').merge().setValue('GT BARBEARIA — PAINEL DE DESEMPENHO MENSAL')
    .setBackground('#111111').setFontColor('#FF6A00').setFontWeight('bold').setFontSize(14);

  dash.getRange('B4').setValue('Mês Referência (1-12):').setFontWeight('bold');
  dash.getRange('C4').setValue(curMonth).setBackground('#FFF3E6').setFontWeight('bold').setHorizontalAlignment('center');
  dash.getRange('D4').setValue('Ano Referência:').setFontWeight('bold');
  dash.getRange('E4').setValue(curYear).setBackground('#FFF3E6').setFontWeight('bold').setHorizontalAlignment('center');

  // Datas auxiliares ocultas na linha 5 para cálculo limpo de início/fim do mês atual e anterior
  dash.getRange('C5').setFormula('=DATE(E4; C4; 1)');
  dash.getRange('D5').setFormula('=EOMONTH(C5; 0)');
  dash.getRange('E5').setFormula('=EDATE(C5; -1)');
  dash.getRange('F5').setFormula('=EOMONTH(E5; 0)');
  dash.hideRows(5);

  const headers = [
    'Profissional',
    'Mês Anterior',
    'Mês Atual',
    'Evolução (%)',
    'Atend. Avulsos',
    'Atend. Club GT',
    'Extras & Cosméticos',
    'Itens / Cliente',
    'Índice GT',
    'Participação (%)'
  ];
  dash.getRange(7, 2, 1, headers.length).setValues([headers])
    .setBackground('#111111').setFontColor('#FF6A00').setFontWeight('bold').setHorizontalAlignment('center');

  const barbers = ['Carlim', 'Guilherme', 'Paulo Neto', 'Zidane', 'Eduardo'];
  barbers.forEach(function (name, idx) {
    const r = 8 + idx;
    dash.getRange(r, 2).setValue(name).setFontWeight('bold');
    // Mês Anterior
    dash.getRange(r, 3).setFormula('=COUNTIFS(Atendimentos_Geral!$D$2:$D; $B' + r + '; Atendimentos_Geral!$B$2:$B; ">="&$E$5; Atendimentos_Geral!$B$2:$B; "<="&$F$5)');
    // Mês Atual
    dash.getRange(r, 4).setFormula('=COUNTIFS(Atendimentos_Geral!$D$2:$D; $B' + r + '; Atendimentos_Geral!$B$2:$B; ">="&$C$5; Atendimentos_Geral!$B$2:$B; "<="&$D$5)');
    // Evolução (%)
    dash.getRange(r, 5).setFormula('=IF(C' + r + '=0; IF(D' + r + '>0; 1; 0); (D' + r + '-C' + r + ')/C' + r + ')').setNumberFormat('+0.0%;-0.0%;0.0%');
    // Atend. Avulsos
    dash.getRange(r, 6).setFormula('=COUNTIFS(Atendimentos_Geral!$D$2:$D; $B' + r + '; Atendimentos_Geral!$G$2:$G; "Não"; Atendimentos_Geral!$B$2:$B; ">="&$C$5; Atendimentos_Geral!$B$2:$B; "<="&$D$5)');
    // Atend. Club GT
    dash.getRange(r, 7).setFormula('=COUNTIFS(Atendimentos_Geral!$D$2:$D; $B' + r + '; Atendimentos_Geral!$G$2:$G; "Sim"; Atendimentos_Geral!$B$2:$B; ">="&$C$5; Atendimentos_Geral!$B$2:$B; "<="&$D$5)');
    // Extras (serviços acima de 1) + vendas de cosméticos
    dash.getRange(r, 8).setFormula('=MAX(0; SUMIFS(Atendimentos_Geral!$I$2:$I; Atendimentos_Geral!$D$2:$D; $B' + r + '; Atendimentos_Geral!$B$2:$B; ">="&$C$5; Atendimentos_Geral!$B$2:$B; "<="&$D$5) - D' + r + ') + COUNTIFS(Atendimentos_Geral!$D$2:$D; $B' + r + '; Atendimentos_Geral!$J$2:$J; "<>"; Atendimentos_Geral!$B$2:$B; ">="&$C$5; Atendimentos_Geral!$B$2:$B; "<="&$D$5)');
    // Média Itens / Cliente
    dash.getRange(r, 9).setFormula('=IF(D' + r + '=0; 0; (D' + r + '+H' + r + ')/D' + r + ')').setNumberFormat('0.00');
    // Índice GT (ponderação implícita de resultado: avulsos + extras/cosméticos + recorrência)
    dash.getRange(r, 10).setFormula('=(F' + r + '*10)+(G' + r + '*6)+(H' + r + '*7)').setNumberFormat('#,##0');
    // Participação (%)
    dash.getRange(r, 11).setFormula('=IF($J$13=0; 0; J' + r + '/$J$13)').setNumberFormat('0.0%');
  });

  // Linha Total Geral (linha 13)
  dash.getRange(13, 2).setValue('TOTAL BARBEARIA').setFontWeight('bold');
  dash.getRange('C13').setFormula('=SUM(C8:C12)');
  dash.getRange('D13').setFormula('=SUM(D8:D12)');
  dash.getRange('E13').setFormula('=IF(C13=0; IF(D13>0; 1; 0); (D13-C13)/C13)').setNumberFormat('+0.0%;-0.0%;0.0%');
  dash.getRange('F13').setFormula('=SUM(F8:F12)');
  dash.getRange('G13').setFormula('=SUM(G8:G12)');
  dash.getRange('H13').setFormula('=SUM(H8:H12)');
  dash.getRange('I13').setFormula('=IF(D13=0; 0; (D13+H13)/D13)').setNumberFormat('0.00');
  dash.getRange('J13').setFormula('=SUM(J8:J12)').setNumberFormat('#,##0');
  dash.getRange('K13').setFormula('=IF(J13=0; 0; 1)').setNumberFormat('0.0%');
  dash.getRange('B13:K13').setBackground('#1F1B18').setFontColor('#FFFFFF').setFontWeight('bold');
  dash.getRange('C8:K13').setHorizontalAlignment('center');

  dash.setColumnWidths(2, 10, 135);
  dash.setColumnWidth(2, 150);

  // Gráfico 1: Comparativo Mês Anterior vs Mês Atual
  const chartVolume = dash.newChart()
    .setChartType(Charts.ChartType.COLUMN)
    .addRange(dash.getRange('B7:D12'))
    .setPosition(15, 2, 0, 0)
    .setOption('title', 'Evolução de Atendimentos por Profissional (Mês Anterior vs. Atual)')
    .setOption('colors', ['#666666', '#FF6A00'])
    .setOption('legend', { position: 'top' })
    .setOption('width', 620)
    .setOption('height', 340)
    .build();
  dash.insertChart(chartVolume);

  // Gráfico 2: Composição Avulsos vs Club GT vs Extras & Cosméticos
  const chartMix = dash.newChart()
    .setChartType(Charts.ChartType.COLUMN)
    .addRange(dash.getRange('B7:B12'))
    .addRange(dash.getRange('F7:H12'))
    .setPosition(15, 7, 0, 0)
    .setOption('title', 'Composição Mensal (Avulsos, Club GT e Extras/Cosméticos)')
    .setOption('isStacked', true)
    .setOption('colors', ['#FF6A00', '#2B2B2B', '#FFB366'])
    .setOption('legend', { position: 'top' })
    .setOption('width', 620)
    .setOption('height', 340)
    .build();
  dash.insertChart(chartMix);

  return dash;
}

function ensureSheetWithHeader(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  if (sheet.getMaxColumns && sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange
    .setBackground('#111111')
    .setFontColor('#FF6A00')
    .setFontWeight('bold')
    .setFontFamily('Roboto');
  sheet.setFrozenRows(1);

  // Se for aba de atendimentos e já tiver linhas, padroniza datas em DD/MM/YYYY e ordena por data
  if (headers[1] === 'Data Atendimento' && sheet.getLastRow() > 1) {
    normalizeAndSortAttendanceSheet(sheet);
  }
  return sheet;
}

function normalizeAndSortAttendanceSheet(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return;
  const dateRange = sheet.getRange(2, 2, lastRow - 1, 1);
  const rawDates = dateRange.getValues();
  const converted = rawDates.map(function (r) {
    const v = r[0];
    if (v instanceof Date) return [v];
    const s = String(v || '').trim().slice(0, 10);
    const parts = s.split('-').map(Number);
    if (parts.length === 3 && parts[0] > 1900) {
      return [new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0)];
    }
    return [v];
  });
  dateRange.setValues(converted).setNumberFormat('dd/MM/yyyy');
  sheet.getRange(2, 15, lastRow - 1, 1).setNumberFormat('R$ #,##0.00');
  if (lastRow > 2) {
    sheet.getRange(2, 1, lastRow - 1, 15).sort({ column: 2, ascending: false });
  }
}

function sanitizeCell(val) {
  const s = String(val == null ? '' : val).trim();
  // Evita que textos começando com =, +, - ou @ sejam interpretados como fórmulas quebradas no Sheets
  if (/^[=+\-@]/.test(s)) {
    return "'" + s;
  }
  return s;
}

/**
 * Grava o atendimento na aba Geral e também na aba específica da Unidade
 */
function appendAttendanceRecord(r) {
  const ss = getSpreadsheet();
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

  // Converte YYYY-MM-DD em objeto Date real (meio-dia local) para ordenação cronológica exata e exibição DD/MM/YYYY
  const dateStr = String(r.date || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd')).slice(0, 10);
  const dp = dateStr.split('-').map(Number);
  const visitDateObj = dp.length === 3 && dp[0] > 1900 ? new Date(dp[0], dp[1] - 1, dp[2], 12, 0, 0) : new Date();

  const numericAmount = Math.round((Number(r.totalAmount) || 0) * 100) / 100;

  const rowValues = [
    sanitizeCell(r.id || Utilities.getUuid()),
    visitDateObj,
    sanitizeCell(r.unitName || r.unitId || ''),
    sanitizeCell(r.barber || ''),
    sanitizeCell(r.clientName || ''),
    sanitizeCell(r.phone || ''),
    r.isPlanClient ? 'Sim' : 'Não',
    sanitizeCell(servicesArr.join(', ') || r.servicesText || ''),
    servicesArr.length || 1,
    sanitizeCell(cosmeticsArr.join(', ') || r.cosmeticsText || ''),
    sanitizeCell(r.registeredBy || ''),
    Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm:ss'),
    sanitizeCell(r.modality || (r.isPlanClient ? 'Plano Club GT' : 'Avulso')),
    sanitizeCell(r.paymentMethod || (numericAmount === 0 ? 'Plano (R$ 0,00)' : '')),
    numericAmount
  ];

  appendAndSortByDate(mainSheet, rowValues);

  // Grava e ordena também na aba exclusiva da unidade correspondente
  const unitId = String(r.unitId || '').toLowerCase();
  if (unitId.indexOf('segismundo') !== -1) {
    appendAndSortByDate(ss.getSheetByName(SHEETS.SEGISMUNDO), rowValues);
  } else if (unitId.indexOf('granada') !== -1) {
    appendAndSortByDate(ss.getSheetByName(SHEETS.GRANADA), rowValues);
  }

  return { duplicate: false };
}

function appendAndSortByDate(sheet, rowValues) {
  sheet.appendRow(rowValues);
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 2, lastRow - 1, 1).setNumberFormat('dd/MM/yyyy');
    sheet.getRange(2, 15, lastRow - 1, 1).setNumberFormat('R$ #,##0.00');
    if (lastRow > 2) {
      sheet.getRange(2, 1, lastRow - 1, 15).sort({ column: 2, ascending: false });
    }
  }
}

/**
 * Lê os registros da aba Geral para sincronizar com o painel da recepção
 */
function readAllRecords() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(SHEETS.ALL);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];

  const colCount = Math.min(15, Math.max(12, sheet.getLastColumn ? sheet.getLastColumn() : 15));
  const values = sheet.getRange(2, 1, lastRow - 1, colCount).getValues();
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
    const barber = String(row[3] || '');
    const phone = String(row[5] || '');
    const phoneDigits = phone.replace(/\D/g, '');
    const services = String(row[7] || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    const cosmetics = String(row[9] || '')
      .split(',')
      .map(function (s) { return s.trim(); })
      .filter(Boolean);

    const modality = String(row[12] || '');
    const modLow = modality.toLowerCase();
    const inferredPlanTier =
      modLow.indexOf('royal') !== -1
        ? 'royal'
        : modLow.indexOf('elite') !== -1
          ? 'elite'
          : modLow.indexOf('fresh') !== -1
            ? 'fresh'
            : '';

    return {
      id: String(row[0] || ''),
      date: dateISO,
      unitId: unitId,
      unitName: unitName,
      barber: barber,
      clientName: String(row[4] || ''),
      phone: phone,
      phoneDigits: phoneDigits,
      isPlanClient: String(row[6] || '').toLowerCase() === 'sim',
      planTier: inferredPlanTier,
      modality: modality,
      paymentMethod: String(row[13] || ''),
      totalAmount: row[14] !== '' && row[14] != null ? Number(row[14]) || 0 : null,
      services: services,
      cosmetics: cosmetics,
      registeredBy: String(row[10] || '')
    };
  });
}

/**
 * Reconstrói automaticamente a aba "Radar_Pos_Venda" consolidando o perfil de
 * cada cliente, dias sem voltar e qual serviço oferecer com desconto!
 */
function rebuildPosVendaRadar() {
  const ss = getSpreadsheet();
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
    p.visits += 1;

    const uniqueSvcs = [];
    (r.services || []).forEach(function (s) {
      if (s && uniqueSvcs.indexOf(s) === -1) uniqueSvcs.push(s);
    });

    if (r.date >= p.lastDate) {
      p.lastDate = r.date;
      p.unitName = r.unitName || p.unitName;
      p.isPlan = Boolean(r.isPlanClient) || uniqueSvcs.some(function (s) { return /plano/i.test(s); });
    }

    uniqueSvcs.forEach(function (s) {
      p.serviceCounts[s] = (p.serviceCounts[s] || 0) + 1;
    });
    (r.cosmetics || []).forEach(function (c) {
      if (c) p.cosmeticsSet[c] = true;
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
  try {
    SpreadsheetApp.getUi().alert('Gatilho diário ativado! Todo dia às 08h o Radar de Pós-Venda atualizará os dias sem voltar automaticamente.');
  } catch (err) {
    Logger.log('Gatilho diário ativado para 08h!');
  }
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
