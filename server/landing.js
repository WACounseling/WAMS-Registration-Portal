// The page people land on after Veracross single sign-on: who they are, their next step,
// key dates, how registration works and where to get help. No data beyond their own.
import { config } from './config.js';
import { fitLevel } from './plan.js';

const CORE = ['English', 'Math', 'Science', 'Social Studies', 'Literature / Language'];

const H = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const T = {
  en: {
    title: 'Middle School Course Registration', open: 'Open the registration portal', signout: 'Sign out', lang: 'Español',
    morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening',
    next: 'Your next step', dates: 'Key dates', how: 'How registration works', help: 'Need help?',
    regOpen: y => `Registration for ${y} is open.`, regClosed: 'Registration is closed right now. You can still view your information.',
    dRecs: 'Teacher recommendations due', dEl: 'Students choose electives', dPar: 'Parents review and sign', dWv: 'Waiver requests due', dFin: 'Final approval by the school',
    past: 'Done', todayL: 'Today', daysLeft: n => (n === 1 ? '1 day left' : `${n} days left`),
    steps: [['Teachers recommend', 'Each teacher recommends next year\'s course and level, and talks with the family about any change.'],
            ['Students choose electives', 'Students pick electives and one to three backup choices, then submit.'],
            ['Parents review and sign', 'A parent reviews the whole plan, asks questions or requests a waiver, then signs online.'],
            ['The school approves', 'The Principal or Assistant Principal gives final approval and the plan goes to scheduling.']],
    helpFam: 'Questions about courses or levels? Contact the class teacher or the grade-level counselor:',
    counsRole: g => g ? `${g}${['th','st','nd','rd'][(g % 100 - 20) % 10] || ['th','st','nd','rd'][g % 100] || 'th'} grade counselor` : 'Counselor',
    family: names => `${names.join(' and ')} ${names.length > 1 ? 'Families' : 'Family'}`,
    helpIt: 'Trouble signing in or using the portal: IT Help Desk',
    privacy: 'Only you and school staff can see your student\'s information. Every view and change is recorded.',
    viewingAs: 'Viewing as',
  },
  es: {
    title: 'Inscripción de cursos de la escuela intermedia', open: 'Abrir el portal de inscripción', signout: 'Cerrar sesión', lang: 'English',
    morning: 'Buenos días', afternoon: 'Buenas tardes', evening: 'Buenas noches',
    next: 'Su próximo paso', dates: 'Fechas clave', how: 'Cómo funciona la inscripción', help: '¿Necesita ayuda?',
    regOpen: y => `La inscripción para ${y} está abierta.`, regClosed: 'La inscripción está cerrada. Aún puede ver su información.',
    dRecs: 'Recomendaciones de los maestros', dEl: 'Los estudiantes eligen optativas', dPar: 'Los padres revisan y firman', dWv: 'Solicitudes de dispensa', dFin: 'Aprobación final de la escuela',
    past: 'Terminado', todayL: 'Hoy', daysLeft: n => (n === 1 ? 'Queda 1 día' : `Quedan ${n} días`),
    steps: [['Los maestros recomiendan', 'Cada maestro recomienda el curso y el nivel del próximo año, y habla con la familia sobre cualquier cambio.'],
            ['Los estudiantes eligen optativas', 'Los estudiantes eligen optativas y de una a tres opciones de respaldo, y las envían.'],
            ['Los padres revisan y firman', 'Un padre revisa el plan, hace preguntas o pide una dispensa, y firma en línea.'],
            ['La escuela aprueba', 'La directora o la subdirectora da la aprobación final y el plan pasa a la programación.']],
    helpFam: '¿Preguntas sobre cursos o niveles? Comuníquese con el maestro de la clase o con la consejera del grado:',
    counsRole: g => g ? `Consejera de ${g}.º grado` : 'Consejera',
    family: names => `${names.length > 1 ? 'Familias' : 'Familia'} ${names.join(' y ')}`,
    helpIt: 'Problemas para entrar o usar el portal: IT Help Desk',
    privacy: 'Solo usted y el personal de la escuela pueden ver la información de su estudiante. Cada consulta y cambio queda registrado.',
    viewingAs: 'Viendo como',
  },
};

function dateFmt(d, lang) {
  return new Date(d + 'T12:00:00').toLocaleDateString(lang === 'es' ? 'es-ES' : 'en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}
// Clock in the school's time zone (the server may run in UTC).
function schoolNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: config.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map(x => [x.type, x.value]));
  return { hour: +p.hour, ymd: `${p.year}-${p.month}-${p.day}` };
}
function daysUntil(d) {
  return Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(schoolNow().ymd + 'T00:00:00Z')) / 86400e3);
}

