import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSearchText, searchMatchScore, scoreSearchItem, rankSearchItems, rankSearchSuggestions } from '../src/lib/searchUtils.js'

test('normalization handles punctuation and letter-number separators', () => {
  assert.equal(normalizeSearchText('AstraZeneca-500mg'), 'astra zeneca 500 mg')
  assert.equal(normalizeSearchText('BMSLifesciences'), 'bms lifesciences')
})

test('exact primary name ranks above a secondary company/specification match', () => {
  const items = [
    { id: 'company-match', type: 'product', title: 'Other Medicine', companyName: 'Metformin' },
    { id: 'exact-product', type: 'product', title: 'Metformin', companyName: 'Other Pharma' }
  ]
  const ranked = rankSearchItems(items, 'Metformin', item => [item.title, item.companyName])
  assert.equal(ranked[0].id, 'exact-product')
})

test('exact distributor name ranks above a secondary relationship preview match', () => {
  const items = [
    { id: 'preview', type: 'distributor', title: 'Kutch Pharma Agency', preview: ['Shree Distributor · Company-level listing'] },
    { id: 'exact', type: 'distributor', title: 'Shree Distributor', preview: ['Other Company · Division'] }
  ]
  const ranked = rankSearchItems(items, 'Shree Distributor', item => [item.title, ...(item.preview || [])])
  assert.equal(ranked[0].id, 'exact')
})

test('product type remains a deterministic tie-breaker after equal positive name relevance', () => {
  const items = [
    { id: 'brand', type: 'brand', title: 'Neuro' },
    { id: 'product', type: 'product', title: 'Neuro' }
  ]
  assert.equal(rankSearchItems(items, 'Neuro')[0].id, 'product')
})

test('zero-score catalogue items are excluded instead of appearing as unrelated suggestions', () => {
  const items = [
    { id: 'unrelated', type: 'product', title: 'Medicreme Ointment' },
    { id: 'agency', type: 'distributor', label: 'Medident Agency' },
    { id: 'corporation', type: 'distributor', label: 'Medident Corporation' }
  ]
  const ranked = rankSearchItems(items, 'Medident', item => item.label || item.title)
  assert.deepEqual(ranked.map(item => item.id), ['agency', 'corporation'])
})

test('strong distributor-name matches are shown before fuzzy product matches', () => {
  const items = [
    { id: 'product', type: 'product', label: 'Medident Cream' },
    { id: 'corporation', type: 'distributor', label: 'Medident Corporation' },
    { id: 'agency', type: 'distributor', label: 'Medident Agency' }
  ]
  const ranked = rankSearchSuggestions(items, 'Medident', item => item.label)
  assert.deepEqual(ranked.slice(0, 2).map(item => item.id), ['agency', 'corporation'])
})

test('punctuation-insensitive and typo-tolerant scoring remains available', () => {
  assert.equal(searchMatchScore('Astra-Zeneca', 'AstraZeneca'), 1000)
  assert.ok(scoreSearchItem({ title: 'Paracetamol' }, 'Paracetmol', item => [item.title]) > 0)
})
