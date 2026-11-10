# Fluxo de conexão e comunicação

Este documento descreve os endereços locais, o callback de autenticação Microsoft, a verificação do Portal RDP e a abertura de sessões RDP pelo gateway Guacamole Lite. São fluxos independentes: a verificação do portal não abre uma sessão remota, e o callback Microsoft não é um callback do Guacamole.

## Endereços no desenvolvimento local

| Componente | Endereço/porta padrão | Função |
| --- | --- | --- |
| Frontend | `http://localhost:4080` | Origem do navegador; precisa estar permitida em CORS. |
| API principal | `http://localhost:5173` | Login Microsoft, sessão HTTP, rotas da aplicação e `GET /api/conectado`. |
| Callback Microsoft | `http://localhost:5173/auth/callback` | Endpoint Web no backend que recebe `code` e `state` do Entra ID. |
| Gateway Guacamole Lite | `http://localhost:8190` e `ws://localhost:8190` | API para emitir token e endpoint WebSocket para a sessão RDP. |
| `guacd` | `127.0.0.1:4822` | Serviço TCP interno usado pelo gateway para iniciar a conexão RDP. |
| Portal RDP verificado | `http://10.86.26.18:8410/` | Destino de um health check HTTP; não é o endpoint WebSocket nem o destino RDP. |

`localhost` sempre significa a máquina que está fazendo a conexão. Em produção, o navegador precisa alcançar os endereços públicos corretos da API e do gateway. Configure o callback cadastrado no Entra, `FRONTEND_URL`, `CORS_ORIGINS` e `GUAC_WS_PUBLIC_URL` com os domínios reais. Use HTTPS/WSS fora do ambiente local.

## 1. Login Microsoft e callback

O fluxo é OAuth 2.0 Authorization Code, iniciado pelo backend com MSAL:

1. O navegador acessa `GET /auth/login` na API principal.
2. O backend cria um `state` aleatório, salva-o na sessão e redireciona o navegador para o Microsoft Entra ID.
3. Após o usuário entrar, a Microsoft faz um redirect de navegador para `AZURE_REDIRECT_URI`, por padrão `http://localhost:5173/auth/callback`, com `code` e `state`.
4. O backend valida o `state` contra a sessão, troca o `code` por tokens no Entra ID e consulta o perfil no Microsoft Graph.
5. A sessão é atualizada e o backend redireciona o navegador para `FRONTEND_URL/dashboard` (padrão `http://localhost:5173/dashboard`).

O cookie de sessão chama-se `clientemonitor.sid`, é `HttpOnly` e usa `SameSite=Lax` por padrão. Em produção ele também recebe `Secure`. O callback precisa estar em `AZURE_ALLOWED_REDIRECT_URIS` e cadastrado no Entra como plataforma **Web**, correspondendo exatamente à URL configurada no backend.

```dotenv
PORT=5173
FRONTEND_URL=http://localhost:4080
AZURE_REDIRECT_URI=http://localhost:5173/auth/callback
AZURE_ALLOWED_REDIRECT_URIS=http://localhost:5173/auth/callback
SESSION_COOKIE_SAME_SITE=lax
```

```text
Navegador -> GET http://localhost:5173/auth/login
Backend   -> 302 Microsoft Entra (authorization code + state)
Microsoft -> 302 http://localhost:5173/auth/callback?code=...&state=...
Backend   -> troca code, valida state, salva sessão
Backend   -> 302 http://localhost:4080/dashboard
```

O backend solicita os escopos `User.Read`, `GroupMember.Read.All` e `AuditLog.Read.All`. As credenciais do aplicativo e o `SESSION_SECRET` pertencem somente ao ambiente do backend.

## 2. Verificação de disponibilidade do Portal RDP