// Plain-language status for one student (family view).
function familyStatus(s, S, lang) {
  const es = lang === 'es';
  const el = S.el[s.id], ap = S.ap[s.id], fin = S.fin[s.id];
  if (fin) return { tone: 'ok', t: es ? `Plan de ${s.first} aprobado` : `${s.first}'s plan has final approval`, d: es ? `Aprobado el ${fin.at}.` : `Approved ${fin.at}.` };
  if (ap?.st === 'approved') return { tone: 'wait', t: es ? `Firmado: esperando la aprobación final` : 'Signed: waiting for final approval', d: es ? `Firmado por ${ap.by} el ${ap.at}.` : `Signed by ${ap.by} on ${ap.at}.` };
  if (ap?.st === 'reapprove') return { tone: 'act', t: es ? `Algo cambió en el plan de ${s.first}` : `Something changed in ${s.first}'s plan`, d: es ? 'Revise los cambios y firme de nuevo.' : 'Review what changed and sign again.' };
  if (el?.sub) return { tone: 'act', t: es ? `Revise y firme el plan de ${s.first}` : `Review and sign ${s.first}'s plan`, d: es ? `Optativas enviadas el ${el.sub}.` : `Electives submitted ${el.sub}.` };
  return { tone: 'wait', t: es ? `${s.first} aún no ha enviado sus optativas` : `Waiting for ${s.first} to choose electives`, d: es ? 'Podrá firmar cuando se envíen.' : 'You can sign once they are submitted.' };
}

function staffSummary(b, persona) {
  const [k, key] = persona.split(':');
  const S = b.S;
  if (k === 'tea' || k === 'head') {
    const t = k === 'head' ? b.HEADS[key]?.t : key;
    const cls = new Map();
    for (const s of b.STU) s.cls.forEach(c => { if (c.t === t && c.nx) cls.set(`${c.t}|${c.b}|${c.g}`, c.n); });
    const left = [...cls.keys()].filter(c => !S.sub[c]).length;
    const lines = [{ tone: left ? 'act' : 'ok', t: left ? `${left} of your ${cls.size} classes left to submit` : `All ${cls.size} of your classes are submitted`, d: 'Recommendations: open each class, review, then submit.' }];
    if (k === 'head') {
      // Same rule as the portal: a core-class change the teacher confirmed, not yet decided.
      const waiting = Object.entries(S.recs).filter(([rk, r]) => {
        const [sid, i] = rk.split('|'); const st = b.STU.find(x => x.id === sid); const c = st?.cls[+i];
        if (!c || c.hidden || !c.nx || !CORE.includes(c.sj) || !r.comm) return false;
        const d = { c: c.nx, l: fitLevel(c.nx, c.l) };
        if ((r.c ?? d.c) === d.c && (r.l ?? d.l) === d.l) return false;
        const x = S.dc[rk];
        return !(x && x.c === r.c && x.l === r.l && (x.st === 'approved' || x.st === 'admin'));
      }).length;
      lines.push({ tone: waiting ? 'act' : 'ok', t: waiting ? `${waiting} level change${waiting === 1 ? '' : 's'} waiting for your decision` : 'No level changes are waiting for you', d: `${b.HEADS[key]?.d} department` });
    }
    const req = S.rq.filter(r => r.st === 'open' && r.to === 't:' + t).length;
    if (req) lines.push({ tone: 'act', t: `${req} student request${req === 1 ? '' : 's'} waiting for you`, d: 'See Requests in the portal.' });
    return lines;
  }
  if (k === 'adm') {
    const n = b.STU.length;
    const fin = b.STU.filter(s => S.fin[s.id]).length;
    const ready = b.STU.filter(s => !S.fin[s.id] && S.ap[s.id]?.st === 'approved').length;
    const wv = Object.values(S.wv).filter(w => w.st === 'admin' || w.st === 'dept').length;
    const vx = Object.values(S.vxs).filter(v => v.st === 'failed' || v.st === 'changed').length;
    return [
      { tone: ready ? 'act' : 'ok', t: `${ready} plan${ready === 1 ? '' : 's'} signed and waiting for final approval`, d: `${fin} of ${n} students have final approval.` },
      { tone: wv ? 'act' : 'ok', t: `${wv} waiver${wv === 1 ? '' : 's'} waiting for a decision`, d: 'Decided by the Principal or Assistant Principal.' },
      { tone: vx ? 'act' : 'ok', t: `${vx} plan${vx === 1 ? '' : 's'} need attention in Veracross sync`, d: 'Failed sends or plans changed after sending.' },
    ];
  }
  return [];
}

