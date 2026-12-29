import './env';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeFormBody } from '../src/modules/common/utils/form-body';
import { generateSlug } from '../src/modules/common/utils/slug';
import { parseKeepList } from '../src/modules/uploads/keep-list';

test('Bengali titles become readable slugs', () => {
  assert.equal(generateSlug('নলকূপ স্থাপন'), 'nalakup-sthapan');
  assert.equal(generateSlug('শিক্ষা কার্যক্রম ২০২৬'), 'shiksha-karjakram-2026');
  assert.equal(generateSlug('পড়া ও সময়'), 'para-o-samay');
  assert.equal(generateSlug("  Tube Well: Phase_2 (Children's) "), 'tube-well-phase-2-childrens');
});

test('every title gives a slug the model accepts', () => {
  for (const title of ['জাকাত — ১', 'صدقة', '!!!', 'Café', 'ক'.repeat(400), '্', 'দুঃস্থ', 'বাংলা/English']) {
    assert.match(generateSlug(title), /^[a-z0-9]+(?:-[a-z0-9]+)*$/, title);
  }
});

test('form text becomes lists and numbers', () => {
  assert.deepEqual(
    normalizeFormBody({ daily: '[10,"20"]', monthly: '50', amount: '500', expenseCategory: 'খাদ্য, শিক্ষা', activities: '[]' }),
    { daily: [10, 20], monthly: [50], amount: '500', expenseCategory: ['খাদ্য', 'শিক্ষা'], activities: [] }
  );
});

test('plain text that looks like a list stays text', () => {
  assert.deepEqual(normalizeFormBody({ title: '[1]', description: '["a"]' }), { title: '[1]', description: '["a"]' });
});

test('empty fields are ignored unless they can be cleared', () => {
  assert.deepEqual(normalizeFormBody({ title: '', area: '', daily: null }, new Set(), ['area']), { area: null, daily: null });
});

test('an uploaded file wins over the text of the same field', () => {
  assert.deepEqual(normalizeFormBody({ media: '/uploads/a.jpg', title: 'x' }, new Set(['media'])), { title: 'x' });
});

test('an unreadable keep list is refused, not taken as an empty one', () => {
  assert.throws(() => parseKeepList('[broken', 'existingImages'), /must be a list/);
  assert.deepEqual(parseKeepList('["http://x/api/uploads/a.jpg"]', 'existingImages'), ['/uploads/a.jpg']);
  assert.deepEqual(parseKeepList(undefined, 'existingImages'), []);
});