`GET /api/conectado` é uma chamada da API principal ao Portal RDP configurado em `GUACAMOLE_BASE_URL`. A API envia um `GET` HTTP sem autenticação, não segue redirects e espera **HTTP 200** com `Content-Type` HTML. Se válido, responde `{"status":"conectado"}`. Um timeout gera HTTP 504; indisponibilidade, status diferente de 200 ou conteúdo inesperado gera erro HTTP 502.

Essa rota só verifica conectividade HTTP do portal. Ela não autentica o usuário, não chama `guacd` e não estabelece uma sessão RDP.

```dotenv
GUACAMOLE_BASE_URL=http://10.86.26.18:8410/
GUACAMOLE_TIMEOUT_MS=10000
```

## 3. Emissão do token e abertura da sessão RDP

O gateway é um processo separado da API principal e é iniciado com `npm run start:guacamole`. Ele disponibiliza a API HTTP e o WebSocket na porta `GUAC_PORT` (8190 por padrão), e conecta ao `guacd` no endereço `GUACD_HOST:GUACD_PORT`.

### Emissão

O cliente confiável envia `POST /api/guacamole/token` ao gateway com:

- `Content-Type: application/json`;
- `Authorization: Bearer <API_BEARER_TOKEN>`;
- JSON contendo `username`, `password` e `port`.

`port` pode ser um inteiro JSON ou uma string numérica; deve ficar entre 1 e 65535. Usuário e senha são obrigatórios. O backend fixa o host e domínio RDP como `ts.datacore.com.br`; o cliente não pode escolher outro host.

```powershell
$headers = @{
  Authorization = "Bearer $env:API_BEARER_TOKEN"
  "Content-Type" = "application/json"
}
$body = @{
  username = "usuario"
  password = "<senha>"
  port = 3389
} | ConvertTo-Json

$session = Invoke-RestMethod `
  -Method Post `
  -Uri "http://localhost:8190/api/guacamole/token" `
  -Headers $headers `
  -Body $body

$session.websocketUrl
```

Resposta de exemplo:

```json
{
  "token": "<token-cifrado>",
  "websocketUrl": "ws://localhost:8190/?token=<token-cifrado>"
}
```

O token contém a configuração de conexão cifrada com AES-256-CBC. O gateway usa um IV aleatório e a chave `GUAC_KEY`, que precisa ter exatamente 32 bytes UTF-8. O token emitido expira em 60 segundos, só pode ser usado uma vez e não deve ser registrado nem persistido pelo cliente.

### Upgrade WebSocket e conexão RDP

O cliente usa `websocketUrl` como endpoint do cliente Guacamole compatível. O navegador inicia um handshake WebSocket RFC 6455 (HTTP `GET` com `Upgrade: websocket`) e envia o token na query string. O gateway valida o caminho, a origem e o token pendente antes de permitir o upgrade. A origem deve corresponder a uma das origens exatas listadas em `CORS_ORIGINS`; o token é obrigatório mesmo para clientes sem cabeçalho `Origin`.

Depois do upgrade, `guacamole-lite` usa o protocolo do Guacamole pelo WebSocket e conversa por TCP com `guacd`. O `guacd` inicia a conexão do tipo RDP ao host fixo `ts.datacore.com.br`, na porta fornecida. A porta RDP usual é 3389, mas o código aceita outra porta válida. Não basta abrir um WebSocket genérico: o cliente precisa implementar o protocolo Guacamole esperado pelo gateway.

```text
Cliente confiável -- HTTP POST + JSON + Bearer --> Gateway :8190
Cliente confiável <-- JSON { token, websocketUrl } ------ Gateway
Cliente Guacamole  -- HTTP Upgrade / WebSocket + token --> Gateway :8190
Gateway            -- protocolo Guacamole via TCP ------> guacd :4822
guacd              -- RDP -------------------------------> ts.datacore.com.br:<port>
```

