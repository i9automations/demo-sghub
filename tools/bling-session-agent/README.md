# SG Hub Bling Session

Fluxo local para renovar a sessao web do Bling sem copiar cURL gigante.

## Como usar

1. Inicie o agent local no repo do SG Hub:

```powershell
npm run bling:agent
```

2. No Chrome, abra:

```text
chrome://extensions
```

3. Ative `Modo do desenvolvedor`.

4. Clique em `Carregar sem compactacao` e selecione:

```text
tools/bling-session-extension
```

5. Atualize a pagina do SG Hub.

6. Na tela `Financeiro > Cancelamentos fiscais`, clique em `Conectar Bling`.

O botao abre o Bling neste navegador e a extensao envia a sessao para o agent local. Se o Bling pedir login, faca login e clique em `Conectar Bling` novamente.

O popup da extensao ainda pode ser usado manualmente: ele tenta preencher o token do agent sozinho via `http://127.0.0.1:8787/config`.

O agent envia os cookies do Bling para a VPS via SSH, roda:

```bash
cd /opt/sg-sync && npx tsx src/runner.ts bling-web-session --from-stdin=true --retry-failed=true
```

e reabre os cancelamentos que falharam por sessao expirada.

## Notas de seguranca

- O cookie nao e salvo no repo.
- O token local fica em `.bling-session-agent-token`, ignorado pelo Git.
- O agent escuta apenas `127.0.0.1`.
- A extensao so tem permissao para `www.bling.com.br` e `127.0.0.1:8787`.
