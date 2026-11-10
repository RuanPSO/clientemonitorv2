import dotenv from 'dotenv'

dotenv.config({ override: true })

const requiredMicrosoftAuthVariables = [
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_TENANT_ID',
  'AZURE_REDIRECT_URI',
  'SESSION_SECRET',
] as const

export function validateMicrosoftAuthEnv(): void {
  const missing = requiredMicrosoftAuthVariables.filter((name) => !process.env[name]?.trim())

  if (missing.length > 0) {
    throw new Error(`Variáveis obrigatórias ausentes: ${missing.join(', ')}`)
  }

  if ((process.env.SESSION_SECRET?.length ?? 0) < 32) {
    throw new Error('SESSION_SECRET deve ter pelo menos 32 caracteres')
  }

  const redirectUriValue = process.env.AZURE_REDIRECT_URI!.trim()
  const allowedRedirectUris = (process.env.AZURE_ALLOWED_REDIRECT_URIS ?? '')
    .split(',')
    .map((uri) => uri.trim())
    .filter(Boolean)

  if (allowedRedirectUris.length === 0) {
    throw new Error('AZURE_ALLOWED_REDIRECT_URIS é obrigatória quando AZURE_REDIRECT_URI está definida')
  }

  if (!allowedRedirectUris.includes(redirectUriValue)) {
    throw new Error(
      `AZURE_REDIRECT_URI deve estar exatamente presente em AZURE_ALLOWED_REDIRECT_URIS: ${redirectUriValue}`,
    )
  }

  let redirectUri: URL
  try {
    redirectUri = new URL(redirectUriValue)
  } catch {
    throw new Error(`AZURE_REDIRECT_URI deve ser uma URL absoluta válida: ${redirectUriValue}`)
  }

  if (redirectUri.search || redirectUri.hash) {
    throw new Error(`AZURE_REDIRECT_URI não pode conter query string nem hash: ${redirectUriValue}`)
  }

  if (process.env.NODE_ENV === 'production') {
    if (redirectUri.protocol !== 'https:') {
      throw new Error(`Em produção, AZURE_REDIRECT_URI deve usar HTTPS: ${redirectUriValue}`)
    }
  } else {
    if (redirectUri.protocol !== 'http:' && redirectUri.protocol !== 'https:') {
      throw new Error(`AZURE_REDIRECT_URI deve usar http ou https em desenvolvimento/teste: ${redirectUriValue}`)
    }
    // Em desenvolvimento, o callback local pode usar qualquer porta livre em localhost/127.0.0.1.
  }

  const frontendUrl = process.env.FRONTEND_URL?.trim()
  if (process.env.NODE_ENV === 'production' && !frontendUrl) {
    throw new Error('FRONTEND_URL é obrigatória em produção')
  }
  new URL(frontendUrl ?? 'http://localhost:5173')
}
