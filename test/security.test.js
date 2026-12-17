// Security tests: each role sees only its own rows and can change only what it is allowed to.
// Run with: npm test   (uses the embedded test database and sample people; nothing external)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, stopServer, Client } from './helpers.js';

const P = {
  principal: 'staff:principal', counselor: 'staff:williams', it: 'staff:it',
  teacher: 'staff:searcy', head: 'staff:gibson', headParent: 'staff:lee', area: 'staff:calloway',
  parentElena: 'vc:test-par-elena-lee', parentKaren: 'vc:test-par-karen-robinson', studentMaya: 'vc:test-stu-S1',
};
let base;
before(async () => { base = await startServer(); }, { timeout: 120000 });
after(async () => { await stopServer(); });

const as = async pid => { const c = new Client(); const b = await c.signIn(pid); return { c, b }; };

// ------------------------------------------------------------------ reading
test('signed-out visitors are sent to sign in and the API refuses them', async () => {
  const c = new Client();
  const page = await c.req('/');
  assert.equal(page.status, 302);
  assert.match(page.headers.get('location'), /^\/auth\/login/);
  assert.equal((await c.req('/api/boot')).status, 401);
  assert.equal((await c.req('/app')).status, 302);
});

test('a parent sees only their own child', async () => {
  const { b } = await as(P.parentElena);
  assert.deepEqual(b.STU.map(s => s.id), ['S5']);
  for (const par of Object.values(b.PARENTS)) assert.deepEqual(par.kids, ['S5'], 'only this family\'s parents are listed');
  const other = Object.entries(b.PARENTS).filter(([k]) => !b.me.personas.includes('par:' + k));
  for (const [, par] of other) assert.equal(par.e, '', 'the other parent\'s email is not shared');
  for (const k of ['recs', 'dc', 'er']) for (const key of Object.keys(b.S[k])) assert.equal(key.split('|')[0], 'S5');
  for (const k of ['el', 'ap', 'wv', 'fin']) for (const key of Object.keys(b.S[k])) assert.equal(key, 'S5');
  assert.deepEqual(b.S.vx, {}); assert.deepEqual(b.S.vxs, {});
  assert.deepEqual(b.S.log, {}); assert.deepEqual(b.S.seen, {}); assert.deepEqual(b.S.acc, []);
  for (const r of Object.values(b.S.recs)) assert.equal(r.int, undefined, 'internal teacher notes are removed');
  for (const f of Object.values(b.S.fin)) assert.equal(f.cm, undefined, 'internal approval comments are removed');
  for (const k of Object.keys(b.S.msg)) assert.equal(k, 'S5', 'only this family\'s message threads');
});

test('a student sees only themself', async () => {
  const { b } = await as(P.studentMaya);
  assert.deepEqual(b.STU.map(s => s.id), ['S1']);
  assert.deepEqual(b.me.personas, ['stu:S1']);
});

test('a teacher sees only students in their own classes, and only their own class rows', async () => {
  const { b } = await as(P.teacher);
  assert.ok(b.STU.length > 0 && b.STU.length < 100);
  for (const s of b.STU) {
    assert.ok(s.cls.some(c => c.t === 'searcy'), `${s.id} is in one of the teacher's classes`);
    for (const c of s.cls) assert.ok(c.t === 'searcy' || c.hidden, 'other teachers\' classes are hidden');
    assert.equal(s.par, '', 'parent names are not shared with teachers');
  }
  const mine = new Set(b.STU.flatMap(s => s.cls.map((c, i) => (c.t === 'searcy' ? s.id + '|' + i : null)).filter(Boolean)));
  for (const k of Object.keys(b.S.recs)) assert.ok(mine.has(k), `recommendation ${k} belongs to the teacher`);
  for (const k of ['ap', 'wv', 'fin', 'vx', 'vxs']) assert.deepEqual(b.S[k], {}, `${k} is not visible to teachers`);
  assert.deepEqual(b.S.log, {});
  assert.deepEqual(b.S.pfc, []);
});

test('a department head sees only their department\'s rows', async () => {
  const { b } = await as(P.head);
  for (const [k] of Object.entries(b.S.recs)) {
    const [sid, i] = k.split('|');
    const c = b.STU.find(s => s.id === sid).cls[+i];
    assert.equal(c.sj, 'Math', `${k} is a Math class`);
  }
  for (const k of ['ap', 'wv', 'fin']) assert.deepEqual(b.S[k], {});
  for (const s of b.STU) for (const c of s.cls) assert.ok(c.hidden || c.sj === 'Math' || c.t === 'gibson');
});

