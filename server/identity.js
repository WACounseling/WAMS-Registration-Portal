// Who is signed in: their roles and the portal views ("personas") they may use.
// Persona strings match the portal: 'adm:principal', 'adm:ap', 'adm:<counselor key>', 'adm:it',
// 'head:<dept>', 'tea:<staff key>', 'par:<parent pid>', 'stu:<student id>'.
import { asSystem } from './db.js';

// Parent persona keys cannot contain ':' (the portal splits personas on ':').
export const pkey = pid => pid.replace(/:/g, '~');
export const unpkey = k => k.replace(/~/g, ':');

const ADMIN_ORDER = ['principal', 'assistant_principal', 'counselor', 'it'];

// Find the person for a Veracross sign-in (person id claim first, then a verified email).
export async function findPerson({ veracrossId, email }) {
  return asSystem(async q => {
    if (veracrossId) {
      const r = await q(`SELECT pid FROM people WHERE veracross_id = $1 AND active`, [String(veracrossId)]);
      if (r.length) return r[0].pid;
    }
    if (email) {
      const r = await q(`SELECT pid FROM people WHERE lower(email) = lower($1) AND active`, [email]);
      if (r.length === 1) return r[0].pid;
    }
    return null;
  });
}

// Everything the server needs to know about a person to scope their data.
export async function loadIdentity(pid) {
  return asSystem(async q => {
    const p = (await q(`SELECT pid, kind, first_name, last_name, email, active FROM people WHERE pid = $1`, [pid]))[0];
    if (!p || !p.active) return null;
    const roles = await q(`SELECT role, scope FROM effective_roles WHERE pid = $1`, [pid]);
    const staff = (await q(`SELECT staff_key FROM staff WHERE pid = $1 LIMIT 1`, [pid]))[0];
    const kids = await q(`SELECT g.sid, g.can_sign FROM guardians g JOIN students s USING (sid)
                          WHERE g.parent_pid = $1 AND g.can_view AND s.active ORDER BY g.sid`, [pid]);
    const self = (await q(`SELECT sid FROM students WHERE pid = $1 AND active`, [pid]))[0];
    const name = `${p.first_name} ${p.last_name}`.trim();
    const has = r => roles.some(x => x.role === r);
    const personas = [];
    const admin = { principal: has('principal'), ap: has('assistant_principal'), counselor: roles.filter(r => r.role === 'counselor'), it: has('it') };
    if (admin.principal) personas.push('adm:principal');
    if (admin.ap) personas.push('adm:ap');
    if (admin.counselor.length && staff) personas.push('adm:' + staff.staff_key);
    if (admin.it) personas.push('adm:it');
    const heads = roles.filter(r => r.role === 'dept_head').map(r => r.scope);
    heads.forEach(d => personas.push('head:' + d));
    if (has('teacher') && staff && !heads.length) personas.push('tea:' + staff.staff_key);
    if (kids.length) personas.push('par:' + pkey(pid));
    if (self) personas.push('stu:' + self.sid);
    return {
      pid,
      name,
      email: p.email,
      kind: p.kind,
      staffKey: staff?.staff_key || null,
      roles,
      isAdmin: roles.some(r => ADMIN_ORDER.includes(r.role)),
      isDecider: admin.principal || admin.ap,
      isIt: admin.it,
      headDepts: heads,
      teaches: has('teacher') && !!staff,
      guardianOf: kids.map(k => k.sid),
      canSignFor: kids.filter(k => k.can_sign).map(k => k.sid),
      studentSid: self?.sid || null,
      personas,
    };
  });
}