function page(title, body, nonce, lang = 'en') {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${H(title)}</title><link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/landing.css"></head><body>${body}</body></html>`;
}

export function renderLanding(b, id, nonce, lang = 'en') {
  const persona = (b.me.personas || [])[0] || '';
  const fam = persona.startsWith('par:') || persona.startsWith('stu:');
  if (!fam) lang = 'en';
  const L = T[lang];
  const hr = schoolNow().hour;
  const hello = hr < 12 ? L.morning : hr < 17 ? L.afternoon : L.evening;
  const cfg = b.S.cfg || {};
  const nextYear = (() => { const y = +(cfg.yr || config.schoolYear).slice(0, 4) + 1; return `${y}–${String(y + 1).slice(2)}`; })();
  // Students, teachers and admins: first name. Parents: "<student's last name> Family".
  const myKids = persona.startsWith('par:') ? (b.PARENTS[persona.slice(4)]?.kids || []).map(sid => b.STU.find(s => s.id === sid)).filter(Boolean)
               : persona.startsWith('stu:') ? b.STU.filter(s => s.id === persona.slice(4)) : [];
  const lastNames = [...new Set(myKids.map(s => s.last).filter(Boolean))];
  const first = persona.startsWith('par:') && lastNames.length ? L.family(lastNames)
              : persona.startsWith('stu:') && myKids[0] ? myKids[0].first
              : (b.me.viewAs?.name || id.name).split(' ')[0];

  let cards = [];
  if (persona.startsWith('par:')) {
    const kids = b.PARENTS[persona.slice(4)]?.kids || [];
    cards = kids.map(sid => b.STU.find(s => s.id === sid)).filter(Boolean).map(s => ({ who: s.name, ...familyStatus(s, b.S, lang) }));
  } else if (persona.startsWith('stu:')) {
    const s = b.STU.find(x => x.id === persona.slice(4));
    if (s) {
      const el = b.S.el[s.id];
      cards = [el?.sub ? { tone: 'ok', t: lang === 'es' ? 'Optativas enviadas' : 'Your electives are submitted', d: lang === 'es' ? 'Tus padres revisarán y firmarán tu plan.' : 'Your parent will review and sign your plan next.' }
                      : { tone: 'act', t: lang === 'es' ? 'Elige tus optativas' : 'Choose your electives', d: lang === 'es' ? 'Elige optativas y de una a tres opciones de respaldo, y envíalas.' : 'Pick your electives and one to three backup choices, then submit.' }];
    }
  } else cards = staffSummary(b, persona);

  const D = cfg.dates || {};
  const dateRows = [['recs', L.dRecs], ['el', L.dEl], ['par', L.dPar], ['fin', L.dFin]].filter(([k]) => D[k]).map(([k, label]) => {
    const n = daysUntil(D[k]);
    const st = n < 0 ? 'past' : n === 0 ? 'today' : 'up';
    return `<li class="dt ${st}"><span class="dd">${H(dateFmt(D[k], lang))}</span><span class="dl">${H(label)}</span><span class="dn">${n < 0 ? L.past : n === 0 ? L.todayL : H(L.daysLeft(n))}</span></li>`;
  }).join('');

  // Each of the family's grade-level counselors (a family may have students in two grades).
  const couns = [];
  for (const s of myKids) {
    const c = b.ADM[s.couns];
    if (!c) continue;
    const have = couns.find(x => x.c === c);
    if (have) have.kids.push(s.first); else couns.push({ c, kids: [s.first] });
  }
  const counsHtml = couns.length ? `<p>${H(L.helpFam)}</p><ul class="couns">${couns.map(({ c, kids }) =>
    `<li><b>${H(c.n)}</b>, ${H(L.counsRole(c.g))}${persona.startsWith('par:') && myKids.length > 1 ? ` (${H(kids.join(', '))})` : ''}${c.e ? ` · <a href="mailto:${H(c.e)}">${H(c.e)}</a>` : ''}</li>`).join('')}</ul>` : '';
  const switchLang = fam ? `<a class="tl" href="/?lang=${lang === 'es' ? 'en' : 'es'}">${L.lang}</a>` : '';
  const body = `
<header class="top"><div class="wrap topin">
  <a class="brand" href="/"><span class="wm"><b>WOODWARD</b><span>ACADEMY</span></span><span class="sub">${H(L.title)}</span></a>
  <nav class="tn">${switchLang}<span class="who">${H(id.name)}</span><a class="tl" href="/auth/logout">${L.signout}</a></nav>
</div></header>
${b.me.viewAs ? `<div class="va"><div class="wrap">${L.viewingAs} <b>${H(b.me.viewAs.name)}</b> (read only). <a href="/app">Open the portal</a></div></div>` : ''}
<main class="wrap">
  <section class="hero">
    <div class="hl">
      <p class="kick">${H(config.schoolName)} · ${H(nextYear)}</p>
      <h1>${H(hello)}, ${H(first)}.</h1>
      <p class="lead">${cfg.open === false ? H(L.regClosed) : H(L.regOpen(nextYear))}</p>
      <a class="cta" href="/app">${H(L.open)} <span aria-hidden="true">→</span></a>
    </div>
    <div class="hr">
      <h2>${H(L.next)}</h2>
      <ul class="cards">${cards.map(c => `<li class="card ${c.tone}">${c.who ? `<span class="cw">${H(c.who)}</span>` : ''}<b>${H(c.t)}</b><span>${H(c.d)}</span></li>`).join('') || '<li class="card ok"><b>Nothing needs your attention right now.</b></li>'}</ul>
    </div>
  </section>
  <section class="grid">
    <div class="panel"><h2>${H(L.dates)}</h2><ol class="dates">${dateRows}</ol></div>
    <div class="panel"><h2>${H(L.how)}</h2><ol class="steps">${L.steps.map(([a, d], i) => `<li><span class="n">${i + 1}</span><div><b>${H(a)}</b><p>${H(d)}</p></div></li>`).join('')}</ol></div>
  </section>
  <section class="panel helpp"><h2>${H(L.help)}</h2>
    ${counsHtml}
    <p>${H(L.helpIt)} · <a href="mailto:${H(config.helpEmail)}">${H(config.helpEmail)}</a>${config.helpPhone ? ` · ${H(config.helpPhone)}` : ''}</p>
    <p class="priv">${H(L.privacy)}</p>
  </section>
</main>
<footer class="foot"><div class="wrap">${H(config.schoolName)} · ${H(L.title)}</div></footer>`;
  return page(`${L.title} · Woodward Academy`, body, nonce, lang);
}

