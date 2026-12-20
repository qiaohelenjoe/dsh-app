import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { detectLaunchToken, tokenFromEntryUrl, type DshHostContext } from '../src/index.js'

type Entry = { url?: string; label?: string }

function makeCtx(parts: {
  webServer?: unknown
  connection?: unknown
  emit?: (subject: unknown, event: string, ...args: unknown[]) => unknown
}): DshHostContext {
  return {
    get: (name: string) => {
      if (name === 'webServer') return parts.webServer
      if (name === 'connection') return parts.connection
      return undefined
    },
    emit: parts.emit,
  }
}

const webServer = { getOrigin: () => 'http://127.0.0.1:50340' }

describe('tokenFromEntryUrl', () => {
  test('从入口 URL 提取 token', () => {
    assert.equal(tokenFromEntryUrl('http://127.0.0.1:50340/?token=abc_DEF-123'), 'abc_DEF-123')
    assert.equal(tokenFromEntryUrl('https://dsh.example.com/?token=xyz'), 'xyz')
    assert.equal(tokenFromEntryUrl('http://127.0.0.1:50340/no-token'), null)
    assert.equal(tokenFromEntryUrl('not a url'), null)
    assert.equal(tokenFromEntryUrl(undefined), null)
    assert.equal(tokenFromEntryUrl('http://x/?token='), null)
  })
})

describe('detectLaunchToken', () => {
  test('新版：通过 webserver/entry-url 事件同步收集入口 URL 取 token', async () => {
    const calls: Array<{ subject: unknown; event: string; baseUrl: unknown }> = []
    const ctx = makeCtx({
      webServer,
      emit: (subject, event, baseUrl, entries) => {
        calls.push({ subject, event, baseUrl })
        ;(entries as Entry[]).push({ label: 'other', url: 'http://127.0.0.1:50340/other' })
        ;(entries as Entry[]).push({ label: 'dsh web', url: 'http://127.0.0.1:50340/?token=new-token' })
      },
    })
    const token = await detectLaunchToken(ctx)()
    assert.equal(token, 'new-token')
    assert.equal(calls.length, 1)
    const first = calls[0]
    assert.ok(first)
    assert.equal(first.subject, webServer, '必须以 webServer 实例作 subject')
    assert.equal(first.event, 'webserver/entry-url')
    assert.equal(first.baseUrl, 'http://127.0.0.1:50340')
  })

  test('旧版：connection.authenticatedUrl 仍可用', async () => {
    const ctx = makeCtx({
      connection: { authenticatedUrl: async () => 'http://127.0.0.1/?token=old-token' },
    })
    assert.equal(await detectLaunchToken(ctx)(), 'old-token')
  })

  test('新旧都在时优先新版入口事件', async () => {
    const ctx = makeCtx({
      webServer,
      emit: (_s, _e, _b, entries) => {
        ;(entries as Entry[]).push({ url: 'http://127.0.0.1:50340/?token=new-wins' })
      },
      connection: { authenticatedUrl: async () => 'http://127.0.0.1/?token=old-loses' },
    })
    assert.equal(await detectLaunchToken(ctx)(), 'new-wins')
  })

  test('事件抛错或没有 token 时回落旧接口', async () => {
    const ctx = makeCtx({
      webServer,
      emit: () => {
        throw new Error('host has no such event')
      },
      connection: { authenticatedUrl: () => 'http://127.0.0.1/?token=fallback-old' },
    })
    assert.equal(await detectLaunchToken(ctx)(), 'fallback-old')
  })

  test('旧接口缺失时读取 DSH_LAUNCH_TOKEN 环境变量', async () => {
    const saved = process.env.DSH_LAUNCH_TOKEN
    process.env.DSH_LAUNCH_TOKEN = 'env-token'
    try {
      assert.equal(await detectLaunchToken(makeCtx({}))(), 'env-token')
    } finally {
      if (saved === undefined) delete process.env.DSH_LAUNCH_TOKEN
      else process.env.DSH_LAUNCH_TOKEN = saved
    }
  })

  test('都没有时返回 null 不抛错', async () => {
    const saved = process.env.DSH_LAUNCH_TOKEN
    delete process.env.DSH_LAUNCH_TOKEN
    try {
      assert.equal(await detectLaunchToken(makeCtx({}))(), null)
    } finally {
      if (saved !== undefined) process.env.DSH_LAUNCH_TOKEN = saved
    }
  })
})
