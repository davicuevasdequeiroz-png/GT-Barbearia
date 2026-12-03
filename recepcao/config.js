// ============================================================================
// GT BARBEARIA — CONFIGURAÇÃO DO SISTEMA DE RECEPÇÃO & PÓS-VENDA
// ============================================================================
// Basta preencher os dados abaixo quando criar o projeto no Firebase e publicar
// o Google Apps Script na sua Planilha Google (passo a passo em COMO-CONFIGURAR.md).

window.GT_RECEPCAO_CONFIG = {
  // 1. CONFIGURAÇÃO DO FIREBASE AUTH
  // Copie do Console do Firebase -> Configurações do Projeto -> Seus aplicativos (Web)
  firebaseConfig: {
    apiKey: "COLE_SUA_API_KEY_AQUI",
    authDomain: "COLE_SEU_PROJETO.firebaseapp.com",
    projectId: "COLE_SEU_PROJECT_ID",
    storageBucket: "COLE_SEU_PROJETO.appspot.com",
    messagingSenderId: "000000000000",
    appId: "1:000000000000:web:000000000000"
  },

  // 2. CONTAS AUTORIZADAS DA BARBEARIA (BLOQUEIO DE ACESSOS EXTERNOS)
  // Somente os e-mails listados abaixo conseguirão acessar o sistema.
  // Qualquer outra conta (mesmo tentando login com Google) será desconectada na hora.
  // Você pode usar 1 conta única da barbearia ou 1 para cada recepção.
  allowedEmails: [
    "gtbarbearia16@gmail.com",
    "recepcao@gtbarbearia.com"
  ],

  // 3. URL DO GOOGLE SHEETS (WEB APP DO GOOGLE APPS SCRIPT)
  // Cole aqui a URL gerada ao implantar o arquivo integracao/google-apps-script.gs
  // Exemplo: "https://script.google.com/macros/s/AKfycbx.../exec"
  googleSheetsWebAppUrl: "COLE_A_URL_DO_GOOGLE_APPS_SCRIPT_AQUI",

  // Chave simples opcional para impedir que terceiros enviem dados para a planilha
  // Caso altere aqui, coloque o mesmo valor em SECRET_TOKEN lá no google-apps-script.gs
  sheetsSecretToken: "GT_BARBEARIA_2026_SEG",

  // 4. UNIDADES DA GT BARBEARIA
  units: [
    {
      id: "segismundo",
      name: "Segismundo Pereira",
      shortName: "Segismundo",
      badge: "UNIDADE 01",
      address: "Av. Dr. Misael Rodrigues de Castro, 2159"
    },
    {
      id: "granada",
      name: "Granada",
      shortName: "Granada",
      badge: "UNIDADE 02",
      address: "Av. Angelino Favato, 247"
    }
  ],

  // 5. CATÁLOGO DE SERVIÇOS (aparecem no seletor e alimentam a inteligência de pós-venda)
  services: [
    "Corte",
    "Barba",
    "Sobrancelha",
    "Pezinho / Acabamento",
    "Pigmentação",
    "Hidratação / Selagem",
    "Luzes / Platinado",
    "Depilação Nasal",
    "Plano Fresh Club (Assinatura)",
    "Plano Elite Club (Assinatura)",
    "Plano Royal Club (Assinatura)",
    "Outro"
  ],

  // 6. CATÁLOGO DE COSMÉTICOS (não obrigatório no atendimento)
  cosmetics: [
    "Pomada Modeladora",
    "Pomada em Pó",
    "Óleo para Barba",
    "Balm para Barba",
    "Shampoo Cabelo / Barba",
    "Minoxidil",
    "Loção Pós-Barba",
    "Pente / Escova",
    "Outro"
  ],

  // 7. PARÂMETROS DE PÓS-VENDA E RETENÇÃO (em dias)
  retentionRules: {
    warningDays: 21,       // A partir de 21 dias sem voltar: entra em "Atenção (Ciclo vencendo)"
    inactiveDays: 32,      // A partir de 32 dias sem voltar: entra em "Sumido (Recuperar já)"
    cosmeticRestockDays: 35, // Dias após compra de cosmético para sugerir reposição
    minVisitsForCrossSell: 2 // Visitas mínimas para cravar padrão e sugerir serviço novo c/ desconto
  }
};