test('a teacher who is also a parent gets both views, and the parent view is only their child', async () => {
  const { b } = await as(P.headParent);
  assert.ok(b.me.personas.includes('head:eng'));
  const par = b.me.personas.find(p => p.startsWith('par:'));
  assert.ok(par);
  const kids = b.PARENTS[par.slice(4)].kids;
  assert.deepEqual(kids, ['S5']);
  assert.ok(b.S.ap.S5, 'can see their own child\'s signature');
  assert.equal(Object.keys(b.S.ap).length, 1, 'but no other family\'s signature');
});

test('administrators see everyone', async () => {
  const { b } = await as(P.counselor);
  assert.equal(b.STU.length, 249);
  assert.ok(Object.keys(b.S.ap).length > 10);
});

// ------------------------------------------------------------------ writing
test('requests without the CSRF token are refused', async () => {
  const { c } = await as(P.parentElena);
  const r = await c.post('/save', { changes: [] }, { csrf: false });
  assert.equal(r.status, 403);
});

test('a parent cannot give final approval, change a recommendation, or sign for another family', async () => {
  const { c } = await as(P.parentKaren);
  assert.equal((await c.save([{ k: 'fin', key: 'S1', v: { by: 'Karen Robinson', at: 'today' } }])).status, 403);
  assert.equal((await c.save([{ k: 'recs', key: 'S1|0', v: { c: 'e8', l: 'HP' } }])).status, 403);
  assert.equal((await c.save([{ k: 'ap', key: 'S2', v: { st: 'approved', by: 'Karen Robinson' } }])).status, 403);
  assert.equal((await c.save([{ k: 'ap', key: 'S1', v: { st: 'approved', by: 'Someone Else' } }])).status, 403);
  assert.equal((await c.save([{ k: 'wv', key: 'S1', v: { st: 'approved', i: 0, to: { c: 'e8', l: 'HP' } } }])).status, 403);
  assert.equal((await c.save([{ k: 'cfg', key: 'cfg', v: { open: false } }])).status, 403);
});

