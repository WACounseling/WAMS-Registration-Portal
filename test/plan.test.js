// Course requests sent to Veracross: 9th grade language is optional for students in Literature.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestsFor } from '../server/plan.js';

const lit = { idx: 4, subject: 'Literature / Language', course_name: 'Literature 8', level: 'EP', next_course: 'spa1' };
const spa = { idx: 4, subject: 'Literature / Language', course_name: 'Spanish 8', level: 'EP', next_course: 'spa2' };

test('a Literature student with no language choice gets no language course', () => {
  assert.deepEqual(requestsFor('A', [lit], {}, null, null, {}), []);
});

test('an approved language choice or a literature course is sent', () => {
  assert.equal(requestsFor('A', [lit], { 'A|4': { c: 'fre1', l: 'EP' } }, null, null, {})[0].name, 'French 1');
  const r = requestsFor('A', [lit], { 'A|4': { c: 'clit9', l: 'EP' } }, null, null, {})[0];
  assert.equal(r.name, 'Contemporary Literature'); assert.equal(r.number, '2031');
});

test('a language student still defaults to the next language course', () => {
  assert.equal(requestsFor('A', [spa], {}, null, null, {})[0].name, 'Spanish 2');
});

test('a fourth elective (in place of a language) is sent', () => {
  const el = { plan: '2Y', p: [{ c: 'ds1', l: 'EP' }, { c: 'draw1', l: 'EP' }, { c: 'sc1', l: 'EP' }], alts: [] };
  assert.equal(requestsFor('A', [lit], {}, null, el, {}).filter(x => x.type === 'Elective').length, 3);
});
