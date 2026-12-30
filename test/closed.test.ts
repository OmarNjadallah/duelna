import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closed, moved } from '../environments/cloudflare/closed.ts'

const ask = (path: string, cookie?: string) => new Request(`https://club.example${path}`, { headers: cookie ? { cookie } : {} })

test('a site that is not open yet shows one page to people without an invite', async () => {
  for (const path of ['/', '/venues', '/b/some-club', '/login', '/manage', '/r/abc', '/mcp', '/health', '/administrator', '/joining', '/running', '/b/admin'])
    assert.equal(closed(ask(path))?.status, 503, path)
  const page = closed(ask('/'))!
  assert.match(await page.text(), /Opening soon[\s\S]*نفتتح قريباً/)
  assert.match(page.headers.get('x-robots-tag')!, /noindex/)
  assert.equal(closed(ask('/', 'lang=en; look=dark; admin-known=x; session='))?.status, 503)
})

test('the admin and people with an invite get past it', () => {
  for (const path of ['/admin', '/admin/login', '/admin/set/abc', '/join/abc', '/run/abc', '/desk/connect', '/desk/abc', '/privacy', '/app.css', '/map/maplibre-gl.mjs', '/fonts/inter-latin-wght-normal.woff2'])
    assert.equal(closed(ask(path)), undefined, path)
  for (const cookie of ['session=abc', '__Host-session=abc', 'lang=en; session=abc', '__Host-admin=abc']) assert.equal(closed(ask('/venues', cookie)), undefined, cookie)
})

test('http and www lead to the one address', () => {
  assert.equal(moved(new Request('https://demo.club.example/try'), 'https://test.example', 'https://demo.club.example/try'), undefined, 'the demo link has an address of its own')
  assert.equal(moved(new Request('http://demo.club.example/try?a=1'), 'https://test.example', 'https://demo.club.example/try')?.headers.get('location'), 'https://demo.club.example/try?a=1')
  assert.equal(moved(new Request('https://else.example/try'), 'https://test.example', 'https://demo.club.example/try')?.status, 308)
  const to = (url: string) => moved(new Request(url), 'https://club.example')?.headers.get('location')
  assert.equal(to('https://club.example/b/club?date=1'), undefined)
  assert.equal(to('http://club.example/b/club?date=1'), 'https://club.example/b/club?date=1')
  assert.equal(to('https://www.club.example/'), 'https://club.example/')
  assert.equal(to('https://www.club.example//elsewhere.example/x'), 'https://club.example//elsewhere.example/x')
})
