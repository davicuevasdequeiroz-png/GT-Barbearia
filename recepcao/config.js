// ============================================================================
// GT BARBEARIA — CONFIGURAÇÃO DO SISTEMA DE RECEPÇÃO & PÓS-VENDA
// ============================================================================
// Basta preencher os dados abaixo quando criar o projeto no Firebase e publicar
// o Google Apps Script na sua Planilha Google (passo a passo em COMO-CONFIGURAR.md).

window.GT_RECEPCAO_CONFIG = {
  // 1. CONFIGURAÇÃO DO FIREBASE AUTH
  // Copie do Console do Firebase -> Configurações do Projeto -> Seus aplicativos (Web)
  firebaseConfig: {
    apiKey: "AIzaSyCxL7NqgZEDUHRQJmmHlUwh9DLRVFc-5JQ",
    authDomain: "gt-barbearia-6a593.firebaseapp.com",
    projectId: "gt-barbearia-6a593",
    storageBucket: "gt-barbearia-6a593.firebasestorage.app",
    messagingSenderId: "149735252692",
    appId: "1:149735252692:web:43b59b110d97761a4ad141",
    measurementId: "G-VKR9EMPYG6"
  },

  googleSheetsWebAppUrl: "https://script.google.com/macros/s/AKfycbyjHZ90aymEAPXz2Mt426qBElzszv1rqqC5Go4B2T6g-WfVJyYOzzeLPr8mEhIFzs99WQ/exec",

  // Chave simples opcional para impedir que terceiros enviem dados para a planilha
  // Caso altere aqui, coloque o mesmo valor em SECRET_TOKEN lá no google-apps-script.gs
  sheetsSecretToken: "GT_BARBEARIA_2026_SEG",

  // 4. UNIDADES DA GT BARBEARIA (com barbeiros de cada unidade)
  units: [
    {
      id: "segismundo",
      name: "Segismundo Pereira",
      shortName: "Segismundo",
      badge: "UNIDADE 01",
      address: "Av. Dr. Misael Rodrigues de Castro, 2159",
      barbers: ["Carlim", "Guilherme", "Paulo Neto", "Zidane"]
    },
    {
      id: "granada",
      name: "Granada",
      shortName: "Granada",
      badge: "UNIDADE 02",
      address: "Av. Angelino Favato, 247",
      barbers: ["Eduardo", "Guilherme"]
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
