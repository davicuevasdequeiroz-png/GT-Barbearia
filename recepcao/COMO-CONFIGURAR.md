# GT Barbearia — Guia Rápido de Ativação (Firebase + Google Sheets)

Todo o sistema de recepção está isolado na pasta `recepcao/` (acessível em `/recepcao` quando publicado na Vercel). Você só precisa editar **um único arquivo** (`recepcao/config.js`) para conectar sua conta do Firebase e sua Planilha Google.

---

## Passo 1 — Configurar o Login Exclusivo no Firebase

1. Acesse o [Firebase Console](https://console.firebase.google.com/) e abra (ou crie) seu projeto.
2. Em **Configurações do Projeto (⚙️) > Geral > Seus aplicativos**, registre um app **Web (`</>`)** e copie o objeto `firebaseConfig`.
3. Cole os valores em `recepcao/config.js` dentro de `firebaseConfig`.
4. Em `allowedEmails` no `recepcao/config.js`, deixe **apenas o(s) e-mail(s) oficial(is) da GT Barbearia** (ex.: `["gtbarbearia16@gmail.com"]`). Qualquer outra conta será desconectada na mesma hora.
5. No Firebase Console, vá em **Authentication > Sign-in method**:
   - Ative **E-mail/senha** (crie o usuário da barbearia na aba *Users*) e/ou **Google**.
   - **Trava extra recomendada:** em **Authentication > Settings > User actions (Ações do usuário)**, desmarque **"Enable create (sign-up)" / "Ativar criação (inscrição)"**. Assim ninguém externo consegue criar conta pelo código.
   - Em **Authentication > Settings > Authorized domains**, certifique-se de que o domínio oficial do site da GT está listado.

---

## Passo 2 — Conectar o Banco de Dados no Google Sheets

1. Crie uma nova planilha no [Google Sheets](https://sheets.new) (ex.: `GT Barbearia — Clientes & Pós-Venda`).
2. No menu superior da planilha, clique em **Extensões > Apps Script**.
3. Apague o código inicial, copie todo o conteúdo de `recepcao/integracao/google-apps-script.gs` e cole lá. Clique em **Salvar (💾)**.
4. No canto superior direito, clique em **Implantar > Nova implantação**:
   - **Selecionar tipo:** `App da Web`
   - **Executar como:** `Eu` (sua conta Google dona da planilha)
   - **Quem pode acessar:** `Qualquer pessoa` *(a chave `SECRET_TOKEN` protege o envio e leitura)*
5. Clique em **Implantar**, autorize o acesso da sua conta Google à planilha e copie a **URL do App da Web** (terminada em `/exec`).
6. Cole essa URL em `recepcao/config.js` no campo `googleSheetsWebAppUrl`.

Pronto! No primeiro registro feito pela recepção, o script criará sozinho 4 abas já formatadas na planilha:
- **`Atendimentos_Geral`**: histórico completo das duas unidades.
- **`Unidade_Segismundo`**: filtro exclusivo da Segismundo Pereira.
- **`Unidade_Granada`**: filtro exclusivo da Granada.
- **`Radar_Pos_Venda`**: consolidação automática por cliente com **Dias Sem Voltar**, **O Que Sempre Compra**, **Qual Serviço Oferecer com Desconto** e **Botão 1-Clique pro WhatsApp**.
