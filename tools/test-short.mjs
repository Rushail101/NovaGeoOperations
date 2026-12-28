// Invoice weight against weighbridge weight
import assert from 'node:assert/strict'
import { byInvoice, bySupplier, isShort } from '../src/short.js'
let i = 0; const T = (sup, inv, net, bill = '', date = '2026-12-01') => ({ id: ++i, sup, inv, net, bill, date })
const one = (l) => byInvoice(l)[0]
assert.equal(one([T('SSR', 'A-1', 25000, 26000)]).diff, -1000); assert.ok(isShort(one([T('SSR', 'A-1', 25000, 26000)])))
assert.ok(!isShort(one([T('SSR', 'A-1', 25900, 26000)]))); assert.ok(!isShort(one([T('SSR', 'A-1', 27000, 26000)])))
// one invoice on two trucks: weight typed once, shared, or repeated on both
for (const [a, b] of [[52000, ''], [26000, 26000], [52000, 52000]]) { const r = byInvoice([T('SSR', 'a1', 25500, a), T('ssr', 'A-1', 26000, b)]); assert.equal(r.length, 1); assert.equal(r[0].bill, 52000); assert.equal(r[0].diff, -500) }
assert.equal(byInvoice([T('SSR', '', 1, 2), T('SSR', '', 1, 2)]).length, 2) // no number: never joined
assert.equal(byInvoice([T('SSR', '5', 1, 2), T('ABC', '5', 1, 2)]).length, 2) // same number, other supplier
const s = bySupplier(byInvoice([T('SSR', '1', 25000, 26000), T('SSR', '2', 26000, 26000), T('SSR', '3', 26000)])); assert.deepEqual([s[0].n, s[0].short, s[0].diff], [2, 1, -1000])
console.log('invoice weights: all tests passed')
