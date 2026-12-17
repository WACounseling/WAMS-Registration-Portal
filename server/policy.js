// Write rules. Every change the browser sends is checked here before it is saved,
// and saved as the signed-in person so row-level security checks it again.
//
// Each rule returns 'allow', 'drop' (ignore quietly: the server makes that change itself,
// for example reopening a plan after a teacher changes a recommendation) or a reason string (reject).
import { CATALOG, courseDept, areaTeacher } from './model.js';

const PENDING_WV = ['admin', 'dept'];
const LEVELS = ['CP', 'EP', 'HP', 'TP', ''];

export function makeChecker(id, facts) {
  const fam = sid => id.guardianOf.includes(sid) || id.studentSid === sid;
  const guardian = sid => id.guardianOf.includes(sid);
  const canSign = sid => id.canSignFor.includes(sid);
  const student = sid => id.studentSid === sid;
  const admin = id.isAdmin;
  const dec = id.isDecider;
  const ownsClass = (sid, i) => {
    const e = facts.enrollment(sid, i);
    return !!e && ((id.staffKey && e.staff_key === id.staffKey) || id.headDepts.includes(e.dept_key));
  };
  const isHeadOf = dk => !!dk && id.headDepts.includes(dk);
  const isStaff = !!id.staffKey || admin;
  const validCourse = c => !!CATALOG[c];

  const rules = {
    recs(key, v) {
      const [sid, i] = key.split('|');
      if (dec || ownsClass(sid, +i)) {
        if (v && (!validCourse(v.c) || !LEVELS.includes(v.l ?? ''))) return 'Unknown course or level.';
        return 'allow';
      }
      return 'Only the class teacher, the department head or the Principal and AP can change this recommendation.';
    },
    dc(key, v) {
      const [sid, i] = key.split('|');
      const e = facts.enrollment(sid, +i);
      if (dec || (e && isHeadOf(e.dept_key))) return 'allow';
      if (v === null && ownsClass(sid, +i)) return 'allow';     // a teacher's new recommendation clears the old decision
      return 'Only the department head or the Principal and AP can decide level changes.';
    },
    // A student asked for a level and the teacher kept a different one. The department head
    // approves the student's request, denies it, or sends it to the Principal and AP.
    sr(key, v, old) {
      const r = v || old;
      if (!r || !r.sid || r.i == null) return 'Review is missing its student or class.';
      if (old && v && (old.sid !== v.sid || +old.i !== +v.i)) return 'A review cannot move to another class.';
      if (v && !['approved', 'denied', 'admin'].includes(v.st)) return 'Unknown decision.';
      if (v && v.st !== 'admin' && v.c && (!validCourse(v.c) || !LEVELS.includes(v.l ?? ''))) return 'Unknown course or level.';
      if (dec) return 'allow';
      const e = facts.enrollment(r.sid, +r.i);
      if (e && isHeadOf(e.dept_key)) {
        if (old && old.st === 'admin') return 'This request is with the Principal and Assistant Principal.';
        return 'allow';
      }
      return 'Only the department head or the Principal and AP can decide a student request.';
    },
    sub(key) {
      const t = key.split('|')[0];
      if (dec || t === id.staffKey) return 'allow';
      return 'Only the teacher can submit their class.';
    },
    el(sid, v, old) {
      if (admin) return 'allow';
      if (student(sid)) {
        if (facts.fin(sid)) return 'This plan has final approval. Ask for a change instead.';
        if (v && (!['2Y', '1Y2S'].includes(v.plan) || (v.p || []).length > 4 || (v.alts || []).length > 3)) return 'Invalid elective plan.';
        if (v && [...(v.p || []), ...(v.alts || [])].some(x => x && x.c && !validCourse(x.c))) return 'Unknown course.';
        return 'allow';
      }
      if (isStaff) return 'drop';
      return 'Only the student can change their electives.';
    },
    er(key, v, old) {
      const [sid, c] = key.split('|');
      if (admin) return 'allow';
      const decider = (id.staffKey && areaTeacher(c, facts.areas) === id.staffKey) || isHeadOf(courseDept(c));
      if (decider) return 'allow';
      if (student(sid) && (v === null || v.st === 'pending') && (!old || old.st === 'pending')) return 'allow';
      if (guardian(sid) && v === null && old && old.st === 'pending') return 'allow';
      return 'Only the teacher for this elective can decide this request.';
    },
    ap(sid, v, old) {
      if (admin) return 'allow';
      if (guardian(sid)) {
        if (v && v.st === 'approved') {
          if (!canSign(sid)) return 'This parent account cannot sign for this student.';
          if (v.by !== id.name) return 'A signature must be in your own name.';
          return 'allow';
        }
        if (v === null && old && old.by === id.name && !facts.fin(sid)) return 'allow';   // undo right after signing
        return 'Only a signature can be saved here.';
      }
      if (isStaff) return 'drop';
      return 'Only a parent or guardian can sign.';
    },
    wv(sid, v, old) {
      if (dec) return 'allow';
      if (guardian(sid)) {
        if (old && !PENDING_WV.includes(old.st)) return 'This waiver has already been decided.';
        if (v && !PENDING_WV.includes(v.st)) return 'Only the Principal or AP can decide a waiver.';
        return 'allow';
      }
      if (admin && v && old && v.st === old.st) return 'allow';
      return 'Only a parent or guardian can request a waiver, and only the Principal or AP can decide it.';
    },
    fin(sid, v) {
      if (dec) return 'allow';
      if (admin && v === null) return 'allow';                  // counselors reopen plans
      if (isStaff && v === null) return 'drop';
      return 'Only the Principal or AP can give final approval.';
    },
    un(sid, v) {
      if (admin) return 'allow';
      if (guardian(sid) && v === null) return 'allow';          // signing clears the unlock flag
      if (isStaff) return 'drop';
      return 'Only a counselor can unlock electives.';
    },
    vx(sid, v) { return admin ? 'allow' : isStaff ? 'drop' : 'Not allowed.'; },
    vxs(sid, v) { return admin ? 'allow' : isStaff ? 'drop' : 'Not allowed.'; },
    rml() { return admin ? 'allow' : 'Not allowed.'; },
    cfg() { return dec ? 'allow' : 'Only the Principal or AP can change settings.'; },
    mapov() { return dec ? 'allow' : 'Only the Principal or AP can import scores.'; },
    grov() { return dec ? 'allow' : 'Only the Principal or AP can import grades.'; },
    arch() { return dec ? 'allow' : 'Only the Principal or AP can archive a school year.'; },
    rq(key, v, old) {
      const r = v || old;
      if (!r || !r.sid) return 'Request is missing its student.';
      if (old && v && old.sid !== v.sid) return 'A request cannot move to another student.';
      if (admin) return 'allow';
      const to = String(r.to || '');
      const target = (to.startsWith('t:') && to.slice(2) === id.staffKey) || (r.i != null && ownsClass(r.sid, +r.i));
      if (target) return 'allow';
      if (fam(r.sid)) {
        if (!old && v && v.st === 'open') return 'allow';
        if (old && old.st === 'open' && v && ['open', 'withdrawn'].includes(v.st) && v.to === old.to) return 'allow';
        if (old && v === null && old.st === 'open') return 'allow';
      }
      return 'Only the person a request was sent to can answer it.';
    },
    pfc(key, v, old) {
      const r = v || old;
      if (!r || !r.sid) return 'Request is missing its student.';
      if (dec) return 'allow';
      if (guardian(r.sid)) {
        if (!old && v && v.st === 'open' && v.by === id.name) return 'allow';
        if (old && old.st === 'open' && v && v.st === 'withdrawn') return 'allow';
      }
      if (admin && old && v && old.st === v.st) return 'allow';
      return 'Only the Principal or AP can decide a request for changes after final approval.';
    },
    fb(key, v, old) {
      if (!old && v && v.st === 'new' && v.who === id.name) return 'allow';
      if (admin) return 'allow';
      return 'Not allowed.';
    },
  };

  // Streams: who may add an entry.
  const streams = {
    log: sid => (facts.canSee(sid) ? 'allow' : 'Not allowed.'),
    al: sid => (facts.canSee(sid) ? 'allow' : 'Not allowed.'),
    msg: (sid, item) => {
      if (admin) return 'allow';
      if (fam(sid)) return item && item.fam ? 'allow' : 'Family messages must be visible to the family.';
      if (facts.teaches(sid) || facts.headOf(sid)) return 'allow';
      return 'Not allowed.';
    },
    wvx: sid => (guardian(sid) || admin ? 'allow' : isStaff ? 'drop' : 'Not allowed.'),
    tal: staffKey => (facts.staffExists(staffKey) && (isStaff || facts.familyTeacher(staffKey)) ? 'allow' : 'Not allowed.'),
    aal: () => 'allow',
    vxl: () => (admin ? 'allow' : 'Not allowed.'),
  };

  return { rules, streams };
}
