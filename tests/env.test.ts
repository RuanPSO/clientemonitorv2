import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateMicrosoftAuthEnv } from '../config/env.js'

const envNames = [
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_TENANT_ID',
  'AZURE_REDIRECT_URI',
  'AZURE_ALLOWED_REDIRECT_URIS',
  'SESSION_SECRET',
  'PORT',
  'NODE_ENV',
  'FRONTEND_URL',
] as const

function restoreEnv(): void {
  for (const name of envNames) {
    const value = process.env[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

function setBaseEnv(overrides: Partial<Record<(typeof envNames)[number], string | undefined>> = {}) {
  process.env.AZURE_CLIENT_ID = 'test-client-id'
  process.env.AZURE_CLIENT_SECRET = 'test-client-secret'
  process.env.AZURE_TENANT_ID = 'test-tenant-id'
  process.env.AZURE_REDIRECT_URI = 'https://portal-dc.datacore.com.br/api/auth/callback'
  process.env.AZURE_ALLOWED_REDIRECT_URIS = 'http://localhost:5173/auth/callback,https://portal-dc.datacore.com.br/api/auth/callback'
  process.env.SESSION_SECRET = 'a-session-secret-long-enough-for-tests-123'
  process.env.PORT = '3000'
  process.env.NODE_ENV = 'development'
  process.env.FRONTEND_URL = 'http://localhost:5173'

  for (const [key, value] of Object.entries(overrides) as Array<[typeof envNames[number], string | undefined]>) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

test('aceita URI na allowlist em produção com HTTPS', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://portal-dc.datacore.com.br',
      AZURE_REDIRECT_URI: 'https://portal-dc.datacore.com.br/api/auth/callback',
      AZURE_ALLOWED_REDIRECT_URIS: 'https://portal-dc.datacore.com.br/api/auth/callback',
    })

    assert.doesNotThrow(validateMicrosoftAuthEnv)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('rejeita redirect em produção quando usa HTTP', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://portal-dc.datacore.com.br',
      AZURE_REDIRECT_URI: 'http://portal-dc.datacore.com.br/api/auth/callback',
      AZURE_ALLOWED_REDIRECT_URIS: 'http://portal-dc.datacore.com.br/api/auth/callback',
    })

    assert.throws(validateMicrosoftAuthEnv, /Em produção, AZURE_REDIRECT_URI deve usar HTTPS/)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('aceita redirect local em desenvolvimento com porta diferente do backend', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      NODE_ENV: 'development',
      PORT: '3000',
      AZURE_REDIRECT_URI: 'http://localhost:5173/auth/callback',
      AZURE_ALLOWED_REDIRECT_URIS: 'http://localhost:5173/auth/callback',
    })

    assert.doesNotThrow(validateMicrosoftAuthEnv)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('rejeita redirect fora da allowlist', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      AZURE_REDIRECT_URI: 'https://example.com/auth/callback',
      AZURE_ALLOWED_REDIRECT_URIS: 'https://portal-dc.datacore.com.br/api/auth/callback',
    })

    assert.throws(
      validateMicrosoftAuthEnv,
      /AZURE_REDIRECT_URI deve estar exatamente presente em AZURE_ALLOWED_REDIRECT_URIS/,
    )
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('rejeita redirect com query string', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      AZURE_REDIRECT_URI: 'https://portal-dc.datacore.com.br/api/auth/callback?foo=bar',
      AZURE_ALLOWED_REDIRECT_URIS: 'https://portal-dc.datacore.com.br/api/auth/callback?foo=bar',
    })

    assert.throws(validateMicrosoftAuthEnv, /query string nem hash/)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('rejeita redirect com hash', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      AZURE_REDIRECT_URI: 'https://portal-dc.datacore.com.br/api/auth/callback#hash',
      AZURE_ALLOWED_REDIRECT_URIS: 'https://portal-dc.datacore.com.br/api/auth/callback#hash',
    })

    assert.throws(validateMicrosoftAuthEnv, /query string nem hash/)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('rejeita quando AZURE_REDIRECT_URI está definido e a allowlist está vazia', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      AZURE_REDIRECT_URI: 'http://localhost:5173/auth/callback',
      AZURE_ALLOWED_REDIRECT_URIS: '',
    })

    assert.throws(validateMicrosoftAuthEnv, /AZURE_ALLOWED_REDIRECT_URIS é obrigatória/)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('aceita produção com path /api/auth/callback quando está na allowlist', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://portal-dc.datacore.com.br',
      AZURE_REDIRECT_URI: 'https://portal-dc.datacore.com.br/api/auth/callback',
      AZURE_ALLOWED_REDIRECT_URIS: 'https://portal-dc.datacore.com.br/api/auth/callback',
    })

    assert.doesNotThrow(validateMicrosoftAuthEnv)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('exige FRONTEND_URL explícita em produção', () => {
  const previous = new Map(envNames.map((name) => [name, process.env[name]]))

  try {
    setBaseEnv({
      NODE_ENV: 'production',
      FRONTEND_URL: undefined,
      AZURE_REDIRECT_URI: 'https://portal-dc.datacore.com.br/api/auth/callback',
      AZURE_ALLOWED_REDIRECT_URIS: 'https://portal-dc.datacore.com.br/api/auth/callback',
    })

    assert.throws(validateMicrosoftAuthEnv, /FRONTEND_URL é obrigatória em produção/)

    process.env.FRONTEND_URL = 'https://portal-dc.datacore.com.br'
    assert.doesNotThrow(validateMicrosoftAuthEnv)
  } finally {
    for (const name of envNames) {
      const value = previous.get(name)
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
