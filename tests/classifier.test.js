import assert from 'node:assert/strict';
import { resolveEntity } from '../src/classifier/resolveEntity.js';

const fixtures = [
  { rawQuery: 'the remarried empress episode guide', breakdownTerms: [], expectedStatus: 'MATCH', expectedCat: 'k-drama' },
  { rawQuery: 'panchayat season 5', breakdownTerms: [], expectedStatus: 'MATCH', expectedCat: 'web-series' },
  { rawQuery: 'knight of the seven kingdoms', breakdownTerms: [], expectedStatus: 'MATCH', expectedCat: 'tv-series' },
  { rawQuery: 'trinity', breakdownTerms: ['new netflix military drama trinity'], expectedStatus: 'MATCH', expectedCat: 'web-series' },
  { rawQuery: 'attack on titan imdb', breakdownTerms: [], expectedStatus: 'MATCH', expectedCat: 'anime' },
  { rawQuery: 'hunger games 2023 where to watch', breakdownTerms: [], expectedStatus: 'MATCH', expectedCat: 'movie' },
  { rawQuery: 'ana de armas', breakdownTerms: [], expectedStatus: 'REJECT', expectedReason: 'person' },
  { rawQuery: 'don toliver', breakdownTerms: ['nitrous'], expectedStatus: 'REJECT', expectedReason: 'person' },
  { rawQuery: 'xbox series', breakdownTerms: [], expectedStatus: 'REJECT', expectedReason: 'blocklist' },
  { rawQuery: 'trailer for sale', breakdownTerms: [], expectedStatus: 'REJECT', expectedReason: 'blocklist' },
];

let passed = 0;
for (const f of fixtures) {
  const res = await resolveEntity({ rawQuery: f.rawQuery, breakdownTerms: f.breakdownTerms });
  console.log(`${f.rawQuery} => ${res.status} (${res.category || res.rejectReason}) [${res.title || ''}]`);
  assert.equal(res.status, f.expectedStatus, `Status mismatch for "${f.rawQuery}"`);
  if (f.expectedStatus === 'MATCH') {
    assert.equal(res.category, f.expectedCat, `Category mismatch for "${f.rawQuery}"`);
  } else {
    assert.equal(res.rejectReason, f.expectedReason, `Reject reason mismatch for "${f.rawQuery}"`);
  }
  passed++;
}
console.log(`\nALL ${passed}/${fixtures.length} CLASSIFIER FIXTURES PASSED`);
