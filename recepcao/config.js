// ============================================================================
// GT BARBEARIA — CONFIGURAÇÃO DO SISTEMA DE RECEPÇÃO, FINANCEIRO & PÓS-VENDA
// ============================================================================

window.GT_RECEPCAO_CONFIG = {
  // 1. CONFIGURAÇÃO DO FIREBASE AUTH
  firebaseConfig: {
    apiKey: "AIzaSyCxL7NqgZEDUHRQJmmHlUwh9DLRVFc-5JQ",
    authDomain: "gt-barbearia-6a593.firebaseapp.com",
    projectId: "gt-barbearia-6a593",
    storageBucket: "gt-barbearia-6a593.firebasestorage.app",
    messagingSenderId: "149735252692",
    appId: "1:149735252692:web:43b59b110d97761a4ad141",
    measurementId: "G-VKR9EMPYG6"
  },

  // 2. URL DO GOOGLE SHEETS (WEB APP DO GOOGLE APPS SCRIPT)
  googleSheetsWebAppUrl: "https://script.google.com/macros/s/AKfycbyjHZ90aymEAPXz2Mt426qBElzszv1rqqC5Go4B2T6g-WfVJyYOzzeLPr8mEhIFzs99WQ/exec",

  // Chave simples para autenticar envios/leituras na planilha
  sheetsSecretToken: "GT_BARBEARIA_2026_SEG",

  // 3. UNIDADES DA GT BARBEARIA (com barbeiros de cada unidade)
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

  // 4. PLANOS DE ASSINATURA CLUB GT
  // - Serviços listados em includedServices saem a R$ 0,00 para o assinante daquele plano.
  // - Qualquer outro serviço ou cosmético recebe 10% de desconto automaticamente (discountRate: 0.10).
  plans: [
    {
      id: "fresh",
      name: "Fresh Club",
      monthlyPrice: 74.99,
      includedServices: ["Corte"],
      discountRate: 0.10
    },
    {
      id: "elite",
      name: "Elite Club",
      monthlyPrice: 104.99,
      includedServices: ["Corte", "Sobrancelha"],
      discountRate: 0.10
    },
    {
      id: "royal",
      name: "Royal Club",
      monthlyPrice: 139.99,
      includedServices: ["Corte", "Barba"],
      discountRate: 0.10
    }
  ],

  // 5. FORMAS DE PAGAMENTO ACEITAS NO CAIXA
  paymentMethods: ["Pix", "Cartão", "Dinheiro"],

  // 6. TABELA OFICIAL DE PREÇOS DOS SERVIÇOS (R$)
  serviceCatalog: [
    { name: "Corte", price: 45.00 },
    { name: "Barba", price: 45.00 },
    { name: "Sobrancelha", price: 18.00 },
    { name: "Pezinho", price: 10.00 },
    { name: "Tirar barba na máquina", price: 10.00 },
    { name: "Pigmentação", price: 25.00 },
    { name: "Hidratação", price: 25.00 },
    { name: "Selagem", price: 90.00 },
    { name: "Botox", price: 65.00 },
    { name: "Relaxamento", price: 30.00 },
    { name: "Luzes", price: 110.00 },
    { name: "Tintura", price: 20.00 },
    { name: "Camuflagem", price: 20.00 },
    { name: "Técnica americana", price: 20.00 },
    { name: "Penteado", price: 15.00 },
    { name: "Limpeza de pele (esfoliação e argila)", price: 25.00 },
    { name: "Higienização nasal", price: 15.00 },
    { name: "Higienização orelha", price: 15.00 },
    { name: "Cone hindu", price: 25.00 }
  ],

  // 7. TABELA OFICIAL DE PREÇOS DOS COSMÉTICOS (R$)
  cosmeticCatalog: [
    { name: "Ativador de Cachos", price: 70.00 },
    { name: "Balm 120ml", price: 45.00 },
    { name: "Barba Macho: Óleo para Barba", price: 45.00 },
    { name: "Grooming", price: 45.00 },
    { name: "Leave-In 250ml", price: 60.00 },
    { name: "Loção Pós-Barba 500ml", price: 70.00 },
    { name: "Minoxidil", price: 85.00 },
    { name: "Pente de Bolso", price: 7.00 },
    { name: "Perfume Capilar Marry Profissional", price: 50.00 },
    { name: "Pomada Modeladora em Pó", price: 70.00 },
    { name: "Pomada Modeladora Incolor", price: 60.00 },
    { name: "Pomada Modeladora Teia", price: 60.00 },
    { name: "Shampoo Anticaspa", price: 45.00 }
  ],

  // 8. PARÂMETROS DE PÓS-VENDA E RETENÇÃO (em dias)
  retentionRules: {
    warningDays: 21,
    inactiveDays: 32,
    cosmeticRestockDays: 35,
    minVisitsForCrossSell: 2
  }
};