export function renderNoAccess(nonce) {
  return page('Account not found · Woodward Academy', `
<header class="top"><div class="wrap topin"><span class="brand"><span class="wm"><b>WOODWARD</b><span>ACADEMY</span></span><span class="sub">Middle School Course Registration</span></span></div></header>
<main class="wrap narrow"><section class="panel msg"><h1>We couldn't find your account</h1>
<p>You signed in to Veracross, but this portal doesn't have a record for you. The portal is for Middle School students, their parents and guardians, and Middle School staff.</p>
<p>If you think this is a mistake, contact the IT Help Desk at <a href="mailto:${H(config.helpEmail)}">${H(config.helpEmail)}</a>${config.helpPhone ? ` or ${H(config.helpPhone)}` : ''} and tell them which student you're registering.</p>
<p><a class="cta" href="/auth/logout">Sign out</a></p></section></main>`, nonce);
}

export function renderSignedOut(nonce) {
  return page('Signed out · Woodward Academy', `
<header class="top"><div class="wrap topin"><span class="brand"><span class="wm"><b>WOODWARD</b><span>ACADEMY</span></span><span class="sub">Middle School Course Registration</span></span></div></header>
<main class="wrap narrow"><section class="panel msg"><h1>You're signed out</h1><p>To come back, open Course Registration from Veracross, or use the button below.</p>
<p><a class="cta" href="/auth/login">Sign in with Veracross</a></p></section></main>`, nonce);
}

export function renderSignInProblem(nonce) {
  return page('Sign-in problem · Woodward Academy', `
<header class="top"><div class="wrap topin"><span class="brand"><span class="wm"><b>WOODWARD</b><span>ACADEMY</span></span><span class="sub">Middle School Course Registration</span></span></div></header>
<main class="wrap narrow"><section class="panel msg"><h1>We couldn't finish signing you in</h1>
<p>This can happen if the sign-in page was open for a long time, or if your browser blocks cookies for this site.</p>
<p><a class="cta" href="/auth/login">Try again</a></p>
<p class="priv">Still stuck? Contact the IT Help Desk at <a href="mailto:${H(config.helpEmail)}">${H(config.helpEmail)}</a>.</p></section></main>`, nonce);
}