test('a parent can sign their own child\'s plan in their own name', async () => {
  const { c } = await as(P.parentKaren);
  const r = await c.save([{ k: 'ap', key: 'S1', v: { st: 'approved', by: 'Karen Robinson', at: 'Dec 14, 2026', sig: { type: 'typed', name: 'Karen Robinson' } } }]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { b } = await as(P.counselor);
  assert.equal(b.S.ap.S1.st, 'approved');
});

test('family messages must be visible to the family; staff-only notes cannot be forged by a parent', async () => {
  const { c } = await as(P.parentKaren);
  assert.equal((await c.save([], [{ k: 'msg', key: 'S1', items: [{ by: 'Karen Robinson', fam: 0, t: 'hidden note' }] }])).status, 403);
  assert.equal((await c.save([], [{ k: 'msg', key: 'S1', items: [{ by: 'Karen Robinson', fam: 1, t: 'Hello' }] }])).status, 200);
  assert.equal((await c.save([], [{ k: 'al', key: 'S2', items: [{ m: 'spam' }] }])).status, 403);
});

test('a teacher can change only their own class\'s recommendation, with a real course', async () => {
  const { c, b } = await as(P.teacher);
  const s = b.STU.find(x => x.cls.some(cl => cl.t === 'searcy' && cl.nx));
  const i = s.cls.findIndex(cl => cl.t === 'searcy' && cl.nx);
  const other = s.cls.findIndex(cl => cl.hidden);
  assert.equal((await c.save([{ k: 'recs', key: `${s.id}|${i}`, v: { c: s.cls[i].nx, l: 'CP', comm: true } }])).status, 200);
  if (other >= 0) assert.equal((await c.save([{ k: 'recs', key: `${s.id}|${other}`, v: { c: 'e8', l: 'HP' } }])).status, 403);
  assert.equal((await c.save([{ k: 'recs', key: `${s.id}|${i}`, v: { c: 'not-a-course', l: 'HP' } }])).status, 403);
  assert.equal((await c.save([{ k: 'fin', key: s.id, v: { by: 'x' } }])).status, 403);
});

test('a teacher can submit their own class, and only their own', async () => {
  const { c } = await as(P.teacher);
  assert.equal((await c.save([{ k: 'sub', key: 'searcy|A|7', v: 'Dec 15, 2026' }])).status, 200);
  assert.equal((await c.save([{ k: 'sub', key: 'searcy|A|7', v: 'Dec 16, 2026' }])).status, 200, 'resubmitting updates the row');
  assert.equal((await c.save([{ k: 'sub', key: 'ledford|G|7', v: 'Dec 15, 2026' }])).status, 403);
  const { asUser } = await import('../server/db.js');
  await assert.rejects(asUser({ pid: P.teacher }, q => q(`INSERT INTO records (kind, rkey, staff_key, data) VALUES ('sub','ledford|B|7','ledford','"x"')`)));
  const gone = await asUser({ pid: P.parentElena }, q => q(`DELETE FROM records WHERE kind = 'sub' RETURNING rkey`));
  assert.equal(gone.length, 0, 'families cannot clear class submissions');
});

test('a department head can decide level changes only in their own department', async () => {
  const { c, b } = await as(P.head);
  const dept = b.me.headDepts?.[0] ?? Object.keys(b.HEADS || {})[0];
  const s = b.STU.find(x => x.cls.some(cl => !cl.hidden && cl.nx));
  const i = s.cls.findIndex(cl => !cl.hidden && cl.nx);
  const r = await c.save([{ k: 'dc', key: `${s.id}|${i}`, v: { d: 'ok', by: 'Head', at: 'Dec 15, 2026' } }]);
  assert.equal(r.status, 200, `head decision in own department (${dept}) is saved`);
  const other = s.cls.findIndex(cl => cl.hidden);
  if (other >= 0) assert.equal((await c.save([{ k: 'dc', key: `${s.id}|${other}`, v: { d: 'ok' } }])).status, 403);
});

test('a student request that differs from the teacher goes to the department head only', async () => {
  const { c, b } = await as(P.head);
  const s = b.STU.find(x => x.cls.some(cl => !cl.hidden && cl.nx));
  const i = s.cls.findIndex(cl => !cl.hidden && cl.nx);
  const other = s.cls.findIndex(cl => cl.hidden);
  const base = { sid: s.id, i, c: s.cls[i].nx, l: 'HP', at: 'Dec 15, 2026', by: 'Head' };
  const { c: tc } = await as(P.teacher);
  assert.equal((await tc.save([{ k: 'sr', key: 'rq-t1', v: { ...base, st: 'approved' } }])).status, 403, 'a teacher cannot decide a student request');
  const { c: fc } = await as(P.parentKaren);
  assert.equal((await fc.save([{ k: 'sr', key: 'rq-f1', v: { ...base, sid: 'S1', st: 'approved' } }])).status, 403, 'a family cannot approve its own request');
  const h1 = await c.save([{ k: 'sr', key: 'rq-h1', v: { ...base, st: 'admin', scm: 'Second opinion, please.' } }]);
  assert.equal(h1.status, 200, JSON.stringify(h1.body));
  assert.equal((await c.save([{ k: 'sr', key: 'rq-h1', v: { ...base, st: 'approved' } }])).status, 403, 'the head cannot overrule after sending it to admin');
  if (other >= 0) assert.equal((await c.save([{ k: 'sr', key: 'rq-h2', v: { ...base, i: other, st: 'denied' } }])).status, 403, 'only in their own department');
  const hm = await c.save([], [{ k: 'msg', key: s.id, items: [{ by: 'Head', role: 'Math department head', fam: 0, t: 'You can request a waiver for this class.' }] }]);
  assert.equal(hm.status, 200, 'the head can message the family: ' + JSON.stringify(hm.body));
  const { c: pc } = await as(P.principal);
  assert.equal((await pc.save([{ k: 'sr', key: 'rq-h1', v: { ...base, st: 'denied', cm: 'Agree with the teacher.' } }])).status, 200, 'the Principal decides it');
});

test('families see the decision and staff replies, but not staff comments on the review', async () => {
  const { c: pc, b: pb } = await as(P.principal);
  const s1 = pb.STU.find(s => s.id === 'S1');
  const i = s1.cls.findIndex(cl => cl.nx);
  assert.equal((await pc.save([{ k: 'sr', key: 'rq-s1', v: { sid: 'S1', i, st: 'denied', c: s1.cls[i].nx, l: 'HP', by: 'Jessica Parsons', cm: 'internal only', at: 'Dec 15, 2026' } }],
    [{ k: 'msg', key: 'S1', items: [{ by: 'Jessica Parsons', role: 'Principal', fam: 0, t: 'We supported the teacher recommendation. You may request a waiver.' }] }])).status, 200);
  const { b } = await as(P.parentKaren);
  assert.equal(b.S.sr['rq-s1'].st, 'denied');
  assert.equal(b.S.sr['rq-s1'].cm, undefined, 'staff comments are removed');
  assert.ok((b.S.msg.S1 || []).some(m => /waiver/.test(m.t)), 'the family sees the staff message');
  const { b: other } = await as(P.parentElena);
  assert.equal(other.S.sr['rq-s1'], undefined, 'another family cannot see it');
});

test('a recommendation changed after the family signed reopens the plan', async () => {
  const { b: ab } = await as(P.principal);
  const signed = ab.STU.find(s => ab.S.ap[s.id]?.st === 'approved' && s.cls.some(c => c.t === 'searcy' && c.nx));
  if (!signed) return;
  const i = signed.cls.findIndex(c => c.t === 'searcy' && c.nx);
  const { c } = await as(P.teacher);
  const cur = ab.S.recs[`${signed.id}|${i}`];
  const nl = cur?.l === 'HP' ? 'EP' : 'HP';
  const r = await c.save([{ k: 'recs', key: `${signed.id}|${i}`, v: { c: signed.cls[i].nx, l: nl, comm: true } }]);
  assert.equal(r.status, 200);
  assert.equal(r.body.refresh, true);
  const { b } = await as(P.principal);
  assert.equal(b.S.ap[signed.id].st, 'reapprove');
  assert.equal(b.S.fin[signed.id], undefined);
});

test('a student can change only their own electives', async () => {
  const { c } = await as(P.studentMaya);
  assert.equal((await c.save([{ k: 'el', key: 'S1', v: { plan: '2Y', p: [{ c: 'advorch', l: 'EP' }], alts: [], sub: null } }])).status, 200);
  assert.equal((await c.save([{ k: 'el', key: 'S2', v: { plan: '2Y', p: [], alts: [], sub: null } }])).status, 403);
});

test('only the Principal or AP give final approval; counselors cannot', async () => {
  const { c: co } = await as(P.counselor);
  assert.equal((await co.save([{ k: 'fin', key: 'S2', v: { by: 'Naima Williams', at: 'today' } }])).status, 403);
  const { c: pr } = await as(P.principal);
  assert.equal((await pr.save([{ k: 'fin', key: 'S2', v: { by: 'Jessica Parsons', r: 'Principal', at: 'Dec 14, 2026' } }])).status, 200);
});

test('Veracross sending is limited to IT, the Principal and the AP', async () => {
  const { c: t } = await as(P.teacher);
  assert.equal((await t.post('/veracross/send', {})).status, 403);
  const { c: co } = await as(P.counselor);
  assert.equal((await co.post('/veracross/send', {})).status, 403);
  const { c: it } = await as(P.it);
  const r = await it.post('/veracross/send', { sids: ['S2'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.sent, 1);
  if (r.body.file) assert.ok(fs.existsSync('exports/' + r.body.file));
});

test('View as is read only and shows only the other person\'s data', async () => {
  const { c } = await as(P.it);
  assert.equal((await c.post('/view-as', { persona: 'stu:S3', reason: '' })).status, 400, 'a reason is required');
  assert.equal((await c.post('/view-as', { persona: 'stu:S3', reason: 'Ticket 123' })).status, 200);
  const b = await c.boot();
  assert.deepEqual(b.STU.map(s => s.id), ['S3']);
  assert.equal(b.me.viewAs.pid, 'vc:test-stu-S3');
  assert.equal((await c.save([{ k: 'el', key: 'S3', v: { plan: '2Y', p: [], alts: [], sub: null } }])).status, 403);
  assert.equal((await c.post('/view-as/end', {})).status, 200);
  assert.equal((await c.boot()).STU.length, 249);
  const { c: t } = await as(P.teacher);
  assert.equal((await t.post('/view-as', { persona: 'stu:S3', reason: 'x' })).status, 403, 'teachers cannot use View as');
});

test('the database itself enforces row-level security', async () => {
  const { asUser } = await import('../server/db.js');
  const rows = await asUser({ pid: P.parentElena }, q => q(`SELECT sid FROM students`));
  assert.deepEqual(rows.map(r => r.sid), ['S5']);
  const vx = await asUser({ pid: P.parentElena }, q => q(`SELECT count(*)::int AS n FROM records WHERE kind IN ('vx','vxs','seen','rml')`));
  assert.equal(vx[0].n, 0);
  const ev = await asUser({ pid: P.teacher }, q => q(`SELECT count(*)::int AS n FROM events WHERE kind IN ('log','aal','al')`));
  assert.equal(ev[0].n, 0);
  await assert.rejects(asUser({ pid: P.parentElena }, q => q(`UPDATE students SET grade = 8 WHERE sid = 'S5' RETURNING sid`)).then(r => { if (!r.length) throw new Error('blocked'); }));
  await assert.rejects(asUser({ pid: P.parentElena }, q => q(`INSERT INTO records (kind, rkey, sid, data) VALUES ('fin','S5','S5','{}')`)));
  await assert.rejects(asUser({ pid: P.it, readonly: true }, q => q(`INSERT INTO records (kind, rkey, sid, data) VALUES ('el','S1','S1','{}')`)));
  const audit = await asUser({ pid: P.teacher }, q => q(`SELECT count(*)::int AS n FROM audit_log`));
  assert.equal(audit[0].n, 0, 'teachers cannot read the audit log');
});

test('security headers are set', async () => {
  const c = new Client();
  const r = await c.req('/test/signin');
  assert.match(r.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
});