Em desenvolvimento, a URL pública do WebSocket é `ws://localhost:8190`. Em produção, use `wss://` e configure o proxy reverso para encaminhar corretamente upgrades WebSocket. `GUAC_WS_PUBLIC_URL` pode incluir um caminho, mas não aceita credenciais, query string ou fragmento. O gateway escuta em `0.0.0.0`; controle a exposição de rede e não publique o bearer estático em código JavaScript do navegador.

```dotenv
GUAC_PORT=8190
GUACD_HOST=127.0.0.1
GUACD_PORT=4822
API_BEARER_TOKEN=<segredo-aleatorio-com-pelo-menos-32-bytes>
GUAC_KEY=<chave-com-exatamente-32-bytes-utf8>
GUAC_WS_PUBLIC_URL=ws://localhost:8190
CORS_ORIGINS=http://localhost:5173
GUAC_DRIVE_PATH=C:/temp/guacamole-drives
```

Em produção, defina `GUAC_WS_PUBLIC_URL=wss://<host-publico>/` e liste as origens reais, separadas por vírgula, em `CORS_ORIGINS`. Não reutilize os placeholders acima como segredos.

## 4. Envio e download de arquivos da sessão

O gateway oferece operações HTTP protegidas pelo mesmo bearer estático. O envio é `multipart/form-data` no campo `file`; listagem e download são HTTP GET. Os arquivos ficam em `GUAC_DRIVE_PATH` e esse diretório precisa ser compartilhado/montado também no `guacd` para aparecer na sessão. O limite padrão de envio é 50 MiB, ajustável por `GUAC_MAX_UPLOAD_BYTES`.

```powershell
curl.exe -H "Authorization: Bearer $env:API_BEARER_TOKEN" `
  -F "file=@C:\temp\documento.pdf" `
  http://localhost:8190/api/files/upload

curl.exe -H "Authorization: Bearer $env:API_BEARER_TOKEN" `
  http://localhost:8190/api/files

$fileName = [uri]::EscapeDataString("nome-retornado-pela-listagem")
curl.exe -H "Authorization: Bearer $env:API_BEARER_TOKEN" `
  -o C:\temp\download.pdf `
  "http://localhost:8190/api/files/download/$fileName"
```

O nome armazenado no upload é normalizado pelo gateway. Para o download, use o nome retornado pelo upload/listagem. Uploads acima do limite retornam HTTP 413.

## Protocolos e contratos esperados

| Trecho | Protocolo/formato | Autenticação/validação |
| --- | --- | --- |
| Navegador ↔ API principal | HTTP local; HTTPS em produção | Sessão por cookie para login; CORS permite a origem configurada. |
| Navegador ↔ Microsoft | Redirect OAuth 2.0 Authorization Code | `state` associado à sessão; troca do código é feita no backend. |
| API principal → Portal RDP | HTTP `GET` | Sem autenticação; espera status 200 e HTML. |
| Cliente confiável → gateway | HTTP `POST`, JSON UTF-8 | `Authorization: Bearer`; corpo `{ "username": "...", "password": "...", "port": 3389 }`. |
| Cliente Guacamole ↔ gateway | WebSocket RFC 6455 (`ws` local, `wss` em produção) | Token na query da URL; origem validada quando presente; uso único e expiração de 60 s. |
| Gateway ↔ `guacd` | TCP no host/porta configurados | Protocolo Guacamole tratado por `guacamole-lite`. |
| `guacd` → destino | RDP | Host fixo `ts.datacore.com.br`; porta fornecida ao endpoint. |
| Cliente ↔ endpoints de arquivos | HTTP; multipart no upload e resposta de arquivo no download | Mesmo `Authorization: Bearer` do gateway. |

Para ajustar comportamento, consulte a implementação em [`server.js`](./server.js), o callback Microsoft em [`routes/entra-auth.routes.ts`](./routes/entra-auth.routes.ts), a verificação do portal em [`routes/conectado.routes.ts`](./routes/conectado.routes.ts) e as variáveis de exemplo em [`.env.example`](./.env.example).
